import type { AgentCommissionResult } from "../engine/types";
import { getAgentByExternalId } from "./agents";

export type PaymentStatus = "created" | "requested" | "skipped" | "paid" | "failed";

export interface PaymentRow {
  id: number;
  payroll_id: number;
  agent_id: number;
  recipient_id: number;
  amount_cents: number;
  holdback_prior_cents: number;
  holdback_new_cents: number;
  status: PaymentStatus;
  comment: string | null;
  payload: string | null;
}

// Writes engine output into the payments table. Resolves external agent ids
// to internal D1 row ids — if an agent in the engine result isn't in the
// roster D1 knows about, that's a data integrity problem worth failing loudly
// on rather than silently dropping the payment.
export async function insertPaymentsForPayroll(
  env: Env,
  payrollId: number,
  results: AgentCommissionResult[]
): Promise<void> {
  for (const result of results) {
    const agent = await getAgentByExternalId(env, result.externalAgentId);
    if (!agent) {
      throw new Error(`Engine returned a commission for unknown agent ${result.externalAgentId}`);
    }

    await env.DB.prepare(
      `INSERT INTO payments
         (payroll_id, agent_id, recipient_id, amount_cents, holdback_prior_cents, holdback_new_cents, status, payload)
       VALUES (?, ?, ?, ?, ?, ?, 'created', ?)`
    )
      .bind(
        payrollId,
        agent.id,
        agent.id, // recipient defaults to self; override support comes with MPOS later
        result.amountCents,
        result.holdbackPriorCents,
        result.holdbackNewCents,
        JSON.stringify(result)
      )
      .run();
  }
}

export async function listPaymentsForPayroll(env: Env, payrollId: number): Promise<PaymentRow[]> {
  const { results } = await env.DB.prepare(
    "SELECT * FROM payments WHERE payroll_id = ? ORDER BY id"
  )
    .bind(payrollId)
    .all<PaymentRow>();
  return results;
}

export interface PaymentWithAgent extends PaymentRow {
  external_agent_id: string;
}

export async function listPaymentsWithAgentForPayroll(env: Env, payrollId: number): Promise<PaymentWithAgent[]> {
  const { results } = await env.DB.prepare(
    `SELECT payments.*, agents.external_agent_id AS external_agent_id
     FROM payments JOIN agents ON agents.id = payments.agent_id
     WHERE payments.payroll_id = ? ORDER BY payments.id`
  )
    .bind(payrollId)
    .all<PaymentWithAgent>();
  return results;
}

export async function getPaymentWithAgent(env: Env, paymentId: number): Promise<PaymentWithAgent | null> {
  const row = await env.DB.prepare(
    `SELECT payments.*, agents.external_agent_id AS external_agent_id
     FROM payments JOIN agents ON agents.id = payments.agent_id
     WHERE payments.id = ?`
  )
    .bind(paymentId)
    .first<PaymentWithAgent>();
  return row ?? null;
}

export interface PaymentWithPeriod extends PaymentRow {
  start_date: string | null;
  end_date: string | null;
}

// Scoped strictly to one agent_id — callers must source that id from the
// authenticated session (see requireAgent), never from a request parameter.
export async function listPaymentsForAgent(env: Env, agentId: number, limit = 50): Promise<PaymentWithPeriod[]> {
  const { results } = await env.DB.prepare(
    `SELECT payments.*, payrolls.start_date AS start_date, payrolls.end_date AS end_date
     FROM payments JOIN payrolls ON payrolls.id = payments.payroll_id
     WHERE payments.agent_id = ? AND payments.status = 'paid'
     ORDER BY payments.id DESC LIMIT ?`
  )
    .bind(agentId, limit)
    .all<PaymentWithPeriod>();
  return results;
}

export async function getAgentLifetimeEarnings(env: Env, agentId: number): Promise<number> {
  const row = await env.DB.prepare(
    "SELECT COALESCE(SUM(amount_cents), 0) AS total FROM payments WHERE agent_id = ? AND status = 'paid'"
  )
    .bind(agentId)
    .first<{ total: number }>();
  return row?.total ?? 0;
}

// Scoped strictly to one agent_id, same rule as listPaymentsForAgent — never
// reuse the admin-facing all-agents YTD query for a portal page.
export async function getAgentYtdEarnings(env: Env, agentId: number): Promise<number> {
  const yearStart = `${new Date().getUTCFullYear()}-01-01`;
  const row = await env.DB.prepare(
    `SELECT COALESCE(SUM(pay.amount_cents), 0) AS total
     FROM payments pay JOIN payrolls pr ON pr.id = pay.payroll_id
     WHERE pay.agent_id = ? AND pay.status = 'paid' AND pr.start_date >= ?`
  )
    .bind(agentId, yearStart)
    .first<{ total: number }>();
  return row?.total ?? 0;
}

// When expectedCurrentStatus is given, the UPDATE only applies if the row is
// still in that status (compare-and-swap via the WHERE clause) — returns
// whether the write actually happened, so callers can detect a lost race
// instead of blindly overwriting whatever another concurrent call already wrote.
export async function setPaymentStatus(
  env: Env,
  paymentId: number,
  status: PaymentStatus,
  comment?: string,
  expectedCurrentStatus?: PaymentStatus
): Promise<boolean> {
  const result = expectedCurrentStatus
    ? await env.DB.prepare(
        "UPDATE payments SET status = ?, comment = ?, updated_at = datetime('now') WHERE id = ? AND status = ?"
      )
        .bind(status, comment ?? null, paymentId, expectedCurrentStatus)
        .run()
    : await env.DB.prepare(
        "UPDATE payments SET status = ?, comment = ?, updated_at = datetime('now') WHERE id = ?"
      )
        .bind(status, comment ?? null, paymentId)
        .run();

  return (result.meta.changes ?? 0) > 0;
}
