import { getSetting } from "./db/admin-settings";
import { createPayroll } from "./db/payrolls";
import { calculatePayroll } from "./services/calculate";
import { submitPayroll } from "./services/submit";
import { logEvent } from "./services/events";

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

// Rolling 7-day window ending the day before the run, so the period is
// always fully closed (no partial "today" data) regardless of what time the
// cron actually fires.
function computePeriod(scheduledTime: number): { start: string; end: string } {
  const end = new Date(scheduledTime);
  end.setUTCDate(end.getUTCDate() - 1);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - 6);
  return { start: isoDate(start), end: isoDate(end) };
}

async function pickEngineVersion(env: Env): Promise<string> {
  // Use whichever uploaded engine the admin has most recently activated, if
  // any — otherwise fall back to the built-in v1. Keeps Phase 2's engine
  // activation in effect for scheduled runs without a separate setting.
  const row = await env.DB.prepare("SELECT version FROM engine_versions WHERE status = 'active' ORDER BY activated_at DESC LIMIT 1").first<{ version: string }>();
  return row?.version ?? "v1";
}

export async function scheduled(event: ScheduledEvent, env: Env, _ctx: ExecutionContext): Promise<void> {
  const schedulingEnabled = (await getSetting(env, "scheduling_enabled", "true")) === "true";
  if (!schedulingEnabled) {
    await logEvent(env, { source: "scheduler", level: "info", message: "Scheduled payroll run skipped — scheduling_enabled is false" });
    return;
  }

  const { start, end } = computePeriod(event.scheduledTime);

  const existing = await env.DB.prepare("SELECT id, status FROM payrolls WHERE start_date = ? AND end_date = ?")
    .bind(start, end)
    .first<{ id: number; status: string }>();

  // Idempotency: Cloudflare cron delivery is at-least-once. If a payroll for
  // this exact period already exists and isn't sitting in a state that
  // implies a prior failed attempt, skip rather than create a duplicate.
  if (existing && existing.status !== "initiated") {
    await logEvent(env, {
      source: "scheduler",
      level: "info",
      message: `Scheduled run for ${start}..${end} skipped — payroll ${existing.id} already exists with status "${existing.status}"`,
    });
    return;
  }

  const payrollId = existing ? existing.id : await createPayroll(env, start, end);
  await logEvent(env, { source: "scheduler", level: "info", message: `Scheduled payroll ${payrollId} starting for period ${start}..${end}` });

  try {
    const engineVersion = await pickEngineVersion(env);
    await calculatePayroll(env, payrollId, engineVersion);
  } catch (err) {
    await logEvent(env, { source: "scheduler", level: "error", message: `Scheduled payroll ${payrollId} calculation failed: ${(err as Error).message}` });
    return; // do not attempt submit on a failed calculate
  }

  try {
    await submitPayroll(env, payrollId);
    await logEvent(env, { source: "scheduler", level: "success", message: `Scheduled payroll ${payrollId} calculated and submitted automatically` });
  } catch (err) {
    await logEvent(env, { source: "scheduler", level: "error", message: `Scheduled payroll ${payrollId} submission failed: ${(err as Error).message}` });
  }
}
