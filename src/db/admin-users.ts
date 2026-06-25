export interface AdminUserRow {
  id: number;
  email: string;
  added_by: string;
  created_at: string;
}

export async function listAdminUsers(env: Env): Promise<AdminUserRow[]> {
  const { results } = await env.DB.prepare("SELECT * FROM admin_users ORDER BY id").all<AdminUserRow>();
  return results;
}

export async function isAdminEmail(env: Env, email: string): Promise<boolean> {
  const row = await env.DB.prepare("SELECT 1 FROM admin_users WHERE email = ?")
    .bind(email.trim().toLowerCase())
    .first();
  return row !== null;
}

export async function addAdminUser(env: Env, email: string, addedBy: string): Promise<void> {
  await env.DB.prepare("INSERT INTO admin_users (email, added_by) VALUES (?, ?)")
    .bind(email.trim().toLowerCase(), addedBy)
    .run();
}

// Refuses to remove the last remaining admin — the UI itself must never be
// able to lock everyone out.
export async function removeAdminUser(env: Env, id: number): Promise<{ ok: boolean; reason?: string }> {
  const { results } = await env.DB.prepare("SELECT COUNT(*) as count FROM admin_users").all<{ count: number }>();
  if ((results[0]?.count ?? 0) <= 1) {
    return { ok: false, reason: "Cannot remove the last remaining admin" };
  }
  await env.DB.prepare("DELETE FROM admin_users WHERE id = ?").bind(id).run();
  return { ok: true };
}
