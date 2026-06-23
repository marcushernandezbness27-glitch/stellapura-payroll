import type { CRMSourceClient } from "./crm-source";
import { StubCRMSourceClient } from "./crm-source";
import type { PaymentProcessorClient } from "./payment-processor";
import { StubPaymentProcessorClient } from "./payment-processor";
import type { EmailClient } from "./email";
import { StubEmailClient, SendGridEmailClient } from "./email";

export function getCRMSourceClient(env: Env): CRMSourceClient {
  if ((env.USE_REAL_INTEGRATIONS as string) === "true") {
    throw new Error("Real CRM source client not wired yet — set USE_REAL_INTEGRATIONS=false");
  }
  return new StubCRMSourceClient();
}

export function getPaymentProcessorClient(env: Env): PaymentProcessorClient {
  if ((env.USE_REAL_INTEGRATIONS as string) === "true") {
    throw new Error("Real payment processor client not wired yet — set USE_REAL_INTEGRATIONS=false");
  }
  return new StubPaymentProcessorClient();
}

// Email is allowed to flip independently of the CRM/payment-processor flag —
// a SendGrid key is much lower-risk to wire in early than production money-moving
// credentials, so this checks its own secret rather than USE_REAL_INTEGRATIONS.
export function getEmailClient(env: Env): EmailClient {
  if (env.SENDGRID_API_KEY && env.SENDER_EMAIL) {
    return new SendGridEmailClient(env.SENDGRID_API_KEY, env.SENDER_EMAIL);
  }
  return new StubEmailClient();
}

export function isEmailLive(env: Env): boolean {
  return Boolean(env.SENDGRID_API_KEY && env.SENDER_EMAIL);
}
