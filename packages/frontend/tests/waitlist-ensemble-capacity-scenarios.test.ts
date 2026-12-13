import { describe, expect, it, mock } from "bun:test";
import type {
	ClassEligibilityResult,
	RegistrationEligibleClass,
} from "@festival/common";

const clientSolid = await import("solid-js/dist/solid.js");
mock.module("solid-js", () => clientSolid);

const { createRoot, createSignal } = clientSolid;
const { createRegistrationCart } = await import(
	"../src/pages/registrationCartState.js"
);
const { useCartEligibility } = await import(
	"../src/pages/useCartEligibility.js"
);
const { useClassOptionEligibility } = await import(
	"../src/pages/useClassOptionEligibility.js"
);

const flushTicks = (delayMs = 25) =>
	new Promise((resolve) => setTimeout(resolve, delayMs));

const runInRoot = (fn: () => Promise<void>) =>
	new Promise<void>((resolve, reject) => {
		createRoot((dispose) => {
			fn()
				.then(() => {
					dispose();
					resolve();
				})
				.catch((err) => {
					dispose();
					reject(err);
				});
		});
	});

const baseClass = {
	divisionId: "div-piano",
	minimumAge: 6,
	maximumAge: 18,
	price: "50.00",
	maximumPerformancePieces: 2,
	performanceMinutes: 8,
	capacity: 10,
};

const makeClass = (
	id: string,
	displayName: string,
	classSubtypeId: string,
	overrides: Partial<RegistrationEligibleClass> = {},
): RegistrationEligibleClass => ({
	...baseClass,
	id,
	displayName,
	classSubtypeId,
	...overrides,
});

const soloPrereq = {
	requiredSubtypeId: "sub-solo",
	requiredSubtypeName: "Piano Solo",
};

const makeResult = (
	childId: string,
	festivalClassId: string,
	overrides: Partial<ClassEligibilityResult> = {},
): ClassEligibilityResult => ({
	childId,
	festivalClassId,
	eligible: true,
	isEligible: true,
	reasonCode: "AVAILABLE",
	...overrides,
});

const blockedSoloResults = (
	childId: string,
	opts: {
		concertoAvailability?: "waitlist";
		concertoWaitlistEligible?: boolean;
	} = {},
): ClassEligibilityResult[] => [
	makeResult(childId, "cls-solo", {
		eligible: false,
		isEligible: false,
		reasonCode: "SOLD_OUT",
		availability: "waitlist",
	}),
	makeResult(childId, "cls-concerto", {
		eligible: false,
		isEligible: false,
		reasonCode: "MISSING_PREREQUISITE",
		...(opts.concertoAvailability
			? { availability: opts.concertoAvailability }
			: {}),
		...(opts.concertoWaitlistEligible !== undefined
			? { waitlistEligible: opts.concertoWaitlistEligible }
			: {}),
		missingPrerequisite: soloPrereq,
	}),
	makeResult(childId, "cls-ensemble"),
];

const makeClassTriple = (
	opts: {
		soloWaitlist?: boolean;
		concertoWaitlist?: boolean;
		ensembleWaitlist?: boolean;
	} = {},
) => {
	const solo = makeClass(
		"cls-solo",
		"Piano Solo",
		"sub-solo",
		opts.soloWaitlist ? { availability: "waitlist" } : {},
	);
	const concerto = makeClass(
		"cls-concerto",
		"Piano Concerto",
		"sub-concerto",
		opts.concertoWaitlist ? { availability: "waitlist" } : {},
	);
	const ensemble = makeClass(
		"cls-ensemble",
		"Piano Duet Ensemble",
		"sub-ensemble",
		opts.ensembleWaitlist ? { availability: "waitlist" } : {},
	);
	return { solo, concerto, ensemble, all: [solo, concerto, ensemble] };
};

describe("waitlist and ensemble capacity scenarios", () => {
	it("Subcase 1a: Solo full (SOLD_OUT waitlist), Concerto open (MISSING_PREREQUISITE + waitlistEligible), Ensemble open", () =>
		runInRoot(async () => {
			const cart = createRegistrationCart();
			const { solo, concerto, ensemble, all } = makeClassTriple({
				soloWaitlist: true,
			});
			const [childId] = createSignal("child-a");
			const [classes] = createSignal(all);

			const hook = useClassOptionEligibility({
				slug: "test-org",
				festivalSlug: "fest-2026",
				childId,
				classes,
				cart,
				evaluator: async () => ({
					results: blockedSoloResults("child-a", {
						concertoWaitlistEligible: true,
					}),
				}),
			});

			await flushTicks();

			expect(hook.isWaitlist(solo.id)).toBe(true);
			expect(hook.isWaitlist(concerto.id)).toBe(true);
			expect(hook.getOption(concerto.id)?.isEligible).toBe(false);
			expect(hook.getOption(concerto.id)?.reasonCode).toBe(
				"MISSING_PREREQUISITE",
			);

			expect(hook.isWaitlist(ensemble.id)).toBe(false);
			expect(hook.getOption(ensemble.id)?.isEligible).toBe(true);
			expect(hook.getOption(ensemble.id)?.reasonCode).toBe("AVAILABLE");
		}));

	it("Subcase 1b: Concerto full does not flash waitlist while evaluating and unlocks waitlist after resolving", () =>
		runInRoot(async () => {
			const cart = createRegistrationCart();
			const { solo, concerto, ensemble, all } = makeClassTriple({
				soloWaitlist: true,
				concertoWaitlist: true,
			});
			const [childId] = createSignal("child-a");
			const [classes] = createSignal(all);

			let resolveEval!: (value: { results: ClassEligibilityResult[] }) => void;
			const deferredEval = new Promise<{ results: ClassEligibilityResult[] }>(
				(res) => {
					resolveEval = res;
				},
			);

			const hook = useClassOptionEligibility({
				slug: "test-org",
				festivalSlug: "fest-2026",
				childId,
				classes,
				cart,
				evaluator: () => deferredEval,
			});

			// Allow effect to start evaluation; deferred evaluator is now in-flight
			await flushTicks();
			expect(hook.isEvaluating()).toBe(true);
			expect(hook.isWaitlist(concerto.id)).toBe(false);
			expect(hook.isWaitlist(ensemble.id)).toBe(false);

			resolveEval({
				results: blockedSoloResults("child-a", {
					concertoAvailability: "waitlist",
					concertoWaitlistEligible: true,
				}),
			});
			await flushTicks();

			expect(hook.isEvaluating()).toBe(false);
			expect(hook.isWaitlist(solo.id)).toBe(true);
			expect(hook.isWaitlist(concerto.id)).toBe(true);
			expect(hook.getOption(concerto.id)?.isEligible).toBe(false);

			expect(hook.isWaitlist(ensemble.id)).toBe(false);
			expect(hook.getOption(ensemble.id)?.isEligible).toBe(true);
			expect(hook.getOption(ensemble.id)?.reasonCode).toBe("AVAILABLE");
		}));

	it("Solo full, NOT waitlisted: Concerto full with waitlistEligible false stays non-waitlist during and after evaluation", () =>
		runInRoot(async () => {
			const cart = createRegistrationCart();
			const { solo, concerto, ensemble, all } = makeClassTriple({
				soloWaitlist: true,
				concertoWaitlist: true,
			});
			const [childId] = createSignal("child-a");
			const [classes] = createSignal(all);

			let resolveEval!: (value: { results: ClassEligibilityResult[] }) => void;
			const deferredEval = new Promise<{ results: ClassEligibilityResult[] }>(
				(res) => {
					resolveEval = res;
				},
			);

			const hook = useClassOptionEligibility({
				slug: "test-org",
				festivalSlug: "fest-2026",
				childId,
				classes,
				cart,
				evaluator: () => deferredEval,
			});

			await flushTicks();
			expect(hook.isEvaluating()).toBe(true);
			expect(hook.isWaitlist(concerto.id)).toBe(false);

			resolveEval({
				results: blockedSoloResults("child-a", {
					concertoAvailability: "waitlist",
					concertoWaitlistEligible: false,
				}),
			});
			await flushTicks();

			expect(hook.isEvaluating()).toBe(false);
			expect(hook.isWaitlist(solo.id)).toBe(true);
			expect(hook.isWaitlist(concerto.id)).toBe(false);
			expect(hook.getOption(concerto.id)?.isEligible).toBe(false);
			expect(hook.getOption(concerto.id)?.reasonCode).toBe(
				"MISSING_PREREQUISITE",
			);

			expect(hook.isWaitlist(ensemble.id)).toBe(false);
			expect(hook.getOption(ensemble.id)?.isEligible).toBe(true);
			expect(hook.getOption(ensemble.id)?.reasonCode).toBe("AVAILABLE");
		}));

	it("Ensemble full (SOLD_OUT waitlist) is waitlisted independently of Solo and Concerto state", () =>
		runInRoot(async () => {
			const cart = createRegistrationCart();
			const { solo, concerto, ensemble, all } = makeClassTriple({
				ensembleWaitlist: true,
			});
			const [childId] = createSignal("child-a");
			const [classes] = createSignal(all);

			const hook = useClassOptionEligibility({
				slug: "test-org",
				festivalSlug: "fest-2026",
				childId,
				classes,
				cart,
				evaluator: async () => ({
					results: [
						makeResult("child-a", solo.id),
						makeResult("child-a", concerto.id, {
							eligible: false,
							isEligible: false,
							reasonCode: "MISSING_PREREQUISITE",
							missingPrerequisite: soloPrereq,
						}),
						makeResult("child-a", ensemble.id, {
							eligible: false,
							isEligible: false,
							reasonCode: "SOLD_OUT",
							availability: "waitlist",
						}),
					],
				}),
			});

			await flushTicks();

			expect(hook.isWaitlist(solo.id)).toBe(false);
			expect(hook.isEligible(solo.id)).toBe(true);
			expect(hook.isWaitlist(concerto.id)).toBe(false);
			expect(hook.isEligible(concerto.id)).toBe(false);

			expect(hook.isWaitlist(ensemble.id)).toBe(true);
			expect(hook.isEligible(ensemble.id)).toBe(false);
			expect(hook.getOption(ensemble.id)?.reasonCode).toBe("SOLD_OUT");
		}));

	it("Direct class form / cart guard: Concerto ineligible while Solo waitlisted; Ensemble adds cleanly and cart is eligible", () =>
		runInRoot(async () => {
			const cart = createRegistrationCart();
			const { solo, concerto, ensemble, all } = makeClassTriple({
				soloWaitlist: true,
			});
			const [childId] = createSignal("child-a");
			const [classes] = createSignal(all);

			const optionEligibility = useClassOptionEligibility({
				slug: "test-org",
				festivalSlug: "fest-2026",
				csrfToken: "csrf-1",
				childId,
				classes,
				cart,
				evaluator: async () => ({ results: blockedSoloResults("child-a") }),
			});

			const cartEligibility = useCartEligibility({
				slug: "test-org",
				festivalSlug: "fest-2026",
				csrfToken: "csrf-1",
				cart,
				evaluator: async (_slug, _fest, items) => ({
					results: items.map((item) =>
						makeResult(item.childId, item.festivalClassId, {
							eligible: item.festivalClassId === ensemble.id,
							isEligible: item.festivalClassId === ensemble.id,
							reasonCode:
								item.festivalClassId === ensemble.id
									? "AVAILABLE"
									: "MISSING_PREREQUISITE",
						}),
					),
				}),
			});

			await flushTicks();

			expect(optionEligibility.isWaitlist(solo.id)).toBe(true);
			expect(optionEligibility.isEligible(concerto.id)).toBe(false);
			expect(optionEligibility.getOption(concerto.id)?.reasonCode).toBe(
				"MISSING_PREREQUISITE",
			);
			expect(optionEligibility.isEligible(ensemble.id)).toBe(true);

			cart.addItem({
				childId: "child-a",
				childName: "Alice",
				divisionId: ensemble.divisionId,
				divisionName: "Piano",
				teacherId: "teacher-1",
				teacherName: "Clara Schumann",
				classId: ensemble.id,
				className: ensemble.displayName,
				priceCents: 5000,
				pieces: [],
			});

			await flushTicks();

			expect(cart.items().length).toBe(1);
			expect(cartEligibility.isCartEligible()).toBe(true);
			expect(cartEligibility.hasIneligibleItems()).toBe(false);
			expect(cartEligibility.isItemEligible("child-a", ensemble.id)).toBe(true);
			expect(optionEligibility.getOption(ensemble.id)?.reasonCode).toBe(
				"IN_CART",
			);
		}));

	it("Multi-child isolation: switching selectedChildId from Child A to Child B updates option eligibility independently", () =>
		runInRoot(async () => {
			const cart = createRegistrationCart();
			const { solo, concerto, ensemble, all } = makeClassTriple({
				soloWaitlist: true,
			});
			const [selectedChildId, setSelectedChildId] = createSignal("child-a");
			const [classes] = createSignal(all);

			const hook = useClassOptionEligibility({
				slug: "test-org",
				festivalSlug: "fest-2026",
				childId: selectedChildId,
				classes,
				cart,
				evaluator: async (_slug, _fest, items) => {
					if (items[0]?.childId === "child-a") {
						return { results: blockedSoloResults("child-a") };
					}
					return {
						results: [
							makeResult("child-b", solo.id, {
								eligible: false,
								isEligible: false,
								reasonCode: "ALREADY_REGISTERED",
							}),
							makeResult("child-b", concerto.id),
							makeResult("child-b", ensemble.id),
						],
					};
				},
			});

			await flushTicks();

			expect(hook.isWaitlist(solo.id)).toBe(true);
			expect(hook.getOption(solo.id)?.reasonCode).toBe("SOLD_OUT");
			expect(hook.isEligible(concerto.id)).toBe(false);
			expect(hook.getOption(concerto.id)?.reasonCode).toBe(
				"MISSING_PREREQUISITE",
			);
			expect(hook.isEligible(ensemble.id)).toBe(true);

			setSelectedChildId("child-b");
			await flushTicks();

			expect(hook.isWaitlist(solo.id)).toBe(false);
			expect(hook.isEligible(solo.id)).toBe(false);
			expect(hook.getOption(solo.id)?.reasonCode).toBe("ALREADY_REGISTERED");
			expect(hook.isEligible(concerto.id)).toBe(true);
			expect(hook.getOption(concerto.id)?.reasonCode).toBe("AVAILABLE");
			expect(hook.isEligible(ensemble.id)).toBe(true);
			expect(hook.getOption(ensemble.id)?.reasonCode).toBe("AVAILABLE");
		}));
});
