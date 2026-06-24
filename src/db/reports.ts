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
