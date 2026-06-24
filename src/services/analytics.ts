import { BigQueryClient, isBigQueryLive } from "../integrations/bigquery";
import { logEvent } from "./events";

const DATASET = "stellapura_analytics";

export async function setupAnalyticsSchema(env: Env): Promise<void> {
  if (!isBigQueryLive(env)) throw new Error("BigQuery credentials not configured");
  const bq = new BigQueryClient(env);

  await bq.ensureDataset(DATASET);

  await bq.ensureTable(DATASET, "payroll_runs", [
    { name: "payroll_id", type: "INTEGER", mode: "REQUIRED" },
    { name: "status", type: "STRING", mode: "REQUIRED" },
    { name: "total_cents", type: "INTEGER", mode: "REQUIRED" },
    { name: "agent_count", type: "INTEGER", mode: "REQUIRED" },
    { name: "engine_version", type: "STRING" },
    { name: "recorded_at", type: "TIMESTAMP", mode: "REQUIRED" },
  ]);

  await bq.ensureTable(DATASET, "agent_commissions", [
    { name: "payroll_id", type: "INTEGER", mode: "REQUIRED" },
    { name: "agent_id", type: "INTEGER", mode: "REQUIRED" }, // internal DB id — kept for historical rows, not meaningful to a human reader
    { name: "amount_cents", type: "INTEGER", mode: "REQUIRED" },
    { name: "holdback_new_cents", type: "INTEGER", mode: "REQUIRED" },
    { name: "status", type: "STRING", mode: "REQUIRED" },
    { name: "recorded_at", type: "TIMESTAMP", mode: "REQUIRED" },
  ]);

  // Added after the fact — existing tables don't get this from ensureTable
  // (which only creates missing tables, never alters existing ones).
  await bq.ensureColumn(DATASET, "agent_commissions", "external_agent_id", "STRING");
}

// Every write here is best-effort — analytics must never block or fail the
// actual payroll operation. A dropped BigQuery row is recoverable (rerun
// the sync later); a failed payroll calculation due to an analytics outage is not.
export async function recordPayrollRun(
  env: Env,
  payroll: { id: number; status: string; total_cents: number; engine_version: string | null },
  agentCount: number
): Promise<void> {
  if (!isBigQueryLive(env)) return;
  try {
    const bq = new BigQueryClient(env);
    await bq.insertRows(DATASET, "payroll_runs", [
      {
        payroll_id: payroll.id,
        status: payroll.status,
        total_cents: payroll.total_cents,
        agent_count: agentCount,
        engine_version: payroll.engine_version,
        recorded_at: new Date().toISOString(),
      },
    ]);
  } catch (err) {
    await logEvent(env, { source: "analytics", level: "warning", message: `BigQuery payroll_runs write failed: ${(err as Error).message}` });
  }
}

export async function recordAgentCommissions(
  env: Env,
  payrollId: number,
  payments: { agent_id: number; external_agent_id: string; amount_cents: number; holdback_new_cents: number; status: string }[]
): Promise<void> {
  if (!isBigQueryLive(env) || payments.length === 0) return;
  try {
    const bq = new BigQueryClient(env);
    const recordedAt = new Date().toISOString();
    await bq.insertRows(
      DATASET,
      "agent_commissions",
      payments.map((p) => ({
        payroll_id: payrollId,
        agent_id: p.agent_id,
        external_agent_id: p.external_agent_id,
        amount_cents: p.amount_cents,
        holdback_new_cents: p.holdback_new_cents,
        status: p.status,
        recorded_at: recordedAt,
      }))
    );
  } catch (err) {
    await logEvent(env, { source: "analytics", level: "warning", message: `BigQuery agent_commissions write failed: ${(err as Error).message}` });
  }
}
