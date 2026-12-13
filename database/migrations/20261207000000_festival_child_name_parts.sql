BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE orgs.festival_children ADD COLUMN IF NOT EXISTS name_parts JSONB;

COMMIT;
