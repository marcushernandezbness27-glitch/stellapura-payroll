import { requestOtp, verifyOtp, type OtpPurpose } from "./otp";
import { createSessionToken } from "./session";
import { logEvent } from "./events";
import { getEmailClient, isEmailLive } from "../integrations";

// Shared by admin and agent-portal login — the two previously had nearly
// identical request/verify handlers hand-copied between auth.tsx files,
// which is exactly the kind of duplication that silently drifts (e.g. one
// route's eligibility check changing without the other being updated).
// Routes still own their own layout/cookie name/redirect — this only
// centralizes the OTP + email + session-issuance mechanics.

export interface OtpRequestResult {
  devCode?: string; // only set when no real email provider is configured
  emailLive: boolean;
}

export async function handleOtpRequest(
  env: Env,
  email: string,
  isEligible: boolean,
  purpose: OtpPurpose,
  emailSubject: string
): Promise<OtpRequestResult> {
  const result = await requestOtp(env, email, purpose, isEligible);
  const emailLive = isEmailLive(env);

  if (isEligible && result.devCode && emailLive) {
    const sendResult = await getEmailClient(env).send({
      to: email,
      subject: emailSubject,
      html: `<p>Your login code is <strong>${result.devCode}</strong>. It expires in 10 minutes.</p>`,
    });
    if (!sendResult.success) {
      await logEvent(env, { source: "auth", level: "error", message: `Failed to send ${purpose} OTP email: ${sendResult.error}` });
    }
  }

  // Only surfaced to the caller when there's no real email provider — once
  // one is configured, the code goes out by email and is never echoed back.
  return { devCode: emailLive ? undefined : result.devCode, emailLive };
}

export interface OtpVerifyResult {
  success: boolean;
  sessionToken?: string;
}

export async function handleOtpVerify(
  env: Env,
  email: string,
  code: string,
  isEligible: boolean,
  purpose: OtpPurpose
): Promise<OtpVerifyResult> {
  const ok = await verifyOtp(env, email, code, purpose);
  if (!ok || !isEligible) {
    await logEvent(env, { source: "auth", level: "warning", message: `Failed ${purpose} login attempt for ${email}` });
    return { success: false };
  }

  const sessionToken = await createSessionToken(env, email, purpose);
  await logEvent(env, { source: "auth", level: "success", message: `${purpose} login: ${email}` });
  return { success: true, sessionToken };
}
