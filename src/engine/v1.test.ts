import { describe, it, expect } from "vitest";
import { engineV1 } from "./v1";
import type { EngineInput } from "./types";

function baseInput(overrides: Partial<EngineInput> = {}): EngineInput {
  return {
    runId: "test-run-1",
    payrollPeriod: { start: "2026-06-01", end: "2026-06-07" },
    sales: [],
    agentRoster: [],
    engineVersion: "v1",
    ...overrides,
  };
}

describe("engineV1", () => {
  it("computes commission, holdback, and prior holdback release for a single agent", async () => {
    const input = baseInput({
      sales: [
        { externalSaleId: "s1", externalAgentId: "A1", amountCents: 10000, type: "sale", occurredAt: "2026-06-02" },
      ],
      agentRoster: [{ externalAgentId: "A1", role: "senior_associate", holdbackPriorCents: 500 }],
    });

    const output = await engineV1.calculate(input);

    // 10000 * 0.20 = 2000 gross. Holdback new = 2000 * 0.10 = 200.
    // amount = 2000 - 200 + 500 prior = 2300
    expect(output.agentCommissions).toHaveLength(1);
    expect(output.agentCommissions[0]).toMatchObject({
      externalAgentId: "A1",
      amountCents: 2300,
      holdbackPriorCents: 500,
      holdbackNewCents: 200,
      totalProductionCents: 10000,
      totalCancellationsCents: 0,
    });
    expect(output.summary.totalPayableCents).toBe(2300);
    expect(output.summary.agentCount).toBe(1);
  });

  it("nets cancellations against production before applying rate", async () => {
    const input = baseInput({
      sales: [
        { externalSaleId: "s1", externalAgentId: "A1", amountCents: 10000, type: "sale", occurredAt: "2026-06-02" },
        { externalSaleId: "s2", externalAgentId: "A1", amountCents: 4000, type: "cancellation", occurredAt: "2026-06-03" },
      ],
      agentRoster: [{ externalAgentId: "A1", role: "senior_associate", holdbackPriorCents: 0 }],
    });

    const output = await engineV1.calculate(input);

    // net production = 6000, gross = 6000*0.2 = 1200, holdback = 120, amount = 1080
    expect(output.agentCommissions[0]?.amountCents).toBe(1080);
    expect(output.agentCommissions[0]?.totalCancellationsCents).toBe(4000);
  });

  it("flags negative net production with a warning instead of throwing", async () => {
    const input = baseInput({
      sales: [
        { externalSaleId: "s1", externalAgentId: "A1", amountCents: 1000, type: "sale", occurredAt: "2026-06-02" },
        { externalSaleId: "s2", externalAgentId: "A1", amountCents: 5000, type: "cancellation", occurredAt: "2026-06-03" },
      ],
      agentRoster: [{ externalAgentId: "A1", role: "trainee", holdbackPriorCents: 0 }],
    });

    const output = await engineV1.calculate(input);

    expect(output.warnings.length).toBeGreaterThan(0);
    expect(output.agentCommissions[0]?.warnings).toContain("negative_net_production");
  });

  it("skips agents with no sales activity in the period", async () => {
    const input = baseInput({
      sales: [],
      agentRoster: [{ externalAgentId: "A1", role: "senior_associate", holdbackPriorCents: 500 }],
    });

    const output = await engineV1.calculate(input);

    expect(output.agentCommissions).toHaveLength(0);
    expect(output.summary.totalPayableCents).toBe(0);
  });

  it("is deterministic for the same input (no hidden randomness)", async () => {
    const input = baseInput({
      sales: [
        { externalSaleId: "s1", externalAgentId: "A1", amountCents: 7777, type: "sale", occurredAt: "2026-06-02" },
      ],
      agentRoster: [{ externalAgentId: "A1", role: "jr_associate", holdbackPriorCents: 0 }],
    });

    const first = await engineV1.calculate(input);
    const second = await engineV1.calculate(input);
    expect(first).toEqual(second);
  });
});
