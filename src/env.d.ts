// Secrets set via `wrangler secret put` aren't visible to `wrangler types`
// (they live remotely, not in wrangler.toml) — declared here by hand instead.
interface Env {
  SESSION_SECRET: string;
  // Optional — absence means the stub email client is used (see integrations/index.ts).
  // RESEND_API_KEY is preferred over SENDGRID_API_KEY if both are set.
  RESEND_API_KEY?: string;
  SENDGRID_API_KEY?: string;
  SENDER_EMAIL?: string;
  // Workload Identity Federation — no GCP service account key involved.
  // OIDC_PRIVATE_KEY is the Worker's own self-generated signing key (a secret);
  // the rest are identifiers, not secrets, and live as plain vars in wrangler.toml.
  OIDC_PRIVATE_KEY: string;
  GCP_PROJECT_ID?: string;
  GCP_PROJECT_NUMBER?: string;
  GCP_WORKLOAD_POOL_ID?: string;
  GCP_WORKLOAD_PROVIDER_ID?: string;
  GCP_SERVICE_ACCOUNT_EMAIL?: string;
  WORKER_BASE_URL?: string;
}
