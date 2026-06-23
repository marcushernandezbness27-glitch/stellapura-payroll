// Payment-processor integration (stands in for ADP WorkMarket). Same swap pattern
// as the CRM source — one interface, stub now, real client later.

export interface PaymentRequest {
  workerId: string;
  amountCents: number;
  memo: string;
}

export interface PaymentResult {
  success: boolean;
  externalPaymentId?: string;
  errorReason?: string;
}

export interface OnboardingStatus {
  onboarded: boolean;
  workerId: string | null;
}

export interface PaymentProcessorClient {
  submitPayment(payload: PaymentRequest): Promise<PaymentResult>;
  getOnboardingStatus(externalAgentId: string): Promise<OnboardingStatus>;
}

function seededRandom(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (Math.imul(31, h) + seed.charCodeAt(i)) | 0;
  }
  return ((h >>> 0) % 1000) / 1000;
}

export class StubPaymentProcessorClient implements PaymentProcessorClient {
  async submitPayment(payload: PaymentRequest): Promise<PaymentResult> {
    // Simulate realistic network latency so timing-dependent bugs surface in dev, not prod.
    await new Promise((r) => setTimeout(r, 200 + Math.floor(seededRandom(payload.workerId) * 600)));

    // Onboarding eligibility is checked separately (getOnboardingStatus) before this is
    // ever called, so the only failure mode here is a transient one — and transient
    // failures must be non-deterministic, otherwise a retry of the exact same payment
    // would fail identically forever, which defeats the point of a retry button.
    if (Math.random() < 0.15) {
      return { success: false, errorReason: "Payment processor timeout" };
    }
    return { success: true, externalPaymentId: `stub-pay-${payload.workerId}-${Date.now()}` };
  }

  async getOnboardingStatus(externalAgentId: string): Promise<OnboardingStatus> {
    const onboarded = seededRandom(externalAgentId) > 0.1;
    return { onboarded, workerId: onboarded ? `worker-${externalAgentId}` : null };
  }
}
