# Stellapura Edge

Commission payroll automation for Stellapura's sales agents, running entirely on
Cloudflare's edge (Workers + D1 + KV + Durable Objects). One Hono app serves the
admin dashboard, the agent portal, the public marketing/onboarding site, and the
payroll engine itself.

## Stack

- **Workers + [Hono](https://hono.dev/)** — single app, all routes
- **D1** — primary database (SQLite at the edge). Money is always stored as integer cents.
- **KV** — lightweight caching
- **Durable Objects** — `LogRoom` streams live payroll-run logs over WebSocket
- **Cron Triggers** — weekly scheduled payroll runs

## Architecture at a glance

- `/admin/*` — admin dashboard: payroll lifecycle (initiate → calculate → submit →
  complete), agent management, commission engine uploads, ADP sandbox/real toggle,
  reports, audit log
- `/portal/*` — agent-facing dashboard (OTP login, commission history)
- `/register`, `/onboard/:token` — public two-step agent onboarding (apply → emailed
  link → full intake form → ADP worker creation)
- `/` and friends — public marketing site
- `src/scheduled.ts` — weekly cron handler that runs the full calculate-and-submit
  pipeline automatically

### Integrations are swappable, stub-first

Every external dependency (CRM/sales source, payment processor, email) sits behind
an interface in `src/integrations/`, with a deterministic stub implementation and a
real one. Real integrations are gated by their own env var so flipping one on never
silently activates another:

| Integration | Real client | Flag | Status |
|---|---|---|---|
| ADP WorkMarket (payments) | `src/integrations/adp-client.ts` | `USE_REAL_ADP` | Verified against sandbox |
| SaraPlus (sales data) | `src/integrations/saraplus-client.ts` | `USE_REAL_SARAPLUS` | Best-effort, unverified against a live response |
| Email (Resend) | `src/integrations/email.ts` | gated by `RESEND_API_KEY` presence | Live |

ADP additionally has a **sandbox/real payment-mode toggle** on `/admin/settings`,
independent of `USE_REAL_ADP` — sandbox is always the default.

### Commission engine

Cloudflare Workers don't allow executing arbitrary uploaded code (`eval`/`new
Function` are platform-disabled), so "pluggable engines" are **declarative rate-table
JSON configs**, not code: rate-per-(category,item)-per-role, holdback percentage, and
managing-partner override splits, all interpreted by one fixed, reviewed engine
(`src/engine/rate-table-config.ts`). Admins upload a config via `/admin/engines`,
it's auto-validated against a replay of the most recent real payroll, and only a
manually-promoted `validated → active` engine becomes selectable for new runs.

### Sales sync and cancellations

`src/services/sync-sales.ts` fetches sales for a period, diffs against everything
already stored in `sales_history`, and treats anything that disappeared or flipped
state as a synthetic cancellation — so commission clawbacks work without the engine
itself needing to know history exists.

## Getting started

```powershell
npm install
npx wrangler login
npm run db:migrate:local   # apply migrations to a local D1 instance
npm run dev                # wrangler dev
```

Visit `http://localhost:8787`. Stub integrations are used everywhere by default —
no external credentials needed to run the full payroll flow end-to-end locally.

## Secrets and configuration

Non-secret config lives in `wrangler.toml`'s `[vars]`. Credentials are never
committed — see **[SECRETS.md](./SECRETS.md)** for the full list, what each is for,
and how to rotate it. Quick reference:

```powershell
npx wrangler secret put SESSION_SECRET
npx wrangler secret put OIDC_PRIVATE_KEY
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put ADP_ACCESS_TOKEN_SANDBOX
npx wrangler secret put ADP_ACCESS_TOKEN
npx wrangler secret put SARAPLUS_ACCESS_KEY
npx wrangler secret put SARAPLUS_CONN_ID
```

## Testing and type checking

```powershell
npm run typecheck
npm test
```

CI (`.github/workflows/ci.yml`) runs both on every push/PR — no auto-deploy.

## Deploying

```powershell
npm run db:migrate:remote   # apply any new migrations to production D1 first
npm run deploy
```

## Project structure

```
src/
  index.tsx           — Hono app entry, route mounting, error pages
  scheduled.ts         — weekly cron handler
  db/                  — D1 query modules, one per table/domain
  engine/              — commission engine contract + rate-table interpreter
  integrations/        — CRM source, payment processor, email — stub + real
  services/            — business logic (calculate, submit, onboarding, sync-sales...)
  routes/
    admin/             — admin dashboard routes
    portal/            — agent portal routes
    public/            — marketing site, onboarding, registration
  durable/             — LogRoom Durable Object (live payroll logs)
  views/               — shared layout/JSX components
migrations/            — D1 schema, applied in order
```
