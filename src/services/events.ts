export interface SystemEvent {
  source: string;
  level: "info" | "warning" | "error" | "success";
  message: string;
  meta?: Record<string, unknown>;
}

export async function logEvent(env: Env, event: SystemEvent): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO system_events (source, level, message, meta) VALUES (?, ?, ?, ?)"
  )
    .bind(event.source, event.level, event.message, event.meta ? JSON.stringify(event.meta) : null)
    .run();
}

export async function recentEvents(env: Env, limit = 10) {
  const { results } = await env.DB.prepare(
    "SELECT source, level, message, meta, created_at FROM system_events ORDER BY id DESC LIMIT ?"
  )
    .bind(limit)
    .all();
  return results;
}
