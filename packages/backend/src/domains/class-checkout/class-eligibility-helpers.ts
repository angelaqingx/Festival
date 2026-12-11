import type {
	ClassEntitlement,
	ClassRegistrationRecord,
	FestivalClassWaitlistEntry,
	ProposedPurchaseLineItem,
} from "@festival/common";

export interface ActiveWaitlistEntryRef {
	childId: string;
	festivalClassId: string;
}

function registrationToConfirmedEntitlement(
	reg: ClassRegistrationRecord,
): ClassEntitlement {
	return {
		id: reg.id,
		organizationId: reg.organizationId,
		festivalId: reg.festivalId,
		festivalClassId: reg.festivalClassId,
		parentCustomerId: reg.parentCustomerId,
		childId: reg.childId,
		checkoutIntentId: reg.checkoutIntentId ?? "",
		checkoutIntentLineId: reg.checkoutIntentLineId,
		shopifyOrderGid: reg.shopifyOrderGid ?? "",
		shopifyOrderLineGid: reg.shopifyOrderLineGid ?? "",
		paidAmountCents: reg.paidAmountCents ?? 0,
		paidCurrencyCode: reg.paidCurrencyCode ?? "USD",
		status: "confirmed",
		admittedCartReference: reg.admittedCartReference,
		capacityAtAllocation: reg.capacityAtAllocation,
		placedCountBeforeAllocation: reg.placedCountBeforeAllocation,
		createdAt: reg.createdAt,
		updatedAt: reg.updatedAt,
	};
}

export function mergeRegisteredEntitlements(
	baseEntitlements: ClassEntitlement[],
	registrations: ClassRegistrationRecord[],
): ClassEntitlement[] {
	if (registrations.length === 0) return baseEntitlements;
	const merged = [...baseEntitlements];
	const existingIds = new Set(baseEntitlements.map((e) => e.id));
	const existingOrderLines = new Set(
		baseEntitlements.map((e) => e.shopifyOrderLineGid).filter(Boolean),
	);
	const confirmedKeys = new Set(
		baseEntitlements
			.filter((e) => e.status === "confirmed")
			.map((e) => `${e.festivalId}:${e.festivalClassId}:${e.childId}`),
	);
	for (const reg of registrations) {
		if (reg.state !== "registered") continue;
		const key = `${reg.festivalId}:${reg.festivalClassId}:${reg.childId}`;
		if (
			existingIds.has(reg.id) ||
			confirmedKeys.has(key) ||
			(reg.shopifyOrderLineGid &&
				existingOrderLines.has(reg.shopifyOrderLineGid))
		) {
			continue;
		}
		merged.push(registrationToConfirmedEntitlement(reg));
		existingIds.add(reg.id);
		confirmedKeys.add(key);
		if (reg.shopifyOrderLineGid) {
			existingOrderLines.add(reg.shopifyOrderLineGid);
		}
	}
	return merged;
}

export function applyOfferedRegistrationBypasses(
	items: ProposedPurchaseLineItem[],
	registrations: ClassRegistrationRecord[],
	parentCustomerId: string,
	festivalId: string,
): ProposedPurchaseLineItem[] {
	if (registrations.length === 0) return items;
	const offeredById = new Map<string, ClassRegistrationRecord>();
	for (const reg of registrations) {
		if (
			reg.state === "available_for_registration" &&
			reg.parentCustomerId === parentCustomerId &&
			reg.festivalId === festivalId
		) {
			offeredById.set(reg.id, reg);
		}
	}
	if (offeredById.size === 0) return items;
	return items.map((item) => {
		if (item.bypassWindowAndCapacity) return item;
		const registrationId = item.classRegistrationId?.trim();
		if (!registrationId) return item;
		const matched = offeredById.get(registrationId);
		if (
			matched &&
			matched.childId === item.childId &&
			matched.festivalClassId === item.festivalClassId
		) {
			return { ...item, bypassWindowAndCapacity: true };
		}
		return item;
	});
}

export function collectActiveWaitlistEntries(
	parentRegistrations: ClassRegistrationRecord[],
	waitlistEntries: FestivalClassWaitlistEntry[],
	activeEntitlements: ClassEntitlement[],
): ActiveWaitlistEntryRef[] {
	const seen = new Set<string>();
	const result: ActiveWaitlistEntryRef[] = [];
	const addEntry = (childId: string, festivalClassId: string) => {
		const key = `${childId}:${festivalClassId}`;
		if (seen.has(key)) return;
		seen.add(key);
		result.push({ childId, festivalClassId });
	};
	for (const reg of parentRegistrations) {
		if (reg.state === "waitlist") {
			addEntry(reg.childId, reg.festivalClassId);
		}
	}
	for (const entry of waitlistEntries) {
		if (entry.status === "active") {
			addEntry(entry.childId, entry.festivalClassId);
		}
	}
	for (const ent of activeEntitlements) {
		if (ent.status === "waitlisted") {
			addEntry(ent.childId, ent.festivalClassId);
		}
	}
	return result;
}
