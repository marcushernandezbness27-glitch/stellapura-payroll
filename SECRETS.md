# Secrets

All secrets live in Cloudflare's encrypted secret store (`wrangler secret put`), never in
`wrangler.toml`, `.env`, or any committed file. This is a record of what exists, what it's
for, and how to rotate it — not the values themselves.

| Secret | Purpose | Rotation impact |
|--------|---------|------------------|
| `SESSION_SECRET` | HMAC key signing admin/agent session cookies | Rotating invalidates **every** active session immediately — everyone gets logged out. No other side effects. |
| `OIDC_PRIVATE_KEY` | Self-signed JWT key for the BigQuery Workload Identity Federation chain | Rotating breaks BigQuery writes until the matching public JWK in `src/services/oidc-jwks.ts` is updated to match. These two **must** be rotated together. |
| `RESEND_API_KEY` | Email provider | Rotating has no other side effects — just generate a new key in Resend, run `wrangler secret put`, redeploy. (SendGrid was removed entirely — Resend is the only provider now.) |
| `ADP_ACCESS_TOKEN` | ADP WorkMarket bearer token, **production** | Real-money credential. Rotating breaks live payment submission/onboarding until updated — coordinate with the admin settings page's sandbox/real toggle so a rotation doesn't land mid-submission. |
| `ADP_ACCESS_TOKEN_SANDBOX` | ADP WorkMarket bearer token, **sandbox** | Same as above but no real-money impact — safe to rotate anytime. |
| `SARAPLUS_ACCESS_KEY` | SaraPlus SOAP API credential (sent in the request body, not a header) | Rotating breaks sales-data sync until updated. This integration is best-effort/unverified against a live response — see `src/integrations/saraplus-client.ts`. |
| `SARAPLUS_CONN_ID` | SaraPlus connection identifier | Not strictly secret (an ID, not a key) but stored as a secret for consistency since it's paired with `SARAPLUS_ACCESS_KEY` in every request. |

Non-secret identifiers live as plain `wrangler.toml` `[vars]`. URLs are **built**, not stored whole — `adp-client.ts` constructs `createWorkerUrl` as `${baseUrl}/createAccount/${customerId}/${customerRelayId}` and `paymentUrl` as `${baseUrl}/co/${customerId}/relay`, where `baseUrl` is `https://${ADP_CUSTOMER}.wm.solutions` (production) or `https://${ADP_CUSTOMER}.qa.wm.solutions` (sandbox). `ADP_CUSTOMER` is shared across both modes; `ADP_CUSTOMER_ID`, `ADP_CAMPAIGN_ID`, `ADP_CUSTOMER_RELAY_ID`, and `ADP_PAYER_ID` each have a `_SANDBOX` variant since they differ per environment. `ADP_CUSTOM_FIELD_ID` is identical in both — confirmed with the user — so it has no sandbox variant.

## How to rotate

**`SESSION_SECRET`** (no coordination needed, just expect a mass logout):
```powershell
npx wrangler secret put SESSION_SECRET
npx wrangler deploy
```

**`OIDC_PRIVATE_KEY`** (requires regenerating the matching public key too):
```powershell
node -e "
const { generateKeyPairSync, randomBytes } = require('crypto');
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const jwk = publicKey.export({ format: 'jwk' });
const kid = randomBytes(8).toString('hex');
console.log(JSON.stringify({ ...jwk, kid, use: 'sig', alg: 'RS256' }, null, 2));
console.log('---PRIVATE KEY BELOW, paste into wrangler secret put---');
console.log(privatePem);
"
```
Then:
1. Update `OIDC_PUBLIC_JWK` in `src/services/oidc-jwks.ts` with the new public JWK output
2. Pipe the new private key into `wrangler secret put OIDC_PRIVATE_KEY` (never paste it in chat/logs)
3. `wrangler deploy`
4. BigQuery writes will fail until both halves are updated together — there's no graceful overlap window

**`RESEND_API_KEY`**: generate a new key in the provider's dashboard, revoke the old one, `wrangler secret put`, `wrangler deploy`. No coordination with other secrets needed.

**`ADP_ACCESS_TOKEN` / `ADP_ACCESS_TOKEN_SANDBOX`**: generate a new token in the ADP WorkMarket dashboard for the matching environment, `wrangler secret put`, `wrangler deploy`. For the production token, check `/admin/settings` first to confirm no payroll submission is mid-flight, since `adp-client.ts` reads the token fresh on every call with no caching.

**`SARAPLUS_ACCESS_KEY` / `SARAPLUS_CONN_ID`**: rotate via whatever SaraPlus's own account portal provides, `wrangler secret put`, `wrangler deploy`.

## Setup checklist (these don't exist yet — set when ready to test real ADP)

```powershell
npx wrangler secret put ADP_ACCESS_TOKEN_SANDBOX   # test sandbox first
npx wrangler secret put ADP_ACCESS_TOKEN           # production, only once sandbox is confirmed working
npx wrangler secret put SARAPLUS_ACCESS_KEY
npx wrangler secret put SARAPLUS_CONN_ID
```
The non-secret ADP identifiers (customer subdomain, customer ID, campaign ID, payer ID, customer relay ID — sandbox and production where applicable) go in `wrangler.toml`'s `[vars]`, not as secrets — see `src/env.d.ts` for the full list of variable names.

## Recommended cadence

No hard requirement exists today, but a reasonable baseline: rotate `SESSION_SECRET` if there's ever any suspicion of cookie/token compromise (immediate, not scheduled), and rotate API keys (`RESEND_API_KEY`, ADP tokens) opportunistically — e.g. annually, or immediately if one is ever exposed (as happened twice during this project's setup — both times caught and rotated the same session).

## If a secret is ever exposed (pasted in chat, committed, logged, etc.)

Treat it as compromised immediately regardless of whether anything has gone wrong yet:
1. Revoke/delete it at the provider (Cloudflare dashboard, Resend, SendGrid, GCP)
2. Generate a new one
3. `wrangler secret put` with the new value
4. `wrangler deploy`

This has happened twice already in this project (a Cloudflare API token, a SendGrid key) — both times the same fix applied above.
