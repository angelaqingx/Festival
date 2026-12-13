BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE orgs.festival_class_configurations
	ADD COLUMN IF NOT EXISTS minimum_performers INTEGER NOT NULL DEFAULT 3,
	ADD COLUMN IF NOT EXISTS maximum_performers INTEGER NOT NULL DEFAULT 6;

DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM pg_constraint
		WHERE conrelid = 'orgs.festival_class_configurations'::regclass
		  AND conname = 'festival_class_configurations_performers_check'
	) THEN
		ALTER TABLE orgs.festival_class_configurations
			ADD CONSTRAINT festival_class_configurations_performers_check
			CHECK (minimum_performers >= 2 AND maximum_performers >= minimum_performers);
	END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS orgs.ensemble_groups (
	id TEXT NOT NULL PRIMARY KEY,
	organization_id TEXT NOT NULL,
	festival_id TEXT NOT NULL,
	class_registration_id TEXT NOT NULL,
	performing_group_name TEXT NOT NULL CHECK (length(btrim(performing_group_name)) > 0),
	join_code TEXT NOT NULL CHECK (join_code ~ '^[0-9]{6}$'),
	join_code_active BOOLEAN NOT NULL DEFAULT TRUE,
	join_code_closed_at TIMESTAMPTZ NULL,
	created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	CHECK ((join_code_active = TRUE AND join_code_closed_at IS NULL) OR (join_code_active = FALSE)),
	UNIQUE (id, organization_id),
	UNIQUE (id, organization_id, festival_id),
	UNIQUE (class_registration_id),
	FOREIGN KEY (organization_id) REFERENCES orgs.organizations (id) ON DELETE CASCADE,
	FOREIGN KEY (festival_id, organization_id) REFERENCES orgs.festivals (id, organization_id) ON DELETE CASCADE,
	FOREIGN KEY (class_registration_id, organization_id) REFERENCES orgs.class_registrations (id, organization_id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ensemble_groups_active_code
	ON orgs.ensemble_groups (organization_id, festival_id, join_code)
	WHERE (join_code_active = TRUE);

CREATE INDEX IF NOT EXISTS idx_ensemble_groups_festival
	ON orgs.ensemble_groups (organization_id, festival_id);

CREATE TABLE IF NOT EXISTS orgs.ensemble_group_members (
	id TEXT NOT NULL PRIMARY KEY,
	organization_id TEXT NOT NULL,
	festival_id TEXT NOT NULL,
	ensemble_group_id TEXT NOT NULL,
	parent_customer_id TEXT NOT NULL,
	child_id TEXT NOT NULL,
	role TEXT NOT NULL CHECK (role = ANY (ARRAY['primary'::text, 'member'::text])),
	status TEXT NOT NULL DEFAULT 'active' CHECK (status = ANY (ARRAY['active'::text, 'removed'::text])),
	joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
	removed_at TIMESTAMPTZ NULL,
	removed_by_actor_type TEXT NULL CHECK (removed_by_actor_type IS NULL OR removed_by_actor_type = ANY (ARRAY['parent'::text, 'admin'::text, 'system'::text])),
	removed_by_actor_id TEXT NULL,
	UNIQUE (id, organization_id),
	FOREIGN KEY (organization_id) REFERENCES orgs.organizations (id) ON DELETE CASCADE,
	FOREIGN KEY (festival_id, organization_id) REFERENCES orgs.festivals (id, organization_id) ON DELETE CASCADE,
	FOREIGN KEY (ensemble_group_id, organization_id, festival_id) REFERENCES orgs.ensemble_groups (id, organization_id, festival_id) ON DELETE CASCADE,
	FOREIGN KEY (parent_customer_id, organization_id) REFERENCES orgs.festival_customers (id, organization_id) ON DELETE CASCADE,
	FOREIGN KEY (child_id, organization_id, parent_customer_id) REFERENCES orgs.festival_children (id, organization_id, parent_customer_id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ensemble_group_members_active_child
	ON orgs.ensemble_group_members (organization_id, ensemble_group_id, child_id)
	WHERE (status = 'active'::text);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ensemble_group_members_active_primary
	ON orgs.ensemble_group_members (organization_id, ensemble_group_id)
	WHERE (role = 'primary'::text AND status = 'active'::text);

CREATE INDEX IF NOT EXISTS idx_ensemble_group_members_parent
	ON orgs.ensemble_group_members (organization_id, festival_id, parent_customer_id)
	WHERE (status = 'active'::text);

CREATE INDEX IF NOT EXISTS idx_ensemble_group_members_child
	ON orgs.ensemble_group_members (organization_id, festival_id, child_id)
	WHERE (status = 'active'::text);

COMMIT;
