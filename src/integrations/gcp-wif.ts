// Workload Identity Federation token exchange. No GCP service account key
// anywhere — three hops instead of one:
//   1. Worker mints a self-signed OIDC token (our own keypair, see oidc-jwks.ts)
//   2. Exchange it at Google's STS endpoint for a federated access token
//   3. Use that to impersonate the target service account for a short-lived token
import { OIDC_KID } from "../services/oidc-jwks";

function base64UrlEncode(data: ArrayBuffer | string): string {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const cleaned = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\s/g, "");
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

const WIF_SUBJECT = "stellapura-edge-worker";

async function mintSelfSignedToken(env: Env, issuer: string, audience: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT", kid: OIDC_KID };
  const claims = {
    iss: issuer,
    sub: WIF_SUBJECT,
    aud: audience,
    iat: now,
    exp: now + 300, // short-lived — this token only needs to live long enough for one STS exchange
  };

  const headerB64 = base64UrlEncode(JSON.stringify(header));
  const claimsB64 = base64UrlEncode(JSON.stringify(claims));
  const signingInput = `${headerB64}.${claimsB64}`;

  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(env.OIDC_PRIVATE_KEY),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(signingInput));
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

export async function getImpersonatedAccessToken(env: Env): Promise<string> {
  if (!env.WORKER_BASE_URL || !env.GCP_PROJECT_NUMBER || !env.GCP_WORKLOAD_POOL_ID || !env.GCP_WORKLOAD_PROVIDER_ID || !env.GCP_SERVICE_ACCOUNT_EMAIL) {
    throw new Error("Workload Identity Federation is not fully configured");
  }

  const cacheKey = "gcp_wif_access_token";
  const cached = await env.KV.get(cacheKey);
  if (cached) return cached;

  const providerResource = `//iam.googleapis.com/projects/${env.GCP_PROJECT_NUMBER}/locations/global/workloadIdentityPools/${env.GCP_WORKLOAD_POOL_ID}/providers/${env.GCP_WORKLOAD_PROVIDER_ID}`;

  // The issuer must be a fixed, predictable URL — it's what's registered in
  // GCP's OIDC provider config, so it can't be derived from the incoming
  // request (that would make the trust boundary spoofable).
  const selfSignedToken = await mintSelfSignedToken(env, env.WORKER_BASE_URL, providerResource);

  // Hop 2: exchange at Google's STS endpoint for a federated access token.
  const stsRes = await fetch("https://sts.googleapis.com/v1/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      audience: providerResource,
      grantType: "urn:ietf:params:oauth:grant-type:token-exchange",
      requestedTokenType: "urn:ietf:params:oauth:token-type:access_token",
      subjectToken: selfSignedToken,
      subjectTokenType: "urn:ietf:params:oauth:token-type:jwt",
      scope: "https://www.googleapis.com/auth/cloud-platform",
    }),
  });
  if (!stsRes.ok) {
    throw new Error(`STS token exchange failed: ${stsRes.status} ${await stsRes.text()}`);
  }
  const stsData = await stsRes.json<{ access_token: string }>();

  // Hop 3: impersonate the target service account to get a token actually
  // scoped to BigQuery, rather than using the federated identity's own (empty) permissions.
  const impersonateRes = await fetch(
    `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${env.GCP_SERVICE_ACCOUNT_EMAIL}:generateAccessToken`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${stsData.access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ scope: ["https://www.googleapis.com/auth/bigquery"] }),
    }
  );
  if (!impersonateRes.ok) {
    throw new Error(`Service account impersonation failed: ${impersonateRes.status} ${await impersonateRes.text()}`);
  }
  const impersonateData = await impersonateRes.json<{ accessToken: string; expireTime: string }>();

  const expiresInSeconds = Math.max(60, Math.floor((new Date(impersonateData.expireTime).getTime() - Date.now()) / 1000) - 60);
  await env.KV.put(cacheKey, impersonateData.accessToken, { expirationTtl: expiresInSeconds });
  return impersonateData.accessToken;
}
