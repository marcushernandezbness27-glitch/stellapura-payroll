import { Hono } from "hono";
import { setCookie } from "hono/cookie";
import { PublicLayout } from "../../views/public-layout";
import { requestOtp, verifyOtp } from "../../services/otp";
import { createSessionToken } from "../../services/session";
import { logEvent } from "../../services/events";
import { getEmailClient, isEmailLive } from "../../integrations";

const portalAuth = new Hono<{ Bindings: Env }>();

async function isOnboardedAgentEmail(env: Env, email: string): Promise<boolean> {
  const row = await env.DB.prepare("SELECT id FROM agents WHERE email = ? AND is_active = 1")
    .bind(email.trim().toLowerCase())
    .first<{ id: number }>();
  return Boolean(row);
}

portalAuth.get("/portal/login", (c) => {
  return c.html(
    <PublicLayout title="Agent Login" description="Log in to view your earnings.">
      <section class="section" style="max-width:380px;">
        <h1>Agent Login</h1>
        <form class="register-form" method="post" action="/portal/login/request-otp">
          <input type="email" name="email" placeholder="Your email" required />
          <button type="submit">Send code</button>
        </form>
      </section>
    </PublicLayout>
  );
});

portalAuth.post("/portal/login/request-otp", async (c) => {
  const body = await c.req.formData();
  const email = String(body.get("email") ?? "").trim();

  const eligible = await isOnboardedAgentEmail(c.env, email);
  const result = await requestOtp(c.env, email, "agent", eligible);
  const emailLive = isEmailLive(c.env);

  if (eligible && result.devCode && emailLive) {
    await getEmailClient(c.env).send({
      to: email,
      subject: "Your Stellapura portal login code",
      html: `<p>Your login code is <strong>${result.devCode}</strong>. It expires in 10 minutes.</p>`,
    });
  }

  const devNotice =
    !emailLive && result.devCode ? (
      <p style="color:#a05a00">Dev mode (no email provider configured) — your code is <strong>{result.devCode}</strong></p>
    ) : null;

  return c.html(
    <PublicLayout title="Enter your code" description="Enter the code sent to your email.">
      <section class="section" style="max-width:380px;">
        <h1>Enter your code</h1>
        <p>If that email is on file, a code has been sent.</p>
        {devNotice}
        <form class="register-form" method="post" action="/portal/login/verify">
          <input type="hidden" name="email" value={email} />
          <input type="text" name="code" placeholder="6-digit code" required maxlength={6} />
          <button type="submit">Verify</button>
        </form>
      </section>
    </PublicLayout>
  );
});

portalAuth.post("/portal/login/verify", async (c) => {
  const body = await c.req.formData();
  const email = String(body.get("email") ?? "").trim();
  const code = String(body.get("code") ?? "").trim();

  const ok = await verifyOtp(c.env, email, code, "agent");
  if (!ok || !(await isOnboardedAgentEmail(c.env, email))) {
    await logEvent(c.env, { source: "auth", level: "warning", message: `Failed agent login attempt for ${email}` });
    return c.html(
      <PublicLayout title="Agent Login" description="Log in to view your earnings.">
        <section class="section" style="max-width:380px;">
          <p style="color:#b3261e">Invalid or expired code.</p>
          <a href="/portal/login">Try again</a>
        </section>
      </PublicLayout>,
      401
    );
  }

  const token = await createSessionToken(c.env, email, "agent");
  setCookie(c, "agent_session", token, {
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    path: "/",
    maxAge: 8 * 60 * 60,
  });

  await logEvent(c.env, { source: "auth", level: "success", message: `Agent login: ${email}` });
  return c.redirect("/portal");
});

portalAuth.get("/portal/logout", (c) => {
  setCookie(c, "agent_session", "", { path: "/", maxAge: 0 });
  return c.redirect("/portal/login");
});

export default portalAuth;
