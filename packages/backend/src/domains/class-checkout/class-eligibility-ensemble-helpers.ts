import {
	type ClassEligibilityResult,
	type EnsembleEligibilityBlocker,
	evaluateEnsembleEligibility,
	type FestivalClassConfiguration,
	isCandidateLineItem,
	type ProposedPurchaseLineItem,
	type PurchaseEligibilityMode,
	type RegistrationCatalogValue,
} from "@festival/common";
import type { EnsembleRegistrationRepository } from "../ensemble-registration/index.js";

export interface ApplyEnsembleEligibilityParams {
	organizationId: string;
	items: readonly ProposedPurchaseLineItem[];
	results: readonly ClassEligibilityResult[];
	classes: readonly FestivalClassConfiguration[];
	subtypes: readonly RegistrationCatalogValue[];
	isRegistrationOpen: boolean;
	mode?: PurchaseEligibilityMode;
	ensembleRegistrations?: EnsembleRegistrationRepository;
}

function buildMissingDraftBlocker(
	targetClass: FestivalClassConfiguration,
	groupName: string,
): EnsembleEligibilityBlocker {
	return {
		kind: "missing_draft",
		groupName,
		currentCount: 0,
		requiredMinimum: targetClass.minimumPerformers,
		requiredMaximum: targetClass.maximumPerformers,
		oldestAge: null,
		classMinimumAge: targetClass.minimumAge,
		classMaximumAge: targetClass.maximumAge,
	};
}

function buildRosterBlocker(params: {
	groupName: string;
	targetClass: FestivalClassConfiguration;
	memberCount: number;
	oldestAge: number | null;
	sizeEligible: boolean;
}): EnsembleEligibilityBlocker {
	const { groupName, targetClass, memberCount, oldestAge, sizeEligible } =
		params;
	const kind = !sizeEligible
		? memberCount < targetClass.minimumPerformers
			? "below_minimum"
			: "above_maximum"
		: "age_band_mismatch";
	return {
		kind,
		groupName,
		currentCount: memberCount,
		requiredMinimum: targetClass.minimumPerformers,
		requiredMaximum: targetClass.maximumPerformers,
		oldestAge,
		classMinimumAge: targetClass.minimumAge,
		classMaximumAge: targetClass.maximumAge,
	};
}

function recomputeOverallEligibility(params: {
	items: readonly ProposedPurchaseLineItem[];
	results: readonly ClassEligibilityResult[];
	isRegistrationOpen: boolean;
	mode?: PurchaseEligibilityMode;
}): boolean {
	const { items, results, isRegistrationOpen, mode } = params;
	if (mode === "advisory" && items.some(isCandidateLineItem)) {
		const nonCandidates = results.filter(
			(_, index) => !isCandidateLineItem(items[index]),
		);
		const checked = nonCandidates.length > 0 ? nonCandidates : results;
		return (
			(items.length > 0 || isRegistrationOpen) &&
			checked.every((r) => r.reasonCode === "AVAILABLE" && r.isEligible)
		);
	}
	return (
		(items.length > 0 || isRegistrationOpen) &&
		results.every((r) => r.reasonCode === "AVAILABLE" && r.isEligible)
	);
}

export async function applyEnsembleEligibilityChecks(
	params: ApplyEnsembleEligibilityParams,
): Promise<{
	isEligible: boolean;
	eligible: boolean;
	results: ClassEligibilityResult[];
	items: ClassEligibilityResult[];
}> {
	const {
		organizationId,
		items,
		results,
		classes,
		subtypes,
		isRegistrationOpen,
		mode,
		ensembleRegistrations,
	} = params;
	if (!ensembleRegistrations) {
		const isEligible = recomputeOverallEligibility({
			items,
			results,
			isRegistrationOpen,
			mode,
		});
		return {
			isEligible,
			eligible: isEligible,
			results: [...results],
			items: [...results],
		};
	}

	const classById = new Map(classes.map((c) => [c.id, c]));
	const subtypeById = new Map(subtypes.map((s) => [s.id, s]));

	const updatedResults = await Promise.all(
		results.map(async (result, index) => {
			if (!result.isEligible) return result;
			const item = items[index];
			if (!item) return result;
			const targetClass = classById.get(item.festivalClassId);
			if (!targetClass) return result;
			const subtype = subtypeById.get(targetClass.classSubtypeId);
			const isCollaborative = Boolean(subtype?.collaborative);
			const registrationId = item.classRegistrationId?.trim();
			const group = registrationId
				? await ensembleRegistrations.findByRegistrationId(
						organizationId,
						registrationId,
					)
				: null;
			if (!isCollaborative && !group) return result;
			if (!registrationId || !group) {
				return {
					...result,
					eligible: false,
					isEligible: false,
					reasonCode: "CLASS_NOT_AVAILABLE" as const,
					message:
						"An ensemble draft group is required before checking out this collaborative class.",
					ensembleBlocker: buildMissingDraftBlocker(
						targetClass,
						targetClass.displayName,
					),
				};
			}
			const roster = await ensembleRegistrations.listRoster(
				organizationId,
				group.id,
			);
			if (!roster) {
				return {
					...result,
					eligible: false,
					isEligible: false,
					reasonCode: "CLASS_NOT_AVAILABLE" as const,
					message: "Ensemble group roster could not be loaded.",
					ensembleBlocker: buildMissingDraftBlocker(
						targetClass,
						group.performingGroupName,
					),
				};
			}
			const missingAge = roster.members.some((m) => m.age === null);
			if (missingAge) {
				const blocker = buildRosterBlocker({
					groupName: group.performingGroupName,
					targetClass,
					memberCount: roster.members.length,
					oldestAge: null,
					sizeEligible:
						roster.members.length >= targetClass.minimumPerformers &&
						roster.members.length <= targetClass.maximumPerformers,
				});
				return {
					...result,
					eligible: false,
					isEligible: false,
					reasonCode: "CLASS_NOT_AVAILABLE" as const,
					message:
						"All active ensemble performers must have an active age snapshot.",
					ensembleBlocker: blocker,
				};
			}
			const evaluation = evaluateEnsembleEligibility({
				memberAges: roster.members.map((m) => m.age as number),
				minimumAge: targetClass.minimumAge,
				maximumAge: targetClass.maximumAge,
				minimumPerformers: targetClass.minimumPerformers,
				maximumPerformers: targetClass.maximumPerformers,
			});
			if (evaluation.eligible) return result;
			return {
				...result,
				eligible: false,
				isEligible: false,
				reasonCode: "CLASS_NOT_AVAILABLE" as const,
				message: evaluation.reasons.join(" "),
				ensembleBlocker: buildRosterBlocker({
					groupName: group.performingGroupName,
					targetClass,
					memberCount: evaluation.memberCount,
					oldestAge: evaluation.oldestAge,
					sizeEligible: evaluation.sizeEligible,
				}),
			};
		}),
	);

	const isEligible = recomputeOverallEligibility({
		items,
		results: updatedResults,
		isRegistrationOpen,
		mode,
	});
	return {
		isEligible,
		eligible: isEligible,
		results: updatedResults,
		items: updatedResults,
	};
}
