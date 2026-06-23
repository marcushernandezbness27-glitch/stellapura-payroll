-- Matches the externalAgentId values in src/integrations/crm-source.ts's stub data.
INSERT INTO agents (external_agent_id, name, email, role, holdback_cents, onboarded) VALUES
  ('10001', 'Juan Martinez', 'juan.martinez@example.com', 'senior_associate', 0, 1),
  ('10002', 'Rosa Lopez', 'rosa.lopez@example.com', 'jr_associate', 0, 1),
  ('10003', 'Tien Nguyen', 'tien.nguyen@example.com', 'managing_partner', 0, 1),
  ('10004', 'Amara Okafor', 'amara.okafor@example.com', 'trainee', 0, 1);
