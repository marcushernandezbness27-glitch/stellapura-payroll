// Declarative, data-only commission engine config. Cloudflare Workers
// permanently disallows `eval`/`new Function` (V8's code-generation-from-
// strings restriction, enforced platform-wide with no opt-out) — so an admin
// can't upload arbitrary executable JS to run at request time. What CAN be
// safely uploaded is data: this interpreter is fixed, reviewed code (shipped
// like any other source file); "switching engines" means switching the rate
// numbers/splits it reads, which matches what actually varies between real
// commission-engine versions in practice (rate tables, holdback %, override
// splits — not the underlying algorithm).
import type { AgentRole, CommissionEngine, EngineInput, EngineOutput, AgentCommissionResult } from "./types";

export interface RateTableRow {
  category: string;
  item: string;
  ratesByRole: Partial<Record<AgentRole, number>>; // flat cents per matching sale
}

export interface OverrideSplitRule {
  managingPartnerExternalId: string;
  category?: string; // empty/omitted = wildcard
  item?: string;
  recipientExternalId: string;
  percent: number; // 0-100
}

export interface RateTableConfig {
  version: string;
  holdbackRatePercent: number; // 0-100
  defaultRatesByRole: Partial<Record<AgentRole, number>>; // fraction of sale amount (0.10 = 10%), used when no rate-table row matches
  rateTable: RateTableRow[];
  overrideSplits: OverrideSplitRule[];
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
    if (typeof row.category !== "string" || typeof row.item !== "string" || typeof row.ratesByRole !== "object") {
      throw new Error(`Invalid rateTable row: ${JSON.stringify(row)}`);
    }
  }
  for (const split of c.overrideSplits) {
    if (typeof split.managingPartnerExternalId !== "string" || typeof split.recipientExternalId !== "string" || typeof split.percent !== "number") {
      throw new Error(`Invalid overrideSplits row: ${JSON.stringify(split)}`);
    }
  }

  return c as RateTableConfig;
}

function findRateTableRow(rateTable: RateTableRow[], category: string | undefined, item: string | undefined): RateTableRow | undefined {
  if (!category || !item) return undefined;
  return rateTable.find((r) => r.category.toLowerCase() === category.toLowerCase() && r.item.toLowerCase() === item.toLowerCase());
}

function applyOverrideSplits(
  config: RateTableConfig,
  mpExternalId: string,
  amountCents: number,
  category: string | undefined,
  item: string | undefined
): { externalAgentId: string; amountCents: number }[] {
  const matching = config.overrideSplits.filter((s) => {
    if (s.managingPartnerExternalId !== mpExternalId) return false;
    if (s.category && category && s.category.toLowerCase() !== category.toLowerCase()) return false;
    if (s.item && item && s.item.toLowerCase() !== item.toLowerCase()) return false;
    return true;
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
      // Per-agent: gross commission (before override splits/holdback) plus running totals for reporting.
      const grossByAgent = new Map<string, number>();
      const productionByAgent = new Map<string, number>();
      const cancellationsByAgent = new Map<string, number>();
      // Override-split recipients accumulate here, separate from grossByAgent,
      // since a split payout belongs to the recipient, not the MP who earned it.
      const splitPayoutsByAgent = new Map<string, number>();

      const roleByAgent = new Map(input.agentRoster.map((a) => [a.externalAgentId, a.role]));

      for (const sale of input.sales) {
        const role = roleByAgent.get(sale.externalAgentId);
        if (!role) continue; // sale from an agent not in the active roster — not an error, just unattributable

        // amountCents is optional — real SaraPlus data carries no dollar amount,
        // only service metadata (category/item). Production/cancellation totals
        // are reporting-only figures, so they're simply 0 when absent rather
        // than blocking the rate-table lookup that drives the actual commission.
        const saleAmountCents = sale.amountCents ?? 0;
        const signedAmount = sale.type === "cancellation" ? -saleAmountCents : saleAmountCents;
        if (sale.type === "cancellation") {
          cancellationsByAgent.set(sale.externalAgentId, (cancellationsByAgent.get(sale.externalAgentId) ?? 0) + saleAmountCents);
        } else {
          productionByAgent.set(sale.externalAgentId, (productionByAgent.get(sale.externalAgentId) ?? 0) + saleAmountCents);
        }

        const tableRow = findRateTableRow(config.rateTable, sale.category, sale.item);
        let commissionCents: number;
        if (tableRow && tableRow.ratesByRole[role] !== undefined) {
          const flatRate = tableRow.ratesByRole[role]!;
          commissionCents = sale.type === "cancellation" ? -flatRate : flatRate;
        } else {
          // No matching rate-table row and no sale amount to apply a fraction
          // to (the real-data case) — nothing to pay for this line.
          const fraction = config.defaultRatesByRole[role] ?? 0;
          commissionCents = Math.round(signedAmount * fraction);
        }

        if (role === "managing_partner") {
          const shares = applyOverrideSplits(config, sale.externalAgentId, commissionCents, sale.category, sale.item);
          for (const share of shares) {
            if (share.externalAgentId === sale.externalAgentId) {
              grossByAgent.set(share.externalAgentId, (grossByAgent.get(share.externalAgentId) ?? 0) + share.amountCents);
            } else {
              splitPayoutsByAgent.set(share.externalAgentId, (splitPayoutsByAgent.get(share.externalAgentId) ?? 0) + share.amountCents);
            }
          }
        } else {
          grossByAgent.set(sale.externalAgentId, (grossByAgent.get(sale.externalAgentId) ?? 0) + commissionCents);
        }
      }

      const agentCommissions: AgentCommissionResult[] = [];
      let totalPayableCents = 0;
      const allAgentIds = new Set([...grossByAgent.keys(), ...splitPayoutsByAgent.keys()]);

      for (const agent of input.agentRoster) {
        if (!allAgentIds.has(agent.externalAgentId)) continue;

        const grossCommissionCents = (grossByAgent.get(agent.externalAgentId) ?? 0) + (splitPayoutsByAgent.get(agent.externalAgentId) ?? 0);
        const holdbackNewCents = Math.round(Math.max(grossCommissionCents, 0) * (config.holdbackRatePercent / 100));
        const amountCents = grossCommissionCents - holdbackNewCents + agent.holdbackPriorCents;

        if (grossCommissionCents < 0) {
          warnings.push(`Agent ${agent.externalAgentId} has negative net commission this period`);
        }

        agentCommissions.push({
          externalAgentId: agent.externalAgentId,
          amountCents,
          holdbackPriorCents: agent.holdbackPriorCents,
          holdbackNewCents,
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
