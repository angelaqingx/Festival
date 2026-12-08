import type {
	DailyRoomAssignmentDto,
	SaveSchedulingAdjudicatorInput,
	SchedulingAdjudicatorDto,
} from "@festival/common";
import { AppError } from "../errors/app-error.js";

export interface AssignmentScope {
	organizationId: string;
	festivalId: string;
}

export interface DailyRoomAssignmentRepository {
	listAdjudicators(scope: AssignmentScope): Promise<SchedulingAdjudicatorDto[]>;
	listAssignments(scope: AssignmentScope): Promise<DailyRoomAssignmentDto[]>;
	createAdjudicator(
		scope: AssignmentScope,
		adjudicator: SchedulingAdjudicatorDto,
	): Promise<void>;
	updateAdjudicator(
		scope: AssignmentScope,
		id: string,
		input: SaveSchedulingAdjudicatorInput,
	): Promise<SchedulingAdjudicatorDto>;
	saveAssignment(
		scope: AssignmentScope,
		assignment: DailyRoomAssignmentDto,
	): Promise<void>;
	deleteAssignment(
		scope: AssignmentScope,
		date: string,
		roomId: string,
	): Promise<boolean>;
}

export function requireAdjudicator(
	adjudicator: SchedulingAdjudicatorDto | undefined,
): SchedulingAdjudicatorDto {
	if (!adjudicator)
		throw new AppError("Adjudicator not found in this festival.", 404);
	return adjudicator;
}

export function requireQualifiedClasses(
	qualifiedClassIds: string[],
	classIds: string[],
	message: string,
	status: 400 | 409,
): void {
	const qualified = new Set(qualifiedClassIds);
	if (classIds.some((id) => !qualified.has(id))) {
		throw new AppError(message, status);
	}
}

export function dailyAssignmentConflict() {
	return new AppError(
		"This adjudicator is already assigned to another room on this date.",
		409,
	);
}

export const ASSIGNMENT_QUALIFICATION_ERROR =
	"Select only classes the adjudicator is qualified for.";
export const ROSTER_QUALIFICATION_ERROR =
	"Clear or update assignments before removing a qualification they use.";

export class InMemoryDailyRoomAssignmentRepository
	implements DailyRoomAssignmentRepository
{
	private readonly festivals = new Map<
		string,
		{
			adjudicators: Map<string, SchedulingAdjudicatorDto>;
			assignments: Map<string, DailyRoomAssignmentDto>;
		}
	>();

	private getFestival({ organizationId, festivalId }: AssignmentScope) {
		const key = JSON.stringify([organizationId, festivalId]);
		let festival = this.festivals.get(key);
		if (!festival) {
			festival = { adjudicators: new Map(), assignments: new Map() };
			this.festivals.set(key, festival);
		}
		return festival;
	}

	async listAdjudicators(scope: AssignmentScope) {
		return [...this.getFestival(scope).adjudicators.values()].sort((a, b) =>
			a.name.localeCompare(b.name),
		);
	}

	async listAssignments(scope: AssignmentScope) {
		return [...this.getFestival(scope).assignments.values()];
	}

	async createAdjudicator(
		scope: AssignmentScope,
		adjudicator: SchedulingAdjudicatorDto,
	) {
		this.getFestival(scope).adjudicators.set(adjudicator.id, adjudicator);
	}

	async updateAdjudicator(
		scope: AssignmentScope,
		id: string,
		input: SaveSchedulingAdjudicatorInput,
	) {
		const { adjudicators, assignments } = this.getFestival(scope);
		requireAdjudicator(adjudicators.get(id));
		const assignedClassIds = [...assignments.values()]
			.filter((assignment) => assignment.adjudicatorId === id)
			.flatMap((assignment) => assignment.classIds);
		requireQualifiedClasses(
			input.qualifiedClassIds,
			assignedClassIds,
			ROSTER_QUALIFICATION_ERROR,
			409,
		);
		const adjudicator = { id, ...input };
		adjudicators.set(id, adjudicator);
		return adjudicator;
	}

	async saveAssignment(
		scope: AssignmentScope,
		assignment: DailyRoomAssignmentDto,
	) {
		const { adjudicators, assignments } = this.getFestival(scope);
		const adjudicator = requireAdjudicator(
			adjudicators.get(assignment.adjudicatorId),
		);
		requireQualifiedClasses(
			adjudicator.qualifiedClassIds,
			assignment.classIds,
			ASSIGNMENT_QUALIFICATION_ERROR,
			400,
		);
		const conflict = [...assignments.values()].some(
			(row) =>
				row.date === assignment.date &&
				row.adjudicatorId === assignment.adjudicatorId &&
				row.roomId !== assignment.roomId,
		);
		if (conflict) throw dailyAssignmentConflict();
		assignments.set(
			JSON.stringify([assignment.date, assignment.roomId]),
			assignment,
		);
	}

	async deleteAssignment(scope: AssignmentScope, date: string, roomId: string) {
		return this.getFestival(scope).assignments.delete(
			JSON.stringify([date, roomId]),
		);
	}
}
