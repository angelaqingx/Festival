import { afterEach, describe, expect, it } from "bun:test";
import type { SubtypeDependencyDescriptor } from "@festival/common";
import { createComponent } from "solid-js";
import { createParentRegistrationState } from "../src/lib/parent-registration-state.js";
import {
	allEls,
	apiMocks,
	type DNode,
	dom,
	flush,
	installBrowserStubs,
	makeController,
	mountInShell,
	resetHarness,
	sampleFestival,
	textOf,
} from "./helpers/solidUniversalHarness.js";

const CustomerIdentityProvider = await dom(
	"domains/customer/CustomerIdentityContext.tsx",
	"CustomerIdentityProvider",
);
const FestivalClassRegistrationPage = await dom(
	"pages/FestivalClassRegistrationPage.tsx",
	"FestivalClassRegistrationPage",
);

const origDoc = globalThis.document;

function stubDocument() {
	const doc = Object.assign(new EventTarget(), {
		visibilityState: "visible" as const,
		activeElement: null as unknown,
	});
	globalThis.document = doc as unknown as Document;
	return doc;
}

function createFullMemStorage(): Storage {
	const store = new Map<string, string>();
	return {
		getItem: (k: string) => store.get(k) ?? null,
		setItem: (k: string, v: string) => {
			store.set(k, String(v));
		},
		removeItem: (k: string) => {
			store.delete(k);
		},
		clear: () => {
			store.clear();
		},
		key: (index: number) => Array.from(store.keys())[index] ?? null,
		get length() {
			return store.size;
		},
	};
}

const sampleCartEntry = {
	childId: "child-1",
	childName: "Alice",
	divisionId: "div-1",
	divisionName: "Piano",
	teacherId: "teacher-1",
	teacherName: "Dr. Smith",
	classId: "cls-2",
	className: "Senior Solo",
	priceCents: 5500,
	pieces: [{ title: "Sonata", composer: "Mozart", durationSeconds: 180 }],
};

function installReloadMocks(options?: {
	csrfToken?: string;
	waitlistEntries?: Array<Record<string, unknown>>;
	eligibilityReasonCode?: string;
	eligibilityAvailability?: "available" | "open" | "waitlist";
	isEligible?: boolean;
	waitlistEligible?: boolean;
	waitlistRequiredPrerequisite?: SubtypeDependencyDescriptor;
	missingPrerequisite?: SubtypeDependencyDescriptor;
}) {
	const csrfToken = options?.csrfToken ?? "csrf-1";
	const reasonCode = options?.eligibilityReasonCode ?? "AVAILABLE";
	const availability = options?.eligibilityAvailability ?? "available";
	const isEligible = options?.isEligible ?? reasonCode === "AVAILABLE";
	Object.assign(apiMocks, {
		getCustomerSession: async () => ({
			session: {
				authenticated: true,
				csrfToken,
				expiresAtIso: "2027-01-01T00:00:00.000Z",
			},
		}),
		getPendingClassCheckout: async () => ({ checkout: null }),
		getPublicFestival: async () => ({ festival: sampleFestival }),
		getPublicDivisions: async () => ({
			divisions: [{ id: "div-1", displayName: "Piano", displayOrder: 1 }],
			instruments: [{ id: "inst-1", displayName: "Piano", displayOrder: 1 }],
		}),
		listCustomerClassRegistrations: async () => ({ registrations: [] }),
		getCustomerChildren: async () => ({
			children: [
				{
					id: "child-1",
					displayName: "Alice",
					hasCurrentValidAgeSnapshot: true,
				},
			],
		}),
		listRegistrationAccompanists: async () => ({
			accompanists: [{ id: "acc-1", name: "Pat Accompanist" }],
		}),
		listRegistrationTeachers: async () => ({
			teachers: [{ id: "teacher-1", name: "Dr. Smith" }],
		}),
		listRegistrationEligibleClasses: async () => ({
			classes: [
				{
					id: "cls-1",
					displayName: "Junior Solo",
					divisionId: "div-1",
					classSubtypeId: "sub-1",
					minimumAge: 6,
					maximumAge: 18,
					price: "45.00",
					maximumPerformancePieces: 2,
					performanceMinutes: 15,
					capacity: 5,
					placedCount: 5,
					availability,
					isRegistrationOpen: true,
				},
			],
		}),
		evaluateRegistrationEligibility: async (
			_slug: string,
			_festivalSlug: string,
			items: Array<{ id?: string; childId: string; festivalClassId: string }>,
		) => ({
			results: items.map((item) => ({
				lineItemId: item.id,
				childId: item.childId,
				festivalClassId: item.festivalClassId,
				isEligible,
				eligible: isEligible,
				reasonCode,
				availability,
				waitlistEligible: options?.waitlistEligible,
				waitlistRequiredPrerequisite: options?.waitlistRequiredPrerequisite,
				missingPrerequisite: options?.missingPrerequisite,
			})),
		}),
		getCustomerProfile: async () => ({
			profile: {
				name: "Parent",
				email: "parent@example.com",
				phone: "555-0100",
			},
		}),
		listFestivalWaitlistEntries: async () => ({
			entries: options?.waitlistEntries ?? [],
		}),
		discoverClassCheckoutRestart: async () => ({ recoveryReference: null }),
	});
}

function findButtonByText(root: DNode, label: string): DNode | undefined {
	return allEls(root).find(
		(el) => el.tag === "button" && textOf(el).trim() === label,
	);
}

afterEach(() => {
	resetHarness();
	globalThis.document = origDoc;
});

describe("registration workspace/cart and waitlist reload preservation (#545)", () => {
	it("preserves workspace selections and cart items across simulated reload, isolates by scope, and clears on sign-out and completed checkout", () => {
		const storage = createFullMemStorage();
		const origSession = globalThis.sessionStorage;
		// @ts-expect-error test mock
		globalThis.sessionStorage = storage;

		try {
			// Session 1: populate selections and cart
			const state1 = createParentRegistrationState();
			state1.bindSession("pafe", "csrf-user-1");
			const ws1 = state1.workspace("pafe", "spring-2026");
			ws1.setChildId("child-1");
			ws1.setDivisionId("div-1");
			ws1.setTeacherId("teacher-1");
			ws1.cart.addItem(sampleCartEntry);

			// Reload: fresh state instance, workspace requested before session resolves
			const state2 = createParentRegistrationState();
			const ws2 = state2.workspace("pafe", "spring-2026");
			expect(ws2.cart.itemCount()).toBe(0);
			state2.bindSession("pafe", "csrf-user-1");

			expect(ws2.childId()).toBe("child-1");
			expect(ws2.divisionId()).toBe("div-1");
			expect(ws2.teacherId()).toBe("teacher-1");
			expect(ws2.cart.itemCount()).toBe(1);
			expect(ws2.cart.items()[0]?.classId).toBe("cls-2");

			// Isolation: different festival and different org do not see persisted state
			expect(state2.workspace("pafe", "autumn-2026").cart.itemCount()).toBe(0);
			expect(state2.workspace("pafe", "autumn-2026").childId()).toBe("");
			state2.bindSession("other-org", "csrf-user-1");
			expect(
				state2.workspace("other-org", "spring-2026").cart.itemCount(),
			).toBe(0);

			// Isolation: different customer session does not see csrf-user-1 data
			const stateOtherUser = createParentRegistrationState();
			stateOtherUser.bindSession("pafe", "csrf-user-2");
			const wsOtherUser = stateOtherUser.workspace("pafe", "spring-2026");
			expect(wsOtherUser.childId()).toBe("");
			expect(wsOtherUser.divisionId()).toBe("");
			expect(wsOtherUser.teacherId()).toBe("");
			expect(wsOtherUser.cart.itemCount()).toBe(0);

			// Sign-out clears persisted storage for that org
			state2.clear("pafe");
			const stateAfterSignOut = createParentRegistrationState();
			stateAfterSignOut.bindSession("pafe", "csrf-user-1");
			const wsAfterSignOut = stateAfterSignOut.workspace("pafe", "spring-2026");
			expect(wsAfterSignOut.childId()).toBe("");
			expect(wsAfterSignOut.cart.itemCount()).toBe(0);

			// Completed checkout clears persisted storage
			wsAfterSignOut.setChildId("child-1");
			wsAfterSignOut.setDivisionId("div-1");
			wsAfterSignOut.setTeacherId("teacher-1");
			wsAfterSignOut.cart.addItem(sampleCartEntry);
			const submission = wsAfterSignOut.cart.beginCheckout();
			wsAfterSignOut.cart.completeCheckout(submission);

			const stateAfterCheckout = createParentRegistrationState();
			stateAfterCheckout.bindSession("pafe", "csrf-user-1");
			const wsAfterCheckout = stateAfterCheckout.workspace(
				"pafe",
				"spring-2026",
			);
			expect(wsAfterCheckout.cart.itemCount()).toBe(0);
			expect(wsAfterCheckout.childId()).toBe("");
		} finally {
			// @ts-expect-error restore
			globalThis.sessionStorage = origSession;
		}
	});

	it("restores workspace/cart and shows locked waitlist confirmation on /register/class/:classId reload when eligibility is ALREADY_REGISTERED", async () => {
		installBrowserStubs("/org/pafe/festival/spring-2026/register/class/cls-1");
		const sharedStorage = createFullMemStorage();
		// @ts-expect-error test mock
		globalThis.sessionStorage = sharedStorage;
		stubDocument();

		installReloadMocks({
			csrfToken: "csrf-reload-1",
			eligibilityReasonCode: "ALREADY_REGISTERED",
			eligibilityAvailability: "available",
			isEligible: false,
			waitlistEntries: [
				{
					id: "wl-1",
					festivalClassId: "cls-1",
					childId: "child-1",
					status: "active",
					position: 1,
					createdAtIso: "2026-04-01T00:00:00.000Z",
				},
			],
		});

		// Pre-reload state: user had selected performer/division/teacher and added another class to cart
		const preReloadState = createParentRegistrationState();
		preReloadState.bindSession("pafe", "csrf-reload-1");
		const preWs = preReloadState.workspace("pafe", "spring-2026");
		preWs.setChildId("child-1");
		preWs.setDivisionId("div-1");
		preWs.setTeacherId("teacher-1");
		preWs.cart.addItem(sampleCartEntry);

		// Simulated full page reload: brand-new controller & parentRegistration instance
		const reloadedApp = makeController({
			kind: "festival-register-class",
			slug: "pafe",
			festivalSlug: "spring-2026",
			classId: "cls-1",
		});

		const mounted = mountInShell(reloadedApp, CustomerIdentityProvider, () =>
			createComponent(FestivalClassRegistrationPage, {
				app: reloadedApp,
				slug: "pafe",
				festivalSlug: "spring-2026",
				view: "class",
				classId: "cls-1",
			}),
		);

		try {
			await flush();
			await flush();
			expect(mounted.boundaryErrors).toEqual([]);

			// Cart and workspace selections restored on reload
			const reloadedWs = reloadedApp.parentRegistration.workspace(
				"pafe",
				"spring-2026",
			);
			expect(reloadedWs.childId()).toBe("child-1");
			expect(reloadedWs.divisionId()).toBe("div-1");
			expect(reloadedWs.teacherId()).toBe("teacher-1");
			expect(reloadedWs.cart.itemCount()).toBe(1);

			// Waitlist confirmation banner rendered even though eligibility is ALREADY_REGISTERED
			const successBanner = allEls(mounted.root).find(
				(el) => el.props["data-testid"] === "registration-waitlist-success",
			);
			if (!successBanner) {
				throw new Error("Expected waitlist confirmation banner.");
			}
			expect(textOf(successBanner)).toContain(
				"Waitlist registration successful",
			);

			// Form controls are locked
			const fieldset = allEls(mounted.root).find(
				(el) =>
					el.tag === "fieldset" &&
					el.props.class === "parent-registration-controls",
			);
			expect(fieldset).toBeDefined();
			expect(fieldset?.props.disabled).toBe(true);

			// Paid checkout button is hidden on reload
			expect(findButtonByText(mounted.root, "Add to Cart")).toBeUndefined();
			// Waitlist submit button is hidden because already joined
			expect(
				allEls(mounted.root).find(
					(el) => el.props["data-testid"] === "shared-waitlist-form",
				),
			).toBeUndefined();
		} finally {
			mounted.dispose();
		}
	});

	it("shows locked waitlist confirmation even when workspace is already populated and eligibility returns ALREADY_REGISTERED", async () => {
		installBrowserStubs("/org/pafe/festival/spring-2026/register/class/cls-1");
		stubDocument();
		installReloadMocks({
			csrfToken: "csrf-wl-direct",
			eligibilityReasonCode: "ALREADY_REGISTERED",
			eligibilityAvailability: "available",
			isEligible: false,
			waitlistEntries: [
				{
					id: "wl-direct-1",
					festivalClassId: "cls-1",
					childId: "child-1",
					status: "active",
					position: 1,
					createdAtIso: "2026-04-01T00:00:00.000Z",
				},
			],
		});

		const app = makeController({
			kind: "festival-register-class",
			slug: "pafe",
			festivalSlug: "spring-2026",
			classId: "cls-1",
		});
		const ws = app.parentRegistration.workspace("pafe", "spring-2026");
		ws.setChildId("child-1");
		ws.setDivisionId("div-1");
		ws.setTeacherId("teacher-1");

		const mounted = mountInShell(app, CustomerIdentityProvider, () =>
			createComponent(FestivalClassRegistrationPage, {
				app,
				slug: "pafe",
				festivalSlug: "spring-2026",
				view: "class",
				classId: "cls-1",
			}),
		);

		try {
			await flush();
			await flush();
			expect(mounted.boundaryErrors).toEqual([]);

			const successBanner = allEls(mounted.root).find(
				(el) => el.props["data-testid"] === "registration-waitlist-success",
			);
			if (!successBanner) {
				throw new Error("Expected waitlist confirmation banner.");
			}
			expect(textOf(successBanner)).toContain(
				"Waitlist registration successful",
			);
			expect(findButtonByText(mounted.root, "Add to Cart")).toBeUndefined();
		} finally {
			mounted.dispose();
		}
	});

	it("handles stale persisted division and teacher IDs gracefully on reload", async () => {
		installBrowserStubs("/org/pafe/festival/spring-2026/register/class/cls-1");
		const sharedStorage = createFullMemStorage();
		// @ts-expect-error test mock
		globalThis.sessionStorage = sharedStorage;
		stubDocument();

		installReloadMocks({ csrfToken: "csrf-stale-1" });

		const preReloadState = createParentRegistrationState();
		preReloadState.bindSession("pafe", "csrf-stale-1");
		const preWs = preReloadState.workspace("pafe", "spring-2026");
		preWs.setChildId("child-1");
		preWs.setDivisionId("div-deleted");
		preWs.setTeacherId("teacher-deleted");

		const reloadedApp = makeController({
			kind: "festival-register-class",
			slug: "pafe",
			festivalSlug: "spring-2026",
			classId: "cls-1",
		});

		const mounted = mountInShell(reloadedApp, CustomerIdentityProvider, () =>
			createComponent(FestivalClassRegistrationPage, {
				app: reloadedApp,
				slug: "pafe",
				festivalSlug: "spring-2026",
				view: "class",
				classId: "cls-1",
			}),
		);

		try {
			await flush();
			await flush();
			expect(mounted.boundaryErrors).toEqual([]);
			const ws = reloadedApp.parentRegistration.workspace(
				"pafe",
				"spring-2026",
			);
			expect(ws.childId()).toBe("child-1");
			expect(ws.divisionId()).toBe("");
			expect(ws.teacherId()).toBe("");
		} finally {
			mounted.dispose();
		}
	});

	it.each([
		["Solo in cart", "SOLD_OUT", "waitlist", true, false],
		[
			"Solo waitlisted and Concerto open",
			"MISSING_PREREQUISITE",
			"open",
			false,
			false,
		],
		[
			"Solo waitlisted and Concerto full",
			"MISSING_PREREQUISITE",
			"waitlist",
			false,
			true,
		],
	] as const)("renders Concerto waitlist guidance when %s", async (_name, reasonCode, availability, soloInCart, showsFull) => {
		installBrowserStubs("/org/pafe/festival/spring-2026/register/class/cls-1");
		stubDocument();
		const prerequisite = {
			requiredSubtypeId: "sub-solo",
			requiredSubtypeName: "Piano Solo",
		};
		installReloadMocks({
			eligibilityReasonCode: reasonCode,
			eligibilityAvailability: availability,
			waitlistEligible: true,
			waitlistRequiredPrerequisite: soloInCart ? prerequisite : undefined,
			missingPrerequisite: soloInCart ? undefined : prerequisite,
		});
		let joins = 0;
		apiMocks.joinClassWaitlist = async () => {
			joins++;
			return {
				entry: {
					id: "wl-1",
					festivalClassId: "cls-1",
					childId: "child-1",
					status: "active",
					position: 1,
					createdAtIso: "2026-04-01T00:00:00.000Z",
				},
			};
		};
		const app = makeController({
			kind: "festival-register-class",
			slug: "pafe",
			festivalSlug: "spring-2026",
			classId: "cls-1",
		});
		const ws = app.parentRegistration.workspace("pafe", "spring-2026");
		ws.setChildId("child-1");
		ws.setDivisionId("div-1");
		ws.setTeacherId("teacher-1");
		if (soloInCart) ws.cart.addItem(sampleCartEntry);
		const draft = ws.classDraft({
			childId: "child-1",
			divisionId: "div-1",
			teacherId: "teacher-1",
			classId: "cls-1",
		});
		draft.setInstrumentId("inst-1");
		draft.setPieces([
			{ title: "Minuet", composer: "Bach", durationSeconds: 90 },
		]);
		const mounted = mountInShell(app, CustomerIdentityProvider, () =>
			createComponent(FestivalClassRegistrationPage, {
				app,
				slug: "pafe",
				festivalSlug: "spring-2026",
				view: "class",
				classId: "cls-1",
			}),
		);
		try {
			await flush();
			await flush();
			expect(mounted.boundaryErrors).toEqual([]);
			const content = textOf(mounted.root);
			expect(content).toContain(
				soloInCart
					? "Complete checkout for Piano Solo first"
					: "while your performer is on the waitlist for Piano Solo",
			);
			expect(content.includes("Class full.")).toBe(showsFull);
			const consent = allEls(mounted.root).find(
				(el) => el.tag === "input" && el.props.type === "checkbox",
			);
			expect(consent).toBeDefined();
			(consent?.props.onChange as ((e: unknown) => void) | undefined)?.({
				currentTarget: { checked: true },
			});
			await flush();
			const joinButton = allEls(mounted.root).find(
				(el) => el.props["data-testid"] === "shared-form-join-waitlist",
			);
			expect(joinButton?.props.disabled).toBe(soloInCart);
			const joinForm = allEls(mounted.root).find(
				(el) => el.props["data-testid"] === "shared-waitlist-form",
			);
			expect(joinForm).toBeDefined();
			(joinForm?.props.onSubmit as ((e: unknown) => void) | undefined)?.({
				preventDefault: () => undefined,
			});
			await flush();
			expect(joins).toBe(soloInCart ? 0 : 1);
		} finally {
			mounted.dispose();
		}
	});

	it("blocks sign-out while shared waitlist submission is in flight", async () => {
		installBrowserStubs("/org/pafe/festival/spring-2026/register/class/cls-1");
		stubDocument();
		installReloadMocks({
			csrfToken: "csrf-wl-submit",
			eligibilityReasonCode: "SOLD_OUT",
			eligibilityAvailability: "waitlist",
			isEligible: false,
		});

		const joinDeferred = Promise.withResolvers<{ entry: unknown }>();
		apiMocks.joinClassWaitlist = () => joinDeferred.promise;

		const app = makeController({
			kind: "festival-register-class",
			slug: "pafe",
			festivalSlug: "spring-2026",
			classId: "cls-1",
		});
		const ws = app.parentRegistration.workspace("pafe", "spring-2026");
		ws.setChildId("child-1");
		ws.setDivisionId("div-1");
		ws.setTeacherId("teacher-1");
		const draft = ws.classDraft({
			childId: "child-1",
			divisionId: "div-1",
			teacherId: "teacher-1",
			classId: "cls-1",
		});
		draft.setInstrumentId("inst-1");
		draft.setPieces([
			{ title: "Minuet", composer: "Bach", durationSeconds: 90 },
		]);

		const mounted = mountInShell(app, CustomerIdentityProvider, () =>
			createComponent(FestivalClassRegistrationPage, {
				app,
				slug: "pafe",
				festivalSlug: "spring-2026",
				view: "class",
				classId: "cls-1",
			}),
		);

		try {
			await flush();
			await flush();
			expect(mounted.boundaryErrors).toEqual([]);

			const consent = allEls(mounted.root).find(
				(el) => el.tag === "input" && el.props.type === "checkbox",
			);
			expect(consent).toBeDefined();
			(consent?.props.onChange as ((e: unknown) => void) | undefined)?.({
				currentTarget: { checked: true },
			});
			await flush();

			const joinForm = allEls(mounted.root).find(
				(el) => el.props["data-testid"] === "shared-waitlist-form",
			);
			expect(joinForm).toBeDefined();
			(joinForm?.props.onSubmit as ((e: unknown) => void) | undefined)?.({
				preventDefault: () => undefined,
			});

			const signOutEvent = new Event("festival:request-sign-out", {
				cancelable: true,
			});
			window.dispatchEvent(signOutEvent);
			expect(signOutEvent.defaultPrevented).toBe(true);
			expect(textOf(mounted.root)).toContain(
				"Please wait for the registration request to finish before signing out.",
			);
		} finally {
			joinDeferred.resolve({
				entry: {
					id: "wl-2",
					festivalClassId: "cls-1",
					childId: "child-1",
					status: "active",
					position: 1,
					createdAtIso: "2026-04-01T00:00:00.000Z",
				},
			});
			await flush();
			mounted.dispose();
		}
	});
});
