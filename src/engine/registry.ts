import type { CommissionEngine, EngineInput, EngineOutput } from "./types";
import { engineV1 } from "./v1";
import { getActiveEngineVersion, listAllEngineVersions } from "../db/engines";
import { validateRateTableConfig, buildEngineFromConfig } from "./rate-table-config";

// Built-in engines, always available regardless of what's in D1. Admin-uploaded
// engines (rate-table configs, validated and activated via /admin/engines)
// layer on top — a version name here always wins if it collides, since the
// static set can't be deleted.
const STATIC_ENGINES: Record<string, CommissionEngine> = {
  v1: engineV1,
};

export async function getEngine(env: Env, version: string): Promise<CommissionEngine> {
  if (STATIC_ENGINES[version]) return STATIC_ENGINES[version];

  const row = await getActiveEngineVersion(env, version);
  if (!row) {
    throw new Error(`Unknown or inactive commission engine version: ${version}`);
  }
  const config = validateRateTableConfig(row.source_code);
  return buildEngineFromConfig(config);
}

export async function runEngine(env: Env, version: string, input: EngineInput): Promise<EngineOutput> {
  const engine = await getEngine(env, version);
  return engine.calculate(input);
}

export async function listEngineVersions(env: Env): Promise<string[]> {
  const dbRows = await listAllEngineVersions(env);
  const activeDbVersions = dbRows.filter((r) => r.status === "active").map((r) => r.version);
  return [...Object.keys(STATIC_ENGINES), ...activeDbVersions];
}
