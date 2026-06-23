import { getEmailClient, isEmailLive } from "../integrations";
import { listPaymentsWithAgentForPayroll } from "../db/payments";
import { logEvent } from "./events";

export async function sendCommissionNotifications(env: Env, payrollId: number): Promise<void> {
  if (!isEmailLive(env)) {
    await logEvent(env, {
      source: "payroll",
      level: "info",
      message: `Payroll ${payrollId} completed — commission emails skipped (no email provider configured)`,
    });
    return;
  }

  const payments = await listPaymentsWithAgentForPayroll(env, payrollId);
  const client = getEmailClient(env);
  let sent = 0;
  let failed = 0;

  for (const payment of payments) {
    if (payment.status !== "paid") continue;

    const agentEmail = await env.DB.prepare("SELECT email FROM agents WHERE id = ?")
      .bind(payment.agent_id)
      .first<{ email: string | null }>();
    if (!agentEmail?.email) continue;

    const result = await client.send({
      to: agentEmail.email,
      subject: `Your commission for payroll #${payrollId}`,
      html: `<p>Your commission payment of <strong>$${(payment.amount_cents / 100).toFixed(2)}</strong> has been processed.</p>
             <p>Holdback balance: $${(payment.holdback_new_cents / 100).toFixed(2)}</p>`,
    });

    if (result.success) sent++;
    else failed++;
  }

  await logEvent(env, {
    source: "payroll",
    level: failed > 0 ? "warning" : "success",
    message: `Payroll ${payrollId} commission emails: ${sent} sent, ${failed} failed`,
  });
}
