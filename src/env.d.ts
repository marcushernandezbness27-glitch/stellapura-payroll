// Secrets set via `wrangler secret put` aren't visible to `wrangler types`
// (they live remotely, not in wrangler.toml) — declared here by hand instead.
interface Env {
  SESSION_SECRET: string;
  // Optional — absence means the stub email client is used (see integrations/index.ts).
  RESEND_API_KEY?: string;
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
  // ADP WorkMarket — real payment processor, production set. ADP_ACCESS_TOKEN
  // is a secret; the rest are account/endpoint identifiers, not secrets.
  ADP_ACCESS_TOKEN?: string;
  ADP_CW_END_POINT?: string;
  ADP_PR_END_POINT?: string;
  ADP_CAMPAIGN_ID?: string;
  ADP_CUSTOMER_RELAY_ID?: string;
  ADP_PAYER_ID?: string;
  ADP_CUSTOM_FIELD_ID?: string;
  // ADP sandbox set — selected instead of the production set above when
  // admin_settings.adp_payment_mode = "sandbox" (the default). Confirmed
  // with the user: token, both endpoint URLs, campaign ID, payer ID, and
  // customer relay ID all differ between environments — custom field id
  // (ADP_CUSTOM_FIELD_ID above) is identical in both, so there's no
  // sandbox variant of it.
  ADP_ACCESS_TOKEN_SANDBOX?: string;
  ADP_CW_END_POINT_SANDBOX?: string;
  ADP_PR_END_POINT_SANDBOX?: string;
  ADP_CAMPAIGN_ID_SANDBOX?: string;
  ADP_CUSTOMER_RELAY_ID_SANDBOX?: string;
  ADP_PAYER_ID_SANDBOX?: string;
  // SaraPlus — real CRM/sales data source. SARAPLUS_ACCESS_KEY is sent inside
  // the SOAP body itself (legacy auth pattern), not a header, but still secret.
  SARAPLUS_ACCESS_KEY?: string;
  SARAPLUS_CONN_ID?: string;
}
