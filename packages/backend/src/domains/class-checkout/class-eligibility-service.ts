import {
	AppError,
	type ClassEntitlement,
	type ClassRegistrationRecord,
	type EvaluatePurchaseEligibilityResponse,
	evaluatePurchaseEligibility,
	type FestivalClassConfiguration,
	type FestivalClassWaitlistEntry,
	type FestivalRecord,
	isFestivalRegistrationOpen,
	type ProposedPurchaseLineItem,
	type PurchaseEligibilityMode,
	type RegistrationCatalogValue,
} from "@festival/common";
import type { ClassRegistrationRepository } from "../class-registration/index.js";
import type { EnsembleRegistrationRepository } from "../ensemble-registration/index.js";
import { buildEligibilityRejectionError } from "./class-checkout-validation-helpers.js";
import { applyEnsembleEligibilityChecks } from "./class-eligibility-ensemble-helpers.js";
import {
	type ActiveWaitlistEntryRef,
	applyOfferedRegistrationBypasses,
	collectActiveWaitlistEntries,
	mergeRegisteredEntitlements,
} from "./class-eligibility-helpers.js";
import type {
	CheckoutCatalogReadPort,
	CheckoutChildRecord,
	CheckoutCommerceReadPort,
	CheckoutCustomerIdentityPort,
	CheckoutOrganizationReadPort,
} from "./ports.js";
import type { WaitlistRepository } from "./waitlist-repository.js";

export type EligibilityClassRegistrationReadPort = Pick<
	ClassRegistrationRepository,
	"listByParent"
>;

export type EligibilityWaitlistReadPort = Pick<
	WaitlistRepository,
	"listEntriesForParent"
>;

export interface EvaluatePurchaseEligibilityInput {
	organizationId: string;
	customerId: string;
	festivalId?: string;
	festivalShortName?: string;
	items: ProposedPurchaseLineItem[];
	mode?: PurchaseEligibilityMode;
}

export interface EligibilityLookups {
	children?: Map<string, CheckoutChildRecord>;
	festival?: FestivalRecord;
	isRegistrationOpen?: boolean;
	classes?: FestivalClassConfiguration[];
	subtypes?: RegistrationCatalogValue[];
	entitlements?: ClassEntitlement[];
	classRegistrations?: ClassRegistrationRecord[];
	waitlistEntries?: FestivalClassWaitlistEntry[];
}

export class ClassEligibilityService {
	private readonly now: () => Date;

	constructor(
		private readonly organizations: CheckoutOrganizationReadPort,
		private readonly catalog: CheckoutCatalogReadPort,
		private readonly customers: CheckoutCustomerIdentityPort,
		private readonly commerce?: CheckoutCommerceReadPort,
		now: () => Date = () => new Date(),
		private readonly classRegistrations?: EligibilityClassRegistrationReadPort,
		private readonly ensembleRegistrations?: EnsembleRegistrationRepository,
		private readonly waitlistRepo?: EligibilityWaitlistReadPort,
	) {
		this.now = now;
	}

	async evaluateEligibility(
		input: EvaluatePurchaseEligibilityInput,
		preloaded?: EligibilityLookups,
	): Promise<EvaluatePurchaseEligibilityResponse> {
		if (!input.customerId?.trim()) {
			throw new AppError("Customer ID is required.", 400);
		}
		if (!input.items || input.items.length === 0) {
			return { isEligible: true, eligible: true, results: [], items: [] };
		}
		const uniqueChildIds = Array.from(
			new Set(input.items.map((item) => item.childId)),
		);
		await this.verifyOwnedChildren(
			input.organizationId,
			input.customerId,
			uniqueChildIds,
			preloaded?.children,
		);
		const targetFestival =
			preloaded?.festival ??
			(await this.resolveTargetFestival(
				input.organizationId,
				input.festivalId,
				input.festivalShortName,
			));
		const isRegistrationOpen =
			preloaded?.isRegistrationOpen ??
			(await this.computeRegistrationOpen(
				input.organizationId,
				targetFestival,
			));
		const {
			classes,
			subtypes,
			activeEntitlements,
			parentRegistrations,
			activeWaitlistEntries,
		} = await this.loadEligibilityResources(
			input,
			targetFestival.id,
			uniqueChildIds,
			preloaded,
		);
		const resolvedItems = applyOfferedRegistrationBypasses(
			input.items,
			parentRegistrations,
			input.customerId,
			targetFestival.id,
		);
		const baseEligibility = evaluatePurchaseEligibility({
			organizationId: input.organizationId,
			festivalId: targetFestival.id,
			items: resolvedItems,
			classes,
			subtypes,
			activeEntitlements,
			activeWaitlistEntries,
			isRegistrationOpen,
			mode: input.mode,
		});
		return applyEnsembleEligibilityChecks({
			organizationId: input.organizationId,
			items: resolvedItems,
			results: baseEligibility.results,
			classes,
			subtypes,
			isRegistrationOpen,
			mode: input.mode,
			ensembleRegistrations: this.ensembleRegistrations,
		});
	}

	private async loadEligibilityResources(
		input: EvaluatePurchaseEligibilityInput,
		festivalId: string,
		uniqueChildIds: string[],
		preloaded?: EligibilityLookups,
	) {
		const uniqueClassIds = Array.from(
			new Set(input.items.map((item) => item.festivalClassId)),
		);
		const [
			initialClasses,
			subtypes,
			legacyEntitlements,
			parentRegistrations,
			parentWaitlistEntries,
		] = await Promise.all([
			preloaded?.classes
				? Promise.resolve(preloaded.classes)
				: this.loadClasses(input.organizationId, festivalId, uniqueClassIds),
			preloaded?.subtypes
				? Promise.resolve(preloaded.subtypes)
				: this.catalog.listRegistrationCatalogValues(
						input.organizationId,
						"class_subtype",
						false,
					),
			preloaded?.entitlements
				? Promise.resolve(preloaded.entitlements)
				: this.loadEntitlements(
						input.organizationId,
						festivalId,
						uniqueClassIds,
						uniqueChildIds,
					),
			preloaded?.classRegistrations
				? Promise.resolve(preloaded.classRegistrations)
				: this.loadParentRegistrations(
						input.organizationId,
						input.customerId,
						festivalId,
					),
			preloaded?.waitlistEntries
				? Promise.resolve(preloaded.waitlistEntries)
				: this.loadParentWaitlistEntries(
						input.organizationId,
						input.customerId,
						festivalId,
					),
		]);
		const activeEntitlements = mergeRegisteredEntitlements(
			legacyEntitlements,
			parentRegistrations,
		);
		const activeWaitlistEntries = collectActiveWaitlistEntries(
			parentRegistrations,
			parentWaitlistEntries,
			activeEntitlements,
		);
		const classes = await this.collectEligibilityClasses(
			input.organizationId,
			festivalId,
			initialClasses,
			subtypes,
			activeEntitlements,
			activeWaitlistEntries,
		);
		return {
			classes,
			subtypes,
			activeEntitlements,
			parentRegistrations,
			activeWaitlistEntries,
		};
	}

	private async collectEligibilityClasses(
		organizationId: string,
		festivalId: string,
		initialClasses: FestivalClassConfiguration[],
		subtypes: RegistrationCatalogValue[],
		activeEntitlements: ClassEntitlement[],
		activeWaitlistEntries: ActiveWaitlistEntryRef[],
	): Promise<FestivalClassConfiguration[]> {
		const classesById = new Map<string, FestivalClassConfiguration>();
		for (const item of initialClasses) {
			classesById.set(item.id, item);
		}
		const subtypeIdsWithPrerequisite = new Set(
			subtypes
				.filter((s) => Boolean(s.requiredSubtypeId?.trim()))
				.map((s) => s.id),
		);
		const needsPrerequisiteClasses =
			subtypeIdsWithPrerequisite.size > 0 &&
			initialClasses.some(
				(cls) =>
					cls.classSubtypeId &&
					subtypeIdsWithPrerequisite.has(cls.classSubtypeId),
			);
		if (
			needsPrerequisiteClasses &&
			typeof this.catalog.listFestivalClassConfigurations === "function"
		) {
			const festivalClasses =
				await this.catalog.listFestivalClassConfigurations(
					organizationId,
					festivalId,
					true,
				);
			for (const item of festivalClasses) {
				if (!classesById.has(item.id)) classesById.set(item.id, item);
			}
		}
		const extraClassIds = Array.from(
			new Set(
				[
					...activeEntitlements.map((ent) => ent.festivalClassId),
					...activeWaitlistEntries.map((entry) => entry.festivalClassId),
				].filter((id) => !classesById.has(id)),
			),
		);
		const extraClasses =
			extraClassIds.length > 0
				? await this.loadClasses(organizationId, festivalId, extraClassIds)
				: [];
		for (const item of extraClasses) {
			if (!classesById.has(item.id)) classesById.set(item.id, item);
		}
		return Array.from(classesById.values());
	}

	private async loadParentRegistrations(
		organizationId: string,
		parentCustomerId: string,
		festivalId: string,
	): Promise<ClassRegistrationRecord[]> {
		if (!this.classRegistrations) return [];
		return this.classRegistrations.listByParent(
			organizationId,
			parentCustomerId,
			festivalId,
		);
	}

	private async loadParentWaitlistEntries(
		organizationId: string,
		parentCustomerId: string,
		festivalId: string,
	): Promise<FestivalClassWaitlistEntry[]> {
		if (!this.waitlistRepo) return [];
		return this.waitlistRepo.listEntriesForParent(
			organizationId,
			parentCustomerId,
			festivalId,
		);
	}

	private async verifyOwnedChildren(
		organizationId: string,
		customerId: string,
		childIds: string[],
		preloaded?: Map<string, CheckoutChildRecord>,
	): Promise<void> {
		if (preloaded) {
			for (const id of childIds) {
				const child = preloaded.get(id);
				if (!child) {
					throw new AppError("Child not found.", 404);
				}
				if (child.archivedAt != null) {
					throw new AppError(
						"Archived performer profiles cannot be registered for classes.",
						409,
					);
				}
			}
			return;
		}
		const fetched = this.customers.findChildrenByIds
			? await this.customers.findChildrenByIds(
					organizationId,
					customerId,
					childIds,
				)
			: await this.customers.listChildren(organizationId, customerId, {
					includeArchived: true,
				});
		const byId = new Map(fetched.map((c) => [c.id, c]));
		for (const id of childIds) {
			const child = byId.get(id);
			if (!child) {
				throw new AppError("Child not found.", 404);
			}
			if (child.archivedAt != null) {
				throw new AppError(
					"Archived performer profiles cannot be registered for classes.",
					409,
				);
			}
		}
	}

	private async resolveTargetFestival(
		organizationId: string,
		festivalId?: string,
		festivalShortName?: string,
	): Promise<FestivalRecord> {
		if (festivalShortName?.trim()) {
			const byShort = await this.catalog.findFestivalByShortName(
				organizationId,
				festivalShortName.trim(),
			);
			if (byShort) return byShort;
		}
		const festivals = await this.catalog.listFestivals(organizationId);
		const found = festivalId
			? festivals.find((f) => f.id === festivalId)
			: (festivals.find((f) => f.isPrimary) ?? festivals[0]);
		if (!found) {
			throw new AppError("Festival not found.", 404);
		}
		return found;
	}

	private async computeRegistrationOpen(
		organizationId: string,
		festival: FestivalRecord,
	): Promise<boolean> {
		const timezone =
			(await this.organizations.getOrganizationTimezone(organizationId)) ||
			"UTC";
		return isFestivalRegistrationOpen(festival, this.now(), timezone);
	}

	private async loadClasses(
		organizationId: string,
		festivalId: string,
		classIds: string[],
	): Promise<FestivalClassConfiguration[]> {
		if (classIds.length === 0) return [];
		if (this.catalog.findFestivalClassConfigurationsByIds) {
			return this.catalog.findFestivalClassConfigurationsByIds(
				organizationId,
				festivalId,
				classIds,
			);
		}
		return this.catalog.listFestivalClassConfigurations(
			organizationId,
			festivalId,
			false,
		);
	}

	private async loadEntitlements(
		organizationId: string,
		festivalId: string,
		classIds: string[],
		childIds: string[],
	): Promise<ClassEntitlement[]> {
		if (!this.commerce) return [];
		if (childIds.length > 0 && this.commerce.supportsClassOrChildFilter) {
			return this.commerce.listClassEntitlements({
				organizationId,
				festivalId,
				festivalClassIds: classIds,
				orChildIds: childIds,
			});
		}
		const [byClasses, byChildren] = await Promise.all([
			this.commerce.listClassEntitlements({
				organizationId,
				festivalId,
				festivalClassIds: classIds,
			}),
			childIds.length > 0
				? this.commerce.listClassEntitlements({
						organizationId,
						festivalId,
						childIds,
					})
				: Promise.resolve([]),
		]);
		const merged = new Map<string, ClassEntitlement>();
		for (const item of [...byClasses, ...byChildren]) {
			merged.set(item.id, item);
		}
		return Array.from(merged.values());
	}
}

export { buildEligibilityRejectionError };
