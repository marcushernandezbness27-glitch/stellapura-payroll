# Case Study: Commission Payroll Engine on the Edge

**Role:** Sole engineer (architecture, backend, frontend, integrations)
**Stack:** TypeScript, Hono, Cloudflare Workers, D1, KV, Durable Objects, Cron Triggers

## The problem

A sales organization paid commissions to agents based on weekly sales data pulled
from a third-party CRM, run through a multi-tier rate table (category × item ×
role, with holdback percentages and leadership-chain overrides), then disbursed
through a payments processor. The process existed as a fragile manual workflow:
spreadsheets, one person's institutional knowledge of the rate rules, and no
audit trail when a number looked wrong three weeks later.

The brief: replace it with a system that runs the same calculation automatically
every week, lets non-engineers safely change the rate rules, and produces a record
of exactly why every agent was paid what they were paid.

## Why the edge

I built the entire system — admin dashboard, agent self-service portal, public
onboarding flow, and the payroll engine itself — as a single Cloudflare Workers
app (Hono), backed by D1 (SQLite at the edge) and KV. No origin server, no
container fleet, no idle compute cost for a workload that runs hard once a week
and otherwise serves light dashboard traffic. Cron Triggers fire the weekly
calculate → submit pipeline; a Durable Object streams the run's logs live over
WebSocket to anyone watching the admin dashboard while it executes.

The platform forces a few real constraints worth designing around — Workers
disable `eval`/`new Function`, which shapes the most interesting piece of the
system:

## Rate rules without running untrusted code

The original ask was "let admins change commission rates without a deploy."
The naive answer is a scripting sandbox; on Workers that's not on the table, and
honestly it's the wrong tool anyway — you don't want admins debugging JavaScript.

Instead, rate logic is a **declarative JSON config**: rate-per-(category, item)
per role, holdback percentage, managing-partner override splits. One fixed,
code-reviewed interpreter reads it. Admins upload a new config through the
dashboard; before it can be activated, the system automatically **replays it
against the most recent real payroll run** and shows the diff. Only a config
that's been reviewed against real numbers and manually promoted from
`validated` to `active` becomes selectable for the next run. Bad rate tables get
caught against real data before they touch real money, with zero code risk.

## Integrations that fail safe, not silent

Every external dependency — the CRM sales feed, the payments processor, outbound
email — sits behind an interface with two implementations: a deterministic stub
and the real client. Each real integration is gated by its **own** environment
flag, specifically so that turning one on can never accidentally activate
another. The payments integration additionally has a sandbox/real toggle in the
admin settings, independent of the "is this integration real at all" flag —
sandbox is always the default, and flipping to real production payments is a
deliberate, visible action, not a side effect of an unrelated config change.

This meant the entire payroll flow — onboarding, sale ingestion, calculation,
submission, payment — could be developed and demoed end-to-end with zero
external credentials, long before the real CRM or payments sandbox access was
in hand.

## Tracking cancellations without teaching the engine history

Commissions need to claw back when a sale cancels — but the rate engine
shouldn't need to know what "history" is. Instead, a sync service fetches the
current sales for a period, diffs it against everything already recorded, and
treats anything that disappeared or changed state as a **synthetic
cancellation event**. The commission engine just sees "this sale is now
cancelled" on its next run — clawback logic falls out of the calculation rules
that already exist for normal sales, instead of needing its own special-cased
path.

## Result

- A weekly payroll run that used to take a person most of a day now runs
  unattended on a cron trigger, with a live log stream for anyone who wants to
  watch it happen.
- Rate changes are reviewable, replayable, and reversible — no deploy, no code
  risk, no "trust me" rate table.
- Every commission, holdback, and clawback traces back to a stored sales-history
  diff — auditable months later, not just at calculation time.
- The system ran in full (stub-mode) well before any real integration credential
  existed, which meant integration problems showed up as integration problems,
  not tangled up with business-logic bugs.

---

*Client name and account-identifying details omitted; figures and examples in
this writeup are illustrative of the architecture, not exact production
values.*
