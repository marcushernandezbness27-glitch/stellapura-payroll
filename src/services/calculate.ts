import { listActiveAgents } from "../db/agents";
import { syncSalesForPeriod } from "./sync-sales";
import { getPayroll, transitionPayrollStatus } from "../db/payrolls";
import { insertPaymentsForPayroll, listPaymentsWithAgentForPayroll } from "../db/payments";
import { runEngine } from "../engine/registry";
import type { EngineInput } from "../engine/types";
import { logEvent } from "./events";
import { broadcastLiveLog } from "./log-room";
import { recordPayrollRun, recordAgentCommissions } from "./analytics";

export async function calculatePayroll(env: Env, payrollId: number, engineVersion = "v1"): Promise<void> {
  const payroll = await getPayroll(env, payrollId);
  if (!payroll) throw new Error(`Payroll ${payrollId} not found`);
  if (!payroll.start_date || !payroll.end_date) {
    throw new Error(`Payroll ${payrollId} is missing a start/end date`);
  }

  await transitionPayrollStatus(env, payrollId, "processing");
  await logEvent(env, { source: "payroll", level: "info", message: `Payroll ${payrollId} calculation started`, meta: { payrollId } });
  await broadcastLiveLog(env, payrollId, { level: "info", message: "Calculation started" });

  try {
    await broadcastLiveLog(env, payrollId, { level: "info", message: "Syncing sales data from CRM source..." });
    const sales = await syncSalesForPeriod(env, payrollId, new Date(payroll.start_date), new Date(payroll.end_date));
    await broadcastLiveLog(env, payrollId, { level: "info", message: `Synced ${sales.length} sale records (including any detected cancellations)` });

    await broadcastLiveLog(env, payrollId, { level: "info", message: "Loading agent roster..." });
    const agents = await listActiveAgents(env);
    // Resolve leader_id (internal D1 id) to the leader's external_agent_id
    // here, once, so the engine can walk the leadership chain without ever
    // touching internal ids.
    const externalIdById = new Map(agents.map((a) => [a.id, a.external_agent_id]));
    const agentRoster = agents.map((a) => ({
      externalAgentId: a.external_agent_id,
      role: a.role,
      holdbackPriorCents: a.holdback_cents,
      leaderExternalAgentId: a.leader_id ? externalIdById.get(a.leader_id) : undefined,
    }));
    await broadcastLiveLog(env, payrollId, { level: "info", message: `Loaded ${agentRoster.length} active agents` });

    const input: EngineInput = {
      runId: `payroll-${payrollId}-${Date.now()}`,
      payrollPeriod: { start: payroll.start_date, end: payroll.end_date },
      sales,
      agentRoster,
      engineVersion,
    };

    await broadcastLiveLog(env, payrollId, { level: "info", message: `Running commission engine ${engineVersion}...` });
    const output = await runEngine(env, engineVersion, input);

    for (const warning of output.warnings) {
      await broadcastLiveLog(env, payrollId, { level: "warning", message: warning });
    }

    await insertPaymentsForPayroll(env, payrollId, output.agentCommissions);
    await transitionPayrollStatus(env, payrollId, "calculated", {
      totalCents: output.summary.totalPayableCents,
      engineVersion,
      engineInputJson: JSON.stringify(input),
    });

    const summaryMessage = `Calculated: ${output.summary.agentCount} agents, $${(output.summary.totalPayableCents / 100).toFixed(2)} total`;
    await logEvent(env, {
      source: "payroll",
      level: "success",
      message: `Payroll ${payrollId} ${summaryMessage}`,
      meta: { payrollId, summary: output.summary, warnings: output.warnings },
    });
    await broadcastLiveLog(env, payrollId, { level: "success", message: summaryMessage, action: "finished" });

    await recordPayrollRun(
      env,
      { id: payrollId, status: "calculated", total_cents: output.summary.totalPayableCents, engine_version: engineVersion },
      output.summary.agentCount
    );
    // Read back the just-inserted rows rather than mapping engine output directly —
    // insertPaymentsForPayroll already resolved external agent ids to internal D1 ids.
    // external_agent_id is what BigQuery should show a human, agent_id is kept
    // alongside it only because historical rows already used it as the join key.
    const insertedPayments = await listPaymentsWithAgentForPayroll(env, payrollId);
    await recordAgentCommissions(
      env,
      payrollId,
      insertedPayments.map((p) => ({
        agent_id: p.agent_id,
        external_agent_id: p.external_agent_id,
        amount_cents: p.amount_cents,
        holdback_new_cents: p.holdback_new_cents,
        status: p.status,
      }))
    );
  } catch (err) {
    await transitionPayrollStatus(env, payrollId, "initiated", { failure: true });
    const message = `Calculation failed: ${(err as Error).message}`;
    await logEvent(env, { source: "payroll", level: "error", message: `Payroll ${payrollId} ${message}`, meta: { payrollId } });
    await broadcastLiveLog(env, payrollId, { level: "error", message, action: "finished" });
    throw err;
  }
}
