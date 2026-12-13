import { afterEach, describe, expect, it } from "bun:test";
import type { User } from "firebase/auth";
import { batch, createComponent, createSignal } from "solid-js";
import {
	allEls,
	apiMocks,
	dom,
	fakeUser,
	flush,
	installBrowserStubs,
	makeController,
	mountInBoundary,
	resetHarness,
	textOf,
} from "./helpers/solidUniversalHarness.js";

afterEach(() => {
	resetHarness();
});

describe("Admin pages cold-load auth hydration", () => {
	it("MusicReviewPage waits for firebaseUser and isAdminMember before calling listRepertoireReviewQueue with idToken", async () => {
		installBrowserStubs("/organizations/pafe/admin/music-review");
		const MusicReviewPage = await dom(
			"pages/MusicReviewPage.tsx",
			"MusicReviewPage",
		);

		const queueCalls: Array<{
			slug: string;
			filter?: unknown;
			idToken?: string;
		}> = [];
		apiMocks.listRepertoireReviewQueue = async (
			slug: string,
			filter?: unknown,
			idToken?: string,
		) => {
			queueCalls.push({ slug, filter, idToken });
			return {
				items: [
					{
						id: "rev-1",
						organizationId: "org-1",
						registrationId: "reg-1",
						participantName: "Clara Schumann",
						rawComposer: "Robert Schumann",
						rawTitle: "Kinderszenen Op. 15",
						status: "pending",
						isFlagged: false,
						createdAt: "2026-10-01T12:00:00.000Z",
						updatedAt: "2026-10-01T12:00:00.000Z",
					},
				],
				summary: {
					total: 1,
					pending: 1,
					inReview: 0,
					reviewed: 0,
					flagged: 0,
					approved: 0,
				},
			};
		};

		const [user, setUser] = createSignal<User | null>(null);
		const [isAdmin, setIsAdmin] = createSignal(false);
		const app = {
			...makeController({ kind: "org-music-review", slug: "pafe" }, user),
			isAdminMember: isAdmin,
		};

		const { root, boundaryErrors, dispose } = mountInBoundary(() =>
			createComponent(MusicReviewPage, { app, slug: "pafe" }),
		);

		try {
			await flush();
			expect(boundaryErrors).toHaveLength(0);
			expect(queueCalls).toHaveLength(0);

			batch(() => {
				setUser(fakeUser("admin-1", "admin@example.com", "music-token"));
				setIsAdmin(true);
			});
			await flush();

			expect(queueCalls).toHaveLength(1);
			expect(queueCalls[0]).toEqual({
				slug: "pafe",
				filter: { sync: true },
				idToken: "music-token",
			});
			expect(textOf(root)).toContain("Kinderszenen Op. 15");
		} finally {
			dispose();
		}
	});

	it("CommunicationTemplatesPage waits for firebaseUser and isAdminMember before calling listCommunicationTemplates and listCommunicationLogs with idToken", async () => {
		installBrowserStubs("/organizations/pafe/admin/communications");
		const CommunicationTemplatesPage = await dom(
			"pages/CommunicationTemplatesPage.tsx",
			"CommunicationTemplatesPage",
		);

		const templateCalls: Array<{
			slug: string;
			filters?: unknown;
			idToken?: string;
		}> = [];
		const logCalls: Array<{
			slug: string;
			filters?: unknown;
			idToken?: string;
		}> = [];

		apiMocks.listCommunicationTemplates = async (
			slug: string,
			filters?: unknown,
			idToken?: string,
		) => {
			templateCalls.push({ slug, filters, idToken });
			return [
				{
					id: "tpl-1",
					organizationId: "org-1",
					templateKey: "registration.confirmed",
					channel: "email",
					subject: "Registration Confirmation",
					body: "Hello {{name}}",
					variables: ["name"],
					isActive: true,
					createdAt: "2026-10-01T12:00:00.000Z",
					updatedAt: "2026-10-01T12:00:00.000Z",
				},
			];
		};

		apiMocks.listCommunicationLogs = async (
			slug: string,
			filters?: unknown,
			idToken?: string,
		) => {
			logCalls.push({ slug, filters, idToken });
			return [
				{
					id: "log-1",
					organizationId: "org-1",
					templateId: "tpl-1",
					channel: "email",
					provider: "sendgrid",
					status: "delivered",
					attempts: 1,
					createdAt: "2026-10-01T12:05:00.000Z",
				},
			];
		};

		const [user, setUser] = createSignal<User | null>(null);
		const [isAdmin, setIsAdmin] = createSignal(false);
		const app = {
			...makeController({ kind: "org-communications", slug: "pafe" }, user),
			isAdminMember: isAdmin,
		};

		const { root, boundaryErrors, dispose } = mountInBoundary(() =>
			createComponent(CommunicationTemplatesPage, { app, slug: "pafe" }),
		);

		try {
			await flush();
			expect(boundaryErrors).toHaveLength(0);
			expect(templateCalls).toHaveLength(0);
			expect(logCalls).toHaveLength(0);

			batch(() => {
				setUser(fakeUser("admin-1", "admin@example.com", "comm-token"));
				setIsAdmin(true);
			});
			await flush();

			expect(templateCalls).toHaveLength(1);
			expect(templateCalls[0]).toEqual({
				slug: "pafe",
				filters: { channel: undefined, isActive: undefined },
				idToken: "comm-token",
			});
			expect(textOf(root)).toContain("Registration Confirmation");

			const logsTabButton = allEls(root).find(
				(el) => el.tag === "button" && textOf(el).trim() === "Delivery Logs",
			);
			expect(logsTabButton).toBeDefined();
			(logsTabButton?.props.onClick as (() => void) | undefined)?.();
			await flush();

			expect(logCalls).toHaveLength(1);
			expect(logCalls[0]).toEqual({
				slug: "pafe",
				filters: { channel: undefined, status: undefined },
				idToken: "comm-token",
			});
			expect(textOf(root)).toContain("sendgrid");
		} finally {
			dispose();
		}
	});

	it("AdminMembershipProductsPage loads accompanist policy once firebaseUser and isAdminMember hydrate on cold load", async () => {
		installBrowserStubs("/org/pafe/admin/memberships");
		const AdminMembershipProductsPage = await dom(
			"pages/AdminMembershipProductsPage.tsx",
			"AdminMembershipProductsPage",
		);
		const TeacherDirectoryProvider = await dom(
			"domains/directory/TeacherDirectoryContext.tsx",
			"TeacherDirectoryProvider",
		);
		const AdminCommerceProvider = await dom(
			"domains/admin-commerce/AdminCommerceContext.tsx",
			"AdminCommerceProvider",
		);

		const policyCalls: Array<{ idToken: string; slug: string }> = [];
		apiMocks.getAdminAccompanistPolicy = async (
			idToken: string,
			slug: string,
		) => {
			policyCalls.push({ idToken, slug });
			return { policy: { policy: "one_to_two" } };
		};

		const [user, setUser] = createSignal<User | null>(null);
		const [isAdmin, setIsAdmin] = createSignal(false);
		const app = {
			...makeController({ kind: "org-admin-memberships", slug: "pafe" }, user),
			isAdminMember: isAdmin,
		};

		const { boundaryErrors, dispose } = mountInBoundary(() =>
			createComponent(AdminCommerceProvider, {
				slug: "pafe",
				get children() {
					return createComponent(TeacherDirectoryProvider, {
						slug: "pafe",
						get children() {
							return createComponent(AdminMembershipProductsPage, { app });
						},
					});
				},
			}),
		);

		try {
			await flush();
			expect(boundaryErrors).toHaveLength(0);
			expect(policyCalls).toHaveLength(0);

			batch(() => {
				setUser(fakeUser("admin-1", "admin@example.com", "membership-token"));
				setIsAdmin(true);
			});
			await flush();

			expect(policyCalls).toHaveLength(1);
			expect(policyCalls[0]).toEqual({
				idToken: "membership-token",
				slug: "pafe",
			});
		} finally {
			dispose();
		}
	});
});
