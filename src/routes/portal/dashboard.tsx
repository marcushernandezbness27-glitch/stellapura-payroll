import { Hono } from "hono";
import { PublicLayout } from "../../views/public-layout";
import { requireAgent } from "../../middleware/require-agent";
import { listPaymentsForAgent, getAgentLifetimeEarnings, getAgentYtdEarnings } from "../../db/payments";
import { listHoldbackTrend } from "../../db/reports";
import type { AgentRow } from "../../db/agents";

const portalDashboard = new Hono<{ Bindings: Env; Variables: { agent: AgentRow } }>();

// Wildcard, not an exact-path match — consistent with every other protected
// router in the app (dashboard.use("*", ...), payroll.use("*", ...), etc.).
// An exact match here would silently fail to cover any future route added to
// this file, e.g. /portal/payments or /portal/profile.
portalDashboard.use("/portal/*", requireAgent);
portalDashboard.use("/portal", requireAgent);

portalDashboard.get("/portal", async (c) => {
  const agent = c.get("agent");
  const payments = await listPaymentsForAgent(c.env, agent.id);
  const lifetimeCents = await getAgentLifetimeEarnings(c.env, agent.id);
  const ytdCents = await getAgentYtdEarnings(c.env, agent.id);
  const holdbackTrend = await listHoldbackTrend(c.env, agent.external_agent_id);
  const lastPayment = payments[0] ?? null;

  return c.html(
    <PublicLayout title="Your Earnings" description="View your commission earnings.">
      <section class="section">
        <h1>Welcome back, {agent.name}</h1>
        <p><a href="/portal/logout">Log out</a></p>

        <div class="cards">
          <div class="card">
            <h3>Lifetime Earnings</h3>
            <p style="font-size:1.6em; margin:0;">${(lifetimeCents / 100).toFixed(2)}</p>
          </div>
          <div class="card">
            <h3>Year-to-Date</h3>
            <p style="font-size:1.6em; margin:0;">${(ytdCents / 100).toFixed(2)}</p>
          </div>
          <div class="card">
            <h3>Last Payment</h3>
            <p style="font-size:1.6em; margin:0;">{lastPayment ? `$${(lastPayment.amount_cents / 100).toFixed(2)}` : "—"}</p>
            {lastPayment && <p style="color:#888;">{lastPayment.start_date} → {lastPayment.end_date}</p>}
          </div>
          <div class="card">
            <h3>Holdback Balance</h3>
            <p style="font-size:1.6em; margin:0;">${(agent.holdback_cents / 100).toFixed(2)}</p>
          </div>
        </div>
      </section>

      <section class="section">
        <h2>Earnings History</h2>
        <table style="width:100%; border-collapse:collapse;">
          <thead>
            <tr style="text-align:left; border-bottom:2px solid #eee;">
              <th style="padding:8px;">Period</th>
              <th style="padding:8px;">Amount</th>
              <th style="padding:8px;">Holdback</th>
            </tr>
          </thead>
          <tbody>
            {payments.length === 0 ? (
              <tr><td colspan={3} style="padding:8px;">No payments yet</td></tr>
            ) : (
              payments.map((p) => (
                <tr style="border-bottom:1px solid #eee;">
                  <td style="padding:8px;">{p.start_date} → {p.end_date}</td>
                  <td style="padding:8px;">${(p.amount_cents / 100).toFixed(2)}</td>
                  <td style="padding:8px;">${(p.holdback_new_cents / 100).toFixed(2)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>

      <section class="section">
        <h2>Holdback Balance by Period</h2>
        <table style="width:100%; border-collapse:collapse;">
          <thead>
            <tr style="text-align:left; border-bottom:2px solid #eee;">
              <th style="padding:8px;">Period Start</th>
              <th style="padding:8px;">Holdback Balance</th>
            </tr>
          </thead>
          <tbody>
            {holdbackTrend.length === 0 ? (
              <tr><td colspan={2} style="padding:8px;">No history yet</td></tr>
            ) : (
              holdbackTrend.map((h) => (
                <tr style="border-bottom:1px solid #eee;">
                  <td style="padding:8px;">{h.start_date}</td>
                  <td style="padding:8px;">${(h.holdback_new_cents / 100).toFixed(2)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
    </PublicLayout>
  );
});

export default portalDashboard;
