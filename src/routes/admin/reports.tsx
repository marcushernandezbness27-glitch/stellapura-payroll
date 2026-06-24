import { Hono } from "hono";
import { Layout } from "../../views/layout";
import { requireAdmin } from "../../middleware/require-admin";
import { listPeriodTotals, listAgentYtdEarnings, listHoldbackBalances, listCancellationTotals } from "../../db/reports";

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
              <tr><td>{a.name} ({a.external_agent_id})</td><td>${(a.ytd_cents / 100).toFixed(2)}</td></tr>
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

export default reports;
