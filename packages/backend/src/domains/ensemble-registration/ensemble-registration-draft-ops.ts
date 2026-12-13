import {
	AppError,
	buildDefaultEnsembleGroupName,
	type ClassRegistrationRecord,
	type CreateEnsembleDraftInput,
	type EnsembleGroupWithRoster,
	type EnsembleOwnerCustomerViewDto,
	type FestivalClassConfiguration,
	type UpdateEnsembleDraftInput,
} from "@festival/common";
import type {
	EnsembleCheckoutPort,
	EnsembleClassRegistrationPort,
	EnsembleCustomerPort,
	EnsembleOrganizationCatalogPort,
	EnsembleRepertoirePort,
} from "./ensemble-registration-service-ports.js";
import {
	buildEnsembleSnapshot,
	resolveCollaborativeClassConfig,
	resolveFestivalByShortName,
	validateEnsembleAccompanist,
	validateEnsembleChildAndAge,
	validateEnsemblePieces,
	validateEnsembleTeacher,
} from "./ensemble-registration-validation.js";
import {
	buildCustomerEnsembleView,
	getBlockingCheckoutKind,
	loadCustomerEnsembleView,
	syncInMemoryEnsembleCaches,
} from "./ensemble-registration-views.js";
import type { EnsembleRegistrationRepository } from "./types.js";

export interface DraftOpsDeps {
	ensembles: EnsembleRegistrationRepository;
	classRegistrations: EnsembleClassRegistrationPort;
	organizations: EnsembleOrganizationCatalogPort;
	customers: EnsembleCustomerPort;
	checkout?: EnsembleCheckoutPort;
	repertoire?: EnsembleRepertoirePort;
	now: () => Date;
}

export async function createEnsembleDraftOp(
	deps: DraftOpsDeps,
	input: CreateEnsembleDraftInput & {
		organizationId: string;
		festivalShortName: string;
		customerId: string;
	},
): Promise<EnsembleOwnerCustomerViewDto> {
	const festival = await resolveFestivalByShortName(
		deps.organizations,
		input.organizationId,
		input.festivalShortName,
	);
	const { child, ageSnapshot } = await validateEnsembleChildAndAge(
		deps.customers,
		input.organizationId,
		input.customerId,
		input.primaryChildId,
		deps.now(),
	);
	const { festivalClass, subtype } = await resolveCollaborativeClassConfig(
		deps.organizations,
		input.organizationId,
		festival.id,
		input.festivalClassId,
	);
	const [teacher, accompanist, pieces, divisions, org] = await Promise.all([
		validateEnsembleTeacher(
			deps.organizations,
			input.organizationId,
			festivalClass.divisionId,
			input.teacherMembershipId,
		),
		validateEnsembleAccompanist(
			deps.organizations,
			input.organizationId,
			input.accompanistMembershipId,
		),
		validateEnsemblePieces({
			pieces: input.pieces,
			festivalClass,
			subtype,
			organizationId: input.organizationId,
			repertoire: deps.repertoire,
		}),
		deps.organizations.listDivisions(input.organizationId, false),
		deps.organizations.findOrganizationById?.(input.organizationId) ??
			Promise.resolve(null),
	]);
	const divisionName =
		divisions.find((d) => d.id === festivalClass.divisionId)?.displayName ??
		null;
	const snapshot = buildEnsembleSnapshot({
		festivalId: festival.id,
		festivalClass,
		divisionName,
		subtypeName: subtype.displayName,
		currencyCode: org?.defaultCurrencyCode?.trim() || "USD",
		teacher,
		accompanist,
		pieces,
		capturedAtIso: deps.now().toISOString(),
	});
	const groupName =
		input.performingGroupName?.trim() ||
		buildDefaultEnsembleGroupName(
			child.displayName,
			festivalClass.minimumPerformers,
		);
	syncInMemoryEnsembleCaches(deps.ensembles, {
		organizationId: input.organizationId,
		festivalClassId: festivalClass.id,
		maximumPerformers: festivalClass.maximumPerformers,
		childId: child.id,
		childDisplayName: child.displayName,
		age: ageSnapshot.age,
		ageSnapshotId: ageSnapshot.id,
	});
	const created = await deps.classRegistrations.createDraft({
		organizationId: input.organizationId,
		festivalId: festival.id,
		festivalClassId: festivalClass.id,
		parentCustomerId: input.customerId,
		childId: child.id,
		actor: { actorType: "parent", actorId: input.customerId },
		details: {
			teacherMembershipId: teacher.membershipId,
			accompanistMembershipId: accompanist?.membershipId ?? null,
			repertoireJson: pieces,
			registrationSnapshot: snapshot,
		},
	});
	let roster: EnsembleGroupWithRoster;
	try {
		roster = await deps.ensembles.createGroup({
			organizationId: input.organizationId,
			festivalId: festival.id,
			classRegistrationId: created.registration.id,
			performingGroupName: groupName,
			primaryParentCustomerId: input.customerId,
			primaryChildId: child.id,
		});
	} catch (error) {
		await deps.classRegistrations
			.discardDraft({
				organizationId: input.organizationId,
				registrationId: created.registration.id,
				actor: { actorType: "parent", actorId: input.customerId },
				reason: "Cleanup after failed ensemble group creation",
			})
			.catch(() => undefined);
		throw error;
	}
	return buildCustomerEnsembleView({
		roster,
		registration: created.registration,
		festivalClass,
		viewerCustomerId: input.customerId,
		hasBlockingCheckout: false,
		details: {
			teacherMembershipId: teacher.membershipId,
			accompanistMembershipId: accompanist?.membershipId ?? null,
			repertoireJson: pieces,
		},
	}) as EnsembleOwnerCustomerViewDto;
}

async function applyDraftDetailsUpdate(
	deps: DraftOpsDeps,
	params: {
		organizationId: string;
		festivalId: string;
		registration: ClassRegistrationRecord;
		festivalClass: FestivalClassConfiguration;
		customerId: string;
		teacherMembershipId?: string;
		accompanistMembershipId?: string | null;
		pieces?: UpdateEnsembleDraftInput["pieces"];
	},
): Promise<void> {
	const existingDetails =
		await deps.classRegistrations.findDetailsByRegistrationId(
			params.organizationId,
			params.registration.id,
		);
	const rawTeacher =
		params.teacherMembershipId ?? existingDetails?.teacherMembershipId ?? "";
	const rawAccompanist =
		params.accompanistMembershipId !== undefined
			? params.accompanistMembershipId
			: (existingDetails?.accompanistMembershipId ?? null);
	const rawPieces = params.pieces ?? existingDetails?.repertoireJson ?? [];
	const [subtypes, divisions, org] = await Promise.all([
		deps.organizations.listRegistrationCatalogValues(
			params.organizationId,
			"class_subtype",
			false,
		),
		deps.organizations.listDivisions(params.organizationId, false),
		deps.organizations.findOrganizationById?.(params.organizationId) ??
			Promise.resolve(null),
	]);
	const subtype =
		subtypes.find((s) => s.id === params.festivalClass.classSubtypeId) ?? null;
	const [teacher, accompanist, pieces] = await Promise.all([
		validateEnsembleTeacher(
			deps.organizations,
			params.organizationId,
			params.festivalClass.divisionId,
			rawTeacher,
		),
		validateEnsembleAccompanist(
			deps.organizations,
			params.organizationId,
			rawAccompanist,
		),
		validateEnsemblePieces({
			pieces: rawPieces,
			festivalClass: params.festivalClass,
			subtype,
			organizationId: params.organizationId,
			repertoire: deps.repertoire,
		}),
	]);
	const divisionName =
		divisions.find((d) => d.id === params.festivalClass.divisionId)
			?.displayName ?? null;
	const snapshot = buildEnsembleSnapshot({
		festivalId: params.festivalId,
		festivalClass: params.festivalClass,
		divisionName,
		subtypeName: subtype?.displayName ?? null,
		currencyCode: org?.defaultCurrencyCode?.trim() || "USD",
		teacher,
		accompanist,
		pieces,
		capturedAtIso: deps.now().toISOString(),
	});
	await deps.classRegistrations.updateDraftDetails({
		organizationId: params.organizationId,
		registrationId: params.registration.id,
		actor: { actorType: "parent", actorId: params.customerId },
		details: {
			teacherMembershipId: teacher.membershipId,
			accompanistMembershipId: accompanist?.membershipId ?? null,
			repertoireJson: pieces,
			registrationSnapshot: snapshot,
		},
	});
}

export async function updateEnsembleDraftOp(
	deps: DraftOpsDeps,
	input: UpdateEnsembleDraftInput & {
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
	let registration = await deps.classRegistrations.findById(
		input.organizationId,
		input.registrationId,
	);
	if (!registration || registration.festivalId !== festival.id) {
		throw new AppError("Ensemble registration not found.", 404);
	}
	if (registration.parentCustomerId !== input.customerId) {
		throw new AppError(
			"Only the owning parent can update this ensemble draft.",
			403,
		);
	}
	if (registration.state !== "draft") {
		throw new AppError("Only Draft ensemble registrations can be edited.", 409);
	}
	const group = await deps.ensembles.findByRegistrationId(
		input.organizationId,
		registration.id,
	);
	if (!group) throw new AppError("Ensemble group not found.", 404);
	const blockingKind = await getBlockingCheckoutKind(
		deps.checkout,
		input.organizationId,
		registration,
	);
	if (blockingKind !== "none") {
		throw new AppError(
			"Ensemble draft cannot be modified while an active checkout or unresolved payment exists.",
			409,
		);
	}
	let effectiveClassId = registration.festivalClassId;
	if (
		input.festivalClassId !== undefined &&
		input.festivalClassId !== registration.festivalClassId
	) {
		const { festivalClass: targetClass } =
			await resolveCollaborativeClassConfig(
				deps.organizations,
				input.organizationId,
				festival.id,
				input.festivalClassId,
			);
		const changed = await deps.classRegistrations.changeDraftClass({
			organizationId: input.organizationId,
			registrationId: registration.id,
			newFestivalClassId: targetClass.id,
			actor: { actorType: "parent", actorId: input.customerId },
		});
		registration = changed.registration;
		effectiveClassId = targetClass.id;
		syncInMemoryEnsembleCaches(deps.ensembles, {
			organizationId: input.organizationId,
			festivalClassId: targetClass.id,
			maximumPerformers: targetClass.maximumPerformers,
		});
	}
	if (input.performingGroupName !== undefined) {
		await deps.ensembles.updatePerformingGroupName({
			organizationId: input.organizationId,
			ensembleGroupId: group.id,
			performingGroupName: input.performingGroupName,
		});
	}
	const festivalClass =
		await deps.organizations.findFestivalClassConfigurationById(
			input.organizationId,
			festival.id,
			effectiveClassId,
		);
	if (!festivalClass) {
		throw new AppError("Festival class configuration not found.", 404);
	}
	if (
		input.teacherMembershipId !== undefined ||
		input.accompanistMembershipId !== undefined ||
		input.pieces !== undefined
	) {
		await applyDraftDetailsUpdate(deps, {
			organizationId: input.organizationId,
			festivalId: festival.id,
			registration,
			festivalClass,
			customerId: input.customerId,
			teacherMembershipId: input.teacherMembershipId,
			accompanistMembershipId: input.accompanistMembershipId,
			pieces: input.pieces,
		});
	}
	return (await loadCustomerEnsembleView({
		ensembles: deps.ensembles,
		classRegistrations: deps.classRegistrations,
		checkout: deps.checkout,
		organizationId: input.organizationId,
		registration,
		ensembleGroupId: group.id,
		festivalClass,
		viewerCustomerId: input.customerId,
	})) as EnsembleOwnerCustomerViewDto;
}
