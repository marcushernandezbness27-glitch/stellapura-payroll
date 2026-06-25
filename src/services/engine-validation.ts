import { getEngineVersionById, setEngineStatus, listFixtures, insertFixture } from "../db/engines";
import { validateRateTableConfig, buildEngineFromConfig } from "../engine/rate-table-config";
import { engineV1 } from "../engine/v1";
import type { EngineInput, EngineOutput } from "../engine/types";

export interface AmountDiff {
  externalAgentId: string;
  baselineAmountCents: number;
  candidateAmountCents: number;
}

interface FixtureResult {
  label: string;
  error?: string;
  diffs?: AmountDiff[];
}

interface ValidationReport {
  ok: boolean;
  errors: string[];
  fixtureResults: FixtureResult[];
}

// Pure structural check, extracted so it's unit-testable without D1 — an
// uploaded engine that throws or returns the wrong shape fails validation
// regardless of whether the dollar amounts would otherwise look reasonable.
export function isValidEngineOutputShape(candidate: unknown): candidate is EngineOutput {
  if (!candidate || typeof candidate !== "object") return false;
  const c = candidate as Partial<EngineOutput>;
  return Array.isArray(c.agentCommissions) && Boolean(c.summary) && Array.isArray(c.warnings);
}

// Pure diff, extracted so it's unit-testable without D1 — per-agent amount
// differences between a candidate engine's output and the stored baseline.
// Business-correctness judgment (are these diffs expected) stays the admin's
// call; this only computes what differs.
export function diffAgentCommissions(candidate: EngineOutput, baseline: EngineOutput): AmountDiff[] {
  const baselineByAgent = new Map(baseline.agentCommissions.map((a) => [a.externalAgentId, a.amountCents]));
  const candidateByAgent = new Map(candidate.agentCommissions.map((a) => [a.externalAgentId, a.amountCents]));

  const diffs: AmountDiff[] = candidate.agentCommissions
    .filter((a) => baselineByAgent.get(a.externalAgentId) !== a.amountCents)
    .map((a) => ({
      externalAgentId: a.externalAgentId,
      baselineAmountCents: baselineByAgent.get(a.externalAgentId) ?? 0,
      candidateAmountCents: a.amountCents,
    }));

  // An agent paid in the baseline but entirely absent from the candidate's
  // output is a regression too — silently dropping someone from payroll is
  // exactly the kind of diff this report exists to surface.
  for (const [externalAgentId, baselineAmountCents] of baselineByAgent) {
    if (!candidateByAgent.has(externalAgentId)) {
      diffs.push({ externalAgentId, baselineAmountCents, candidateAmountCents: 0 });
    }
  }

  return diffs;
}

// Ensures there's at least one fixture to validate against, defaulting to a
// replay of the most recent calculated payroll's real EngineInput — realistic
// data with zero extra admin effort. No-ops once any fixture exists.
export async function ensureDefaultFixture(env: Env): Promise<void> {
  const existing = await listFixtures(env);
  if (existing.length > 0) return;

  const payroll = await env.DB.prepare(
    "SELECT id, engine_version, engine_input_json FROM payrolls WHERE engine_input_json IS NOT NULL ORDER BY id DESC LIMIT 1"
  ).first<{ id: number; engine_version: string | null; engine_input_json: string }>();
  if (!payroll) return; // nothing to replay yet — first upload will validate against zero fixtures

  const input: EngineInput = JSON.parse(payroll.engine_input_json);
  const baselineVersion = payroll.engine_version ?? "v1";
  // Only the static v1 engine is safely re-runnable here without risking a
  // circular dependency on an uploaded config being valid before it's checked.
  const baselineOutput = await engineV1.calculate({ ...input, engineVersion: baselineVersion });

  await insertFixture(env, {
    label: `payroll-${payroll.id}-replay`,
    inputJson: JSON.stringify(input),
    baselineEngineVersion: baselineVersion,
    baselineOutputJson: JSON.stringify(baselineOutput),
  });
}

// Auto-fails only on structural problems (invalid JSON/shape, throw, missing
// output fields) — business-correctness review (do the dollar amounts look
// right) is the admin's manual judgment call, surfaced via the diff report,
// before promoting validated -> active.
export async function validateUploadedEngine(env: Env, engineId: number): Promise<ValidationReport> {
  const row = await getEngineVersionById(env, engineId);
  if (!row) throw new Error(`Engine version ${engineId} not found`);

  const errors: string[] = [];
  let engine;
  try {
    const config = validateRateTableConfig(row.source_code);
    engine = buildEngineFromConfig(config);
  } catch (err) {
    const report: ValidationReport = { ok: false, errors: [(err as Error).message], fixtureResults: [] };
    await setEngineStatus(env, engineId, "rejected", JSON.stringify(report));
    return report;
  }

  await ensureDefaultFixture(env);
  const fixtures = await listFixtures(env);
  const fixtureResults: FixtureResult[] = [];

  for (const fixture of fixtures) {
    try {
      const input: EngineInput = JSON.parse(fixture.input_json);
      const baseline: EngineOutput = JSON.parse(fixture.baseline_output_json);
      const candidate = await engine.calculate(input);

      if (!isValidEngineOutputShape(candidate)) {
        fixtureResults.push({ label: fixture.label, error: "Output missing required shape (agentCommissions/summary/warnings)" });
        errors.push(`Fixture "${fixture.label}": output shape invalid`);
        continue;
      }

      const diffs = diffAgentCommissions(candidate, baseline);
      fixtureResults.push({ label: fixture.label, diffs });
    } catch (err) {
      fixtureResults.push({ label: fixture.label, error: (err as Error).message });
      errors.push(`Fixture "${fixture.label}": ${(err as Error).message}`);
    }
  }

  const report: ValidationReport = { ok: errors.length === 0, errors, fixtureResults };
  await setEngineStatus(env, engineId, errors.length === 0 ? "validated" : "rejected", JSON.stringify(report));
  return report;
}
