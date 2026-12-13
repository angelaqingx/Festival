import { AppError } from "@festival/common";
import {
	addInMemoryMemberRecord,
	closeInMemoryGroupJoinCode,
	createInMemoryEnsembleStore,
	createInMemoryGroupRecord,
	discardInMemoryEnsembleGroup,
	getInMemorySchedulingGroup,
	type InMemoryChildAgeRef,
	type InMemoryEnsembleStoreOptions,
	type InMemoryRegisteredClassRef,
	lookupInMemoryReg,
	sortEnsembleMembers,
} from "./in-memory-ensemble-registration-helpers.js";
import type {
	AddEnsembleMemberInput,
	ClassRegistrationActorType,
	CreateEnsembleGroupInput,
	EnsembleGroupMemberRecord,
	EnsembleGroupRecord,
	EnsembleGroupWithRoster,
	EnsembleMemberAgeSnapshot,
	EnsembleRegistrationRepository,
	EnsembleSchedulingGroupHandoff,
	InMemoryEnsembleRegistrationLifecycleHook,
	ListEnsembleRosterOptions,
	ReadyEnsembleSchedulingGroup,
	RemoveEnsembleMemberInput,
	UpdateEnsembleGroupNameInput,
} from "./types.js";

export type {
	InMemoryChildAgeRef,
	InMemoryEnsembleStoreOptions,
	InMemoryRegisteredClassRef,
};

export class InMemoryEnsembleRegistrationRepository
	implements
		EnsembleRegistrationRepository,
		InMemoryEnsembleRegistrationLifecycleHook
{
	private readonly store;

	constructor(options: InMemoryEnsembleStoreOptions = {}) {
		this.store = createInMemoryEnsembleStore(options);
	}

	setLookups(options: Partial<InMemoryEnsembleStoreOptions>): void {
		this.store.options = { ...this.store.options, ...options };
	}

	registerClassRegistration(reg: InMemoryRegisteredClassRef): void {
		this.store.registrations.set(`${reg.organizationId}:${reg.id}`, { ...reg });
	}

	registerClassMaxPerformers(
		organizationId: string,
		festivalClassId: string,
		maximumPerformers: number,
	): void {
		this.store.classMaxPerformers.set(
			`${organizationId}:${festivalClassId}`,
			maximumPerformers,
		);
	}

	registerChildSnapshot(
		organizationId: string,
		childId: string,
		snapshot: InMemoryChildAgeRef,
	): void {
		this.store.childSnapshots.set(`${organizationId}:${childId}`, {
			...snapshot,
		});
	}

	async ensureReady(): Promise<void> {}

	private lookupChild(
		organizationId: string,
		childId: string,
	): InMemoryChildAgeRef {
		return (
			this.store.options.findChildSnapshot?.(organizationId, childId) ??
			this.store.childSnapshots.get(`${organizationId}:${childId}`) ?? {
				childDisplayName: childId,
				age: null,
				ageSnapshotId: null,
			}
		);
	}

	async createGroup(
		input: CreateEnsembleGroupInput,
	): Promise<EnsembleGroupWithRoster> {
		const group = createInMemoryGroupRecord(this.store, input);
		const roster = await this.listRoster(input.organizationId, group.id);
		if (!roster) throw new Error("Unable to load created ensemble roster.");
		return roster;
	}

	async findById(
		organizationId: string,
		ensembleGroupId: string,
	): Promise<EnsembleGroupRecord | null> {
		const group = this.store.groups.get(ensembleGroupId);
		return group && group.organizationId === organizationId
			? { ...group }
			: null;
	}

	async findByRegistrationId(
		organizationId: string,
		classRegistrationId: string,
	): Promise<EnsembleGroupRecord | null> {
		for (const group of this.store.groups.values()) {
			if (
				group.organizationId === organizationId &&
				group.classRegistrationId === classRegistrationId
			) {
				return { ...group };
			}
		}
		return null;
	}

	async findActiveByJoinCode(
		organizationId: string,
		festivalId: string,
		joinCode: string,
	): Promise<EnsembleGroupRecord | null> {
		for (const group of this.store.groups.values()) {
			if (
				group.organizationId === organizationId &&
				group.festivalId === festivalId &&
				group.joinCode === joinCode &&
				group.joinCodeActive
			) {
				return { ...group };
			}
		}
		return null;
	}

	async updatePerformingGroupName(
		input: UpdateEnsembleGroupNameInput,
	): Promise<EnsembleGroupRecord> {
		const groupName = input.performingGroupName.trim();
		if (!groupName) {
			throw new AppError("Performing group name is required.", 400);
		}
		const group = this.store.groups.get(input.ensembleGroupId);
		if (!group || group.organizationId !== input.organizationId) {
			throw new AppError("Ensemble group not found.", 404);
		}
		group.performingGroupName = groupName;
		group.updatedAt = new Date().toISOString();
		return { ...group };
	}

	async addMember(
		input: AddEnsembleMemberInput,
	): Promise<EnsembleGroupMemberRecord> {
		return addInMemoryMemberRecord(this.store, input);
	}

	async removeMember(
		input: RemoveEnsembleMemberInput,
	): Promise<EnsembleGroupMemberRecord> {
		const member = this.store.members.get(input.memberId);
		if (
			!member ||
			member.organizationId !== input.organizationId ||
			member.ensembleGroupId !== input.ensembleGroupId
		) {
			throw new AppError("Ensemble group member not found.", 404);
		}
		if (member.role === "primary") {
			throw new AppError(
				"Cannot remove the primary performer from an ensemble group.",
				409,
			);
		}
		if (member.status === "removed") return { ...member };
		member.status = "removed";
		member.removedAt = new Date().toISOString();
		member.removedByActorType = input.actorType;
		member.removedByActorId = input.actorId;
		return { ...member };
	}

	async closeJoinCode(
		organizationId: string,
		ensembleGroupId: string,
	): Promise<EnsembleGroupRecord> {
		const group = this.store.groups.get(ensembleGroupId);
		if (!group || group.organizationId !== organizationId) {
			throw new AppError("Ensemble group not found.", 404);
		}
		const now = new Date().toISOString();
		group.joinCodeActive = false;
		group.joinCodeClosedAt = group.joinCodeClosedAt ?? now;
		group.updatedAt = now;
		return { ...group };
	}

	async listRoster(
		organizationId: string,
		ensembleGroupId: string,
		options?: ListEnsembleRosterOptions,
	): Promise<EnsembleGroupWithRoster | null> {
		const group = await this.findById(organizationId, ensembleGroupId);
		if (!group) return null;
		const includeRemoved = options?.includeRemoved ?? false;
		const filtered = sortEnsembleMembers(
			[...this.store.members.values()].filter(
				(m) =>
					m.organizationId === organizationId &&
					m.ensembleGroupId === ensembleGroupId &&
					(includeRemoved || m.status === "active"),
			),
		);
		return {
			group,
			members: filtered.map((m): EnsembleMemberAgeSnapshot => {
				const snap = this.lookupChild(organizationId, m.childId);
				return {
					member: { ...m },
					childDisplayName: snap.childDisplayName,
					age: snap.age,
					ageSnapshotId: snap.ageSnapshotId,
				};
			}),
		};
	}

	async listByCustomer(
		organizationId: string,
		festivalId: string,
		parentCustomerId: string,
	): Promise<EnsembleGroupWithRoster[]> {
		const out: EnsembleGroupWithRoster[] = [];
		for (const group of this.store.groups.values()) {
			if (
				group.organizationId !== organizationId ||
				group.festivalId !== festivalId
			) {
				continue;
			}
			const reg = lookupInMemoryReg(
				this.store,
				organizationId,
				group.classRegistrationId,
			);
			const isOwner = reg?.parentCustomerId === parentCustomerId;
			const hasActiveMember = [...this.store.members.values()].some(
				(m) =>
					m.organizationId === organizationId &&
					m.ensembleGroupId === group.id &&
					m.parentCustomerId === parentCustomerId &&
					m.status === "active",
			);
			if (!isOwner && !hasActiveMember) continue;
			const roster = await this.listRoster(organizationId, group.id);
			if (roster) out.push(roster);
		}
		return out.sort((a, b) =>
			b.group.createdAt.localeCompare(a.group.createdAt),
		);
	}

	async listByFestival(
		organizationId: string,
		festivalId: string,
	): Promise<EnsembleGroupWithRoster[]> {
		const out: EnsembleGroupWithRoster[] = [];
		for (const group of this.store.groups.values()) {
			if (
				group.organizationId !== organizationId ||
				group.festivalId !== festivalId
			) {
				continue;
			}
			const roster = await this.listRoster(organizationId, group.id);
			if (roster) out.push(roster);
		}
		return out.sort((a, b) =>
			a.group.createdAt.localeCompare(b.group.createdAt),
		);
	}

	async listReadySchedulingGroups(
		organizationId: string,
		festivalId: string,
		festivalClassId?: string,
	): Promise<ReadyEnsembleSchedulingGroup[]> {
		const out: ReadyEnsembleSchedulingGroup[] = [];
		for (const group of this.store.groups.values()) {
			if (
				group.organizationId !== organizationId ||
				group.festivalId !== festivalId
			) {
				continue;
			}
			const reg = lookupInMemoryReg(
				this.store,
				organizationId,
				group.classRegistrationId,
			);
			if (!reg || reg.state !== "registered") continue;
			if (
				festivalClassId !== undefined &&
				reg.festivalClassId !== festivalClassId
			) {
				continue;
			}
			const handoff = getInMemorySchedulingGroup(
				this.store,
				organizationId,
				group.classRegistrationId,
			);
			if (handoff) {
				out.push({
					classRegistrationId: group.classRegistrationId,
					festivalClassId: reg.festivalClassId,
					ensembleGroup: handoff,
				});
			}
		}
		return out;
	}

	onRegistrationRegistered(
		organizationId: string,
		registrationId: string,
	): void {
		closeInMemoryGroupJoinCode(this.store, organizationId, registrationId);
	}

	onRegistrationDiscarded(
		organizationId: string,
		registrationId: string,
		actor: { actorType: ClassRegistrationActorType; actorId: string },
	): void {
		discardInMemoryEnsembleGroup(
			this.store,
			organizationId,
			registrationId,
			actor,
		);
	}

	onRegistrationWithdrawn(
		organizationId: string,
		registrationId: string,
	): void {
		closeInMemoryGroupJoinCode(this.store, organizationId, registrationId);
	}

	getSchedulingGroupForRegistration(
		organizationId: string,
		registrationId: string,
	): EnsembleSchedulingGroupHandoff | null {
		return getInMemorySchedulingGroup(
			this.store,
			organizationId,
			registrationId,
		);
	}
}
