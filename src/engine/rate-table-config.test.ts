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
  associate: 17000,
  associateOverride: 1500,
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
      sales: [{ externalSaleId: "s1", externalAgentId: "A1", amountCents: 10000, type: "sale", occurredAt: "2024-01-01" }],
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
      sales: [{ externalSaleId: "s1", externalAgentId: "A1", amountCents: 99999, type: "sale", occurredAt: "2024-01-01", category: "Fiber Internet", item: "1 Gig" }],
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
      sales: [{ externalSaleId: "s1", externalAgentId: "A1", type: "sale", occurredAt: "2024-01-01", category: "Fiber Internet", item: "1 Gig" }],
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
      sales: [{ externalSaleId: "s1", externalAgentId: "SELLER", type: "sale", occurredAt: "2024-01-01", category: "Fiber Internet", item: "1 Gig" }],
      agentRoster: chainRoster(),
    });

    const output = await engine.calculate(input);
    const byId = new Map(output.agentCommissions.map((a) => [a.externalAgentId, a]));

    expect(byId.get("SELLER")?.amountCents).toBe(Math.round(15000 * 0.9)); // jrAssociate base, 10% holdback
    expect(byId.get("JR_LEADER")?.amountCents).toBe(Math.round(1500 * 0.9)); // jrAssociateOverride, depth 1 — eligible
    // mpOverride (10000) + missing-leader fallback for the absent Associate
    // and SeniorAssociate (1500 each) — chainRoster() only has a Jr leader and an MP.
    expect(byId.get("MP1")?.amountCents).toBe(Math.round((10000 + 1500 + 1500) * 0.9));
  });

  it("pays a second managing partner further up the chain the mp2 generation rate, not mpOverride", async () => {
    const config = baseConfig({ rateTable: [{ ...FIBER_1GIG_ROW, allowNonMpOverrides: false }] });
    const engine = buildEngineFromConfig(config);
    const roster: AgentRosterEntry[] = [
      { externalAgentId: "SELLER", role: "trainee", holdbackPriorCents: 0, leaderExternalAgentId: "MP1" },
      { externalAgentId: "MP1", role: "managing_partner", holdbackPriorCents: 0, leaderExternalAgentId: "MP2" },
      { externalAgentId: "MP2", role: "managing_partner", holdbackPriorCents: 0 },
    ];
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "SELLER", type: "sale", occurredAt: "2024-01-01", category: "Fiber Internet", item: "1 Gig" }],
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
      sales: [{ externalSaleId: "s1", externalAgentId: "SELLER", type: "sale", occurredAt: "2024-01-01", category: "Wireless", item: "Line" }],
      agentRoster: chainRoster(),
    });

    const output = await engine.calculate(input);
    const byId = new Map(output.agentCommissions.map((a) => [a.externalAgentId, a]));

    expect(byId.has("JR_LEADER")).toBe(false); // no override paid at all
    expect(byId.get("MP1")?.amountCents).toBe(Math.round(10000 * 0.9)); // MP override is independent of the gate
  });

  it("pays the MP the missing Associate and SeniorAssociate overrides when the chain has gaps", async () => {
    const config = baseConfig({ rateTable: [FIBER_1GIG_ROW] });
    const engine = buildEngineFromConfig(config);
    // Chain: trainee -> jr_associate -> MP. No Associate, no SeniorAssociate
    // anywhere — both their overrides should fall to the MP.
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "SELLER", type: "sale", occurredAt: "2024-01-01", category: "Fiber Internet", item: "1 Gig" }],
      agentRoster: chainRoster(),
    });

    const output = await engine.calculate(input);
    const mp = output.agentCommissions.find((a) => a.externalAgentId === "MP1");

    // mpOverride (10000) + associateOverride (1500) + seniorAssociateOverride (1500) = 13000 gross, 10% holdback
    expect(mp?.amountCents).toBe(Math.round(13000 * 0.9));
  });

  it("pays the MP the seller's own JrAssociate override when the seller is a JrAssociate with no other Jr leader", async () => {
    const config = baseConfig({ rateTable: [FIBER_1GIG_ROW] });
    const engine = buildEngineFromConfig(config);
    const roster: AgentRosterEntry[] = [
      { externalAgentId: "SELLER", role: "jr_associate", holdbackPriorCents: 0, leaderExternalAgentId: "MP1" },
      { externalAgentId: "MP1", role: "managing_partner", holdbackPriorCents: 0 },
    ];
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "SELLER", type: "sale", occurredAt: "2024-01-01", category: "Fiber Internet", item: "1 Gig" }],
      agentRoster: roster,
    });

    const output = await engine.calculate(input);
    const mp = output.agentCommissions.find((a) => a.externalAgentId === "MP1");

    // mpOverride (10000) + associateOverride (1500, missing) + seniorAssociateOverride (1500, missing)
    // + jrAssociateOverride (1500, seller-is-jr-with-no-other-jr-leader fallback) = 14500 gross
    expect(mp?.amountCents).toBe(Math.round(14500 * 0.9));
  });

  it("does not apply the JrAssociate self-fallback when a separate Jr leader exists above the seller", async () => {
    const config = baseConfig({ rateTable: [FIBER_1GIG_ROW] });
    const engine = buildEngineFromConfig(config);
    const roster: AgentRosterEntry[] = [
      { externalAgentId: "SELLER", role: "jr_associate", holdbackPriorCents: 0, leaderExternalAgentId: "JR2" },
      { externalAgentId: "JR2", role: "jr_associate", holdbackPriorCents: 0, leaderExternalAgentId: "MP1" },
      { externalAgentId: "MP1", role: "managing_partner", holdbackPriorCents: 0 },
    ];
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "SELLER", type: "sale", occurredAt: "2024-01-01", category: "Fiber Internet", item: "1 Gig" }],
      agentRoster: roster,
    });

    const output = await engine.calculate(input);
    const jr2 = output.agentCommissions.find((a) => a.externalAgentId === "JR2");
    const mp = output.agentCommissions.find((a) => a.externalAgentId === "MP1");

    // JR2 is a real Jr leader at depth 1 — gets paid the override directly.
    expect(jr2?.amountCents).toBe(Math.round(1500 * 0.9));
    // MP only collects the missing Associate/SeniorAssociate overrides, not JrAssociate (JR2 covers it).
    expect(mp?.amountCents).toBe(Math.round((10000 + 1500 + 1500) * 0.9));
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
      sales: [{ externalSaleId: "s1", externalAgentId: "SELLER", type: "sale", occurredAt: "2024-01-01", category: "Fiber Internet", item: "1 Gig" }],
      agentRoster: roster,
    });

    const output = await engine.calculate(input);
    const byId = new Map(output.agentCommissions.map((a) => [a.externalAgentId, a]));

    expect(byId.get("L3")?.amountCents).toBe(Math.round(1500 * 0.9)); // idx 3 <= depth 3 — eligible
    expect(byId.has("L4")).toBe(false); // idx 4 > depth 3 — not eligible
  });
});

describe("buildEngineFromConfig — MP override splits with generation awareness", () => {
  // allowNonMpOverrides: false isolates these tests from the missing-leader
  // fallback (covered separately above) so the split-percentage arithmetic
  // stays simple — these are about who an MP's split goes to, not about
  // missing-leader money.
  it("applies a splitType: MP_2G rule only to the second MP in the chain, not the first", async () => {
    const config = baseConfig({
      rateTable: [{ ...FIBER_1GIG_ROW, allowNonMpOverrides: false }],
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
      sales: [{ externalSaleId: "s1", externalAgentId: "SELLER", type: "sale", occurredAt: "2024-01-01", category: "Fiber Internet", item: "1 Gig" }],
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
      rateTable: [{ ...FIBER_1GIG_ROW, allowNonMpOverrides: false }],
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
      sales: [{ externalSaleId: "s1", externalAgentId: "SELLER", type: "sale", occurredAt: "2024-01-01", category: "Fiber Internet", item: "1 Gig" }],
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

describe("buildEngineFromConfig — $5 Top Up bonus", () => {
  function chainRoster(): AgentRosterEntry[] {
    return [
      { externalAgentId: "SELLER", role: "trainee", holdbackPriorCents: 0, leaderExternalAgentId: "MP1" },
      { externalAgentId: "MP1", role: "managing_partner", holdbackPriorCents: 0 },
    ];
  }

  it("pays the MP a $5 bonus on a Fiber 1 Gig sale dated on/after the cutoff", async () => {
    const config = baseConfig({ rateTable: [FIBER_1GIG_ROW] });
    const engine = buildEngineFromConfig(config);
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "SELLER", type: "sale", occurredAt: "2026-06-02", category: "Fiber Internet", item: "1 Gig" }],
      agentRoster: chainRoster(),
    });

    const output = await engine.calculate(input);
    const mp = output.agentCommissions.find((a) => a.externalAgentId === "MP1");

    // gross = mpOverride (10000) + missing-leader Jr/Associate/Senior (1500 each = 4500) + $5 top up (500) = 15000
    expect(mp?.amountCents).toBe(Math.round(15000 * 0.9));
  });

  it("does not pay the bonus for a sale dated before the cutoff", async () => {
    const config = baseConfig({ rateTable: [FIBER_1GIG_ROW] });
    const engine = buildEngineFromConfig(config);
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "SELLER", type: "sale", occurredAt: "2025-01-01", category: "Fiber Internet", item: "1 Gig" }],
      agentRoster: chainRoster(),
    });

    const output = await engine.calculate(input);
    const mp = output.agentCommissions.find((a) => a.externalAgentId === "MP1");

    // gross = mpOverride (10000) + missing-leader (4500), no +500 top up
    expect(mp?.amountCents).toBe(Math.round(14500 * 0.9));
  });

  it("does not pay the bonus for a non-Fiber-1-Gig sale", async () => {
    const config = baseConfig({ rateTable: [{ ...FIBER_1GIG_ROW, category: "Fiber Internet", item: "500Mbps" }] });
    const engine = buildEngineFromConfig(config);
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "SELLER", type: "sale", occurredAt: "2026-06-02", category: "Fiber Internet", item: "500Mbps" }],
      agentRoster: chainRoster(),
    });

    const output = await engine.calculate(input);
    const mp = output.agentCommissions.find((a) => a.externalAgentId === "MP1");

    expect(mp?.amountCents).toBe(Math.round(14500 * 0.9)); // no +500
  });

  it("does not pay the bonus when the seller is a SeniorAssociate, not Trainee/JrAssociate", async () => {
    const config = baseConfig({ rateTable: [FIBER_1GIG_ROW] });
    const engine = buildEngineFromConfig(config);
    const roster: AgentRosterEntry[] = [
      { externalAgentId: "SELLER", role: "senior_associate", holdbackPriorCents: 0, leaderExternalAgentId: "MP1" },
      { externalAgentId: "MP1", role: "managing_partner", holdbackPriorCents: 0 },
    ];
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "SELLER", type: "sale", occurredAt: "2026-06-02", category: "Fiber Internet", item: "1 Gig" }],
      agentRoster: roster,
    });

    const output = await engine.calculate(input);
    const mp = output.agentCommissions.find((a) => a.externalAgentId === "MP1");

    // mpOverride (10000) only — SeniorAssociate seller means no missing-leader gap (chain has it) and no top up.
    expect(mp?.amountCents).toBe(Math.round(10000 * 0.9));
  });
});

describe("buildEngineFromConfig — holdback fund balance (capped at $1,000, not withhold-then-release)", () => {
  it("withholds the full 10% when the fund is far from the cap", async () => {
    const config = baseConfig({ rateTable: [{ ...FIBER_1GIG_ROW, allowNonMpOverrides: false }] });
    const engine = buildEngineFromConfig(config);
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "A1", type: "sale", occurredAt: "2024-01-01", category: "Fiber Internet", item: "1 Gig" }],
      agentRoster: [{ externalAgentId: "A1", role: "senior_associate", holdbackPriorCents: 0 }],
    });

    const output = await engine.calculate(input);
    const a1 = output.agentCommissions.find((a) => a.externalAgentId === "A1");

    // gross = 17000, 10% = 1700 added to the fund, payout = 17000 - 1700 = 15300
    expect(a1?.amountCents).toBe(15300);
    expect(a1?.holdbackNewCents).toBe(1700); // new fund balance = 0 + 1700
  });

  it("caps the withholding once the fund balance reaches $1,000, paying the full remainder out", async () => {
    const config = baseConfig({ rateTable: [{ ...FIBER_1GIG_ROW, allowNonMpOverrides: false }] });
    const engine = buildEngineFromConfig(config);
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "A1", type: "sale", occurredAt: "2024-01-01", category: "Fiber Internet", item: "1 Gig" }],
      agentRoster: [{ externalAgentId: "A1", role: "senior_associate", holdbackPriorCents: 99500 }], // $5 short of the $1,000 cap
    });

    const output = await engine.calculate(input);
    const a1 = output.agentCommissions.find((a) => a.externalAgentId === "A1");

    // 10% of 17000 would be 1700, but only 500 is needed to reach the 100000 cap
    expect(a1?.holdbackNewCents).toBe(100_000);
    expect(a1?.amountCents).toBe(17000 - 500);
  });

  it("withholds nothing once the fund is already at the cap, paying the full gross commission", async () => {
    const config = baseConfig({ rateTable: [{ ...FIBER_1GIG_ROW, allowNonMpOverrides: false }] });
    const engine = buildEngineFromConfig(config);
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "A1", type: "sale", occurredAt: "2024-01-01", category: "Fiber Internet", item: "1 Gig" }],
      agentRoster: [{ externalAgentId: "A1", role: "senior_associate", holdbackPriorCents: 100_000 }],
    });

    const output = await engine.calculate(input);
    const a1 = output.agentCommissions.find((a) => a.externalAgentId === "A1");

    expect(a1?.holdbackNewCents).toBe(100_000); // unchanged — already at the cap
    expect(a1?.amountCents).toBe(17000); // full gross, nothing withheld
  });

  it("pays the agent $0 and releases the deficit from the fund on a net-negative period", async () => {
    const config = baseConfig({ rateTable: [{ ...FIBER_1GIG_ROW, allowNonMpOverrides: false }] });
    const engine = buildEngineFromConfig(config);
    const input = baseInput({
      sales: [
        { externalSaleId: "s1", externalAgentId: "A1", type: "cancellation", occurredAt: "2024-01-01", category: "Fiber Internet", item: "1 Gig" },
      ],
      agentRoster: [{ externalAgentId: "A1", role: "senior_associate", holdbackPriorCents: 50_000 }],
    });

    const output = await engine.calculate(input);
    const a1 = output.agentCommissions.find((a) => a.externalAgentId === "A1");

    // gross = -17000 (a cancelled seniorAssociate base). Agent is paid 0; the
    // fund absorbs the full deficit: 50000 - 17000 = 33000.
    expect(a1?.amountCents).toBe(0);
    expect(a1?.holdbackNewCents).toBe(50_000 - 17000);
  });

  it("allows the fund balance to go negative when a deficit exceeds the prior balance", async () => {
    const config = baseConfig({ rateTable: [{ ...FIBER_1GIG_ROW, allowNonMpOverrides: false }] });
    const engine = buildEngineFromConfig(config);
    const input = baseInput({
      sales: [
        { externalSaleId: "s1", externalAgentId: "A1", type: "cancellation", occurredAt: "2024-01-01", category: "Fiber Internet", item: "1 Gig" },
      ],
      agentRoster: [{ externalAgentId: "A1", role: "senior_associate", holdbackPriorCents: 1000 }], // far less than the 17000 deficit
    });

    const output = await engine.calculate(input);
    const a1 = output.agentCommissions.find((a) => a.externalAgentId === "A1");

    expect(a1?.amountCents).toBe(0);
    expect(a1?.holdbackNewCents).toBe(1000 - 17000); // negative balance — a fund "debt" future periods rebuild
  });
});

describe("buildEngineFromConfig — eligibility gating", () => {
  it("pays nothing for a sale explicitly marked ineligible", async () => {
    const config = baseConfig({ rateTable: [{ ...FIBER_1GIG_ROW, allowNonMpOverrides: false }] });
    const engine = buildEngineFromConfig(config);
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "A1", type: "sale", occurredAt: "2024-01-01", category: "Fiber Internet", item: "1 Gig", eligible: false }],
      agentRoster: [{ externalAgentId: "A1", role: "senior_associate", holdbackPriorCents: 0 }],
    });

    const output = await engine.calculate(input);
    expect(output.agentCommissions).toHaveLength(0);
  });

  it("pays normally when eligible is true or omitted", async () => {
    const config = baseConfig({ rateTable: [{ ...FIBER_1GIG_ROW, allowNonMpOverrides: false }] });
    const engine = buildEngineFromConfig(config);
    const input = baseInput({
      sales: [{ externalSaleId: "s1", externalAgentId: "A1", type: "sale", occurredAt: "2024-01-01", category: "Fiber Internet", item: "1 Gig" }],
      agentRoster: [{ externalAgentId: "A1", role: "senior_associate", holdbackPriorCents: 0 }],
    });

    const output = await engine.calculate(input);
    expect(output.agentCommissions[0]?.amountCents).toBe(15300); // unaffected — no eligible field means eligible
  });
});
