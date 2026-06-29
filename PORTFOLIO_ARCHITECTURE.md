# Architecture Diagram

```mermaid
flowchart TB
    subgraph Triggers
        CRON["Cron Trigger\n(weekly, UTC)"]
        ADMIN["Admin Dashboard\n/admin/*"]
        PORTAL["Agent Portal\n/portal/*"]
        PUBLIC["Public Onboarding\n/register, /onboard/:token"]
    end

    subgraph Worker["Cloudflare Worker (Hono app)"]
        SCHED["scheduled.ts\ncalculate-and-submit pipeline"]
        ENGINE["Rate Engine\ndeclarative JSON interpreter\n(no eval / new Function)"]
        SYNC["sync-sales.ts\ndiff vs sales_history\n-> synthetic cancellations"]
        ROUTES["Route handlers\nadmin / portal / public"]
    end

    subgraph Data
        D1[("D1\nagents, sales_history,\nengines, payroll_runs")]
        KV[("KV\ncaching")]
        LOGROOM["Durable Object: LogRoom\nlive WebSocket log stream"]
    end

    subgraph Integrations["Swappable integrations (stub or real, per-flag)"]
        CRM["CRM / Sales source client\n(USE_REAL_SARAPLUS)"]
        PAY["Payments processor client\n(USE_REAL_ADP, sandbox/real toggle)"]
        EMAIL["Email client\n(gated by API key presence)"]
    end

    CRON --> SCHED
    SCHED --> SYNC
    SYNC --> CRM
    SYNC --> D1
    SCHED --> ENGINE
    ENGINE --> D1
    ENGINE --> LOGROOM
    SCHED --> PAY
    SCHED --> LOGROOM

    ADMIN --> ROUTES
    PORTAL --> ROUTES
    PUBLIC --> ROUTES
    ROUTES --> D1
    ROUTES --> KV
    ROUTES --> EMAIL
    ROUTES --> LOGROOM
    ROUTES -.watches.-> LOGROOM

    PUBLIC --> PAY
```

## How to read this

- **One entry point, three audiences.** Cron, admin dashboard, agent portal, and
  public onboarding all run through the same Hono app — no separate services to
  keep in sync.
- **The engine never talks to integrations directly.** `sync-sales.ts` pulls and
  diffs sales data *before* the engine runs; the engine only ever sees rows in
  `D1`. This is what makes the eval-free rate interpreter possible — it has a
  small, fixed, fully-typed input shape.
- **Every run streams to `LogRoom` regardless of trigger.** Whether a run was
  fired by cron or manually from the admin dashboard, the same Durable Object
  carries the live log — one audit/observability path, not two.
- **Stub vs. real is a per-integration env flag**, not a global "demo mode" —
  visible directly on the diagram as the dotted boundary around
  `Integrations`.
