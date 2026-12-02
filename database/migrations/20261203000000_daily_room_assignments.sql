BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS orgs.scheduling_adjudicators (
    organization_id TEXT NOT NULL,
    festival_id TEXT NOT NULL,
    id TEXT NOT NULL,
    name TEXT NOT NULL CHECK (length(btrim(name)) > 0),
    qualified_class_ids JSONB NOT NULL CHECK (jsonb_array_length(qualified_class_ids) > 0),
    PRIMARY KEY (organization_id, festival_id, id),
    FOREIGN KEY (festival_id, organization_id) REFERENCES orgs.festivals (id, organization_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS orgs.daily_room_assignments (
    organization_id TEXT NOT NULL,
    festival_id TEXT NOT NULL,
    room_id TEXT NOT NULL,
    assignment_date DATE NOT NULL,
    adjudicator_id TEXT NOT NULL,
    class_ids JSONB NOT NULL CHECK (jsonb_array_length(class_ids) > 0),
    PRIMARY KEY (organization_id, festival_id, room_id, assignment_date),
    CONSTRAINT daily_room_assignments_adjudicator_date_key UNIQUE (organization_id, festival_id, adjudicator_id, assignment_date),
    FOREIGN KEY (room_id, festival_id, organization_id) REFERENCES orgs.rooms (id, festival_id, organization_id) ON DELETE CASCADE,
    FOREIGN KEY (organization_id, festival_id, adjudicator_id) REFERENCES orgs.scheduling_adjudicators (organization_id, festival_id, id) ON DELETE CASCADE
);

COMMIT;
