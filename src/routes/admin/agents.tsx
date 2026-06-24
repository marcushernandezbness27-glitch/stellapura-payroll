import { Hono } from "hono";
import { Layout } from "../../views/layout";
import { requireAdmin } from "../../middleware/require-admin";
import { listAllAgents, setAgentActive } from "../../db/agents";
import { logEvent } from "../../services/events";

const agents = new Hono<{ Bindings: Env; Variables: { adminEmail: string } }>();

agents.use("*", requireAdmin);

agents.get("/", async (c) => {
  const all = await listAllAgents(c.env);
  return c.html(
    <Layout title="Agents">
      <h1>Agents</h1>
      <div class="panel">
        <table>
          <thead><tr><th>ID</th><th>External ID</th><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Holdback</th><th></th></tr></thead>
          <tbody>
            {all.length === 0 ? (
              <tr><td colspan={8}>No agents yet</td></tr>
            ) : (
              all.map((a) => (
                <tr>
                  <td>{a.id}</td>
                  <td>{a.external_agent_id}</td>
                  <td>{a.name}</td>
                  <td>{a.email}</td>
                  <td>{a.role}</td>
                  <td><span class={`badge ${a.is_active ? "ok" : "error"}`}>{a.is_active ? "active" : "deactivated"}</span></td>
                  <td>${(a.holdback_cents / 100).toFixed(2)}</td>
                  <td>
                    <form method="post" action={`/admin/agents/${a.id}/${a.is_active ? "deactivate" : "reactivate"}`}>
                      <button type="submit">{a.is_active ? "Deactivate" : "Reactivate"}</button>
                    </form>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </Layout>
  );
});

agents.post("/:id/deactivate", async (c) => {
  const id = Number(c.req.param("id"));
  await setAgentActive(c.env, id, false);
  await logEvent(c.env, { source: "agent", level: "warning", message: `Agent ${id} deactivated by ${c.get("adminEmail")}` });
  return c.redirect("/admin/agents");
});

agents.post("/:id/reactivate", async (c) => {
  const id = Number(c.req.param("id"));
  await setAgentActive(c.env, id, true);
  await logEvent(c.env, { source: "agent", level: "success", message: `Agent ${id} reactivated by ${c.get("adminEmail")}` });
  return c.redirect("/admin/agents");
});

export default agents;
