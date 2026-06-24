-- Supports the real two-step onboarding flow: a lightweight initial apply
-- (name/email/zip) followed by a tokenized link to a fuller onboarding form
-- (the field set the legacy system collected via its ADP intake endpoint).
ALTER TABLE agent_requests ADD COLUMN onboarding_token TEXT;
ALTER TABLE agent_requests ADD COLUMN payload TEXT;

CREATE UNIQUE INDEX idx_agent_requests_onboarding_token
  ON agent_requests(onboarding_token)
  WHERE onboarding_token IS NOT NULL;
