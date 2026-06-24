import { Hono } from "hono";
import { Layout } from "../../views/layout";
import { requireAdmin } from "../../middleware/require-admin";
import { listAgentRequests, getAgentRequest } from "../../db/agent-requests";

const requests = new Hono<{ Bindings: Env; Variables: { adminEmail: string } }>();

requests.use("*", requireAdmin);

// Read-only audit log — onboarding itself now happens self-service via
// /onboard/:token (see routes/public/onboard.tsx), not through admin action here.
requests.get("/", async (c) => {
  const all = await listAgentRequests(c.env);
  return c.html(
    <Layout title="Agent Requests">
      <h1>Agent Requests</h1>
      <p style="color:#888;">Read-only — applicants complete onboarding themselves via the link emailed to them.</p>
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
                  <td><a href={`/admin/requests/${r.id}`}>View</a></td>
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

  const payload = r.payload ? JSON.parse(r.payload) : null;

  return c.html(
    <Layout title={`Request #${id}`}>
      <h1>Agent Request #{id}</h1>
      <div class="panel">
        <p><strong>Name:</strong> {r.name}</p>
        <p><strong>Email:</strong> {r.email}</p>
        <p><strong>ZIP:</strong> {r.zip_code}</p>
        <p><strong>Status:</strong> <span class={`badge ${r.status === "done" ? "ok" : r.status === "failed" ? "error" : "warn"}`}>{r.status}</span></p>
        {r.comment && <p><strong>Comment:</strong> {r.comment}</p>}
        {!r.onboarding_token && <p style="color:#888;">No onboarding token on file (this request predates the self-service onboarding flow).</p>}
      </div>

      {payload && (
        <div class="panel">
          <h3>Onboarding Submission</h3>
          <table>
            <tbody>
              {Object.entries(payload).map(([key, value]) => (
                <tr><td><strong>{key}</strong></td><td>{String(value)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p><a href="/admin/requests">&lt; Back to list</a></p>
    </Layout>
  );
});

export default requests;
