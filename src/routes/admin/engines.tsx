import { Hono } from "hono";
import { Layout } from "../../views/layout";
import { requireAdmin } from "../../middleware/require-admin";
import { listAllEngineVersions, getEngineVersionById, insertEngineVersion, setEngineStatus } from "../../db/engines";
import { validateUploadedEngine } from "../../services/engine-validation";
import { logEvent } from "../../services/events";

const engines = new Hono<{ Bindings: Env; Variables: { adminEmail: string } }>();

engines.use("*", requireAdmin);

engines.get("/", async (c) => {
  const all = await listAllEngineVersions(c.env);
  return c.html(
    <Layout title="Commission Engines">
      <h1>Commission Engines</h1>
      <p><a href="/admin/engines/new">+ Upload new engine</a></p>
      <div class="panel">
        <table>
          <thead><tr><th>ID</th><th>Version</th><th>Status</th><th>Uploaded by</th><th>Created</th><th></th></tr></thead>
          <tbody>
            {all.length === 0 ? (
              <tr><td colspan={6}>No uploaded engines yet — the built-in "v1" is always available.</td></tr>
            ) : (
              all.map((e) => (
                <tr>
                  <td>{e.id}</td>
                  <td>{e.version}</td>
                  <td><span class={`badge ${e.status === "active" ? "ok" : e.status === "rejected" ? "error" : "warn"}`}>{e.status}</span></td>
                  <td>{e.uploaded_by}</td>
                  <td>{e.created_at}</td>
                  <td><a href={`/admin/engines/${e.id}`}>View</a></td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </Layout>
  );
});

engines.get("/new", (c) => {
  return c.html(
    <Layout title="Upload Engine">
      <h1>Upload Commission Engine</h1>
      <div class="panel">
        <p>
          Engines are JSON rate-table configs, not code — Cloudflare Workers can't execute arbitrary uploaded JavaScript at runtime,
          so "switching engines" means switching the rate numbers/splits a fixed, already-reviewed interpreter reads.
        </p>
        <details>
          <summary>Config shape (click to expand)</summary>
          <pre style="white-space:pre-wrap; background:#f5f5f5; padding:8px;">{`{
  "version": "v2-rate-table",
  "holdbackRatePercent": 10,
  "defaultRatesByRole": { "managing_partner": 0.10, "senior_associate": 0.20, "jr_associate": 0.15, "trainee": 0.10 },
  "rateTable": [
    { "category": "Fiber Internet", "item": "1 Gig", "ratesByRole": { "senior_associate": 150, "jr_associate": 100 } }
  ],
  "overrideSplits": [
    { "managingPartnerExternalId": "10003", "category": "", "item": "", "recipientExternalId": "10001", "percent": 25 }
  ]
}`}</pre>
          <p>
            <code>defaultRatesByRole</code> is a fraction of the sale amount, used when no <code>rateTable</code> row matches the sale's category/item.
            <code>rateTable</code> rows apply a flat cents amount instead, when category+item match. <code>overrideSplits</code> redirects a percentage
            of a managing partner's commission to other agents (empty category/item = matches any).
          </p>
        </details>
        <form method="post" action="/admin/engines">
          <label>Version name <input type="text" name="version" required placeholder="e.g. v2-rate-table" /></label>
          <label>Config JSON<br />
            <textarea name="source_code" rows={20} style="width:100%; font-family:monospace;" required></textarea>
          </label>
          <button type="submit">Upload &amp; Validate</button>
        </form>
      </div>
    </Layout>
  );
});

engines.post("/", async (c) => {
  const body = await c.req.formData();
  const version = String(body.get("version") ?? "").trim();
  const sourceCode = String(body.get("source_code") ?? "");
  if (!version || !sourceCode) {
    return c.text("Version and source code are required", 400);
  }

  const id = await insertEngineVersion(c.env, version, sourceCode, c.get("adminEmail"));
  await validateUploadedEngine(c.env, id);
  await logEvent(c.env, { source: "payroll", level: "info", message: `Engine "${version}" uploaded and validated by ${c.get("adminEmail")}` });
  return c.redirect(`/admin/engines/${id}`);
});

engines.get("/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const row = await getEngineVersionById(c.env, id);
  if (!row) return c.text("Not found", 404);

  const report = row.validation_report ? JSON.parse(row.validation_report) : null;

  return c.html(
    <Layout title={`Engine ${row.version}`}>
      <h1>Engine: {row.version}</h1>
      <div class="panel">
        <p>Status: <span class={`badge ${row.status === "active" ? "ok" : row.status === "rejected" ? "error" : "warn"}`}>{row.status}</span></p>
        <p>Uploaded by {row.uploaded_by} on {row.created_at}</p>
        {row.activated_at && <p>Activated: {row.activated_at}</p>}

        {report && (
          <>
            <h3>Validation Report</h3>
            <p>{report.ok ? "✅ Structurally valid" : "❌ Failed validation"}</p>
            {report.errors.length > 0 && (
              <ul>{report.errors.map((e: string) => <li style="color:#b3261e">{e}</li>)}</ul>
            )}
            {report.fixtureResults.map((fr: { label: string; error?: string; diffs?: { externalAgentId: string; baselineAmountCents: number; candidateAmountCents: number }[] }) => (
              <div>
                <h4>Fixture: {fr.label}</h4>
                {fr.error ? (
                  <p style="color:#b3261e">{fr.error}</p>
                ) : fr.diffs && fr.diffs.length > 0 ? (
                  <table>
                    <thead><tr><th>Agent</th><th>Baseline</th><th>Candidate</th></tr></thead>
                    <tbody>
                      {fr.diffs.map((d) => (
                        <tr><td>{d.externalAgentId}</td><td>${(d.baselineAmountCents / 100).toFixed(2)}</td><td>${(d.candidateAmountCents / 100).toFixed(2)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p>No differences from baseline.</p>
                )}
              </div>
            ))}
          </>
        )}

        <details>
          <summary>Config JSON</summary>
          <pre style="white-space:pre-wrap; background:#f5f5f5; padding:8px;">{row.source_code}</pre>
        </details>

        <div class="actions-row" style="display:flex; gap:8px; margin-top:16px;">
          {row.status === "validated" && (
            <form method="post" action={`/admin/engines/${id}/activate`}>
              <button type="submit">Activate</button>
            </form>
          )}
          {row.status !== "rejected" && row.status !== "active" && (
            <form method="post" action={`/admin/engines/${id}/reject`}>
              <button type="submit">Reject</button>
            </form>
          )}
          <form method="post" action={`/admin/engines/${id}/revalidate`}>
            <button type="submit">Re-run validation</button>
          </form>
        </div>
      </div>
    </Layout>
  );
});

engines.post("/:id/revalidate", async (c) => {
  const id = Number(c.req.param("id"));
  await validateUploadedEngine(c.env, id);
  return c.redirect(`/admin/engines/${id}`);
});

engines.post("/:id/activate", async (c) => {
  const id = Number(c.req.param("id"));
  const row = await getEngineVersionById(c.env, id);
  if (!row || row.status !== "validated") {
    return c.text("Engine must be validated before it can be activated", 409);
  }
  await setEngineStatus(c.env, id, "active");
  await logEvent(c.env, { source: "payroll", level: "success", message: `Engine "${row.version}" activated by ${c.get("adminEmail")}` });
  return c.redirect(`/admin/engines/${id}`);
});

engines.post("/:id/reject", async (c) => {
  const id = Number(c.req.param("id"));
  await setEngineStatus(c.env, id, "rejected");
  return c.redirect(`/admin/engines/${id}`);
});

export default engines;
