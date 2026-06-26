// Engine contract. All money in integer cents — never floats — to avoid
// precision drift, especially important once this crosses any network boundary
// (e.g. a future external Python engine called over HTTP).

import type { SaleRecord } from "../integrations/crm-source";

export type AgentRole = "managing_partner" | "senior_associate" | "associate" | "jr_associate" | "trainee";

export interface AgentRosterEntry {
  externalAgentId: string;
  role: AgentRole;
  holdbackPriorCents: number;
  // Resolved from agents.leader_id by calculate.ts — lets the engine walk
  // the leadership chain (seller -> leader -> leader's leader -> ...)
  // without needing internal D1 ids.
  leaderExternalAgentId?: string;
}

export interface EngineInput {
  runId: string;
  payrollPeriod: { start: string; end: string };
  sales: SaleRecord[];
  agentRoster: AgentRosterEntry[];
  engineVersion: string;
}

export interface AgentCommissionResult {
  externalAgentId: string;
  amountCents: number;
  holdbackPriorCents: number;
  holdbackNewCents: number;
  totalProductionCents: number;
  totalCancellationsCents: number;
  warnings: string[];
}

export interface EngineOutput {
  runId: string;
  agentCommissions: AgentCommissionResult[];
  summary: { totalPayableCents: number; agentCount: number };
  warnings: string[];
}

export interface CommissionEngine {
  version: string;
  calculate(input: EngineInput): Promise<EngineOutput> | EngineOutput;
}
