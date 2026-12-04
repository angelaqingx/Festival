import * as v from "valibot";
import type { FestivalClassConfiguration } from "./organization.js";
import { nonEmptyText } from "./schema-utils.js";
import type { Room } from "./tenant.js";

export interface DailyRoomAssignmentDto {
	date: string;
	roomId: string;
	adjudicatorId: string;
	classIds: string[];
}

export interface SchedulingAdjudicatorDto {
	id: string;
	name: string;
	qualifiedClassIds: string[];
}

export interface DailyRoomAssignmentsResponse {
	dates: string[];
	rooms: Pick<Room, "id" | "name" | "pianoConfigurations">[];
	classes: Array<
		Pick<
			FestivalClassConfiguration,
			"id" | "displayName" | "divisionId" | "classSubtypeId"
		> & { divisionName?: string; classSubtypeName?: string }
	>;
	adjudicators: SchedulingAdjudicatorDto[];
	assignments: DailyRoomAssignmentDto[];
}

const ClassIdsSchema = v.pipe(
	v.array(nonEmptyText("Class ID")),
	v.minLength(1, "Select at least one class."),
	v.check(
		(ids) => new Set(ids).size === ids.length,
		"Select each class only once.",
	),
);

export const SaveSchedulingAdjudicatorInputSchema = v.strictObject({
	name: nonEmptyText("Adjudicator name", 100),
	qualifiedClassIds: ClassIdsSchema,
});

export type SaveSchedulingAdjudicatorInput = v.InferOutput<
	typeof SaveSchedulingAdjudicatorInputSchema
>;

export const SaveDailyRoomAssignmentInputSchema = v.strictObject({
	adjudicatorId: nonEmptyText("Adjudicator ID"),
	classIds: ClassIdsSchema,
});

export type SaveDailyRoomAssignmentInput = v.InferOutput<
	typeof SaveDailyRoomAssignmentInputSchema
>;
