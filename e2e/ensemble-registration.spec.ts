import type {
	AdminEnsembleReportEntryDto,
	EnsembleCustomerViewDto,
	EnsembleOwnerCustomerViewDto,
	EnsembleParticipantCustomerViewDto,
	EnsembleRosterMemberDto,
	RegistrationEligibleClass,
} from "@festival/common";
import type { BrowserContext, Route } from "@playwright/test";
import {
	expect,
	isExternalTarget,
	signInAdmin,
	signInCustomer,
	test,
} from "./phase1/helpers/fixtures.ts";

const ORG_SLUG = "pafe-northwest";
const FEST_SLUG = "spring-2026";
const JOIN_CODE = "482910";

interface MockHousehold {
	customerId: string;
	displayName: string;
	email: string;
	phone: string;
	children: Array<{
		id: string;
		displayName: string;
		age: number;
		hasCurrentValidAgeSnapshot: boolean;
	}>;
}

const HOUSEHOLD_A: MockHousehold = {
	customerId: "cust-a",
	displayName: "Dr. Clara Schumann",
	email: "clara.schumann@pafe-teachers.example.org",
	phone: "+1 (206) 555-0101",
	children: [
		{
			id: "child-alice",
			displayName: "Alice",
			age: 12,
			hasCurrentValidAgeSnapshot: true,
		},
		{
			id: "child-amy",
			displayName: "Amy",
			age: 11,
			hasCurrentValidAgeSnapshot: true,
		},
	],
};

const HOUSEHOLD_B: MockHousehold = {
	customerId: "cust-b",
	displayName: "Jordan Ellis",
	email: "jordan.ellis@pafe-e2e.example.org",
	phone: "+1 (206) 555-0901",
	children: [
		{
			id: "child-bella",
			displayName: "Bella",
			age: 15,
			hasCurrentValidAgeSnapshot: true,
		},
		{
			id: "child-ben",
			displayName: "Ben",
			age: 13,
			hasCurrentValidAgeSnapshot: true,
		},
	],
};

const SOLO_8_13: RegistrationEligibleClass = {
	id: "cls-solo-8-13",
	displayName: "Strings Solo 8-13",
	divisionId: "div-strings",
	classSubtypeId: "sub-solo",
	classSubtypeName: "Solo",
	collaborative: false,
	requiresConcerto: false,
	minimumAge: 8,
	maximumAge: 13,
	minimumPerformers: 1,
	maximumPerformers: 1,
	price: "40.00",
	maximumPerformancePieces: 2,
	performanceMinutes: 10,
	capacity: 10,
	placedCount: 0,
	availability: "open",
	isRegistrationOpen: true,
};

const SE_14_18: RegistrationEligibleClass = {
	id: "cls-se-14-18",
	displayName: "SE.14-18 Chamber Trio",
	divisionId: "div-strings",
	classSubtypeId: "sub-ens",
	classSubtypeName: "Chamber Ensemble",
	collaborative: true,
	requiresConcerto: false,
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

interface SharedEnsembleState {
	draft: {
		registrationId: string;
		ensembleGroupId: string;
		festivalClassId: string;
		classDisplayName: string;
		performingGroupName: string;
		joinCode: string;
		joinCodeActive: boolean;
		teacherMembershipId: string;
		accompanistMembershipId: string | null;
		pieces: Array<{ title: string; composer: string; durationSeconds: number }>;
		roster: EnsembleRosterMemberDto[];
	} | null;
	checkoutPayloads: unknown[];
}

function buildCustomerView(
	draft: NonNullable<SharedEnsembleState["draft"]>,
	customerId: string,
): EnsembleCustomerViewDto | null {
	const ownMembers = draft.roster
		.filter((m) => m.parentCustomerId === customerId)
		.map(({ parentCustomerId: _p, ...m }) => m);
	const isOwner = customerId === HOUSEHOLD_A.customerId;
	if (!isOwner && ownMembers.length === 0) return null;

	const oldestAge = Math.max(...draft.roster.map((m) => m.age ?? 0));
	const sizeEligible = draft.roster.length >= 3 && draft.roster.length <= 6;
	const ageEligible = oldestAge >= 14 && oldestAge <= 18;
	const base = {
		registrationId: draft.registrationId,
		ensembleGroupId: draft.ensembleGroupId,
		festivalId: "fest-1",
		festivalClassId: draft.festivalClassId,
		classDisplayName: draft.classDisplayName,
		performingGroupName: draft.performingGroupName,
		registrationState: "draft" as const,
		totalMemberCount: draft.roster.length,
		minimumPerformers: 3,
		maximumPerformers: 6,
		ownMembers,
	};
	if (!isOwner) {
		return { ...base, isOwner: false } satisfies EnsembleParticipantCustomerViewDto;
	}
	const blockers = [];
	if (!sizeEligible) {
		blockers.push({
			kind: "below_minimum" as const,
			groupName: draft.performingGroupName,
			currentCount: draft.roster.length,
			requiredMinimum: 3,
			requiredMaximum: 6,
			oldestAge,
			classMinimumAge: 14,
			classMaximumAge: 18,
		});
	}
	if (!ageEligible) {
		blockers.push({
			kind: "age_band_mismatch" as const,
			groupName: draft.performingGroupName,
			currentCount: draft.roster.length,
			requiredMinimum: 3,
			requiredMaximum: 6,
			oldestAge,
			classMinimumAge: 14,
			classMaximumAge: 18,
		});
	}
	return {
		...base,
		isOwner: true,
		joinCode: draft.joinCode,
		joinCodeActive: draft.joinCodeActive,
		roster: draft.roster,
		evaluation: {
			eligible: sizeEligible && ageEligible,
			oldestAge,
			memberCount: draft.roster.length,
			ageEligible,
			sizeEligible,
			reasons: [],
		},
		blockers,
		hasBlockingCheckout: false,
		teacherMembershipId: draft.teacherMembershipId,
		accompanistMembershipId: draft.accompanistMembershipId,
		pieces: draft.pieces,
	} satisfies EnsembleOwnerCustomerViewDto;
}

function findChildAcrossHouseholds(childId: string) {
	for (const h of [HOUSEHOLD_A, HOUSEHOLD_B]) {
		const child = h.children.find((c) => c.id === childId);
		if (child) return { household: h, child };
	}
	return null;
}

async function installCustomerEnsembleRoutes(
	context: BrowserContext,
	state: SharedEnsembleState,
	household: MockHousehold,
): Promise<void> {
	await context.route("**/__mock-shopify-checkout", async (route: Route) => {
		await route.fulfill({
			status: 200,
			contentType: "text/html",
			body: "<html><body><h1>Mock Shopify Checkout</h1></body></html>",
		});
	});

	await context.route(
		`**/api/organizations/${ORG_SLUG}/divisions`,
		async (route) => {
			await route.fulfill({
				json: {
					divisions: [
						{
							id: "div-strings",
							displayName: "Strings",
							isActive: true,
							displayOrder: 1,
						},
					],
					instruments: [],
				},
			});
		},
	);

	await context.route(
		`**/api/organizations/${ORG_SLUG}/customer/children`,
		async (route) => {
			await route.fulfill({ json: { children: household.children } });
		},
	);

	await context.route(
		`**/api/organizations/${ORG_SLUG}/customer/profile`,
		async (route) => {
			await route.fulfill({
				json: {
					profile: {
						name: household.displayName,
						email: household.email,
						phone: household.phone,
					},
				},
			});
		},
	);

	await context.route(
		`**/api/organizations/${ORG_SLUG}/customer/festivals/${FEST_SLUG}/waitlist`,
		async (route) => {
			await route.fulfill({ json: { entries: [] } });
		},
	);

	await context.route(
		`**/api/organizations/${ORG_SLUG}/customer/festivals/${FEST_SLUG}/registration/class-registrations`,
		async (route) => {
			await route.fulfill({ json: { registrations: [] } });
		},
	);

	await context.route(
		`**/api/organizations/${ORG_SLUG}/customer/festivals/${FEST_SLUG}/registration/teachers*`,
		async (route) => {
			await route.fulfill({
				json: { teachers: [{ id: "teacher-1", name: "Dr. Clara Schumann" }] },
			});
		},
	);

	await context.route(
		`**/api/organizations/${ORG_SLUG}/customer/festivals/${FEST_SLUG}/registration/accompanists`,
		async (route) => {
			await route.fulfill({ json: { accompanists: [] } });
		},
	);

	await context.route(
		`**/api/organizations/${ORG_SLUG}/customer/festivals/${FEST_SLUG}/registration/eligible-classes*`,
		async (route) => {
			await route.fulfill({ json: { classes: [SOLO_8_13, SE_14_18] } });
		},
	);

	await context.route(
		`**/api/organizations/${ORG_SLUG}/customer/festivals/${FEST_SLUG}/registration/eligibility`,
		async (route) => {
			const body = route.request().postDataJSON() as {
				items: Array<{
					id?: string;
					childId: string;
					festivalClassId: string;
					classRegistrationId?: string;
				}>;
			};
			const results = body.items.map((item) => {
				if (item.festivalClassId === SOLO_8_13.id) {
					return {
						childId: item.childId,
						festivalClassId: item.festivalClassId,
						eligible: true,
						isEligible: true,
						reasonCode: "AVAILABLE" as const,
						...(item.id ? { lineItemId: item.id } : {}),
					};
				}
				if (!item.classRegistrationId || !state.draft) {
					return {
						childId: item.childId,
						festivalClassId: item.festivalClassId,
						eligible: false,
						isEligible: false,
						reasonCode: "CLASS_NOT_AVAILABLE" as const,
						message: "An ensemble draft group is required.",
						ensembleBlocker: {
							kind: "missing_draft" as const,
							groupName: SE_14_18.displayName,
							currentCount: 0,
							requiredMinimum: 3,
							requiredMaximum: 6,
							oldestAge: null,
							classMinimumAge: 14,
							classMaximumAge: 18,
						},
						...(item.id ? { lineItemId: item.id } : {}),
					};
				}
				const count = state.draft.roster.length;
				const oldestAge = Math.max(...state.draft.roster.map((m) => m.age ?? 0));
				if (count < 3) {
					return {
						childId: item.childId,
						festivalClassId: item.festivalClassId,
						eligible: false,
						isEligible: false,
						reasonCode: "CLASS_NOT_AVAILABLE" as const,
						message: `At least 3 performers are required (currently ${count}).`,
						ensembleBlocker: {
							kind: "below_minimum" as const,
							groupName: state.draft.performingGroupName,
							currentCount: count,
							requiredMinimum: 3,
							requiredMaximum: 6,
							oldestAge,
							classMinimumAge: 14,
							classMaximumAge: 18,
						},
						...(item.id ? { lineItemId: item.id } : {}),
					};
				}
				if (oldestAge < 14 || oldestAge > 18) {
					return {
						childId: item.childId,
						festivalClassId: item.festivalClassId,
						eligible: false,
						isEligible: false,
						reasonCode: "CLASS_NOT_AVAILABLE" as const,
						message: `Oldest performer age (${oldestAge}) must be between 14 and 18.`,
						ensembleBlocker: {
							kind: "age_band_mismatch" as const,
							groupName: state.draft.performingGroupName,
							currentCount: count,
							requiredMinimum: 3,
							requiredMaximum: 6,
							oldestAge,
							classMinimumAge: 14,
							classMaximumAge: 18,
						},
						...(item.id ? { lineItemId: item.id } : {}),
					};
				}
				return {
					childId: item.childId,
					festivalClassId: item.festivalClassId,
					eligible: true,
					isEligible: true,
					reasonCode: "AVAILABLE" as const,
					...(item.id ? { lineItemId: item.id } : {}),
				};
			});
			const allOk = results.every((r) => r.isEligible);
			await route.fulfill({
				json: { eligible: allOk, isEligible: allOk, results, items: results },
			});
		},
	);

	await context.route(
		`**/api/organizations/${ORG_SLUG}/customer/festivals/${FEST_SLUG}/registration/checkout/restart`,
		async (route) => {
			await route.fulfill({ json: { recoveryReference: null } });
		},
	);

	await context.route(
		`**/api/organizations/${ORG_SLUG}/customer/festivals/${FEST_SLUG}/registration/checkout`,
		async (route) => {
			const payload = route.request().postDataJSON();
			state.checkoutPayloads.push(payload);
			const origin = new URL(route.request().url()).origin;
			await route.fulfill({
				json: { checkoutUrl: `${origin}/__mock-shopify-checkout` },
			});
		},
	);

	await context.route(
		new RegExp(
			`/api/organizations/${ORG_SLUG}/customer/festivals/${FEST_SLUG}/ensembles(?:/|$)`,
		),
		async (route) => {
			const req = route.request();
			const url = new URL(req.url());
			const method = req.method();
			if (method === "GET" && url.pathname.endsWith("/ensembles")) {
				const view = state.draft
					? buildCustomerView(state.draft, household.customerId)
					: null;
				await route.fulfill({ json: { ensembles: view ? [view] : [] } });
				return;
			}
			if (method === "POST" && url.pathname.endsWith("/ensembles")) {
				const body = req.postDataJSON() as {
					festivalClassId: string;
					primaryChildId: string;
					teacherMembershipId: string;
					performingGroupName?: string;
					pieces: Array<{
						title: string;
						composer: string;
						durationSeconds: number;
					}>;
				};
				const found = findChildAcrossHouseholds(body.primaryChildId);
				state.draft = {
					registrationId: "reg-ens-1",
					ensembleGroupId: "grp-ens-1",
					festivalClassId: body.festivalClassId,
					classDisplayName: SE_14_18.displayName,
					performingGroupName: body.performingGroupName ?? "Alice Trio",
					joinCode: JOIN_CODE,
					joinCodeActive: true,
					teacherMembershipId: body.teacherMembershipId,
					accompanistMembershipId: null,
					pieces: body.pieces,
					roster: [
						{
							id: "mem-1",
							parentCustomerId: household.customerId,
							childId: body.primaryChildId,
							childDisplayName: found?.child.displayName ?? "Alice",
							role: "primary",
							age: found?.child.age ?? 12,
							joinedAt: "2026-06-01T12:00:00.000Z",
						},
					],
				};
				await route.fulfill({
					status: 201,
					json: {
						ensemble: buildCustomerView(state.draft, household.customerId),
					},
				});
				return;
			}
			if (method === "POST" && url.pathname.endsWith("/ensembles/join")) {
				const body = req.postDataJSON() as {
					joinCode: string;
					childId: string;
				};
				if (!state.draft || body.joinCode !== state.draft.joinCode) {
					await route.fulfill({
						status: 404,
						json: { error: "Ensemble join code not found." },
					});
					return;
				}
				const found = findChildAcrossHouseholds(body.childId);
				if (found) {
					state.draft.roster.push({
						id: `mem-${state.draft.roster.length + 1}`,
						parentCustomerId: found.household.customerId,
						childId: found.child.id,
						childDisplayName: found.child.displayName,
						role: "member",
						age: found.child.age,
						joinedAt: "2026-06-01T12:05:00.000Z",
					});
				}
				await route.fulfill({
					json: {
						ensemble: buildCustomerView(state.draft, household.customerId),
					},
				});
				return;
			}
			await route.continue();
		},
	);
}

async function installAdminEnsembleRoutes(
	context: BrowserContext,
	state: SharedEnsembleState,
): Promise<void> {
	await context.route(
		new RegExp(
			`/api/organizations/${ORG_SLUG}/festivals/${FEST_SLUG}/admin/ensembles(?:/|$)`,
		),
		async (route) => {
			if (!state.draft) {
				await route.fulfill({
					json: {
						festivalId: "fest-1",
						festivalShortName: FEST_SLUG,
						entries: [],
					},
				});
				return;
			}
			const oldestAge = Math.max(
				...state.draft.roster.map((m) => m.age ?? 0),
			);
			const entry: AdminEnsembleReportEntryDto = {
				registrationId: state.draft.registrationId,
				ensembleGroupId: state.draft.ensembleGroupId,
				festivalId: "fest-1",
				festivalClassId: state.draft.festivalClassId,
				classDisplayName: state.draft.classDisplayName,
				divisionId: "div-strings",
				divisionName: "Strings",
				performingGroupName: state.draft.performingGroupName,
				primaryPerformer: state.draft.roster[0] ?? null,
				roster: state.draft.roster,
				currentCount: state.draft.roster.length,
				minimumPerformers: 3,
				maximumPerformers: 6,
				ageRange: { minimumAge: 14, maximumAge: 18 },
				oldestAge,
				registrationState: "draft",
				joinCode: state.draft.joinCode,
				joinCodeActive: state.draft.joinCodeActive,
				hasBlockingCheckout: false,
				owner: {
					customerId: HOUSEHOLD_A.customerId,
					displayName: HOUSEHOLD_A.displayName,
					email: HOUSEHOLD_A.email,
					phone: HOUSEHOLD_A.phone,
				},
			};
			await route.fulfill({
				json: {
					festivalId: "fest-1",
					festivalShortName: FEST_SLUG,
					entries: [entry],
				},
			});
		},
	);
}

test.describe("Collaborative Ensemble Registration E2E", () => {
	test.skip(
		isExternalTarget(),
		"Ensemble E2E spec requires local E2E harness",
	);

	test("full ensemble lifecycle: draft, 6-digit join, mixed-cart blocker, checkout preservation, and admin roster report", async ({
		page,
		browser,
	}) => {
		const state: SharedEnsembleState = {
			draft: null,
			checkoutPayloads: [],
		};

		// 1. Household A creates Solo + Ensemble Draft
		await signInCustomer(page, "teacher");
		await installCustomerEnsembleRoutes(page.context(), state, HOUSEHOLD_A);
		await page.goto(`/org/${ORG_SLUG}/festival/${FEST_SLUG}/register`);

		await page.locator("#registration-child").selectOption("child-alice");
		await page.locator("#registration-division").selectOption("div-strings");
		await page.locator("#registration-teacher").selectOption("teacher-1");

		const soloRow = page
			.locator("article.parent-list-row")
			.filter({ hasText: "Strings Solo 8-13" });
		const ensembleRow = page
			.locator("article.parent-list-row")
			.filter({ hasText: "SE.14-18 Chamber Trio" });
		await expect(soloRow).toBeVisible();
		await expect(ensembleRow).toBeVisible();
		await expect(ensembleRow).toContainText("Ensemble (3–6)");

		// Add Solo 8-13 to cart first so we test a mixed cart
		await soloRow.getByRole("button", { name: "Register" }).click();
		await page.locator("#registration-piece-title").fill("Air on the G String");
		await page.locator("#registration-piece-composer").fill("J.S. Bach");
		await page.locator("#registration-piece-minutes").fill("3");
		await page.getByRole("button", { name: "Save piece" }).click();
		await page.getByRole("button", { name: "Add to Cart" }).click();

		// Open SE.14-18 Chamber Trio and create Ensemble Draft
		await ensembleRow.getByRole("button", { name: "Register" }).click();
		await page.locator("#registration-piece-title").fill("Piano Trio No. 1");
		await page.locator("#registration-piece-composer").fill("Mendelssohn");
		await page.locator("#registration-piece-minutes").fill("5");
		await page.getByRole("button", { name: "Save piece" }).click();

		const draftPanel = page.getByTestId("ensemble-draft-panel");
		await expect(draftPanel).toBeVisible();
		await expect(
			draftPanel.getByLabel("Performing Group name"),
		).toHaveValue("Alice Trio");
		await expect(page.getByTestId("ensemble-privacy-notice")).toContainText(
			"Other households joining this ensemble will see this Performing Group name.",
		);

		await draftPanel.getByRole("button", { name: "Save Ensemble Draft" }).click();
		await expect(page.getByTestId("ensemble-join-code")).toContainText(
			`Join code: ${JOIN_CODE}`,
		);
		await draftPanel.getByRole("button", { name: "Add to Cart" }).click();

		// 2. Household B joins via 6-digit code in an isolated context
		const contextB = await browser.newContext();
		const pageB = await contextB.newPage();
		try {
			await signInCustomer(pageB, "accompanist-prospect");
			await installCustomerEnsembleRoutes(contextB, state, HOUSEHOLD_B);
			await pageB.goto(`/org/${ORG_SLUG}/festival/${FEST_SLUG}/register`);

			const joinPanelB = pageB.getByTestId("ensemble-join-panel");
			await joinPanelB.getByLabel("6-digit join code").fill(JOIN_CODE);
			await joinPanelB.getByLabel("Performer").selectOption("child-bella");
			await joinPanelB.getByRole("button", { name: "Join Ensemble" }).click();

			const listB = pageB.getByTestId("customer-ensembles-list");
			await expect(listB).toContainText("Alice Trio");
			await expect(listB).toContainText("2 / 3–6 performers");
			await expect(listB).toContainText("Your performer: Bella");
			await expect(listB).not.toContainText(JOIN_CODE);
			await expect(listB).not.toContainText("Alice (");

			// 3. Household A checks mixed cart: Solo eligible, Ensemble blocked at 2/3
			await draftPanel.getByRole("button", { name: "View Cart" }).click();
			await expect(page.getByTestId("ensemble-blocker-alert")).toContainText(
				"2/3 currently on roster",
			);
			await expect(
				page.getByRole("button", { name: "Continue to Checkout" }),
			).toBeDisabled();

			// 4. Third performer (Ben, age 13) joins in Household B -> clears 3/3 blocker
			await joinPanelB.getByLabel("6-digit join code").fill(JOIN_CODE);
			await joinPanelB.getByLabel("Performer").selectOption("child-ben");
			await joinPanelB.getByRole("button", { name: "Join Ensemble" }).click();
			await expect(listB).toContainText("3 / 3–6 performers");
		} finally {
			await contextB.close();
		}

		// Re-check cart in Household A: now eligible & ready for checkout
		await page.reload();
		await expect(page.getByTestId("ensemble-blocker-alert")).toHaveCount(0);
		const checkoutBtn = page.getByRole("button", {
			name: "Continue to Checkout",
		});
		await expect(checkoutBtn).toBeEnabled();
		await checkoutBtn.click();
		await page.waitForURL("**/__mock-shopify-checkout");

		expect(state.checkoutPayloads).toHaveLength(1);
		const submittedLines = (
			state.checkoutPayloads[0] as {
				lineItems: Array<{ classRegistrationId?: string }>;
			}
		).lineItems;
		expect(
			submittedLines.some((l) => l.classRegistrationId === "reg-ens-1"),
		).toBe(true);

		// Unfinished checkout preserves saved ensemble roster & code
		await page.goto(`/org/${ORG_SLUG}/festival/${FEST_SLUG}/register`);
		const ownerSummary = page.getByTestId("customer-ensembles-list");
		await expect(ownerSummary).toContainText("Alice Trio");
		await expect(ownerSummary).toContainText("3 / 3–6 performers");
		await expect(ownerSummary).toContainText(`Join code: ${JOIN_CODE}`);

		// 5. Admin views Ensemble Roster & Owner Contact report
		const adminContext = await browser.newContext();
		const adminPage = await adminContext.newPage();
		try {
			await signInAdmin(adminPage);
			await installAdminEnsembleRoutes(adminContext, state);
			await adminPage.goto(
				`/org/${ORG_SLUG}/festival/${FEST_SLUG}/admin/classes`,
			);
			await adminPage
				.getByRole("button", { name: "Ensemble rosters" })
				.click();

			const reportPanel = adminPage.getByTestId(
				"admin-ensemble-report-panel",
			);
			await expect(reportPanel).toBeVisible();
			await expect(reportPanel).toContainText("Alice Trio");
			await expect(reportPanel).toContainText("SE.14-18 Chamber Trio");
			await expect(reportPanel).toContainText("3 / 3–6 performers");
			await expect(reportPanel).toContainText(HOUSEHOLD_A.displayName);
			await expect(reportPanel).toContainText(HOUSEHOLD_A.email);
			await expect(reportPanel).toContainText(HOUSEHOLD_A.phone);
			await expect(reportPanel).toContainText("Alice (age 12)");
			await expect(reportPanel).toContainText("Bella (age 15)");
			await expect(reportPanel).toContainText("Ben (age 13)");
		} finally {
			await adminContext.close();
		}
	});
});
