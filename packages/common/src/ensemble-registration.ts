import * as v from "valibot";
import type {
	ClassRegistrationActorType,
	ClassRegistrationState,
} from "./class-registration-lifecycle.js";
import {
	ENSEMBLE_BLOCKER_KINDS,
	type EnsembleBlockerKind,
	type EnsembleEligibilityBlocker,
} from "./purchase-eligibility.js";
import { type RepertoirePiece, RepertoirePieceSchema } from "./registration.js";
import { nonEmptyText } from "./schema-utils.js";

export const DEFAULT_ENSEMBLE_MIN_PERFORMERS = 3;
export const DEFAULT_ENSEMBLE_MAX_PERFORMERS = 6;
export const MIN_ENSEMBLE_PERFORMERS = 2;
export const ENSEMBLE_JOIN_CODE_REGEX = /^\d{6}$/;

export type EnsembleMemberRole = "primary" | "member";
export type EnsembleMemberStatus = "active" | "removed";

export interface EnsembleGroupRecord {
	id: string;
	organizationId: string;
	festivalId: string;
	classRegistrationId: string;
	performingGroupName: string;
	joinCode: string;
	joinCodeActive: boolean;
	joinCodeClosedAt: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface EnsembleGroupMemberRecord {
	id: string;
	organizationId: string;
	festivalId: string;
	ensembleGroupId: string;
	parentCustomerId: string;
	childId: string;
	role: EnsembleMemberRole;
	status: EnsembleMemberStatus;
	joinedAt: string;
	removedAt: string | null;
	removedByActorType: ClassRegistrationActorType | null;
	removedByActorId: string | null;
}

export interface EnsembleMemberAgeSnapshot {
	member: EnsembleGroupMemberRecord;
	childDisplayName: string;
	age: number | null;
	ageSnapshotId: string | null;
}

export interface EnsembleGroupWithRoster {
	group: EnsembleGroupRecord;
	members: EnsembleMemberAgeSnapshot[];
}

export interface EnsembleBracketEvaluation {
	eligible: boolean;
	oldestAge: number | null;
	memberCount: number;
	ageEligible: boolean;
	sizeEligible: boolean;
	reasons: string[];
}

export interface EnsembleSchedulingMemberLink {
	memberId: string;
	parentCustomerId: string;
	childId: string;
	role: EnsembleMemberRole;
	joinedAt: string;
}

export interface EnsembleSchedulingGroupHandoff {
	ensembleGroupId: string;
	performingGroupName: string;
	members: EnsembleSchedulingMemberLink[];
}

const ENSEMBLE_SUFFIX_BY_MIN_PERFORMERS: Readonly<Record<number, string>> = {
	2: "Duo",
	3: "Trio",
	4: "Quartet",
	5: "Quintet",
	6: "Sextet",
};

export function buildDefaultEnsembleGroupName(
	primaryPerformerName: string,
	minimumPerformers: number,
): string {
	const trimmed = primaryPerformerName.trim() || "Performer";
	const suffix =
		ENSEMBLE_SUFFIX_BY_MIN_PERFORMERS[minimumPerformers] ?? "Ensemble";
	return `${trimmed} ${suffix}`;
}

export interface EvaluateEnsembleEligibilityInput {
	memberAges: readonly number[];
	minimumAge: number;
	maximumAge: number;
	minimumPerformers: number;
	maximumPerformers: number;
}

export function evaluateEnsembleEligibility(
	input: EvaluateEnsembleEligibilityInput,
): EnsembleBracketEvaluation {
	const {
		memberAges,
		minimumAge,
		maximumAge,
		minimumPerformers,
		maximumPerformers,
	} = input;
	const memberCount = memberAges.length;
	const sizeEligible =
		memberCount >= minimumPerformers && memberCount <= maximumPerformers;
	const reasons: string[] = [];

	if (memberCount < minimumPerformers) {
		reasons.push(
			`At least ${minimumPerformers} performers are required (currently ${memberCount}).`,
		);
	} else if (memberCount > maximumPerformers) {
		reasons.push(
			`No more than ${maximumPerformers} performers are permitted (currently ${memberCount}).`,
		);
	}

	const hasInvalidAge = memberAges.some(
		(age) => !Number.isFinite(age) || age < 0,
	);
	const oldestAge =
		memberCount > 0 && !hasInvalidAge ? Math.max(...memberAges) : null;
	const ageEligible =
		oldestAge !== null && oldestAge >= minimumAge && oldestAge <= maximumAge;

	if (memberCount === 0) {
		reasons.push("At least one performer age is required.");
	} else if (hasInvalidAge) {
		reasons.push("All active ensemble performers must have valid ages.");
	} else if (!ageEligible && oldestAge !== null) {
		reasons.push(
			`Oldest performer age (${oldestAge}) must be between ${minimumAge} and ${maximumAge}.`,
		);
	}

	return {
		eligible: sizeEligible && ageEligible,
		oldestAge,
		memberCount,
		ageEligible,
		sizeEligible,
		reasons,
	};
}

export type { EnsembleBlockerKind, EnsembleEligibilityBlocker };
export { ENSEMBLE_BLOCKER_KINDS };

export function buildEnsembleEligibilityBlockers(params: {
	groupName: string;
	evaluation: EnsembleBracketEvaluation;
	minimumPerformers: number;
	maximumPerformers: number;
	minimumAge: number;
	maximumAge: number;
}): EnsembleEligibilityBlocker[] {
	const {
		groupName,
		evaluation,
		minimumPerformers,
		maximumPerformers,
		minimumAge,
		maximumAge,
	} = params;
	const blockers: EnsembleEligibilityBlocker[] = [];
	const base = {
		groupName,
		currentCount: evaluation.memberCount,
		requiredMinimum: minimumPerformers,
		requiredMaximum: maximumPerformers,
		oldestAge: evaluation.oldestAge,
		classMinimumAge: minimumAge,
		classMaximumAge: maximumAge,
	};
	if (!evaluation.sizeEligible) {
		blockers.push({
			kind:
				evaluation.memberCount < minimumPerformers
					? "below_minimum"
					: "above_maximum",
			...base,
		});
	}
	if (!evaluation.ageEligible) {
		blockers.push({
			kind: "age_band_mismatch",
			...base,
		});
	}
	return blockers;
}

export const EnsembleJoinCodeSchema = v.pipe(
	v.string("Join code is required."),
	v.trim(),
	v.regex(ENSEMBLE_JOIN_CODE_REGEX, "Join code must be a 6-digit code."),
);

export const CreateEnsembleDraftInputSchema = v.strictObject({
	festivalClassId: nonEmptyText("Festival class ID", 128),
	primaryChildId: nonEmptyText("Primary child ID", 128),
	teacherMembershipId: nonEmptyText("Teacher membership ID", 128),
	accompanistMembershipId: v.optional(v.nullable(v.string())),
	performingGroupName: v.optional(v.nullable(v.string())),
	pieces: v.pipe(
		v.array(RepertoirePieceSchema, "Repertoire pieces are required."),
		v.minLength(1, "At least one repertoire piece is required."),
	),
});
export type CreateEnsembleDraftInput = v.InferOutput<
	typeof CreateEnsembleDraftInputSchema
>;

export const JoinEnsembleByCodeInputSchema = v.strictObject({
	joinCode: EnsembleJoinCodeSchema,
	childId: nonEmptyText("Child ID", 128),
});
export type JoinEnsembleByCodeInput = v.InferOutput<
	typeof JoinEnsembleByCodeInputSchema
>;

export const UpdateEnsembleDraftInputSchema = v.strictObject({
	performingGroupName: v.optional(nonEmptyText("Performing group name", 200)),
	festivalClassId: v.optional(nonEmptyText("Festival class ID", 128)),
	teacherMembershipId: v.optional(nonEmptyText("Teacher membership ID", 128)),
	accompanistMembershipId: v.optional(v.nullable(v.string())),
	pieces: v.optional(
		v.pipe(
			v.array(RepertoirePieceSchema, "Repertoire pieces must be an array."),
			v.minLength(1, "At least one repertoire piece is required."),
		),
	),
});
export type UpdateEnsembleDraftInput = v.InferOutput<
	typeof UpdateEnsembleDraftInputSchema
>;

export interface EnsembleHouseholdMemberDto {
	id: string;
	childId: string;
	childDisplayName: string;
	role: EnsembleMemberRole;
	age: number | null;
	joinedAt: string;
}

export interface EnsembleRosterMemberDto extends EnsembleHouseholdMemberDto {
	parentCustomerId: string;
}

export interface EnsembleCustomerViewBaseDto {
	registrationId: string;
	ensembleGroupId: string;
	festivalId: string;
	festivalClassId: string;
	classDisplayName: string;
	performingGroupName: string;
	registrationState: ClassRegistrationState;
	totalMemberCount: number;
	minimumPerformers: number;
	maximumPerformers: number;
	isOwner: boolean;
	ownMembers: EnsembleHouseholdMemberDto[];
}

export interface EnsembleOwnerCustomerViewDto
	extends EnsembleCustomerViewBaseDto {
	isOwner: true;
	joinCode: string;
	joinCodeActive: boolean;
	roster: EnsembleRosterMemberDto[];
	evaluation: EnsembleBracketEvaluation;
	blockers: EnsembleEligibilityBlocker[];
	hasBlockingCheckout: boolean;
	teacherMembershipId: string | null;
	accompanistMembershipId: string | null;
	pieces: RepertoirePiece[];
}

export interface EnsembleParticipantCustomerViewDto
	extends EnsembleCustomerViewBaseDto {
	isOwner: false;
}

export type EnsembleCustomerViewDto =
	| EnsembleOwnerCustomerViewDto
	| EnsembleParticipantCustomerViewDto;

export interface AdminEnsembleOwnerContactDto {
	customerId: string;
	displayName: string;
	email: string | null;
	phone: string | null;
}

export interface AdminEnsembleReportEntryDto {
	registrationId: string;
	ensembleGroupId: string;
	festivalId: string;
	festivalClassId: string;
	classDisplayName: string;
	divisionId: string;
	divisionName: string | null;
	performingGroupName: string;
	primaryPerformer: EnsembleRosterMemberDto | null;
	roster: EnsembleRosterMemberDto[];
	currentCount: number;
	minimumPerformers: number;
	maximumPerformers: number;
	ageRange: { minimumAge: number; maximumAge: number };
	oldestAge: number | null;
	registrationState: ClassRegistrationState;
	joinCode: string;
	joinCodeActive: boolean;
	hasBlockingCheckout: boolean;
	owner: AdminEnsembleOwnerContactDto;
}

export interface AdminEnsembleReportResponseDto {
	festivalId: string;
	festivalShortName: string;
	entries: AdminEnsembleReportEntryDto[];
}
