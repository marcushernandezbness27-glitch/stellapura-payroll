import { getPaymentProcessorClient } from "../integrations";
import { getPayroll, transitionPayrollStatus } from "../db/payrolls";
import { listPaymentsWithAgentForPayroll, getPaymentWithAgent, setPaymentStatus, type PaymentWithAgent } from "../db/payments";
import { setAgentHoldback } from "../db/agents";
import { logEvent } from "./events";
import { broadcastLiveLog } from "./log-room";
import { recordPayrollRun, recordAgentCommissions } from "./analytics";

async function applyHoldbackUpdate(env: Env, agentId: number, holdbackNewCents: number): Promise<void> {
  const row = await env.DB.prepare("SELECT external_agent_id FROM agents WHERE id = ?")
    .bind(agentId)
    .first<{ external_agent_id: string }>();
  if (row) await setAgentHoldback(env, row.external_agent_id, holdbackNewCents);
}

type SubmitOutcome = "paid" | "failed" | "skipped" | "claim_lost";

// The CAS claim happens BEFORE the payment processor is ever called — that's
// what actually prevents a double real-money payout. Writing the final status
// with a guard (so a second writer can't downgrade a "paid" row) closes the
// DB-corruption half of the race, but only claiming first closes the
// double-disbursement half: once a caller wins the "requested" claim, any
// concurrent caller for the same payment loses its own claim attempt and
// returns before ever touching the external processor.
async function processOnePayment(
  env: Env,
  payment: PaymentWithAgent,
  payrollId: number,
  memoSuffix: string
): Promise<SubmitOutcome> {
  const claimed = await setPaymentStatus(env, payment.id, "requested", undefined, payment.status);
  if (!claimed) {
    await broadcastLiveLog(env, payrollId, {
      level: "warning",
      message: `Agent ${payment.external_agent_id} skipped — already claimed by a concurrent submission`,
    });
    return "claim_lost";
  }

  const client = getPaymentProcessorClient(env);
  const onboarding = await client.getOnboardingStatus(payment.external_agent_id);

  if (!onboarding.onboarded || !onboarding.workerId) {
    await setPaymentStatus(env, payment.id, "failed", "Agent is not onboarded with the payment processor", "requested");
    await broadcastLiveLog(env, payrollId, { level: "error", message: `Agent ${payment.external_agent_id} not onboarded — payment failed` });
    return "failed";
  }

  const result = await client.submitPayment({
    workerId: onboarding.workerId,
    externalAgentId: payment.external_agent_id,
    amountCents: payment.amount_cents,
    memo: `Payroll ${payrollId} commission${memoSuffix}`,
  });

  if (result.success) {
    await setPaymentStatus(env, payment.id, "paid", result.externalPaymentId, "requested");
    await applyHoldbackUpdate(env, payment.agent_id, payment.holdback_new_cents);
    await broadcastLiveLog(env, payrollId, { level: "success", message: `Agent ${payment.external_agent_id} paid $${(payment.amount_cents / 100).toFixed(2)}` });
    return "paid";
  }

  await setPaymentStatus(env, payment.id, "failed", result.errorReason ?? "Unknown error", "requested");
  await broadcastLiveLog(env, payrollId, { level: "error", message: `Agent ${payment.external_agent_id} payment failed: ${result.errorReason}` });
  return "failed";
}

export async function submitPayroll(env: Env, payrollId: number): Promise<void> {
  const payroll = await getPayroll(env, payrollId);
  if (!payroll) throw new Error(`Payroll ${payrollId} not found`);

  await transitionPayrollStatus(env, payrollId, "processing");
  await broadcastLiveLog(env, payrollId, { level: "info", message: "Submission started" });

  const payments = await listPaymentsWithAgentForPayroll(env, payrollId);
  let paidCount = 0;
  let skippedCount = 0;
  let failureCount = 0;

  for (const payment of payments) {
    if (payment.status === "paid") {
      paidCount++;
      continue; // already settled in a prior run
    }

    if (payment.amount_cents <= 0) {
      await setPaymentStatus(env, payment.id, "skipped", "Zero or negative amount — nothing to pay", payment.status);
      await broadcastLiveLog(env, payrollId, { level: "warning", message: `Agent ${payment.external_agent_id} skipped (amount $${(payment.amount_cents / 100).toFixed(2)})` });
      skippedCount++;
      continue;
    }

    const outcome = await processOnePayment(env, payment, payrollId, "");
    if (outcome === "paid") paidCount++;
    else if (outcome === "failed") failureCount++;
    // "claim_lost" counts toward neither — another concurrent call owns its outcome.
  }

  const toStatus = failureCount > 0 ? "calculated" : "submitted";
  await transitionPayrollStatus(env, payrollId, toStatus, { failure: failureCount > 0 });

  const summary = `Submission finished: ${paidCount} paid, ${skippedCount} skipped, ${failureCount} failed (of ${payments.length})`;
  await logEvent(env, { source: "payroll", level: failureCount > 0 ? "warning" : "success", message: `Payroll ${payrollId} ${summary}` });
  await broadcastLiveLog(env, payrollId, { level: failureCount > 0 ? "warning" : "success", message: summary, action: "finished" });

  const updatedPayroll = await getPayroll(env, payrollId);
  if (updatedPayroll) {
    await recordPayrollRun(env, updatedPayroll, payments.length);
    const updatedPayments = await listPaymentsWithAgentForPayroll(env, payrollId);
    await recordAgentCommissions(env, payrollId, updatedPayments);
  }
}

export async function retryPayment(env: Env, paymentId: number): Promise<void> {
  const payment = await getPaymentWithAgent(env, paymentId);
  if (!payment) throw new Error(`Payment ${paymentId} not found`);
  if (payment.status !== "failed") {
    // Not necessarily a caller error — a concurrent retry/submission may have
    // already moved this payment forward between when the UI rendered the
    // Retry button and when this request landed. Treat it as a no-op rather
    // than a 500, same as the claim_lost path below.
    await broadcastLiveLog(env, payment.payroll_id, {
      level: "warning",
      message: `Retry for agent ${payment.external_agent_id} skipped — payment is no longer in a failed state (current: ${payment.status})`,
    });
    return;
  }

  const outcome = await processOnePayment(env, payment, payment.payroll_id, " (retry)");
  if (outcome === "claim_lost") {
    await broadcastLiveLog(env, payment.payroll_id, {
      level: "warning",
      message: `Retry for agent ${payment.external_agent_id} aborted — payment already being processed elsewhere`,
    });
    return;
  }

  // If every payment for this payroll is now settled, advance the payroll status.
  const remaining = await listPaymentsWithAgentForPayroll(env, payment.payroll_id);
  const stillFailing = remaining.some((p) => p.status === "failed");
  if (!stillFailing) {
    const payroll = await getPayroll(env, payment.payroll_id);
    if (payroll?.status === "calculated") {
      // Failed payments were rolled back to "calculated" by submitPayroll; resolve forward.
      await transitionPayrollStatus(env, payment.payroll_id, "processing");
      await transitionPayrollStatus(env, payment.payroll_id, "submitted");
    }
  }
}
