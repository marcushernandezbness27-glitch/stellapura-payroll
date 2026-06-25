import { describe, it, expect } from "vitest";
import { validateRateTableConfig, buildEngineFromConfig, type RateTableConfig } from "./rate-table-config";
import type { EngineInput } from "./types";

function baseInput(overrides: Partial<EngineInput> = {}): EngineInput {
  return {
    runId: "test-run-1",
    payrollPeriod: { start: "2026-06-01", end: "2026-06-07" },
    sales: [],
    agentRoster: [],
    engineVersion: "v2-test",
    ...overrides,
  };
}

function baseConfig(overrides: Partial<RateTableConfig> = {}): RateTableConfig {
  return {
    version: "v2-test",
    holdbackRatePercent: 10,
    defaultRatesByRole: { managing_partner: 0.1, senior_associate: 0.2, jr_associate: 0.15, trainee: 0.1 },
    rateTable: [],
    overrideSplits: [],
    ...overrides,
  };
}

describe("validateRateTableConfig", () => {
  it("rejects invalid JSON", () => {
    expect(() => validateRateTableConfig("{not json")).toThrow(/Invalid JSON/);
  });

  it("rejects a config missing required fields", () => {
    expect(() => validateRateTableConfig(JSON.stringify({ version: "v2" }))).toThrow(/holdbackRatePercent/);
  });

  it("rejects a malformed rateTable row", () => {
    const json = JSON.stringify({
      ...baseConfig(),
      rateTable: [{ category: "Fiber Internet" }], // missing item/ratesByRole
    });
    expect(() => validateRateTableConfig(json)).toThrow(/Invalid rateTable row/);
  });

  it("rejects a malformed overrideSplits row", () => {
    const json = JSON.stringify({
      ...baseConfig(),
      overrideSplits: [{ managingPartnerExternalId: "10003" }], // missing recipientExternalId/percent
    });
    expect(() => validateRateTableConfig(json)).toThrow(/Invalid overrideSplits row/);
  });

  it("accepts a valid config with empty rateTable/overrideSplits", () => {
    expect(validateRateTableConfig(JSON.stringify(baseConfig()))).toEqual(baseConfig());
  });
});

describe("buildEngineFromConfig", () => {
  it("falls back to defaultRatesByRole when no rate-table row matches", async () => {
    const config = baseConfig();
    const engine = buildEngineFromConfig(config);
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "A1", amountCents: 10000, type: "sale", occurredAt: "2026-06-02" }],
      agentRoster: [{ externalAgentId: "A1", role: "senior_associate", holdbackPriorCents: 0 }],
    });

    const output = await engine.calculate(input);

    // 10000 * 0.20 = 2000 gross, holdback = 200, amount = 1800
    expect(output.agentCommissions[0]?.amountCents).toBe(1800);
  });

  it("applies a flat rate-table row instead of the default fraction when category/item match", async () => {
    const config = baseConfig({
      rateTable: [{ category: "Fiber Internet", item: "1 Gig", ratesByRole: { senior_associate: 15000 } }],
    });
    const engine = buildEngineFromConfig(config);
    const input = baseInput({
      sales: [
        { externalSaleId: "s1", externalAgentId: "A1", amountCents: 99999, type: "sale", occurredAt: "2026-06-02", category: "Fiber Internet", item: "1 Gig" },
      ],
      agentRoster: [{ externalAgentId: "A1", role: "senior_associate", holdbackPriorCents: 0 }],
    });

    const output = await engine.calculate(input);

    // Flat 15000 cents regardless of sale amount, minus 10% holdback = 13500
    expect(output.agentCommissions[0]?.amountCents).toBe(13500);
  });

  it("splits a managing partner's commission across override-split recipients by percent", async () => {
    const config = baseConfig({
      defaultRatesByRole: { managing_partner: 1.0 }, // 100% for easy math
      overrideSplits: [{ managingPartnerExternalId: "MP1", recipientExternalId: "R1", percent: 25 }],
    });
    const engine = buildEngineFromConfig(config);
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "MP1", amountCents: 10000, type: "sale", occurredAt: "2026-06-02" }],
      agentRoster: [
        { externalAgentId: "MP1", role: "managing_partner", holdbackPriorCents: 0 },
        { externalAgentId: "R1", role: "trainee", holdbackPriorCents: 0 },
      ],
    });

    const output = await engine.calculate(input);
    const mp = output.agentCommissions.find((a) => a.externalAgentId === "MP1");
    const recipient = output.agentCommissions.find((a) => a.externalAgentId === "R1");

    // Gross commission = 10000. Recipient gets 25% = 2500 (no holdback role distinction here).
    // MP keeps the 75% remainder = 7500, minus 10% holdback = 6750.
    expect(recipient?.amountCents).toBe(2500 - Math.round(2500 * 0.1));
    expect(mp?.amountCents).toBe(7500 - Math.round(7500 * 0.1));
  });

  it("normalizes override splits that sum over 100% instead of overpaying", async () => {
    const config = baseConfig({
      defaultRatesByRole: { managing_partner: 1.0 },
      overrideSplits: [
        { managingPartnerExternalId: "MP1", recipientExternalId: "R1", percent: 70 },
        { managingPartnerExternalId: "MP1", recipientExternalId: "R2", percent: 70 },
      ],
    });
    const engine = buildEngineFromConfig(config);
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "MP1", amountCents: 10000, type: "sale", occurredAt: "2026-06-02" }],
      agentRoster: [
        { externalAgentId: "MP1", role: "managing_partner", holdbackPriorCents: 0 },
        { externalAgentId: "R1", role: "trainee", holdbackPriorCents: 0 },
        { externalAgentId: "R2", role: "trainee", holdbackPriorCents: 0 },
      ],
    });

    const output = await engine.calculate(input);
    const totalSplitAndMp = output.agentCommissions.reduce((sum, a) => sum + a.amountCents + (a.holdbackNewCents ?? 0), 0);

    // Normalized 70/70 -> 50/50 of the 10000 gross, MP remainder is 0 — total
    // distributed (pre-holdback) should reconcile to the original gross commission.
    expect(totalSplitAndMp).toBe(10000);
  });
});
