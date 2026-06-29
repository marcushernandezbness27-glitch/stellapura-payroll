# Demo Video Shot List (60-90s)

Goal: show the system actually *doing* something live, not a slide deck. Record
in stub mode (`USE_REAL_ADP=false`, `USE_REAL_SARAPLUS=false`) — no real
credentials needed, and it's the same code path as production. Run
`npm run dev`, have two browser windows ready (admin dashboard + a second tab on
the same payroll run's log view), and a terminal with `npm test` available for
the optional closing beat.

## Setup (before recording)

- Seed local D1 with a handful of agents and a sample sales batch so the run
  has real-looking numbers to crunch (`npm run db:migrate:local`, then your
  existing seed/stub data).
- Have a rate-table JSON config ready to upload that differs slightly from the
  active one (e.g. a changed rate for one category/role) — this is what drives
  the replay-diff shot.
- Pre-position both browser tabs so no navigation fumbling happens on camera.

## Shots

1. **(0:00-0:10) Cold open on the admin dashboard.** Narrate over text overlay,
   no voice needed: *"Weekly commission payroll for a sales org — runs
   unattended on cron, but here it is end to end, live."*

2. **(0:10-0:25) Upload a new rate-table config.** Show the upload, then the
   automatic replay against the most recent real payroll run — the diff view
   showing which agents' totals would change under the new rates. This is the
   single most differentiating feature in the system; give it real screen time.

3. **(0:25-0:35) Promote the validated config to active.** One click,
   `validated -> active`. Make the state transition visible (badge/label
   change) so it reads as a deliberate, auditable action, not a silent flip.

4. **(0:35-0:55) Trigger a payroll run manually**, then cut to the second
   browser tab showing the **live log stream over the LogRoom WebSocket** —
   lines appearing in real time as the run calculates each agent, applies
   holdback, and (in stub mode) "submits" to the payments processor. This is
   the most visually convincing 15 seconds of the whole demo — let it breathe,
   don't speed it up.

5. **(0:55-1:10) Show a synthetic cancellation.** Either pre-stage a sale that
   disappears from the next sync, or narrate over the `sync-sales.ts` diff
   logic with the code briefly on screen: *"If a sale vanishes from the source
   between runs, the system treats it as cancelled and claws back the
   commission automatically — no special-cased cancellation logic, it falls out
   of the normal diff."*

6. **(1:10-1:20) Quick cut to the agent portal.** Show an agent's view of their
   own commission history/OTP login — establishes there's a second audience
   beyond admins, in about 5 seconds.

7. **(1:20-1:30) Optional closing beat: `npm test` passing, or the CI badge.**
   Signals this isn't a one-off prototype — there's a test suite and CI gating
   merges.

## Things to avoid

- Don't narrate every click — let the log stream and the diff view speak for
  themselves; those are the parts that prove the architecture, not the UI
  chrome.
- Don't show real client data, real ADP/CRM credentials, or the real
  `wrangler.toml` values on screen — stub mode and local D1 seed data only.
- Keep it under 90 seconds. A recruiter or client watches the first 20 seconds
  of a demo video; the rate-table replay needs to be in that window, not at the
  end.
