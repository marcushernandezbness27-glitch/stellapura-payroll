import { Hono } from "hono";
import { setCookie } from "hono/cookie";
import { Layout } from "../../views/layout";
import { handleOtpRequest, handleOtpVerify } from "../../services/auth-flow";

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

  if (!eligible) {
    return c.html(
      <Layout title="Admin Login" nav={false}>
        <div class="panel" style="max-width: 360px; margin: 80px auto;">
          <p style="color:#b3261e">You're not an authorized admin.</p>
          <a href="/admin/login">Try again</a>
        </div>
      </Layout>,
      403
    );
  }

  const { devCode, emailLive } = await handleOtpRequest(c.env, email, eligible, "admin", "Your Stellapura admin login code");

  // Only shown when no real email provider is configured — once RESEND_API_KEY
  // and SENDER_EMAIL are set, this banner disappears and the code goes out by email instead.
  const devNotice =
    !emailLive && devCode ? (
      <p style="color:#a05a00">Dev mode (no email provider configured) — your code is <strong>{devCode}</strong></p>
    ) : null;

  return c.html(
    <Layout title="Admin Login" nav={false}>
      <div class="panel" style="max-width: 360px; margin: 80px auto;">
        <h2>Enter your code</h2>
        <p>A code has been sent to {email}.</p>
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

  const eligible = isAllowedAdminEmail(c.env, email);
  const { success, sessionToken } = await handleOtpVerify(c.env, email, code, eligible, "admin");

  if (!success || !sessionToken) {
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

  setCookie(c, "admin_session", sessionToken, {
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    path: "/",
    maxAge: 8 * 60 * 60,
  });

  return c.redirect("/admin");
});

auth.get("/logout", (c) => {
  setCookie(c, "admin_session", "", { path: "/", maxAge: 0 });
  return c.redirect("/admin/login");
});

export default auth;
