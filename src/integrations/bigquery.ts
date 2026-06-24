// BigQuery REST client. Authenticates via Workload Identity Federation
// (gcp-wif.ts) rather than a service account key — this org has key creation
// disabled by policy, and WIF is the no-key-needed replacement Google
// recommends for exactly this case.
import { getImpersonatedAccessToken } from "./gcp-wif";

interface BQField {
  name: string;
  type: "STRING" | "INTEGER" | "FLOAT" | "BOOLEAN" | "TIMESTAMP";
  mode?: "NULLABLE" | "REQUIRED";
}

export class BigQueryClient {
  constructor(private env: Env) {}

  private async authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
    const token = await getImpersonatedAccessToken(this.env);
    return fetch(`https://bigquery.googleapis.com/bigquery/v2${path}`, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    });
  }

  async ensureDataset(datasetId: string): Promise<void> {
    const projectId = this.env.GCP_PROJECT_ID;
    const check = await this.authedFetch(`/projects/${projectId}/datasets/${datasetId}`);
    if (check.ok) return;

    const res = await this.authedFetch(`/projects/${projectId}/datasets`, {
      method: "POST",
      body: JSON.stringify({ datasetReference: { projectId, datasetId } }),
    });
    if (!res.ok && res.status !== 409) {
      throw new Error(`Failed to create dataset ${datasetId}: ${res.status} ${await res.text()}`);
    }
  }

  async ensureTable(datasetId: string, tableId: string, fields: BQField[]): Promise<void> {
    const projectId = this.env.GCP_PROJECT_ID;
    const check = await this.authedFetch(`/projects/${projectId}/datasets/${datasetId}/tables/${tableId}`);
    if (check.ok) return;

    const res = await this.authedFetch(`/projects/${projectId}/datasets/${datasetId}/tables`, {
      method: "POST",
      body: JSON.stringify({
        tableReference: { projectId, datasetId, tableId },
        schema: { fields },
      }),
    });
    if (!res.ok && res.status !== 409) {
      throw new Error(`Failed to create table ${tableId}: ${res.status} ${await res.text()}`);
    }
  }

  // BigQuery can't change a column's type in place, but adding a new nullable
  // column to an existing table is a normal, safe schema migration — this is
  // how agent_id (internal DB id, not meaningful outside this system) gets
  // supplemented with external_agent_id (the SaraPlus-style id people
  // actually recognize) without breaking any historical rows.
  async ensureColumn(datasetId: string, tableId: string, columnName: string, type: BQField["type"]): Promise<void> {
    const projectId = this.env.GCP_PROJECT_ID;
    const sql = `ALTER TABLE \`${projectId}.${datasetId}.${tableId}\` ADD COLUMN IF NOT EXISTS ${columnName} ${type}`;
    await this.query(sql);
  }

  async query<T = Record<string, unknown>>(sql: string): Promise<T[]> {
    const projectId = this.env.GCP_PROJECT_ID;
    const res = await this.authedFetch(`/projects/${projectId}/queries`, {
      method: "POST",
      body: JSON.stringify({ query: sql, useLegacySql: false }),
    });
    if (!res.ok) {
      throw new Error(`BigQuery query failed: ${res.status} ${await res.text()}`);
    }
    const result = await res.json<{ rows?: { f: { v: string }[] }[]; schema?: { fields: { name: string }[] } }>();
    if (!result.rows || !result.schema) return [];
    return result.rows.map((row) => {
      const obj: Record<string, unknown> = {};
      result.schema!.fields.forEach((field, i) => {
        obj[field.name] = row.f[i]?.v;
      });
      return obj as T;
    });
  }

  async insertRows(datasetId: string, tableId: string, rows: Record<string, unknown>[]): Promise<void> {
    const projectId = this.env.GCP_PROJECT_ID;
    const res = await this.authedFetch(
      `/projects/${projectId}/datasets/${datasetId}/tables/${tableId}/insertAll`,
      {
        method: "POST",
        body: JSON.stringify({ rows: rows.map((json) => ({ json })) }),
      }
    );
    if (!res.ok) {
      throw new Error(`Failed to insert rows into ${tableId}: ${res.status} ${await res.text()}`);
    }
    const result = await res.json<{ insertErrors?: unknown[] }>();
    if (result.insertErrors && result.insertErrors.length > 0) {
      throw new Error(`BigQuery insert errors: ${JSON.stringify(result.insertErrors)}`);
    }
  }
}

export function isBigQueryLive(env: Env): boolean {
  return Boolean(
    env.GCP_PROJECT_ID &&
    env.GCP_PROJECT_NUMBER &&
    env.GCP_WORKLOAD_POOL_ID &&
    env.GCP_WORKLOAD_PROVIDER_ID &&
    env.GCP_SERVICE_ACCOUNT_EMAIL &&
    env.WORKER_BASE_URL
  );
}
