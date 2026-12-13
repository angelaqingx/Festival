import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
	currentPostgresFixture,
	resetPostgresFixture,
} from "../../postgres-test-fixture.js";
import { createEnsemblePgFixture } from "./ensemble-registration-pg-fixture.js";

const currentSchema = currentPostgresFixture("ensemble_workflow");
const integrationTest = process.env.POSTGRES_INTEGRATION_URL ? test : test.skip;

const PIECE = {
	title: "Trio Op. 49",
	composer: "Mendelssohn",
	durationSeconds: 300,
};

describe("Ensemble registration workflow (Postgres 17)", () => {
	integrationTest(
		"1. 6-digit code works immediately before payment, owner adds second child, joins survive unfinished checkout",
		async () => {
			const schema = await currentSchema();
			try {
				const f = await createEnsemblePgFixture(schema);
				const draft = await f.ensembleService.createEnsembleDraft({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentA.customer.id,
					festivalClassId: f.se8To13.id,
					primaryChildId: f.parentA.children[0].id,
					teacherMembershipId: f.teacherGrant.id,
					pieces: [PIECE],
				});
				expect(draft.joinCode).toMatch(/^\d{6}$/);
				expect(draft.joinCodeActive).toBe(true);

				// Owner adds second child Amy with the same code
				const withAmy = await f.ensembleService.joinEnsembleByCode({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentA.customer.id,
					joinCode: draft.joinCode,
					childId: f.parentA.children[1].id,
				});
				expect(withAmy.totalMemberCount).toBe(2);
				expect(withAmy.ownMembers).toHaveLength(2);

				// Partner B joins Ben (13yo) -> roster = 3 (12, 11, 13) -> eligible in SE.8-13
				const partnerJoined = await f.ensembleService.joinEnsembleByCode({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentB.customer.id,
					joinCode: draft.joinCode,
					childId: f.parentB.children[0].id,
				});
				expect(partnerJoined.totalMemberCount).toBe(3);

				// Start checkout, then clear abandoned cart (unfinished checkout)
				const checkoutRes = await f.checkoutService.start({
					organizationId: f.org.id,
					customerId: f.parentA.customer.id,
					sessionId: f.parentA.sessionId,
					idempotencyKey: randomUUID(),
					buyerAccessToken: "buyer-token",
					festivalShortName: f.festival.shortName,
					classRegistrationId: draft.registrationId,
					festivalClassId: f.se8To13.id,
					childId: f.parentA.children[0].id,
					teacherId: f.teacherId,
					pieces: [PIECE],
				});
				const intent = await f.checkout.findIntentByCorrelation(
					f.org.id,
					checkoutRes.correlationId,
				);
				if (!intent) throw new Error("Expected checkout intent");
				const abandoned1 = await f.checkoutService.listAbandonedCarts({
					organizationId: f.org.id,
					customerId: f.parentA.customer.id,
				});
				const cart1 = abandoned1.find(
					(c) => c.correlationId === intent.correlationId,
				);
				if (!cart1) throw new Error("Expected abandoned cart match");
				await f.checkoutService.clearAbandonedCart({
					organizationId: f.org.id,
					recoveryReference: cart1.recoveryReference,
					expectedGeneration: cart1.generation,
					actorId: "admin-1",
					confirmNoPayment: true,
				});

				// Group, joinCode, and all 3 members survive unfinished checkout
				const afterClear = await f.ensembleService.getCustomerEnsemble({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentA.customer.id,
					registrationId: draft.registrationId,
				});
				expect(afterClear.isOwner).toBe(true);
				if (afterClear.isOwner) {
					expect(afterClear.joinCode).toBe(draft.joinCode);
					expect(afterClear.joinCodeActive).toBe(true);
					expect(afterClear.roster).toHaveLength(3);
				}
			} finally {
				await resetPostgresFixture(schema);
			}
		},
	);

	integrationTest(
		"2. 12yo primary + 13 and 15 partners enter SE.14-18 with one owner payment and close join code on projection",
		async () => {
			const schema = await currentSchema();
			try {
				const f = await createEnsemblePgFixture(schema);
				const draft = await f.ensembleService.createEnsembleDraft({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentA.customer.id,
					festivalClassId: f.se14To18.id,
					primaryChildId: f.parentA.children[0].id, // 12yo
					teacherMembershipId: f.teacherGrant.id,
					pieces: [PIECE],
				});
				await f.ensembleService.joinEnsembleByCode({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentB.customer.id,
					joinCode: draft.joinCode,
					childId: f.parentB.children[0].id, // 13yo
				});
				await f.ensembleService.joinEnsembleByCode({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentB.customer.id,
					joinCode: draft.joinCode,
					childId: f.parentB.children[1].id, // 15yo
				});

				const started = await f.checkoutService.start({
					organizationId: f.org.id,
					customerId: f.parentA.customer.id,
					sessionId: f.parentA.sessionId,
					idempotencyKey: randomUUID(),
					buyerAccessToken: "buyer-token",
					festivalShortName: f.festival.shortName,
					classRegistrationId: draft.registrationId,
					festivalClassId: f.se14To18.id,
					childId: f.parentA.children[0].id,
					teacherId: f.teacherId,
					pieces: [PIECE],
				});
				const intent = await f.checkout.findIntentByCorrelation(
					f.org.id,
					started.correlationId,
				);
				if (!intent) throw new Error("Expected checkout intent");

				await f.deliverPaidOrder({
					intent,
					orderGid: "gid://shopify/Order/ens-pay-1",
					webhookId: "wh-ens-pay-1",
					customerGid: f.parentA.shopifyCustomerGid,
				});

				const reg = await f.registrations.findById(
					f.org.id,
					draft.registrationId,
				);
				expect(reg?.state).toBe("registered");
				const group = await f.ensembles.findByRegistrationId(
					f.org.id,
					draft.registrationId,
				);
				expect(group?.joinCodeActive).toBe(false);
				expect(group?.joinCodeClosedAt).not.toBeNull();
			} finally {
				await resetPostgresFixture(schema);
			}
		},
	);

	integrationTest(
		"3. 15yo joins Draft in SE.8-13: blocks checkout until class corrected or 15yo leaves while keeping roster/code/repertoire",
		async () => {
			const schema = await currentSchema();
			try {
				const f = await createEnsemblePgFixture(schema);
				const draft = await f.ensembleService.createEnsembleDraft({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentA.customer.id,
					festivalClassId: f.se8To13.id,
					primaryChildId: f.parentA.children[0].id, // 12yo
					teacherMembershipId: f.teacherGrant.id,
					pieces: [PIECE],
				});
				await f.ensembleService.joinEnsembleByCode({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentB.customer.id,
					joinCode: draft.joinCode,
					childId: f.parentB.children[0].id, // 13yo
				});
				await f.ensembleService.joinEnsembleByCode({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentB.customer.id,
					joinCode: draft.joinCode,
					childId: f.parentB.children[1].id, // 15yo -> age_band_mismatch in SE.8-13
				});

				const evalBlocked = await f.checkoutService.evaluateEligibility({
					organizationId: f.org.id,
					customerId: f.parentA.customer.id,
					festivalShortName: f.festival.shortName,
					items: [
						{
							childId: f.parentA.children[0].id,
							festivalClassId: f.se8To13.id,
							classRegistrationId: draft.registrationId,
						},
					],
				});
				expect(evalBlocked.isEligible).toBe(false);
				expect(evalBlocked.results[0]?.ensembleBlocker?.kind).toBe(
					"age_band_mismatch",
				);
				expect(evalBlocked.results[0]?.ensembleBlocker?.oldestAge).toBe(15);

				// Direct createIntent also blocks at DB lock
				await expect(
					f.checkout.createIntent({
						organizationId: f.org.id,
						customerId: f.parentA.customer.id,
						sessionId: f.parentA.sessionId,
						idempotencyKey: randomUUID(),
						intentType: "class_entry",
						festivalClassId: f.se8To13.id,
						childId: f.parentA.children[0].id,
						shopifyProductGid: f.se8To13.shopifyProductGid,
						shopifyVariantGid: f.se8To13.shopifyVariantGid,
						amount: f.se8To13.price,
						currencyCode: "USD",
						expiresAtIso: "2030-01-01T00:00:00.000Z",
						lines: [
							{
								lineIndex: 0,
								lineType: "class_entry",
								classRegistrationId: draft.registrationId,
								festivalClassId: f.se8To13.id,
								childId: f.parentA.children[0].id,
								shopifyProductGid: f.se8To13.shopifyProductGid,
								shopifyVariantGid: f.se8To13.shopifyVariantGid,
								amount: f.se8To13.price,
								currencyCode: "USD",
							},
						],
					}),
				).rejects.toMatchObject({
					status: 409,
					code: "ensemble_ineligible_for_checkout",
				});

				// Correct class to SE.14-18 -> keeps roster/code/repertoire and becomes eligible
				const corrected = await f.ensembleService.updateEnsembleDraft({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentA.customer.id,
					registrationId: draft.registrationId,
					festivalClassId: f.se14To18.id,
				});
				expect(corrected.joinCode).toBe(draft.joinCode);
				expect(corrected.roster).toHaveLength(3);
				expect(corrected.pieces[0]?.title).toBe(PIECE.title);
				expect(corrected.evaluation.eligible).toBe(true);

				// Switch back to SE.8-13, then remove 15yo -> recalculates and becomes eligible if another 12yo joins
				await f.ensembleService.updateEnsembleDraft({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentA.customer.id,
					registrationId: draft.registrationId,
					festivalClassId: f.se8To13.id,
				});
				const bellaMember = corrected.roster.find(
					(m) => m.childId === f.parentB.children[1].id,
				);
				if (!bellaMember) throw new Error("Missing Bella member");
				await f.ensembleService.removeEnsembleMember({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					registrationId: draft.registrationId,
					memberId: bellaMember.id,
					actorType: "parent",
					actorId: f.parentB.customer.id,
				});
				const withCara = await f.ensembleService.joinEnsembleByCode({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentC.customer.id,
					joinCode: draft.joinCode,
					childId: f.parentC.children[0].id,
				});
				expect(withCara.totalMemberCount).toBe(3);

				const evalRecalculated = await f.checkoutService.evaluateEligibility({
					organizationId: f.org.id,
					customerId: f.parentA.customer.id,
					festivalShortName: f.festival.shortName,
					items: [
						{
							childId: f.parentA.children[0].id,
							festivalClassId: f.se8To13.id,
							classRegistrationId: draft.registrationId,
						},
					],
				});
				expect(evalRecalculated.isEligible).toBe(true);
			} finally {
				await resetPostgresFixture(schema);
			}
		},
	);

	integrationTest(
		"4. Below-minimum waitlist stays in Draft with no queue position; roster change making offer ineligible blocks checkout while keeping offer",
		async () => {
			const schema = await currentSchema();
			try {
				const f = await createEnsemblePgFixture(schema);
				const draft = await f.ensembleService.createEnsembleDraft({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentA.customer.id,
					festivalClassId: f.se8To13.id,
					primaryChildId: f.parentA.children[0].id,
					teacherMembershipId: f.teacherGrant.id,
					pieces: [PIECE],
				});

				// 1 performer -> waitlist fails 409, stays in draft with queuedAt = null
				await expect(
					f.ensembleService.submitEnsembleDraftToWaitlist({
						organizationId: f.org.id,
						festivalShortName: f.festival.shortName,
						customerId: f.parentA.customer.id,
						registrationId: draft.registrationId,
					}),
				).rejects.toMatchObject({ status: 409 });
				const draftRow = await f.registrations.findById(
					f.org.id,
					draft.registrationId,
				);
				expect(draftRow?.state).toBe("draft");
				expect(draftRow?.queuedAt).toBeNull();

				// Add 2 more -> 3 performers -> submit to waitlist -> admin offers spot
				await f.ensembleService.joinEnsembleByCode({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentA.customer.id,
					joinCode: draft.joinCode,
					childId: f.parentA.children[1].id,
				});
				await f.ensembleService.joinEnsembleByCode({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentB.customer.id,
					joinCode: draft.joinCode,
					childId: f.parentB.children[0].id,
				});
				const waitlisted =
					await f.ensembleService.submitEnsembleDraftToWaitlist({
						organizationId: f.org.id,
						festivalShortName: f.festival.shortName,
						customerId: f.parentA.customer.id,
						registrationId: draft.registrationId,
					});
				expect(waitlisted.registrationState).toBe("waitlist");

				const offered = await f.registrationService.offerWaitlistRegistration({
					organizationId: f.org.id,
					registrationId: draft.registrationId,
					actor: { actorType: "admin", actorId: "admin-1" },
				});
				expect(offered.registration.state).toBe("available_for_registration");

				// Partner Bella (15yo) joins offered SE.8-13 -> keeps offer & class, blocks checkout
				await f.ensembleService.joinEnsembleByCode({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentB.customer.id,
					joinCode: draft.joinCode,
					childId: f.parentB.children[1].id,
				});
				const blockedOffer = await f.checkoutService.evaluateEligibility({
					organizationId: f.org.id,
					customerId: f.parentA.customer.id,
					festivalShortName: f.festival.shortName,
					items: [
						{
							childId: f.parentA.children[0].id,
							festivalClassId: f.se8To13.id,
							classRegistrationId: draft.registrationId,
						},
					],
				});
				expect(blockedOffer.isEligible).toBe(false);
				expect(blockedOffer.results[0]?.ensembleBlocker?.kind).toBe(
					"age_band_mismatch",
				);

				const stillOffered = await f.registrations.findById(
					f.org.id,
					draft.registrationId,
				);
				expect(stillOffered?.state).toBe("available_for_registration");
				expect(stillOffered?.festivalClassId).toBe(f.se8To13.id);

				// Remove 15yo -> offer becomes purchasable again
				const ownerView = (await f.ensembleService.getCustomerEnsemble({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentA.customer.id,
					registrationId: draft.registrationId,
				})) as Extract<
					Awaited<ReturnType<typeof f.ensembleService.getCustomerEnsemble>>,
					{ isOwner: true }
				>;
				const bella = ownerView.roster.find(
					(m) => m.childId === f.parentB.children[1].id,
				);
				if (!bella) throw new Error("Missing Bella member");
				await f.ensembleService.removeEnsembleMember({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					registrationId: draft.registrationId,
					memberId: bella.id,
					actorType: "parent",
					actorId: f.parentB.customer.id,
				});
				const unblockedOffer = await f.checkoutService.evaluateEligibility({
					organizationId: f.org.id,
					customerId: f.parentA.customer.id,
					festivalShortName: f.festival.shortName,
					items: [
						{
							childId: f.parentA.children[0].id,
							festivalClassId: f.se8To13.id,
							classRegistrationId: draft.registrationId,
						},
					],
				});
				expect(unblockedOffer.isEligible).toBe(true);
			} finally {
				await resetPostgresFixture(schema);
			}
		},
	);

	integrationTest(
		"5. Valid checkout pauses joins, allows min+age-preserving removal only, resumes after cleared unpaid, freezes on paid/needs_review",
		async () => {
			const schema = await currentSchema();
			try {
				const f = await createEnsemblePgFixture(schema);
				const draft = await f.ensembleService.createEnsembleDraft({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentA.customer.id,
					festivalClassId: f.se14To18.id,
					primaryChildId: f.parentA.children[0].id,
					teacherMembershipId: f.teacherGrant.id,
					pieces: [PIECE],
				});
				await f.ensembleService.joinEnsembleByCode({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentA.customer.id,
					joinCode: draft.joinCode,
					childId: f.parentA.children[1].id,
				});
				await f.ensembleService.joinEnsembleByCode({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentB.customer.id,
					joinCode: draft.joinCode,
					childId: f.parentB.children[0].id,
				});
				await f.ensembleService.joinEnsembleByCode({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentB.customer.id,
					joinCode: draft.joinCode,
					childId: f.parentB.children[1].id,
				});

				const checkoutRes = await f.checkoutService.start({
					organizationId: f.org.id,
					customerId: f.parentA.customer.id,
					sessionId: f.parentA.sessionId,
					idempotencyKey: randomUUID(),
					buyerAccessToken: "buyer-token",
					festivalShortName: f.festival.shortName,
					classRegistrationId: draft.registrationId,
					festivalClassId: f.se14To18.id,
					childId: f.parentA.children[0].id,
					teacherId: f.teacherId,
					pieces: [PIECE],
				});
				const intent = await f.checkout.findIntentByCorrelation(
					f.org.id,
					checkoutRes.correlationId,
				);

				// Joins paused during open checkout
				await expect(
					f.ensembleService.joinEnsembleByCode({
						organizationId: f.org.id,
						festivalShortName: f.festival.shortName,
						customerId: f.parentC.customer.id,
						joinCode: draft.joinCode,
						childId: f.parentC.children[0].id,
					}),
				).rejects.toMatchObject({
					status: 409,
					code: "ensemble_joins_paused_during_checkout",
				});

				const view = (await f.ensembleService.getCustomerEnsemble({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentA.customer.id,
					registrationId: draft.registrationId,
				})) as Extract<
					Awaited<ReturnType<typeof f.ensembleService.getCustomerEnsemble>>,
					{ isOwner: true }
				>;
				const ben = view.roster.find(
					(m) => m.childId === f.parentB.children[0].id,
				);
				const amy = view.roster.find(
					(m) => m.childId === f.parentA.children[1].id,
				);
				if (!ben || !amy) throw new Error("Missing members");

				// Removing Ben (13yo) preserves min=3 and oldest=15 in 14-18 -> succeeds
				await f.ensembleService.removeEnsembleMember({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					registrationId: draft.registrationId,
					memberId: ben.id,
					actorType: "parent",
					actorId: f.parentB.customer.id,
				});
				// Removing Amy now would drop below min=3 -> blocked
				await expect(
					f.ensembleService.removeEnsembleMember({
						organizationId: f.org.id,
						festivalShortName: f.festival.shortName,
						registrationId: draft.registrationId,
						memberId: amy.id,
						actorType: "parent",
						actorId: f.parentA.customer.id,
					}),
				).rejects.toMatchObject({ status: 409 });

				if (!intent) throw new Error("Expected intent");
				// Clear unpaid checkout -> resumes edits & joins
				const abandoned2 = await f.checkoutService.listAbandonedCarts({
					organizationId: f.org.id,
					customerId: f.parentA.customer.id,
				});
				const cart2 = abandoned2.find(
					(c) => c.correlationId === intent.correlationId,
				);
				if (!cart2) throw new Error("Expected abandoned cart match");
				await f.checkoutService.clearAbandonedCart({
					organizationId: f.org.id,
					recoveryReference: cart2.recoveryReference,
					expectedGeneration: cart2.generation,
					actorId: "admin-1",
					confirmNoPayment: true,
				});
				const rejoined = await f.ensembleService.joinEnsembleByCode({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentC.customer.id,
					joinCode: draft.joinCode,
					childId: f.parentC.children[0].id,
				});
				expect(rejoined.totalMemberCount).toBe(4);

				// Start new checkout and mark intent needs_review -> freezes ALL membership changes
				const checkout2 = await f.checkoutService.start({
					organizationId: f.org.id,
					customerId: f.parentA.customer.id,
					sessionId: f.parentA.sessionId,
					idempotencyKey: randomUUID(),
					buyerAccessToken: "buyer-token",
					festivalShortName: f.festival.shortName,
					classRegistrationId: draft.registrationId,
					festivalClassId: f.se14To18.id,
					childId: f.parentA.children[0].id,
					teacherId: f.teacherId,
					pieces: [PIECE],
				});
				const intent2 = await f.checkout.findIntentByCorrelation(
					f.org.id,
					checkout2.correlationId,
				);
				if (!intent2) throw new Error("Expected intent2");
				await f.checkout.resolveIntent(intent2.id, "needs_review");
				const view2 = (await f.ensembleService.getCustomerEnsemble({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentA.customer.id,
					registrationId: draft.registrationId,
				})) as Extract<
					Awaited<ReturnType<typeof f.ensembleService.getCustomerEnsemble>>,
					{ isOwner: true }
				>;
				const cara = view2.roster.find(
					(m) => m.childId === f.parentC.children[0].id,
				);
				if (!cara) throw new Error("Missing Cara");
				await expect(
					f.ensembleService.removeEnsembleMember({
						organizationId: f.org.id,
						festivalShortName: f.festival.shortName,
						registrationId: draft.registrationId,
						memberId: cara.id,
						actorType: "parent",
						actorId: f.parentC.customer.id,
					}),
				).rejects.toMatchObject({
					status: 409,
					code: "ensemble_membership_frozen",
				});
			} finally {
				await resetPostgresFixture(schema);
			}
		},
	);

	integrationTest(
		"6. Draft class correction racing checkout creation serializes cleanly; valid checkout blocks discard; discard closes code/members & keeps history",
		async () => {
			const schema = await currentSchema();
			try {
				const f = await createEnsemblePgFixture(schema);
				const draft = await f.ensembleService.createEnsembleDraft({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentA.customer.id,
					festivalClassId: f.se8To13.id,
					primaryChildId: f.parentA.children[0].id,
					teacherMembershipId: f.teacherGrant.id,
					pieces: [PIECE],
				});
				await f.ensembleService.joinEnsembleByCode({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentB.customer.id,
					joinCode: draft.joinCode,
					childId: f.parentB.children[0].id,
				});
				await f.ensembleService.joinEnsembleByCode({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentC.customer.id,
					joinCode: draft.joinCode,
					childId: f.parentC.children[0].id,
				});

				// Race Draft class correction vs stale createIntent for se8To13
				const [classChange, intentAttempt] = await Promise.allSettled([
					f.ensembleService.updateEnsembleDraft({
						organizationId: f.org.id,
						festivalShortName: f.festival.shortName,
						customerId: f.parentA.customer.id,
						registrationId: draft.registrationId,
						festivalClassId: f.se14To18.id,
					}),
					f.checkout.createIntent({
						organizationId: f.org.id,
						customerId: f.parentA.customer.id,
						sessionId: f.parentA.sessionId,
						idempotencyKey: randomUUID(),
						intentType: "class_entry",
						festivalClassId: f.se8To13.id,
						childId: f.parentA.children[0].id,
						shopifyProductGid: f.se8To13.shopifyProductGid,
						shopifyVariantGid: f.se8To13.shopifyVariantGid,
						amount: f.se8To13.price,
						currencyCode: "USD",
						expiresAtIso: "2030-01-01T00:00:00.000Z",
						lines: [
							{
								lineIndex: 0,
								lineType: "class_entry",
								classRegistrationId: draft.registrationId,
								festivalClassId: f.se8To13.id,
								childId: f.parentA.children[0].id,
								shopifyProductGid: f.se8To13.shopifyProductGid,
								shopifyVariantGid: f.se8To13.shopifyVariantGid,
								amount: f.se8To13.price,
								currencyCode: "USD",
							},
						],
					}),
				]);
				expect(
					[classChange, intentAttempt].filter((r) => r.status === "fulfilled")
						.length,
				).toBe(1);

				// Create fresh eligible draft owned by parentB and start checkout -> discard blocked 409; clear cart -> discard closes code & memberships
				const draft2 = await f.ensembleService.createEnsembleDraft({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentB.customer.id,
					festivalClassId: f.se8To13.id,
					primaryChildId: f.parentB.children[0].id,
					teacherMembershipId: f.teacherGrant.id,
					pieces: [PIECE],
				});
				await f.ensembleService.joinEnsembleByCode({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentA.customer.id,
					joinCode: draft2.joinCode,
					childId: f.parentA.children[1].id,
				});
				await f.ensembleService.joinEnsembleByCode({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentC.customer.id,
					joinCode: draft2.joinCode,
					childId: f.parentC.children[0].id,
				});
				const ck = await f.checkoutService.start({
					organizationId: f.org.id,
					customerId: f.parentB.customer.id,
					sessionId: f.parentB.sessionId,
					idempotencyKey: randomUUID(),
					buyerAccessToken: "buyer-token",
					festivalShortName: f.festival.shortName,
					classRegistrationId: draft2.registrationId,
					festivalClassId: f.se8To13.id,
					childId: f.parentB.children[0].id,
					teacherId: f.teacherId,
					pieces: [PIECE],
				});
				const ckIntent = await f.checkout.findIntentByCorrelation(
					f.org.id,
					ck.correlationId,
				);
				await expect(
					f.ensembleService.discardEnsembleDraft({
						organizationId: f.org.id,
						festivalShortName: f.festival.shortName,
						customerId: f.parentB.customer.id,
						registrationId: draft2.registrationId,
					}),
				).rejects.toMatchObject({ status: 409 });

				if (!ckIntent) throw new Error("Expected ckIntent");
				const abandoned3 = await f.checkoutService.listAbandonedCarts({
					organizationId: f.org.id,
					customerId: f.parentB.customer.id,
				});
				const cart3 = abandoned3.find(
					(c) => c.correlationId === ckIntent.correlationId,
				);
				if (!cart3) throw new Error("Expected abandoned cart match");
				await f.checkoutService.clearAbandonedCart({
					organizationId: f.org.id,
					recoveryReference: cart3.recoveryReference,
					expectedGeneration: cart3.generation,
					actorId: "admin-1",
					confirmNoPayment: true,
				});

				const discarded = await f.ensembleService.discardEnsembleDraft({
					organizationId: f.org.id,
					festivalShortName: f.festival.shortName,
					customerId: f.parentB.customer.id,
					registrationId: draft2.registrationId,
					reason: "Parent withdrew draft",
				});
				expect(discarded.registrationState).toBe("discarded");
				expect(discarded.joinCodeActive).toBe(false);

				const hist = await f.ensembles.listRoster(
					f.org.id,
					draft2.ensembleGroupId,
					{ includeRemoved: true },
				);
				expect(hist?.group.joinCodeActive).toBe(false);
				expect(hist?.members).toHaveLength(3);
				expect(hist?.members.every((m) => m.member.status === "removed")).toBe(
					true,
				);
			} finally {
				await resetPostgresFixture(schema);
			}
		},
	);

	integrationTest(
		"7. Admin roster + owner contact report accuracy & tenant isolation",
		async () => {
			const schema = await currentSchema();
			try {
				const f1 = await createEnsemblePgFixture(schema);
				const f2 = await createEnsemblePgFixture(schema);

				const draft1 = await f1.ensembleService.createEnsembleDraft({
					organizationId: f1.org.id,
					festivalShortName: f1.festival.shortName,
					customerId: f1.parentA.customer.id,
					festivalClassId: f1.se14To18.id,
					primaryChildId: f1.parentA.children[0].id,
					teacherMembershipId: f1.teacherGrant.id,
					performingGroupName: "Pacific Trio",
					pieces: [PIECE],
				});
				await f1.ensembleService.joinEnsembleByCode({
					organizationId: f1.org.id,
					festivalShortName: f1.festival.shortName,
					customerId: f1.parentB.customer.id,
					joinCode: draft1.joinCode,
					childId: f1.parentB.children[1].id,
				});

				const draft2 = await f2.ensembleService.createEnsembleDraft({
					organizationId: f2.org.id,
					festivalShortName: f2.festival.shortName,
					customerId: f2.parentA.customer.id,
					festivalClassId: f2.se8To13.id,
					primaryChildId: f2.parentA.children[0].id,
					teacherMembershipId: f2.teacherGrant.id,
					performingGroupName: "Other Org Group",
					pieces: [PIECE],
				});

				const report1 = await f1.ensembleService.listAdminEnsembleReport({
					organizationId: f1.org.id,
					festivalShortName: f1.festival.shortName,
				});
				expect(report1.entries).toHaveLength(1);
				expect(report1.entries[0]).toMatchObject({
					performingGroupName: "Pacific Trio",
					classDisplayName: "SE.14-18",
					divisionName: "Chamber Strings",
					currentCount: 2,
					minimumPerformers: 3,
					maximumPerformers: 6,
					ageRange: { minimumAge: 14, maximumAge: 18 },
					oldestAge: 15,
					registrationState: "draft",
					joinCode: draft1.joinCode,
					joinCodeActive: true,
					owner: {
						customerId: f1.parentA.customer.id,
						displayName: "Alice Owner",
						email: "alice-owner@example.com",
						phone: "555-1001",
					},
				});

				// Tenant isolation: f1 cannot see f2's group or join code
				await expect(
					f1.ensembleService.getCustomerEnsemble({
						organizationId: f1.org.id,
						festivalShortName: f1.festival.shortName,
						customerId: f2.parentA.customer.id,
						registrationId: draft2.registrationId,
					}),
				).rejects.toMatchObject({ status: 404 });
			} finally {
				await resetPostgresFixture(schema);
			}
		},
	);
});
