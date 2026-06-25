export interface PeriodTotal {
  payroll_id: number;
  start_date: string | null;
  end_date: string | null;
  total_cents: number;
  agent_count: number;
}

export async function listPeriodTotals(env: Env, limit = 12): Promise<PeriodTotal[]> {
  const { results } = await env.DB.prepare(
    `SELECT p.id AS payroll_id, p.start_date, p.end_date, p.total_cents,
            (SELECT COUNT(*) FROM payments WHERE payroll_id = p.id AND status = 'paid') AS agent_count
     FROM payrolls p
     WHERE p.status IN ('submitted','completed')
     ORDER BY p.id DESC LIMIT ?`
  )
    .bind(limit)
    .all<PeriodTotal>();
  return results;
}

export interface AgentYtdEarning {
  external_agent_id: string;
  name: string;
  ytd_cents: number;
}

export async function listAgentYtdEarnings(env: Env): Promise<AgentYtdEarning[]> {
  const yearStart = `${new Date().getUTCFullYear()}-01-01`;
  const { results } = await env.DB.prepare(
    `SELECT a.external_agent_id, a.name, COALESCE(SUM(pay.amount_cents), 0) AS ytd_cents
     FROM agents a
     LEFT JOIN payments pay ON pay.agent_id = a.id AND pay.status = 'paid'
     LEFT JOIN payrolls pr ON pr.id = pay.payroll_id AND pr.start_date >= ?
     WHERE a.is_active = 1
     GROUP BY a.id
     ORDER BY ytd_cents DESC`
  )
    .bind(yearStart)
    .all<AgentYtdEarning>();
  return results;
}

export interface HoldbackBalance {
  external_agent_id: string;
  name: string;
  holdback_cents: number;
}

export async function listHoldbackBalances(env: Env): Promise<HoldbackBalance[]> {
  const { results } = await env.DB.prepare(
    "SELECT external_agent_id, name, holdback_cents FROM agents WHERE is_active = 1 ORDER BY holdback_cents DESC"
  ).all<HoldbackBalance>();
  return results;
}

export interface CancellationTotal {
  period_start: string;
  period_end: string;
  records_cancelled: number;
}

export async function listCancellationTotals(env: Env, limit = 12): Promise<CancellationTotal[]> {
  const { results } = await env.DB.prepare(
    "SELECT period_start, period_end, records_cancelled FROM sales_fetch_log WHERE status = 'success' ORDER BY id DESC LIMIT ?"
  )
    .bind(limit)
    .all<CancellationTotal>();
  return results;
}

export interface AgentPeriodEarning {
  payroll_id: number;
  start_date: string | null;
  end_date: string | null;
  amount_cents: number;
  holdback_new_cents: number;
}

// Time-series counterpart to listAgentYtdEarnings — one row per payroll
// period instead of a single point-in-time total, so a trend can be charted.
export async function listAgentEarningsByPeriod(env: Env, externalAgentId: string, limit = 24): Promise<AgentPeriodEarning[]> {
  const { results } = await env.DB.prepare(
    `SELECT pr.id AS payroll_id, pr.start_date, pr.end_date, pay.amount_cents, pay.holdback_new_cents
     FROM payments pay
     JOIN payrolls pr ON pr.id = pay.payroll_id
     JOIN agents a ON a.id = pay.agent_id
     WHERE a.external_agent_id = ? AND pay.status = 'paid'
     ORDER BY pr.start_date DESC LIMIT ?`
  )
    .bind(externalAgentId, limit)
    .all<AgentPeriodEarning>();
  return results;
}

export interface HoldbackTrendPoint {
  payroll_id: number;
  start_date: string | null;
  holdback_new_cents: number;
}

// agents.holdback_cents is a snapshot, overwritten each period — the engine
// pays out the PRIOR period's holdback and withholds a new one (see
// calculate.ts/setAgentHoldback), so balances do NOT accumulate across
// periods. Each row's holdback_new_cents IS that period's ending balance;
// the most recent row should always equal the agent's current holdback_cents.
export async function listHoldbackTrend(env: Env, externalAgentId: string, limit = 24): Promise<HoldbackTrendPoint[]> {
  const { results } = await env.DB.prepare(
    `SELECT pr.id AS payroll_id, pr.start_date, pay.holdback_new_cents
     FROM payments pay
     JOIN payrolls pr ON pr.id = pay.payroll_id
     JOIN agents a ON a.id = pay.agent_id
     WHERE a.external_agent_id = ? AND pay.status = 'paid'
     ORDER BY pr.start_date ASC LIMIT ?`
  )
    .bind(externalAgentId, limit)
    .all<HoldbackTrendPoint>();
  return results;
}
