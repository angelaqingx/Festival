import {
	type AdminEnsembleOwnerContactDto,
	type AdminEnsembleReportEntryDto,
	AppError,
	buildEnsembleEligibilityBlockers,
	type ClassRegistrationRecord,
	type EnsembleCustomerViewDto,
	type EnsembleGroupWithRoster,
	type EnsembleHouseholdMemberDto,
	type EnsembleRosterMemberDto,
	evaluateEnsembleEligibility,
	type FestivalClassConfiguration,
	type RepertoirePiece,
} from "@festival/common";
import type {
	EnsembleCheckoutPort,
	EnsembleClassRegistrationPort,
} from "./ensemble-registration-service-ports.js";
import type { EnsembleRegistrationRepository } from "./types.js";

export function mapRosterMembers(
	roster: EnsembleGroupWithRoster,
): EnsembleRosterMemberDto[] {
	return roster.members.map((m) => ({
		id: m.member.id,
		parentCustomerId: m.member.parentCustomerId,
		childId: m.member.childId,
		childDisplayName: m.childDisplayName,
		role: m.member.role,
		age: m.age,
		joinedAt: m.member.joinedAt,
	}));
}

export function mapOwnMembers(
	roster: EnsembleGroupWithRoster,
	viewerCustomerId: string,
): EnsembleHouseholdMemberDto[] {
	return roster.members
		.filter((m) => m.member.parentCustomerId === viewerCustomerId)
		.map((m) => ({
			id: m.member.id,
			childId: m.member.childId,
			childDisplayName: m.childDisplayName,
			role: m.member.role,
			age: m.age,
			joinedAt: m.member.joinedAt,
		}));
}

export function evaluateRosterGroup(
	roster: EnsembleGroupWithRoster,
	festivalClass: FestivalClassConfiguration,
) {
	const hasMissingAge = roster.members.some((m) => m.age === null);
	if (hasMissingAge) {
		const memberCount = roster.members.length;
		const sizeEligible =
			memberCount >= festivalClass.minimumPerformers &&
			memberCount <= festivalClass.maximumPerformers;
		const evaluation = {
			eligible: false,
			oldestAge: null,
			memberCount,
			ageEligible: false,
			sizeEligible,
			reasons: [
				"All active ensemble performers must have active age snapshots.",
			],
		};
		return {
			evaluation,
			blockers: buildEnsembleEligibilityBlockers({
				groupName: roster.group.performingGroupName,
				evaluation,
				minimumPerformers: festivalClass.minimumPerformers,
				maximumPerformers: festivalClass.maximumPerformers,
				minimumAge: festivalClass.minimumAge,
				maximumAge: festivalClass.maximumAge,
			}),
		};
	}
	const evaluation = evaluateEnsembleEligibility({
		memberAges: roster.members.map((m) => m.age as number),
		minimumAge: festivalClass.minimumAge,
		maximumAge: festivalClass.maximumAge,
		minimumPerformers: festivalClass.minimumPerformers,
		maximumPerformers: festivalClass.maximumPerformers,
	});
	const blockers = evaluation.eligible
		? []
		: buildEnsembleEligibilityBlockers({
				groupName: roster.group.performingGroupName,
				evaluation,
				minimumPerformers: festivalClass.minimumPerformers,
				maximumPerformers: festivalClass.maximumPerformers,
				minimumAge: festivalClass.minimumAge,
				maximumAge: festivalClass.maximumAge,
			});
	return { evaluation, blockers };
}

export function buildCustomerEnsembleView(params: {
	roster: EnsembleGroupWithRoster;
	registration: ClassRegistrationRecord;
	festivalClass: FestivalClassConfiguration;
	viewerCustomerId: string;
	hasBlockingCheckout: boolean;
	details: {
		teacherMembershipId: string;
		accompanistMembershipId: string | null;
		repertoireJson: RepertoirePiece[];
	} | null;
}): EnsembleCustomerViewDto {
	const {
		roster,
		registration,
		festivalClass,
		viewerCustomerId,
		hasBlockingCheckout,
		details,
	} = params;
	const ownMembers = mapOwnMembers(roster, viewerCustomerId);
	const base = {
		registrationId: registration.id,
		ensembleGroupId: roster.group.id,
		festivalId: registration.festivalId,
		festivalClassId: registration.festivalClassId,
		classDisplayName: festivalClass.displayName,
		performingGroupName: roster.group.performingGroupName,
		registrationState: registration.state,
		totalMemberCount: roster.members.length,
		minimumPerformers: festivalClass.minimumPerformers,
		maximumPerformers: festivalClass.maximumPerformers,
		ownMembers,
	};
	if (registration.parentCustomerId !== viewerCustomerId) {
		return { ...base, isOwner: false };
	}
	const { evaluation, blockers } = evaluateRosterGroup(roster, festivalClass);
	return {
		...base,
		isOwner: true,
		joinCode: roster.group.joinCode,
		joinCodeActive: roster.group.joinCodeActive,
		roster: mapRosterMembers(roster),
		evaluation,
		blockers,
		hasBlockingCheckout,
		teacherMembershipId: details?.teacherMembershipId ?? null,
		accompanistMembershipId: details?.accompanistMembershipId ?? null,
		pieces: details?.repertoireJson ?? [],
	};
}

export async function getBlockingCheckoutKind(
	checkout: EnsembleCheckoutPort | undefined,
	organizationId: string,
	registration: ClassRegistrationRecord,
): Promise<"none" | "open_checkout" | "needs_review_or_paid"> {
	if (!checkout) return "none";
	if (checkout.getBlockingCheckoutStateForRegistration) {
		return checkout.getBlockingCheckoutStateForRegistration(
			organizationId,
			registration.id,
			registration.checkoutIntentId,
		);
	}
	if (checkout.hasBlockingCheckoutForRegistration) {
		const blocked = await checkout.hasBlockingCheckoutForRegistration(
			organizationId,
			registration.id,
			registration.checkoutIntentId,
		);
		return blocked ? "open_checkout" : "none";
	}
	return "none";
}

export function syncInMemoryEnsembleCaches(
	ensembles: EnsembleRegistrationRepository,
	params: {
		organizationId: string;
		festivalClassId?: string;
		maximumPerformers?: number;
		childId?: string;
		childDisplayName?: string;
		age?: number;
		ageSnapshotId?: string;
	},
): void {
	const candidate = ensembles as unknown as {
		registerClassMaxPerformers?: (
			orgId: string,
			classId: string,
			max: number,
		) => void;
		registerChildSnapshot?: (
			orgId: string,
			childId: string,
			snap: {
				childDisplayName: string;
				age: number | null;
				ageSnapshotId: string | null;
			},
		) => void;
	};
	if (params.festivalClassId && params.maximumPerformers !== undefined) {
		candidate.registerClassMaxPerformers?.(
			params.organizationId,
			params.festivalClassId,
			params.maximumPerformers,
		);
	}
	if (params.childId && params.childDisplayName !== undefined) {
		candidate.registerChildSnapshot?.(params.organizationId, params.childId, {
			childDisplayName: params.childDisplayName,
			age: params.age ?? null,
			ageSnapshotId: params.ageSnapshotId ?? null,
		});
	}
}

export function buildAdminEnsembleReportEntry(params: {
	roster: EnsembleGroupWithRoster;
	registration: ClassRegistrationRecord;
	festivalClass: FestivalClassConfiguration;
	divisionName: string | null;
	hasBlockingCheckout: boolean;
	owner: AdminEnsembleOwnerContactDto;
}): AdminEnsembleReportEntryDto {
	const mappedRoster = mapRosterMembers(params.roster);
	const primaryPerformer =
		mappedRoster.find((m) => m.role === "primary") ?? null;
	const { evaluation } = evaluateRosterGroup(
		params.roster,
		params.festivalClass,
	);
	return {
		registrationId: params.registration.id,
		ensembleGroupId: params.roster.group.id,
		festivalId: params.registration.festivalId,
		festivalClassId: params.registration.festivalClassId,
		classDisplayName: params.festivalClass.displayName,
		divisionId: params.festivalClass.divisionId,
		divisionName: params.divisionName,
		performingGroupName: params.roster.group.performingGroupName,
		primaryPerformer,
		roster: mappedRoster,
		currentCount: mappedRoster.length,
		minimumPerformers: params.festivalClass.minimumPerformers,
		maximumPerformers: params.festivalClass.maximumPerformers,
		ageRange: {
			minimumAge: params.festivalClass.minimumAge,
			maximumAge: params.festivalClass.maximumAge,
		},
		oldestAge: evaluation.oldestAge,
		registrationState: params.registration.state,
		joinCode: params.roster.group.joinCode,
		joinCodeActive: params.roster.group.joinCodeActive,
		hasBlockingCheckout: params.hasBlockingCheckout,
		owner: params.owner,
	};
}

export async function loadCustomerEnsembleView(params: {
	ensembles: EnsembleRegistrationRepository;
	classRegistrations: EnsembleClassRegistrationPort;
	checkout?: EnsembleCheckoutPort;
	organizationId: string;
	registration: ClassRegistrationRecord;
	ensembleGroupId: string;
	festivalClass: FestivalClassConfiguration;
	viewerCustomerId: string;
}): Promise<EnsembleCustomerViewDto> {
	const roster = await params.ensembles.listRoster(
		params.organizationId,
		params.ensembleGroupId,
	);
	if (!roster) throw new AppError("Ensemble group not found.", 404);
	const isOwner =
		params.registration.parentCustomerId === params.viewerCustomerId;
	const [blockingKind, details] = isOwner
		? await Promise.all([
				getBlockingCheckoutKind(
					params.checkout,
					params.organizationId,
					params.registration,
				),
				params.classRegistrations.findDetailsByRegistrationId(
					params.organizationId,
					params.registration.id,
				),
			])
		: (["none", null] as const);
	return buildCustomerEnsembleView({
		roster,
		registration: params.registration,
		festivalClass: params.festivalClass,
		viewerCustomerId: params.viewerCustomerId,
		hasBlockingCheckout: blockingKind !== "none",
		details,
	});
}
