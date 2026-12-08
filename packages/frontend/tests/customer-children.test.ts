import { afterEach, describe, expect, it } from "bun:test";
import { createRoot } from "solid-js";
import type { CustomerChildDto } from "../src/lib/api.js";
import {
	childDisplayName,
	createChildAgeEditor,
	createChildNameEditor,
	mergeUpdatedChild,
} from "../src/pages/CustomerChildrenPage.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = originalFetch;
});

const jsonResponse = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});

describe("Customer children name entry", () => {
	it("stores the three name fields in the existing display-name format", () => {
		expect(childDisplayName(" Ada ", " Lovelace ", " Countess ")).toBe(
			'Ada Lovelace "Countess"',
		);
		expect(childDisplayName("Ada", "Lovelace", "   ")).toBe("Ada Lovelace");
	});

	it("uses labeled fields and standard form gutters", async () => {
		const page = await Bun.file("src/pages/CustomerChildrenPage.tsx").text();
		const styles = await Bun.file("src/styles.css").text();

		expect(page).toContain("First Name");
		expect(page).toContain("Family Name");
		expect(page).toContain("Nick Name");
		expect(page).toContain("customer-children-name-optional");
		expect(page).toContain("customer-child-status");
		expect(page).toContain("nameFieldsStacked");
		expect(page).toContain("customer-children-name-layout-toggle");
		expect(page).toContain("Show name fields one per row");
		expect(styles).toContain(".customer-children-form");
		expect(styles).toContain("gap: 0.85rem;");
		expect(styles).toContain(
			"grid-template-columns: repeat(3, minmax(0, 1fr));",
		);
		expect(styles).toContain("gap: 3px;");
		expect(styles).toContain("clip-path: polygon(0 50%, 100% 0, 100% 100%);");
		expect(styles).toContain("clip-path: polygon(50% 0, 100% 100%, 0 100%);");
	});

	it("exposes inline edit controls with performer aria-labels and no archive/restore controls", async () => {
		const page = await Bun.file("src/pages/CustomerChildrenPage.tsx").text();

		expect(page).toContain(`Edit name for \${child.displayName}`);
		expect(page).toContain(`Update age for \${child.displayName}`);
		expect(page).toContain("disabled={isEditorSaving()}");
		expect(page).toContain("mergeUpdatedChild");
		expect(page).toMatch(
			/Need to remove a duplicate performer\? Contact an administrator to\s+archive it\./,
		);
		const pageWithoutHelperNote = page.replace(
			/Need to remove a duplicate performer\? Contact an administrator to\s+archive it\./,
			"",
		);
		expect(pageWithoutHelperNote).not.toMatch(/\barchive\b/i);
		expect(page).not.toMatch(/\bunarchive\b/i);
		expect(page).not.toMatch(/\brestore\b/i);
	});
});

describe("Customer children inline editors", () => {
	const childA: CustomerChildDto = {
		id: "child-1",
		displayName: "Ada Lovelace",
		hasCurrentValidAgeSnapshot: true,
	};
	const childB: CustomerChildDto = {
		id: "child-2",
		displayName: "Grace Hopper",
		hasCurrentValidAgeSnapshot: true,
	};

	it("updates performer name via PATCH with CSRF token and no Bearer token, and preserves hasCurrentValidAgeSnapshot when omitted", async () => {
		let capturedUrl = "";
		let capturedInit: RequestInit | undefined;
		globalThis.fetch = (async (input, init) => {
			capturedUrl = String(input);
			capturedInit = init;
			return jsonResponse({
				child: { id: "child-1", displayName: "Ada Byron" },
			});
		}) as typeof fetch;

		let childrenList: CustomerChildDto[] = [childA, childB];

		await createRoot(async (dispose) => {
			try {
				const editor = createChildNameEditor({
					slug: () => "pafe",
					getCsrfToken: () => "csrf-123",
					onUpdated: (updated) => {
						childrenList = mergeUpdatedChild(childrenList, updated);
					},
				});

				editor.startEdit(childA);
				expect(editor.editingChildId()).toBe("child-1");
				expect(editor.draftName()).toBe("Ada Lovelace");

				editor.setDraftName("  Ada Byron  ");
				await editor.saveEdit();

				expect(capturedUrl).toBe(
					"/api/organizations/pafe/customer/children/child-1",
				);
				expect(capturedInit?.method).toBe("PATCH");
				expect(capturedInit?.credentials).toBe("include");
				const headers = capturedInit?.headers as Record<string, string>;
				expect(headers["X-CSRF-Token"]).toBe("csrf-123");
				expect(headers.Authorization).toBeUndefined();
				expect(JSON.parse(String(capturedInit?.body))).toEqual({
					displayName: "Ada Byron",
				});
				expect(editor.editingChildId()).toBe("");
				expect(editor.editError()).toBe("");
				expect(childrenList[0]).toEqual({
					id: "child-1",
					displayName: "Ada Byron",
					hasCurrentValidAgeSnapshot: true,
				});
			} finally {
				dispose();
			}
		});
	});

	it("surfaces 409 duplicate name error and clears status via onError", async () => {
		globalThis.fetch = (async () =>
			jsonResponse(
				{ error: "A performer with this name already exists." },
				409,
			)) as typeof fetch;

		let status = "Performer name updated.";

		await createRoot(async (dispose) => {
			try {
				const editor = createChildNameEditor({
					slug: () => "pafe",
					getCsrfToken: () => "csrf-123",
					onUpdated: () => {},
					onError: () => {
						status = "";
					},
				});

				editor.startEdit(childA);
				editor.setDraftName("Grace Hopper");
				await editor.saveEdit();

				expect(editor.editingChildId()).toBe("child-1");
				expect(editor.editError()).toBe(
					"A performer with this name already exists.",
				);
				expect(status).toBe("");
			} finally {
				dispose();
			}
		});
	});

	it("handles age edit happy path, empty validation, server error, and cancel", async () => {
		const calls: Array<{ url: string; body: string }> = [];
		let failNext = false;
		globalThis.fetch = (async (input, init) => {
			calls.push({ url: String(input), body: String(init?.body ?? "") });
			if (failNext) {
				return jsonResponse({ error: "Invalid birthday." }, 400);
			}
			return jsonResponse({ ok: true });
		}) as typeof fetch;

		let updatedCount = 0;

		await createRoot(async (dispose) => {
			try {
				const editor = createChildAgeEditor({
					slug: () => "pafe",
					getCsrfToken: () => "csrf-456",
					onUpdated: () => {
						updatedCount++;
					},
				});

				editor.startEdit(childA);
				await editor.saveEdit();
				expect(editor.editError()).toBe("Birthday is required.");
				expect(calls).toHaveLength(0);

				editor.setDraftBirthday("2015-05-01");
				failNext = true;
				await editor.saveEdit();
				expect(editor.editError()).toBe("Invalid birthday.");
				expect(editor.editingChildId()).toBe("child-1");

				failNext = false;
				await editor.saveEdit();
				expect(editor.editingChildId()).toBe("");
				expect(editor.editError()).toBe("");
				expect(updatedCount).toBe(1);
				expect(calls[1]?.url).toBe(
					"/api/organizations/pafe/customer/children/child-1/age-snapshot",
				);
				expect(JSON.parse(calls[1]?.body ?? "{}")).toEqual({
					birthday: "2015-05-01",
				});

				editor.startEdit(childB);
				editor.setDraftBirthday("2014-01-02");
				editor.cancelEdit();
				expect(editor.editingChildId()).toBe("");
				expect(editor.draftBirthday()).toBe("");
			} finally {
				dispose();
			}
		});
	});

	it("keeps name and age editors mutually exclusive and blocks startEdit while saving", async () => {
		let releaseSave!: () => void;
		const savePending = new Promise<void>((resolve) => {
			releaseSave = resolve;
		});
		globalThis.fetch = (async () => {
			await savePending;
			return jsonResponse({
				child: {
					id: "child-1",
					displayName: "Ada New",
					hasCurrentValidAgeSnapshot: true,
				},
			});
		}) as typeof fetch;

		await createRoot(async (dispose) => {
			try {
				let ageEditor!: ReturnType<typeof createChildAgeEditor>;
				const nameEditor = createChildNameEditor({
					slug: () => "pafe",
					getCsrfToken: () => "csrf-789",
					isBusy: () => ageEditor.saving(),
					onStartEdit: () => ageEditor.cancelEdit(),
					onUpdated: () => {},
				});
				ageEditor = createChildAgeEditor({
					slug: () => "pafe",
					getCsrfToken: () => "csrf-789",
					isBusy: () => nameEditor.saving(),
					onStartEdit: () => nameEditor.cancelEdit(),
					onUpdated: () => {},
				});

				// Mutually exclusive opening
				nameEditor.startEdit(childA);
				expect(nameEditor.editingChildId()).toBe("child-1");
				ageEditor.startEdit(childA);
				expect(nameEditor.editingChildId()).toBe("");
				expect(ageEditor.editingChildId()).toBe("child-1");
				nameEditor.startEdit(childA);
				expect(ageEditor.editingChildId()).toBe("");
				expect(nameEditor.editingChildId()).toBe("child-1");

				// Guard startEdit while saving (both same editor and sibling editor)
				nameEditor.setDraftName("Ada New");
				const inFlight = nameEditor.saveEdit();
				expect(nameEditor.saving()).toBe(true);

				nameEditor.startEdit(childB);
				expect(nameEditor.editingChildId()).toBe("child-1");

				ageEditor.startEdit(childB);
				expect(ageEditor.editingChildId()).toBe("");

				releaseSave();
				await inFlight;
				expect(nameEditor.saving()).toBe(false);
				expect(nameEditor.editingChildId()).toBe("");
			} finally {
				dispose();
			}
		});
	});
});
