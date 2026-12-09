import { afterEach, describe, expect, it } from "bun:test";
import type { AdminCustomerChildItem } from "@festival/common";
import { createRoot } from "solid-js";
import {
	buildOrgAdminCustomerPerformersPath,
	isOrganizationPageRoute,
	parseRoute,
} from "../src/lib/routes.js";
import {
	createAdminCustomerPerformersController,
	formatDate,
	formatPerformerBlockerBadges,
} from "../src/pages/adminCustomerPerformersController.js";

const read = (path: string) => Bun.file(new URL(path, import.meta.url)).text();

const originalFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = originalFetch;
});

function makeChild(
	overrides: Partial<AdminCustomerChildItem> = {},
): AdminCustomerChildItem {
	return {
		id: "child-1",
		displayName: "Ada Lovelace",
		createdAt: "2026-01-15T10:00:00.000Z",
		archivedAt: null,
		activeWaitlistCount: 0,
		pendingCheckoutCount: 0,
		canArchive: true,
		...overrides,
	};
}

function makeCustomer(
	customerId: string,
	name = "Parent",
	email: string | null = null,
) {
	return { customerId, name, email, phone: null };
}

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function runWithController(
	fn: (
		ctrl: ReturnType<typeof createAdminCustomerPerformersController>,
	) => Promise<void>,
): Promise<void> {
	return new Promise<void>((resolve, reject) =>
		createRoot((dispose) => {
			const ctrl = createAdminCustomerPerformersController({
				slug: () => "pafe",
				getIdToken: () => "admin-tok",
			});
			void fn(ctrl).then(
				() => {
					dispose();
					resolve();
				},
				(err) => {
					dispose();
					reject(err);
				},
			);
		}),
	);
}

describe("admin customer performers route helpers", () => {
	it("parses and builds admin customer performers route", () => {
		expect(parseRoute("/org/pafe/admin/customers/performers")).toEqual({
			kind: "org-admin-customer-performers",
			slug: "pafe",
		});
		expect(parseRoute("/org/pafe/admin/customers/performers/")).toEqual({
			kind: "org-admin-customer-performers",
			slug: "pafe",
		});
		expect(buildOrgAdminCustomerPerformersPath("pafe")).toBe(
			"/org/pafe/admin/customers/performers",
		);
		expect(
			isOrganizationPageRoute({
				kind: "org-admin-customer-performers",
				slug: "pafe",
			}),
		).toBe(false);
	});
});

describe("admin customer performers UI wiring", () => {
	it("wires Customer Performers card in AdminHomePage and mounts page in AdminRoutes", async () => {
		const homePage = await read("../src/pages/AdminHomePage.tsx");
		expect(homePage).toContain("buildOrgAdminCustomerPerformersPath");
		expect(homePage).toContain("Customer Performers");

		const adminRoutes = await read("../src/app/AdminRoutes.tsx");
		expect(adminRoutes).toContain('path="/admin/customers/performers"');
		expect(adminRoutes).toContain("<Pages.AdminCustomerPerformersPage");

		const lazyPages = await read("../src/app/lazyPages.ts");
		expect(lazyPages).toContain(
			'"org-admin-customer-performers": AdminCustomerPerformersPage',
		);

		const page = await read("../src/pages/AdminCustomerPerformersPage.tsx");
		expect(page).toContain("AccessDeniedPanel");
		expect(page).toContain("Active Performers");
		expect(page).toContain("Archived Performers");
		expect(page).toContain("Confirm Archive");
		expect(page).toContain("Restore");
		expect(page).toMatch(/Registration and order history stays\s+available\./);
		expect(page).toContain('class="listing-table admin-performer-table"');
		expect(page).toContain("aria-colspan={4}");
		expect(page).toContain("HelpTooltip");
		expect(page).toMatch(/aria-label=\{`Archive \$\{child\.displayName\}`\}/);
		expect(page).toMatch(/aria-label=\{`Restore \$\{child\.displayName\}`\}/);
		expect(page).toContain(
			"Archive is available after active waitlist entries and pending checkouts clear.",
		);
		expect(page).toContain(
			"const isActionBusy = () => controller.actionChildId() !== null",
		);
		expect(page.split("\n").length).toBeLessThan(400);
	});
});

describe("formatPerformerBlockerBadges and formatDate", () => {
	it("formats singular and plural waitlist and pending checkout badges", () => {
		expect(
			formatPerformerBlockerBadges({
				activeWaitlistCount: 0,
				pendingCheckoutCount: 0,
			}),
		).toEqual([]);
		expect(
			formatPerformerBlockerBadges({
				activeWaitlistCount: 1,
				pendingCheckoutCount: 1,
			}),
		).toEqual(["1 active waitlist entry", "1 pending checkout"]);
		expect(
			formatPerformerBlockerBadges({
				activeWaitlistCount: 2,
				pendingCheckoutCount: 3,
			}),
		).toEqual(["2 active waitlist entries", "3 pending checkouts"]);
	});

	it("formats valid dates, null dates, and falls back to raw input for invalid dates", () => {
		expect(formatDate(null)).toBe("—");
		expect(formatDate("not-a-date")).toBe("not-a-date");
		expect(formatDate("2026-01-15T10:00:00.000Z")).toBe(
			new Date("2026-01-15T10:00:00.000Z").toLocaleDateString(),
		);
	});
});

describe("createAdminCustomerPerformersController", () => {
	it("searches customers, loads children, archives with confirmation, and clears prior selection on new search", async () => {
		const requests: { url: string; method: string; auth: string | null }[] = [];
		const activeChild = makeChild({ id: "child-1", displayName: "Ada" });
		const archivedChild = makeChild({
			id: "child-2",
			displayName: "Charles",
			archivedAt: "2026-02-01T00:00:00.000Z",
		});

		globalThis.fetch = (async (
			input: RequestInfo | URL,
			init?: RequestInit,
		) => {
			const url = typeof input === "string" ? input : input.toString();
			const method = init?.method ?? "GET";
			requests.push({
				url,
				method,
				auth: new Headers(init?.headers).get("Authorization"),
			});

			if (url.includes("/admin/customers?query=")) {
				return jsonResponse({
					customers: [
						{
							customerId: "cust-1",
							name: "Parent One",
							email: "parent@example.com",
							phone: null,
						},
					],
				});
			}
			if (url.endsWith("/admin/customers/cust-1/children")) {
				return jsonResponse({
					customer: {
						customerId: "cust-1",
						name: "Parent One",
						email: "parent@example.com",
					},
					children: [activeChild, archivedChild],
				});
			}
			if (url.endsWith("/admin/customers/cust-1/children/child-1/archive")) {
				return jsonResponse({
					child: {
						...activeChild,
						archivedAt: "2026-03-01T00:00:00.000Z",
					},
				});
			}
			return new Response("Not found", { status: 404 });
		}) as typeof fetch;

		await runWithController(async (ctrl) => {
			ctrl.setSearchQuery("parent@example.com");
			await ctrl.searchCustomers();
			expect(ctrl.searchResults()).toHaveLength(1);

			const customer = ctrl.searchResults()[0];
			if (!customer) throw new Error("expected customer");
			await ctrl.selectCustomer(customer);
			expect(ctrl.activePerformers().map((c) => c.id)).toEqual(["child-1"]);
			expect(ctrl.archivedPerformers().map((c) => c.id)).toEqual(["child-2"]);

			ctrl.requestArchiveConfirmation(activeChild);
			expect(ctrl.confirmArchiveChildId()).toBe("child-1");

			await ctrl.confirmArchive("child-1");
			expect(ctrl.confirmArchiveChildId()).toBeNull();
			expect(ctrl.activePerformers()).toHaveLength(0);
			expect(ctrl.archivedPerformers().map((c) => c.id)).toEqual([
				"child-1",
				"child-2",
			]);
			expect(ctrl.feedbackMessage()).toBe('Archived "Ada".');
			expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
				"GET /api/organizations/pafe/admin/customers?query=parent%40example.com",
				"GET /api/organizations/pafe/admin/customers/cust-1/children",
				"POST /api/organizations/pafe/admin/customers/cust-1/children/child-1/archive",
			]);
			expect(requests.every((r) => r.auth === "Bearer admin-tok")).toBe(true);

			// Starting a new search clears prior selected customer and children.
			ctrl.setSearchQuery("other@example.com");
			await ctrl.searchCustomers();
			expect(ctrl.selectedCustomer()).toBeNull();
			expect(ctrl.children()).toEqual([]);
		});
	});

	it("clears children and confirmArchiveChildId when switching customers even if Customer B load fails", async () => {
		const childA = makeChild({ id: "child-a", displayName: "Alpha" });

		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/admin/customers/cust-a/children")) {
				return jsonResponse({
					customer: { customerId: "cust-a", name: "Cust A", email: null },
					children: [childA],
				});
			}
			if (url.endsWith("/admin/customers/cust-b/children")) {
				return jsonResponse({ error: "Customer lookup failed" }, 500);
			}
			return new Response("Not found", { status: 404 });
		}) as typeof fetch;

		await runWithController(async (ctrl) => {
			await ctrl.selectCustomer(makeCustomer("cust-a", "Cust A"));
			ctrl.requestArchiveConfirmation(childA);
			expect(ctrl.children()).toHaveLength(1);
			expect(ctrl.confirmArchiveChildId()).toBe("child-a");

			await ctrl.selectCustomer(makeCustomer("cust-b", "Cust B"));
			expect(ctrl.selectedCustomer()?.customerId).toBe("cust-b");
			expect(ctrl.children()).toEqual([]);
			expect(ctrl.confirmArchiveChildId()).toBeNull();
			expect(ctrl.errorMessage()).toBe("Customer lookup failed");
		});
	});

	it("ignores stale out-of-order loadCustomerChildren response after switching customers", async () => {
		const childA = makeChild({ id: "child-a", displayName: "Alpha" });
		const childB = makeChild({ id: "child-b", displayName: "Beta" });
		const pendingA = deferred<Response>();
		const pendingB = deferred<Response>();

		globalThis.fetch = ((input: RequestInfo | URL) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/admin/customers/cust-a/children")) {
				return pendingA.promise;
			}
			if (url.endsWith("/admin/customers/cust-b/children")) {
				return pendingB.promise;
			}
			return Promise.resolve(new Response("Not found", { status: 404 }));
		}) as typeof fetch;

		await runWithController(async (ctrl) => {
			const loadA = ctrl.selectCustomer(makeCustomer("cust-a", "Cust A"));
			const loadB = ctrl.selectCustomer(makeCustomer("cust-b", "Cust B"));

			// Resolve B first, then resolve stale A.
			pendingB.resolve(
				jsonResponse({
					customer: { customerId: "cust-b", name: "Cust B", email: null },
					children: [childB],
				}),
			);
			await loadB;
			expect(ctrl.children().map((c) => c.id)).toEqual(["child-b"]);
			expect(ctrl.isLoadingChildren()).toBe(false);

			pendingA.resolve(
				jsonResponse({
					customer: { customerId: "cust-a", name: "Cust A", email: null },
					children: [childA],
				}),
			);
			await loadA;
			expect(ctrl.selectedCustomer()?.customerId).toBe("cust-b");
			expect(ctrl.children().map((c) => c.id)).toEqual(["child-b"]);
		});
	});

	it("surfaces backend 409 error on archive and prevents archiving when canArchive is false", async () => {
		let archiveCalls = 0;
		const activeChild = makeChild({ id: "child-1", displayName: "Ada" });
		const blockedChild = makeChild({
			id: "child-blocked",
			displayName: "Blocked Performer",
			activeWaitlistCount: 1,
			pendingCheckoutCount: 1,
			canArchive: false,
		});

		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/children")) {
				return jsonResponse({
					customer: { customerId: "cust-1", name: "Parent", email: null },
					children: [activeChild, blockedChild],
				});
			}
			if (url.includes("/archive")) {
				archiveCalls += 1;
				return jsonResponse(
					{ error: "Performer has an active pending checkout." },
					409,
				);
			}
			return new Response("Not found", { status: 404 });
		}) as typeof fetch;

		await runWithController(async (ctrl) => {
			await ctrl.selectCustomer(makeCustomer("cust-1"));

			ctrl.requestArchiveConfirmation(blockedChild);
			expect(ctrl.confirmArchiveChildId()).toBeNull();
			await ctrl.confirmArchive("child-blocked");
			expect(archiveCalls).toBe(0);

			ctrl.requestArchiveConfirmation(activeChild);
			await ctrl.confirmArchive("child-1");
			expect(archiveCalls).toBe(1);
			expect(ctrl.errorMessage()).toBe(
				"Performer has an active pending checkout.",
			);
			expect(ctrl.activePerformers().map((c) => c.id)).toEqual([
				"child-1",
				"child-blocked",
			]);
		});
	});

	it("restores archived child and surfaces 409 duplicate-name error cleanly", async () => {
		const archivedChild = makeChild({
			id: "child-2",
			displayName: "Ada Lovelace",
			archivedAt: "2026-02-01T00:00:00.000Z",
		});
		let shouldConflict = true;

		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/children")) {
				return jsonResponse({
					customer: { customerId: "cust-1", name: "Parent", email: null },
					children: [archivedChild],
				});
			}
			if (url.endsWith("/children/child-2/unarchive")) {
				if (shouldConflict) {
					return jsonResponse(
						{ error: "An active performer with this name already exists." },
						409,
					);
				}
				return jsonResponse({
					child: { ...archivedChild, archivedAt: null },
				});
			}
			return new Response("Not found", { status: 404 });
		}) as typeof fetch;

		await runWithController(async (ctrl) => {
			await ctrl.selectCustomer(makeCustomer("cust-1"));

			await ctrl.restoreChild("child-2");
			expect(ctrl.errorMessage()).toBe(
				"An active performer with this name already exists.",
			);
			expect(ctrl.archivedPerformers()).toHaveLength(1);
			expect(ctrl.activePerformers()).toHaveLength(0);

			shouldConflict = false;
			await ctrl.restoreChild("child-2");
			expect(ctrl.errorMessage()).toBeNull();
			expect(ctrl.feedbackMessage()).toBe('Restored "Ada Lovelace".');
			expect(ctrl.activePerformers().map((c) => c.id)).toEqual(["child-2"]);
			expect(ctrl.archivedPerformers()).toHaveLength(0);
		});
	});

	it("prevents concurrent mutations, searches, and customer loads while an action is pending", async () => {
		const activeChild = makeChild({ id: "child-1", displayName: "Ada" });
		const archivedChild = makeChild({
			id: "child-2",
			displayName: "Charles",
			archivedAt: "2026-02-01T00:00:00.000Z",
		});
		const archivePending = deferred<Response>();
		const restorePending = deferred<Response>();
		let archiveCount = 0;
		let restoreCount = 0;
		let listCount = 0;
		let searchCount = 0;

		globalThis.fetch = ((input: RequestInfo | URL) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/children")) {
				listCount += 1;
				return Promise.resolve(
					jsonResponse({
						customer: { customerId: "cust-1", name: "Parent", email: null },
						children: [activeChild, archivedChild],
					}),
				);
			}
			if (url.endsWith("/children/child-1/archive")) {
				archiveCount += 1;
				return archivePending.promise;
			}
			if (url.endsWith("/children/child-2/unarchive")) {
				restoreCount += 1;
				return restorePending.promise;
			}
			if (url.includes("/admin/customers?query=")) {
				searchCount += 1;
				return Promise.resolve(jsonResponse({ customers: [] }));
			}
			return Promise.resolve(new Response("Not found", { status: 404 }));
		}) as typeof fetch;

		await runWithController(async (ctrl) => {
			await ctrl.selectCustomer(makeCustomer("cust-1"));

			const firstArchive = ctrl.confirmArchive("child-1");
			expect(ctrl.actionChildId()).toBe("child-1");

			await ctrl.confirmArchive("child-1");
			await ctrl.restoreChild("child-2");
			expect(archiveCount).toBe(1);
			expect(restoreCount).toBe(0);

			const attemptReload = async () => {
				ctrl.setSearchQuery("another parent");
				await ctrl.searchCustomers();
				await ctrl.selectCustomer(makeCustomer("cust-2"));
				await ctrl.loadCustomerChildren("cust-1");
				expect(ctrl.selectedCustomer()?.customerId).toBe("cust-1");
				expect(listCount).toBe(1);
				expect(searchCount).toBe(0);
			};
			await attemptReload();

			archivePending.resolve(
				jsonResponse({
					child: { ...activeChild, archivedAt: "2026-03-01T00:00:00.000Z" },
				}),
			);
			await firstArchive;
			expect(ctrl.actionChildId()).toBeNull();
			expect(ctrl.archivedPerformers()).toHaveLength(2);

			const firstRestore = ctrl.restoreChild("child-2");
			expect(ctrl.actionChildId()).toBe("child-2");
			await attemptReload();
			restorePending.resolve(
				jsonResponse({ child: { ...archivedChild, archivedAt: null } }),
			);
			await firstRestore;
			expect(ctrl.activePerformers().map((child) => child.id)).toEqual([
				"child-2",
			]);
			await ctrl.searchCustomers();
			expect(searchCount).toBe(1);
			expect(ctrl.selectedCustomer()).toBeNull();
		});
	});
});
