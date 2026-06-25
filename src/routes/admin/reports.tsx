import { Hono } from "hono";
import { Layout } from "../../views/layout";
import { requireAdmin } from "../../middleware/require-admin";
import {
  listPeriodTotals,
  listAgentYtdEarnings,
  listHoldbackBalances,
  listCancellationTotals,
  listAgentEarningsByPeriod,
  listHoldbackTrend,
} from "../../db/reports";

const reports = new Hono<{ Bindings: Env; Variables: { adminEmail: string } }>();

reports.use("*", requireAdmin);

reports.get("/", async (c) => {
  const [periods, ytd, holdbacks, cancellations] = await Promise.all([
    listPeriodTotals(c.env),
    listAgentYtdEarnings(c.env),
    listHoldbackBalances(c.env),
    listCancellationTotals(c.env),
  ]);

  return c.html(
    <Layout title="Reports">
      <h1>Reports</h1>

      <div class="panel">
        <h3>Recent Payroll Totals</h3>
        <table>
          <thead><tr><th>Payroll</th><th>Period</th><th>Agents Paid</th><th>Total</th></tr></thead>
          <tbody>
            {periods.map((p) => (
              <tr><td><a href={`/admin/payroll/${p.payroll_id}`}>#{p.payroll_id}</a></td><td>{p.start_date} → {p.end_date}</td><td>{p.agent_count}</td><td>${(p.total_cents / 100).toFixed(2)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>

      <div class="panel">
        <h3>Agent Year-to-Date Earnings</h3>
        <table>
          <thead><tr><th>Agent</th><th>YTD Earnings</th></tr></thead>
          <tbody>
            {ytd.map((a) => (
              <tr><td><a href={`/admin/reports/agent/${a.external_agent_id}`}>{a.name} ({a.external_agent_id})</a></td><td>${(a.ytd_cents / 100).toFixed(2)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>

      <div class="panel">
        <h3>Current Holdback Balances</h3>
        <table>
          <thead><tr><th>Agent</th><th>Holdback Balance</th></tr></thead>
          <tbody>
            {holdbacks.map((h) => (
              <tr><td>{h.name} ({h.external_agent_id})</td><td>${(h.holdback_cents / 100).toFixed(2)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>

      <div class="panel">
        <h3>Recent Cancellation Detections</h3>
        <table>
          <thead><tr><th>Period</th><th>Cancellations Detected</th></tr></thead>
          <tbody>
            {cancellations.length === 0 ? (
              <tr><td colspan={2}>No fetch history yet</td></tr>
            ) : (
              cancellations.map((cnl) => (
                <tr><td>{cnl.period_start} → {cnl.period_end}</td><td>{cnl.records_cancelled}</td></tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </Layout>
  );
});

reports.get("/agent/:externalAgentId", async (c) => {
  const externalAgentId = c.req.param("externalAgentId");
  const [earnings, holdbackTrend] = await Promise.all([
    listAgentEarningsByPeriod(c.env, externalAgentId),
    listHoldbackTrend(c.env, externalAgentId),
  ]);

  return c.html(
    <Layout title={`Agent ${externalAgentId} Trends`}>
      <h1>Agent {externalAgentId} — Earnings &amp; Holdback Trends</h1>
      <p><a href="/admin/reports">&lt; Back to Reports</a></p>

      <div class="panel">
        <h3>Earnings by Period</h3>
        <table>
          <thead><tr><th>Payroll</th><th>Period</th><th>Amount Paid</th><th>Holdback Applied</th></tr></thead>
          <tbody>
            {earnings.length === 0 ? (
              <tr><td colspan={4}>No paid periods yet</td></tr>
            ) : (
              earnings.map((e) => (
                <tr>
                  <td><a href={`/admin/payroll/${e.payroll_id}`}>#{e.payroll_id}</a></td>
                  <td>{e.start_date} → {e.end_date}</td>
                  <td>${(e.amount_cents / 100).toFixed(2)}</td>
                  <td>${(e.holdback_new_cents / 100).toFixed(2)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div class="panel">
        <h3>Holdback Balance by Period (oldest first — each period's balance replaces the prior one, not cumulative)</h3>
        <table>
          <thead><tr><th>Payroll</th><th>Period Start</th><th>Holdback Balance</th></tr></thead>
          <tbody>
            {holdbackTrend.length === 0 ? (
              <tr><td colspan={3}>No paid periods yet</td></tr>
            ) : (
              holdbackTrend.map((h) => (
                <tr>
                  <td><a href={`/admin/payroll/${h.payroll_id}`}>#{h.payroll_id}</a></td>
                  <td>{h.start_date}</td>
                  <td>${(h.holdback_new_cents / 100).toFixed(2)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </Layout>
  );
});

export default reports;
