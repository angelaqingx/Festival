import {
	AppError,
	type ClassRegistrationSnapshot,
	doesClassRequireConcerto,
	type FestivalChildAgeSnapshot,
	type FestivalChildRecord,
	type FestivalClassConfiguration,
	getRepertoireTitleLimit,
	isAccompanistMembershipGrantActive,
	isCatalogWorkClassifiedAsConcerto,
	type RegistrationCatalogValue,
	type RepertoirePiece,
	TEACHER_MEMBERSHIP_ENTITLEMENT_CLASS,
} from "@festival/common";
import type {
	EnsembleCustomerPort,
	EnsembleOrganizationCatalogPort,
	EnsembleRepertoirePort,
} from "./ensemble-registration-service-ports.js";

const MAX_SNAPSHOT_VALIDITY_MS = 90 * 24 * 60 * 60 * 1000;

export async function resolveFestivalByShortName(
	organizations: EnsembleOrganizationCatalogPort,
	organizationId: string,
	festivalShortName: string,
) {
	const festival = await organizations.findFestivalByShortName(
		organizationId,
		festivalShortName.trim(),
	);
	if (!festival) throw new AppError("Festival not found.", 404);
	return festival;
}

export async function resolveCollaborativeClassConfig(
	organizations: EnsembleOrganizationCatalogPort,
	organizationId: string,
	festivalId: string,
	festivalClassId: string,
) {
	const festivalClass = await organizations.findFestivalClassConfigurationById(
		organizationId,
		festivalId,
		festivalClassId,
	);
	if (!festivalClass) {
		throw new AppError("Festival class configuration not found.", 404);
	}
	if (!festivalClass.isActive) {
		throw new AppError("Festival class configuration is inactive.", 400);
	}
	const subtypes = await organizations.listRegistrationCatalogValues(
		organizationId,
		"class_subtype",
		false,
	);
	const subtype =
		subtypes.find((s) => s.id === festivalClass.classSubtypeId) ?? null;
	if (!subtype?.collaborative) {
		throw new AppError(
			"Ensemble drafts are only allowed for classes whose subtype has Collaborative enabled.",
			400,
			"non_collaborative_class",
		);
	}
	return { festivalClass, subtype };
}

export async function validateEnsembleChildAndAge(
	customers: EnsembleCustomerPort,
	organizationId: string,
	customerId: string,
	childId: string,
	now: Date,
): Promise<{
	child: FestivalChildRecord;
	ageSnapshot: FestivalChildAgeSnapshot;
}> {
	const child = await customers.findChild(organizationId, customerId, childId);
	if (!child) throw new AppError("Child not found.", 404);
	if (child.archivedAt != null) {
		throw new AppError(
			"Archived performer profiles cannot be registered for classes.",
			409,
		);
	}
	const ageSnapshot = await customers.findActiveChildAgeSnapshot(
		organizationId,
		child.id,
	);
	if (!ageSnapshot) {
		throw new AppError("An active child age snapshot is required.", 400);
	}
	if (Date.parse(ageSnapshot.validUntilIso) <= now.getTime()) {
		throw new AppError("Child age snapshot has expired.", 400);
	}
	if (
		now.getTime() - Date.parse(ageSnapshot.createdAtIso) >
		MAX_SNAPSHOT_VALIDITY_MS
	) {
		throw new AppError(
			"Child age snapshot has exceeded the 90-day validity window.",
			400,
		);
	}
	return { child, ageSnapshot };
}

export async function validateEnsembleTeacher(
	organizations: EnsembleOrganizationCatalogPort,
	organizationId: string,
	divisionId: string,
	rawTeacherMembershipId: string,
): Promise<{ membershipId: string; customerId: string; name: string | null }> {
	const trimmed = rawTeacherMembershipId.trim();
	if (!trimmed) {
		throw new AppError("Teacher membership ID is required.", 400);
	}
	const grants =
		await organizations.listEntitlementGrantSnapshots(organizationId);
	const matches = grants.filter(
		(grant) =>
			grant.organizationId === organizationId &&
			grant.entitlementClass === TEACHER_MEMBERSHIP_ENTITLEMENT_CLASS &&
			grant.status === "active" &&
			(grant.id === trimmed || grant.customerId === trimmed),
	);
	let active =
		matches.find((g) => g.divisionId === divisionId) ??
		matches.find((g) => !g.divisionId);
	if (!active && organizations.findActiveTeacherEntitlementGrant) {
		active =
			(await organizations.findActiveTeacherEntitlementGrant({
				organizationId,
				customerId: trimmed,
				divisionId,
			})) ?? undefined;
	}
	if (!active) {
		throw new AppError(
			"Selected teacher does not have an active membership for this division.",
			400,
		);
	}
	let name: string | null = null;
	if (organizations.findMembershipCustomerContacts) {
		const contacts = await organizations.findMembershipCustomerContacts(
			organizationId,
			[active.customerId],
		);
		name = contacts.get(active.customerId)?.name?.trim() || null;
	}
	return { membershipId: active.id, customerId: active.customerId, name };
}

export async function validateEnsembleAccompanist(
	organizations: EnsembleOrganizationCatalogPort,
	organizationId: string,
	rawAccompanistId: string | null | undefined,
): Promise<{
	membershipId: string;
	customerId: string;
	name: string | null;
} | null> {
	if (!rawAccompanistId?.trim()) return null;
	const trimmed = rawAccompanistId.trim();
	const grants = await organizations.listAccompanistMembershipGrants({
		organizationId,
		currentOnly: true,
	});
	const active = grants.find(
		(g) =>
			(g.id === trimmed || g.customerId === trimmed) &&
			isAccompanistMembershipGrantActive(g),
	);
	if (!active) {
		throw new AppError(
			"Selected accompanist does not hold a current accompanist membership.",
			400,
		);
	}
	return {
		membershipId: active.id,
		customerId: active.customerId,
		name: active.contact.name?.trim() || null,
	};
}

export async function validateEnsemblePieces(params: {
	pieces: RepertoirePiece[];
	festivalClass: FestivalClassConfiguration;
	subtype: RegistrationCatalogValue | null;
	organizationId: string;
	repertoire?: EnsembleRepertoirePort;
}): Promise<RepertoirePiece[]> {
	const { pieces, festivalClass, subtype, organizationId, repertoire } = params;
	if (!Array.isArray(pieces) || pieces.length === 0) {
		throw new AppError("Repertoire pieces must be a non-empty array.", 400);
	}
	if (pieces.length > festivalClass.maximumPerformancePieces) {
		throw new AppError(
			`Number of pieces (${pieces.length}) exceeds the maximum allowed (${festivalClass.maximumPerformancePieces}).`,
			400,
		);
	}
	const mustBeConcerto = doesClassRequireConcerto(festivalClass, subtype);
	const normalized: RepertoirePiece[] = [];
	for (const piece of pieces) {
		const title = piece.title.trim();
		const composer = piece.composer.trim();
		const catalogWorkId = piece.catalogWorkId?.trim() || undefined;
		if (!title || title.length > getRepertoireTitleLimit(catalogWorkId)) {
			throw new AppError("Repertoire piece title is invalid.", 400);
		}
		if (!composer || composer.length > 300) {
			throw new AppError(
				"Each repertoire piece must have a valid composer.",
				400,
			);
		}
		if (
			!Number.isSafeInteger(piece.durationSeconds) ||
			piece.durationSeconds <= 0
		) {
			throw new AppError(
				"Each repertoire piece must have a positive whole-number duration in seconds.",
				400,
			);
		}
		let finalTitle = title;
		let finalComposer = composer;
		if (catalogWorkId && repertoire) {
			const work = await repertoire.getCatalogWorkById(
				organizationId,
				catalogWorkId,
			);
			if (!work?.isActive) {
				throw new AppError(
					"Selected catalog work was not found or is inactive.",
					400,
					"catalog_work_invalid",
				);
			}
			if (mustBeConcerto && !isCatalogWorkClassifiedAsConcerto(work)) {
				throw new AppError(
					"The selected catalog work must be an active concerto.",
					400,
					"concerto_catalog_work_required",
				);
			}
			finalTitle = (work.displayTitle ?? work.title).trim() || title;
			finalComposer = work.composerName?.trim() || composer;
		} else if (mustBeConcerto && !catalogWorkId) {
			throw new AppError(
				"The selected catalog work must be an active concerto.",
				400,
				"concerto_catalog_work_required",
			);
		}
		const movement = piece.movement?.trim() || undefined;
		normalized.push({
			...(catalogWorkId ? { catalogWorkId } : {}),
			title: finalTitle,
			composer: finalComposer,
			...(movement ? { movement } : {}),
			durationSeconds: piece.durationSeconds,
		});
	}
	const totalMinutes =
		normalized.reduce((sum, p) => sum + p.durationSeconds, 0) / 60;
	if (totalMinutes > festivalClass.performanceMinutes) {
		throw new AppError(
			`Total performance duration (${totalMinutes} minutes) exceeds the maximum allowed of ${festivalClass.performanceMinutes} minutes.`,
			400,
		);
	}
	return normalized;
}

export function buildEnsembleSnapshot(params: {
	festivalId: string;
	festivalClass: FestivalClassConfiguration;
	divisionName: string | null;
	subtypeName: string | null;
	currencyCode: string;
	teacher: { membershipId: string; customerId: string; name: string | null };
	accompanist: {
		membershipId: string;
		customerId: string;
		name: string | null;
	} | null;
	pieces: RepertoirePiece[];
	capturedAtIso: string;
}): ClassRegistrationSnapshot {
	return {
		version: 1,
		capturedAtIso: params.capturedAtIso,
		class: {
			id: params.festivalClass.id,
			festivalId: params.festivalId,
			displayName: params.festivalClass.displayName,
			classSubtypeId: params.festivalClass.classSubtypeId,
			classSubtypeName: params.subtypeName,
			minimumAge: params.festivalClass.minimumAge,
			maximumAge: params.festivalClass.maximumAge,
			price: params.festivalClass.price,
			currencyCode: params.currencyCode,
			maximumPerformancePieces: params.festivalClass.maximumPerformancePieces,
			performanceMinutes: params.festivalClass.performanceMinutes,
			capacity: params.festivalClass.capacity,
		},
		division: {
			id: params.festivalClass.divisionId,
			name: params.divisionName,
		},
		instrument: "unknown",
		teacher: params.teacher,
		accompanist: params.accompanist,
		repertoire: params.pieces,
	};
}
