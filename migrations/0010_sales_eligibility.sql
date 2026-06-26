-- Tracks whether a sale is currently commission-eligible (status check +
-- cutoff date both passed, matching the real engine's "Pending vs Active"
-- gate). A Pending sale is tracked but pays nothing until it flips to
-- eligible in a later fetch, at which point it's classified as "changed"
-- and re-fed to the engine for payment.
ALTER TABLE sales_history ADD COLUMN is_eligible INTEGER NOT NULL DEFAULT 1;
