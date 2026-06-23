import type { CommissionEngine, EngineInput, EngineOutput } from "./types";
import { engineV1 } from "./v1";

// Admin-selectable version registry. Adding a new version means adding a new
// pure function here (or, later, an HTTP-calling client with the same
// CommissionEngine shape for an externally hosted engine) — never editing v1.
const ENGINES: Record<string, CommissionEngine> = {
  v1: engineV1,
};

export function getEngine(version: string): CommissionEngine {
  const engine = ENGINES[version];
  if (!engine) {
    throw new Error(`Unknown commission engine version: ${version}`);
  }
  return engine;
}

export async function runEngine(version: string, input: EngineInput): Promise<EngineOutput> {
  const engine = getEngine(version);
  return engine.calculate(input);
}

export function listEngineVersions(): string[] {
  return Object.keys(ENGINES);
}
