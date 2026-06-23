// Public half of the Worker's self-issued OIDC signing key. Safe to commit —
// only the matching private key (stored as the OIDC_PRIVATE_KEY Wrangler
// secret) can mint tokens; this is what GCP Workload Identity Federation
// fetches to verify them. No GCP service account key is involved anywhere
// in this flow, which is why it isn't subject to the org's key-creation policy.
export const OIDC_PUBLIC_JWK = {
  kty: "RSA",
  n: "1dNN04N-K5S46QkBUpODeC2D6xi2H9ri-lbkqJB9K_WDHmeWC65bownxRB6cyINRb4UhB6JuhkmAdBUicTeBsgdKiapnrWxINwkxlYu_qzvQfor-XgW1g6XvcbBV0vhlfADHHpNuWEcRmmfiBvga3yZxGWUyS989Itg7fHLJki1zEr5Ybn9YhACifIAG0zPMaPhwbMukHGL2c8iWIjzCIxBKlOuQ0TXPITowS2oLWjlJwNlIJ5x0EGGBeh_d5xQlRz7I02vGZLfQXcfxKiev2bU1zdB8J2udhe96PXhOCqQlX66ylq0A79oTFvwIVAhSNXjkFni5bnwDz4iDbk9rAQ",
  e: "AQAB",
  kid: "6141895baea21684",
  use: "sig",
  alg: "RS256",
} as const;

export const OIDC_KID = OIDC_PUBLIC_JWK.kid;
