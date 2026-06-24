export interface EngineVersionRow {
  id: number;
  version: string;
  source_code: string;
  status: "pending_validation" | "validated" | "active" | "rejected" | "archived";
  validation_report: string | null;
  uploaded_by: string;
  activated_at: string | null;
  created_at: string;
}

export interface EngineFixtureRow {
  id: number;
  label: string;
  input_json: string;
  baseline_engine_version: string;
  baseline_output_json: string;
}

export async function insertEngineVersion(
  env: Env,
  version: string,
  sourceCode: string,
  uploadedBy: string
): Promise<number> {
  const result = await env.DB.prepare(
    "INSERT INTO engine_versions (version, source_code, uploaded_by) VALUES (?, ?, ?)"
  )
    .bind(version, sourceCode, uploadedBy)
    .run();
  return result.meta.last_row_id;
}

export async function getEngineVersionById(env: Env, id: number): Promise<EngineVersionRow | null> {
  const row = await env.DB.prepare("SELECT * FROM engine_versions WHERE id = ?").bind(id).first<EngineVersionRow>();
  return row ?? null;
}

export async function getActiveEngineVersion(env: Env, version: string): Promise<EngineVersionRow | null> {
  const row = await env.DB.prepare("SELECT * FROM engine_versions WHERE version = ? AND status = 'active'")
    .bind(version)
    .first<EngineVersionRow>();
  return row ?? null;
}

export async function listAllEngineVersions(env: Env): Promise<EngineVersionRow[]> {
  const { results } = await env.DB.prepare("SELECT * FROM engine_versions ORDER BY id DESC").all<EngineVersionRow>();
  return results;
}

export async function setEngineStatus(
  env: Env,
  id: number,
  status: EngineVersionRow["status"],
  validationReport?: string
): Promise<void> {
  if (status === "active") {
    // Only one engine version of a given name should be "active" at a time —
    // demote any other active row sharing the same `version` string first.
    const row = await getEngineVersionById(env, id);
    if (row) {
      await env.DB.prepare("UPDATE engine_versions SET status = 'archived' WHERE version = ? AND status = 'active' AND id != ?")
        .bind(row.version, id)
        .run();
    }
  }
  await env.DB.prepare(
    "UPDATE engine_versions SET status = ?, validation_report = COALESCE(?, validation_report), activated_at = CASE WHEN ? = 'active' THEN datetime('now') ELSE activated_at END, updated_at = datetime('now') WHERE id = ?"
  )
    .bind(status, validationReport ?? null, status, id)
    .run();
}

export async function insertFixture(
  env: Env,
  fixture: { label: string; inputJson: string; baselineEngineVersion: string; baselineOutputJson: string }
): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO engine_fixtures (label, input_json, baseline_engine_version, baseline_output_json) VALUES (?, ?, ?, ?)"
  )
    .bind(fixture.label, fixture.inputJson, fixture.baselineEngineVersion, fixture.baselineOutputJson)
    .run();
}

export async function listFixtures(env: Env): Promise<EngineFixtureRow[]> {
  const { results } = await env.DB.prepare("SELECT * FROM engine_fixtures ORDER BY id DESC").all<EngineFixtureRow>();
  return results;
}
