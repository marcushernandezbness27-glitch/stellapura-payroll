export type AgentRequestStatus = "pending" | "processing" | "done" | "failed";

export interface AgentRequestRow {
  id: number;
  external_agent_id: string | null;
  name: string;
  email: string;
  zip_code: string | null;
  status: AgentRequestStatus;
  comment: string | null;
  created_at: string;
}

export async function findExistingRequest(env: Env, email: string): Promise<AgentRequestRow | null> {
  const row = await env.DB.prepare("SELECT * FROM agent_requests WHERE email = ?")
    .bind(email.trim().toLowerCase())
    .first<AgentRequestRow>();
  return row ?? null;
}

export async function createAgentRequest(
  env: Env,
  data: { name: string; email: string; zipCode: string }
): Promise<number> {
  const result = await env.DB.prepare(
    "INSERT INTO agent_requests (name, email, zip_code, status) VALUES (?, ?, ?, 'pending') RETURNING id"
  )
    .bind(data.name.trim(), data.email.trim().toLowerCase(), data.zipCode.trim())
    .first<{ id: number }>();
  if (!result) throw new Error("Failed to create agent request");
  return result.id;
}

export async function listAgentRequests(env: Env, limit = 50): Promise<AgentRequestRow[]> {
  const { results } = await env.DB.prepare("SELECT * FROM agent_requests ORDER BY id DESC LIMIT ?")
    .bind(limit)
    .all<AgentRequestRow>();
  return results;
}

export async function getAgentRequest(env: Env, id: number): Promise<AgentRequestRow | null> {
  const row = await env.DB.prepare("SELECT * FROM agent_requests WHERE id = ?").bind(id).first<AgentRequestRow>();
  return row ?? null;
}

export async function setAgentRequestStatus(
  env: Env,
  id: number,
  status: AgentRequestStatus,
  comment?: string
): Promise<void> {
  await env.DB.prepare("UPDATE agent_requests SET status = ?, comment = ?, updated_at = datetime('now') WHERE id = ?")
    .bind(status, comment ?? null, id)
    .run();
}
