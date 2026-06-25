// Real ADP WorkMarket client. Ported from the legacy Python implementation
// (services/agent_request.py + services/execution.py in the old codebase) —
// same endpoints, same payload shapes, same auth pattern (Bearer token).
//
// One structural difference from the legacy system: getOnboardingStatus no
// longer makes a live ADP call. The legacy code never had a "check status"
// endpoint either — it just looked at whether its own Agent row already had
// a worker_id. We do the same here, reading directly from D1, which is both
// faithful to the original behavior and avoids an unnecessary network call
// on every payment submission.
import type {
  PaymentProcessorClient,
  PaymentRequest,
  PaymentResult,
  OnboardingStatus,
  WorkerProfile,
  OnboardResult,
} from "./payment-processor";
import { getSetting } from "../db/admin-settings";

interface AdpEndpoints {
  mode: "sandbox" | "real";
  createWorkerUrl?: string;
  paymentUrl?: string;
  accessToken?: string;
  campaignId?: string;
  customerRelayId?: string;
  payerId?: string;
}

export class AdpPaymentProcessorClient implements PaymentProcessorClient {
  constructor(private env: Env) {}

  // Mode is read lazily per call (not at construction) since the setting
  // lookup is async and admin_settings can change without a redeploy.
  // Defaults to "sandbox" — real money is only ever reachable once the admin
  // has explicitly flipped this on the settings page.
  //
  // URLs are built, not stored whole: createWorkerUrl = `${baseUrl}/createAccount/${customerId}/${customerRelayId}`,
  // paymentUrl = `${baseUrl}/co/${customerId}/relay`. baseUrl is
  // `https://${ADP_CUSTOMER}.wm.solutions` for production or
  // `https://${ADP_CUSTOMER}.qa.wm.solutions` for sandbox — the customer
  // subdomain itself is shared across both, only the "qa." prefix and the
  // numeric IDs change.
  private async getEndpoints(): Promise<AdpEndpoints> {
    const mode = (await getSetting(this.env, "adp_payment_mode", "sandbox")) === "real" ? "real" : "sandbox";
    const customer = this.env.ADP_CUSTOMER;
    const baseUrl = customer ? `https://${customer}.${mode === "sandbox" ? "qa." : ""}wm.solutions` : undefined;

    const customerId = mode === "sandbox" ? this.env.ADP_CUSTOMER_ID_SANDBOX : this.env.ADP_CUSTOMER_ID;
    const customerRelayId = mode === "sandbox" ? this.env.ADP_CUSTOMER_RELAY_ID_SANDBOX : this.env.ADP_CUSTOMER_RELAY_ID;

    return {
      mode,
      createWorkerUrl: baseUrl && customerId && customerRelayId ? `${baseUrl}/createAccount/${customerId}/${customerRelayId}` : undefined,
      paymentUrl: baseUrl && customerId ? `${baseUrl}/co/${customerId}/relay` : undefined,
      accessToken: mode === "sandbox" ? this.env.ADP_ACCESS_TOKEN_SANDBOX : this.env.ADP_ACCESS_TOKEN,
      campaignId: mode === "sandbox" ? this.env.ADP_CAMPAIGN_ID_SANDBOX : this.env.ADP_CAMPAIGN_ID,
      customerRelayId,
      payerId: mode === "sandbox" ? this.env.ADP_PAYER_ID_SANDBOX : this.env.ADP_PAYER_ID,
    };
  }

  async getOnboardingStatus(externalAgentId: string): Promise<OnboardingStatus> {
    const row = await this.env.DB.prepare("SELECT worker_id FROM agents WHERE external_agent_id = ?")
      .bind(externalAgentId)
      .first<{ worker_id: string | null }>();
    return {
      onboarded: Boolean(row?.worker_id),
      workerId: row?.worker_id ?? null,
    };
  }

  async onboardWorker(profile: WorkerProfile): Promise<OnboardResult> {
    const ep = await this.getEndpoints();
    if (!ep.createWorkerUrl || !ep.accessToken) {
      return { success: false, errorReason: `ADP create-worker endpoint not configured for ${ep.mode} mode` };
    }

    const payload = {
      resourceFirstname: profile.firstName,
      resourceLastname: profile.lastName,
      resourceEmail: profile.email,
      resourceAddress1: profile.address1,
      resourceCity: profile.city,
      resourceState: profile.state,
      resourceZip: profile.zip,
      resourceCountry: profile.country,
      resourcePhone: profile.phone,
      recruitingCampaignId: ep.campaignId,
      resourceJobTitle: "Agent",
      profileFieldUpdates: [
        {
          values: [profile.externalAgentId],
          name: this.env.ADP_CUSTOM_FIELD_ID ?? "SaraPlus ID",
        },
      ],
    };

    const res = await fetch(ep.createWorkerUrl, {
      method: "POST",
      headers: {
        accept: "application/json",
        Authorization: `Bearer ${ep.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    let result: { resourceId?: string | number };
    try {
      result = await res.json();
    } catch {
      return { success: false, errorReason: `ADP returned non-JSON response (status ${res.status})` };
    }

    if (res.status >= 400) {
      return { success: false, errorReason: `ADP create worker failed (${res.status}): ${JSON.stringify(result)}` };
    }
    if (!result.resourceId) {
      return { success: false, errorReason: "ADP did not return a worker id" };
    }

    return { success: true, workerId: String(result.resourceId) };
  }

  async submitPayment(payload: PaymentRequest): Promise<PaymentResult> {
    const ep = await this.getEndpoints();
    if (!ep.paymentUrl || !ep.accessToken) {
      return { success: false, errorReason: `ADP payment endpoint not configured for ${ep.mode} mode` };
    }

    const today = new Date().toISOString().slice(0, 10);
    const amountDollars = payload.amountCents / 100; // legacy ADP API expects dollars, not cents

    const body = [
      {
        action: "wm_createPaymentRequest",
        createPaymentRequest: {
          currency: "USD",
          orderItems: [
            {
              type: "Commission",
              title: "Commission payment",
              description: payload.memo,
              quantity: 1,
              amount: amountDollars,
              date: today,
            },
          ],
          memo: " ",
          reference: " ",
        },
        submitPayments: "true",
        // Legacy Python sent these as ints (json.dumps renders 5585, not "5585").
        // Our env vars are always strings — coerce here so ADP's schema
        // validation sees numbers, not quoted strings.
        relayId: Number(ep.customerRelayId),
        relayAccessToken: ep.accessToken,
        payerId: Number(ep.payerId),
        resourceCustomFieldId: this.env.ADP_CUSTOM_FIELD_ID ?? "SaraPlus ID",
        resourceCustomFieldValue: payload.externalAgentId,
      },
    ];

    const res = await fetch(ep.paymentUrl, {
      method: "POST",
      headers: {
        accept: "application/json",
        Authorization: `Bearer ${ep.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    let resultText: string;
    try {
      resultText = await res.text();
    } catch {
      resultText = "";
    }

    if (res.status !== 200) {
      return { success: false, errorReason: `ADP payment submission failed (${res.status}): ${resultText}` };
    }

    return { success: true, externalPaymentId: `adp-${ep.mode}-${payload.workerId}-${Date.now()}` };
  }
}
