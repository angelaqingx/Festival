import {
	evaluateSchedulingCapacity,
	type FestivalRecord,
	type SchedulingCapacityConfig,
	type SchedulingCapacityInput,
	type SchedulingCapacityResponse,
} from "@festival/common";
import type { ClassRegistrationService } from "../domains/class-registration/index.js";
import { AppError } from "../errors/app-error.js";
import type { DailyRoomAssignmentService } from "./daily-room-assignment-service.js";
import type {
	SaveSchedulingCapacityConfig,
	SchedulingCapacityConfigRepository,
} from "./scheduling-capacity-config-repository.js";

type CapacityResources = Omit<SchedulingCapacityInput, "config">;
export type SchedulingCapacityRegistrationReader = Pick<
	ClassRegistrationService,
	"listSchedulingEligibleRegistrations"
>;

function getConfigScope({ schedule, classes }: CapacityResources) {
	return {
		classIds: new Set(classes.map(({ id }) => id)),
		dates: new Set(schedule.dates),
		roomIds: new Set(schedule.rooms.map(({ id }) => id)),
	};
}

function removeOutdatedConfig(
	config: SchedulingCapacityConfig,
	resources: CapacityResources,
): SchedulingCapacityConfig {
	const { classIds, dates, roomIds } = getConfigScope(resources);
	return {
		classRules: config.classRules.filter(({ classId }) =>
			classIds.has(classId),
		),
		roomDays: config.roomDays
			.filter(({ date, roomId }) => dates.has(date) && roomIds.has(roomId))
			.map((roomDay) => ({
				...roomDay,
				verifications: roomDay.verifications.filter(({ classId }) =>
					classIds.has(classId),
				),
			})),
	};
}

function validateConfig(
	config: SchedulingCapacityConfig,
	resources: CapacityResources,
) {
	const { classIds, dates, roomIds } = getConfigScope(resources);
	if (config.classRules.some(({ classId }) => !classIds.has(classId))) {
		throw new AppError("Select classes from this festival.", 400);
	}
	for (const { date, roomId, verifications } of config.roomDays) {
		if (!dates.has(date) || !roomIds.has(roomId)) {
			throw new AppError("Select rooms and dates from this festival.", 400);
		}
		if (verifications.some(({ classId }) => !classIds.has(classId))) {
			throw new AppError(
				"Verify equipment for classes from this festival.",
				400,
			);
		}
	}
}

export class SchedulingCapacityService {
	constructor(
		private readonly dailyRooms: DailyRoomAssignmentService,
		private readonly registrations: SchedulingCapacityRegistrationReader,
		private readonly configRepository: SchedulingCapacityConfigRepository,
	) {}

	async getCapacity(
		organizationId: string,
		shortName: string,
	): Promise<SchedulingCapacityResponse> {
		const festival = await this.dailyRooms.requireFestival(
			organizationId,
			shortName,
		);
		const [resources, { revision, config }] = await Promise.all([
			this.loadResources(festival),
			this.configRepository.currentConfig({
				organizationId,
				festivalId: festival.id,
			}),
		]);
		const input = {
			...resources,
			config: removeOutdatedConfig(config, resources),
		};
		return { ...input, revision, review: evaluateSchedulingCapacity(input) };
	}

	async saveCapacity(
		organizationId: string,
		shortName: string,
		input: SaveSchedulingCapacityConfig,
	): Promise<SchedulingCapacityResponse> {
		const festival = await this.dailyRooms.requireFestival(
			organizationId,
			shortName,
		);
		const resources = await this.loadResources(festival);
		validateConfig(input.config, resources);
		const review = evaluateSchedulingCapacity({
			...resources,
			config: input.config,
		});
		const saved = await this.configRepository.saveConfig(
			{ organizationId, festivalId: festival.id },
			input,
		);
		return { ...resources, ...saved, review };
	}

	private async loadResources(
		festival: FestivalRecord,
	): Promise<CapacityResources> {
		const [{ schedule, classes }, registrations] = await Promise.all([
			this.dailyRooms.getScheduleWithCatalog(festival, true),
			this.registrations.listSchedulingEligibleRegistrations(
				festival.organizationId,
				festival.id,
			),
		]);
		const counts = new Map<string, number>();
		for (const { festivalClassId } of registrations) {
			counts.set(festivalClassId, (counts.get(festivalClassId) ?? 0) + 1);
		}
		return { schedule, classes, confirmedCounts: Object.fromEntries(counts) };
	}
}
