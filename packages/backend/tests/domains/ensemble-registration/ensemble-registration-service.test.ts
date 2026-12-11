import { describe, expect, it } from "bun:test";
import { randomUUID } from "node:crypto";
import { CUSTOMER_SESSION_COOKIE } from "../../../src/customer/customer-account-service.js";
import {
	createEnsembleServiceTestFixture,
	PUBLIC_ORIGIN,
} from "./ensemble-registration-test-fixture.js";

const BASE_PIECE = {
	title: "Piano Trio No. 1",
	composer: "Mendelssohn",
	durationSeconds: 300,
};

describe("EnsembleRegistrationService & HTTP routes (InMemory)", () => {
	it("enforces sliding-window join rate limiter per organization and customer", async () => {
		const f = await createEnsembleServiceTestFixture({ maxJoinAttempts: 10 });
		const draft = await f.ensembleService.createEnsembleDraft({
			organizationId: f.organization.id,
			festivalShortName: f.festival.shortName,
			customerId: f.parentA.customer.id,
			festivalClassId: f.se8To13.id,
			primaryChildId: f.parentA.children[0].id,
			teacherMembershipId: f.teacherGrant.id,
			pieces: [BASE_PIECE],
		});
		expect(draft.performingGroupName).toBe("Alice Trio");

		for (let i = 0; i < 10; i++) {
			await expect(
				f.ensembleService.joinEnsembleByCode({
					organizationId: f.organization.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentB.customer.id,
					joinCode: "000000",
					childId: f.parentB.children[0].id,
				}),
			).rejects.toMatchObject({ status: 404 });
		}

		await expect(
			f.ensembleService.joinEnsembleByCode({
				organizationId: f.organization.id,
				festivalShortName: f.festival.shortName,
				customerId: f.parentB.customer.id,
				joinCode: draft.joinCode,
				childId: f.parentB.children[0].id,
			}),
		).rejects.toMatchObject({
			status: 429,
			code: "ensemble_join_rate_limited",
		});

		// Other customer is unaffected
		const cJoined = await f.ensembleService.joinEnsembleByCode({
			organizationId: f.organization.id,
			festivalShortName: f.festival.shortName,
			customerId: f.parentC.customer.id,
			joinCode: draft.joinCode,
			childId: f.parentC.children[0].id,
		});
		expect(cJoined.isOwner).toBe(false);

		// Advancing past 60s window resets limit for parentB
		f.advanceMs(61_000);
		const bJoined = await f.ensembleService.joinEnsembleByCode({
			organizationId: f.organization.id,
			festivalShortName: f.festival.shortName,
			customerId: f.parentB.customer.id,
			joinCode: draft.joinCode,
			childId: f.parentB.children[0].id,
		});
		expect(bJoined.totalMemberCount).toBe(3);
	});

	it("enforces non-collaborative rejection, primary underage allowance, owner edits, and strict household privacy", async () => {
		const f = await createEnsembleServiceTestFixture();

		// Non-collaborative class rejected
		await expect(
			f.ensembleService.createEnsembleDraft({
				organizationId: f.organization.id,
				festivalShortName: f.festival.shortName,
				customerId: f.parentA.customer.id,
				festivalClassId: f.soloClass.id,
				primaryChildId: f.parentA.children[0].id,
				teacherMembershipId: f.teacherGrant.id,
				pieces: [BASE_PIECE],
			}),
		).rejects.toMatchObject({ status: 400, code: "non_collaborative_class" });

		// 12yo primary allowed to create Draft in SE.14-18 (younger than class.minimumAge)
		const draft = await f.ensembleService.createEnsembleDraft({
			organizationId: f.organization.id,
			festivalShortName: f.festival.shortName,
			customerId: f.parentA.customer.id,
			festivalClassId: f.se14To18.id,
			primaryChildId: f.parentA.children[0].id,
			teacherMembershipId: f.teacherGrant.id,
			pieces: [BASE_PIECE],
		});
		expect(draft.isOwner).toBe(true);
		expect(draft.blockers.some((b) => b.kind === "below_minimum")).toBe(true);
		expect(draft.blockers.some((b) => b.kind === "age_band_mismatch")).toBe(
			true,
		);

		// Partner B (15yo) joins -> non-owner view must NOT leak joinCode, roster, contacts, or pieces
		const partnerView = await f.ensembleService.joinEnsembleByCode({
			organizationId: f.organization.id,
			festivalShortName: f.festival.shortName,
			customerId: f.parentB.customer.id,
			joinCode: draft.joinCode,
			childId: f.parentB.children[1].id,
		});
		expect(partnerView.isOwner).toBe(false);
		expect(partnerView.performingGroupName).toBe("Alice Trio");
		expect(partnerView.totalMemberCount).toBe(2);
		expect(partnerView.ownMembers).toHaveLength(1);
		expect(partnerView.ownMembers[0]?.childDisplayName).toBe("Bella");
		expect("joinCode" in partnerView).toBe(false);
		expect("roster" in partnerView).toBe(false);
		expect("evaluation" in partnerView).toBe(false);
		expect("blockers" in partnerView).toBe(false);
		expect("pieces" in partnerView).toBe(false);
		expect("teacherMembershipId" in partnerView).toBe(false);

		// Unrelated parent C gets 404
		await expect(
			f.ensembleService.getCustomerEnsemble({
				organizationId: f.organization.id,
				festivalShortName: f.festival.shortName,
				customerId: f.parentC.customer.id,
				registrationId: draft.registrationId,
			}),
		).rejects.toMatchObject({ status: 404 });

		// Non-owner cannot PATCH or waitlist or discard
		await expect(
			f.ensembleService.updateEnsembleDraft({
				organizationId: f.organization.id,
				festivalShortName: f.festival.shortName,
				customerId: f.parentB.customer.id,
				registrationId: draft.registrationId,
				performingGroupName: "Hijacked",
			}),
		).rejects.toMatchObject({ status: 403 });

		// Owner edits group name, accompanist, pieces, and Draft class correction
		const updated = await f.ensembleService.updateEnsembleDraft({
			organizationId: f.organization.id,
			festivalShortName: f.festival.shortName,
			customerId: f.parentA.customer.id,
			registrationId: draft.registrationId,
			performingGroupName: "Emerald Trio",
			festivalClassId: f.se8To13.id,
			accompanistMembershipId: f.accompGrant.id,
			pieces: [
				{ title: "Dumky Trio", composer: "Dvorak", durationSeconds: 420 },
			],
		});
		expect(updated.registrationId).toBe(draft.registrationId);
		expect(updated.ensembleGroupId).toBe(draft.ensembleGroupId);
		expect(updated.joinCode).toBe(draft.joinCode);
		expect(updated.performingGroupName).toBe("Emerald Trio");
		expect(updated.festivalClassId).toBe(f.se8To13.id);
		expect(updated.accompanistMembershipId).toBe(f.accompGrant.id);
		expect(updated.pieces[0]?.title).toBe("Dumky Trio");
		expect(updated.roster).toHaveLength(2);
	});

	it("supports mixed-cart eligibility blockers and checkout-lock removal rules", async () => {
		const f = await createEnsembleServiceTestFixture();

		// Create draft in SE.14-18 with Alice (12) + Amy (11) -> below_minimum AND age_band_mismatch
		const draft = await f.ensembleService.createEnsembleDraft({
			organizationId: f.organization.id,
			festivalShortName: f.festival.shortName,
			customerId: f.parentA.customer.id,
			festivalClassId: f.se14To18.id,
			primaryChildId: f.parentA.children[0].id,
			teacherMembershipId: f.teacherGrant.id,
			pieces: [BASE_PIECE],
		});

		// Mixed cart: Solo (Alice, 12 in 8-13) + Ensemble (under-min) -> Solo eligible, Ensemble blocked
		const mixed = await f.classCheckoutService.evaluateEligibility({
			organizationId: f.organization.id,
			customerId: f.parentA.customer.id,
			festivalShortName: f.festival.shortName,
			items: [
				{ childId: f.parentA.children[0].id, festivalClassId: f.soloClass.id },
				{
					childId: f.parentA.children[0].id,
					festivalClassId: f.se14To18.id,
					classRegistrationId: draft.registrationId,
				},
			],
		});
		expect(mixed.isEligible).toBe(false);
		expect(mixed.results[0]?.eligible).toBe(true);
		expect(mixed.results[1]?.eligible).toBe(false);
		expect(mixed.results[1]?.ensembleBlocker?.kind).toBe("below_minimum");
		expect(mixed.results[1]?.ensembleBlocker?.currentCount).toBe(1);
		expect(mixed.results[1]?.ensembleBlocker?.requiredMinimum).toBe(3);

		// Missing draft blocker for collaborative class without registrationId
		const missingDraft = await f.classCheckoutService.evaluateEligibility({
			organizationId: f.organization.id,
			customerId: f.parentA.customer.id,
			festivalShortName: f.festival.shortName,
			items: [
				{ childId: f.parentA.children[0].id, festivalClassId: f.se14To18.id },
			],
		});
		expect(missingDraft.results[0]?.ensembleBlocker?.kind).toBe(
			"missing_draft",
		);

		// Below-minimum waitlist rejected with 409 and NO queue timestamp
		await expect(
			f.ensembleService.submitEnsembleDraftToWaitlist({
				organizationId: f.organization.id,
				festivalShortName: f.festival.shortName,
				customerId: f.parentA.customer.id,
				registrationId: draft.registrationId,
			}),
		).rejects.toMatchObject({ status: 409 });
		const stillDraft = await f.regRepo.findById(
			f.organization.id,
			draft.registrationId,
		);
		expect(stillDraft?.state).toBe("draft");
		expect(stillDraft?.queuedAt).toBeNull();

		// Add Amy (11), Ben (13), Bella (15) -> 4 members, oldestAge=15 -> valid in SE.14-18
		await f.ensembleService.joinEnsembleByCode({
			organizationId: f.organization.id,
			festivalShortName: f.festival.shortName,
			customerId: f.parentA.customer.id,
			joinCode: draft.joinCode,
			childId: f.parentA.children[1].id,
		});
		await f.ensembleService.joinEnsembleByCode({
			organizationId: f.organization.id,
			festivalShortName: f.festival.shortName,
			customerId: f.parentB.customer.id,
			joinCode: draft.joinCode,
			childId: f.parentB.children[0].id,
		});
		await f.ensembleService.joinEnsembleByCode({
			organizationId: f.organization.id,
			festivalShortName: f.festival.shortName,
			customerId: f.parentB.customer.id,
			joinCode: draft.joinCode,
			childId: f.parentB.children[1].id,
		});

		// Start valid Shopify checkout
		await f.classCheckoutService.start({
			organizationId: f.organization.id,
			customerId: f.parentA.customer.id,
			sessionId: f.parentA.sessionId,
			idempotencyKey: randomUUID(),
			buyerAccessToken: "buyer-token",
			festivalShortName: f.festival.shortName,
			classRegistrationId: draft.registrationId,
			festivalClassId: f.se14To18.id,
			childId: f.parentA.children[0].id,
			teacherId: f.teacherGrant.customerId,
			pieces: [BASE_PIECE],
		});

		// Joins paused during open checkout
		await expect(
			f.ensembleService.joinEnsembleByCode({
				organizationId: f.organization.id,
				festivalShortName: f.festival.shortName,
				customerId: f.parentC.customer.id,
				joinCode: draft.joinCode,
				childId: f.parentC.children[0].id,
			}),
		).rejects.toMatchObject({
			status: 409,
			code: "ensemble_joins_paused_during_checkout",
		});

		const ownerView = (await f.ensembleService.getCustomerEnsemble({
			organizationId: f.organization.id,
			festivalShortName: f.festival.shortName,
			customerId: f.parentA.customer.id,
			registrationId: draft.registrationId,
		})) as Extract<
			Awaited<ReturnType<typeof f.ensembleService.getCustomerEnsemble>>,
			{ isOwner: true }
		>;
		const bellaMember = ownerView.roster.find(
			(m) => m.childId === f.parentB.children[1].id,
		);
		const benMember = ownerView.roster.find(
			(m) => m.childId === f.parentB.children[0].id,
		);
		expect(bellaMember).toBeDefined();
		expect(benMember).toBeDefined();
		if (!bellaMember || !benMember) throw new Error("Missing members");

		// Removing Bella (15yo) during open checkout would drop oldestAge to 13 (< 14) -> 409
		await expect(
			f.ensembleService.removeEnsembleMember({
				organizationId: f.organization.id,
				festivalShortName: f.festival.shortName,
				registrationId: draft.registrationId,
				memberId: bellaMember.id,
				actorType: "parent",
				actorId: f.parentB.customer.id,
			}),
		).rejects.toMatchObject({
			status: 409,
			code: "ensemble_removal_blocked_during_checkout",
		});

		// Removing Ben (13yo) leaves Alice (12), Amy (11), Bella (15) -> count=3>=3 & oldestAge=15 in 14-18 -> allowed!
		const afterBenRemoved = await f.ensembleService.removeEnsembleMember({
			organizationId: f.organization.id,
			festivalShortName: f.festival.shortName,
			registrationId: draft.registrationId,
			memberId: benMember.id,
			actorType: "parent",
			actorId: f.parentB.customer.id,
		});
		expect(afterBenRemoved.totalMemberCount).toBe(3);

		// Removing Amy now would drop count to 2 (< 3) -> 409
		const amyMember = ownerView.roster.find(
			(m) => m.childId === f.parentA.children[1].id,
		);
		if (!amyMember) throw new Error("Missing Amy member");
		await expect(
			f.ensembleService.removeEnsembleMember({
				organizationId: f.organization.id,
				festivalShortName: f.festival.shortName,
				registrationId: draft.registrationId,
				memberId: amyMember.id,
				actorType: "parent",
				actorId: f.parentA.customer.id,
			}),
		).rejects.toMatchObject({
			status: 409,
			code: "ensemble_removal_blocked_during_checkout",
		});
	});

	it("enforces customer CSRF/session auth and admin report + member removal via HTTP routes", async () => {
		const f = await createEnsembleServiceTestFixture();
		const baseCustomerUrl = `/api/organizations/${f.organization.slug}/customer/festivals/${f.festival.shortName}/ensembles`;
		const baseAdminUrl = `/api/organizations/${f.organization.slug}/festivals/${f.festival.shortName}/admin/ensembles`;

		// Missing CSRF rejected with 403
		const noCsrfRes = await f.app.request(baseCustomerUrl, {
			method: "POST",
			headers: {
				Cookie: `${CUSTOMER_SESSION_COOKIE}=${f.parentA.sessionId}`,
				Origin: PUBLIC_ORIGIN,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				festivalClassId: f.se8To13.id,
				primaryChildId: f.parentA.children[0].id,
				teacherMembershipId: f.teacherGrant.id,
				pieces: [BASE_PIECE],
			}),
		});
		expect(noCsrfRes.status).toBe(403);

		// Create draft via HTTP
		const createRes = await f.app.request(baseCustomerUrl, {
			method: "POST",
			headers: {
				Cookie: `${CUSTOMER_SESSION_COOKIE}=${f.parentA.sessionId}`,
				Origin: PUBLIC_ORIGIN,
				"X-CSRF-Token": f.parentA.csrfToken,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				festivalClassId: f.se8To13.id,
				primaryChildId: f.parentA.children[0].id,
				teacherMembershipId: f.teacherGrant.id,
				pieces: [BASE_PIECE],
			}),
		});
		expect(createRes.status).toBe(201);
		const createdBody = (await createRes.json()) as {
			ensemble: { registrationId: string; joinCode: string };
		};

		// Partner B joins via HTTP
		const joinRes = await f.app.request(`${baseCustomerUrl}/join`, {
			method: "POST",
			headers: {
				Cookie: `${CUSTOMER_SESSION_COOKIE}=${f.parentB.sessionId}`,
				Origin: PUBLIC_ORIGIN,
				"X-CSRF-Token": f.parentB.csrfToken,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				joinCode: createdBody.ensemble.joinCode,
				childId: f.parentB.children[0].id,
			}),
		});
		expect(joinRes.status).toBe(200);
		const joinBody = (await joinRes.json()) as {
			ensemble: Record<string, unknown>;
		};
		expect(joinBody.ensemble.isOwner).toBe(false);
		expect(joinBody.ensemble.joinCode).toBeUndefined();
		expect(joinBody.ensemble.roster).toBeUndefined();

		// Customer cannot access Admin report
		const forbiddenAdminRes = await f.app.request(baseAdminUrl, {
			headers: { Cookie: `${CUSTOMER_SESSION_COOKIE}=${f.parentA.sessionId}` },
		});
		expect(forbiddenAdminRes.status).toBe(401);

		// Admin gets full roster + owner contact report
		const adminReportRes = await f.app.request(baseAdminUrl, {
			headers: { Authorization: "Bearer admin" },
		});
		expect(adminReportRes.status).toBe(200);
		const reportBody = (await adminReportRes.json()) as {
			entries: Array<{
				performingGroupName: string;
				divisionName: string;
				currentCount: number;
				owner: { displayName: string; email: string; phone: string };
				roster: Array<{ id: string; role: string }>;
			}>;
		};
		expect(reportBody.entries).toHaveLength(1);
		expect(reportBody.entries[0]?.owner).toMatchObject({
			displayName: "Owner AliceMom",
			email: "alicemom@example.com",
			phone: "555-0101",
		});
		expect(reportBody.entries[0]?.divisionName).toBe("Strings");

		// Admin removes partner B's child
		const partnerMember = reportBody.entries[0]?.roster.find(
			(m) => m.role === "member",
		);
		if (!partnerMember) throw new Error("Missing partner member");
		const adminDelRes = await f.app.request(
			`${baseAdminUrl}/${createdBody.ensemble.registrationId}/members/${partnerMember.id}`,
			{
				method: "DELETE",
				headers: { Authorization: "Bearer admin" },
			},
		);
		expect(adminDelRes.status).toBe(200);
		const delBody = (await adminDelRes.json()) as {
			entry: { currentCount: number };
		};
		expect(delBody.entry.currentCount).toBe(1);
	});

	it("returns collaborative classes across age bands in eligible-classes while filtering age-mismatched solo classes", async () => {
		const f = await createEnsembleServiceTestFixture();
		const solo14To18 = await f.orgRepo.createFestivalClassConfiguration({
			organizationId: f.organization.id,
			festivalId: f.festival.id,
			displayName: "Strings Solo 14-18",
			classSubtypeId: f.soloSubtype.id,
			divisionId: f.division.id,
			minimumAge: 14,
			maximumAge: 18,
			price: "45.00",
			maximumPerformancePieces: 2,
			performanceMinutes: 12,
			capacity: 10,
			isActive: true,
			shopifyProductGid: "gid://shopify/Product/solo-14-18",
			shopifyVariantGid: "gid://shopify/ProductVariant/solo-14-18",
		});

		const res = await f.customerAccountService.listRegistrationEligibleClasses(
			f.organization.slug,
			f.festival.shortName,
			f.parentA.sessionId,
			f.parentA.children[0].id,
			f.division.id,
			f.teacherGrant.customerId,
		);
		const ids = res.classes.map((c) => c.id);
		expect(ids).toContain(f.soloClass.id);
		expect(ids).toContain(f.se8To13.id);
		expect(ids).toContain(f.se14To18.id);
		expect(ids).not.toContain(solo14To18.id);

		const se14Dto = res.classes.find((c) => c.id === f.se14To18.id);
		expect(se14Dto).toMatchObject({
			collaborative: true,
			minimumPerformers: 3,
			maximumPerformers: 6,
		});
		const soloDto = res.classes.find((c) => c.id === f.soloClass.id);
		expect(soloDto?.collaborative).toBe(false);
	});
});
