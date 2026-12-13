import { describe, expect, it } from "bun:test";
import { Hono } from "hono";
import type { AuthVerifier } from "../src/auth/types.js";
import type { CustomerAccountService } from "../src/customer/customer-account-service.js";
import { AppError } from "../src/errors/app-error.js";
import { InMemoryOrganizationRepository } from "../src/repo/in-memory-organization-repository.js";
import { buildAdminCustomerChildrenRoutes } from "../src/routes/admin-shopify/admin-customer-children.routes.js";

async function setupRouteFixture(
	serviceOverrides?: Partial<CustomerAccountService>,
) {
	const repository = new InMemoryOrganizationRepository();
	const org = await repository.createOrganization({
		name: "Spring Festival",
		slug: "spring-fest",
	});
	const adminUser = await repository.upsertUser({
		uid: "admin-1",
		email: "admin@example.com",
		displayName: "Admin",
	});
	const staffUser = await repository.upsertUser({
		uid: "staff-1",
		email: "staff@example.com",
		displayName: "Volunteer",
	});
	await repository.createMembership({
		organizationId: org.id,
		userId: adminUser.id,
		role: "Admin",
		origin: "creator",
	});
	await repository.createMembership({
		organizationId: org.id,
		userId: staffUser.id,
		role: "Read Only",
		origin: "invite",
	});

	const authVerifier: AuthVerifier = {
		verify: async (token: string) => {
			if (token === "admin-token") {
				return {
					uid: "admin-1",
					email: "admin@example.com",
					displayName: "Admin",
				};
			}
			if (token === "staff-token") {
				return {
					uid: "staff-1",
					email: "staff@example.com",
					displayName: "Volunteer",
				};
			}
			throw new AppError("Invalid token", 401);
		},
	};

	const calls: Array<{ method: string; args: unknown[] }> = [];
	const customerAccountService = {
		listAdminCustomerChildren: async (...args: unknown[]) => {
			calls.push({ method: "list", args });
			return {
				customer: {
					customerId: "cust_1",
					name: "Parent One",
					email: "parent@example.com",
				},
				children: [
					{
						id: "child_1",
						displayName: "Alice",
						createdAt: "2026-01-01T00:00:00.000Z",
						archivedAt: null,
						activeWaitlistCount: 0,
						pendingCheckoutCount: 0,
						canArchive: true,
					},
				],
			};
		},
		archiveAdminCustomerChild: async (...args: unknown[]) => {
			calls.push({ method: "archive", args });
			return {
				child: {
					id: "child_1",
					displayName: "Alice",
					createdAt: "2026-01-01T00:00:00.000Z",
					archivedAt: "2026-03-01T00:00:00.000Z",
					activeWaitlistCount: 0,
					pendingCheckoutCount: 0,
					canArchive: false,
				},
			};
		},
		unarchiveAdminCustomerChild: async (...args: unknown[]) => {
			calls.push({ method: "unarchive", args });
			return {
				child: {
					id: "child_1",
					displayName: "Alice",
					createdAt: "2026-01-01T00:00:00.000Z",
					archivedAt: null,
					activeWaitlistCount: 0,
					pendingCheckoutCount: 0,
					canArchive: true,
				},
			};
		},
		...serviceOverrides,
	} as unknown as CustomerAccountService;

	const app = new Hono().route(
		"/",
		buildAdminCustomerChildrenRoutes({
			authVerifier,
			repository,
			customerAccountService,
		}),
	);

	return { app, org, calls, authVerifier, repository };
}

describe("buildAdminCustomerChildrenRoutes", () => {
	it("enforces authentication and Admin role on all endpoints", async () => {
		const { app } = await setupRouteFixture();
		const paths = [
			["GET", "/organizations/spring-fest/admin/customers/cust_1/children"],
			[
				"POST",
				"/organizations/spring-fest/admin/customers/cust_1/children/child_1/archive",
			],
			[
				"POST",
				"/organizations/spring-fest/admin/customers/cust_1/children/child_1/unarchive",
			],
		] as const;

		for (const [method, path] of paths) {
			const unauth = await app.request(path, { method });
			expect(unauth.status).toBe(401);

			const nonAdmin = await app.request(path, {
				method,
				headers: { Authorization: "Bearer staff-token" },
			});
			expect(nonAdmin.status).toBe(403);
		}
	});

	it("handles GET list, POST archive, and POST unarchive for Admin", async () => {
		const { app, org, calls } = await setupRouteFixture();
		const headers = { Authorization: "Bearer admin-token" };

		const listRes = await app.request(
			"/organizations/spring-fest/admin/customers/cust_1/children",
			{ method: "GET", headers },
		);
		expect(listRes.status).toBe(200);
		expect((await listRes.json()).children).toHaveLength(1);

		const archiveRes = await app.request(
			"/organizations/spring-fest/admin/customers/cust_1/children/child_1/archive",
			{ method: "POST", headers },
		);
		expect(archiveRes.status).toBe(200);
		expect((await archiveRes.json()).child.archivedAt).toBe(
			"2026-03-01T00:00:00.000Z",
		);

		const unarchiveRes = await app.request(
			"/organizations/spring-fest/admin/customers/cust_1/children/child_1/unarchive",
			{ method: "POST", headers },
		);
		expect(unarchiveRes.status).toBe(200);
		expect((await unarchiveRes.json()).child.archivedAt).toBeNull();

		expect(calls).toEqual([
			{ method: "list", args: [org.id, "cust_1", "admin-1"] },
			{ method: "archive", args: [org.id, "cust_1", "child_1", "admin-1"] },
			{ method: "unarchive", args: [org.id, "cust_1", "child_1", "admin-1"] },
		]);
	});

	it("propagates 404 and 409 errors and returns 503 when service is missing", async () => {
		const { app, authVerifier, repository } = await setupRouteFixture({
			listAdminCustomerChildren: async () => {
				throw new AppError("Customer not found.", 404);
			},
			archiveAdminCustomerChild: async () => {
				throw new AppError(
					"Cannot archive performer profile because it has 1 active waitlist entry.",
					409,
				);
			},
			unarchiveAdminCustomerChild: async () => {
				throw new AppError(
					"An active child with this display name already exists.",
					409,
				);
			},
		});
		const headers = { Authorization: "Bearer admin-token" };

		expect(
			(
				await app.request(
					"/organizations/spring-fest/admin/customers/missing/children",
					{ method: "GET", headers },
				)
			).status,
		).toBe(404);
		expect(
			(
				await app.request(
					"/organizations/spring-fest/admin/customers/cust_1/children/child_1/archive",
					{ method: "POST", headers },
				)
			).status,
		).toBe(409);
		expect(
			(
				await app.request(
					"/organizations/spring-fest/admin/customers/cust_1/children/child_1/unarchive",
					{ method: "POST", headers },
				)
			).status,
		).toBe(409);

		const unavailableApp = new Hono().route(
			"/",
			buildAdminCustomerChildrenRoutes({ authVerifier, repository }),
		);
		expect(
			(
				await unavailableApp.request(
					"/organizations/spring-fest/admin/customers/cust_1/children",
					{ method: "GET", headers },
				)
			).status,
		).toBe(503);
	});
});
