import { sql } from "bun";
import {
	ENSEMBLE_GROUP_SELECT_COLUMNS,
	type EnsembleGroupRow,
	type EnsembleRosterMemberRow,
	mapEnsembleGroupRow,
	mapEnsembleMemberAgeSnapshot,
	type SqlRunner,
} from "./postgres-ensemble-registration-mappers.js";
import type {
	EnsembleGroupRecord,
	EnsembleGroupWithRoster,
	EnsembleMemberRole,
	EnsembleSchedulingGroupHandoff,
	ListEnsembleRosterOptions,
	ReadyEnsembleSchedulingGroup,
} from "./types.js";

export async function queryEnsembleGroupById(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	ensembleGroupId: string,
): Promise<EnsembleGroupRecord | null> {
	const rows = (await runner.unsafe(
		`SELECT ${ENSEMBLE_GROUP_SELECT_COLUMNS}
		 FROM ${schema}.ensemble_groups
		 WHERE organization_id = $1 AND id = $2
		 LIMIT 1`,
		[organizationId, ensembleGroupId],
	)) as EnsembleGroupRow[];
	return rows[0] ? mapEnsembleGroupRow(rows[0]) : null;
}

export async function queryEnsembleGroupByRegistrationId(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	classRegistrationId: string,
): Promise<EnsembleGroupRecord | null> {
	const rows = (await runner.unsafe(
		`SELECT ${ENSEMBLE_GROUP_SELECT_COLUMNS}
		 FROM ${schema}.ensemble_groups
		 WHERE organization_id = $1 AND class_registration_id = $2
		 LIMIT 1`,
		[organizationId, classRegistrationId],
	)) as EnsembleGroupRow[];
	return rows[0] ? mapEnsembleGroupRow(rows[0]) : null;
}

export async function queryActiveEnsembleGroupByJoinCode(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	festivalId: string,
	joinCode: string,
): Promise<EnsembleGroupRecord | null> {
	const rows = (await runner.unsafe(
		`SELECT ${ENSEMBLE_GROUP_SELECT_COLUMNS}
		 FROM ${schema}.ensemble_groups
		 WHERE organization_id = $1
		   AND festival_id = $2
		   AND join_code = $3
		   AND join_code_active = TRUE
		 LIMIT 1`,
		[organizationId, festivalId, joinCode],
	)) as EnsembleGroupRow[];
	return rows[0] ? mapEnsembleGroupRow(rows[0]) : null;
}

export async function queryEnsembleRoster(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	ensembleGroupId: string,
	options?: ListEnsembleRosterOptions,
): Promise<EnsembleGroupWithRoster | null> {
	const group = await queryEnsembleGroupById(
		runner,
		schema,
		organizationId,
		ensembleGroupId,
	);
	if (!group) return null;
	const includeRemoved = options?.includeRemoved ?? false;
	const memberRows = (await runner.unsafe(
		`SELECT m.id, m.organization_id, m.festival_id, m.ensemble_group_id,
		        m.parent_customer_id, m.child_id, m.role, m.status, m.joined_at,
		        m.removed_at, m.removed_by_actor_type, m.removed_by_actor_id,
		        c.display_name AS child_display_name,
		        snap.age,
		        snap.id AS age_snapshot_id
		 FROM ${schema}.ensemble_group_members m
		 INNER JOIN ${schema}.festival_children c
		   ON c.id = m.child_id
		  AND c.organization_id = m.organization_id
		 LEFT JOIN LATERAL (
		   SELECT s.id, s.age
		   FROM ${schema}.festival_child_age_snapshots s
		   WHERE s.organization_id = m.organization_id
		     AND s.child_id = m.child_id
		     AND s.superseded_at IS NULL
		   ORDER BY s.created_at DESC, s.id DESC
		   LIMIT 1
		 ) snap ON TRUE
		 WHERE m.organization_id = $1
		   AND m.ensemble_group_id = $2
		   AND ($3::boolean = TRUE OR m.status = 'active')
		 ORDER BY (m.role = 'primary') DESC, m.joined_at ASC, m.id ASC`,
		[organizationId, ensembleGroupId, includeRemoved],
	)) as EnsembleRosterMemberRow[];
	return {
		group,
		members: memberRows.map(mapEnsembleMemberAgeSnapshot),
	};
}

interface SchedulingGroupMemberRow {
	class_registration_id: string;
	festival_class_id: string;
	ensemble_group_id: string;
	performing_group_name: string;
	member_id: string | null;
	parent_customer_id: string | null;
	child_id: string | null;
	role: string | null;
	joined_at: string | Date | null;
}

function groupSchedulingRows(
	rows: SchedulingGroupMemberRow[],
): ReadyEnsembleSchedulingGroup[] {
	const byGroup = new Map<string, ReadyEnsembleSchedulingGroup>();
	for (const row of rows) {
		let entry = byGroup.get(row.ensemble_group_id);
		if (!entry) {
			entry = {
				classRegistrationId: row.class_registration_id,
				festivalClassId: row.festival_class_id,
				ensembleGroup: {
					ensembleGroupId: row.ensemble_group_id,
					performingGroupName: row.performing_group_name,
					members: [],
				},
			};
			byGroup.set(row.ensemble_group_id, entry);
		}
		if (
			row.member_id &&
			row.parent_customer_id &&
			row.child_id &&
			row.role &&
			row.joined_at
		) {
			entry.ensembleGroup.members.push({
				memberId: row.member_id,
				parentCustomerId: row.parent_customer_id,
				childId: row.child_id,
				role: row.role as EnsembleMemberRole,
				joinedAt:
					row.joined_at instanceof Date
						? row.joined_at.toISOString()
						: String(row.joined_at),
			});
		}
	}
	return [...byGroup.values()];
}

export async function queryReadyEnsembleSchedulingGroups(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	festivalId: string,
	festivalClassId?: string,
): Promise<ReadyEnsembleSchedulingGroup[]> {
	const rows = (await runner.unsafe(
		`SELECT g.class_registration_id,
		        r.festival_class_id,
		        g.id AS ensemble_group_id,
		        g.performing_group_name,
		        m.id AS member_id,
		        m.parent_customer_id,
		        m.child_id,
		        m.role,
		        m.joined_at
		 FROM ${schema}.ensemble_groups g
		 INNER JOIN ${schema}.class_registrations r
		   ON r.id = g.class_registration_id
		  AND r.organization_id = g.organization_id
		 LEFT JOIN ${schema}.ensemble_group_members m
		   ON m.ensemble_group_id = g.id
		  AND m.organization_id = g.organization_id
		  AND m.status = 'active'
		 WHERE g.organization_id = $1
		   AND g.festival_id = $2
		   AND ($3::text IS NULL OR r.festival_class_id = $3)
		   AND r.state = 'registered'
		 ORDER BY r.registered_at ASC, g.id ASC, (m.role = 'primary') DESC, m.joined_at ASC, m.id ASC`,
		[organizationId, festivalId, festivalClassId ?? null],
	)) as SchedulingGroupMemberRow[];
	return groupSchedulingRows(rows);
}

export async function querySchedulingGroupsByRegistrationIds(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	classRegistrationIds: readonly string[],
): Promise<Map<string, EnsembleSchedulingGroupHandoff>> {
	if (classRegistrationIds.length === 0) return new Map();
	const rows = (await runner.unsafe(
		`SELECT g.class_registration_id,
		        ''::text AS festival_class_id,
		        g.id AS ensemble_group_id,
		        g.performing_group_name,
		        m.id AS member_id,
		        m.parent_customer_id,
		        m.child_id,
		        m.role,
		        m.joined_at
		 FROM ${schema}.ensemble_groups g
		 LEFT JOIN ${schema}.ensemble_group_members m
		   ON m.ensemble_group_id = g.id
		  AND m.organization_id = g.organization_id
		  AND m.status = 'active'
		 WHERE g.organization_id = $1
		   AND g.class_registration_id = ANY($2::text[])
		 ORDER BY g.id ASC, (m.role = 'primary') DESC, m.joined_at ASC, m.id ASC`,
		[organizationId, sql.array([...classRegistrationIds], "text")],
	)) as SchedulingGroupMemberRow[];
	const grouped = groupSchedulingRows(rows);
	return new Map(
		grouped.map((entry) => [entry.classRegistrationId, entry.ensembleGroup]),
	);
}

async function queryRostersForGroups(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	groups: readonly EnsembleGroupRecord[],
): Promise<EnsembleGroupWithRoster[]> {
	if (groups.length === 0) return [];
	const groupIds = groups.map((g) => g.id);
	const memberRows = (await runner.unsafe(
		`SELECT m.id, m.organization_id, m.festival_id, m.ensemble_group_id,
		        m.parent_customer_id, m.child_id, m.role, m.status, m.joined_at,
		        m.removed_at, m.removed_by_actor_type, m.removed_by_actor_id,
		        c.display_name AS child_display_name,
		        snap.age,
		        snap.id AS age_snapshot_id
		 FROM ${schema}.ensemble_group_members m
		 INNER JOIN ${schema}.festival_children c
		   ON c.id = m.child_id
		  AND c.organization_id = m.organization_id
		 LEFT JOIN LATERAL (
		   SELECT s.id, s.age
		   FROM ${schema}.festival_child_age_snapshots s
		   WHERE s.organization_id = m.organization_id
		     AND s.child_id = m.child_id
		     AND s.superseded_at IS NULL
		   ORDER BY s.created_at DESC, s.id DESC
		   LIMIT 1
		 ) snap ON TRUE
		 WHERE m.organization_id = $1
		   AND m.ensemble_group_id = ANY($2::text[])
		   AND m.status = 'active'
		 ORDER BY (m.role = 'primary') DESC, m.joined_at ASC, m.id ASC`,
		[organizationId, sql.array(groupIds, "text")],
	)) as EnsembleRosterMemberRow[];
	const membersByGroup = new Map<
		string,
		ReturnType<typeof mapEnsembleMemberAgeSnapshot>[]
	>();
	for (const row of memberRows) {
		const list = membersByGroup.get(row.ensemble_group_id) ?? [];
		list.push(mapEnsembleMemberAgeSnapshot(row));
		membersByGroup.set(row.ensemble_group_id, list);
	}
	return groups.map((group) => ({
		group,
		members: membersByGroup.get(group.id) ?? [],
	}));
}

export async function queryEnsembleGroupsByCustomer(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	festivalId: string,
	parentCustomerId: string,
): Promise<EnsembleGroupWithRoster[]> {
	const groupRows = (await runner.unsafe(
		`SELECT DISTINCT g.id, g.organization_id, g.festival_id, g.class_registration_id,
		        g.performing_group_name, g.join_code, g.join_code_active,
		        g.join_code_closed_at, g.created_at, g.updated_at
		 FROM ${schema}.ensemble_groups g
		 INNER JOIN ${schema}.class_registrations r
		   ON r.id = g.class_registration_id
		  AND r.organization_id = g.organization_id
		 WHERE g.organization_id = $1
		   AND g.festival_id = $2
		   AND (
		     r.parent_customer_id = $3
		     OR EXISTS (
		       SELECT 1
		       FROM ${schema}.ensemble_group_members m
		       WHERE m.organization_id = g.organization_id
		         AND m.ensemble_group_id = g.id
		         AND m.parent_customer_id = $3
		         AND m.status = 'active'
		     )
		   )
		 ORDER BY g.created_at DESC, g.id ASC`,
		[organizationId, festivalId, parentCustomerId],
	)) as EnsembleGroupRow[];
	return queryRostersForGroups(
		runner,
		schema,
		organizationId,
		groupRows.map(mapEnsembleGroupRow),
	);
}

export async function queryEnsembleGroupsByFestival(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	festivalId: string,
): Promise<EnsembleGroupWithRoster[]> {
	const groupRows = (await runner.unsafe(
		`SELECT ${ENSEMBLE_GROUP_SELECT_COLUMNS}
		 FROM ${schema}.ensemble_groups
		 WHERE organization_id = $1 AND festival_id = $2
		 ORDER BY created_at ASC, id ASC`,
		[organizationId, festivalId],
	)) as EnsembleGroupRow[];
	return queryRostersForGroups(
		runner,
		schema,
		organizationId,
		groupRows.map(mapEnsembleGroupRow),
	);
}
