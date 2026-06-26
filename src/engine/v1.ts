import type { AgentRole, CommissionEngine, EngineInput, EngineOutput, AgentCommissionResult } from "./types";

// Flat commission rate by role. A real business would likely have tiered or
// override-based rates (managing partners earning a cut of agents below them) —
// v1 keeps it flat on purpose; that complexity belongs in a later version,
// not retrofitted into this one.
const ROLE_RATE: Record<AgentRole, number> = {
  managing_partner: 0.10,
  senior_associate: 0.20,
  associate: 0.18,
  jr_associate: 0.15,
  trainee: 0.10,
};

const HOLDBACK_RATE = 0.10;

export const engineV1: CommissionEngine = {
  version: "v1",

  calculate(input: EngineInput): EngineOutput {
    const warnings: string[] = [];
    const salesByAgent = new Map<string, { productionCents: number; cancellationsCents: number }>();

    for (const sale of input.sales) {
      const bucket = salesByAgent.get(sale.externalAgentId) ?? { productionCents: 0, cancellationsCents: 0 };
      // amountCents is optional (real SaraPlus data has none — see
      // rate-table-config.ts) — v1 is a percentage-of-amount placeholder that
      // is fundamentally incompatible with that data; defaulting to 0 here
      // just avoids a crash, not a meaningful commission for real sales.
      const amountCents = sale.amountCents ?? 0;
      if (sale.type === "cancellation") {
        bucket.cancellationsCents += amountCents;
      } else {
        bucket.productionCents += amountCents;
      }
      salesByAgent.set(sale.externalAgentId, bucket);
    }

    const agentCommissions: AgentCommissionResult[] = [];
    let totalPayableCents = 0;

    for (const agent of input.agentRoster) {
      const bucket = salesByAgent.get(agent.externalAgentId);
      if (!bucket) {
        continue; // no activity this period — not an error, just nothing to pay
      }

      const netProductionCents = bucket.productionCents - bucket.cancellationsCents;
      const rate = ROLE_RATE[agent.role];
      const grossCommissionCents = Math.round(netProductionCents * rate);

      const holdbackNewCents = Math.round(Math.max(grossCommissionCents, 0) * HOLDBACK_RATE);
      const amountCents = grossCommissionCents - holdbackNewCents + agent.holdbackPriorCents;

      if (grossCommissionCents < 0) {
        warnings.push(`Agent ${agent.externalAgentId} has negative net production this period`);
      }

      agentCommissions.push({
        externalAgentId: agent.externalAgentId,
        amountCents,
        holdbackPriorCents: agent.holdbackPriorCents,
        holdbackNewCents,
        totalProductionCents: bucket.productionCents,
        totalCancellationsCents: bucket.cancellationsCents,
        warnings: grossCommissionCents < 0 ? ["negative_net_production"] : [],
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
