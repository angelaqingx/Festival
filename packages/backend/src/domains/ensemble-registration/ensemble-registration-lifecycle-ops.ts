import { AppError, type EnsembleOwnerCustomerViewDto } from "@festival/common";
import type { DraftOpsDeps } from "./ensemble-registration-draft-ops.js";
import { resolveFestivalByShortName } from "./ensemble-registration-validation.js";
import {
	evaluateRosterGroup,
	getBlockingCheckoutKind,
	loadCustomerEnsembleView,
} from "./ensemble-registration-views.js";

export async function submitEnsembleDraftToWaitlistOp(
	deps: DraftOpsDeps,
	input: {
		organizationId: string;
		festivalShortName: string;
		customerId: string;
		registrationId: string;
	},
): Promise<EnsembleOwnerCustomerViewDto> {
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
	if (registration.parentCustomerId !== input.customerId) {
		throw new AppError(
			"Only the owning parent can submit this ensemble draft to the waitlist.",
			403,
		);
	}
	if (registration.state !== "draft") {
		throw new AppError("Only Draft registrations can join a waitlist.", 409);
	}
	const blockingKind = await getBlockingCheckoutKind(
		deps.checkout,
		input.organizationId,
		registration,
	);
	if (blockingKind !== "none") {
		throw new AppError(
			"Registration cannot be modified while an active checkout or unresolved payment exists.",
			409,
		);
	}
	const group = await deps.ensembles.findByRegistrationId(
		input.organizationId,
		registration.id,
	);
	if (!group) throw new AppError("Ensemble group not found.", 404);
	const [roster, festivalClass] = await Promise.all([
		deps.ensembles.listRoster(input.organizationId, group.id),
		deps.organizations.findFestivalClassConfigurationById(
			input.organizationId,
			festival.id,
			registration.festivalClassId,
		),
	]);
	if (!roster || !festivalClass) {
		throw new AppError("Ensemble group or class not found.", 404);
	}
	const { evaluation, blockers } = evaluateRosterGroup(roster, festivalClass);
	if (!evaluation.eligible) {
		throw new AppError(
			evaluation.reasons.join(" "),
			409,
			"ensemble_ineligible_for_waitlist",
			{ evaluation, blockers },
		);
	}
	const submitted = await deps.classRegistrations.submitDraftToWaitlist({
		organizationId: input.organizationId,
		registrationId: registration.id,
		actor: { actorType: "parent", actorId: input.customerId },
	});
	return (await loadCustomerEnsembleView({
		ensembles: deps.ensembles,
		classRegistrations: deps.classRegistrations,
		checkout: deps.checkout,
		organizationId: input.organizationId,
		registration: submitted.registration,
		ensembleGroupId: group.id,
		festivalClass,
		viewerCustomerId: input.customerId,
	})) as EnsembleOwnerCustomerViewDto;
}

export async function discardEnsembleDraftOp(
	deps: DraftOpsDeps,
	input: {
		organizationId: string;
		festivalShortName: string;
		customerId: string;
		registrationId: string;
		reason?: string | null;
	},
): Promise<EnsembleOwnerCustomerViewDto> {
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
	if (registration.parentCustomerId !== input.customerId) {
		throw new AppError(
			"Only the owning parent can discard this ensemble draft.",
			403,
		);
	}
	const group = await deps.ensembles.findByRegistrationId(
		input.organizationId,
		registration.id,
	);
	if (!group) throw new AppError("Ensemble group not found.", 404);
	const discarded = await deps.classRegistrations.discardDraft({
		organizationId: input.organizationId,
		registrationId: registration.id,
		actor: { actorType: "parent", actorId: input.customerId },
		reason: input.reason ?? null,
	});
	const festivalClass =
		await deps.organizations.findFestivalClassConfigurationById(
			input.organizationId,
			festival.id,
			discarded.registration.festivalClassId,
		);
	if (!festivalClass) {
		throw new AppError("Festival class configuration not found.", 404);
	}
	return (await loadCustomerEnsembleView({
		ensembles: deps.ensembles,
		classRegistrations: deps.classRegistrations,
		checkout: deps.checkout,
		organizationId: input.organizationId,
		registration: discarded.registration,
		ensembleGroupId: group.id,
		festivalClass,
		viewerCustomerId: input.customerId,
	})) as EnsembleOwnerCustomerViewDto;
}
