import { Hono } from "hono";
import { PublicLayout } from "../../views/public-layout";
import { getAgentRequestByToken } from "../../db/agent-requests";
import { processOnboardingForm } from "../../services/onboarding";
import type { OnboardingFormPayload } from "../../db/agent-requests";
import { checkRateLimit, getClientIp } from "../../services/rate-limit";

const onboard = new Hono<{ Bindings: Env }>();

// Higher than /register's limit — legitimate users retry here after fixing
// a validation error, so this needs more headroom for real use, not just abuse.
const MAX_ONBOARD_SUBMITS_PER_WINDOW = 10;
const ONBOARD_WINDOW_SECONDS = 900; // 15 minutes

onboard.get("/onboard/:token", async (c) => {
  const token = c.req.param("token");
  const request = await getAgentRequestByToken(c.env, token);

  if (!request) {
    return c.html(
      <PublicLayout title="Onboarding Link Invalid" description="This onboarding link is invalid or has expired.">
        <section class="section" style="text-align:center;">
          <h1>Link not found</h1>
          <p>This onboarding link isn't valid. If you applied recently, check your email for the correct link, or <a href="/register">apply again</a>.</p>
        </section>
      </PublicLayout>,
      404
    );
  }

  if (request.status === "done") {
    return c.html(
      <PublicLayout title="Already Onboarded" description="You're already onboarded.">
        <section class="section" style="text-align:center;">
          <h1>You're already onboarded!</h1>
          <p>This application has already been completed. You can <a href="/portal/login">log in to the agent portal</a> to view your earnings.</p>
        </section>
      </PublicLayout>
    );
  }

  const saved: Partial<OnboardingFormPayload> = request.payload ? JSON.parse(request.payload) : {};

  return c.html(
    <PublicLayout title="Complete Your Onboarding" description="Complete your onboarding to join the Stellapura sales network.">
      <section class="section">
        <h1>Complete Your Onboarding</h1>
        <p>Email on file: <strong>{request.email}</strong></p>
        {request.status === "failed" && request.comment && (
          <p style="color:#b3261e">Previous attempt failed: {request.comment}. Please review and resubmit below.</p>
        )}
        <form class="register-form" method="post" action={`/onboard/${token}`}>
          <input type="text" name="firstName" placeholder="First name" value={saved.firstName ?? ""} required />
          <input type="text" name="lastName" placeholder="Last name" value={saved.lastName ?? ""} required />
          <input type="text" name="address1" placeholder="Address line 1" value={saved.address1 ?? ""} required />
          <input type="text" name="address2" placeholder="Address line 2 (optional)" value={saved.address2 ?? ""} />
          <input type="text" name="city" placeholder="City" value={saved.city ?? ""} required />
          <input type="text" name="state" placeholder="State" value={saved.state ?? ""} required />
          <input type="text" name="zip" placeholder="ZIP code" pattern="[0-9]{5}" value={saved.zip ?? ""} required />
          <input type="text" name="country" placeholder="Country" value={saved.country ?? "US"} required />
          <input type="text" name="phone" placeholder="Phone number" value={saved.phone ?? ""} required />
          <input type="text" name="jobTitle" placeholder="Job title (optional)" value={saved.jobTitle ?? ""} />
          <input type="text" name="saraplusId" placeholder="SaraPlus ID (6-12 digits)" value={saved.saraplusId ?? ""} required />
          <button type="submit">Complete Onboarding</button>
        </form>
      </section>
    </PublicLayout>
  );
});

onboard.post("/onboard/:token", async (c) => {
  const ip = getClientIp(c.req.raw);
  const allowed = await checkRateLimit(c.env, `onboard_ip:${ip}`, MAX_ONBOARD_SUBMITS_PER_WINDOW, ONBOARD_WINDOW_SECONDS);
  if (!allowed) {
    return c.text("Too many submissions from this network — please try again later.", 429);
  }

  const token = c.req.param("token");
  const request = await getAgentRequestByToken(c.env, token);

  if (!request) {
    return c.html(
      <PublicLayout title="Onboarding Link Invalid" description="This onboarding link is invalid.">
        <section class="section" style="text-align:center;">
          <h1>Link not found</h1>
          <p>This onboarding link isn't valid.</p>
        </section>
      </PublicLayout>,
      404
    );
  }

  const body = await c.req.formData();
  const payload: OnboardingFormPayload = {
    firstName: String(body.get("firstName") ?? "").trim(),
    lastName: String(body.get("lastName") ?? "").trim(),
    address1: String(body.get("address1") ?? "").trim(),
    address2: String(body.get("address2") ?? "").trim() || undefined,
    city: String(body.get("city") ?? "").trim(),
    state: String(body.get("state") ?? "").trim(),
    zip: String(body.get("zip") ?? "").trim(),
    country: String(body.get("country") ?? "").trim(),
    phone: String(body.get("phone") ?? "").trim(),
    jobTitle: String(body.get("jobTitle") ?? "").trim() || undefined,
    saraplusId: String(body.get("saraplusId") ?? "").trim(),
  };

  const outcome = await processOnboardingForm(c.env, { id: request.id, email: request.email }, payload);

  if (!outcome.success) {
    return c.html(
      <PublicLayout title="Onboarding Issue" description="There was an issue processing your onboarding.">
        <section class="section" style="text-align:center;">
          <h1>We couldn't complete your onboarding</h1>
          <p style="color:#b3261e">{outcome.reason}</p>
          <p><a href={`/onboard/${token}`}>Try again</a></p>
        </section>
      </PublicLayout>,
      400
    );
  }

  return c.html(
    <PublicLayout title="You're Onboarded!" description="Your onboarding is complete.">
      <section class="section" style="text-align:center;">
        <h1>You're onboarded!</h1>
        <p>Welcome to the Stellapura sales network — you'll be included in upcoming payroll runs.</p>
        <p><a href="/portal/login">Log in to the agent portal →</a></p>
      </section>
    </PublicLayout>
  );
});

export default onboard;
