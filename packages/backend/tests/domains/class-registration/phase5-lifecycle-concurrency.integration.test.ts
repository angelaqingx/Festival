import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import type { AppError } from "@festival/common";
import { sql } from "bun";
import { resetPostgresFixture } from "../../postgres-test-fixture.js";
import {
	assertContiguousTransitions,
	confirmPayment,
	createCollabDraft,
	createOfferedReg,
	makeFastStubStorefront,
	makeIntentInput,
	type ParentFixture,
	seedPhase5Fixture,
} from "./phase5-lifecycle-concurrency-fixture.js";
import {
	adminActor,
	createWaitlistInput,
	expectSingle409Exclusion,
	joinEnsembleFor,
	joinWaitlistFor,
	PIECE,
	parentActor,
	raceActionVsIntent,
} from "./phase5-lifecycle-concurrency-helpers.js";

const integrationTest = process.env.POSTGRES_INTEGRATION_URL ? test : test.skip;

describe("Phase 5 lifecycle concurrency & races (Postgres 17)", () => {
	integrationTest(
		"1. simultaneous waitlist joins preserve FIFO queued_at and reject duplicate (child, class) with 409",
		async () => {
			const f = await seedPhase5Fixture();
			try {
				const holder = await f.createParent("holder");
				await confirmPayment(f, holder, { orderTag: "seed-full" });

				const parents = await Promise.all(
					Array.from({ length: 20 }, (_, i) => f.createParent(`wl-${i}`)),
				);
				const joins = await Promise.all(
					parents.map((p) => joinWaitlistFor(f, p)),
				);
				expect(joins).toHaveLength(20);
				for (const res of joins) {
					expect(res).toMatchObject({
						state: "waitlist",
						alreadyJoined: false,
					});
				}

				const queued = (await sql.unsafe(
					`SELECT id, child_id, queued_at::text FROM ${f.schema}.class_registrations
					 WHERE organization_id = $1 AND festival_class_id = $2 AND state = 'waitlist'
					 ORDER BY queued_at ASC, id ASC`,
					[f.orgId, f.soloClassId],
				)) as Array<{ id: string; child_id: string; queued_at: string }>;
				expect(queued).toHaveLength(20);
				expect(new Set(queued.map((r) => r.child_id)).size).toBe(20);
				for (let i = 1; i < queued.length; i += 1) {
					const cur = queued[i];
					const prev = queued[i - 1];
					if (cur && prev) {
						expect(Date.parse(cur.queued_at)).toBeGreaterThanOrEqual(
							Date.parse(prev.queued_at),
						);
					}
				}

				const dup = await f.createParent("dup-wl");
				const wlInput = createWaitlistInput(f, dup);
				expectSingle409Exclusion(
					await Promise.allSettled([
						f.regService.createWaitlistRegistration(wlInput),
						f.regService.createWaitlistRegistration(wlInput),
					]),
				);
				const activeDup = await sql.unsafe(
					`SELECT id FROM ${f.schema}.class_registrations
					 WHERE organization_id = $1 AND festival_class_id = $2 AND child_id = $3 AND state NOT IN ('withdrawn', 'discarded')`,
					[f.orgId, f.soloClassId, dup.childId],
				);
				expect(activeDup).toHaveLength(1);
			} finally {
				await resetPostgresFixture(f.schema);
			}
		},
	);

	integrationTest(
		"2. last ordinary seat competition admits <= 1 winner and rejects losers cleanly",
		async () => {
			const f = await seedPhase5Fixture();
			try {
				const parents = await Promise.all(
					Array.from({ length: 10 }, (_, i) => f.createParent(`seat-${i}`)),
				);
				let releaseLosers!: () => void;
				const winnerPaid = new Promise<void>((r) => {
					releaseLosers = r;
				});
				const openCheckout = f.makeCheckoutService(makeFastStubStorefront());
				const gatedCheckout = f.makeCheckoutService(
					makeFastStubStorefront({ beforeCreateCart: () => winnerPaid }),
				);
				const start = (
					svc: ReturnType<typeof f.makeCheckoutService>,
					p: ParentFixture,
				) =>
					svc.start({
						organizationId: f.orgId,
						customerId: p.customerId,
						sessionId: p.sessionId,
						integrationVersion: 1,
						buyerAccessToken: "buyer-tok",
						idempotencyKey: randomUUID(),
						festivalId: f.festivalId,
						festivalShortName: f.festivalShortName,
						festivalClassId: f.soloClassId,
						childId: p.childId,
						teacherId: f.teacherCustomerId,
						pieces: [PIECE],
					});

				const leadParent = parents[0];
				if (!leadParent) throw new Error("Expected lead parent");
				const winnerTask = (async () => {
					const started = await start(openCheckout, leadParent);
					await confirmPayment(f, leadParent, {
						orderTag: "seat-winner",
						checkoutIntentId: started.intentId,
					});
					releaseLosers();
					return started;
				})();
				const wave1 = await Promise.allSettled([
					winnerTask,
					...parents.slice(1, 6).map((p) => start(gatedCheckout, p)),
				]);
				const wave2 = await Promise.allSettled(
					parents.slice(6).map((p) => start(openCheckout, p)),
				);

				expect(wave1[0]?.status).toBe("fulfilled");
				for (const loser of [...wave1.slice(1), ...wave2]) {
					expect(loser.status).toBe("rejected");
					const err = (loser as PromiseRejectedResult).reason as AppError;
					expect([400, 409]).toContain(err.status);
					if (err.status === 400) expect(err.code).toBe("sold_out");
				}
				const regRows = await f.regRepo.listByClass(f.orgId, f.soloClassId);
				expect(regRows.filter((r) => r.state === "registered")).toHaveLength(1);
				const carts = (await sql.unsafe(
					`SELECT customer_id FROM ${f.schema}.checkout_carts`,
				)) as Array<{ customer_id: string }>;
				expect(carts).toHaveLength(1);
				expect(carts[0]?.customer_id).toBe(leadParent.customerId);
			} finally {
				await resetPostgresFixture(f.schema);
			}
		},
	);

	integrationTest(
		"3. draft actions (submitDraftToWaitlist, discardDraft, changeDraftClass) race checkout createIntent cleanly",
		async () => {
			const f = await seedPhase5Fixture();
			try {
				const setupDraft = (p: ParentFixture) => createCollabDraft(f, p);
				await raceActionVsIntent(
					f,
					"3a",
					f.collabClass1Id,
					setupDraft,
					(id, p) =>
						f.regService.submitDraftToWaitlist({
							organizationId: f.orgId,
							registrationId: id,
							actor: { actorType: "parent", actorId: p.customerId },
						}),
				);
				await raceActionVsIntent(
					f,
					"3b",
					f.collabClass1Id,
					setupDraft,
					(id, p) =>
						f.regService.discardDraft({
							organizationId: f.orgId,
							registrationId: id,
							actor: { actorType: "parent", actorId: p.customerId },
						}),
				);
				await raceActionVsIntent(
					f,
					"3c",
					f.collabClass1Id,
					setupDraft,
					(id, p) =>
						f.regService.changeDraftClass({
							organizationId: f.orgId,
							registrationId: id,
							newFestivalClassId: f.collabClass2Id,
							actor: { actorType: "parent", actorId: p.customerId },
						}),
				);

				const pDisc = await f.createParent("draft-disc-post");
				const dDisc = await createCollabDraft(f, pDisc);
				await f.regService.discardDraft({
					organizationId: f.orgId,
					registrationId: dDisc,
					actor: { actorType: "parent", actorId: pDisc.customerId },
				});
				await expect(
					f.checkoutRepo.createIntent(
						makeIntentInput(f, {
							parent: pDisc,
							festivalClassId: f.collabClass1Id,
							classRegistrationId: dDisc,
							keyTag: "3b-post",
						}),
					),
				).rejects.toMatchObject({ status: 409 });
				expect((await f.regRepo.findById(f.orgId, dDisc))?.state).toBe(
					"discarded",
				);

				const pStale = await f.createParent("draft-stale");
				const dStale = await createCollabDraft(f, pStale);
				await f.regService.changeDraftClass({
					organizationId: f.orgId,
					registrationId: dStale,
					newFestivalClassId: f.collabClass2Id,
					actor: { actorType: "parent", actorId: pStale.customerId },
				});
				await expect(
					f.checkoutRepo.createIntent(
						makeIntentInput(f, {
							parent: pStale,
							festivalClassId: f.collabClass1Id,
							classRegistrationId: dStale,
							keyTag: "3c-stale",
						}),
					),
				).rejects.toMatchObject({
					status: 409,
					code: "registration_class_changed",
				});
			} finally {
				await resetPostgresFixture(f.schema);
			}
		},
	);

	integrationTest(
		"4. promotion, offer reversal, and withdrawal racing checkout creation & payment confirmation",
		async () => {
			const f = await seedPhase5Fixture();
			try {
				const pA = await f.createParent("race-4a");
				const wA = await f.regService.createWaitlistRegistration(
					createWaitlistInput(f, pA),
				);
				await Promise.allSettled([
					f.regService.offerWaitlistRegistration({
						organizationId: f.orgId,
						registrationId: wA.registration.id,
						actor: adminActor,
					}),
					f.regService.withdraw({
						organizationId: f.orgId,
						registrationId: wA.registration.id,
						actor: parentActor(pA),
					}),
				]);
				expect(
					(await f.regRepo.findById(f.orgId, wA.registration.id))?.state,
				).toBe("withdrawn");
				await assertContiguousTransitions(f, wA.registration.id);

				const setupOffered = (p: ParentFixture) => createOfferedReg(f, p);
				await raceActionVsIntent(f, "4b", f.soloClassId, setupOffered, (id) =>
					f.regService.reverseOffer({
						organizationId: f.orgId,
						registrationId: id,
						actor: adminActor,
					}),
				);
				await raceActionVsIntent(
					f,
					"4c",
					f.soloClassId,
					setupOffered,
					(id, p) =>
						f.regService.withdraw({
							organizationId: f.orgId,
							registrationId: id,
							actor: parentActor(p),
						}),
				);

				const pD = await f.createParent("race-4d");
				const regD = await createOfferedReg(f, pD);
				const race4d = await Promise.allSettled([
					f.regService.withdraw({
						organizationId: f.orgId,
						registrationId: regD,
						actor: { actorType: "parent", actorId: pD.customerId },
					}),
					confirmPayment(f, pD, { orderTag: "4d", registrationId: regD }),
				]);
				const finalD = await f.regRepo.findById(f.orgId, regD);
				expect(["registered", "withdrawn"]).toContain(finalD?.state ?? "");
				const histD = await assertContiguousTransitions(f, regD);
				if (race4d[1]?.status === "rejected") {
					expect((race4d[1].reason as AppError).status).toBe(409);
					expect(finalD?.state).toBe("withdrawn");
					expect(histD.some((t) => t.toState === "registered")).toBe(false);
				}
			} finally {
				await resetPostgresFixture(f.schema);
			}
		},
	);

	integrationTest(
		"5. 5 concurrent confirmVerifiedPayment replays settle cleanly with single allocation",
		async () => {
			const f = await seedPhase5Fixture();
			try {
				const p = await f.createParent("replay-5");
				const lineGid = `gid://shopify/LineItem/replay-${randomUUID().slice(0, 8)}`;
				const results = await Promise.all(
					Array.from({ length: 5 }, () =>
						confirmPayment(f, p, { orderTag: "replay-5", lineGid }),
					),
				);
				expect(new Set(results.map((r) => r.registration.id)).size).toBe(1);
				expect(results.filter((r) => !r.idempotent)).toHaveLength(1);
				expect(results.filter((r) => r.idempotent)).toHaveLength(4);
				const rows = await sql.unsafe(
					`SELECT capacity_at_allocation, placed_count_before_allocation
					 FROM ${f.schema}.class_registrations
					 WHERE organization_id = $1 AND shopify_order_line_gid = $2`,
					[f.orgId, lineGid],
				);
				expect(rows).toHaveLength(1);
				expect(rows[0]).toMatchObject({
					capacity_at_allocation: 1,
					placed_count_before_allocation: 0,
				});
				const firstRegId = results[0]?.registration.id ?? "";
				const transitions = await f.regRepo.listTransitions(
					f.orgId,
					firstRegId,
				);
				expect(
					transitions.filter((t) => t.toState === "registered"),
				).toHaveLength(1);
			} finally {
				await resetPostgresFixture(f.schema);
			}
		},
	);

	integrationTest(
		"6. paid withdrawal immediately updates both availability services and capacity summary",
		async () => {
			const f = await seedPhase5Fixture();
			try {
				const p1 = await f.createParent("avail-paid");
				const p2 = await f.createParent("avail-viewer");
				const paid = await confirmPayment(f, p1, { orderTag: "avail-1" });
				const checkBoth = async () => {
					const [q, l] = await Promise.all([
						f.queryService.listRegistrationEligibleClasses(
							f.orgSlug,
							f.festivalShortName,
							p2.sessionId,
							p2.childId,
							f.divisionId,
							f.teacherCustomerId,
						),
						f.customerAccountService.listRegistrationEligibleClasses(
							f.orgSlug,
							f.festivalShortName,
							p2.sessionId,
							p2.childId,
							f.divisionId,
							f.teacherCustomerId,
						),
					]);
					return {
						query: q.classes.find((c) => c.id === f.soloClassId),
						legacy: l.classes.find((c) => c.id === f.soloClassId),
					};
				};

				const before = await checkBoth();
				expect(before.query).toMatchObject({
					availability: "waitlist",
					placedCount: 1,
				});
				expect(before.legacy).toMatchObject({
					availability: "waitlist",
					placedCount: 1,
				});

				await f.regService.withdraw({
					organizationId: f.orgId,
					registrationId: paid.registration.id,
					actor: { actorType: "admin", actorId: "admin-1" },
					reason: "Paid withdrawal test",
				});

				const [after, summaryAfter] = await Promise.all([
					checkBoth(),
					f.regService.getCapacitySummary(f.orgId, f.soloClassId),
				]);
				expect(after.query).toMatchObject({
					availability: "open",
					placedCount: 0,
				});
				expect(after.legacy).toMatchObject({
					availability: "open",
					placedCount: 0,
				});
				expect(summaryAfter).toMatchObject({
					registeredCount: 0,
					remainingCapacity: 1,
				});
			} finally {
				await resetPostgresFixture(f.schema);
			}
		},
	);

	integrationTest(
		"7. concurrent ensemble joins at max capacity (4) allow exactly 2 of 6 and reject 4 with 409",
		async () => {
			const f = await seedPhase5Fixture();
			try {
				const primary = await f.createParent("ens-primary");
				const second = await f.createParent("ens-second");
				const draft = await f.ensembleService.createEnsembleDraft({
					organizationId: f.orgId,
					festivalShortName: f.festivalShortName,
					customerId: primary.customerId,
					primaryChildId: primary.childId,
					festivalClassId: f.ensembleClassId,
					performingGroupName: "Quartet",
					teacherMembershipId: f.teacherMembershipId,
					pieces: [PIECE],
				});
				await joinEnsembleFor(f, second, draft.joinCode);

				const contenders = await Promise.all(
					Array.from({ length: 6 }, (_, i) => f.createParent(`ens-join-${i}`)),
				);
				const race = await Promise.allSettled(
					contenders.map((p) => joinEnsembleFor(f, p, draft.joinCode)),
				);
				expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(2);
				const rejected = race.filter((r) => r.status === "rejected");
				expect(rejected).toHaveLength(4);
				for (const item of rejected) {
					expect((item.reason as AppError).status).toBe(409);
				}
				const roster = await f.ensembleRepo.listRoster(
					f.orgId,
					draft.ensembleGroupId,
				);
				expect(
					roster?.members.filter((m) => m.member.status === "active"),
				).toHaveLength(4);
				const dbCount = (await sql.unsafe(
					`SELECT COUNT(*)::int AS cnt FROM ${f.schema}.ensemble_group_members
					 WHERE organization_id = $1 AND ensemble_group_id = $2 AND status = 'active'`,
					[f.orgId, draft.ensembleGroupId],
				)) as Array<{ cnt: number }>;
				expect(dbCount[0]?.cnt).toBe(4);
			} finally {
				await resetPostgresFixture(f.schema);
			}
		},
	);
});
