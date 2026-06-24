import { Hono } from "hono";
import { PublicLayout } from "../../views/public-layout";
import { createAgentRequest, findExistingRequest } from "../../db/agent-requests";
import { getEmailClient, isEmailLive } from "../../integrations";
import { logEvent } from "../../services/events";
import { checkRateLimit, getClientIp } from "../../services/rate-limit";

const register = new Hono<{ Bindings: Env }>();

const MAX_REGISTRATIONS_PER_WINDOW = 5;
const REGISTRATION_WINDOW_SECONDS = 900; // 15 minutes

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

register.get("/register", (c) => {
  return c.html(
    <PublicLayout title="Apply to Join" description="Apply to join the Stellapura sales network in under a minute.">
      <section class="section">
        <h1>Apply to Join</h1>
        <p>Fill out the form below — we'll email you a link to complete onboarding.</p>
        <form class="register-form" method="post" action="/register">
          <input type="text" name="name" placeholder="Full name" required />
          <input type="email" name="email" placeholder="Email address" required />
          <input type="text" name="zipCode" placeholder="ZIP code" pattern="[0-9]{5}" required />
          <button type="submit">Submit Application</button>
        </form>
      </section>
    </PublicLayout>
  );
});

register.post("/register", async (c) => {
  const ip = getClientIp(c.req.raw);
  const allowed = await checkRateLimit(c.env, `register_ip:${ip}`, MAX_REGISTRATIONS_PER_WINDOW, REGISTRATION_WINDOW_SECONDS);
  if (!allowed) {
    return c.text("Too many applications from this network — please try again later.", 429);
  }

  const body = await c.req.formData();
  const name = String(body.get("name") ?? "").trim();
  const email = String(body.get("email") ?? "").trim();
  const zipCode = String(body.get("zipCode") ?? "").trim();

  if (!name || !isValidEmail(email) || !/^\d{5}$/.test(zipCode)) {
    return c.html(
      <PublicLayout title="Apply to Join" description="Apply to join the Stellapura sales network.">
        <section class="section">
          <p style="color:#b3261e">Please check your details — name, a valid email, and a 5-digit ZIP code are required.</p>
          <a href="/register">&lt; Back to form</a>
        </section>
      </PublicLayout>,
      400
    );
  }

  const existing = await findExistingRequest(c.env, email);
  if (existing) {
    return c.html(
      <PublicLayout title="Application Received" description="Your application is already on file.">
        <section class="section" style="text-align:center;">
          <h1>You've already applied</h1>
          <p>We found an existing application for this email (status: {existing.status}). Check your inbox for the onboarding link, or contact support if you can't find it.</p>
        </section>
      </PublicLayout>
    );
  }

  const { id: requestId, onboardingToken } = await createAgentRequest(c.env, { name, email, zipCode });
  await logEvent(c.env, { source: "agent_request", level: "info", message: `New agent application: ${name} (${email})`, meta: { requestId } });

  const onboardingUrl = `${c.env.WORKER_BASE_URL ?? new URL(c.req.url).origin}/onboard/${onboardingToken}`;
  const emailLive = isEmailLive(c.env);

  if (emailLive) {
    const sendResult = await getEmailClient(c.env).send({
      to: email,
      subject: "Complete your Stellapura onboarding",
      html: `<p>Hi ${name},</p><p>Thanks for applying to join Stellapura. Click the link below to complete your onboarding:</p><p><a href="${onboardingUrl}">${onboardingUrl}</a></p>`,
    });
    if (!sendResult.success) {
      await logEvent(c.env, {
        source: "agent_request",
        level: "error",
        message: `Failed to send onboarding-link email to ${email}: ${sendResult.error}`,
        meta: { requestId },
      });
    }
  }

  return c.html(
    <PublicLayout title="Application Received" description="Your application has been received.">
      <section class="section" style="text-align:center;">
        <h1>Almost there!</h1>
        {emailLive ? (
          <p>Thanks, {name}. Check <strong>{email}</strong> for a link to complete your onboarding.</p>
        ) : (
          <>
            <p style="color:#a05a00">No email provider is configured, so we can't send you the onboarding link automatically — here it is directly:</p>
            <p><a href={onboardingUrl}>{onboardingUrl}</a></p>
          </>
        )}
      </section>
    </PublicLayout>
  );
});

export default register;
