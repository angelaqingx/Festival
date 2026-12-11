import { afterEach, describe, expect, it } from "bun:test";
import type {
	AdminEnsembleReportEntryDto,
	EnsembleCustomerViewDto,
	EnsembleOwnerCustomerViewDto,
	RegistrationCatalogValue,
	RegistrationEligibleClass,
} from "@festival/common";
import { createComponent, createSignal } from "solid-js";
import * as api from "../src/lib/api.js";
import { validatePerformers } from "../src/pages/festivalAdminClassesHelpers.js";
import { createRegistrationCart } from "../src/pages/registrationCartState.js";
import {
	allEls,
	apiMocks,
	type DNode,
	dom,
	flush,
	installBrowserStubs,
	makeController,
	mountInBoundary,
	resetHarness,
	textOf,
} from "./helpers/solidUniversalHarness.js";

const FestivalClassModal = await dom(
	"components/FestivalClassModal.tsx",
	"FestivalClassModal",
);
const AdminEnsembleReportPanel = await dom(
	"components/AdminEnsembleReportPanel.tsx",
	"AdminEnsembleReportPanel",
);
const EnsembleDraftPanel = await dom(
	"domains/registration/EnsembleDraftPanel.tsx",
	"EnsembleDraftPanel",
);
const EnsembleJoinPanel = await dom(
	"domains/registration/EnsembleJoinPanel.tsx",
	"EnsembleJoinPanel",
);
const FestivalRegistrationCartView = await dom(
	"components/FestivalRegistrationCartView.tsx",
	"FestivalRegistrationCartView",
);
const { useCartEligibility } = (await import(
	"@safe-res-dom/pages/useCartEligibility.ts"
)) as typeof import("../src/pages/useCartEligibility.js");

afterEach(resetHarness);

const SE_14_18: RegistrationEligibleClass = {
	id: "cls-se-14-18",
	displayName: "SE.14-18 Chamber Trio",
	divisionId: "div-strings",
	classSubtypeId: "sub-ens",
	classSubtypeName: "Chamber Ensemble",
	collaborative: true,
	minimumAge: 14,
	maximumAge: 18,
	minimumPerformers: 3,
	maximumPerformers: 6,
	price: "65.00",
	maximumPerformancePieces: 2,
	performanceMinutes: 15,
	capacity: 10,
	placedCount: 0,
	availability: "open",
	isRegistrationOpen: true,
};

const SE_8_13: RegistrationEligibleClass = {
	...SE_14_18,
	id: "cls-se-8-13",
	displayName: "SE.8-13 Chamber Trio",
	minimumAge: 8,
	maximumAge: 13,
};

function makeOwnerDraft(
	overrides?: Partial<EnsembleOwnerCustomerViewDto>,
): EnsembleOwnerCustomerViewDto {
	return {
		registrationId: "reg-ens-1",
		ensembleGroupId: "grp-1",
		festivalId: "fest-1",
		festivalClassId: SE_14_18.id,
		classDisplayName: SE_14_18.displayName,
		performingGroupName: "Alice Trio",
		registrationState: "draft",
		totalMemberCount: 1,
		minimumPerformers: 3,
		maximumPerformers: 6,
		isOwner: true,
		joinCode: "482910",
		joinCodeActive: true,
		ownMembers: [
			{
				id: "mem-1",
				childId: "child-alice",
				childDisplayName: "Alice",
				role: "primary",
				age: 12,
				joinedAt: "2026-06-01T12:00:00.000Z",
			},
		],
		roster: [
			{
				id: "mem-1",
				parentCustomerId: "cust-a",
				childId: "child-alice",
				childDisplayName: "Alice",
				role: "primary",
				age: 12,
				joinedAt: "2026-06-01T12:00:00.000Z",
			},
		],
		evaluation: {
			eligible: false,
			oldestAge: 12,
			memberCount: 1,
			ageEligible: false,
			sizeEligible: false,
			reasons: [
				"At least 3 performers are required (currently 1).",
				"Oldest performer age (12) must be between 14 and 18.",
			],
		},
		blockers: [
			{
				kind: "below_minimum",
				groupName: "Alice Trio",
				currentCount: 1,
				requiredMinimum: 3,
				requiredMaximum: 6,
				oldestAge: 12,
				classMinimumAge: 14,
				classMaximumAge: 18,
			},
			{
				kind: "age_band_mismatch",
				groupName: "Alice Trio",
				currentCount: 1,
				requiredMinimum: 3,
				requiredMaximum: 6,
				oldestAge: 12,
				classMinimumAge: 14,
				classMaximumAge: 18,
			},
		],
		hasBlockingCheckout: false,
		teacherMembershipId: "teacher-1",
		accompanistMembershipId: null,
		pieces: [
			{
				title: "Piano Trio No. 1",
				composer: "Mendelssohn",
				durationSeconds: 300,
			},
		],
		...overrides,
	};
}

function findButton(root: DNode, label: string): DNode | undefined {
	return allEls(root).find(
		(el) => el.tag === "button" && textOf(el).trim() === label,
	);
}

describe("Ensemble API client", () => {
	it("sends expected routes, credentials, CSRF headers, and Bearer tokens", async () => {
		const originalFetch = globalThis.fetch;
		const calls: Array<{
			url: string;
			method: string;
			credentials: string | undefined;
			headers: Record<string, string>;
			body?: string;
		}> = [];
		globalThis.fetch = (async (
			url: string | URL | Request,
			init?: RequestInit,
		) => {
			calls.push({
				url: url.toString(),
				method: init?.method ?? "GET",
				credentials: init?.credentials,
				headers: (init?.headers as Record<string, string>) ?? {},
				body: typeof init?.body === "string" ? init.body : undefined,
			});
			return new Response(
				JSON.stringify({ ensembles: [], ensemble: {}, entry: {}, entries: [] }),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		try {
			await api.listCustomerEnsembles("pafe", "spring-2026");
			await api.getCustomerEnsemble("pafe", "spring-2026", "reg-1");
			await api.createEnsembleDraft("pafe", "spring-2026", "csrf-1", {
				festivalClassId: "cls-1",
				primaryChildId: "c-1",
				teacherMembershipId: "t-1",
				pieces: [{ title: "Trio", composer: "Haydn", durationSeconds: 240 }],
			});
			await api.joinEnsembleByCode("pafe", "spring-2026", "csrf-2", {
				joinCode: "482910",
				childId: "c-2",
			});
			await api.updateEnsembleDraft("pafe", "spring-2026", "reg-1", "csrf-3", {
				performingGroupName: "Updated Trio",
			});
			await api.submitEnsembleWaitlist(
				"pafe",
				"spring-2026",
				"reg-1",
				"csrf-4",
			);
			await api.discardEnsembleDraft(
				"pafe",
				"spring-2026",
				"reg-1",
				"csrf-5",
				"Changed plans",
			);
			await api.removeEnsembleMember(
				"pafe",
				"spring-2026",
				"reg-1",
				"mem-2",
				"csrf-6",
			);
			await api.listAdminEnsembles("id-tok-1", "pafe", "spring-2026");
			await api.removeAdminEnsembleMember(
				"id-tok-2",
				"pafe",
				"spring-2026",
				"reg-1",
				"mem-2",
			);

			expect(calls).toHaveLength(10);
			expect(calls[0]).toMatchObject({
				url: "/api/organizations/pafe/customer/festivals/spring-2026/ensembles",
				method: "GET",
				credentials: "include",
			});
			expect(calls[1]).toMatchObject({
				url: "/api/organizations/pafe/customer/festivals/spring-2026/ensembles/reg-1",
				method: "GET",
			});
			expect(calls[2]).toMatchObject({
				url: "/api/organizations/pafe/customer/festivals/spring-2026/ensembles",
				method: "POST",
				credentials: "include",
				headers: { "X-CSRF-Token": "csrf-1" },
			});
			expect(calls[3]).toMatchObject({
				url: "/api/organizations/pafe/customer/festivals/spring-2026/ensembles/join",
				method: "POST",
				headers: { "X-CSRF-Token": "csrf-2" },
			});
			expect(calls[4]).toMatchObject({
				url: "/api/organizations/pafe/customer/festivals/spring-2026/ensembles/reg-1",
				method: "PATCH",
				headers: { "X-CSRF-Token": "csrf-3" },
			});
			expect(calls[5]).toMatchObject({
				url: "/api/organizations/pafe/customer/festivals/spring-2026/ensembles/reg-1/waitlist",
				method: "POST",
				headers: { "X-CSRF-Token": "csrf-4" },
			});
			expect(calls[6]).toMatchObject({
				url: "/api/organizations/pafe/customer/festivals/spring-2026/ensembles/reg-1/discard",
				method: "POST",
				headers: { "X-CSRF-Token": "csrf-5" },
			});
			expect(calls[7]).toMatchObject({
				url: "/api/organizations/pafe/customer/festivals/spring-2026/ensembles/reg-1/members/mem-2",
				method: "DELETE",
				headers: { "X-CSRF-Token": "csrf-6" },
			});
			expect(calls[8]).toMatchObject({
				url: "/api/organizations/pafe/festivals/spring-2026/admin/ensembles",
				method: "GET",
				headers: { Authorization: "Bearer id-tok-1" },
			});
			expect(calls[9]).toMatchObject({
				url: "/api/organizations/pafe/festivals/spring-2026/admin/ensembles/reg-1/members/mem-2",
				method: "DELETE",
				headers: { Authorization: "Bearer id-tok-2" },
			});
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});

describe("FestivalClassModal collaborative min/max performer validation", () => {
	it("validates minimum >= 2 and maximum >= minimum", () => {
		expect(validatePerformers(3, 6)).toBeNull();
		expect(validatePerformers(1, 6)?.minError).toBe(
			"Minimum performers must be an integer of at least 2.",
		);
		expect(validatePerformers(4, 3)?.maxError).toBe(
			"Maximum performers must be greater than or equal to minimum performers.",
		);
	});

	it("shows performer bounds only for collaborative subtypes and validates on submit", async () => {
		const subtypes: RegistrationCatalogValue[] = [
			{
				id: "sub-solo",
				organizationId: "org-1",
				displayName: "Solo",
				isActive: true,
				displayOrder: 1,
				collaborative: false,
				createdAtIso: "2026-01-01T00:00:00.000Z",
				updatedAtIso: "2026-01-01T00:00:00.000Z",
			},
			{
				id: "sub-ens",
				organizationId: "org-1",
				displayName: "Ensemble",
				isActive: true,
				displayOrder: 2,
				collaborative: true,
				createdAtIso: "2026-01-01T00:00:00.000Z",
				updatedAtIso: "2026-01-01T00:00:00.000Z",
			},
		];
		let savedCalls = 0;
		const mounted = mountInBoundary(() =>
			createComponent(FestivalClassModal, {
				isOpen: true,
				mode: "create",
				festivalName: "Spring 2026",
				activeDivisions: [
					{
						id: "div-1",
						organizationId: "org-1",
						displayName: "Strings",
						isActive: true,
						displayOrder: 1,
						createdAtIso: "2026-01-01T00:00:00.000Z",
						updatedAtIso: "2026-01-01T00:00:00.000Z",
					},
				],
				activeSubtypes: subtypes,
				initialDraft: {
					displayName: "Chamber Trio",
					divisionId: "div-1",
					classSubtypeId: "sub-solo",
					price: "65.00",
					minimumAge: 14,
					maximumAge: 18,
					minimumPerformers: 1,
					maximumPerformers: 6,
					maximumPerformancePieces: 2,
					performanceMinutes: 15,
					capacity: 10,
					isActive: true,
				},
				isSaving: false,
				error: null,
				onSave: () => {
					savedCalls += 1;
				},
				onClose: () => undefined,
			}),
		);
		try {
			await flush();
			expect(textOf(mounted.root)).not.toContain("Minimum performers");

			const subtypeSelect = allEls(mounted.root).filter(
				(el) => el.tag === "select",
			)[1];
			expect(subtypeSelect).toBeDefined();
			(subtypeSelect?.props.onChange as (e: unknown) => void)({
				currentTarget: { value: "sub-ens" },
			});
			await flush();
			expect(textOf(mounted.root)).toContain("Minimum performers");
			expect(textOf(mounted.root)).toContain("Maximum performers");

			const form = allEls(mounted.root).find((el) => el.tag === "form");
			(form?.props.onSubmit as (e: Event) => void)({
				preventDefault: () => undefined,
			} as Event);
			await flush();
			expect(savedCalls).toBe(0);
			expect(textOf(mounted.root)).toContain(
				"Minimum performers must be an integer of at least 2.",
			);
		} finally {
			mounted.dispose();
		}
	});
});

describe("EnsembleDraftPanel & EnsembleJoinPanel", () => {
	it("pre-fills group name with privacy notice, saves draft, edits class refreshing cart, and discards", async () => {
		installBrowserStubs(
			"/org/pafe/festival/spring-2026/register/class/cls-se-14-18",
		);
		const draft = makeOwnerDraft();
		let ensemblesResponse: EnsembleCustomerViewDto[] = [];
		const cart = createRegistrationCart([]);
		const [pieces, setPieces] = createSignal(draft.pieces);
		const [cls, setCls] = createSignal(SE_14_18);
		const navCalls: string[] = [];

		Object.assign(apiMocks, {
			listCustomerEnsembles: async () => ({ ensembles: ensemblesResponse }),
			createEnsembleDraft: async () => {
				ensemblesResponse = [draft];
				return { ensemble: draft };
			},
			updateEnsembleDraft: async (
				_slug: string,
				_fest: string,
				_regId: string,
				_csrf: string,
				input: { performingGroupName?: string; festivalClassId?: string },
			) => {
				const updated = makeOwnerDraft({
					performingGroupName: input.performingGroupName ?? "Emerald Trio",
					festivalClassId: input.festivalClassId ?? SE_8_13.id,
					classDisplayName: SE_8_13.displayName,
					blockers: [
						{
							kind: "below_minimum",
							groupName: input.performingGroupName ?? "Emerald Trio",
							currentCount: 1,
							requiredMinimum: 3,
							requiredMaximum: 6,
							oldestAge: 12,
							classMinimumAge: 8,
							classMaximumAge: 13,
						},
					],
				});
				ensemblesResponse = [updated];
				return { ensemble: updated };
			},
			discardEnsembleDraft: async () => {
				ensemblesResponse = [];
				return {
					ensemble: makeOwnerDraft({ registrationState: "discarded" }),
				};
			},
		});

		const fakeState = {
			authenticated: () => true,
			getCsrf: () => "csrf-a",
			selectedChildId: () => "child-alice",
			selectedChild: () => ({
				id: "child-alice",
				displayName: "Alice",
				hasCurrentValidAgeSnapshot: true,
			}),
			selectedDivisionId: () => "div-strings",
			selectedDivisionName: () => "Strings",
			selectedTeacherId: () => "teacher-1",
			selectedTeacher: () => ({ id: "teacher-1", name: "Dr. Clara" }),
			selectedAccompanistId: () => "",
			accompanists: () => [],
			eligibleClasses: () => [SE_14_18, SE_8_13],
			pieces,
			setPieces,
			pieceDirty: () => false,
			isRegistrationBlocked: () => false,
			isSharedWaitlistMode: () => false,
			cart,
		};

		const mounted = mountInBoundary(() =>
			createComponent(EnsembleDraftPanel, {
				page: {
					app: makeController(
						{
							kind: "festival-register",
							slug: "pafe",
							festivalSlug: "spring-2026",
						},
						null,
						(path) => {
							navCalls.push(path);
							if (path.includes(SE_8_13.id)) setCls(SE_8_13);
						},
					),
					slug: "pafe",
					festivalSlug: "spring-2026",
				},
				state: fakeState as never,
				get cls() {
					return cls();
				},
			}),
		);

		try {
			await flush();
			const groupInput = allEls(mounted.root).find((el) => el.tag === "input");
			expect(groupInput?.props.value).toBe("Alice Trio");
			expect(textOf(mounted.root)).toContain(
				"Other households joining this ensemble will see this Performing Group name.",
			);

			const saveDraftBtn = findButton(mounted.root, "Save Ensemble Draft");
			expect(saveDraftBtn).toBeDefined();
			(saveDraftBtn?.props.onClick as () => void)();
			await flush();

			expect(textOf(mounted.root)).toContain("Join code: 482910");
			expect(textOf(mounted.root)).toContain("Alice (age 12, primary)");
			expect(textOf(mounted.root)).toContain("Need at least 3 performers");
			expect(textOf(mounted.root)).toContain("Oldest performer age (12)");

			const addBtn = findButton(mounted.root, "Add to Cart");
			expect(addBtn).toBeDefined();
			(addBtn?.props.onClick as () => void)();
			await flush();
			expect(cart.items()).toHaveLength(1);
			expect(cart.items()[0]?.classRegistrationId).toBe("reg-ens-1");

			// Edit group name & correct class -> updates cart line and navigates
			const editNameInput = allEls(mounted.root).find(
				(el) => el.tag === "input",
			);
			(editNameInput?.props.onInput as (e: unknown) => void)({
				currentTarget: { value: "Emerald Trio" },
			});
			const classSelect = allEls(mounted.root).find(
				(el) => el.tag === "select",
			);
			(classSelect?.props.onChange as (e: unknown) => void)({
				currentTarget: { value: SE_8_13.id },
			});
			const saveEditsBtn = findButton(mounted.root, "Save Changes");
			(saveEditsBtn?.props.onClick as () => void)();
			await flush();

			expect(cart.items()[0]?.classId).toBe(SE_8_13.id);
			expect(cart.items()[0]?.performingGroupName).toBe("Emerald Trio");
			expect(navCalls.at(-1)).toContain(SE_8_13.id);

			const discardBtn = findButton(mounted.root, "Discard Draft");
			expect(discardBtn).toBeDefined();
			(discardBtn?.props.onClick as () => void)();
			await flush();
			expect(cart.items()).toHaveLength(0);
		} finally {
			mounted.dispose();
		}
	});

	it("joins via 6-digit code and enforces participant household privacy", async () => {
		const participantView: EnsembleCustomerViewDto = {
			registrationId: "reg-ens-1",
			ensembleGroupId: "grp-1",
			festivalId: "fest-1",
			festivalClassId: SE_14_18.id,
			classDisplayName: SE_14_18.displayName,
			performingGroupName: "Alice Trio",
			registrationState: "draft",
			totalMemberCount: 2,
			minimumPerformers: 3,
			maximumPerformers: 6,
			isOwner: false,
			ownMembers: [
				{
					id: "mem-2",
					childId: "child-bella",
					childDisplayName: "Bella",
					role: "member",
					age: 15,
					joinedAt: "2026-06-01T12:05:00.000Z",
				},
			],
		};
		const [ensembles, setEnsembles] = createSignal<EnsembleCustomerViewDto[]>(
			[],
		);
		Object.assign(apiMocks, {
			joinEnsembleByCode: async () => ({ ensemble: participantView }),
		});

		const mounted = mountInBoundary(() =>
			createComponent(EnsembleJoinPanel, {
				slug: "pafe",
				festivalSlug: "spring-2026",
				csrfToken: "csrf-b",
				children: [
					{
						id: "child-bella",
						displayName: "Bella",
						age: 15,
						hasCurrentValidAgeSnapshot: true,
					} as never,
				],
				ensembles: ensembles(),
				onEnsemblesChanged: (updated?: EnsembleCustomerViewDto) => {
					if (updated) setEnsembles([updated]);
				},
			}),
		);
		try {
			await flush();
			const codeInput = allEls(mounted.root).find((el) => el.tag === "input");
			(codeInput?.props.onInput as (e: unknown) => void)({
				currentTarget: { value: "482910" },
			});
			const form = allEls(mounted.root).find((el) => el.tag === "form");
			(form?.props.onSubmit as (e: Event) => void)({
				preventDefault: () => undefined,
			} as Event);
			await flush();

			const rendered = textOf(mounted.root);
			expect(rendered).toContain("Alice Trio");
			expect(rendered).toContain("2 / 3–6 performers");
			expect(rendered).toContain("Bella");
			expect(rendered).not.toContain("Join code:");
			expect(rendered).not.toContain("482910");
		} finally {
			mounted.dispose();
		}
	});
});

describe("Mixed-cart ensemble blockers and AdminEnsembleReportPanel", () => {
	it("shows ensemble blocker in mixed cart and removing blocking line preserves saved group", async () => {
		const cart = createRegistrationCart([
			{
				lineId: "line-solo",
				childId: "child-alice",
				childName: "Alice",
				divisionId: "div-strings",
				divisionName: "Strings",
				teacherId: "teacher-1",
				teacherName: "Dr. Clara",
				classId: "cls-solo",
				className: "Strings Solo 8-13",
				priceCents: 4000,
				pieces: [{ title: "Air", composer: "Bach", durationSeconds: 180 }],
			},
			{
				lineId: "line-ens",
				classRegistrationId: "reg-ens-1",
				collaborative: true,
				performingGroupName: "Alice Trio",
				childId: "child-alice",
				childName: "Alice",
				divisionId: "div-strings",
				divisionName: "Strings",
				teacherId: "teacher-1",
				teacherName: "Dr. Clara",
				classId: SE_14_18.id,
				className: SE_14_18.displayName,
				priceCents: 6500,
				pieces: [{ title: "Trio", composer: "Haydn", durationSeconds: 240 }],
			},
		]);
		let discardCalls = 0;
		Object.assign(apiMocks, {
			discardEnsembleDraft: async () => {
				discardCalls += 1;
				return {};
			},
			evaluateRegistrationEligibility: async (
				_slug: string,
				_fest: string,
				items: Array<{ childId: string; festivalClassId: string }>,
			) => {
				const results = items.map((item) =>
					item.festivalClassId === "cls-solo"
						? {
								childId: item.childId,
								festivalClassId: item.festivalClassId,
								eligible: true,
								isEligible: true,
								reasonCode: "AVAILABLE" as const,
							}
						: {
								childId: item.childId,
								festivalClassId: item.festivalClassId,
								eligible: false,
								isEligible: false,
								reasonCode: "CLASS_NOT_AVAILABLE" as const,
								message: "At least 3 performers are required (currently 2).",
								ensembleBlocker: {
									kind: "below_minimum" as const,
									groupName: "Alice Trio",
									currentCount: 2,
									requiredMinimum: 3,
									requiredMaximum: 6,
									oldestAge: 15,
									classMinimumAge: 14,
									classMaximumAge: 18,
								},
							},
				);
				return {
					eligible: results.every((r) => r.eligible),
					isEligible: results.every((r) => r.isEligible),
					results,
					items: results,
				};
			},
		});

		const mounted = mountInBoundary(() => {
			const eligibility = useCartEligibility({
				slug: "pafe",
				festivalSlug: "spring-2026",
				csrfToken: "csrf-a",
				cart,
			});
			return createComponent(FestivalRegistrationCartView, {
				cart,
				eligibility,
				isSubmitting: false,
				error: null,
				onSubmitCheckout: () => undefined,
				canJoinWaitlist: () => false,
				onJoinWaitlist: () => undefined,
			});
		});

		try {
			await flush();
			const rendered = textOf(mounted.root);
			expect(rendered).toContain("Alice Trio");
			expect(rendered).toContain("2/3 currently on roster");
			const checkoutBtn = findButton(mounted.root, "Continue to Checkout");
			expect(checkoutBtn?.props.disabled).toBe(true);

			const removeButtons = allEls(mounted.root).filter(
				(el) => el.tag === "button" && textOf(el).trim() === "Remove",
			);
			expect(removeButtons).toHaveLength(2);
			(removeButtons[1]?.props.onClick as () => void)();
			await flush();

			expect(cart.items()).toHaveLength(1);
			expect(cart.items()[0]?.classId).toBe("cls-solo");
			expect(discardCalls).toBe(0);
			expect(
				findButton(mounted.root, "Continue to Checkout")?.props.disabled,
			).toBe(false);
		} finally {
			mounted.dispose();
		}
	});

	it("renders AdminEnsembleReportPanel with roster, min/max, state, and owner contact", async () => {
		const entry: AdminEnsembleReportEntryDto = {
			registrationId: "reg-ens-1",
			ensembleGroupId: "grp-1",
			festivalId: "fest-1",
			festivalClassId: SE_14_18.id,
			classDisplayName: "SE.14-18 Chamber Trio",
			divisionId: "div-strings",
			divisionName: "Strings",
			performingGroupName: "Emerald Trio",
			primaryPerformer: {
				id: "mem-1",
				parentCustomerId: "cust-a",
				childId: "child-alice",
				childDisplayName: "Alice",
				role: "primary",
				age: 12,
				joinedAt: "2026-06-01T12:00:00.000Z",
			},
			roster: [
				{
					id: "mem-1",
					parentCustomerId: "cust-a",
					childId: "child-alice",
					childDisplayName: "Alice",
					role: "primary",
					age: 12,
					joinedAt: "2026-06-01T12:00:00.000Z",
				},
				{
					id: "mem-2",
					parentCustomerId: "cust-b",
					childId: "child-bella",
					childDisplayName: "Bella",
					role: "member",
					age: 15,
					joinedAt: "2026-06-01T12:05:00.000Z",
				},
			],
			currentCount: 2,
			minimumPerformers: 3,
			maximumPerformers: 6,
			ageRange: { minimumAge: 14, maximumAge: 18 },
			oldestAge: 15,
			registrationState: "draft",
			joinCode: "482910",
			joinCodeActive: true,
			hasBlockingCheckout: false,
			owner: {
				customerId: "cust-a",
				displayName: "Owner AliceMom",
				email: "alicemom@example.com",
				phone: "555-0101",
			},
		};
		Object.assign(apiMocks, {
			listAdminEnsembles: async () => ({
				festivalId: "fest-1",
				festivalShortName: "spring-2026",
				entries: [entry],
			}),
			removeAdminEnsembleMember: async () => ({
				entry: {
					...entry,
					currentCount: 1,
					roster: [entry.roster[0]],
				},
			}),
		});

		const mounted = mountInBoundary(() =>
			createComponent(AdminEnsembleReportPanel, {
				isOpen: true,
				slug: "pafe",
				festivalSlug: "spring-2026",
				idToken: "admin-tok",
			}),
		);
		try {
			await flush();
			const rendered = textOf(mounted.root);
			expect(rendered).toContain("Emerald Trio");
			expect(rendered).toContain("SE.14-18 Chamber Trio");
			expect(rendered).toContain("2 / 3–6 performers");
			expect(rendered).toContain("Owner AliceMom");
			expect(rendered).toContain("alicemom@example.com");
			expect(rendered).toContain("555-0101");
			expect(rendered).toContain("Alice (age 12) · primary");
			expect(rendered).toContain("Bella (age 15) · member");

			const removeBtn = findButton(mounted.root, "Remove member");
			expect(removeBtn).toBeDefined();
			(removeBtn?.props.onClick as () => void)();
			await flush();
			expect(textOf(mounted.root)).toContain("1 / 3–6 performers");
			expect(textOf(mounted.root)).not.toContain("Bella");
		} finally {
			mounted.dispose();
		}
	});
});
