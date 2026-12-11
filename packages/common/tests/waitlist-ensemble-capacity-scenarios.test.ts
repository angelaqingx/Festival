import { describe, expect, it } from "bun:test";
import type {
	ClassEntitlement,
	FestivalClassConfiguration,
	ProposedPurchaseLineItem,
	RegistrationCatalogValue,
} from "../src/index.js";
import {
	evaluateClassCapacityStatus,
	evaluatePurchaseEligibility,
} from "../src/index.js";

const ORG_ID = "org-1";
const FESTIVAL_ID = "fest-1";
const DIVISION_A = "div-piano";
const DIVISION_B = "div-strings";
const SUBTYPE_SOLO = "sub-solo";
const SUBTYPE_CONCERTO = "sub-concerto";
const SUBTYPE_ENSEMBLE = "sub-ensemble";
const ISO = "2026-01-01T00:00:00.000Z";

function createSubtype(
	id: string,
	displayName: string,
	requiredSubtypeId: string | null = null,
	collaborative = false,
): RegistrationCatalogValue {
	return {
		id,
		organizationId: ORG_ID,
		displayName,
		isActive: true,
		displayOrder: 1,
		requiredSubtypeId,
		collaborative,
		createdAtIso: ISO,
		updatedAtIso: ISO,
	};
}

function createClass(
	id: string,
	classSubtypeId: string,
	opts: Partial<FestivalClassConfiguration> = {},
): FestivalClassConfiguration {
	return {
		id,
		organizationId: ORG_ID,
		festivalId: FESTIVAL_ID,
		displayName: `Class ${id}`,
		classSubtypeId,
		divisionId: DIVISION_A,
		minimumAge: 8,
		maximumAge: 10,
		price: "50.00",
		maximumPerformancePieces: 1,
		performanceMinutes: 10,
		capacity: 10,
		isActive: true,
		shopifyProductGid: "gid://shopify/Product/1",
		shopifyVariantGid: "gid://shopify/ProductVariant/1",
		createdAtIso: ISO,
		updatedAtIso: ISO,
		...opts,
	};
}

function createEntitlement(
	festivalClassId: string,
	childId: string,
	status: ClassEntitlement["status"] = "confirmed",
): ClassEntitlement {
	return {
		id: `ent-${festivalClassId}-${childId}`,
		organizationId: ORG_ID,
		festivalId: FESTIVAL_ID,
		festivalClassId,
		parentCustomerId: "cust-1",
		childId,
		checkoutIntentId: "intent-1",
		shopifyOrderGid: "gid://shopify/Order/1",
		shopifyOrderLineGid: "gid://shopify/LineItem/1",
		paidAmountCents: 5000,
		paidCurrencyCode: "USD",
		status,
		createdAt: ISO,
		updatedAt: ISO,
	};
}

const fillClass = (classId: string, count: number, prefix = "other") =>
	Array.from({ length: count }, (_, i) =>
		createEntitlement(classId, `${prefix}-${i + 1}`, "confirmed"),
	);

const line = (
	festivalClassId: string,
	childId = "child-1",
	extra: Partial<ProposedPurchaseLineItem> = {},
): ProposedPurchaseLineItem => ({ childId, festivalClassId, ...extra });

describe("waitlist, ensemble, and capacity scenarios", () => {
	const subtypes = [
		createSubtype(SUBTYPE_SOLO, "Solo"),
		createSubtype(SUBTYPE_CONCERTO, "Concerto", SUBTYPE_SOLO),
		createSubtype(SUBTYPE_ENSEMBLE, "Ensemble", null, true),
	];
	const solo = createClass("class-solo", SUBTYPE_SOLO, { capacity: 2 });
	const concerto = createClass("class-concerto", SUBTYPE_CONCERTO, {
		capacity: 2,
	});
	const ensemble = createClass("class-ensemble", SUBTYPE_ENSEMBLE, {
		capacity: 2,
	});
	const defaultClasses = [solo, concerto, ensemble];

	const evaluate = (
		items: ProposedPurchaseLineItem[],
		activeEntitlements: ClassEntitlement[] = [],
		opts: {
			classes?: FestivalClassConfiguration[];
			activeWaitlistEntries?: ReadonlyArray<{
				childId: string;
				festivalClassId: string;
			}>;
		} = {},
	) =>
		evaluatePurchaseEligibility({
			organizationId: ORG_ID,
			festivalId: FESTIVAL_ID,
			items,
			classes: opts.classes ?? defaultClasses,
			subtypes,
			activeEntitlements,
			activeWaitlistEntries: opts.activeWaitlistEntries,
		});

	it("1. Subcase 1a: Solo full, child on Solo waitlist, Concerto open -> MISSING_PREREQUISITE, open, waitlistEligible true", () => {
		const res = evaluate([line(concerto.id)], fillClass(solo.id, 3), {
			activeWaitlistEntries: [{ childId: "child-1", festivalClassId: solo.id }],
		});
		expect(res.isEligible).toBe(false);
		expect(res.results[0]).toMatchObject({
			eligible: false,
			reasonCode: "MISSING_PREREQUISITE",
			availability: "open",
			waitlistEligible: true,
		});
	});

	it("2. Subcase 1b: Solo full, child on Solo waitlist, Concerto full -> MISSING_PREREQUISITE, waitlist, waitlistEligible true", () => {
		const res = evaluate(
			[line(concerto.id)],
			[
				...fillClass(solo.id, 2, "solo"),
				...fillClass(concerto.id, 2, "concerto"),
			],
			{
				activeWaitlistEntries: [
					{ childId: "child-1", festivalClassId: solo.id },
				],
			},
		);
		expect(res.isEligible).toBe(false);
		expect(res.results[0]).toMatchObject({
			eligible: false,
			reasonCode: "MISSING_PREREQUISITE",
			availability: "waitlist",
			waitlistEligible: true,
		});
	});

	it("2b. Solo full, child NOT waitlisted -> MISSING_PREREQUISITE with waitlistEligible false (Concerto open and full)", () => {
		const concertoOpen = evaluate([line(concerto.id)], fillClass(solo.id, 2), {
			activeWaitlistEntries: [],
		});
		expect(concertoOpen.isEligible).toBe(false);
		expect(concertoOpen.results[0]).toMatchObject({
			eligible: false,
			reasonCode: "MISSING_PREREQUISITE",
			availability: "open",
			waitlistEligible: false,
		});

		const concertoFull = evaluate(
			[line(concerto.id)],
			[
				...fillClass(solo.id, 2, "solo"),
				...fillClass(concerto.id, 2, "concerto"),
			],
			{ activeWaitlistEntries: [] },
		);
		expect(concertoFull.isEligible).toBe(false);
		expect(concertoFull.results[0]).toMatchObject({
			eligible: false,
			reasonCode: "MISSING_PREREQUISITE",
			availability: "waitlist",
			waitlistEligible: false,
		});
	});

	it("keeps the Concerto waitlist visible and identifies a Solo that is only in the cart", () => {
		const items = [line(solo.id), line(concerto.id)];
		const fullConcerto = fillClass(concerto.id, 2);

		const cartOnly = evaluate(items, fullConcerto);
		expect(cartOnly.results[1]).toMatchObject({
			reasonCode: "SOLD_OUT",
			waitlistEligible: true,
			waitlistRequiredPrerequisite: {
				requiredSubtypeId: SUBTYPE_SOLO,
				requiredSubtypeName: "Solo",
			},
		});

		const queued = evaluate(items, fullConcerto, {
			activeWaitlistEntries: [{ childId: "child-1", festivalClassId: solo.id }],
		});
		const confirmed = evaluate(items, [
			...fullConcerto,
			createEntitlement(solo.id, "child-1"),
		]);
		for (const result of [queued, confirmed]) {
			expect(result.results[1]).toMatchObject({
				reasonCode: "SOLD_OUT",
				waitlistEligible: true,
			});
			expect(result.results[1]?.waitlistRequiredPrerequisite).toBeUndefined();
		}
	});

	it("3. Ensemble with capacity remains AVAILABLE and open in both Subcase 1a and 1b", () => {
		const subcase1a = evaluate([line(ensemble.id)], fillClass(solo.id, 2));
		const subcase1b = evaluate(
			[line(ensemble.id)],
			[
				...fillClass(solo.id, 2, "solo"),
				...fillClass(concerto.id, 2, "concerto"),
			],
		);
		for (const res of [subcase1a, subcase1b]) {
			expect(res.isEligible).toBe(true);
			expect(res.results[0]).toMatchObject({
				eligible: true,
				reasonCode: "AVAILABLE",
				availability: "open",
			});
		}
	});

	it("4. Ensemble at or above capacity returns SOLD_OUT with waitlist availability", () => {
		for (const placed of [2, 3]) {
			const res = evaluate([line(ensemble.id)], fillClass(ensemble.id, placed));
			expect(res.isEligible).toBe(false);
			expect(res.results[0]).toMatchObject({
				eligible: false,
				reasonCode: "SOLD_OUT",
				availability: "waitlist",
			});
		}
	});

	it("5. Capacity boundaries: capacity - 1, exact capacity, over-capacity, and capacity 0", () => {
		expect(evaluateClassCapacityStatus(5, 4)).toEqual({
			capacity: 5,
			placedCount: 4,
			remainingSpots: 1,
			isOverCapacity: false,
			availability: "open",
		});
		expect(evaluateClassCapacityStatus(5, 5)).toEqual({
			capacity: 5,
			placedCount: 5,
			remainingSpots: 0,
			isOverCapacity: false,
			availability: "waitlist",
		});
		expect(evaluateClassCapacityStatus(5, 7)).toEqual({
			capacity: 5,
			placedCount: 7,
			remainingSpots: 0,
			isOverCapacity: true,
			availability: "waitlist",
		});
		expect(evaluateClassCapacityStatus(0, 0)).toEqual({
			capacity: 0,
			placedCount: 0,
			remainingSpots: 0,
			isOverCapacity: false,
			availability: "waitlist",
		});

		const zeroCap = createClass("class-ensemble-zero", SUBTYPE_ENSEMBLE, {
			capacity: 0,
		});
		const zeroRes = evaluate([line(zeroCap.id)], [], { classes: [zeroCap] });
		expect(zeroRes.isEligible).toBe(false);
		expect(zeroRes.results[0]).toMatchObject({
			eligible: false,
			reasonCode: "SOLD_OUT",
			availability: "waitlist",
		});
	});

	it("6. Division and age-band mismatch: confirmed Solo in Division A / 8-10 does not satisfy Division B or age 11-13 Concerto", () => {
		const concertoDivB = createClass("class-concerto-div-b", SUBTYPE_CONCERTO, {
			divisionId: DIVISION_B,
		});
		const concertoOlder = createClass(
			"class-concerto-older",
			SUBTYPE_CONCERTO,
			{ minimumAge: 11, maximumAge: 13 },
		);
		const res = evaluate(
			[line(concertoDivB.id), line(concertoOlder.id)],
			[createEntitlement(solo.id, "child-1", "confirmed")],
			{ classes: [solo, concertoDivB, concertoOlder] },
		);
		expect(res.isEligible).toBe(false);
		expect(res.results[0]).toMatchObject({
			eligible: false,
			reasonCode: "MISSING_PREREQUISITE",
		});
		expect(res.results[1]).toMatchObject({
			eligible: false,
			reasonCode: "MISSING_PREREQUISITE",
		});
	});

	it("6b. Division and age-band mismatch on activeWaitlistEntries: waitlisted Solo in wrong division or age band returns waitlistEligible false", () => {
		const concertoDivB = createClass("class-concerto-div-b", SUBTYPE_CONCERTO, {
			divisionId: DIVISION_B,
		});
		const concertoOlder = createClass(
			"class-concerto-older",
			SUBTYPE_CONCERTO,
			{ minimumAge: 11, maximumAge: 13 },
		);
		const res = evaluate(
			[line(concertoDivB.id), line(concertoOlder.id)],
			fillClass(solo.id, 2),
			{
				classes: [solo, concertoDivB, concertoOlder],
				activeWaitlistEntries: [
					{ childId: "child-1", festivalClassId: solo.id },
				],
			},
		);
		expect(res.isEligible).toBe(false);
		expect(res.results[0]).toMatchObject({
			eligible: false,
			reasonCode: "MISSING_PREREQUISITE",
			waitlistEligible: false,
		});
		expect(res.results[1]).toMatchObject({
			eligible: false,
			reasonCode: "MISSING_PREREQUISITE",
			waitlistEligible: false,
		});
	});

	it("7. Mid-checkout capacity drop: Solo hits SOLD_OUT; removing Solo leaves Concerto MISSING_PREREQUISITE and Ensemble AVAILABLE", () => {
		const soloFull = fillClass(solo.id, 2, "solo-other");
		const beforeRemoval = evaluate(
			[line(solo.id), line(concerto.id), line(ensemble.id)],
			soloFull,
		);
		expect(beforeRemoval.isEligible).toBe(false);
		expect(beforeRemoval.results[0]).toMatchObject({
			eligible: false,
			reasonCode: "SOLD_OUT",
			availability: "waitlist",
		});
		expect(beforeRemoval.results[2]).toMatchObject({
			eligible: true,
			reasonCode: "AVAILABLE",
			availability: "open",
		});

		const afterRemoval = evaluate(
			[line(concerto.id), line(ensemble.id)],
			soloFull,
		);
		expect(afterRemoval.isEligible).toBe(false);
		expect(afterRemoval.results[0]).toMatchObject({
			eligible: false,
			reasonCode: "MISSING_PREREQUISITE",
			availability: "open",
		});
		expect(afterRemoval.results[1]).toMatchObject({
			eligible: true,
			reasonCode: "AVAILABLE",
			availability: "open",
		});
	});

	it("8. Same-cart itemsAheadCount: 2 children for Ensemble with 1 spot left -> child 1 AVAILABLE, child 2 SOLD_OUT", () => {
		const res = evaluate(
			[line(ensemble.id, "child-1"), line(ensemble.id, "child-2")],
			fillClass(ensemble.id, 1, "existing"),
		);
		expect(res.isEligible).toBe(false);
		expect(res.results[0]).toMatchObject({
			childId: "child-1",
			eligible: true,
			reasonCode: "AVAILABLE",
		});
		expect(res.results[1]).toMatchObject({
			childId: "child-2",
			eligible: false,
			reasonCode: "SOLD_OUT",
		});
	});

	it("9. Already enrolled in Ensemble returns ALREADY_REGISTERED", () => {
		const res = evaluate(
			[line(ensemble.id)],
			[createEntitlement(ensemble.id, "child-1", "confirmed")],
		);
		expect(res.isEligible).toBe(false);
		expect(res.results[0]).toMatchObject({
			eligible: false,
			reasonCode: "ALREADY_REGISTERED",
		});
	});

	it("10. Multi-child isolation: Child A (no Solo) + Ensemble AVAILABLE; Child B (confirmed Solo) + Concerto + Ensemble all AVAILABLE", () => {
		const res = evaluate(
			[
				line(ensemble.id, "child-a"),
				line(concerto.id, "child-b"),
				line(ensemble.id, "child-b"),
			],
			[createEntitlement(solo.id, "child-b", "confirmed")],
			{
				classes: [
					solo,
					concerto,
					createClass("class-ensemble", SUBTYPE_ENSEMBLE, { capacity: 5 }),
				],
			},
		);
		expect(res.isEligible).toBe(true);
		const summary = res.results.map((r) => [
			r.childId,
			r.festivalClassId,
			r.eligible,
			r.reasonCode,
		]);
		expect(summary).toEqual([
			["child-a", ensemble.id, true, "AVAILABLE"],
			["child-b", concerto.id, true, "AVAILABLE"],
			["child-b", ensemble.id, true, "AVAILABLE"],
		]);
	});

	it("11. Solo promoted to confirmed flips Concerto to AVAILABLE; bypassWindowAndCapacity does not bypass MISSING_PREREQUISITE", () => {
		const waitlistedSolo = createEntitlement(solo.id, "child-1", "waitlisted");
		const before = evaluate([line(concerto.id)], [waitlistedSolo]);
		expect(before.isEligible).toBe(false);
		expect(before.results[0]).toMatchObject({
			eligible: false,
			reasonCode: "MISSING_PREREQUISITE",
			availability: "open",
		});

		const offered = evaluate(
			[
				line(concerto.id, "child-1", {
					classRegistrationId: "reg-offered-1",
					bypassWindowAndCapacity: true,
				}),
			],
			[waitlistedSolo],
		);
		expect(offered.isEligible).toBe(false);
		expect(offered.results[0]).toMatchObject({
			eligible: false,
			reasonCode: "MISSING_PREREQUISITE",
		});

		const after = evaluate(
			[line(concerto.id)],
			[createEntitlement(solo.id, "child-1", "confirmed")],
		);
		expect(after.isEligible).toBe(true);
		expect(after.results[0]).toMatchObject({
			eligible: true,
			reasonCode: "AVAILABLE",
			availability: "open",
		});
	});
});
