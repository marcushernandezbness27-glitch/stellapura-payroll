import { Hono } from "hono";
import { Layout } from "../../views/layout";
import { requireAdmin } from "../../middleware/require-admin";
import { listAgentRequests, getAgentRequest, setAgentRequestStatus } from "../../db/agent-requests";
import { upsertAgent } from "../../db/agents";
import { getEmailClient, isEmailLive } from "../../integrations";
import { logEvent } from "../../services/events";

const requests = new Hono<{ Bindings: Env; Variables: { adminEmail: string } }>();

requests.use("*", requireAdmin);

requests.get("/", async (c) => {
  const all = await listAgentRequests(c.env);
  return c.html(
    <Layout title="Agent Requests">
      <h1>Agent Requests</h1>
      <div class="panel">
        <table>
          <thead><tr><th>ID</th><th>Name</th><th>Email</th><th>ZIP</th><th>Status</th><th>Submitted</th><th></th></tr></thead>
          <tbody>
            {all.length === 0 ? (
              <tr><td colspan={7}>No requests yet</td></tr>
            ) : (
              all.map((r) => (
                <tr>
                  <td>{r.id}</td>
                  <td>{r.name}</td>
                  <td>{r.email}</td>
                  <td>{r.zip_code}</td>
                  <td><span class={`badge ${r.status === "done" ? "ok" : r.status === "failed" ? "error" : "warn"}`}>{r.status}</span></td>
                  <td>{r.created_at}</td>
                  <td>{r.status === "pending" && <a href={`/admin/requests/${r.id}`}>Review</a>}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </Layout>
  );
});

requests.get("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const r = await getAgentRequest(c.env, id);
  if (!r) return c.text("Not found", 404);

  return c.html(
    <Layout title={`Request #${id}`}>
      <h1>Agent Request #{id}</h1>
      <div class="panel">
        <p><strong>Name:</strong> {r.name}</p>
        <p><strong>Email:</strong> {r.email}</p>
        <p><strong>ZIP:</strong> {r.zip_code}</p>
        <p><strong>Status:</strong> <span class={`badge ${r.status === "done" ? "ok" : r.status === "failed" ? "error" : "warn"}`}>{r.status}</span></p>
      </div>

      {r.status === "pending" && (
        <div class="panel">
          <h3>Approve &amp; Onboard</h3>
          <form method="post" action={`/admin/requests/${id}/approve`}>
            <label>External Agent ID <input type="text" name="externalAgentId" required /></label>
            <label>Role
              <select name="role" required>
                <option value="trainee">Trainee</option>
                <option value="jr_associate">Jr Associate</option>
                <option value="senior_associate">Senior Associate</option>
                <option value="managing_partner">Managing Partner</option>
              </select>
            </label>
            <button type="submit">Approve</button>
          </form>
          <form method="post" action={`/admin/requests/${id}/reject`} style="margin-top:10px;">
            <input type="text" name="reason" placeholder="Rejection reason" />
            <button type="submit">Reject</button>
          </form>
        </div>
      )}
      <p><a href="/admin/requests">&lt; Back to list</a></p>
    </Layout>
  );
});

requests.post("/:id/approve", async (c) => {
  const id = Number(c.req.param("id"));
  const r = await getAgentRequest(c.env, id);
  if (!r) return c.text("Not found", 404);

  const body = await c.req.formData();
  const externalAgentId = String(body.get("externalAgentId") ?? "").trim();
  const role = String(body.get("role") ?? "trainee") as "trainee" | "jr_associate" | "senior_associate" | "managing_partner";

  await upsertAgent(c.env, { externalAgentId, name: r.name, email: r.email, role });
  await setAgentRequestStatus(c.env, id, "done", `Onboarded as agent ${externalAgentId}`);
  await logEvent(c.env, { source: "agent_request", level: "success", message: `Approved request #${id} → agent ${externalAgentId}` });

  if (isEmailLive(c.env)) {
    await getEmailClient(c.env).send({
      to: r.email,
      subject: "You're onboarded!",
      html: `<p>Hi ${r.name},</p><p>Your application has been approved. You're now active in the Stellapura sales network and will be included in upcoming payroll runs.</p>`,
    });
  }

  return c.redirect("/admin/requests");
});

requests.post("/:id/reject", async (c) => {
  const id = Number(c.req.param("id"));
  const r = await getAgentRequest(c.env, id);
  if (!r) return c.text("Not found", 404);

  const body = await c.req.formData();
  const reason = String(body.get("reason") ?? "Not approved").trim();

  await setAgentRequestStatus(c.env, id, "failed", reason);
  await logEvent(c.env, { source: "agent_request", level: "warning", message: `Rejected request #${id}: ${reason}` });

  return c.redirect("/admin/requests");
});

export default requests;
