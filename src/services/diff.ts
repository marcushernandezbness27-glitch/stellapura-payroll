import { listPaymentsForPayroll } from "../db/payments";

export type DiffFlag = "new" | "missing" | "changed" | "stable";

export interface PayrollDiffEntry {
  agentId: number;
  previousAmountCents: number | null;
  currentAmountCents: number | null;
  changePct: number | null;
  flag: DiffFlag;
}

export interface PayrollDiffResult {
  previousPayrollId: number | null;
  entries: PayrollDiffEntry[];
}

const ANOMALY_THRESHOLD_PCT = 20;

export async function diffAgainstPreviousPayroll(env: Env, payrollId: number): Promise<PayrollDiffResult> {
  const prevRow = await env.DB.prepare(
    `SELECT id FROM payrolls
     WHERE id < ? AND status IN ('calculated','submitted','completed') AND is_active = 1
     ORDER BY id DESC LIMIT 1`
  )
    .bind(payrollId)
    .first<{ id: number }>();

  const currentPayments = await listPaymentsForPayroll(env, payrollId);
  const prevPayments = prevRow ? await listPaymentsForPayroll(env, prevRow.id) : [];

  const prevByAgent = new Map(prevPayments.map((p) => [p.agent_id, p.amount_cents]));
  const curByAgent = new Map(currentPayments.map((p) => [p.agent_id, p.amount_cents]));

  const allAgentIds = new Set<number>([...prevByAgent.keys(), ...curByAgent.keys()]);
  const entries: PayrollDiffEntry[] = [];

  for (const agentId of allAgentIds) {
    const prevAmt = prevByAgent.get(agentId) ?? null;
    const curAmt = curByAgent.get(agentId) ?? null;

    let flag: DiffFlag = "stable";
    let changePct: number | null = null;

    if (prevAmt === null && curAmt !== null) {
      flag = "new";
    } else if (prevAmt !== null && curAmt === null) {
      flag = "missing";
    } else if (prevAmt !== null && curAmt !== null) {
      const signFlipped = (prevAmt > 0 && curAmt < 0) || (prevAmt < 0 && curAmt > 0);
      if (signFlipped) {
        // Crossing zero (e.g. an agent going from owing money to being owed
        // money) isn't representable as a meaningful percentage in either
        // direction — flag it directly instead of computing a number that
        // would be misleading no matter which sign convention is picked.
        flag = "changed";
      } else if (prevAmt === 0) {
        changePct = curAmt === 0 ? 0 : 100;
        if (Math.abs(changePct) >= ANOMALY_THRESHOLD_PCT) flag = "changed";
      } else {
        // Signed denominator (not Math.abs) — within one sign domain this
        // keeps "got worse" and "got better" consistently opposite-signed
        // even when prevAmt is negative (a holdback/clawback balance).
        changePct = ((curAmt - prevAmt) / prevAmt) * 100;
        if (Math.abs(changePct) >= ANOMALY_THRESHOLD_PCT) flag = "changed";
      }
    }

    entries.push({ agentId, previousAmountCents: prevAmt, currentAmountCents: curAmt, changePct, flag });
  }

  entries.sort((a, b) => a.agentId - b.agentId);
  return { previousPayrollId: prevRow?.id ?? null, entries };
}
