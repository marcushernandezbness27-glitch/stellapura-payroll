import { Hono } from "hono";
import { Layout } from "../../views/layout";
import { requireAdmin } from "../../middleware/require-admin";
import { createPayroll, getPayroll, listPayrolls, transitionPayrollStatus } from "../../db/payrolls";
import { listPaymentsForPayroll } from "../../db/payments";
import { calculatePayroll } from "../../services/calculate";
import { submitPayroll, retryPayment } from "../../services/submit";
import { sendCommissionNotifications } from "../../services/notifications";
import { diffAgainstPreviousPayroll } from "../../services/diff";
import { getLogRoomStub } from "../../services/log-room";
import { listEngineVersions } from "../../engine/registry";

const payroll = new Hono<{ Bindings: Env; Variables: { adminEmail: string } }>();

payroll.use("*", requireAdmin);

payroll.get("/", async (c) => {
  const payrolls = await listPayrolls(c.env, 50);
  return c.html(
    <Layout title="Payrolls">
      <h1>Payrolls</h1>
      <p><a href="/admin/payroll/new">+ New payroll</a></p>
      <div class="panel">
        <table>
          <thead><tr><th>ID</th><th>Status</th><th>Period</th><th>Total</th><th></th></tr></thead>
          <tbody>
            {payrolls.map((p) => (
              <tr>
                <td>{p.id}</td>
                <td><span class={`badge ${p.failure ? "error" : p.status === "completed" ? "ok" : "warn"}`}>{p.status}</span></td>
                <td>{p.start_date} → {p.end_date}</td>
                <td>${(p.total_cents / 100).toFixed(2)}</td>
                <td><a href={`/admin/payroll/${p.id}`}>View</a></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Layout>
  );
});

payroll.get("/new", (c) => {
  return c.html(
    <Layout title="New Payroll">
      <h1>New Payroll</h1>
      <div class="panel">
        <form method="post" action="/admin/payroll">
          <label>Start <input type="date" name="start" required /></label>
          <label>End <input type="date" name="end" required /></label>
          <button type="submit">Create</button>
        </form>
      </div>
    </Layout>
  );
});

payroll.post("/", async (c) => {
  const body = await c.req.formData();
  const start = String(body.get("start"));
  const end = String(body.get("end"));
  const id = await createPayroll(c.env, start, end);
  return c.redirect(`/admin/payroll/${id}`);
});

payroll.get("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const p = await getPayroll(c.env, id);
  if (!p) return c.text("Not found", 404);
  const payments = await listPaymentsForPayroll(c.env, id);
  const diff = payments.length > 0 ? await diffAgainstPreviousPayroll(c.env, id) : null;
  // Only a meaningful comparison if there actually was a previous payroll —
  // otherwise every agent would spuriously show as "new".
  const diffByAgent = new Map(diff?.previousPayrollId ? diff.entries.map((e) => [e.agentId, e]) : []);
  const hasFailedPayments = payments.some((pay) => pay.status === "failed");

  return c.html(
    <Layout title={`Payroll #${id}`}>
      <h1>Payroll #{id}</h1>
      <div class="panel">
        <p>
          Status: <span id="payroll-status-badge" class={`badge ${p.failure ? "error" : p.status === "completed" ? "ok" : "warn"}`}>{p.status}</span>
          {p.failure && <span style="color:#b3261e"> (failed — {p.failure_count} attempt(s))</span>}
        </p>
        <p>Period: {p.start_date} → {p.end_date}</p>
        <p>Total: ${(p.total_cents / 100).toFixed(2)} (engine {p.engine_version ?? "—"})</p>
        <div class="actions-row" style="display:flex; gap:8px; align-items:center;">
          {p.status === "initiated" && (
            <>
              <select id="engine-version-select">
                {(await listEngineVersions(c.env)).map((v) => (
                  <option value={v}>{v}</option>
                ))}
              </select>
              <button class="run-action-btn" data-payroll-id={id} data-action="calculate">Calculate</button>
            </>
          )}
          {p.status === "calculated" && !hasFailedPayments && (
            <button class="run-action-btn" data-payroll-id={id} data-action="submit">Submit</button>
          )}
          {p.status === "calculated" && hasFailedPayments && (
            <button class="run-action-btn" data-payroll-id={id} data-action="submit">Retry submission</button>
          )}
          {p.status === "submitted" && !hasFailedPayments && (
            <form method="post" action={`/admin/payroll/${id}/complete`}>
              <button type="submit">Mark Completed</button>
            </form>
          )}
        </div>
      </div>

      {diff && diff.previousPayrollId && (
        <div class="panel">
          <h3>Δ vs Payroll #{diff.previousPayrollId}</h3>
          <p>
            {diff.entries.filter((e) => e.flag === "new").length} new agent(s) ·{" "}
            {diff.entries.filter((e) => e.flag === "missing").length} missing agent(s) ·{" "}
            {diff.entries.filter((e) => e.flag === "changed").length} flagged change(s) (&gt;20%)
          </p>
        </div>
      )}

      <div id="log-panel" class="panel" style="display:none">
        <h3>Live Log</h3>
        <pre id="log-window" style="background:#0d1117; color:#c9d1d9; padding:12px; border-radius:6px; height:200px; overflow-y:auto; font-size:0.85em;"></pre>
      </div>

      <div class="panel">
        <h3>Commissions</h3>
        <table>
          <thead><tr><th>Agent ID</th><th>Amount</th><th>Holdback Prior</th><th>Holdback New</th><th>Status</th><th>Δ</th><th></th></tr></thead>
          <tbody>
            {payments.length === 0 ? (
              <tr><td colspan={7}>No commission records yet</td></tr>
            ) : (
              payments.map((pay) => {
                const d = diffByAgent.get(pay.agent_id);
                return (
                  <tr>
                    <td>{pay.agent_id}</td>
                    <td>${(pay.amount_cents / 100).toFixed(2)}</td>
                    <td>${(pay.holdback_prior_cents / 100).toFixed(2)}</td>
                    <td>${(pay.holdback_new_cents / 100).toFixed(2)}</td>
                    <td>
                      <span class={`badge ${pay.status === "failed" ? "error" : pay.status === "paid" ? "ok" : "warn"}`}>{pay.status}</span>
                      {pay.comment && <div style="font-size:0.8em; color:#888;">{pay.comment}</div>}
                    </td>
                    <td>
                      {!diff?.previousPayrollId && "—"}
                      {d?.flag === "new" && <span class="badge warn">new</span>}
                      {d?.flag === "missing" && <span class="badge error">missing</span>}
                      {d?.flag === "changed" && (
                        <span class="badge error">{d.changePct === null ? "sign flip" : `${d.changePct.toFixed(0)}%`}</span>
                      )}
                      {diff?.previousPayrollId && (!d || d.flag === "stable") && <span class="badge ok">stable</span>}
                    </td>
                    <td>
                      {pay.status === "failed" && (
                        <button class="retry-payment-btn" data-payment-id={pay.id} data-payroll-id={id}>Retry</button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      <p><a href="/admin/payroll">&lt; Back to list</a></p>

      <script dangerouslySetInnerHTML={{
        __html: `
        (function () {
          const logPanel = document.getElementById("log-panel");
          const logWindow = document.getElementById("log-window");

          function appendLog(text, level) {
            const line = document.createElement("div");
            line.textContent = text;
            line.style.color = level === "error" ? "#ff7b72" : level === "warning" ? "#d29922" : level === "success" ? "#3fb950" : "#c9d1d9";
            logWindow.appendChild(line);
            logWindow.scrollTop = logWindow.scrollHeight;
          }

          function connectAndRun(payrollId, endpoint, formBody) {
            logPanel.style.display = "block";
            const protocol = window.location.protocol === "https:" ? "wss" : "ws";
            const ws = new WebSocket(protocol + "://" + window.location.host + "/admin/payroll/" + payrollId + "/logs");

            ws.onmessage = function (event) {
              let payload;
              try { payload = JSON.parse(event.data); } catch (e) { return; }
              appendLog(payload.message, payload.level);
              if (payload.action === "finished") {
                setTimeout(function () { window.location.reload(); }, 1200);
              }
            };

            ws.onopen = function () {
              const opts = { method: "POST" };
              if (formBody) {
                opts.headers = { "Content-Type": "application/x-www-form-urlencoded" };
                opts.body = formBody;
              }
              fetch("/admin/payroll/" + payrollId + "/" + endpoint, opts);
            };
          }

          document.querySelectorAll(".run-action-btn").forEach(function (btn) {
            btn.addEventListener("click", function () {
              btn.disabled = true;
              const action = btn.getAttribute("data-action");
              let formBody = null;
              if (action === "calculate") {
                const select = document.getElementById("engine-version-select");
                if (select) formBody = "engineVersion=" + encodeURIComponent(select.value);
              }
              connectAndRun(btn.getAttribute("data-payroll-id"), action, formBody);
            });
          });

          document.querySelectorAll(".retry-payment-btn").forEach(function (btn) {
            btn.addEventListener("click", function () {
              btn.disabled = true;
              const paymentId = btn.getAttribute("data-payment-id");
              const payrollId = btn.getAttribute("data-payroll-id");
              fetch("/admin/payroll/" + payrollId + "/payment/" + paymentId + "/retry", { method: "POST" })
                .then(function () { window.location.reload(); });
            });
          });
        })();
        `
      }} />
    </Layout>
  );
});

payroll.get("/:id/logs", async (c) => {
  const id = Number(c.req.param("id"));
  const stub = getLogRoomStub(c.env, id);
  return stub.fetch(c.req.raw);
});

payroll.post("/:id/calculate", async (c) => {
  const id = Number(c.req.param("id"));
  let engineVersion: string | undefined;
  try {
    const body = await c.req.parseBody();
    engineVersion = typeof body.engineVersion === "string" ? body.engineVersion : undefined;
  } catch {
    // No body sent — fall back to the engine's own default.
  }
  await calculatePayroll(c.env, id, engineVersion);
  return c.json({ ok: true });
});

payroll.post("/:id/submit", async (c) => {
  const id = Number(c.req.param("id"));
  await submitPayroll(c.env, id);
  return c.json({ ok: true });
});

payroll.post("/:id/complete", async (c) => {
  const id = Number(c.req.param("id"));
  // The "Mark Completed" button is only rendered when !hasFailedPayments, but
  // that's a UI gate only — a direct POST must re-check server-side, or a
  // payroll with unresolved failed payments could be marked complete with no
  // recovery path, since "completed" is a terminal state in the state machine.
  const payments = await listPaymentsForPayroll(c.env, id);
  const unsettled = payments.filter((p) => p.status !== "paid" && p.status !== "skipped");
  if (unsettled.length > 0) {
    return c.text(`Cannot complete: ${unsettled.length} payment(s) are not yet settled (status: ${unsettled.map((p) => p.status).join(", ")})`, 409);
  }

  await transitionPayrollStatus(c.env, id, "completed");
  await sendCommissionNotifications(c.env, id);
  return c.redirect(`/admin/payroll/${id}`);
});

payroll.post("/:id/payment/:paymentId/retry", async (c) => {
  const paymentId = Number(c.req.param("paymentId"));
  await retryPayment(c.env, paymentId);
  return c.json({ ok: true });
});

export default payroll;
