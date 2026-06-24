import { Hono } from "hono";
import { Layout } from "../../views/layout";
import { requireAdmin } from "../../middleware/require-admin";
import { recentEvents, logEvent } from "../../services/events";
import { listPayrolls } from "../../db/payrolls";
import { isBigQueryLive } from "../../integrations/bigquery";
import { setupAnalyticsSchema } from "../../services/analytics";
import { LOOKER_STUDIO_ADMIN_URL } from "../../constants";

const dashboard = new Hono<{ Bindings: Env; Variables: { adminEmail: string } }>();

dashboard.use("*", requireAdmin);

dashboard.get("/", async (c) => {
  const events = await recentEvents(c.env, 10);
  const payrolls = await listPayrolls(c.env, 5);
  const bigQueryLive = isBigQueryLive(c.env);

  let dbStatus: "ok" | "error" = "ok";
  try {
    await c.env.DB.prepare("SELECT 1").first();
  } catch {
    dbStatus = "error";
  }

  return c.html(
    <Layout title="Dashboard">
      <h1>Ops Command Center</h1>
      <p>Signed in as {c.get("adminEmail")} — <a href="/admin/logout">Log out</a></p>

      <div class="grid">
        <div class="panel">
          <h3>Database</h3>
          <span class={`badge ${dbStatus === "ok" ? "ok" : "error"}`}>{dbStatus === "ok" ? "Online" : "Error"}</span>
        </div>
        <div class="panel">
          <h3>Integrations</h3>
          <span class="badge warn">CRM/Payments stubbed</span>
        </div>
        <div class="panel">
          <h3>Analytics (BigQuery)</h3>
          {bigQueryLive ? (
            <span class="badge ok">Connected</span>
          ) : (
            <span class="badge warn">Not configured</span>
          )}
          {bigQueryLive && (
            <form method="post" action="/admin/setup/bigquery" style="margin-top:8px;">
              <button type="submit">Run schema setup</button>
            </form>
          )}
        </div>
        <div class="panel">
          <h3>Analytics Dashboard</h3>
          <a href={LOOKER_STUDIO_ADMIN_URL} target="_blank" rel="noopener noreferrer">Open Looker Studio report →</a>
        </div>
        <div class="panel">
          <h3>Active Payrolls</h3>
          <p style="font-size:1.6em; margin:0;">{payrolls.filter((p) => p.status !== "completed").length}</p>
        </div>
      </div>

      <div class="panel">
        <h3>Recent Payrolls</h3>
        <table>
          <thead>
            <tr><th>ID</th><th>Status</th><th>Period</th><th>Total</th><th></th></tr>
          </thead>
          <tbody>
            {payrolls.map((p) => (
              <tr>
                <td>{p.id}</td>
                <td>
                  <span class={`badge ${p.failure ? "error" : p.status === "completed" ? "ok" : "warn"}`}>{p.status}</span>
                </td>
                <td>{p.start_date} → {p.end_date}</td>
                <td>${(p.total_cents / 100).toFixed(2)}</td>
                <td><a href={`/admin/payroll/${p.id}`}>View</a></td>
              </tr>
            ))}
          </tbody>
        </table>
        <p><a href="/admin/payroll/new">+ New payroll</a></p>
      </div>

      <div class="panel">
        <h3>Recent Events</h3>
        <table>
          <thead><tr><th>Time</th><th>Level</th><th>Message</th></tr></thead>
          <tbody>
            {events.map((e: any) => (
              <tr>
                <td>{e.created_at}</td>
                <td><span class={`badge ${e.level === "error" ? "error" : e.level === "success" ? "ok" : "warn"}`}>{e.level}</span></td>
                <td>{e.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Layout>
  );
});

dashboard.post("/setup/bigquery", async (c) => {
  try {
    await setupAnalyticsSchema(c.env);
    await logEvent(c.env, { source: "analytics", level: "success", message: "BigQuery schema setup completed" });
  } catch (err) {
    await logEvent(c.env, { source: "analytics", level: "error", message: `BigQuery schema setup failed: ${(err as Error).message}` });
  }
  return c.redirect("/admin");
});

dashboard.get("/setup/bigquery/verify", async (c) => {
  const { BigQueryClient } = await import("../../integrations/bigquery");
  const bq = new BigQueryClient(c.env);
  const runs = await bq.query("SELECT payroll_id, status, total_cents, agent_count FROM stellapura_analytics.payroll_runs ORDER BY recorded_at DESC LIMIT 20");
  const commissions = await bq.query("SELECT COUNT(*) as count FROM stellapura_analytics.agent_commissions");
  const latestExternalIds = await bq.query("SELECT payroll_id, agent_id, external_agent_id, amount_cents FROM stellapura_analytics.agent_commissions ORDER BY recorded_at DESC LIMIT 4");
  return c.json({ runs, commissions, latestExternalIds });
});

export default dashboard;
