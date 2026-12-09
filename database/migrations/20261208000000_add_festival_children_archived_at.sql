BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SELECT pg_advisory_xact_lock(hashtextextended('orgs', 0));

ALTER TABLE orgs.festival_children
    ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ NULL;

DROP INDEX IF EXISTS orgs.idx_festival_children_parent_name;

CREATE UNIQUE INDEX IF NOT EXISTS idx_festival_children_parent_name
    ON orgs.festival_children (organization_id, parent_customer_id, LOWER(display_name))
    WHERE archived_at IS NULL;

COMMIT;
