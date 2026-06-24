import { Hono } from "hono";
import { Layout } from "../../views/layout";
import { requireAdmin } from "../../middleware/require-admin";
import { getSetting, setSetting } from "../../db/admin-settings";
import { logEvent } from "../../services/events";

const settings = new Hono<{ Bindings: Env; Variables: { adminEmail: string } }>();

settings.use("*", requireAdmin);

function mask(value: string | undefined): string {
  if (!value) return "(not configured)";
  if (value.length <= 6) return "***";
  return `${value.slice(0, 3)}...${value.slice(-3)}`;
}

function buildUrls(env: Env, mode: "sandbox" | "real"): { createWorkerUrl: string; paymentUrl: string } {
  const customer = env.ADP_CUSTOMER;
  if (!customer) return { createWorkerUrl: "(ADP_CUSTOMER not configured)", paymentUrl: "(ADP_CUSTOMER not configured)" };

  const baseUrl = `https://${customer}.${mode === "sandbox" ? "qa." : ""}wm.solutions`;
  const customerId = mode === "sandbox" ? env.ADP_CUSTOMER_ID_SANDBOX : env.ADP_CUSTOMER_ID;
  const relayId = mode === "sandbox" ? env.ADP_CUSTOMER_RELAY_ID_SANDBOX : env.ADP_CUSTOMER_RELAY_ID;

  return {
    createWorkerUrl: customerId && relayId ? `${baseUrl}/createAccount/${customerId}/${relayId}` : "(customer/relay id not configured)",
    paymentUrl: customerId ? `${baseUrl}/co/${customerId}/relay` : "(customer id not configured)",
  };
}

settings.get("/", async (c) => {
  const mode = await getSetting(c.env, "adp_payment_mode", "sandbox");
  const sandboxUrls = buildUrls(c.env, "sandbox");
  const realUrls = buildUrls(c.env, "real");

  return c.html(
    <Layout title="Settings">
      <h1>Settings</h1>
      <div class="panel">
        <h3>ADP Payment Mode</h3>
        <p>
          Controls whether real payment submissions (worker onboarding + payroll payments) go to ADP's sandbox or
          production environment. <strong>Defaults to sandbox</strong> — flipping to real means actual money moves
          on the next submit.
        </p>
        <form method="post" action="/admin/settings/adp-mode">
          <label><input type="radio" name="mode" value="sandbox" checked={mode === "sandbox"} /> Sandbox (safe, no real money)</label>
          <label><input type="radio" name="mode" value="real" checked={mode === "real"} /> Real (live payments)</label>
          <button type="submit">Save</button>
        </form>

        <h4 style="margin-top:16px;">Currently configured endpoints</h4>
        <table>
          <thead><tr><th>Setting</th><th>Sandbox</th><th>Real</th></tr></thead>
          <tbody>
            <tr><td>Create-worker URL</td><td>{sandboxUrls.createWorkerUrl}</td><td>{realUrls.createWorkerUrl}</td></tr>
            <tr><td>Payment URL</td><td>{sandboxUrls.paymentUrl}</td><td>{realUrls.paymentUrl}</td></tr>
            <tr><td>Access token</td><td>{mask(c.env.ADP_ACCESS_TOKEN_SANDBOX)}</td><td>{mask(c.env.ADP_ACCESS_TOKEN)}</td></tr>
          </tbody>
        </table>
        <p style="font-size:0.85em; color:#666;">
          Current active mode: <strong>{mode}</strong>. Endpoints are set via <code>wrangler secret put</code> / <code>wrangler.toml</code>, not on this page.
        </p>
      </div>
    </Layout>
  );
});

settings.post("/adp-mode", async (c) => {
  const body = await c.req.formData();
  const mode = String(body.get("mode") ?? "sandbox");
  if (mode !== "sandbox" && mode !== "real") {
    return c.text("Invalid mode", 400);
  }
  await setSetting(c.env, "adp_payment_mode", mode, c.get("adminEmail"));
  await logEvent(c.env, { source: "payroll", level: mode === "real" ? "warning" : "info", message: `ADP payment mode set to "${mode}" by ${c.get("adminEmail")}` });
  return c.redirect("/admin/settings");
});

export default settings;
