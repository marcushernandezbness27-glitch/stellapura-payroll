export type OtpPurpose = "admin" | "agent";

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function generateCode(): string {
  // crypto.getRandomValues, not Math.random — this gates access to money movement.
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(100000 + (buf[0]! % 900000));
}

interface OtpRecord {
  codeHash: string;
  attempts: number;
}

const CODE_TTL_SECONDS = 600; // 10 minutes
const RATE_LIMIT_TTL_SECONDS = 900; // 15 minutes
const MAX_REQUESTS_PER_WINDOW = 3;
const MAX_VERIFY_ATTEMPTS = 5;

// Always returns void with no signal about whether the email is allowlisted/known —
// callers must give an identical response either way to avoid enumeration.
export async function requestOtp(
  env: Env,
  email: string,
  purpose: OtpPurpose,
  isEligible: boolean
): Promise<{ devCode?: string }> {
  const rateKey = `otp_rate:${purpose}:${email}`;
  const rateCountRaw = await env.KV.get(rateKey);
  const rateCount = rateCountRaw ? parseInt(rateCountRaw, 10) : 0;

  if (!isEligible || rateCount >= MAX_REQUESTS_PER_WINDOW) {
    return {}; // silent no-op — identical response to the caller either way
  }

  await env.KV.put(rateKey, String(rateCount + 1), { expirationTtl: RATE_LIMIT_TTL_SECONDS });

  const code = generateCode();
  const record: OtpRecord = { codeHash: await sha256Hex(code), attempts: 0 };
  await env.KV.put(`otp:${purpose}:${email}`, JSON.stringify(record), { expirationTtl: CODE_TTL_SECONDS });

  // Phase 5 (SendGrid) will send this by email instead of returning it.
  // Until then, the caller in dev/demo mode surfaces it directly — never log it anywhere persistent.
  return { devCode: code };
}

export async function verifyOtp(env: Env, email: string, code: string, purpose: OtpPurpose): Promise<boolean> {
  const key = `otp:${purpose}:${email}`;
  const raw = await env.KV.get(key);
  if (!raw) return false;

  const record = JSON.parse(raw) as OtpRecord;
  if (record.attempts >= MAX_VERIFY_ATTEMPTS) {
    await env.KV.delete(key);
    return false;
  }

  const candidateHash = await sha256Hex(code);
  if (candidateHash !== record.codeHash) {
    record.attempts += 1;
    await env.KV.put(key, JSON.stringify(record), { expirationTtl: CODE_TTL_SECONDS });
    return false;
  }

  await env.KV.delete(key);
  return true;
}
