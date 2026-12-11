import { randomUUID } from "node:crypto";
import {
	AppError,
	DEFAULT_ENSEMBLE_MAX_PERFORMERS,
	ENSEMBLE_JOIN_CODE_REGEX,
} from "@festival/common";
import { generateRandomJoinCode } from "./postgres-ensemble-registration-mappers.js";
import type {
	AddEnsembleMemberInput,
	ClassRegistrationActorType,
	CreateEnsembleGroupInput,
	EnsembleGroupMemberRecord,
	EnsembleGroupRecord,
	EnsembleSchedulingGroupHandoff,
} from "./types.js";

export interface InMemoryRegisteredClassRef {
	id: string;
	organizationId: string;
	festivalId: string;
	festivalClassId: string;
	parentCustomerId: string;
	childId: string;
	state: string;
	registeredAt: string | null;
}

export interface InMemoryChildAgeRef {
	childDisplayName: string;
	age: number | null;
	ageSnapshotId: string | null;
}

export interface InMemoryEnsembleStoreOptions {
	findRegistration?: (
		organizationId: string,
		registrationId: string,
	) => InMemoryRegisteredClassRef | null;
	findClassMaxPerformers?: (
		organizationId: string,
		festivalClassId: string,
	) => number | null;
	findChildSnapshot?: (
		organizationId: string,
		childId: string,
	) => InMemoryChildAgeRef | null;
	joinCodeGenerator?: () => string;
}

export interface InMemoryEnsembleStore {
	groups: Map<string, EnsembleGroupRecord>;
	members: Map<string, EnsembleGroupMemberRecord>;
	registrations: Map<string, InMemoryRegisteredClassRef>;
	classMaxPerformers: Map<string, number>;
	childSnapshots: Map<string, InMemoryChildAgeRef>;
	options: InMemoryEnsembleStoreOptions;
}

export function createInMemoryEnsembleStore(
	options: InMemoryEnsembleStoreOptions = {},
): InMemoryEnsembleStore {
	return {
		groups: new Map(),
		members: new Map(),
		registrations: new Map(),
		classMaxPerformers: new Map(),
		childSnapshots: new Map(),
		options,
	};
}

export function sortEnsembleMembers(
	members: EnsembleGroupMemberRecord[],
): EnsembleGroupMemberRecord[] {
	return [...members].sort((a, b) => {
		if (a.role !== b.role) return a.role === "primary" ? -1 : 1;
		if (a.joinedAt !== b.joinedAt) return a.joinedAt < b.joinedAt ? -1 : 1;
		return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
	});
}

export function closeInMemoryGroupJoinCode(
	store: InMemoryEnsembleStore,
	organizationId: string,
	registrationId: string,
): EnsembleGroupRecord | null {
	const group = [...store.groups.values()].find(
		(g) =>
			g.organizationId === organizationId &&
			g.classRegistrationId === registrationId,
	);
	if (!group) return null;
	if (group.joinCodeActive) {
		const now = new Date().toISOString();
		group.joinCodeActive = false;
		group.joinCodeClosedAt = group.joinCodeClosedAt ?? now;
		group.updatedAt = now;
	}
	return group;
}

export function discardInMemoryEnsembleGroup(
	store: InMemoryEnsembleStore,
	organizationId: string,
	registrationId: string,
	actor: { actorType: ClassRegistrationActorType; actorId: string },
): void {
	const group = closeInMemoryGroupJoinCode(
		store,
		organizationId,
		registrationId,
	);
	if (!group) return;
	const now = new Date().toISOString();
	for (const member of store.members.values()) {
		if (
			member.organizationId === organizationId &&
			member.ensembleGroupId === group.id &&
			member.status === "active"
		) {
			member.status = "removed";
			member.removedAt = member.removedAt ?? now;
			member.removedByActorType = member.removedByActorType ?? actor.actorType;
			member.removedByActorId = member.removedByActorId ?? actor.actorId;
		}
	}
}

export function getInMemorySchedulingGroup(
	store: InMemoryEnsembleStore,
	organizationId: string,
	registrationId: string,
): EnsembleSchedulingGroupHandoff | null {
	const group = [...store.groups.values()].find(
		(g) =>
			g.organizationId === organizationId &&
			g.classRegistrationId === registrationId,
	);
	if (!group) return null;
	const activeMembers = sortEnsembleMembers(
		[...store.members.values()].filter(
			(m) =>
				m.organizationId === organizationId &&
				m.ensembleGroupId === group.id &&
				m.status === "active",
		),
	);
	return {
		ensembleGroupId: group.id,
		performingGroupName: group.performingGroupName,
		members: activeMembers.map((m) => ({
			memberId: m.id,
			parentCustomerId: m.parentCustomerId,
			childId: m.childId,
			role: m.role,
			joinedAt: m.joinedAt,
		})),
	};
}

const MAX_JOIN_CODE_ATTEMPTS = 12;

export function lookupInMemoryReg(
	store: InMemoryEnsembleStore,
	organizationId: string,
	registrationId: string,
): InMemoryRegisteredClassRef | null {
	return (
		store.options.findRegistration?.(organizationId, registrationId) ??
		store.registrations.get(`${organizationId}:${registrationId}`) ??
		null
	);
}

export function createInMemoryGroupRecord(
	store: InMemoryEnsembleStore,
	input: CreateEnsembleGroupInput,
): EnsembleGroupRecord {
	const groupName = input.performingGroupName.trim();
	if (!groupName) {
		throw new AppError("Performing group name is required.", 400);
	}
	const reg = lookupInMemoryReg(
		store,
		input.organizationId,
		input.classRegistrationId,
	);
	if (!reg || reg.festivalId !== input.festivalId) {
		throw new AppError("Class registration not found.", 404);
	}
	if (
		reg.parentCustomerId !== input.primaryParentCustomerId ||
		reg.childId !== input.primaryChildId
	) {
		throw new AppError(
			"Primary performer must match the class registration owner.",
			400,
		);
	}
	if (reg.state === "discarded" || reg.state === "withdrawn") {
		throw new AppError(
			`Cannot create an ensemble group for a ${reg.state} registration.`,
			409,
		);
	}
	for (const existing of store.groups.values()) {
		if (existing.classRegistrationId === input.classRegistrationId) {
			throw new AppError(
				"An ensemble group already exists for this class registration.",
				409,
			);
		}
	}
	const gen = store.options.joinCodeGenerator ?? generateRandomJoinCode;
	let joinCode: string | null = null;
	for (let attempt = 0; attempt < MAX_JOIN_CODE_ATTEMPTS; attempt += 1) {
		const candidate = gen();
		if (!ENSEMBLE_JOIN_CODE_REGEX.test(candidate)) {
			throw new AppError("Generated join code must be 6 digits.", 500);
		}
		const conflict = [...store.groups.values()].some(
			(g) =>
				g.organizationId === input.organizationId &&
				g.festivalId === input.festivalId &&
				g.joinCode === candidate &&
				g.joinCodeActive,
		);
		if (!conflict) {
			joinCode = candidate;
			break;
		}
	}
	if (!joinCode) {
		throw new AppError("Unable to allocate a unique ensemble join code.", 503);
	}
	const now = new Date().toISOString();
	const group: EnsembleGroupRecord = {
		id: randomUUID(),
		organizationId: input.organizationId,
		festivalId: input.festivalId,
		classRegistrationId: input.classRegistrationId,
		performingGroupName: groupName,
		joinCode,
		joinCodeActive: true,
		joinCodeClosedAt: null,
		createdAt: now,
		updatedAt: now,
	};
	store.groups.set(group.id, group);
	const primary: EnsembleGroupMemberRecord = {
		id: randomUUID(),
		organizationId: input.organizationId,
		festivalId: input.festivalId,
		ensembleGroupId: group.id,
		parentCustomerId: input.primaryParentCustomerId,
		childId: input.primaryChildId,
		role: "primary",
		status: "active",
		joinedAt: now,
		removedAt: null,
		removedByActorType: null,
		removedByActorId: null,
	};
	store.members.set(primary.id, primary);
	return group;
}

export function addInMemoryMemberRecord(
	store: InMemoryEnsembleStore,
	input: AddEnsembleMemberInput,
): EnsembleGroupMemberRecord {
	if (!ENSEMBLE_JOIN_CODE_REGEX.test(input.joinCode)) {
		throw new AppError("Join code must be a 6-digit code.", 400);
	}
	const group = [...store.groups.values()].find(
		(g) =>
			g.organizationId === input.organizationId &&
			g.festivalId === input.festivalId &&
			g.joinCode === input.joinCode &&
			g.joinCodeActive,
	);
	if (!group) throw new AppError("Active ensemble join code not found.", 404);
	const activeMembers = [...store.members.values()].filter(
		(m) =>
			m.organizationId === input.organizationId &&
			m.ensembleGroupId === group.id &&
			m.status === "active",
	);
	if (activeMembers.some((m) => m.childId === input.childId)) {
		throw new AppError(
			"Performer is already an active member of this ensemble group.",
			409,
		);
	}
	const reg = lookupInMemoryReg(
		store,
		input.organizationId,
		group.classRegistrationId,
	);
	const maxPerformers = reg
		? (store.options.findClassMaxPerformers?.(
				input.organizationId,
				reg.festivalClassId,
			) ??
			store.classMaxPerformers.get(
				`${input.organizationId}:${reg.festivalClassId}`,
			) ??
			DEFAULT_ENSEMBLE_MAX_PERFORMERS)
		: DEFAULT_ENSEMBLE_MAX_PERFORMERS;
	if (activeMembers.length >= maxPerformers) {
		throw new AppError(
			`Ensemble group has reached the maximum of ${maxPerformers} performers.`,
			409,
		);
	}
	const member: EnsembleGroupMemberRecord = {
		id: randomUUID(),
		organizationId: input.organizationId,
		festivalId: input.festivalId,
		ensembleGroupId: group.id,
		parentCustomerId: input.parentCustomerId,
		childId: input.childId,
		role: "member",
		status: "active",
		joinedAt: new Date().toISOString(),
		removedAt: null,
		removedByActorType: null,
		removedByActorId: null,
	};
	store.members.set(member.id, member);
	return { ...member };
}
