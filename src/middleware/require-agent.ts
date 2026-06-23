import type { Context, Next } from "hono";
import { getCookie } from "hono/cookie";
import { verifySessionToken } from "../services/session";
import type { AgentRow } from "../db/agents";

// Resolves the session straight to a full Agent row, not just an email —
// every portal route reads agent.id off this, never from a URL param, so
// there is no path by which an agent's session can read another agent's data.
export async function requireAgent(c: Context<{ Bindings: Env; Variables: { agent: AgentRow } }>, next: Next) {
  const token = getCookie(c, "agent_session");
  if (!token) return c.redirect("/portal/login");

  const session = await verifySessionToken(c.env, token, "agent");
  if (!session) return c.redirect("/portal/login");

  const agent = await c.env.DB.prepare("SELECT * FROM agents WHERE email = ? AND is_active = 1")
    .bind(session.email)
    .first<AgentRow>();
  if (!agent) return c.redirect("/portal/login");

  c.set("agent", agent);
  await next();
}
