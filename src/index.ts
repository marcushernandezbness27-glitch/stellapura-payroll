import { Hono } from "hono";
import { logEvent } from "./services/events";
import adminAuth from "./routes/admin/auth";
import adminDashboard from "./routes/admin/dashboard";
import adminPayroll from "./routes/admin/payroll";
import adminRequests from "./routes/admin/requests";
import adminAgents from "./routes/admin/agents";
import oidc from "./routes/oidc";
import publicSite from "./routes/public/site";
import publicRegister from "./routes/public/register";
import publicOnboard from "./routes/public/onboard";
import portalAuth from "./routes/portal/auth";
import portalDashboard from "./routes/portal/dashboard";
import caseStudy from "./routes/public/case-study";
import favicon from "./routes/favicon";
export { LogRoom } from "./durable/log-room";

const app = new Hono<{ Bindings: Env }>();

app.route("/", favicon);
app.route("/", oidc);
app.route("/", caseStudy);
app.route("/", publicSite);
app.route("/", publicRegister);
app.route("/", publicOnboard);
app.route("/", portalAuth);
app.route("/", portalDashboard);
app.route("/admin", adminAuth);
app.route("/admin", adminDashboard);
app.route("/admin/payroll", adminPayroll);
app.route("/admin/requests", adminRequests);
app.route("/admin/agents", adminAgents);

app.get("/health", (c) => c.json({ status: "ok" }));

app.get("/api/status", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, status, created_at FROM payrolls ORDER BY id DESC LIMIT 1"
  ).all();
  return c.json({ latestPayroll: results[0] ?? null });
});

app.onError(async (err, c) => {
  await logEvent(c.env, { source: "worker", level: "error", message: err.message });
  return c.json({ error: "Internal error" }, 500);
});

export default app;
