import { randomUUID } from "node:crypto";
import { AppError, ENSEMBLE_JOIN_CODE_REGEX } from "@festival/common";
import {
	ENSEMBLE_GROUP_SELECT_COLUMNS,
	ENSEMBLE_MEMBER_SELECT_COLUMNS,
	type EnsembleGroupMemberRow,
	type EnsembleGroupRow,
	generateRandomJoinCode,
	isPgErrorCode,
	mapEnsembleGroupMemberRow,
	mapEnsembleGroupRow,
	type SqlRunner,
} from "./postgres-ensemble-registration-mappers.js";
import { queryEnsembleRoster } from "./postgres-ensemble-registration-read-queries.js";
import type {
	AddEnsembleMemberInput,
	ClassRegistrationActorType,
	CreateEnsembleGroupInput,
	EnsembleGroupMemberRecord,
	EnsembleGroupRecord,
	EnsembleGroupWithRoster,
	RemoveEnsembleMemberInput,
	UpdateEnsembleGroupNameInput,
} from "./types.js";

const MAX_JOIN_CODE_ATTEMPTS = 12;

function requireNonEmptyGroupName(name: string): string {
	const trimmed = name.trim();
	if (!trimmed) {
		throw new AppError("Performing group name is required.", 400);
	}
	return trimmed;
}

export async function createEnsembleGroupTx(
	tx: SqlRunner,
	schema: string,
	input: CreateEnsembleGroupInput,
	joinCodeGenerator: () => string = generateRandomJoinCode,
): Promise<EnsembleGroupWithRoster> {
	const groupName = requireNonEmptyGroupName(input.performingGroupName);
	const regRows = (await tx.unsafe(
		`SELECT id, festival_id, parent_customer_id, child_id, state
		 FROM ${schema}.class_registrations
		 WHERE organization_id = $1 AND id = $2
		 FOR UPDATE`,
		[input.organizationId, input.classRegistrationId],
	)) as Array<{
		id: string;
		festival_id: string;
		parent_customer_id: string;
		child_id: string;
		state: string;
	}>;
	const registration = regRows[0];
	if (!registration || registration.festival_id !== input.festivalId) {
		throw new AppError("Class registration not found.", 404);
	}
	if (
		registration.parent_customer_id !== input.primaryParentCustomerId ||
		registration.child_id !== input.primaryChildId
	) {
		throw new AppError(
			"Primary performer must match the class registration owner.",
			400,
		);
	}
	if (
		registration.state === "discarded" ||
		registration.state === "withdrawn"
	) {
		throw new AppError(
			`Cannot create an ensemble group for a ${registration.state} registration.`,
			409,
		);
	}

	const existingGroupRows = (await tx.unsafe(
		`SELECT id
		 FROM ${schema}.ensemble_groups
		 WHERE organization_id = $1 AND class_registration_id = $2
		 LIMIT 1`,
		[input.organizationId, input.classRegistrationId],
	)) as Array<{ id: string }>;
	if (existingGroupRows[0]) {
		throw new AppError(
			"An ensemble group already exists for this class registration.",
			409,
		);
	}

	const groupId = randomUUID();
	let insertedGroup: EnsembleGroupRow | undefined;
	for (let attempt = 0; attempt < MAX_JOIN_CODE_ATTEMPTS; attempt += 1) {
		const candidateCode = joinCodeGenerator();
		if (!ENSEMBLE_JOIN_CODE_REGEX.test(candidateCode)) {
			throw new AppError("Generated join code must be 6 digits.", 500);
		}
		try {
			const rows = (await tx.unsafe(
				`INSERT INTO ${schema}.ensemble_groups (
					id, organization_id, festival_id, class_registration_id,
					performing_group_name, join_code, join_code_active
				) VALUES ($1, $2, $3, $4, $5, $6, TRUE)
				ON CONFLICT (organization_id, festival_id, join_code)
				WHERE (join_code_active = TRUE)
				DO NOTHING
				RETURNING ${ENSEMBLE_GROUP_SELECT_COLUMNS}`,
				[
					groupId,
					input.organizationId,
					input.festivalId,
					input.classRegistrationId,
					groupName,
					candidateCode,
				],
			)) as EnsembleGroupRow[];
			if (rows[0]) {
				insertedGroup = rows[0];
				break;
			}
		} catch (error) {
			if (
				isPgErrorCode(
					error,
					"23505",
					"ensemble_groups_class_registration_id_key",
				)
			) {
				throw new AppError(
					"An ensemble group already exists for this class registration.",
					409,
				);
			}
			throw error;
		}
	}
	if (!insertedGroup) {
		throw new AppError("Unable to allocate a unique ensemble join code.", 503);
	}

	await tx.unsafe(
		`INSERT INTO ${schema}.ensemble_group_members (
			id, organization_id, festival_id, ensemble_group_id,
			parent_customer_id, child_id, role, status
		) VALUES ($1, $2, $3, $4, $5, $6, 'primary', 'active')`,
		[
			randomUUID(),
			input.organizationId,
			input.festivalId,
			insertedGroup.id,
			input.primaryParentCustomerId,
			input.primaryChildId,
		],
	);

	const roster = await queryEnsembleRoster(
		tx,
		schema,
		input.organizationId,
		insertedGroup.id,
	);
	if (!roster) throw new Error("Unable to load created ensemble roster.");
	return roster;
}

export async function updateEnsembleGroupNameTx(
	tx: SqlRunner,
	schema: string,
	input: UpdateEnsembleGroupNameInput,
): Promise<EnsembleGroupRecord> {
	const groupName = requireNonEmptyGroupName(input.performingGroupName);
	const rows = (await tx.unsafe(
		`UPDATE ${schema}.ensemble_groups
		 SET performing_group_name = $3, updated_at = NOW()
		 WHERE organization_id = $1 AND id = $2
		 RETURNING ${ENSEMBLE_GROUP_SELECT_COLUMNS}`,
		[input.organizationId, input.ensembleGroupId, groupName],
	)) as EnsembleGroupRow[];
	if (!rows[0]) throw new AppError("Ensemble group not found.", 404);
	return mapEnsembleGroupRow(rows[0]);
}

export async function addEnsembleMemberTx(
	tx: SqlRunner,
	schema: string,
	input: AddEnsembleMemberInput,
): Promise<EnsembleGroupMemberRecord> {
	if (!ENSEMBLE_JOIN_CODE_REGEX.test(input.joinCode)) {
		throw new AppError("Join code must be a 6-digit code.", 400);
	}
	const groupRows = (await tx.unsafe(
		`SELECT g.id, g.class_registration_id, c.maximum_performers
		 FROM ${schema}.ensemble_groups g
		 INNER JOIN ${schema}.class_registrations r
		   ON r.id = g.class_registration_id
		  AND r.organization_id = g.organization_id
		 INNER JOIN ${schema}.festival_class_configurations c
		   ON c.id = r.festival_class_id
		  AND c.organization_id = r.organization_id
		 WHERE g.organization_id = $1
		   AND g.festival_id = $2
		   AND g.join_code = $3
		   AND g.join_code_active = TRUE
		 FOR UPDATE OF g`,
		[input.organizationId, input.festivalId, input.joinCode],
	)) as Array<{
		id: string;
		class_registration_id: string;
		maximum_performers: number | string;
	}>;
	const targetGroup = groupRows[0];
	if (!targetGroup) {
		throw new AppError("Active ensemble join code not found.", 404);
	}

	const countRows = (await tx.unsafe(
		`SELECT COUNT(*)::integer AS active_count
		 FROM ${schema}.ensemble_group_members
		 WHERE organization_id = $1
		   AND ensemble_group_id = $2
		   AND status = 'active'`,
		[input.organizationId, targetGroup.id],
	)) as Array<{ active_count: number | string }>;
	const activeCount = Number(countRows[0]?.active_count ?? 0);
	const maximumPerformers = Number(targetGroup.maximum_performers);
	if (activeCount >= maximumPerformers) {
		throw new AppError(
			`Ensemble group has reached the maximum of ${maximumPerformers} performers.`,
			409,
		);
	}

	try {
		const inserted = (await tx.unsafe(
			`INSERT INTO ${schema}.ensemble_group_members (
				id, organization_id, festival_id, ensemble_group_id,
				parent_customer_id, child_id, role, status
			) VALUES ($1, $2, $3, $4, $5, $6, 'member', 'active')
			RETURNING ${ENSEMBLE_MEMBER_SELECT_COLUMNS}`,
			[
				randomUUID(),
				input.organizationId,
				input.festivalId,
				targetGroup.id,
				input.parentCustomerId,
				input.childId,
			],
		)) as EnsembleGroupMemberRow[];
		if (!inserted[0]) throw new Error("Unable to add ensemble group member.");
		return mapEnsembleGroupMemberRow(inserted[0]);
	} catch (error) {
		if (
			isPgErrorCode(error, "23505", "idx_ensemble_group_members_active_child")
		) {
			throw new AppError(
				"Performer is already an active member of this ensemble group.",
				409,
			);
		}
		if (isPgErrorCode(error, "23503")) {
			throw new AppError("Performer or parent customer not found.", 404);
		}
		throw error;
	}
}

export async function removeEnsembleMemberTx(
	tx: SqlRunner,
	schema: string,
	input: RemoveEnsembleMemberInput,
): Promise<EnsembleGroupMemberRecord> {
	const existing = (await tx.unsafe(
		`SELECT ${ENSEMBLE_MEMBER_SELECT_COLUMNS}
		 FROM ${schema}.ensemble_group_members
		 WHERE organization_id = $1
		   AND ensemble_group_id = $2
		   AND id = $3
		 FOR UPDATE`,
		[input.organizationId, input.ensembleGroupId, input.memberId],
	)) as EnsembleGroupMemberRow[];
	const current = existing[0];
	if (!current) {
		throw new AppError("Ensemble group member not found.", 404);
	}
	if (current.role === "primary") {
		throw new AppError(
			"Cannot remove the primary performer from an ensemble group.",
			409,
		);
	}
	if (current.status === "removed") {
		return mapEnsembleGroupMemberRow(current);
	}
	const updated = (await tx.unsafe(
		`UPDATE ${schema}.ensemble_group_members
		 SET status = 'removed',
		     removed_at = NOW(),
		     removed_by_actor_type = $4,
		     removed_by_actor_id = $5
		 WHERE organization_id = $1 AND id = $2 AND ensemble_group_id = $3
		 RETURNING ${ENSEMBLE_MEMBER_SELECT_COLUMNS}`,
		[
			input.organizationId,
			input.memberId,
			input.ensembleGroupId,
			input.actorType,
			input.actorId,
		],
	)) as EnsembleGroupMemberRow[];
	if (!updated[0]) throw new Error("Unable to remove ensemble group member.");
	return mapEnsembleGroupMemberRow(updated[0]);
}

export async function closeEnsembleJoinCodeTx(
	tx: SqlRunner,
	schema: string,
	organizationId: string,
	ensembleGroupId: string,
): Promise<EnsembleGroupRecord> {
	const rows = (await tx.unsafe(
		`UPDATE ${schema}.ensemble_groups
		 SET join_code_active = FALSE,
		     join_code_closed_at = COALESCE(join_code_closed_at, NOW()),
		     updated_at = NOW()
		 WHERE organization_id = $1 AND id = $2
		 RETURNING ${ENSEMBLE_GROUP_SELECT_COLUMNS}`,
		[organizationId, ensembleGroupId],
	)) as EnsembleGroupRow[];
	if (!rows[0]) throw new AppError("Ensemble group not found.", 404);
	return mapEnsembleGroupRow(rows[0]);
}

export async function closeEnsembleJoinCodeByRegistrationTx(
	tx: SqlRunner,
	schema: string,
	organizationId: string,
	classRegistrationId: string,
): Promise<void> {
	await tx.unsafe(
		`UPDATE ${schema}.ensemble_groups
		 SET join_code_active = FALSE,
		     join_code_closed_at = COALESCE(join_code_closed_at, NOW()),
		     updated_at = NOW()
		 WHERE organization_id = $1
		   AND class_registration_id = $2
		   AND join_code_active = TRUE`,
		[organizationId, classRegistrationId],
	);
}

export async function discardEnsembleGroupByRegistrationTx(
	tx: SqlRunner,
	schema: string,
	input: {
		organizationId: string;
		classRegistrationId: string;
		actorType: ClassRegistrationActorType;
		actorId: string;
	},
): Promise<void> {
	await closeEnsembleJoinCodeByRegistrationTx(
		tx,
		schema,
		input.organizationId,
		input.classRegistrationId,
	);
	await tx.unsafe(
		`UPDATE ${schema}.ensemble_group_members m
		 SET status = 'removed',
		     removed_at = COALESCE(m.removed_at, NOW()),
		     removed_by_actor_type = COALESCE(m.removed_by_actor_type, $3),
		     removed_by_actor_id = COALESCE(m.removed_by_actor_id, $4)
		 FROM ${schema}.ensemble_groups g
		 WHERE m.organization_id = $1
		   AND g.organization_id = $1
		   AND g.class_registration_id = $2
		   AND m.ensemble_group_id = g.id
		   AND m.status = 'active'`,
		[
			input.organizationId,
			input.classRegistrationId,
			input.actorType,
			input.actorId,
		],
	);
}
