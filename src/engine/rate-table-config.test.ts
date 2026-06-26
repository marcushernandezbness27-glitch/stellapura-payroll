import { describe, it, expect } from "vitest";
import { validateRateTableConfig, buildEngineFromConfig, type RateTableConfig, type RateTableRow } from "./rate-table-config";
import type { EngineInput, AgentRosterEntry } from "./types";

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

const FIBER_1GIG_ROW: RateTableRow = {
  category: "Fiber Internet",
  item: "1 Gig",
  managingPartner: 30000,
  mpOverride: 10000,
  mp2: 2500,
  mp3: 1000,
  mp4: 500,
  seniorAssociate: 17000,
  seniorAssociateOverride: 1500,
  associate: 0,
  associateOverride: 0,
  jrAssociate: 15000,
  jrAssociateOverride: 1500,
  allowNonMpOverrides: true,
};

describe("validateRateTableConfig", () => {
  it("rejects invalid JSON", () => {
    expect(() => validateRateTableConfig("{not json")).toThrow(/Invalid JSON/);
  });

  it("rejects a config missing required fields", () => {
    expect(() => validateRateTableConfig(JSON.stringify({ version: "v2" }))).toThrow(/holdbackRatePercent/);
  });

  it("rejects a malformed rateTable row", () => {
    const json = JSON.stringify({ ...baseConfig(), rateTable: [{ category: "Fiber Internet" }] }); // missing item
    expect(() => validateRateTableConfig(json)).toThrow(/Invalid rateTable row/);
  });

  it("rejects a malformed overrideSplits row", () => {
    const json = JSON.stringify({ ...baseConfig(), overrideSplits: [{ managingPartnerExternalId: "10003" }] });
    expect(() => validateRateTableConfig(json)).toThrow(/Invalid overrideSplits row/);
  });

  it("rejects an invalid splitType", () => {
    const json = JSON.stringify({
      ...baseConfig(),
      overrideSplits: [{ managingPartnerExternalId: "MP1", recipientExternalId: "R1", percent: 10, splitType: "MP_5G" }],
    });
    expect(() => validateRateTableConfig(json)).toThrow(/Invalid overrideSplits.splitType/);
  });

  it("accepts a valid config with empty rateTable/overrideSplits", () => {
    expect(validateRateTableConfig(JSON.stringify(baseConfig()))).toEqual(baseConfig());
  });
});

describe("buildEngineFromConfig — seller-only behavior", () => {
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

  it("applies the rate-table row's base rate for the seller's role when category/item match", async () => {
    const config = baseConfig({ rateTable: [FIBER_1GIG_ROW] });
    const engine = buildEngineFromConfig(config);
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "A1", amountCents: 99999, type: "sale", occurredAt: "2026-06-02", category: "Fiber Internet", item: "1 Gig" }],
      agentRoster: [{ externalAgentId: "A1", role: "senior_associate", holdbackPriorCents: 0 }],
    });

    const output = await engine.calculate(input);

    // Flat 17000 cents regardless of sale amount, minus 10% holdback = 15300
    expect(output.agentCommissions[0]?.amountCents).toBe(15300);
  });

  it("pays a trainee seller the jrAssociate base rate (no separate trainee rate field)", async () => {
    const config = baseConfig({ rateTable: [FIBER_1GIG_ROW] });
    const engine = buildEngineFromConfig(config);
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "A1", type: "sale", occurredAt: "2026-06-02", category: "Fiber Internet", item: "1 Gig" }],
      agentRoster: [{ externalAgentId: "A1", role: "trainee", holdbackPriorCents: 0 }],
    });

    const output = await engine.calculate(input);

    // jrAssociate base = 15000, holdback 10% = 1500, amount = 13500
    expect(output.agentCommissions[0]?.amountCents).toBe(13500);
  });
});

describe("buildEngineFromConfig — leadership chain walk", () => {
  function chainRoster(): AgentRosterEntry[] {
    return [
      { externalAgentId: "SELLER", role: "trainee", holdbackPriorCents: 0, leaderExternalAgentId: "JR_LEADER" },
      { externalAgentId: "JR_LEADER", role: "jr_associate", holdbackPriorCents: 0, leaderExternalAgentId: "MP1" },
      { externalAgentId: "MP1", role: "managing_partner", holdbackPriorCents: 0 },
    ];
  }

  it("pays the seller, the Jr leader's override, and the MP's override on a NEW Fiber 1 Gig sale", async () => {
    const config = baseConfig({ rateTable: [FIBER_1GIG_ROW] });
    const engine = buildEngineFromConfig(config);
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "SELLER", type: "sale", occurredAt: "2026-06-02", category: "Fiber Internet", item: "1 Gig" }],
      agentRoster: chainRoster(),
    });

    const output = await engine.calculate(input);
    const byId = new Map(output.agentCommissions.map((a) => [a.externalAgentId, a]));

    expect(byId.get("SELLER")?.amountCents).toBe(Math.round(15000 * 0.9)); // jrAssociate base, 10% holdback
    expect(byId.get("JR_LEADER")?.amountCents).toBe(Math.round(1500 * 0.9)); // jrAssociateOverride, depth 1 — eligible
    expect(byId.get("MP1")?.amountCents).toBe(Math.round(10000 * 0.9)); // mpOverride, first MP in chain
  });

  it("pays a second managing partner further up the chain the mp2 generation rate, not mpOverride", async () => {
    const config = baseConfig({ rateTable: [FIBER_1GIG_ROW] });
    const engine = buildEngineFromConfig(config);
    const roster: AgentRosterEntry[] = [
      { externalAgentId: "SELLER", role: "trainee", holdbackPriorCents: 0, leaderExternalAgentId: "MP1" },
      { externalAgentId: "MP1", role: "managing_partner", holdbackPriorCents: 0, leaderExternalAgentId: "MP2" },
      { externalAgentId: "MP2", role: "managing_partner", holdbackPriorCents: 0 },
    ];
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "SELLER", type: "sale", occurredAt: "2026-06-02", category: "Fiber Internet", item: "1 Gig" }],
      agentRoster: roster,
    });

    const output = await engine.calculate(input);
    const byId = new Map(output.agentCommissions.map((a) => [a.externalAgentId, a]));

    expect(byId.get("MP1")?.amountCents).toBe(Math.round(10000 * 0.9)); // mpOverride (1st MP)
    expect(byId.get("MP2")?.amountCents).toBe(Math.round(2500 * 0.9)); // mp2 (2nd MP)
  });

  it("does not pay a Jr/Associate/Senior override when allowNonMpOverrides is false", async () => {
    const nonFiberRow: RateTableRow = { ...FIBER_1GIG_ROW, category: "Wireless", item: "Line", allowNonMpOverrides: false };
    const config = baseConfig({ rateTable: [nonFiberRow] });
    const engine = buildEngineFromConfig(config);
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "SELLER", type: "sale", occurredAt: "2026-06-02", category: "Wireless", item: "Line" }],
      agentRoster: chainRoster(),
    });

    const output = await engine.calculate(input);
    const byId = new Map(output.agentCommissions.map((a) => [a.externalAgentId, a]));

    expect(byId.has("JR_LEADER")).toBe(false); // no override paid at all
    expect(byId.get("MP1")?.amountCents).toBe(Math.round(10000 * 0.9)); // MP override is independent of the gate
  });

  it("does not pay a SeniorAssociate override beyond depth 3", async () => {
    const config = baseConfig({ rateTable: [FIBER_1GIG_ROW] });
    const engine = buildEngineFromConfig(config);
    // 5 levels: seller(trainee) -> sr1 -> sr2 -> sr3 -> sr4(senior_associate, idx 4 > depth 3)
    const roster: AgentRosterEntry[] = [
      { externalAgentId: "SELLER", role: "trainee", holdbackPriorCents: 0, leaderExternalAgentId: "L1" },
      { externalAgentId: "L1", role: "jr_associate", holdbackPriorCents: 0, leaderExternalAgentId: "L2" },
      { externalAgentId: "L2", role: "associate", holdbackPriorCents: 0, leaderExternalAgentId: "L3" },
      { externalAgentId: "L3", role: "senior_associate", holdbackPriorCents: 0, leaderExternalAgentId: "L4" },
      { externalAgentId: "L4", role: "senior_associate", holdbackPriorCents: 0 },
    ];
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "SELLER", type: "sale", occurredAt: "2026-06-02", category: "Fiber Internet", item: "1 Gig" }],
      agentRoster: roster,
    });

    const output = await engine.calculate(input);
    const byId = new Map(output.agentCommissions.map((a) => [a.externalAgentId, a]));

    expect(byId.get("L3")?.amountCents).toBe(Math.round(1500 * 0.9)); // idx 3 <= depth 3 — eligible
    expect(byId.has("L4")).toBe(false); // idx 4 > depth 3 — not eligible
  });
});

describe("buildEngineFromConfig — MP override splits with generation awareness", () => {
  it("applies a splitType: MP_2G rule only to the second MP in the chain, not the first", async () => {
    const config = baseConfig({
      rateTable: [FIBER_1GIG_ROW],
      overrideSplits: [{ managingPartnerExternalId: "MP2", recipientExternalId: "R1", percent: 50, splitType: "MP_2G" }],
    });
    const engine = buildEngineFromConfig(config);
    const roster: AgentRosterEntry[] = [
      { externalAgentId: "SELLER", role: "trainee", holdbackPriorCents: 0, leaderExternalAgentId: "MP1" },
      { externalAgentId: "MP1", role: "managing_partner", holdbackPriorCents: 0, leaderExternalAgentId: "MP2" },
      { externalAgentId: "MP2", role: "managing_partner", holdbackPriorCents: 0 },
      { externalAgentId: "R1", role: "trainee", holdbackPriorCents: 0 },
    ];
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "SELLER", type: "sale", occurredAt: "2026-06-02", category: "Fiber Internet", item: "1 Gig" }],
      agentRoster: roster,
    });

    const output = await engine.calculate(input);
    const byId = new Map(output.agentCommissions.map((a) => [a.externalAgentId, a]));

    expect(byId.get("MP1")?.amountCents).toBe(Math.round(10000 * 0.9)); // unaffected — rule is MP_2G only
    expect(byId.get("MP2")?.amountCents).toBe(Math.round(1250 * 0.9)); // 50% of mp2's 2500
    expect(byId.get("R1")?.amountCents).toBe(Math.round(1250 * 0.9)); // the other 50%
  });

  it("normalizes split percentages that sum over 100% instead of overpaying", async () => {
    const config = baseConfig({
      rateTable: [FIBER_1GIG_ROW],
      overrideSplits: [
        { managingPartnerExternalId: "MP1", recipientExternalId: "R1", percent: 70 },
        { managingPartnerExternalId: "MP1", recipientExternalId: "R2", percent: 70 },
      ],
    });
    const engine = buildEngineFromConfig(config);
    const roster: AgentRosterEntry[] = [
      { externalAgentId: "SELLER", role: "trainee", holdbackPriorCents: 0, leaderExternalAgentId: "MP1" },
      { externalAgentId: "MP1", role: "managing_partner", holdbackPriorCents: 0 },
      { externalAgentId: "R1", role: "trainee", holdbackPriorCents: 0 },
      { externalAgentId: "R2", role: "trainee", holdbackPriorCents: 0 },
    ];
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "SELLER", type: "sale", occurredAt: "2026-06-02", category: "Fiber Internet", item: "1 Gig" }],
      agentRoster: roster,
    });

    const output = await engine.calculate(input);
    const mpShare = output.agentCommissions.find((a) => a.externalAgentId === "MP1");
    const r1 = output.agentCommissions.find((a) => a.externalAgentId === "R1");
    const r2 = output.agentCommissions.find((a) => a.externalAgentId === "R2");

    // Normalized 70/70 -> 50/50 of mpOverride's 10000, MP remainder is 0.
    const total = (r1?.amountCents ?? 0) + (r1?.holdbackNewCents ?? 0) + (r2?.amountCents ?? 0) + (r2?.holdbackNewCents ?? 0);
    expect(total).toBe(10000);
    expect(mpShare).toBeUndefined(); // MP keeps nothing — fully split
  });
});
