import { Hono } from "hono";
import { setCookie } from "hono/cookie";
import { Layout } from "../../views/layout";
import { requestOtp, verifyOtp } from "../../services/otp";
import { createSessionToken } from "../../services/session";
import { logEvent } from "../../services/events";
import { getEmailClient, isEmailLive } from "../../integrations";

const auth = new Hono<{ Bindings: Env }>();

function isAllowedAdminEmail(env: Env, email: string): boolean {
  const allowlist = env.ADMIN_EMAILS.split(",").map((e) => e.trim().toLowerCase());
  return allowlist.includes(email.trim().toLowerCase());
}

auth.get("/login", (c) => {
  return c.html(
    <Layout title="Admin Login" nav={false}>
      <div class="panel" style="max-width: 360px; margin: 80px auto;">
        <h2>Admin Login</h2>
        <form method="post" action="/admin/login/request-otp">
          <input type="email" name="email" placeholder="you@company.com" required />
          <button type="submit">Send code</button>
        </form>
      </div>
    </Layout>
  );
});

auth.post("/login/request-otp", async (c) => {
  const body = await c.req.formData();
  const email = String(body.get("email") ?? "").trim();

  const eligible = isAllowedAdminEmail(c.env, email);
  const result = await requestOtp(c.env, email, "admin", eligible);
  const emailLive = isEmailLive(c.env);

  if (eligible && result.devCode && emailLive) {
    const sendResult = await getEmailClient(c.env).send({
      to: email,
      subject: "Your Stellapura admin login code",
      html: `<p>Your login code is <strong>${result.devCode}</strong>. It expires in 10 minutes.</p>`,
    });
    if (!sendResult.success) {
      await logEvent(c.env, { source: "auth", level: "error", message: `Failed to send admin OTP email: ${sendResult.error}` });
    }
  }

  // Only shown when no real email provider is configured — once SENDGRID_API_KEY
  // and SENDER_EMAIL are set, this banner disappears and the code goes out by email instead.
  const devNotice =
    !emailLive && result.devCode ? (
      <p style="color:#a05a00">Dev mode (no email provider configured) — your code is <strong>{result.devCode}</strong></p>
    ) : null;

  return c.html(
    <Layout title="Admin Login" nav={false}>
      <div class="panel" style="max-width: 360px; margin: 80px auto;">
        <h2>Enter your code</h2>
        <p>If that email is registered, a code has been sent.</p>
        {devNotice}
        <form method="post" action="/admin/login/verify">
          <input type="hidden" name="email" value={email} />
          <input type="text" name="code" placeholder="6-digit code" required maxlength={6} />
          <button type="submit">Verify</button>
        </form>
      </div>
    </Layout>
  );
});

auth.post("/login/verify", async (c) => {
  const body = await c.req.formData();
  const email = String(body.get("email") ?? "").trim();
  const code = String(body.get("code") ?? "").trim();

  const ok = await verifyOtp(c.env, email, code, "admin");
  if (!ok || !isAllowedAdminEmail(c.env, email)) {
    await logEvent(c.env, { source: "auth", level: "warning", message: `Failed admin login attempt for ${email}` });
    return c.html(
      <Layout title="Admin Login" nav={false}>
        <div class="panel" style="max-width: 360px; margin: 80px auto;">
          <p style="color:#b3261e">Invalid or expired code.</p>
          <a href="/admin/login">Try again</a>
        </div>
      </Layout>,
      401
    );
  }

  const token = await createSessionToken(c.env, email, "admin");
  setCookie(c, "admin_session", token, {
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    path: "/",
    maxAge: 8 * 60 * 60,
  });

  await logEvent(c.env, { source: "auth", level: "success", message: `Admin login: ${email}` });
  return c.redirect("/admin");
});

auth.get("/logout", (c) => {
  setCookie(c, "admin_session", "", { path: "/", maxAge: 0 });
  return c.redirect("/admin/login");
});

export default auth;
