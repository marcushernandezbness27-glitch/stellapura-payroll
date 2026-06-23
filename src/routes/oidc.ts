// Standard OIDC discovery + JWKS endpoints, so GCP Workload Identity Federation
// can verify the tokens this Worker self-issues. This is the entire "identity
// provider" — no external service involved, just two static JSON responses.
import { Hono } from "hono";
import { OIDC_PUBLIC_JWK } from "../services/oidc-jwks";

const oidc = new Hono<{ Bindings: Env }>();

oidc.get("/.well-known/openid-configuration", (c) => {
  const issuer = new URL(c.req.url).origin;
  return c.json({
    issuer,
    jwks_uri: `${issuer}/.well-known/jwks.json`,
    response_types_supported: ["id_token"],
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: ["RS256"],
  });
});

oidc.get("/.well-known/jwks.json", (c) => {
  return c.json({ keys: [OIDC_PUBLIC_JWK] });
});

export default oidc;
