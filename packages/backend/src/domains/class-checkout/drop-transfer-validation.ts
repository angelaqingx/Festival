import { AppError, type ClassEntitlement } from "@festival/common";
import type { RegistrationCatalogRepository } from "../catalog-repertoire/index.js";
import type { CheckoutCommerceReadPort } from "./ports.js";

export type DropTransferOrgRepo = Pick<
	RegistrationCatalogRepository,
	| "findFestivalClassConfigurationById"
	| "listFestivalClassConfigurations"
	| "listRegistrationCatalogValues"
>;

export class AsyncLock {
	private readonly queues = new Map<string, Promise<void>>();

	async acquire<T>(
		keyOrKeys: string | readonly string[],
		fn: () => Promise<T>,
	): Promise<T> {
		const sortedKeys = Array.from(
			new Set(Array.isArray(keyOrKeys) ? keyOrKeys : [keyOrKeys]),
		).sort();

		let release: () => void = () => {};
		const lockPromise = new Promise<void>((resolve) => {
			release = resolve;
		});

		const currentTails = sortedKeys.map((key) =>
			(this.queues.get(key) ?? Promise.resolve()).catch(() => {}),
		);
		for (const key of sortedKeys) {
			this.queues.set(key, lockPromise);
		}

		await Promise.all(currentTails);

		try {
			return await fn();
		} finally {
			for (const key of sortedKeys) {
				if (this.queues.get(key) === lockPromise) {
					this.queues.delete(key);
				}
			}
			release();
		}
	}
}

export interface FestivalClassQueryCapability {
	findFestivalClassConfigurationById?: {
		(
			organizationId: string,
			festivalId: string,
			classId: string,
		): Promise<{ capacity: number } | null>;
		(
			organizationId: string,
			classId: string,
		): Promise<{ capacity: number } | null>;
	};
	getClassCapacity?(
		organizationId: string,
		festivalClassId: string,
	): Promise<{ capacity: number | null } | number | null>;
	getCapacity?(
		organizationIdOrClassId: string,
		festivalClassId?: string,
	): Promise<{ capacity: number | null } | number | null> | number | null;
	listFestivalClassConfigurations?(
		organizationId: string,
		festivalId: string,
		activeOnly?: boolean,
	): Promise<Array<{ id: string; capacity: number }>>;
	get?(classId: string): { capacity: number } | number | null;
}

export type ClassCapacityResolver =
	| FestivalClassQueryCapability
	| ((
			festivalClassId: string,
			organizationId?: string,
			festivalId?: string,
	  ) =>
			| Promise<number | { capacity: number | null } | null>
			| number
			| { capacity: number | null }
			| null)
	| Map<string, number | { capacity: number }>
	| Record<string, number | { capacity: number }>;

function extractCapacityNumber(value: unknown): number | null {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (
		value &&
		typeof value === "object" &&
		"capacity" in value &&
		typeof (value as { capacity: unknown }).capacity === "number"
	) {
		return (value as { capacity: number }).capacity;
	}
	return null;
}

export async function resolveClassCapacity(
	resolver: ClassCapacityResolver | undefined,
	organizationId: string,
	festivalId: string | undefined,
	festivalClassId: string,
): Promise<number | null> {
	if (!resolver) return null;
	if (typeof resolver === "function") {
		return extractCapacityNumber(
			await resolver(festivalClassId, organizationId, festivalId),
		);
	}
	if (resolver instanceof Map) {
		return extractCapacityNumber(resolver.get(festivalClassId));
	}
	if (
		typeof (resolver as FestivalClassQueryCapability).getClassCapacity ===
		"function"
	) {
		const res = await (
			resolver as FestivalClassQueryCapability
		).getClassCapacity?.(organizationId, festivalClassId);
		const num = extractCapacityNumber(res);
		if (num !== null) return num;
	}
	if (
		typeof (resolver as FestivalClassQueryCapability).getCapacity === "function"
	) {
		const res = await (resolver as FestivalClassQueryCapability).getCapacity?.(
			festivalClassId,
			organizationId,
		);
		const num = extractCapacityNumber(res);
		if (num !== null) return num;
	}
	const classResolver = resolver as FestivalClassQueryCapability;
	if (typeof classResolver.findFestivalClassConfigurationById === "function") {
		const found = festivalId
			? await classResolver.findFestivalClassConfigurationById(
					organizationId,
					festivalId,
					festivalClassId,
				)
			: await classResolver.findFestivalClassConfigurationById(
					organizationId,
					festivalClassId,
				);
		const num = extractCapacityNumber(found);
		if (num !== null) return num;
	}
	if (typeof (resolver as FestivalClassQueryCapability).get === "function") {
		return extractCapacityNumber(
			(resolver as FestivalClassQueryCapability).get?.(festivalClassId),
		);
	}
	const recordValue = (
		resolver as Record<string, number | { capacity: number } | undefined>
	)[festivalClassId];
	return extractCapacityNumber(recordValue);
}

export function entitlementStateSnapshot(
	entitlement: ClassEntitlement,
): Record<string, unknown> {
	return {
		festivalClassId: entitlement.festivalClassId,
		status: entitlement.status,
		festivalId: entitlement.festivalId,
		childId: entitlement.childId,
	};
}

export function assertDroppableEntitlement(
	entitlement: ClassEntitlement | null,
	festivalId?: string,
): asserts entitlement is ClassEntitlement {
	if (!entitlement) {
		throw new AppError("Class entitlement not found.", 404);
	}
	if (festivalId && entitlement.festivalId !== festivalId) {
		throw new AppError(
			"Class entitlement does not belong to this festival.",
			400,
		);
	}
	if (entitlement.status === "cancelled") {
		throw new AppError(
			'Cannot drop registration with status "cancelled".',
			409,
		);
	}
	if (
		entitlement.status !== "confirmed" &&
		entitlement.status !== "waitlisted"
	) {
		throw new AppError(
			`Cannot drop registration with status "${entitlement.status}".`,
			400,
		);
	}
}

export function assertPromotableEntitlement(
	entitlement: ClassEntitlement | null,
	festivalId?: string,
): asserts entitlement is ClassEntitlement {
	if (!entitlement) {
		throw new AppError("Class entitlement not found.", 404);
	}
	if (festivalId && entitlement.festivalId !== festivalId) {
		throw new AppError(
			"Class entitlement does not belong to this festival.",
			400,
		);
	}
	if (entitlement.status !== "waitlisted") {
		throw new AppError(
			`Cannot promote registration with status "${entitlement.status}".`,
			400,
		);
	}
}

export function assertTransferableEntitlement(
	entitlement: ClassEntitlement | null,
	targetFestivalClassId: string,
	festivalId?: string,
): asserts entitlement is ClassEntitlement {
	if (!entitlement) {
		throw new AppError("Class entitlement not found.", 404);
	}
	if (festivalId && entitlement.festivalId !== festivalId) {
		throw new AppError(
			"Class entitlement does not belong to this festival.",
			400,
		);
	}
	if (entitlement.festivalClassId === targetFestivalClassId) {
		throw new AppError(
			"Target festival class must be different from source festival class.",
			400,
		);
	}
	if (
		entitlement.status !== "confirmed" &&
		entitlement.status !== "waitlisted"
	) {
		throw new AppError(
			`Cannot transfer registration with status "${entitlement.status}".`,
			400,
		);
	}
}

export async function assertTargetClassInFestival(
	resolver: ClassCapacityResolver | undefined,
	organizationId: string,
	festivalId: string | undefined,
	targetFestivalClassId: string,
): Promise<number> {
	if (
		resolver &&
		typeof resolver === "object" &&
		"findFestivalClassConfigurationById" in resolver &&
		typeof resolver.findFestivalClassConfigurationById === "function"
	) {
		try {
			const fn = resolver.findFestivalClassConfigurationById as (
				org: string,
				clsOrFest: string,
			) => Promise<{ festivalId?: unknown } | null>;
			const found = await fn(organizationId, targetFestivalClassId);
			if (
				found &&
				festivalId &&
				typeof found.festivalId === "string" &&
				found.festivalId !== festivalId
			) {
				throw new AppError(
					"Target class does not belong to this festival.",
					400,
				);
			}
		} catch (error) {
			if (error instanceof AppError) throw error;
		}
	}
	const capacity = await resolveClassCapacity(
		resolver,
		organizationId,
		festivalId,
		targetFestivalClassId,
	);
	if (capacity === null || capacity < 0) {
		throw new AppError("Target class does not belong to this festival.", 400);
	}
	return capacity;
}

export async function resolveRequiredPrerequisiteClassIds(
	orgRepo: DropTransferOrgRepo | undefined,
	target: {
		organizationId: string;
		festivalId: string;
		festivalClassId: string;
	},
): Promise<Set<string> | null> {
	if (!orgRepo) return null;
	const targetClass = await orgRepo.findFestivalClassConfigurationById(
		target.organizationId,
		target.festivalId,
		target.festivalClassId,
	);
	if (!targetClass?.classSubtypeId) return null;
	const subtypes = await orgRepo.listRegistrationCatalogValues(
		target.organizationId,
		"class_subtype",
		false,
	);
	const subtype = subtypes.find((s) => s.id === targetClass.classSubtypeId);
	const requiredSubtypeId = subtype?.requiredSubtypeId?.trim();
	if (!requiredSubtypeId) return null;
	const festivalClasses = await orgRepo.listFestivalClassConfigurations(
		target.organizationId,
		target.festivalId,
		false,
	);
	const prereqClassIds = new Set<string>();
	for (const cls of festivalClasses) {
		if (
			cls.classSubtypeId === requiredSubtypeId &&
			cls.divisionId === targetClass.divisionId &&
			cls.minimumAge === targetClass.minimumAge &&
			cls.maximumAge === targetClass.maximumAge
		) {
			prereqClassIds.add(cls.id);
		}
	}
	return prereqClassIds;
}

export async function hasConfirmedPrerequisiteEntitlement(
	entitlements: CheckoutCommerceReadPort,
	params: {
		organizationId: string;
		festivalId: string;
		childId: string;
		prereqClassIds: ReadonlySet<string>;
	},
): Promise<boolean> {
	if (params.prereqClassIds.size === 0) return false;
	const confirmed = await entitlements.listClassEntitlements({
		organizationId: params.organizationId,
		festivalId: params.festivalId,
		childId: params.childId,
		status: "confirmed",
	});
	return confirmed.some(
		(e) =>
			e.status === "confirmed" &&
			e.festivalId === params.festivalId &&
			e.childId === params.childId &&
			params.prereqClassIds.has(e.festivalClassId),
	);
}

export async function assertPrerequisiteConfirmedForPromotion(params: {
	orgRepo?: DropTransferOrgRepo | undefined;
	entitlements: CheckoutCommerceReadPort;
	entitlement: ClassEntitlement;
}): Promise<void> {
	const { orgRepo, entitlements, entitlement } = params;
	const prereqClassIds = await resolveRequiredPrerequisiteClassIds(orgRepo, {
		organizationId: entitlement.organizationId,
		festivalId: entitlement.festivalId,
		festivalClassId: entitlement.festivalClassId,
	});
	if (prereqClassIds === null) return;
	const hasPrereq = await hasConfirmedPrerequisiteEntitlement(entitlements, {
		organizationId: entitlement.organizationId,
		festivalId: entitlement.festivalId,
		childId: entitlement.childId,
		prereqClassIds,
	});
	if (!hasPrereq) {
		throw new AppError(
			"Cannot promote registration before required prerequisite class is confirmed.",
			409,
			"prerequisite_not_confirmed",
		);
	}
}

export async function selectEligibleWaitlistCandidate(
	params: {
		orgRepo?: DropTransferOrgRepo | undefined;
		entitlements: CheckoutCommerceReadPort;
	},
	orderedWaitlisted: readonly ClassEntitlement[],
): Promise<ClassEntitlement | null> {
	const first = orderedWaitlisted[0];
	if (!first) return null;
	const prereqClassIds = await resolveRequiredPrerequisiteClassIds(
		params.orgRepo,
		{
			organizationId: first.organizationId,
			festivalId: first.festivalId,
			festivalClassId: first.festivalClassId,
		},
	);
	if (prereqClassIds === null) return first;
	for (const candidate of orderedWaitlisted) {
		const eligible = await hasConfirmedPrerequisiteEntitlement(
			params.entitlements,
			{
				organizationId: candidate.organizationId,
				festivalId: candidate.festivalId,
				childId: candidate.childId,
				prereqClassIds,
			},
		);
		if (eligible) return candidate;
	}
	return null;
}
