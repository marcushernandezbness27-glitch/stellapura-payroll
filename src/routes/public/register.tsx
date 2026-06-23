import { Hono } from "hono";
import { PublicLayout } from "../../views/public-layout";
import { createAgentRequest, findExistingRequest } from "../../db/agent-requests";
import { getEmailClient, isEmailLive } from "../../integrations";
import { logEvent } from "../../services/events";

const register = new Hono<{ Bindings: Env }>();

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

register.get("/register", (c) => {
  return c.html(
    <PublicLayout title="Apply to Join" description="Apply to join the Stellapura sales network in under a minute.">
      <section class="section">
        <h1>Apply to Join</h1>
        <p>Fill out the form below — we'll review your application and follow up by email.</p>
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
          <p>We found an existing application for this email (status: {existing.status}). We'll follow up by email — no need to apply again.</p>
        </section>
      </PublicLayout>
    );
  }

  const requestId = await createAgentRequest(c.env, { name, email, zipCode });
  await logEvent(c.env, { source: "agent_request", level: "info", message: `New agent application: ${name} (${email})`, meta: { requestId } });

  if (isEmailLive(c.env)) {
    await getEmailClient(c.env).send({
      to: email,
      subject: "We received your application",
      html: `<p>Hi ${name},</p><p>Thanks for applying to join Stellapura. We're reviewing your application and will follow up soon.</p>`,
    });
  }

  return c.html(
    <PublicLayout title="Application Received" description="Your application has been received.">
      <section class="section" style="text-align:center;">
        <h1>Application received!</h1>
        <p>Thanks, {name}. We've received your application and will email you at <strong>{email}</strong> with next steps.</p>
      </section>
    </PublicLayout>
  );
});

export default register;
