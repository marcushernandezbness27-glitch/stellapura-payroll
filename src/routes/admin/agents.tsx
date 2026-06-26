import { Hono } from "hono";
import { Layout } from "../../views/layout";
import { requireAdmin } from "../../middleware/require-admin";
import { listAllAgents, setAgentActive, setAgentRole } from "../../db/agents";
import { logEvent } from "../../services/events";
import type { AgentRole } from "../../engine/types";

const agents = new Hono<{ Bindings: Env; Variables: { adminEmail: string } }>();

agents.use("*", requireAdmin);

const ROLE_OPTIONS: AgentRole[] = ["trainee", "jr_associate", "associate", "senior_associate", "managing_partner"];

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
                  <td>
                    <form method="post" action={`/admin/agents/${a.id}/role`} style="display:flex; gap:4px;">
                      <select name="role">
                        {ROLE_OPTIONS.map((r) => (
                          <option value={r} selected={r === a.role}>{r}</option>
                        ))}
                      </select>
                      <button type="submit">Save</button>
                    </form>
                  </td>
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

agents.post("/:id/role", async (c) => {
  const id = Number(c.req.param("id"));
  const body = await c.req.formData();
  const role = String(body.get("role") ?? "");
  if (!ROLE_OPTIONS.includes(role as AgentRole)) {
    return c.text(`Invalid role: ${role}`, 400);
  }
  await setAgentRole(c.env, id, role as AgentRole);
  await logEvent(c.env, { source: "agent", level: "success", message: `Agent ${id} role changed to ${role} by ${c.get("adminEmail")}` });
  return c.redirect("/admin/agents");
});

export default agents;
