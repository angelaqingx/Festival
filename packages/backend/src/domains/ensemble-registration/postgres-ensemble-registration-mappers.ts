import { randomInt } from "node:crypto";
import type { sql } from "bun";
import type {
	ClassRegistrationActorType,
	EnsembleGroupMemberRecord,
	EnsembleGroupRecord,
	EnsembleMemberAgeSnapshot,
	EnsembleMemberRole,
	EnsembleMemberStatus,
} from "./types.js";

export type SqlRunner = Pick<typeof sql, "unsafe">;

export interface EnsembleGroupRow {
	id: string;
	organization_id: string;
	festival_id: string;
	class_registration_id: string;
	performing_group_name: string;
	join_code: string;
	join_code_active: boolean;
	join_code_closed_at: string | Date | null;
	created_at: string | Date;
	updated_at: string | Date;
}

export interface EnsembleGroupMemberRow {
	id: string;
	organization_id: string;
	festival_id: string;
	ensemble_group_id: string;
	parent_customer_id: string;
	child_id: string;
	role: string;
	status: string;
	joined_at: string | Date;
	removed_at: string | Date | null;
	removed_by_actor_type: string | null;
	removed_by_actor_id: string | null;
}

export interface EnsembleRosterMemberRow extends EnsembleGroupMemberRow {
	child_display_name: string;
	age: number | string | null;
	age_snapshot_id: string | null;
}

export const ENSEMBLE_GROUP_SELECT_COLUMNS = `id, organization_id, festival_id, class_registration_id,
	performing_group_name, join_code, join_code_active, join_code_closed_at, created_at, updated_at`;

export const ENSEMBLE_MEMBER_SELECT_COLUMNS = `id, organization_id, festival_id, ensemble_group_id,
	parent_customer_id, child_id, role, status, joined_at, removed_at,
	removed_by_actor_type, removed_by_actor_id`;

function toIso(value: string | Date): string {
	return value instanceof Date ? value.toISOString() : String(value);
}

function toIsoOrNull(value: string | Date | null): string | null {
	if (value === null || value === undefined) return null;
	return toIso(value);
}

export function mapEnsembleGroupRow(
	row: EnsembleGroupRow,
): EnsembleGroupRecord {
	return {
		id: row.id,
		organizationId: row.organization_id,
		festivalId: row.festival_id,
		classRegistrationId: row.class_registration_id,
		performingGroupName: row.performing_group_name,
		joinCode: row.join_code,
		joinCodeActive: Boolean(row.join_code_active),
		joinCodeClosedAt: toIsoOrNull(row.join_code_closed_at),
		createdAt: toIso(row.created_at),
		updatedAt: toIso(row.updated_at),
	};
}

export function mapEnsembleGroupMemberRow(
	row: EnsembleGroupMemberRow,
): EnsembleGroupMemberRecord {
	return {
		id: row.id,
		organizationId: row.organization_id,
		festivalId: row.festival_id,
		ensembleGroupId: row.ensemble_group_id,
		parentCustomerId: row.parent_customer_id,
		childId: row.child_id,
		role: row.role as EnsembleMemberRole,
		status: row.status as EnsembleMemberStatus,
		joinedAt: toIso(row.joined_at),
		removedAt: toIsoOrNull(row.removed_at),
		removedByActorType:
			(row.removed_by_actor_type as ClassRegistrationActorType | null) ?? null,
		removedByActorId: row.removed_by_actor_id,
	};
}

export function mapEnsembleMemberAgeSnapshot(
	row: EnsembleRosterMemberRow,
): EnsembleMemberAgeSnapshot {
	return {
		member: mapEnsembleGroupMemberRow(row),
		childDisplayName: row.child_display_name,
		age: row.age === null || row.age === undefined ? null : Number(row.age),
		ageSnapshotId: row.age_snapshot_id,
	};
}

export function generateRandomJoinCode(): string {
	return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

export function isPgErrorCode(
	error: unknown,
	code: string,
	constraintName?: string,
): boolean {
	if (!error || typeof error !== "object") return false;
	const candidate = error as {
		code?: unknown;
		errno?: unknown;
		constraint?: unknown;
		message?: unknown;
	};
	if (candidate.code !== code && candidate.errno !== code) return false;
	if (!constraintName) return true;
	return (
		candidate.constraint === constraintName ||
		String(candidate.message ?? "").includes(constraintName)
	);
}
