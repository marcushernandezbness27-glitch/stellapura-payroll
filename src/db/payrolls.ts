export type PayrollStatus = "initiated" | "processing" | "calculated" | "submitted" | "completed";

export interface PayrollRow {
  id: number;
  status: PayrollStatus;
  start_date: string | null;
  end_date: string | null;
  total_cents: number;
  failure: number;
  failure_count: number;
  hold_until: string | null;
  hold_reason: string | null;
  engine_version: string | null;
  is_active: number;
  created_at: string;
}

// Explicit state machine — an invalid transition is a bug, not a silent no-op.
const VALID_TRANSITIONS: Record<PayrollStatus, PayrollStatus[]> = {
  initiated: ["processing"],
  // "processing" is shared by both the calculate and submit workflows — the
  // caller picks the destination based on which step failed:
  //   calculate: success -> calculated, failure -> initiated
  //   submit:    success -> submitted,  failure -> calculated (calc data still valid)
  processing: ["calculated", "submitted", "initiated"],
  calculated: ["processing"],
  submitted: ["completed", "processing"], // back to processing if resubmission needed
  completed: [],
};

export async function createPayroll(env: Env, startDate: string, endDate: string): Promise<number> {
  const result = await env.DB.prepare(
    "INSERT INTO payrolls (status, start_date, end_date) VALUES ('initiated', ?, ?) RETURNING id"
  )
    .bind(startDate, endDate)
    .first<{ id: number }>();
  if (!result) throw new Error("Failed to create payroll");
  return result.id;
}

export async function getPayroll(env: Env, id: number): Promise<PayrollRow | null> {
  const row = await env.DB.prepare("SELECT * FROM payrolls WHERE id = ?").bind(id).first<PayrollRow>();
  return row ?? null;
}

export async function listPayrolls(env: Env, limit = 25): Promise<PayrollRow[]> {
  const { results } = await env.DB.prepare(
    "SELECT * FROM payrolls WHERE is_active = 1 ORDER BY id DESC LIMIT ?"
  )
    .bind(limit)
    .all<PayrollRow>();
  return results;
}

export async function transitionPayrollStatus(
  env: Env,
  id: number,
  toStatus: PayrollStatus,
  opts: { failure?: boolean; totalCents?: number; engineVersion?: string } = {}
): Promise<void> {
  const payroll = await getPayroll(env, id);
  if (!payroll) throw new Error(`Payroll ${id} not found`);

  const allowed = VALID_TRANSITIONS[payroll.status];
  if (!allowed.includes(toStatus)) {
    throw new Error(`Invalid payroll transition: ${payroll.status} -> ${toStatus}`);
  }

  await env.DB.prepare(
    `UPDATE payrolls SET
       status = ?,
       failure = ?,
       total_cents = COALESCE(?, total_cents),
       engine_version = COALESCE(?, engine_version),
       failure_count = failure_count + ?,
       updated_at = datetime('now')
     WHERE id = ?`
  )
    .bind(
      toStatus,
      opts.failure ? 1 : 0,
      opts.totalCents ?? null,
      opts.engineVersion ?? null,
      opts.failure ? 1 : 0,
      id
    )
    .run();
}
