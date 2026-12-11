import type { ClassRegistrationActorType } from "./class-registration-lifecycle.js";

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
