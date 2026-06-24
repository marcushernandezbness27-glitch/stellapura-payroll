// Single atomic UPSERT...RETURNING — SQLite serializes concurrent writers to
// the same row within one statement, so this is race-free in a way a separate
// read-then-write never could be (proven necessary by the OTP rate-limit bug
// found in the code review). Shared by OTP request limiting and now public
// endpoint abuse protection — same table, different key prefixes.
//
// The table is named otp_rate_limits for historical reasons (it was built
// for OTP first) but its shape (rate_key, count, window_started_at) is
// generic — every caller just needs its own key prefix to avoid collisions.
async function incrementRateLimit(env: Env, rateKey: string, windowSeconds: number): Promise<number> {
  const row = await env.DB.prepare(
    `INSERT INTO otp_rate_limits (rate_key, count, window_started_at)
     VALUES (?, 1, datetime('now'))
     ON CONFLICT(rate_key) DO UPDATE SET
       count = CASE
         WHEN datetime(window_started_at, '+' || ? || ' seconds') < datetime('now') THEN 1
         ELSE count + 1
       END,
       window_started_at = CASE
         WHEN datetime(window_started_at, '+' || ? || ' seconds') < datetime('now') THEN datetime('now')
         ELSE window_started_at
       END
     RETURNING count`
  )
    .bind(rateKey, windowSeconds, windowSeconds)
    .first<{ count: number }>();
  return row?.count ?? Number.MAX_SAFE_INTEGER; // fail closed if the row is somehow missing
}

// Returns true if the action is allowed (under the limit), false if it should
// be rejected. Always increments first — callers that want a check-only path
// without consuming a slot need a different primitive, not this one.
export async function checkRateLimit(env: Env, key: string, maxPerWindow: number, windowSeconds: number): Promise<boolean> {
  const count = await incrementRateLimit(env, key, windowSeconds);
  return count <= maxPerWindow;
}

// Cloudflare always sets this on incoming requests — the one IP signal that
// can't be spoofed by a client-supplied header.
export function getClientIp(request: Request): string {
  return request.headers.get("CF-Connecting-IP") ?? "unknown";
}
