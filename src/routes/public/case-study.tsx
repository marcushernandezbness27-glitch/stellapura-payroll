import { Hono } from "hono";
import { LOOKER_STUDIO_ADMIN_URL as LOOKER_STUDIO_URL } from "../../constants";

const caseStudy = new Hono<{ Bindings: Env }>();

caseStudy.get("/case-study", (c) => {
  return c.html(
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Commission Payroll Automation Platform — Case Study</title>
        <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
        <meta
          name="description"
          content="A fully serverless, edge-native commission payroll automation platform built on Cloudflare Workers — from agent acquisition through calculation, payment, and analytics."
        />
        <style>{`
          * { box-sizing: border-box; }
          body { font-family: system-ui, sans-serif; margin: 0; color: #1a1a1a; line-height: 1.6; background: #fafafa; }
          .hero { background: linear-gradient(135deg, #14213d, #1f3066); color: white; padding: 90px 24px 70px; text-align: center; }
          .hero h1 { font-size: 2.6em; margin-bottom: 14px; }
          .hero p.tagline { font-size: 1.25em; opacity: 0.9; max-width: 680px; margin: 0 auto 32px; }
          .cta-row { display: flex; gap: 16px; justify-content: center; flex-wrap: wrap; }
          .cta { display: inline-block; padding: 14px 28px; border-radius: 8px; font-weight: 700; text-decoration: none; }
          .cta.primary { background: #fca311; color: #14213d; }
          .cta.secondary { background: rgba(255,255,255,0.12); color: white; border: 1px solid rgba(255,255,255,0.3); }
          .section { max-width: 900px; margin: 0 auto; padding: 60px 24px; }
          .section h2 { font-size: 1.8em; margin-bottom: 8px; }
          .section p.lead { color: #555; font-size: 1.1em; max-width: 700px; }
          .arch-diagram { background: #14213d; color: #cdd6e8; border-radius: 10px; padding: 28px; font-family: ui-monospace, monospace; font-size: 0.85em; overflow-x: auto; white-space: pre; line-height: 1.5; }
          .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 20px; margin-top: 28px; }
          .card { background: white; border-radius: 10px; padding: 22px; box-shadow: 0 1px 4px rgba(0,0,0,0.07); }
          .card h3 { margin-top: 0; }
          .stack-pills { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 20px; }
          .pill { background: #14213d; color: white; padding: 6px 14px; border-radius: 16px; font-size: 0.9em; }
          .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 20px; text-align: center; margin-top: 28px; }
          .stat { background: white; border-radius: 10px; padding: 24px; box-shadow: 0 1px 4px rgba(0,0,0,0.07); }
          .stat .num { font-size: 2em; font-weight: 800; color: #14213d; }
          .stat .label { color: #666; font-size: 0.9em; margin-top: 4px; }
          footer { text-align: center; padding: 40px 24px; color: #888; font-size: 0.9em; }
          .links-section { text-align: center; background: #14213d; color: white; padding: 60px 24px; }
          .links-section .cta-row { margin-top: 24px; }
        `}</style>
      </head>
      <body>
        <section class="hero">
          <h1>Commission Payroll Automation Platform</h1>
          <p class="tagline">
            A fully serverless, edge-native system that automates commission payroll for a distributed sales team —
            from agent acquisition through calculation, payment, and analytics — built entirely on Cloudflare Workers.
          </p>
          <div class="cta-row">
            <a class="cta primary" href="/">View Live Demo →</a>
            <a class="cta secondary" href={LOOKER_STUDIO_URL} target="_blank" rel="noopener noreferrer">Analytics Dashboard →</a>
          </div>
        </section>

        <section class="section">
          <h2>The Problem</h2>
          <p class="lead">
            Commission payroll for a distributed sales team — calculating earnings, handling holdbacks, submitting
            payments, retrying failures, and keeping agents informed — is normally a tangle of manual spreadsheets,
            email chains, and brittle scripts. Most systems either lock the business into one vendor's API or require
            a server fleet to operate.
          </p>
        </section>

        <section class="section">
          <h2>The Solution</h2>
          <p class="lead">
            A single Cloudflare Worker orchestrates the entire pipeline — no VPS, no container, no idle compute cost.
            Every external dependency (CRM source, payment processor, email) sits behind a swappable interface, so the
            system runs fully functional against realistic stub data today and swaps to live credentials later as a
            config change, not a rewrite.
          </p>
          <div class="arch-diagram">{`┌─────────────────────────────────────────────────────────┐
│  PUBLIC SITE          Landing · registration · FAQ      │
└───────────────────────────┬───────────────────────────────┘
                            │
┌───────────────────────────▼───────────────────────────────┐
│  CLOUDFLARE WORKERS (Hono, TypeScript)                    │
│  ├─ Admin Dashboard     OTP auth, payroll control          │
│  ├─ Agent Portal        OTP auth, earnings self-service    │
│  ├─ Commission Engine   versioned, pure-function, tested   │
│  └─ Live Monitor        Durable Objects (WebSocket)        │
└──┬─────────────┬─────────────┬─────────────┬───────────────┘
   ▼             ▼             ▼             ▼
   D1           KV            R2          Workload Identity
(database)  (sessions,    (file          Federation
             OTP, cache)   storage)            │
                                                ▼
                                  BigQuery → Looker Studio`}</div>
        </section>

        <section class="section">
          <h2>Key Features</h2>
          <div class="grid">
            <div class="card"><h3>⚙ Versioned Commission Engine</h3><p>Pure TypeScript, integer-cents money handling, unit tested, swappable by version without touching orchestration code.</p></div>
            <div class="card"><h3>🔄 Full Payment Lifecycle</h3><p>Calculate → submit → retry → complete, with an explicit state machine that rejects invalid transitions instead of silently allowing them.</p></div>
            <div class="card"><h3>📡 Live Execution Monitor</h3><p>Real-time WebSocket log streaming per payroll run, via Cloudflare Durable Objects.</p></div>
            <div class="card"><h3>📊 Diff &amp; Anomaly Detection</h3><p>Every run is automatically compared against the previous one, flagging agents with &gt;20% swings before payment goes out.</p></div>
            <div class="card"><h3>🔐 Keyless Cloud Auth</h3><p>BigQuery access via Workload Identity Federation — zero service account keys, tokens expire hourly.</p></div>
            <div class="card"><h3>📥 Self-Service Agent Portal</h3><p>OTP login, no passwords, agents see only their own earnings — strict per-session data scoping.</p></div>
          </div>
        </section>

        <section class="section">
          <h2>Tech Stack</h2>
          <div class="stack-pills">
            {["TypeScript", "Cloudflare Workers", "Hono", "D1", "KV", "Durable Objects", "BigQuery", "Workload Identity Federation", "SendGrid", "Vitest"].map((t) => (
              <span class="pill">{t}</span>
            ))}
          </div>
        </section>

        <section class="section">
          <h2>Results</h2>
          <div class="stats">
            <div class="stat"><div class="num">0</div><div class="label">Servers to maintain</div></div>
            <div class="stat"><div class="num">8</div><div class="label">Weekly payroll cycles processed</div></div>
            <div class="stat"><div class="num">0</div><div class="label">Service account keys</div></div>
            <div class="stat"><div class="num">~$10</div><div class="label">/month infra cost</div></div>
          </div>
        </section>

        <section class="links-section">
          <h2>Explore it yourself</h2>
          <p>Every link below is the real, live system — not screenshots.</p>
          <div class="cta-row">
            <a class="cta primary" href="/">Marketing Site →</a>
            <a class="cta secondary" href="/register">Agent Registration →</a>
            <a class="cta secondary" href="/portal/login">Agent Portal →</a>
            <a class="cta secondary" href={LOOKER_STUDIO_URL} target="_blank" rel="noopener noreferrer">Analytics Dashboard →</a>
          </div>
        </section>

        <footer>Built end-to-end on Cloudflare Workers — case study page included.</footer>
      </body>
    </html>
  );
});

export default caseStudy;
