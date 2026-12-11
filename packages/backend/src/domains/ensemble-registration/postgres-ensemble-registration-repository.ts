import { sql } from "bun";
import {
	defaultPostgresSchemaName,
	initializePostgresSchema,
	postgresSchemaName,
} from "../../infra/s09-infra.js";
import {
	queryActiveEnsembleGroupByJoinCode,
	queryEnsembleGroupById,
	queryEnsembleGroupByRegistrationId,
	queryEnsembleGroupsByCustomer,
	queryEnsembleGroupsByFestival,
	queryEnsembleRoster,
	queryReadyEnsembleSchedulingGroups,
} from "./postgres-ensemble-registration-read-queries.js";
import {
	addEnsembleMemberTx,
	closeEnsembleJoinCodeTx,
	createEnsembleGroupTx,
	removeEnsembleMemberTx,
	updateEnsembleGroupNameTx,
} from "./postgres-ensemble-registration-write-queries.js";
import type {
	AddEnsembleMemberInput,
	CreateEnsembleGroupInput,
	EnsembleGroupMemberRecord,
	EnsembleGroupRecord,
	EnsembleGroupWithRoster,
	EnsembleRegistrationRepository,
	ListEnsembleRosterOptions,
	ReadyEnsembleSchedulingGroup,
	RemoveEnsembleMemberInput,
	UpdateEnsembleGroupNameInput,
} from "./types.js";

export class PostgresEnsembleRegistrationRepository
	implements EnsembleRegistrationRepository
{
	private readonly schema: string;

	constructor(
		schemaName = defaultPostgresSchemaName(),
		private readonly joinCodeGenerator?: () => string,
	) {
		this.schema = postgresSchemaName(schemaName);
	}

	async ensureReady(): Promise<void> {
		await initializePostgresSchema(this.schema);
	}

	createGroup(
		input: CreateEnsembleGroupInput,
	): Promise<EnsembleGroupWithRoster> {
		return sql.begin((tx) =>
			createEnsembleGroupTx(tx, this.schema, input, this.joinCodeGenerator),
		);
	}

	findById(
		organizationId: string,
		ensembleGroupId: string,
	): Promise<EnsembleGroupRecord | null> {
		return queryEnsembleGroupById(
			sql,
			this.schema,
			organizationId,
			ensembleGroupId,
		);
	}

	findByRegistrationId(
		organizationId: string,
		classRegistrationId: string,
	): Promise<EnsembleGroupRecord | null> {
		return queryEnsembleGroupByRegistrationId(
			sql,
			this.schema,
			organizationId,
			classRegistrationId,
		);
	}

	findActiveByJoinCode(
		organizationId: string,
		festivalId: string,
		joinCode: string,
	): Promise<EnsembleGroupRecord | null> {
		return queryActiveEnsembleGroupByJoinCode(
			sql,
			this.schema,
			organizationId,
			festivalId,
			joinCode,
		);
	}

	updatePerformingGroupName(
		input: UpdateEnsembleGroupNameInput,
	): Promise<EnsembleGroupRecord> {
		return sql.begin((tx) => updateEnsembleGroupNameTx(tx, this.schema, input));
	}

	addMember(input: AddEnsembleMemberInput): Promise<EnsembleGroupMemberRecord> {
		return sql.begin((tx) => addEnsembleMemberTx(tx, this.schema, input));
	}

	removeMember(
		input: RemoveEnsembleMemberInput,
	): Promise<EnsembleGroupMemberRecord> {
		return sql.begin((tx) => removeEnsembleMemberTx(tx, this.schema, input));
	}

	closeJoinCode(
		organizationId: string,
		ensembleGroupId: string,
	): Promise<EnsembleGroupRecord> {
		return sql.begin((tx) =>
			closeEnsembleJoinCodeTx(tx, this.schema, organizationId, ensembleGroupId),
		);
	}

	listRoster(
		organizationId: string,
		ensembleGroupId: string,
		options?: ListEnsembleRosterOptions,
	): Promise<EnsembleGroupWithRoster | null> {
		return queryEnsembleRoster(
			sql,
			this.schema,
			organizationId,
			ensembleGroupId,
			options,
		);
	}

	listByCustomer(
		organizationId: string,
		festivalId: string,
		parentCustomerId: string,
	): Promise<EnsembleGroupWithRoster[]> {
		return queryEnsembleGroupsByCustomer(
			sql,
			this.schema,
			organizationId,
			festivalId,
			parentCustomerId,
		);
	}

	listByFestival(
		organizationId: string,
		festivalId: string,
	): Promise<EnsembleGroupWithRoster[]> {
		return queryEnsembleGroupsByFestival(
			sql,
			this.schema,
			organizationId,
			festivalId,
		);
	}

	listReadySchedulingGroups(
		organizationId: string,
		festivalId: string,
		festivalClassId?: string,
	): Promise<ReadyEnsembleSchedulingGroup[]> {
		return queryReadyEnsembleSchedulingGroups(
			sql,
			this.schema,
			organizationId,
			festivalId,
			festivalClassId,
		);
	}
}
