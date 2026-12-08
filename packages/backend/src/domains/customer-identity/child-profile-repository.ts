import { randomUUID } from "node:crypto";
import {
	AppError,
	type FestivalChildAgeSnapshot,
	type FestivalChildRecord,
} from "@festival/common";
import { sql } from "bun";
import {
	initializePostgresSchema,
	postgresSchemaName,
} from "../../infra/s10-infra.js";
import {
	type ChildAgeSnapshotRow,
	type ChildArchiveBlockerRow,
	type ChildRow,
	type ChildWithAgeSnapshotCteRow,
	childAgeSnapshotRowToRecord,
	childRowToRecord,
} from "./mappers.js";
import type {
	ChildArchiveBlockers,
	ChildProfileRepository,
	CreateChildWithAgeSnapshotInput,
	ListChildrenOptions,
} from "./types.js";

function rethrowDuplicateChildError(error: unknown): never {
	const pgErr = error as
		| { code?: string; errno?: string; constraint?: string; message?: string }
		| undefined;
	if (
		pgErr &&
		(pgErr.code === "23505" ||
			pgErr.errno === "23505" ||
			pgErr.constraint === "idx_festival_children_parent_name" ||
			String(pgErr.message ?? "").includes("idx_festival_children_parent_name"))
	) {
		throw new AppError("Child display name is already registered.", 409);
	}
	throw error;
}

/** Postgres repository for festival children and 90-day age snapshots. */
export class PostgresChildProfileRepository implements ChildProfileRepository {
	private readonly schema: string;

	constructor(schema: string) {
		this.schema = postgresSchemaName(schema);
	}

	async ensureReady(): Promise<void> {
		await initializePostgresSchema(this.schema);
	}

	async createChild(
		input: Omit<FestivalChildRecord, "id" | "createdAtIso">,
	): Promise<FestivalChildRecord> {
		await this.ensureReady();
		const id = randomUUID();
		const createdAtIso = new Date().toISOString();
		try {
			await sql.unsafe(
				`INSERT INTO ${this.schema}.festival_children (id, organization_id, parent_customer_id, display_name, created_at)
				VALUES ($1, $2, $3, $4, $5)`,
				[
					id,
					input.organizationId,
					input.parentCustomerId,
					input.displayName,
					createdAtIso,
				],
			);
		} catch (error) {
			rethrowDuplicateChildError(error);
		}
		return { ...input, id, createdAtIso, archivedAt: null };
	}

	async findChild(
		organizationId: string,
		parentCustomerId: string,
		childId: string,
	): Promise<FestivalChildRecord | null> {
		await this.ensureReady();
		const rows = (await sql.unsafe(
			`SELECT id, organization_id, parent_customer_id, display_name, created_at, archived_at
			FROM ${this.schema}.festival_children
			WHERE organization_id = $1 AND parent_customer_id = $2 AND id = $3
			LIMIT 1`,
			[organizationId, parentCustomerId, childId],
		)) as ChildRow[];
		return rows[0] ? childRowToRecord(rows[0]) : null;
	}

	async findChildrenByIds(
		organizationId: string,
		parentCustomerId: string,
		childIds: readonly string[],
	): Promise<FestivalChildRecord[]> {
		if (childIds.length === 0) return [];
		await this.ensureReady();
		const rows = (await sql.unsafe(
			`SELECT id, organization_id, parent_customer_id, display_name, created_at, archived_at
			FROM ${this.schema}.festival_children
			WHERE organization_id = $1 AND parent_customer_id = $2 AND id = ANY($3::text[])`,
			[organizationId, parentCustomerId, sql.array([...childIds], "text")],
		)) as ChildRow[];
		return rows.map(childRowToRecord);
	}

	async listChildren(
		organizationId: string,
		parentCustomerId: string,
		options?: ListChildrenOptions,
	): Promise<FestivalChildRecord[]> {
		await this.ensureReady();
		const activeClause = options?.includeArchived
			? ""
			: " AND archived_at IS NULL";
		const rows = (await sql.unsafe(
			`SELECT id, organization_id, parent_customer_id, display_name, created_at, archived_at
			FROM ${this.schema}.festival_children
			WHERE organization_id = $1 AND parent_customer_id = $2${activeClause}`,
			[organizationId, parentCustomerId],
		)) as ChildRow[];
		return rows.map(childRowToRecord);
	}

	async updateChildDisplayName(
		organizationId: string,
		parentCustomerId: string,
		childId: string,
		displayName: string,
	): Promise<FestivalChildRecord | null> {
		await this.ensureReady();
		try {
			const rows = (await sql.unsafe(
				`UPDATE ${this.schema}.festival_children
				SET display_name = $4
				WHERE organization_id = $1 AND parent_customer_id = $2 AND id = $3 AND archived_at IS NULL
				RETURNING id, organization_id, parent_customer_id, display_name, created_at, archived_at`,
				[organizationId, parentCustomerId, childId, displayName],
			)) as ChildRow[];
			return rows[0] ? childRowToRecord(rows[0]) : null;
		} catch (error) {
			rethrowDuplicateChildError(error);
		}
	}

	async archiveChild(
		organizationId: string,
		parentCustomerId: string,
		childId: string,
		archivedAt: string,
	): Promise<FestivalChildRecord | null> {
		await this.ensureReady();
		const rows = (await sql.unsafe(
			`UPDATE ${this.schema}.festival_children
			SET archived_at = COALESCE(archived_at, $4)
			WHERE organization_id = $1 AND parent_customer_id = $2 AND id = $3
			RETURNING id, organization_id, parent_customer_id, display_name, created_at, archived_at`,
			[organizationId, parentCustomerId, childId, archivedAt],
		)) as ChildRow[];
		return rows[0] ? childRowToRecord(rows[0]) : null;
	}

	async unarchiveChild(
		organizationId: string,
		parentCustomerId: string,
		childId: string,
	): Promise<FestivalChildRecord | null> {
		await this.ensureReady();
		try {
			const rows = (await sql.unsafe(
				`UPDATE ${this.schema}.festival_children
				SET archived_at = NULL
				WHERE organization_id = $1 AND parent_customer_id = $2 AND id = $3
				RETURNING id, organization_id, parent_customer_id, display_name, created_at, archived_at`,
				[organizationId, parentCustomerId, childId],
			)) as ChildRow[];
			return rows[0] ? childRowToRecord(rows[0]) : null;
		} catch (error) {
			rethrowDuplicateChildError(error);
		}
	}

	async getChildArchiveBlockers(
		organizationId: string,
		parentCustomerId: string,
		childId: string,
	): Promise<ChildArchiveBlockers> {
		const blockers = await this.getChildrenArchiveBlockers(
			organizationId,
			parentCustomerId,
			[childId],
		);
		return (
			blockers.get(childId) ?? {
				activeWaitlistCount: 0,
				pendingCheckoutCount: 0,
			}
		);
	}

	async getChildrenArchiveBlockers(
		organizationId: string,
		parentCustomerId: string,
		childIds: readonly string[],
	): Promise<Map<string, ChildArchiveBlockers>> {
		const result = new Map<string, ChildArchiveBlockers>();
		if (childIds.length === 0) return result;
		await this.ensureReady();
		const uniqueIds = [...new Set(childIds)];
		const rows = (await sql.unsafe(
			`WITH requested_children AS (
				SELECT UNNEST($3::text[]) AS child_id
			),
			waitlist_counts AS (
				SELECT child_id, COUNT(*)::int AS active_waitlist_count
				FROM ${this.schema}.festival_class_waitlist_entries
				WHERE organization_id = $1
					AND parent_customer_id = $2
					AND child_id = ANY($3::text[])
					AND status = 'active'
				GROUP BY child_id
			),
			checkout_matches AS (
				SELECT ci.child_id AS child_id, ci.id AS intent_id
				FROM ${this.schema}.checkout_intents ci
				WHERE ci.organization_id = $1
					AND ci.customer_id = $2
					AND ci.child_id = ANY($3::text[])
					AND ci.status IN ('creating', 'ready', 'checkout_started')
					AND ci.expires_at > NOW()
				UNION
				SELECT cil.child_id AS child_id, ci.id AS intent_id
				FROM ${this.schema}.checkout_intents ci
				JOIN ${this.schema}.checkout_intent_lines cil
					ON cil.checkout_intent_id = ci.id
				WHERE ci.organization_id = $1
					AND ci.customer_id = $2
					AND cil.child_id = ANY($3::text[])
					AND ci.status IN ('creating', 'ready', 'checkout_started')
					AND ci.expires_at > NOW()
			),
			checkout_counts AS (
				SELECT child_id, COUNT(DISTINCT intent_id)::int AS pending_checkout_count
				FROM checkout_matches
				GROUP BY child_id
			)
			SELECT
				rc.child_id,
				COALESCE(wc.active_waitlist_count, 0)::int AS active_waitlist_count,
				COALESCE(cc.pending_checkout_count, 0)::int AS pending_checkout_count
			FROM requested_children rc
			LEFT JOIN waitlist_counts wc ON wc.child_id = rc.child_id
			LEFT JOIN checkout_counts cc ON cc.child_id = rc.child_id`,
			[organizationId, parentCustomerId, sql.array(uniqueIds, "text")],
		)) as ChildArchiveBlockerRow[];
		for (const row of rows) {
			result.set(row.child_id, {
				activeWaitlistCount: Number(row.active_waitlist_count),
				pendingCheckoutCount: Number(row.pending_checkout_count),
			});
		}
		return result;
	}

	async createChildAgeSnapshot(
		input: Omit<
			FestivalChildAgeSnapshot,
			"id" | "createdAtIso" | "supersededAtIso"
		> & { createdAtIso?: string },
	): Promise<FestivalChildAgeSnapshot> {
		await this.ensureReady();
		const id = randomUUID();
		const createdAtIso = input.createdAtIso ?? new Date().toISOString();
		await sql.begin(async (transaction) => {
			await transaction.unsafe(
				"SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
				[
					`child-age-snapshot:${JSON.stringify([this.schema, input.organizationId, input.childId])}`,
				],
			);
			await transaction.unsafe(
				`UPDATE ${this.schema}.festival_child_age_snapshots SET superseded_at = $3 WHERE organization_id = $1 AND child_id = $2 AND superseded_at IS NULL`,
				[input.organizationId, input.childId, createdAtIso],
			);
			await transaction.unsafe(
				`INSERT INTO ${this.schema}.festival_child_age_snapshots (id, child_id, organization_id, age, created_at, valid_until)
				VALUES ($1, $2, $3, $4, $5, $6)`,
				[
					id,
					input.childId,
					input.organizationId,
					input.age,
					createdAtIso,
					input.validUntilIso,
				],
			);
		});
		return { ...input, id, createdAtIso };
	}

	async findActiveChildAgeSnapshot(
		organizationId: string,
		childId: string,
	): Promise<FestivalChildAgeSnapshot | null> {
		await this.ensureReady();
		const rows = (await sql.unsafe(
			`SELECT id, child_id, organization_id, age, created_at, valid_until, superseded_at
			FROM ${this.schema}.festival_child_age_snapshots
			WHERE organization_id = $1 AND child_id = $2 AND superseded_at IS NULL
			ORDER BY created_at DESC, id DESC
			LIMIT 1`,
			[organizationId, childId],
		)) as ChildAgeSnapshotRow[];
		return rows[0] ? childAgeSnapshotRowToRecord(rows[0]) : null;
	}

	async listChildAgeSnapshots(
		organizationId: string,
		childId: string,
	): Promise<FestivalChildAgeSnapshot[]> {
		await this.ensureReady();
		const rows = (await sql.unsafe(
			`SELECT id, child_id, organization_id, age, created_at, valid_until, superseded_at
			FROM ${this.schema}.festival_child_age_snapshots
			WHERE organization_id = $1 AND child_id = $2`,
			[organizationId, childId],
		)) as ChildAgeSnapshotRow[];
		return rows.map(childAgeSnapshotRowToRecord);
	}

	async createChildWithAgeSnapshot(
		input: CreateChildWithAgeSnapshotInput,
	): Promise<{
		child: FestivalChildRecord;
		ageSnapshot: FestivalChildAgeSnapshot;
	}> {
		await this.ensureReady();
		const childId = randomUUID();
		const snapshotId = randomUUID();
		const createdAtIso = new Date().toISOString();
		let rows: ChildWithAgeSnapshotCteRow[];
		try {
			rows = (await sql.unsafe(
				`WITH inserted_child AS (
					INSERT INTO ${this.schema}.festival_children (id, organization_id, parent_customer_id, display_name, created_at)
					VALUES ($1, $2, $3, $4, $5)
					RETURNING id, organization_id, parent_customer_id, display_name, created_at, archived_at
				),
				inserted_snapshot AS (
					INSERT INTO ${this.schema}.festival_child_age_snapshots (id, child_id, organization_id, age, created_at, valid_until)
					SELECT $6, c.id, c.organization_id, $7, $5, $8
					FROM inserted_child c
					RETURNING id, child_id, organization_id, age, created_at, valid_until, superseded_at
				)
				SELECT c.id AS child_id, c.organization_id AS child_organization_id, c.parent_customer_id AS child_parent_customer_id, c.display_name AS child_display_name, to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS child_created_at, CASE WHEN c.archived_at IS NULL THEN NULL ELSE to_char(c.archived_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END AS child_archived_at, s.id AS snapshot_id, s.child_id AS snapshot_child_id, s.organization_id AS snapshot_organization_id, s.age AS snapshot_age, to_char(s.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS snapshot_created_at, to_char(s.valid_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS snapshot_valid_until, CASE WHEN s.superseded_at IS NULL THEN NULL ELSE to_char(s.superseded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END AS snapshot_superseded_at
				FROM inserted_child c CROSS JOIN inserted_snapshot s`,
				[
					childId,
					input.child.organizationId,
					input.child.parentCustomerId,
					input.child.displayName,
					createdAtIso,
					snapshotId,
					input.snapshot.age,
					input.snapshot.validUntilIso,
				],
			)) as ChildWithAgeSnapshotCteRow[];
		} catch (error) {
			rethrowDuplicateChildError(error);
		}
		const row = rows[0];
		if (!row) {
			throw new Error("Failed to create child with age snapshot.");
		}
		return mapChildAndAgeCteRow(row);
	}
}

function mapChildAndAgeCteRow(row: ChildWithAgeSnapshotCteRow): {
	child: FestivalChildRecord;
	ageSnapshot: FestivalChildAgeSnapshot;
} {
	return {
		child: childRowToRecord({
			id: row.child_id,
			organization_id: row.child_organization_id,
			parent_customer_id: row.child_parent_customer_id,
			display_name: row.child_display_name,
			created_at: row.child_created_at,
			archived_at: row.child_archived_at,
		}),
		ageSnapshot: childAgeSnapshotRowToRecord({
			id: row.snapshot_id,
			child_id: row.snapshot_child_id,
			organization_id: row.snapshot_organization_id,
			age: row.snapshot_age,
			created_at: row.snapshot_created_at,
			valid_until: row.snapshot_valid_until,
			superseded_at: row.snapshot_superseded_at,
		}),
	};
}
