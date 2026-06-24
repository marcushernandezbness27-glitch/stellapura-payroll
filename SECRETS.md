# Secrets

All secrets live in Cloudflare's encrypted secret store (`wrangler secret put`), never in
`wrangler.toml`, `.env`, or any committed file. This is a record of what exists, what it's
for, and how to rotate it — not the values themselves.

| Secret | Purpose | Rotation impact |
|--------|---------|------------------|
| `SESSION_SECRET` | HMAC key signing admin/agent session cookies | Rotating invalidates **every** active session immediately — everyone gets logged out. No other side effects. |
| `OIDC_PRIVATE_KEY` | Self-signed JWT key for the BigQuery Workload Identity Federation chain | Rotating breaks BigQuery writes until the matching public JWK in `src/services/oidc-jwks.ts` is updated to match. These two **must** be rotated together. |
| `RESEND_API_KEY` | Primary email provider | Rotating has no other side effects — just generate a new key in Resend, run `wrangler secret put`, redeploy. |
| `SENDGRID_API_KEY` | Fallback email provider (used only if `RESEND_API_KEY` is unset) | Same as above, lower priority since Resend is primary. |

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

**`RESEND_API_KEY` / `SENDGRID_API_KEY`**: generate a new key in the provider's dashboard, revoke the old one, `wrangler secret put`, `wrangler deploy`. No coordination with other secrets needed.

## Recommended cadence

No hard requirement exists today, but a reasonable baseline: rotate `SESSION_SECRET` if there's ever any suspicion of cookie/token compromise (immediate, not scheduled), and rotate API keys (`RESEND_API_KEY`, `SENDGRID_API_KEY`) opportunistically — e.g. annually, or immediately if one is ever exposed (as happened twice during this project's setup — both times caught and rotated the same session).

## If a secret is ever exposed (pasted in chat, committed, logged, etc.)

Treat it as compromised immediately regardless of whether anything has gone wrong yet:
1. Revoke/delete it at the provider (Cloudflare dashboard, Resend, SendGrid, GCP)
2. Generate a new one
3. `wrangler secret put` with the new value
4. `wrangler deploy`

This has happened twice already in this project (a Cloudflare API token, a SendGrid key) — both times the same fix applied above.
