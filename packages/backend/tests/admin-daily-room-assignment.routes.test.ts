import { expect, it } from "bun:test";
import type {
	DailyRoomAssignmentsResponse,
	SchedulingAdjudicatorDto,
} from "@festival/common";
import type { AuthVerifier } from "../src/auth/types.js";
import { InMemoryOrganizationRepository } from "../src/repo/in-memory-organization-repository.js";
import type { OrganizationRepository } from "../src/repo/organization-repository.js";
import { PostgresOrganizationRepository } from "../src/repo/postgres-organization-repository.js";
import { PostgresRoomRepository } from "../src/rooms/postgres-room-repository.js";
import {
	InMemoryRoomRepository,
	type RoomRepository,
} from "../src/rooms/room-repository.js";
import { buildAdminDailyRoomAssignmentRoutes } from "../src/routes/admin-org/admin-daily-room-assignment.routes.js";
import type { DailyRoomAssignmentRepository } from "../src/scheduling/daily-room-assignment-repository.js";
import { PostgresDailyRoomAssignmentRepository } from "../src/scheduling/postgres-daily-room-assignment-repository.js";
import { OrganizationService } from "../src/services/organization-service.js";
import { currentPostgresFixture } from "./postgres-test-fixture.js";

const postgresSchema = currentPostgresFixture("room_assignments");
const integrationIt = process.env.POSTGRES_INTEGRATION_URL ? it : it.skip;
const authVerifier: AuthVerifier = {
	async verify(token) {
		return { uid: token, email: `${token}@example.com`, displayName: token };
	},
};

async function setup(
	repository: OrganizationRepository,
	rooms: RoomRepository,
) {
	const organization = await repository.createOrganization({
		name: "Festival",
		slug: "festival",
	});
	const admin = await repository.upsertUser({
		uid: "admin",
		email: "admin@example.com",
		displayName: "Admin",
	});
	await repository.createMembership({
		organizationId: organization.id,
		userId: admin.id,
		role: "Admin",
		origin: "creator",
	});
	const festival = await repository.createFestival({
		id: "festival-2027",
		organizationId: organization.id,
		code: "2027",
		shortName: "2027",
		name: "Festival 2027",
		startDate: "2027-03-31",
		endDate: "2027-04-02",
	});
	const scope = { organizationId: organization.id, festivalId: festival.id };
	const division = await repository.createDivision({
		organizationId: organization.id,
		displayName: "Piano",
		normalizedName: "piano",
	});
	const subtype = await repository.createRegistrationCatalogValue({
		organizationId: organization.id,
		kind: "class_subtype",
		displayName: "Solo",
		normalizedName: "solo",
	});
	const [firstRoom, secondRoom] = await Promise.all([
		rooms.createRoom({ ...scope, name: "Hall A", pianoConfigurations: [] }),
		rooms.createRoom({ ...scope, name: "Hall B", pianoConfigurations: [] }),
	]);
	const classes = await Promise.all(
		[1, 2].map((number) =>
			repository.createFestivalClassConfiguration({
				...scope,
				displayName: `Piano Solo ${number}`,
				classSubtypeId: subtype.id,
				divisionId: division.id,
				minimumAge: 8,
				maximumAge: 18,
				price: "50.00",
				maximumPerformancePieces: 2,
				performanceMinutes: 10,
				capacity: 20,
				isActive: true,
				shopifyProductGid: `gid://shopify/Product/${number}`,
				shopifyVariantGid: `gid://shopify/ProductVariant/${number}`,
			}),
		),
	);
	const base =
		"/organizations/festival/admin/festivals/2027/daily-room-assignments";
	function requests(assignments?: DailyRoomAssignmentRepository) {
		const app = buildAdminDailyRoomAssignmentRoutes({
			authVerifier,
			organizationService: new OrganizationService(
				repository,
				undefined,
				undefined,
				rooms,
				undefined,
				assignments,
			),
		});
		return (path = "", method = "GET", body?: unknown, token = "admin") =>
			app.request(base + path, {
				method,
				headers: {
					Authorization: `Bearer ${token}`,
					"Content-Type": "application/json",
				},
				body: body === undefined ? undefined : JSON.stringify(body),
			});
	}
	return { requests, firstRoom, secondRoom, classes };
}

it("manages festival room-days using authoritative dates, rooms and class qualifications", async () => {
	const { requests, firstRoom, secondRoom, classes } = await setup(
		new InMemoryOrganizationRepository(),
		new InMemoryRoomRepository(),
	);
	const request = requests();
	expect((await request("", "GET", undefined, "outsider")).status).toBe(403);
	const initial: DailyRoomAssignmentsResponse = await (await request()).json();
	expect(initial.dates).toEqual(["2027-03-31", "2027-04-01", "2027-04-02"]);
	expect(initial.rooms.map(({ id }) => id)).toEqual(
		expect.arrayContaining([firstRoom.id, secondRoom.id]),
	);
	const create = await request("/adjudicators", "POST", {
		name: "Judge A",
		qualifiedClassIds: [classes[0].id],
	});
	expect(create.status).toBe(201);
	const adjudicator: SchedulingAdjudicatorDto = await create.json();
	const assignment = {
		adjudicatorId: adjudicator.id,
		classIds: [classes[0].id],
	};
	const cell = `/2027-03-31/${firstRoom.id}`;
	expect(
		(await request(`/2027-03-30/${firstRoom.id}`, "PUT", assignment)).status,
	).toBe(400);
	expect(
		(await request("/2027-03-31/unknown-room", "PUT", assignment)).status,
	).toBe(404);
	expect(
		(await request(cell, "PUT", { ...assignment, classIds: [classes[1].id] }))
			.status,
	).toBe(400);
	expect((await request(cell, "PUT", assignment)).status).toBe(200);
	expect((await request(cell, "PUT", assignment)).status).toBe(200);
	expect(
		(await request(`/2027-03-31/${secondRoom.id}`, "PUT", assignment)).status,
	).toBe(409);
	expect(
		(await request(`/2027-04-01/${secondRoom.id}`, "PUT", assignment)).status,
	).toBe(200);
	expect(
		(
			await request(`/adjudicators/${adjudicator.id}`, "PUT", {
				name: "Judge A",
				qualifiedClassIds: [classes[1].id],
			})
		).status,
	).toBe(409);
	expect(await (await request(cell, "DELETE")).json()).toEqual({
		deleted: true,
	});
	expect(await (await request(cell, "DELETE")).json()).toEqual({
		deleted: false,
	});
	const after: DailyRoomAssignmentsResponse = await (await request()).json();
	expect(after.assignments).toEqual([
		{ ...assignment, roomId: secondRoom.id, date: "2027-04-01" },
	]);
});

integrationIt(
	"persists room-days and rejects concurrent double-booking in PostgreSQL",
	async () => {
		const schema = await postgresSchema();
		const { requests, firstRoom, secondRoom, classes } = await setup(
			new PostgresOrganizationRepository(schema),
			new PostgresRoomRepository(schema),
		);
		const request = requests(new PostgresDailyRoomAssignmentRepository(schema));
		const create = await request("/adjudicators", "POST", {
			name: "Judge A",
			qualifiedClassIds: [classes[0].id],
		});
		expect(create.status).toBe(201);
		const adjudicator: SchedulingAdjudicatorDto = await create.json();
		const assignment = {
			adjudicatorId: adjudicator.id,
			classIds: [classes[0].id],
		};
		const saves = await Promise.all(
			[firstRoom.id, secondRoom.id].map((id) =>
				request(`/2027-03-31/${id}`, "PUT", assignment),
			),
		);
		expect(saves.map(({ status }) => status).sort()).toEqual([200, 409]);
		const freshRequest = requests(
			new PostgresDailyRoomAssignmentRepository(schema),
		);
		const after: DailyRoomAssignmentsResponse = await (
			await freshRequest()
		).json();
		expect(after.adjudicators).toEqual([adjudicator]);
		expect(after.assignments).toHaveLength(1);
		expect(after.assignments[0]).toMatchObject({
			...assignment,
			date: "2027-03-31",
		});
	},
);
