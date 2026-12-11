import type {
	ClassRegistrationActorType,
	EnsembleBracketEvaluation,
	EnsembleGroupMemberRecord,
	EnsembleGroupRecord,
	EnsembleGroupWithRoster,
	EnsembleMemberAgeSnapshot,
	EnsembleMemberRole,
	EnsembleMemberStatus,
	EnsembleSchedulingGroupHandoff,
	EnsembleSchedulingMemberLink,
} from "@festival/common";

export type {
	ClassRegistrationActorType,
	EnsembleBracketEvaluation,
	EnsembleGroupMemberRecord,
	EnsembleGroupRecord,
	EnsembleGroupWithRoster,
	EnsembleMemberAgeSnapshot,
	EnsembleMemberRole,
	EnsembleMemberStatus,
	EnsembleSchedulingGroupHandoff,
	EnsembleSchedulingMemberLink,
};

export interface CreateEnsembleGroupInput {
	organizationId: string;
	festivalId: string;
	classRegistrationId: string;
	performingGroupName: string;
	primaryParentCustomerId: string;
	primaryChildId: string;
}

export interface UpdateEnsembleGroupNameInput {
	organizationId: string;
	ensembleGroupId: string;
	performingGroupName: string;
}

export interface AddEnsembleMemberInput {
	organizationId: string;
	festivalId: string;
	joinCode: string;
	parentCustomerId: string;
	childId: string;
}

export interface RemoveEnsembleMemberInput {
	organizationId: string;
	ensembleGroupId: string;
	memberId: string;
	actorType: ClassRegistrationActorType;
	actorId: string;
}

export interface ListEnsembleRosterOptions {
	includeRemoved?: boolean;
}

export interface ReadyEnsembleSchedulingGroup {
	classRegistrationId: string;
	festivalClassId: string;
	ensembleGroup: EnsembleSchedulingGroupHandoff;
}

export interface EnsembleRegistrationRepository {
	ensureReady(): Promise<void>;
	createGroup(
		input: CreateEnsembleGroupInput,
	): Promise<EnsembleGroupWithRoster>;
	findById(
		organizationId: string,
		ensembleGroupId: string,
	): Promise<EnsembleGroupRecord | null>;
	findByRegistrationId(
		organizationId: string,
		classRegistrationId: string,
	): Promise<EnsembleGroupRecord | null>;
	findActiveByJoinCode(
		organizationId: string,
		festivalId: string,
		joinCode: string,
	): Promise<EnsembleGroupRecord | null>;
	updatePerformingGroupName(
		input: UpdateEnsembleGroupNameInput,
	): Promise<EnsembleGroupRecord>;
	addMember(input: AddEnsembleMemberInput): Promise<EnsembleGroupMemberRecord>;
	removeMember(
		input: RemoveEnsembleMemberInput,
	): Promise<EnsembleGroupMemberRecord>;
	closeJoinCode(
		organizationId: string,
		ensembleGroupId: string,
	): Promise<EnsembleGroupRecord>;
	listRoster(
		organizationId: string,
		ensembleGroupId: string,
		options?: ListEnsembleRosterOptions,
	): Promise<EnsembleGroupWithRoster | null>;
	listByCustomer(
		organizationId: string,
		festivalId: string,
		parentCustomerId: string,
	): Promise<EnsembleGroupWithRoster[]>;
	listByFestival(
		organizationId: string,
		festivalId: string,
	): Promise<EnsembleGroupWithRoster[]>;
	listReadySchedulingGroups(
		organizationId: string,
		festivalId: string,
		festivalClassId?: string,
	): Promise<ReadyEnsembleSchedulingGroup[]>;
}

export interface InMemoryEnsembleRegistrationLifecycleHook {
	onRegistrationRegistered(
		organizationId: string,
		registrationId: string,
	): void;
	onRegistrationDiscarded(
		organizationId: string,
		registrationId: string,
		actor: { actorType: ClassRegistrationActorType; actorId: string },
	): void;
	onRegistrationWithdrawn(organizationId: string, registrationId: string): void;
	getSchedulingGroupForRegistration(
		organizationId: string,
		registrationId: string,
	): EnsembleSchedulingGroupHandoff | null;
}
