import { describe, it, expect } from "vitest";
import { isValidEngineOutputShape, diffAgentCommissions } from "./engine-validation";
import type { EngineOutput } from "../engine/types";

function output(overrides: Partial<EngineOutput> = {}): EngineOutput {
  return {
    runId: "run-1",
    agentCommissions: [],
    summary: { totalPayableCents: 0, agentCount: 0 },
    warnings: [],
    ...overrides,
  };
}

describe("isValidEngineOutputShape", () => {
  it("accepts a well-formed output", () => {
    expect(isValidEngineOutputShape(output())).toBe(true);
  });

  it("rejects null/undefined", () => {
    expect(isValidEngineOutputShape(null)).toBe(false);
    expect(isValidEngineOutputShape(undefined)).toBe(false);
  });

  it("rejects an output missing agentCommissions", () => {
    const bad = { summary: {}, warnings: [] };
    expect(isValidEngineOutputShape(bad)).toBe(false);
  });

  it("rejects an output where warnings isn't an array", () => {
    const bad = { agentCommissions: [], summary: {}, warnings: "none" };
    expect(isValidEngineOutputShape(bad)).toBe(false);
  });

  it("rejects an output missing summary", () => {
    const bad = { agentCommissions: [], warnings: [] };
    expect(isValidEngineOutputShape(bad)).toBe(false);
  });
});

describe("diffAgentCommissions", () => {
  it("returns no diffs when amounts match exactly", () => {
    const baseline = output({ agentCommissions: [{ externalAgentId: "A1", amountCents: 1000, holdbackPriorCents: 0, holdbackNewCents: 0, totalProductionCents: 0, totalCancellationsCents: 0, warnings: [] }] });
    const candidate = output({ agentCommissions: [{ externalAgentId: "A1", amountCents: 1000, holdbackPriorCents: 0, holdbackNewCents: 0, totalProductionCents: 0, totalCancellationsCents: 0, warnings: [] }] });
    expect(diffAgentCommissions(candidate, baseline)).toEqual([]);
  });

  it("flags an agent whose amount differs from baseline", () => {
    const baseline = output({ agentCommissions: [{ externalAgentId: "A1", amountCents: 1000, holdbackPriorCents: 0, holdbackNewCents: 0, totalProductionCents: 0, totalCancellationsCents: 0, warnings: [] }] });
    const candidate = output({ agentCommissions: [{ externalAgentId: "A1", amountCents: 1500, holdbackPriorCents: 0, holdbackNewCents: 0, totalProductionCents: 0, totalCancellationsCents: 0, warnings: [] }] });
    expect(diffAgentCommissions(candidate, baseline)).toEqual([
      { externalAgentId: "A1", baselineAmountCents: 1000, candidateAmountCents: 1500 },
    ]);
  });

  it("treats an agent missing from the baseline as a diff against zero", () => {
    const baseline = output({ agentCommissions: [] });
    const candidate = output({ agentCommissions: [{ externalAgentId: "A2", amountCents: 500, holdbackPriorCents: 0, holdbackNewCents: 0, totalProductionCents: 0, totalCancellationsCents: 0, warnings: [] }] });
    expect(diffAgentCommissions(candidate, baseline)).toEqual([
      { externalAgentId: "A2", baselineAmountCents: 0, candidateAmountCents: 500 },
    ]);
  });

  it("flags an agent paid in the baseline but entirely absent from the candidate", () => {
    const baseline = output({ agentCommissions: [{ externalAgentId: "A1", amountCents: 1000, holdbackPriorCents: 0, holdbackNewCents: 0, totalProductionCents: 0, totalCancellationsCents: 0, warnings: [] }] });
    const candidate = output({ agentCommissions: [] });
    expect(diffAgentCommissions(candidate, baseline)).toEqual([
      { externalAgentId: "A1", baselineAmountCents: 1000, candidateAmountCents: 0 },
    ]);
  });
});
