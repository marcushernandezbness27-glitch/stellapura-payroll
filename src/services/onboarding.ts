import { upsertAgent } from "../db/agents";
import { setAgentRequestStatus, saveOnboardingPayload, type OnboardingFormPayload } from "../db/agent-requests";
import { getEmailClient, isEmailLive, getPaymentProcessorClient } from "../integrations";
import { logEvent } from "./events";

// Mirrors the legacy ADP intake validation exactly (saraplusId 6-12 digits,
// valid email, zip 5 digits if present) — same field names, same rules.
export function validateOnboardingPayload(payload: OnboardingFormPayload, email: string): string[] {
  const errors: string[] = [];

  const saraplusId = payload.saraplusId?.trim();
  if (!saraplusId) {
    errors.push("SaraPlus ID is required");
  } else if (!/^\d+$/.test(saraplusId)) {
    errors.push(`SaraPlus ID should be a valid number: ${saraplusId}`);
  } else if (saraplusId.length < 6 || saraplusId.length > 12) {
    errors.push(`SaraPlus ID should be a 6-12 digit number: ${saraplusId}`);
  }

  if (!email) {
    errors.push("Email address is required");
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.push(`Email address should be a valid one: ${email}`);
  }

  const zip = payload.zip?.trim();
  if (zip) {
    if (zip.length !== 5 || !/^\d+$/.test(zip)) {
      errors.push(`Zip code should be a 5-digit number: ${zip}`);
    }
  }

  return errors;
}

export interface OnboardingOutcome {
  success: boolean;
  reason?: string;
}

// Matches the legacy flow exactly: onboarding submits the full profile to
// ADP's create-worker call (onboardWorker), not a lightweight status check —
// getOnboardingStatus is reserved for the pre-payment check at submission
// time, once the agent already has a stored worker_id from this step.
export async function processOnboardingForm(
  env: Env,
  request: { id: number; email: string },
  payload: OnboardingFormPayload
): Promise<OnboardingOutcome> {
  await saveOnboardingPayload(env, request.id, payload, "processing");

  const validationErrors = validateOnboardingPayload(payload, request.email);
  if (validationErrors.length > 0) {
    const reason = validationErrors.join("; ");
    await failOnboarding(env, request.id, request.email, payload, reason);
    return { success: false, reason };
  }

  const client = getPaymentProcessorClient(env);
  const name = `${payload.firstName} ${payload.lastName}`.trim() || request.email;
  const onboardResult = await client.onboardWorker({
    externalAgentId: payload.saraplusId.trim(),
    firstName: payload.firstName,
    lastName: payload.lastName,
    email: request.email,
    address1: payload.address1,
    address2: payload.address2,
    city: payload.city,
    state: payload.state,
    zip: payload.zip,
    country: payload.country,
    phone: payload.phone,
  });

  if (!onboardResult.success || !onboardResult.workerId) {
    const reason = onboardResult.errorReason ?? "Could not be verified with the payment processor — please double-check your SaraPlus ID.";
    await failOnboarding(env, request.id, request.email, payload, reason);
    return { success: false, reason };
  }

  await upsertAgent(env, {
    externalAgentId: payload.saraplusId.trim(),
    name,
    email: request.email,
    role: "trainee", // self-onboarded agents start at the lowest tier; promotions stay manual
    workerId: onboardResult.workerId,
  });

  await setAgentRequestStatus(env, request.id, "done", `Onboarded as agent ${payload.saraplusId.trim()}`);
  await logEvent(env, {
    source: "agent_request",
    level: "success",
    message: `Onboarding completed for request #${request.id} → agent ${payload.saraplusId.trim()}`,
  });

  if (isEmailLive(env)) {
    const sendResult = await getEmailClient(env).send({
      to: request.email,
      subject: "You're onboarded!",
      html: `<p>Hi ${name},</p><p>Your onboarding is complete — you're now active in the Stellapura sales network and will be included in upcoming payroll runs.</p>`,
    });
    if (!sendResult.success) {
      await logEvent(env, { source: "agent_request", level: "error", message: `Failed to send onboarded email to ${request.email}: ${sendResult.error}` });
    }
  }

  return { success: true };
}

async function failOnboarding(
  env: Env,
  requestId: number,
  email: string,
  payload: OnboardingFormPayload,
  reason: string
): Promise<void> {
  await saveOnboardingPayload(env, requestId, payload, "failed");
  await setAgentRequestStatus(env, requestId, "failed", reason);
  await logEvent(env, { source: "agent_request", level: "error", message: `Onboarding failed for request #${requestId}: ${reason}` });

  if (isEmailLive(env)) {
    const sendResult = await getEmailClient(env).send({
      to: email,
      subject: "Issue with your onboarding request",
      html: `<p>Hi,</p><p>We ran into an issue processing your onboarding request:</p><p><strong>${reason}</strong></p><p>You can try again using the same onboarding link, or contact support if the issue persists.</p>`,
    });
    if (!sendResult.success) {
      await logEvent(env, { source: "agent_request", level: "error", message: `Failed to send failure email to ${email}: ${sendResult.error}` });
    }
  }
}
