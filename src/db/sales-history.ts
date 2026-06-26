import type { SaleRecord } from "../integrations/crm-source";

export interface SalesHistoryRow {
  id: number;
  external_sale_id: string;
  external_agent_id: string;
  amount_cents: number;
  type: "sale" | "cancellation";
  occurred_at: string;
  is_cancelled: number;
  is_eligible: number;
}

export interface UpsertResult {
  isNew: boolean;
  isChanged: boolean;
}

export interface ExistingSaleSnapshot {
  amount_cents: number;
  type: string;
  is_eligible: number;
}

// Pure classification rule, extracted so it's unit-testable without D1 —
// a record is "new" if we've never seen this external_sale_id before,
// "changed" if its amount/type/eligibility differs from what we last
// stored, and otherwise unchanged. Eligibility flipping (e.g. Pending ->
// Active, or simply crossing the cutoff date as time passes) must count as
// a change — that's the entire mechanism by which a Pending sale that pays
// nothing today gets re-fed and actually paid once it becomes eligible.
export function classifySaleChange(existing: ExistingSaleSnapshot | undefined, sale: SaleRecord): UpsertResult {
  if (!existing) {
    return { isNew: true, isChanged: false };
  }
  const incomingEligible = sale.eligible ?? true;
  const isChanged =
    existing.amount_cents !== (sale.amountCents ?? 0) ||
    existing.type !== sale.type ||
    Boolean(existing.is_eligible) !== incomingEligible;
  return { isNew: false, isChanged };
}

// Upserts by external_sale_id and reports whether this is a brand-new record
// or one whose amount/type/eligibility changed from what we last stored —
// the caller uses this to tally sales_fetch_log counts.
export async function upsertSaleRecord(
  env: Env,
  sale: SaleRecord,
  payrollId: number
): Promise<UpsertResult> {
  const existing = await env.DB.prepare(
    "SELECT amount_cents, type, is_eligible FROM sales_history WHERE external_sale_id = ?"
  )
    .bind(sale.externalSaleId)
    .first<ExistingSaleSnapshot>();

  await env.DB.prepare(
    `INSERT INTO sales_history
       (external_sale_id, external_agent_id, amount_cents, type, occurred_at, raw_payload, is_eligible, first_seen_payroll_id, last_seen_payroll_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(external_sale_id) DO UPDATE SET
       amount_cents = excluded.amount_cents,
       type = excluded.type,
       occurred_at = excluded.occurred_at,
       raw_payload = excluded.raw_payload,
       is_eligible = excluded.is_eligible,
       last_seen_payroll_id = excluded.last_seen_payroll_id,
       is_cancelled = CASE WHEN excluded.type = 'cancellation' THEN 1 ELSE is_cancelled END,
       updated_at = datetime('now')`
  )
    .bind(
      sale.externalSaleId,
      sale.externalAgentId,
      sale.amountCents ?? 0,
      sale.type,
      sale.occurredAt,
      JSON.stringify(sale),
      sale.eligible ?? true ? 1 : 0,
      payrollId,
      payrollId
    )
    .run();

  return classifySaleChange(existing ?? undefined, sale);
}

// Sales previously stored as active (not yet cancelled) that are absent from
// the latest fetch — these are the clawback candidates. Scans all unresolved
// history, not just the current period, per the confirmed "scan everything" decision.
export async function findDisappearedSales(env: Env, currentExternalSaleIds: string[]): Promise<SalesHistoryRow[]> {
  if (currentExternalSaleIds.length === 0) {
    const { results } = await env.DB.prepare(
      "SELECT * FROM sales_history WHERE is_cancelled = 0"
    ).all<SalesHistoryRow>();
    return results;
  }

  const placeholders = currentExternalSaleIds.map(() => "?").join(",");
  const { results } = await env.DB.prepare(
    `SELECT * FROM sales_history WHERE is_cancelled = 0 AND external_sale_id NOT IN (${placeholders})`
  )
    .bind(...currentExternalSaleIds)
    .all<SalesHistoryRow>();
  return results;
}

export async function markCancelled(env: Env, externalSaleId: string, payrollId: number): Promise<void> {
  await env.DB.prepare(
    "UPDATE sales_history SET is_cancelled = 1, last_seen_payroll_id = ?, updated_at = datetime('now') WHERE external_sale_id = ?"
  )
    .bind(payrollId, externalSaleId)
    .run();
}

export async function insertFetchLog(
  env: Env,
  log: {
    payrollId: number;
    periodStart: string;
    periodEnd: string;
    recordsFetched: number;
    recordsNew: number;
    recordsChanged: number;
    recordsCancelled: number;
    status: "success" | "failed";
    error?: string;
  }
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO sales_fetch_log
       (payroll_id, period_start, period_end, records_fetched, records_new, records_changed, records_cancelled, status, error)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      log.payrollId,
      log.periodStart,
      log.periodEnd,
      log.recordsFetched,
      log.recordsNew,
      log.recordsChanged,
      log.recordsCancelled,
      log.status,
      log.error ?? null
    )
    .run();
}
