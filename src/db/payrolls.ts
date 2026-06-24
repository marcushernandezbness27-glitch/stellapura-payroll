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
  engine_input_json: string | null;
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

// The read (getPayroll) and the write are still two separate D1 round trips,
// but the write's WHERE clause re-checks status = the value just read — so if
// a concurrent call already moved the payroll to a different status in between,
// this UPDATE affects zero rows and we throw instead of silently believing the
// transition succeeded. This is what actually closes the race: without it, two
// concurrent calculatePayroll/submitPayroll calls could both pass the earlier
// VALID_TRANSITIONS check and both proceed to do real work (duplicate payment
// rows, duplicate processor calls) before either write landed.
export async function transitionPayrollStatus(
  env: Env,
  id: number,
  toStatus: PayrollStatus,
  opts: { failure?: boolean; totalCents?: number; engineVersion?: string; engineInputJson?: string } = {}
): Promise<void> {
  const payroll = await getPayroll(env, id);
  if (!payroll) throw new Error(`Payroll ${id} not found`);

  const allowed = VALID_TRANSITIONS[payroll.status];
  if (!allowed.includes(toStatus)) {
    throw new Error(`Invalid payroll transition: ${payroll.status} -> ${toStatus}`);
  }

  const result = await env.DB.prepare(
    `UPDATE payrolls SET
       status = ?,
       failure = ?,
       total_cents = COALESCE(?, total_cents),
       engine_version = COALESCE(?, engine_version),
       engine_input_json = COALESCE(?, engine_input_json),
       failure_count = failure_count + ?,
       updated_at = datetime('now')
     WHERE id = ? AND status = ?`
  )
    .bind(
      toStatus,
      opts.failure ? 1 : 0,
      opts.totalCents ?? null,
      opts.engineVersion ?? null,
      opts.engineInputJson ?? null,
      opts.failure ? 1 : 0,
      id,
      payroll.status
    )
    .run();

  if ((result.meta.changes ?? 0) === 0) {
    throw new Error(
      `Concurrent modification: payroll ${id} status changed before the transition to "${toStatus}" could be applied — refusing to proceed`
    );
  }
}
