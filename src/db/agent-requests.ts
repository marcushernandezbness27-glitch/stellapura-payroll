export type AgentRequestStatus = "pending" | "processing" | "done" | "failed";

export interface AgentRequestRow {
  id: number;
  external_agent_id: string | null;
  name: string;
  email: string;
  zip_code: string | null;
  status: AgentRequestStatus;
  comment: string | null;
  onboarding_token: string | null;
  payload: string | null;
  created_at: string;
}

function generateOnboardingToken(): string {
  // Random, unguessable — this token is the only thing standing between the
  // public internet and submitting someone else's onboarding form.
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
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
): Promise<{ id: number; onboardingToken: string }> {
  const onboardingToken = generateOnboardingToken();
  const result = await env.DB.prepare(
    "INSERT INTO agent_requests (name, email, zip_code, status, onboarding_token) VALUES (?, ?, ?, 'pending', ?) RETURNING id"
  )
    .bind(data.name.trim(), data.email.trim().toLowerCase(), data.zipCode.trim(), onboardingToken)
    .first<{ id: number }>();
  if (!result) throw new Error("Failed to create agent request");
  return { id: result.id, onboardingToken };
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

export async function getAgentRequestByToken(env: Env, token: string): Promise<AgentRequestRow | null> {
  const row = await env.DB.prepare("SELECT * FROM agent_requests WHERE onboarding_token = ?")
    .bind(token)
    .first<AgentRequestRow>();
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

export interface OnboardingFormPayload {
  firstName: string;
  lastName: string;
  address1: string;
  address2?: string;
  city: string;
  state: string;
  zip: string;
  country: string;
  phone: string;
  jobTitle?: string;
  saraplusId: string;
}

export async function saveOnboardingPayload(
  env: Env,
  id: number,
  payload: OnboardingFormPayload,
  status: AgentRequestStatus
): Promise<void> {
  await env.DB.prepare(
    "UPDATE agent_requests SET payload = ?, status = ?, updated_at = datetime('now') WHERE id = ?"
  )
    .bind(JSON.stringify(payload), status, id)
    .run();
}
