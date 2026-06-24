import type { CRMSourceClient } from "./crm-source";
import { StubCRMSourceClient } from "./crm-source";
import type { PaymentProcessorClient } from "./payment-processor";
import { StubPaymentProcessorClient } from "./payment-processor";
import { AdpPaymentProcessorClient } from "./adp-client";
import { SaraPlusCrmClient } from "./saraplus-client";
import type { EmailClient } from "./email";
import { StubEmailClient, ResendEmailClient } from "./email";

// Split into two independent flags rather than one USE_REAL_INTEGRATIONS —
// ADP is a mature, production-verified port; the SaraPlus SOAP client is a
// best-effort reconstruction that's never been run against a real response.
// Flipping one on must not silently activate the other.
export function getCRMSourceClient(env: Env): CRMSourceClient {
  if ((env.USE_REAL_SARAPLUS as string) === "true") {
    return new SaraPlusCrmClient(env);
  }
  return new StubCRMSourceClient();
}

export function getPaymentProcessorClient(env: Env): PaymentProcessorClient {
  if ((env.USE_REAL_ADP as string) === "true") {
    return new AdpPaymentProcessorClient(env);
  }
  return new StubPaymentProcessorClient();
}

// Email is allowed to flip independently of the CRM/payment-processor flag —
// an email provider key is much lower-risk to wire in early than production
// money-moving credentials, so this checks its own secret rather than
// USE_REAL_INTEGRATIONS.
export function getEmailClient(env: Env): EmailClient {
  if (env.RESEND_API_KEY && env.SENDER_EMAIL) {
    return new ResendEmailClient(env.RESEND_API_KEY, env.SENDER_EMAIL);
  }
  return new StubEmailClient();
}

export function isEmailLive(env: Env): boolean {
  return Boolean(env.RESEND_API_KEY && env.SENDER_EMAIL);
}
