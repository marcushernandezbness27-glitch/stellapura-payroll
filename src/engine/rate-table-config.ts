// Declarative, data-only commission engine config. Cloudflare Workers
// permanently disallows `eval`/`new Function` (V8's code-generation-from-
// strings restriction, enforced platform-wide with no opt-out) — so an admin
// can't upload arbitrary executable JS to run at request time. What CAN be
// safely uploaded is data: this interpreter is fixed, reviewed code (shipped
// like any other source file); "switching engines" means switching the rate
// numbers/splits it reads.
//
// The shape here replicates the real legacy engine's core calculation
// (v189_engine_new.py): every sale pays out across the FULL leadership chain
// (seller -> leader -> leader's leader -> ...), not just the seller, with
// role-depth-gated override eligibility and managing-partner "generation"
// tracking. Deliberately NOT replicated yet (separate follow-ups): F2F
// fiber-to-fiber detection, the $5 Top Up bonus, wireless plan bonuses, the
// cross-run retro-guard, the OPUS_BASIC speed remap rule, and the
// missing-leader-fallback-to-MP rule.
import type { AgentRole, AgentRosterEntry, CommissionEngine, EngineInput, EngineOutput, AgentCommissionResult } from "./types";

export interface RateTableRow {
  category: string;
  item: string;
  // Base rates (paid to the seller, idx 0 in the chain). Trainee reuses
  // jrAssociate's rate, matching the real `base_role = ... else "JrAssociate"`.
  managingPartner?: number;
  seniorAssociate?: number;
  associate?: number;
  jrAssociate?: number;
  // Override rates (paid to a leader further up the chain, gated by depth
  // and allowNonMpOverrides below).
  seniorAssociateOverride?: number;
  associateOverride?: number;
  jrAssociateOverride?: number;
  // Managing-partner "generation" overrides — mpOverride for the first MP
  // encountered walking up the chain, mp2/mp3/mp4 for the 2nd/3rd/4th.
  mpOverride?: number;
  mp2?: number;
  mp3?: number;
  mp4?: number;
  // Real system gates Jr/Associate/Senior overrides to specific categories —
  // confirmed as NEW Fiber Internet 300Mbps/500Mbps/1 Gig only. Defaults to
  // false (no override eligibility) for anything not explicitly flagged.
  allowNonMpOverrides?: boolean;
}

export type MpSplitType = "MP_BASE" | "MP_2G" | "MP_3G" | "MP_4G" | "MP_ANY" | "MP_MISSING_LEADER";

export interface OverrideSplitRule {
  managingPartnerExternalId: string;
  category?: string; // empty/omitted = wildcard
  item?: string;
  recipientExternalId: string;
  percent: number; // 0-100
  // Which MP generation this rule applies to. Omitted defaults to "MP_BASE"
  // (the first MP in the chain only), matching the real CSV's
  // `replace({"":"MP_BASE"})` default — "MP_ANY" must be explicit.
  splitType?: MpSplitType;
}

export interface RateTableConfig {
  version: string;
  holdbackRatePercent: number; // 0-100
  defaultRatesByRole: Partial<Record<AgentRole, number>>; // fraction of sale amount (0.10 = 10%) — seller-only fallback when no rate-table row matches
  rateTable: RateTableRow[];
  overrideSplits: OverrideSplitRule[];
}

const ROLE_DEPTH: Record<AgentRole, number> = {
  trainee: 0,
  jr_associate: 1,
  associate: 2,
  senior_associate: 3,
  managing_partner: 999,
};

const SPLIT_TYPES: MpSplitType[] = ["MP_BASE", "MP_2G", "MP_3G", "MP_4G", "MP_ANY", "MP_MISSING_LEADER"];

// $5 "Top Up" bonus — a fixed historical business rule from the real
// engine, not data the admin tunes via the rate table. Paid to the MP on
// top of their normal override, only for Fiber 1 Gig sales by a
// Trainee/JrAssociate seller with an MP override actually paid, dated on
// or after this cutoff.
const TOP_UP_START_DATE = "2025-08-23";
const TOP_UP_AMOUNT_CENTS = 500;

// Holdback is a persistent per-agent FUND BALANCE capped at $1,000, not a
// per-period withhold-then-release. Confirmed against the real engine: each
// period, if commission is positive, 10% is added to the fund — but only
// until it reaches the cap (after that the agent keeps the full amount).
// If a period is net-negative (cancellations exceed new commission), the
// deficit is released FROM the fund to zero out the agent's payout for that
// period — the agent is never paid a negative amount; the fund absorbs it
// (and can go negative itself, which future positive periods rebuild before
// any further withholding accumulates again).
const HOLDBACK_CAP_CENTS = 100_000;

function applyHoldback(
  grossCommissionCents: number,
  priorBalanceCents: number,
  holdbackRatePercent: number
): { amountCents: number; newBalanceCents: number } {
  if (grossCommissionCents >= 0) {
    const need = Math.max(0, HOLDBACK_CAP_CENTS - priorBalanceCents);
    const addition = Math.min(need, Math.round(grossCommissionCents * (holdbackRatePercent / 100)));
    return { amountCents: grossCommissionCents - addition, newBalanceCents: priorBalanceCents + addition };
  }
  const deficit = -grossCommissionCents;
  return { amountCents: 0, newBalanceCents: priorBalanceCents - deficit };
}

export function validateRateTableConfig(json: string): RateTableConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    throw new Error(`Invalid JSON: ${(err as Error).message}`);
  }

  const c = parsed as Partial<RateTableConfig>;
  if (typeof c.version !== "string" || !c.version) throw new Error('Config must have a string "version"');
  if (typeof c.holdbackRatePercent !== "number") throw new Error('Config must have a numeric "holdbackRatePercent"');
  if (typeof c.defaultRatesByRole !== "object" || c.defaultRatesByRole === null) {
    throw new Error('Config must have a "defaultRatesByRole" object');
  }
  if (!Array.isArray(c.rateTable)) throw new Error('Config must have a "rateTable" array (can be empty)');
  if (!Array.isArray(c.overrideSplits)) throw new Error('Config must have an "overrideSplits" array (can be empty)');

  for (const row of c.rateTable) {
    if (typeof row.category !== "string" || typeof row.item !== "string") {
      throw new Error(`Invalid rateTable row: ${JSON.stringify(row)}`);
    }
  }
  for (const split of c.overrideSplits) {
    if (typeof split.managingPartnerExternalId !== "string" || typeof split.recipientExternalId !== "string" || typeof split.percent !== "number") {
      throw new Error(`Invalid overrideSplits row: ${JSON.stringify(split)}`);
    }
    if (split.splitType !== undefined && !SPLIT_TYPES.includes(split.splitType)) {
      throw new Error(`Invalid overrideSplits.splitType: ${split.splitType}`);
    }
  }

  return c as RateTableConfig;
}

function findRateTableRow(rateTable: RateTableRow[], category: string | undefined, item: string | undefined): RateTableRow | undefined {
  if (!category || !item) return undefined;
  return rateTable.find((r) => r.category.toLowerCase() === category.toLowerCase() && r.item.toLowerCase() === item.toLowerCase());
}

// Trainee reuses jrAssociate's base rate — there is no separate "trainee"
// rate field, matching the real engine exactly.
function baseRateForRole(row: RateTableRow, role: AgentRole): number {
  switch (role === "trainee" ? "jr_associate" : role) {
    case "managing_partner":
      return row.managingPartner ?? 0;
    case "senior_associate":
      return row.seniorAssociate ?? 0;
    case "associate":
      return row.associate ?? 0;
    case "jr_associate":
      return row.jrAssociate ?? 0;
    default:
      return 0;
  }
}

function overrideRateForRole(row: RateTableRow, role: "senior_associate" | "associate" | "jr_associate"): number {
  switch (role) {
    case "senior_associate":
      return row.seniorAssociateOverride ?? 0;
    case "associate":
      return row.associateOverride ?? 0;
    case "jr_associate":
      return row.jrAssociateOverride ?? 0;
  }
}

function mpRateForGeneration(row: RateTableRow, genIndex: number): number {
  if (genIndex === 0) return row.mpOverride ?? 0;
  if (genIndex === 1) return row.mp2 ?? 0;
  if (genIndex === 2) return row.mp3 ?? 0;
  return row.mp4 ?? 0;
}

function mpGenLabel(genIndex: number): MpSplitType {
  return (["MP_BASE", "MP_2G", "MP_3G", "MP_4G"] as const)[Math.min(genIndex, 3)]!;
}

interface ChainEntry {
  externalAgentId: string;
  role: AgentRole;
}

type OverridableRole = "jr_associate" | "associate" | "senior_associate";

// Mirrors missing_overrides(): a chain is "complete" relative to the
// seller's own role if every role between the seller and SeniorAssociate is
// present somewhere above them. Any gap means that role's override has
// nobody to pay it to — the MP collects it instead (paid via
// MP_MISSING_LEADER split rules), rather than that money simply vanishing.
function missingOverrideRoles(sellerRole: AgentRole, chainRoles: AgentRole[]): OverridableRole[] {
  const present = new Set(chainRoles);
  const need: OverridableRole[] = [];
  if (sellerRole === "trainee") {
    if (!present.has("jr_associate")) need.push("jr_associate");
    if (!present.has("associate")) need.push("associate");
    if (!present.has("senior_associate")) need.push("senior_associate");
  } else if (sellerRole === "jr_associate") {
    if (!present.has("associate")) need.push("associate");
    if (!present.has("senior_associate")) need.push("senior_associate");
  } else if (sellerRole === "associate") {
    if (!present.has("senior_associate")) need.push("senior_associate");
  }
  return need;
}

// Walks the leadership chain starting from the seller, following
// leaderExternalAgentId. Depth-capped at 10 (matching the real engine's
// `depth>10` guard) to tolerate a misconfigured cycle rather than looping forever.
function buildChain(rosterByExternalId: Map<string, AgentRosterEntry>, sellerId: string): ChainEntry[] {
  const chain: ChainEntry[] = [];
  const seen = new Set<string>();
  let currentId: string | undefined = sellerId;

  while (currentId && chain.length < 10 && !seen.has(currentId)) {
    seen.add(currentId);
    const entry = rosterByExternalId.get(currentId);
    if (!entry) break;
    chain.push({ externalAgentId: entry.externalAgentId, role: entry.role });
    currentId = entry.leaderExternalAgentId;
  }
  return chain;
}

function applyOverrideSplits(
  config: RateTableConfig,
  mpExternalId: string,
  amountCents: number,
  category: string | undefined,
  item: string | undefined,
  splitType: MpSplitType
): { externalAgentId: string; amountCents: number }[] {
  const matching = config.overrideSplits.filter((s) => {
    if (s.managingPartnerExternalId !== mpExternalId) return false;
    if (s.category && category && s.category.toLowerCase() !== category.toLowerCase()) return false;
    if (s.item && item && s.item.toLowerCase() !== item.toLowerCase()) return false;
    const ruleSplitType = s.splitType ?? "MP_BASE";
    return ruleSplitType === "MP_ANY" || ruleSplitType === splitType;
  });

  if (matching.length === 0) {
    return [{ externalAgentId: mpExternalId, amountCents }];
  }

  const pctSum = matching.reduce((sum, s) => sum + s.percent, 0);
  const normFactor = pctSum <= 100 ? 1 : 100 / pctSum;
  const mpRemainderPct = Math.max(0, 100 - Math.min(pctSum, 100));

  const shares: { externalAgentId: string; amountCents: number }[] = matching.map((s) => ({
    externalAgentId: s.recipientExternalId,
    amountCents: Math.round(amountCents * ((s.percent * normFactor) / 100)),
  }));

  if (mpRemainderPct > 0) {
    shares.push({ externalAgentId: mpExternalId, amountCents: Math.round(amountCents * (mpRemainderPct / 100)) });
  }

  return shares;
}

export function buildEngineFromConfig(config: RateTableConfig): CommissionEngine {
  return {
    version: config.version,
    calculate(input: EngineInput): EngineOutput {
      const warnings: string[] = [];
      const grossByAgent = new Map<string, number>();
      const productionByAgent = new Map<string, number>();
      const cancellationsByAgent = new Map<string, number>();
      const splitPayoutsByAgent = new Map<string, number>();

      const rosterByExternalId = new Map(input.agentRoster.map((a) => [a.externalAgentId, a]));

      function addTo(map: Map<string, number>, id: string, amount: number) {
        map.set(id, (map.get(id) ?? 0) + amount);
      }

      for (const sale of input.sales) {
        const sellerEntry = rosterByExternalId.get(sale.externalAgentId);
        if (!sellerEntry) continue; // sale from an agent not in the active roster — not an error, just unattributable

        // Pending (not yet eligible) sales pay nothing this run — they're
        // still tracked in sales_history upstream, so once status/cutoff-date
        // flips eligible in a later fetch, classifySaleChange picks up the
        // change and re-feeds it here to actually pay. Defaults to eligible
        // when omitted (stub data, and any future source that doesn't model
        // this concept at all).
        if (sale.eligible === false) continue;

        // amountCents is optional — real SaraPlus data carries no dollar amount,
        // only service metadata (category/item). Production/cancellation totals
        // are reporting-only figures, so they're simply 0 when absent.
        const saleAmountCents = sale.amountCents ?? 0;
        const sign = sale.type === "cancellation" ? -1 : 1;
        if (sale.type === "cancellation") {
          addTo(cancellationsByAgent, sale.externalAgentId, saleAmountCents);
        } else {
          addTo(productionByAgent, sale.externalAgentId, saleAmountCents);
        }

        const tableRow = findRateTableRow(config.rateTable, sale.category, sale.item);

        if (!tableRow) {
          // No matching rate-table row — fall back to a seller-only fraction
          // of the sale amount (the stub-data path). The real engine always
          // resolves to *some* table entry via fuzzy matching and pays the
          // full chain on it; without fuzzy matching here, an unmatched
          // category/item simply doesn't reach the chain at all.
          const fraction = config.defaultRatesByRole[sellerEntry.role] ?? 0;
          const amt = Math.round(sign * saleAmountCents * fraction);
          if (amt !== 0) addTo(grossByAgent, sale.externalAgentId, amt);
          continue;
        }

        const chain = buildChain(rosterByExternalId, sale.externalAgentId);
        let mpGenIndex = 0;
        let firstMpId: string | undefined; // missing-leader fallback always targets the FIRST MP, regardless of generation
        let mpOverridePaid = false;

        // Each MP's own override-split rules are looked up against THAT MP's
        // own id — a chain with two MPs can have different split recipients
        // configured per generation, not one shared lookup.
        function payMp(mpId: string, amount: number, splitType: MpSplitType) {
          if (amount === 0) return;
          mpOverridePaid = true;
          const shares = applyOverrideSplits(config, mpId, amount, sale.category, sale.item, splitType);
          for (const share of shares) {
            if (share.externalAgentId === mpId) {
              addTo(grossByAgent, share.externalAgentId, share.amountCents);
            } else {
              addTo(splitPayoutsByAgent, share.externalAgentId, share.amountCents);
            }
          }
        }

        for (let idx = 0; idx < chain.length; idx++) {
          const { externalAgentId: aid, role } = chain[idx]!;

          if (idx === 0) {
            const baseAmt = baseRateForRole(tableRow, role) * sign;
            if (baseAmt !== 0) addTo(grossByAgent, aid, baseAmt);
            continue;
          }

          if (role === "managing_partner") {
            if (firstMpId === undefined) firstMpId = aid;
            payMp(aid, mpRateForGeneration(tableRow, mpGenIndex) * sign, mpGenLabel(mpGenIndex));
            mpGenIndex++;
            continue;
          }

          if (!tableRow.allowNonMpOverrides) continue;
          if (idx > ROLE_DEPTH[role]) continue;
          if (role === "jr_associate" || role === "associate" || role === "senior_associate") {
            const ovAmt = overrideRateForRole(tableRow, role) * sign;
            if (ovAmt !== 0) addTo(grossByAgent, aid, ovAmt);
          }
        }

        // Missing-leader fallback: any role expected between the seller and
        // SeniorAssociate that's absent from the whole chain has its override
        // collected by the MP instead of going unpaid — only meaningful for
        // categories/items where overrides are eligible at all.
        if (tableRow.allowNonMpOverrides && firstMpId && chain.length > 0) {
          const sellerRole = chain[0]!.role;
          const chainRoles = chain.map((c) => c.role);

          for (const missingRole of missingOverrideRoles(sellerRole, chainRoles)) {
            payMp(firstMpId, overrideRateForRole(tableRow, missingRole) * sign, "MP_MISSING_LEADER");
          }

          // Seller is themselves a JrAssociate with no OTHER JrAssociate
          // leader above them — their own override tier has nobody to pay,
          // so the MP collects it too (a case missingOverrideRoles doesn't
          // cover, since it only checks roles ABOVE the seller's own role).
          if (sellerRole === "jr_associate" && !chain.slice(1).some((c) => c.role === "jr_associate")) {
            payMp(firstMpId, (tableRow.jrAssociateOverride ?? 0) * sign, "MP_MISSING_LEADER");
          }
        }

        // $5 Top Up bonus — Fiber 1 Gig sales by a Trainee/JrAssociate
        // seller, only once an MP override actually paid on this same sale,
        // dated on/after the fixed historical cutoff.
        if (
          firstMpId &&
          mpOverridePaid &&
          sale.category === "Fiber Internet" &&
          sale.item === "1 Gig" &&
          (chain[0]!.role === "trainee" || chain[0]!.role === "jr_associate") &&
          sale.occurredAt >= TOP_UP_START_DATE
        ) {
          addTo(grossByAgent, firstMpId, TOP_UP_AMOUNT_CENTS * sign);
        }
      }

      const agentCommissions: AgentCommissionResult[] = [];
      let totalPayableCents = 0;
      const allAgentIds = new Set([...grossByAgent.keys(), ...splitPayoutsByAgent.keys()]);

      for (const agent of input.agentRoster) {
        if (!allAgentIds.has(agent.externalAgentId)) continue;

        const grossCommissionCents = (grossByAgent.get(agent.externalAgentId) ?? 0) + (splitPayoutsByAgent.get(agent.externalAgentId) ?? 0);
        const { amountCents, newBalanceCents } = applyHoldback(grossCommissionCents, agent.holdbackPriorCents, config.holdbackRatePercent);

        if (grossCommissionCents < 0) {
          warnings.push(`Agent ${agent.externalAgentId} has negative net commission this period`);
        }

        agentCommissions.push({
          externalAgentId: agent.externalAgentId,
          amountCents,
          holdbackPriorCents: agent.holdbackPriorCents,
          holdbackNewCents: newBalanceCents,
          totalProductionCents: productionByAgent.get(agent.externalAgentId) ?? 0,
          totalCancellationsCents: cancellationsByAgent.get(agent.externalAgentId) ?? 0,
          warnings: grossCommissionCents < 0 ? ["negative_net_commission"] : [],
        });

        totalPayableCents += amountCents;
      }

      return {
        runId: input.runId,
        agentCommissions,
        summary: { totalPayableCents, agentCount: agentCommissions.length },
        warnings,
      };
    },
  };
}
