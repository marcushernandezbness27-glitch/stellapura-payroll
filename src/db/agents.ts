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

export async function listAllAgents(env: Env): Promise<AgentRow[]> {
  const { results } = await env.DB.prepare("SELECT * FROM agents ORDER BY id DESC").all<AgentRow>();
  return results;
}

export async function setAgentActive(env: Env, id: number, isActive: boolean): Promise<void> {
  await env.DB.prepare("UPDATE agents SET is_active = ?, updated_at = datetime('now') WHERE id = ?")
    .bind(isActive ? 1 : 0, id)
    .run();
}

export async function setAgentRole(env: Env, id: number, role: AgentRole): Promise<void> {
  await env.DB.prepare("UPDATE agents SET role = ?, updated_at = datetime('now') WHERE id = ?")
    .bind(role, id)
    .run();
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
  agent: { externalAgentId: string; name: string; email: string; role: AgentRole; workerId?: string }
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO agents (external_agent_id, name, email, role, worker_id, onboarded)
     VALUES (?, ?, ?, ?, ?, 1)
     ON CONFLICT(external_agent_id) DO UPDATE SET
       name = excluded.name, email = excluded.email, role = excluded.role,
       worker_id = COALESCE(excluded.worker_id, agents.worker_id), onboarded = 1,
       updated_at = datetime('now')`
  )
    .bind(agent.externalAgentId, agent.name, agent.email, agent.role, agent.workerId ?? null)
    .run();
}

export async function setAgentHoldback(env: Env, externalAgentId: string, holdbackCents: number): Promise<void> {
  await env.DB.prepare(
    "UPDATE agents SET holdback_cents = ?, updated_at = datetime('now') WHERE external_agent_id = ?"
  )
    .bind(holdbackCents, externalAgentId)
    .run();
}
