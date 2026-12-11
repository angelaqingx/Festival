import {
	type AdminEnsembleReportEntryDto,
	type AdminEnsembleReportResponseDto,
	AppError,
	type EnsembleCustomerViewDto,
} from "@festival/common";
import type { DraftOpsDeps } from "./ensemble-registration-draft-ops.js";
import type { EnsembleCustomerPort } from "./ensemble-registration-service-ports.js";
import { resolveFestivalByShortName } from "./ensemble-registration-validation.js";
import {
	buildAdminEnsembleReportEntry,
	buildCustomerEnsembleView,
	getBlockingCheckoutKind,
} from "./ensemble-registration-views.js";

export async function listCustomerEnsemblesOp(
	deps: DraftOpsDeps,
	input: {
		organizationId: string;
		festivalShortName: string;
		customerId: string;
	},
): Promise<EnsembleCustomerViewDto[]> {
	const festival = await resolveFestivalByShortName(
		deps.organizations,
		input.organizationId,
		input.festivalShortName,
	);
	const [groups, classes] = await Promise.all([
		deps.ensembles.listByCustomer(
			input.organizationId,
			festival.id,
			input.customerId,
		),
		deps.organizations.listFestivalClassConfigurations(
			input.organizationId,
			festival.id,
			false,
		),
	]);
	const classById = new Map(classes.map((c) => [c.id, c]));
	const views: EnsembleCustomerViewDto[] = [];
	for (const roster of groups) {
		const registration = await deps.classRegistrations.findById(
			input.organizationId,
			roster.group.classRegistrationId,
		);
		if (!registration) continue;
		const festivalClass = classById.get(registration.festivalClassId);
		if (!festivalClass) continue;
		const isOwner = registration.parentCustomerId === input.customerId;
		const [blockingKind, details] = isOwner
			? await Promise.all([
					getBlockingCheckoutKind(
						deps.checkout,
						input.organizationId,
						registration,
					),
					deps.classRegistrations.findDetailsByRegistrationId(
						input.organizationId,
						registration.id,
					),
				])
			: (["none", null] as const);
		views.push(
			buildCustomerEnsembleView({
				roster,
				registration,
				festivalClass,
				viewerCustomerId: input.customerId,
				hasBlockingCheckout: blockingKind !== "none",
				details,
			}),
		);
	}
	return views;
}

export async function getCustomerEnsembleOp(
	deps: DraftOpsDeps,
	input: {
		organizationId: string;
		festivalShortName: string;
		customerId: string;
		registrationId: string;
	},
): Promise<EnsembleCustomerViewDto> {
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
	const isOwner = registration.parentCustomerId === input.customerId;
	const isParticipant = roster.members.some(
		(m) => m.member.parentCustomerId === input.customerId,
	);
	if (!isOwner && !isParticipant) {
		throw new AppError("Ensemble registration not found.", 404);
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
	const [blockingKind, details] = isOwner
		? await Promise.all([
				getBlockingCheckoutKind(
					deps.checkout,
					input.organizationId,
					registration,
				),
				deps.classRegistrations.findDetailsByRegistrationId(
					input.organizationId,
					registration.id,
				),
			])
		: (["none", null] as const);
	return buildCustomerEnsembleView({
		roster,
		registration,
		festivalClass,
		viewerCustomerId: input.customerId,
		hasBlockingCheckout: blockingKind !== "none",
		details,
	});
}

export async function listAdminEnsembleReportOp(
	deps: DraftOpsDeps,
	input: {
		organizationId: string;
		festivalShortName: string;
	},
): Promise<AdminEnsembleReportResponseDto> {
	const festival = await resolveFestivalByShortName(
		deps.organizations,
		input.organizationId,
		input.festivalShortName,
	);
	const [groups, classes, divisions] = await Promise.all([
		deps.ensembles.listByFestival(input.organizationId, festival.id),
		deps.organizations.listFestivalClassConfigurations(
			input.organizationId,
			festival.id,
			false,
		),
		deps.organizations.listDivisions(input.organizationId, false),
	]);
	const classById = new Map(classes.map((c) => [c.id, c]));
	const divisionNameById = new Map(divisions.map((d) => [d.id, d.displayName]));
	const ownerCache = new Map<
		string,
		Awaited<ReturnType<EnsembleCustomerPort["getCustomer"]>>
	>();
	const entries: AdminEnsembleReportEntryDto[] = [];
	for (const roster of groups) {
		const registration = await deps.classRegistrations.findById(
			input.organizationId,
			roster.group.classRegistrationId,
		);
		if (!registration) continue;
		const festivalClass = classById.get(registration.festivalClassId);
		if (!festivalClass) continue;
		if (!ownerCache.has(registration.parentCustomerId)) {
			ownerCache.set(
				registration.parentCustomerId,
				await deps.customers.getCustomer(
					input.organizationId,
					registration.parentCustomerId,
				),
			);
		}
		const ownerRecord = ownerCache.get(registration.parentCustomerId);
		const blockingKind = await getBlockingCheckoutKind(
			deps.checkout,
			input.organizationId,
			registration,
		);
		entries.push(
			buildAdminEnsembleReportEntry({
				roster,
				registration,
				festivalClass,
				divisionName: divisionNameById.get(festivalClass.divisionId) ?? null,
				hasBlockingCheckout: blockingKind !== "none",
				owner: {
					customerId: registration.parentCustomerId,
					displayName:
						ownerRecord?.name.value?.trim() ||
						ownerRecord?.email.value?.trim() ||
						"Parent",
					email: ownerRecord?.email.value ?? null,
					phone: ownerRecord?.phone.value ?? null,
				},
			}),
		);
	}
	return {
		festivalId: festival.id,
		festivalShortName: festival.shortName,
		entries,
	};
}
