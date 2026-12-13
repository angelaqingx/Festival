import { expect } from "bun:test";
import type { AppError } from "@festival/common";
import {
	makeIntentInput,
	type ParentFixture,
	type Phase5Fixture,
} from "./phase5-lifecycle-concurrency-fixture.js";

export const PIECE = {
	title: "Sonatina",
	composer: "Clementi",
	durationSeconds: 180,
};

export function expectSingle409Exclusion(
	results: PromiseSettledResult<unknown>[],
): void {
	expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
	const rejected = results.filter((r) => r.status === "rejected");
	expect(rejected).toHaveLength(1);
	expect(
		((rejected[0] as PromiseRejectedResult).reason as AppError).status,
	).toBe(409);
}

export const parentActor = (p: ParentFixture) => ({
	actorType: "parent" as const,
	actorId: p.customerId,
});

export const adminActor = { actorType: "admin" as const, actorId: "admin-1" };

export const joinWaitlistFor = (f: Phase5Fixture, p: ParentFixture) =>
	f.waitlistService.joinWaitlist({
		organizationId: f.orgId,
		festivalId: f.festivalId,
		festivalClassId: f.soloClassId,
		parentCustomerId: p.customerId,
		childId: p.childId,
		parentName: p.name,
		parentEmail: p.email,
		parentPhone: p.phone,
		staffAccessConsent: true,
		teacherMembershipId: f.teacherMembershipId,
		pieces: [PIECE],
	});

export const createWaitlistInput = (f: Phase5Fixture, p: ParentFixture) => ({
	organizationId: f.orgId,
	festivalId: f.festivalId,
	festivalClassId: f.soloClassId,
	parentCustomerId: p.customerId,
	childId: p.childId,
	actor: parentActor(p),
});

export async function raceActionVsIntent(
	f: Phase5Fixture,
	tag: string,
	festivalClassId: string,
	setup: (p: ParentFixture) => Promise<string>,
	action: (regId: string, p: ParentFixture) => Promise<unknown>,
) {
	const p = await f.createParent(tag);
	const regId = await setup(p);
	const res = await Promise.allSettled([
		action(regId, p),
		f.checkoutRepo.createIntent(
			makeIntentInput(f, {
				parent: p,
				festivalClassId,
				classRegistrationId: regId,
				keyTag: tag,
			}),
		),
	]);
	expectSingle409Exclusion(res);
}

export const joinEnsembleFor = (
	f: Phase5Fixture,
	p: ParentFixture,
	joinCode: string,
) =>
	f.ensembleService.joinEnsembleByCode({
		organizationId: f.orgId,
		festivalShortName: f.festivalShortName,
		customerId: p.customerId,
		childId: p.childId,
		joinCode,
	});
