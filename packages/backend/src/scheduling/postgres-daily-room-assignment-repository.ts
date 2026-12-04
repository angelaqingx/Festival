import type {
	DailyRoomAssignmentDto,
	SaveSchedulingAdjudicatorInput,
	SchedulingAdjudicatorDto,
} from "@festival/common";
import { sql } from "bun";
import { postgresSchemaName } from "../repo/postgres-schema.js";
import {
	ASSIGNMENT_QUALIFICATION_ERROR,
	type AssignmentScope,
	type DailyRoomAssignmentRepository,
	dailyAssignmentConflict,
	ROSTER_QUALIFICATION_ERROR,
	requireAdjudicator,
	requireQualifiedClasses,
} from "./daily-room-assignment-repository.js";

export class PostgresDailyRoomAssignmentRepository
	implements DailyRoomAssignmentRepository
{
	private readonly schema: string;

	constructor(schema: string) {
		this.schema = postgresSchemaName(schema);
	}

	listAdjudicators(
		scope: AssignmentScope,
	): Promise<SchedulingAdjudicatorDto[]> {
		return sql.unsafe(
			`SELECT id, name, qualified_class_ids AS "qualifiedClassIds"
			 FROM ${this.schema}.scheduling_adjudicators
			 WHERE organization_id = $1 AND festival_id = $2
			 ORDER BY name, id`,
			[scope.organizationId, scope.festivalId],
		);
	}

	listAssignments(scope: AssignmentScope): Promise<DailyRoomAssignmentDto[]> {
		return sql.unsafe(
			`SELECT assignment_date::text AS date, room_id AS "roomId",
			        adjudicator_id AS "adjudicatorId", class_ids AS "classIds"
			 FROM ${this.schema}.daily_room_assignments
			 WHERE organization_id = $1 AND festival_id = $2
			 ORDER BY assignment_date, room_id`,
			[scope.organizationId, scope.festivalId],
		);
	}

	async createAdjudicator(
		scope: AssignmentScope,
		adjudicator: SchedulingAdjudicatorDto,
	) {
		await sql.unsafe(
			`INSERT INTO ${this.schema}.scheduling_adjudicators
			 (organization_id, festival_id, id, name, qualified_class_ids)
			 VALUES ($1, $2, $3, $4, $5::text::jsonb)`,
			[
				scope.organizationId,
				scope.festivalId,
				adjudicator.id,
				adjudicator.name,
				JSON.stringify(adjudicator.qualifiedClassIds),
			],
		);
	}

	async updateAdjudicator(
		scope: AssignmentScope,
		id: string,
		input: SaveSchedulingAdjudicatorInput,
	) {
		return sql.begin(async (tx) => {
			await this.lockAdjudicator(tx, scope, id);
			const assignedClasses: Array<{ classIds: string[] }> = await tx.unsafe(
				`SELECT class_ids AS "classIds" FROM ${this.schema}.daily_room_assignments
				 WHERE organization_id = $1 AND festival_id = $2 AND adjudicator_id = $3`,
				[scope.organizationId, scope.festivalId, id],
			);
			requireQualifiedClasses(
				input.qualifiedClassIds,
				assignedClasses.flatMap(({ classIds }) => classIds),
				ROSTER_QUALIFICATION_ERROR,
				409,
			);
			await tx.unsafe(
				`UPDATE ${this.schema}.scheduling_adjudicators
				 SET name = $4, qualified_class_ids = $5::text::jsonb
				 WHERE organization_id = $1 AND festival_id = $2 AND id = $3`,
				[
					scope.organizationId,
					scope.festivalId,
					id,
					input.name,
					JSON.stringify(input.qualifiedClassIds),
				],
			);
			return { id, ...input };
		});
	}

	async saveAssignment(
		scope: AssignmentScope,
		assignment: DailyRoomAssignmentDto,
	) {
		try {
			await sql.begin(async (tx) => {
				const adjudicator = await this.lockAdjudicator(
					tx,
					scope,
					assignment.adjudicatorId,
				);
				requireQualifiedClasses(
					adjudicator.qualifiedClassIds,
					assignment.classIds,
					ASSIGNMENT_QUALIFICATION_ERROR,
					400,
				);
				await tx.unsafe(
					`INSERT INTO ${this.schema}.daily_room_assignments
					 (organization_id, festival_id, room_id, assignment_date, adjudicator_id, class_ids)
					 VALUES ($1, $2, $3, $4::date, $5, $6::text::jsonb)
					 ON CONFLICT (organization_id, festival_id, room_id, assignment_date)
					 DO UPDATE SET adjudicator_id = EXCLUDED.adjudicator_id, class_ids = EXCLUDED.class_ids`,
					[
						scope.organizationId,
						scope.festivalId,
						assignment.roomId,
						assignment.date,
						assignment.adjudicatorId,
						JSON.stringify(assignment.classIds),
					],
				);
			});
		} catch (error) {
			const detail = error as {
				code?: string;
				errno?: string;
				constraint?: string;
			};
			if (
				(detail.code === "23505" || detail.errno === "23505") &&
				detail.constraint === "daily_room_assignments_adjudicator_date_key"
			) {
				throw dailyAssignmentConflict();
			}
			throw error;
		}
	}

	async deleteAssignment(scope: AssignmentScope, date: string, roomId: string) {
		const rows: Array<{ room_id: string }> = await sql.unsafe(
			`DELETE FROM ${this.schema}.daily_room_assignments
			 WHERE organization_id = $1 AND festival_id = $2 AND room_id = $3 AND assignment_date = $4::date
			 RETURNING room_id`,
			[scope.organizationId, scope.festivalId, roomId, date],
		);
		return rows.length > 0;
	}

	private async lockAdjudicator(
		tx: Pick<typeof sql, "unsafe">,
		scope: AssignmentScope,
		id: string,
	) {
		// Both assignment writes and qualification edits take this lock.
		const rows: SchedulingAdjudicatorDto[] = await tx.unsafe(
			`SELECT id, name, qualified_class_ids AS "qualifiedClassIds"
			 FROM ${this.schema}.scheduling_adjudicators
			 WHERE organization_id = $1 AND festival_id = $2 AND id = $3
			 FOR UPDATE`,
			[scope.organizationId, scope.festivalId, id],
		);
		return requireAdjudicator(rows[0]);
	}
}
