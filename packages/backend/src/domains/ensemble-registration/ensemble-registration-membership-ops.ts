import {
	type AdminEnsembleReportEntryDto,
	AppError,
	type ClassRegistrationActorType,
	ENSEMBLE_JOIN_CODE_REGEX,
	type EnsembleCustomerViewDto,
	evaluateEnsembleEligibility,
	type JoinEnsembleByCodeInput,
} from "@festival/common";
import type { EnsembleJoinRateLimiter } from "./ensemble-join-rate-limiter.js";
import type { DraftOpsDeps } from "./ensemble-registration-draft-ops.js";
import {
	resolveFestivalByShortName,
	validateEnsembleChildAndAge,
} from "./ensemble-registration-validation.js";
import {
	buildAdminEnsembleReportEntry,
	getBlockingCheckoutKind,
	loadCustomerEnsembleView,
	syncInMemoryEnsembleCaches,
} from "./ensemble-registration-views.js";

export interface MembershipOpsDeps extends DraftOpsDeps {
	joinRateLimiter: EnsembleJoinRateLimiter;
}

export async function joinEnsembleByCodeOp(
	deps: MembershipOpsDeps,
	input: JoinEnsembleByCodeInput & {
		organizationId: string;
		festivalShortName: string;
		customerId: string;
	},
): Promise<EnsembleCustomerViewDto> {
	deps.joinRateLimiter.consume(input.organizationId, input.customerId);
	const joinCode = input.joinCode.trim();
	if (!ENSEMBLE_JOIN_CODE_REGEX.test(joinCode)) {
		throw new AppError("Join code must be a 6-digit code.", 400);
	}
	const festival = await resolveFestivalByShortName(
		deps.organizations,
		input.organizationId,
		input.festivalShortName,
	);
	const group = await deps.ensembles.findActiveByJoinCode(
		input.organizationId,
		festival.id,
		joinCode,
	);
	if (!group) {
		throw new AppError("Active ensemble join code not found.", 404);
	}
	const registration = await deps.classRegistrations.findById(
		input.organizationId,
		group.classRegistrationId,
	);
	if (!registration || registration.festivalId !== festival.id) {
		throw new AppError("Ensemble registration not found.", 404);
	}
	if (
		registration.state !== "draft" &&
		registration.state !== "waitlist" &&
		registration.state !== "available_for_registration"
	) {
		throw new AppError(
			"Ensemble roster cannot be modified in its current registration state.",
			409,
			"ensemble_registration_locked",
		);
	}
	const blockingKind = await getBlockingCheckoutKind(
		deps.checkout,
		input.organizationId,
		registration,
	);
	if (blockingKind !== "none") {
		throw new AppError(
			"Ensemble joins are paused while checkout is in progress.",
			409,
			"ensemble_joins_paused_during_checkout",
		);
	}
	const { child, ageSnapshot } = await validateEnsembleChildAndAge(
		deps.customers,
		input.organizationId,
		input.customerId,
		input.childId,
		deps.now(),
	);
	const festivalClass =
		await deps.organizations.findFestivalClassConfigurationById(
			input.organizationId,
			festival.id,
			registration.festivalClassId,
		);
	if (!festivalClass) {
		throw new AppError("Festival class configuration not found.", 404);
	}
	syncInMemoryEnsembleCaches(deps.ensembles, {
		organizationId: input.organizationId,
		festivalClassId: festivalClass.id,
		maximumPerformers: festivalClass.maximumPerformers,
		childId: child.id,
		childDisplayName: child.displayName,
		age: ageSnapshot.age,
		ageSnapshotId: ageSnapshot.id,
	});
	await deps.ensembles.addMember({
		organizationId: input.organizationId,
		festivalId: festival.id,
		joinCode,
		parentCustomerId: input.customerId,
		childId: child.id,
	});
	return loadCustomerEnsembleView({
		ensembles: deps.ensembles,
		classRegistrations: deps.classRegistrations,
		checkout: deps.checkout,
		organizationId: input.organizationId,
		registration,
		ensembleGroupId: group.id,
		festivalClass,
		viewerCustomerId: input.customerId,
	});
}

async function executeRemoveMember(
	deps: DraftOpsDeps,
	input: {
		organizationId: string;
		festivalShortName: string;
		registrationId: string;
		memberId: string;
		actorType: ClassRegistrationActorType;
		actorId: string;
	},
) {
	const festival = await resolveFestivalByShortName(
		deps.organizations,
		input.organizationId,
		input.festivalShortName,
	);
	const registration = await deps.classRegistrations.findById(
		input.organizationId,
		input.registrationId,
	);
	if (!registration || registration.festivalId !== festival.id) {
		throw new AppError("Ensemble registration not found.", 404);
	}
	const group = await deps.ensembles.findByRegistrationId(
		input.organizationId,
		registration.id,
	);
	if (!group) throw new AppError("Ensemble group not found.", 404);
	const roster = await deps.ensembles.listRoster(
		input.organizationId,
		group.id,
	);
	if (!roster) throw new AppError("Ensemble group not found.", 404);
	const targetMember = roster.members.find(
		(m) => m.member.id === input.memberId,
	);
	if (!targetMember) {
		throw new AppError("Ensemble group member not found.", 404);
	}
	if (
		input.actorType !== "admin" &&
		targetMember.member.parentCustomerId !== input.actorId &&
		registration.parentCustomerId !== input.actorId
	) {
		throw new AppError(
			"You are not authorized to remove this ensemble member.",
			403,
		);
	}
	if (targetMember.member.role === "primary") {
		throw new AppError(
			"Cannot remove the primary performer from an ensemble group.",
			409,
		);
	}
	if (
		registration.state === "registered" ||
		registration.state === "withdrawn" ||
		registration.state === "discarded" ||
		registration.shopifyOrderGid !== null
	) {
		throw new AppError(
			"Ensemble membership cannot be modified after payment or completion.",
			409,
			"ensemble_membership_frozen",
		);
	}
	const festivalClass =
		await deps.organizations.findFestivalClassConfigurationById(
			input.organizationId,
			festival.id,
			registration.festivalClassId,
		);
	if (!festivalClass) {
		throw new AppError("Festival class configuration not found.", 404);
	}
	const blockingKind = await getBlockingCheckoutKind(
		deps.checkout,
		input.organizationId,
		registration,
	);
	if (blockingKind === "needs_review_or_paid") {
		throw new AppError(
			"Ensemble membership cannot be modified while a payment or review is unresolved.",
			409,
			"ensemble_membership_frozen",
		);
	}
	if (blockingKind === "open_checkout") {
		const remaining = roster.members.filter(
			(m) => m.member.id !== input.memberId,
		);
		const missingAge = remaining.some((m) => m.age === null);
		const evalAfter = missingAge
			? null
			: evaluateEnsembleEligibility({
					memberAges: remaining.map((m) => m.age as number),
					minimumAge: festivalClass.minimumAge,
					maximumAge: festivalClass.maximumAge,
					minimumPerformers: festivalClass.minimumPerformers,
					maximumPerformers: festivalClass.maximumPerformers,
				});
		if (
			!evalAfter ||
			remaining.length < festivalClass.minimumPerformers ||
			!evalAfter.ageEligible
		) {
			throw new AppError(
				"Cannot remove member during active checkout because remaining performers would no longer meet class size or age requirements.",
				409,
				"ensemble_removal_blocked_during_checkout",
			);
		}
	}
	await deps.ensembles.removeMember({
		organizationId: input.organizationId,
		ensembleGroupId: group.id,
		memberId: input.memberId,
		actorType: input.actorType,
		actorId: input.actorId,
	});
	return { registration, group, festivalClass, blockingKind };
}

export async function removeEnsembleMemberOp(
	deps: DraftOpsDeps,
	input: {
		organizationId: string;
		festivalShortName: string;
		registrationId: string;
		memberId: string;
		actorType: ClassRegistrationActorType;
		actorId: string;
	},
): Promise<EnsembleCustomerViewDto> {
	const { registration, group, festivalClass } = await executeRemoveMember(
		deps,
		input,
	);
	return loadCustomerEnsembleView({
		ensembles: deps.ensembles,
		classRegistrations: deps.classRegistrations,
		checkout: deps.checkout,
		organizationId: input.organizationId,
		registration,
		ensembleGroupId: group.id,
		festivalClass,
		viewerCustomerId:
			input.actorType === "admin"
				? registration.parentCustomerId
				: input.actorId,
	});
}

export async function removeEnsembleMemberAsAdminOp(
	deps: DraftOpsDeps,
	input: {
		organizationId: string;
		festivalShortName: string;
		registrationId: string;
		memberId: string;
		adminActorId: string;
	},
): Promise<AdminEnsembleReportEntryDto> {
	const { registration, group, festivalClass, blockingKind } =
		await executeRemoveMember(deps, {
			organizationId: input.organizationId,
			festivalShortName: input.festivalShortName,
			registrationId: input.registrationId,
			memberId: input.memberId,
			actorType: "admin",
			actorId: input.adminActorId,
		});
	const [roster, divisions, customer] = await Promise.all([
		deps.ensembles.listRoster(input.organizationId, group.id),
		deps.organizations.listDivisions(input.organizationId, false),
		deps.customers.getCustomer(
			input.organizationId,
			registration.parentCustomerId,
		),
	]);
	if (!roster) throw new AppError("Ensemble group not found.", 404);
	return buildAdminEnsembleReportEntry({
		roster,
		registration,
		festivalClass,
		divisionName:
			divisions.find((d) => d.id === festivalClass.divisionId)?.displayName ??
			null,
		hasBlockingCheckout: blockingKind !== "none",
		owner: {
			customerId: registration.parentCustomerId,
			displayName:
				customer?.name.value?.trim() ||
				customer?.email.value?.trim() ||
				"Parent",
			email: customer?.email.value ?? null,
			phone: customer?.phone.value ?? null,
		},
	});
}
