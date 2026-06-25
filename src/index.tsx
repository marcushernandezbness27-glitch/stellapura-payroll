import { Hono } from "hono";
import { logEvent } from "./services/events";
import { PublicLayout } from "./views/public-layout";
import adminAuth from "./routes/admin/auth";
import adminDashboard from "./routes/admin/dashboard";
import adminPayroll from "./routes/admin/payroll";
import adminRequests from "./routes/admin/requests";
import adminAgents from "./routes/admin/agents";
import adminAdmins from "./routes/admin/admins";
import adminEngines from "./routes/admin/engines";
import adminSettings from "./routes/admin/settings";
import adminReports from "./routes/admin/reports";
import oidc from "./routes/oidc";
import publicSite from "./routes/public/site";
import publicRegister from "./routes/public/register";
import publicOnboard from "./routes/public/onboard";
import portalAuth from "./routes/portal/auth";
import portalDashboard from "./routes/portal/dashboard";
import caseStudy from "./routes/public/case-study";
import favicon from "./routes/favicon";
export { LogRoom } from "./durable/log-room";
import { scheduled } from "./scheduled";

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
app.route("/admin/admins", adminAdmins);
app.route("/admin/engines", adminEngines);
app.route("/admin/settings", adminSettings);
app.route("/admin/reports", adminReports);

app.get("/health", (c) => c.json({ status: "ok" }));

app.get("/api/status", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, status, created_at FROM payrolls ORDER BY id DESC LIMIT 1"
  ).all();
  return c.json({ latestPayroll: results[0] ?? null });
});

function isApiLikePath(path: string): boolean {
  return path.startsWith("/admin") || path.startsWith("/api") || path.startsWith("/.well-known");
}

app.notFound((c) => {
  if (isApiLikePath(c.req.path)) {
    return c.json({ error: "Not found" }, 404);
  }
  return c.html(
    <PublicLayout title="Page Not Found" description="This page doesn't exist.">
      <section class="section" style="text-align:center;">
        <h1>Page not found</h1>
        <p>The page you're looking for doesn't exist or may have moved.</p>
        <p><a href="/">Back to home</a></p>
      </section>
    </PublicLayout>,
    404
  );
});

app.onError(async (err, c) => {
  await logEvent(c.env, { source: "worker", level: "error", message: err.message });

  if (isApiLikePath(c.req.path)) {
    return c.json({ error: "Internal error" }, 500);
  }
  return c.html(
    <PublicLayout title="Something Went Wrong" description="An unexpected error occurred.">
      <section class="section" style="text-align:center;">
        <h1>Something went wrong</h1>
        <p>An unexpected error occurred. Please try again, or contact support if this keeps happening.</p>
        <p><a href="/">Back to home</a></p>
      </section>
    </PublicLayout>,
    500
  );
});

export default {
  fetch: app.fetch,
  scheduled,
};
