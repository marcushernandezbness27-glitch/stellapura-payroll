// Stateless signed session cookies (HMAC-SHA256). No session table — the
// signature itself proves the cookie hasn't been tampered with, and the
// embedded expiry handles timeout without needing a cleanup job.

const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(input: string): Uint8Array {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

async function hmacSign(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return toBase64Url(new Uint8Array(sig));
}

interface SessionPayload {
  email: string;
  scope: "admin" | "agent";
  exp: number;
}

export async function createSessionToken(env: Env, email: string, scope: "admin" | "agent"): Promise<string> {
  const payload: SessionPayload = { email, scope, exp: Date.now() + SESSION_TTL_MS };
  const payloadB64 = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await hmacSign(env.SESSION_SECRET, payloadB64);
  return `${payloadB64}.${sig}`;
}

export async function verifySessionToken(
  env: Env,
  token: string,
  expectedScope: "admin" | "agent"
): Promise<{ email: string } | null> {
  const [payloadB64, sig] = token.split(".");
  if (!payloadB64 || !sig) return null;

  const expectedSig = await hmacSign(env.SESSION_SECRET, payloadB64);
  if (sig.length !== expectedSig.length) return null;
  // Constant-time-ish comparison — short token alphabet, but avoids a naive
  // early-exit string compare on a value derived from a secret.
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expectedSig.charCodeAt(i);
  if (diff !== 0) return null;

  const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(payloadB64))) as SessionPayload;
  if (payload.exp < Date.now()) return null;
  if (payload.scope !== expectedScope) return null;

  return { email: payload.email };
}
