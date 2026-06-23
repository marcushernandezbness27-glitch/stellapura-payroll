import type { Context, Next } from "hono";
import { getCookie } from "hono/cookie";
import { verifySessionToken } from "../services/session";

export async function requireAdmin(c: Context<{ Bindings: Env; Variables: { adminEmail: string } }>, next: Next) {
  const token = getCookie(c, "admin_session");
  if (!token) return c.redirect("/admin/login");

  const session = await verifySessionToken(c.env, token, "admin");
  if (!session) return c.redirect("/admin/login");

  c.set("adminEmail", session.email);
  await next();
}
