import { getPaymentProcessorClient } from "../integrations";
import { getPayroll, transitionPayrollStatus } from "../db/payrolls";
import { listPaymentsWithAgentForPayroll, getPaymentWithAgent, setPaymentStatus } from "../db/payments";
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

export async function submitPayroll(env: Env, payrollId: number): Promise<void> {
  const payroll = await getPayroll(env, payrollId);
  if (!payroll) throw new Error(`Payroll ${payrollId} not found`);

  await transitionPayrollStatus(env, payrollId, "processing");
  await broadcastLiveLog(env, payrollId, { level: "info", message: "Submission started" });

  const payments = await listPaymentsWithAgentForPayroll(env, payrollId);
  const client = getPaymentProcessorClient(env);
  let failureCount = 0;

  for (const payment of payments) {
    if (payment.status === "paid") continue; // already settled in a prior run

    if (payment.amount_cents <= 0) {
      await setPaymentStatus(env, payment.id, "skipped", "Zero or negative amount — nothing to pay");
      await broadcastLiveLog(env, payrollId, { level: "warning", message: `Agent ${payment.external_agent_id} skipped (amount $${(payment.amount_cents / 100).toFixed(2)})` });
      continue;
    }

    const onboarding = await client.getOnboardingStatus(payment.external_agent_id);
    if (!onboarding.onboarded || !onboarding.workerId) {
      failureCount++;
      await setPaymentStatus(env, payment.id, "failed", "Agent is not onboarded with the payment processor");
      await broadcastLiveLog(env, payrollId, { level: "error", message: `Agent ${payment.external_agent_id} not onboarded — payment failed` });
      continue;
    }

    const result = await client.submitPayment({
      workerId: onboarding.workerId,
      amountCents: payment.amount_cents,
      memo: `Payroll ${payrollId} commission`,
    });

    if (result.success) {
      await setPaymentStatus(env, payment.id, "paid", result.externalPaymentId);
      await applyHoldbackUpdate(env, payment.agent_id, payment.holdback_new_cents);
      await broadcastLiveLog(env, payrollId, { level: "success", message: `Agent ${payment.external_agent_id} paid $${(payment.amount_cents / 100).toFixed(2)}` });
    } else {
      failureCount++;
      await setPaymentStatus(env, payment.id, "failed", result.errorReason ?? "Unknown error");
      await broadcastLiveLog(env, payrollId, { level: "error", message: `Agent ${payment.external_agent_id} payment failed: ${result.errorReason}` });
    }
  }

  const toStatus = failureCount > 0 ? "calculated" : "submitted";
  await transitionPayrollStatus(env, payrollId, toStatus, { failure: failureCount > 0 });

  const summary = `Submission finished: ${payments.length - failureCount}/${payments.length} succeeded`;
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
  if (payment.status !== "failed") throw new Error(`Payment ${paymentId} is not in a failed state`);

  const client = getPaymentProcessorClient(env);
  const onboarding = await client.getOnboardingStatus(payment.external_agent_id);

  if (!onboarding.onboarded || !onboarding.workerId) {
    await setPaymentStatus(env, paymentId, "failed", "Agent still not onboarded with the payment processor");
    await broadcastLiveLog(env, payment.payroll_id, { level: "error", message: `Retry failed: agent ${payment.external_agent_id} still not onboarded` });
    return;
  }

  const result = await client.submitPayment({
    workerId: onboarding.workerId,
    amountCents: payment.amount_cents,
    memo: `Payroll ${payment.payroll_id} commission (retry)`,
  });

  if (result.success) {
    await setPaymentStatus(env, paymentId, "paid", result.externalPaymentId);
    await applyHoldbackUpdate(env, payment.agent_id, payment.holdback_new_cents);
    await broadcastLiveLog(env, payment.payroll_id, { level: "success", message: `Retry succeeded: agent ${payment.external_agent_id} paid $${(payment.amount_cents / 100).toFixed(2)}` });
  } else {
    await setPaymentStatus(env, paymentId, "failed", result.errorReason ?? "Unknown error");
    await broadcastLiveLog(env, payment.payroll_id, { level: "error", message: `Retry failed for agent ${payment.external_agent_id}: ${result.errorReason}` });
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
