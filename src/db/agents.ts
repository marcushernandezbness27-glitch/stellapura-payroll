import type { AgentRole } from "../engine/types";

export interface AgentRow {
  id: number;
  external_agent_id: string;
  worker_id: string | null;
  leader_id: number | null;
  name: string;
  email: string | null;
  role: AgentRole;
  holdback_cents: number;
  onboarded: number;
  is_active: number;
}

export async function listActiveAgents(env: Env): Promise<AgentRow[]> {
  const { results } = await env.DB.prepare(
    "SELECT * FROM agents WHERE is_active = 1 ORDER BY id"
  ).all<AgentRow>();
  return results;
}

export async function getAgentByExternalId(env: Env, externalAgentId: string): Promise<AgentRow | null> {
  const row = await env.DB.prepare(
    "SELECT * FROM agents WHERE external_agent_id = ?"
  )
    .bind(externalAgentId)
    .first<AgentRow>();
  return row ?? null;
}

export async function upsertAgent(
  env: Env,
  agent: { externalAgentId: string; name: string; email: string; role: AgentRole }
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO agents (external_agent_id, name, email, role)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(external_agent_id) DO UPDATE SET
       name = excluded.name, email = excluded.email, role = excluded.role,
       updated_at = datetime('now')`
  )
    .bind(agent.externalAgentId, agent.name, agent.email, agent.role)
    .run();
}

export async function setAgentHoldback(env: Env, externalAgentId: string, holdbackCents: number): Promise<void> {
  await env.DB.prepare(
    "UPDATE agents SET holdback_cents = ?, updated_at = datetime('now') WHERE external_agent_id = ?"
  )
    .bind(holdbackCents, externalAgentId)
    .run();
}
