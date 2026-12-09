import { describe, expect, it } from "bun:test";

const read = (path: string) => Bun.file(new URL(path, import.meta.url)).text();

describe("registration class results table", () => {
	it("renders class results as a listing table with the columns parents compare", async () => {
		const table = await read(
			"../src/domains/registration/FestivalClassResultsTable.tsx",
		);

		expect(table).toContain("listing-table parent-class-table");
		expect(table).toContain('role="table"');
		expect(table).not.toContain("<table");

		const headers = [...table.matchAll(/role="columnheader">([^<]+)</g)].map(
			(match) => match[1],
		);
		expect(headers).toEqual([
			"Class",
			"Status",
			"Age range",
			"Pieces",
			"Duration",
			"Price",
			"Action",
		]);
	});

	it("labels each value so the narrow layout can restack the row as a card", async () => {
		const table = await read(
			"../src/domains/registration/FestivalClassResultsTable.tsx",
		);
		const styles = await read("../src/parent-registration.css");

		for (const label of ["Age range", "Pieces", "Duration", "Price"]) {
			expect(table).toContain(`data-label="${label}"`);
		}
		expect(styles).toContain("@container (max-width: 46rem)");
		expect(styles).toContain("content: attr(data-label)");
		expect(styles).toContain("container-type: inline-size");
	});

	it("keeps the eligibility reason with the class it explains", async () => {
		const table = await read(
			"../src/domains/registration/FestivalClassResultsTable.tsx",
		);
		const nameCell = table.slice(
			table.indexOf('class="parent-class-name"'),
			table.indexOf('class="listing-table-badges parent-class-status"'),
		);

		expect(nameCell).toContain("{cls.displayName}");
		expect(nameCell).toContain("state.classOptionEligibility.selectedReason");
	});

	it("keeps the existing action labels and statuses", async () => {
		const table = await read(
			"../src/domains/registration/FestivalClassResultsTable.tsx",
		);

		for (const label of [
			"Register",
			"Join Waitlist",
			"View registration",
			"View cart",
		]) {
			expect(table).toContain(label);
		}
		expect(table).toContain("parent-status-available");
		expect(table).toContain("parent-status-waitlist");
		expect(table).toContain("parent-status-neutral");
	});

	it("is used by the workspace view in place of the card rows", async () => {
		const form = await read(
			"../src/domains/registration/FestivalRegistrationForm.tsx",
		);

		expect(form).toContain("<FestivalClassResultsTable");
		expect(form).not.toContain("WorkspaceClassRow");
		expect(form).not.toContain("parent-list-row");
	});
});

describe("inline age verification", () => {
	it("keeps a native date input with a visible mm/dd/yyyy hint below Birthdate", async () => {
		const context = await read(
			"../src/components/FestivalRegistrationContext.tsx",
		);
		const birthdate = context.slice(context.indexOf("<span>Birthdate</span>"));

		expect(birthdate).toContain('type="date"');
		expect(birthdate).toContain(
			'aria-describedby="age-verification-birthdate-hint"',
		);
		expect(birthdate).toContain('id="age-verification-birthdate-hint"');
		// The hint is static text, so it stays visible after a date is chosen.
		expect(birthdate).toMatch(/>\s*mm\/dd\/yyyy\s*</);
		expect(birthdate.indexOf("mm/dd/yyyy")).toBeGreaterThan(
			birthdate.indexOf('type="date"'),
		);
	});

	it("keeps the typed birthdate when verification fails", async () => {
		const actions = await read(
			"../src/domains/registration/registrationPageActions.ts",
		);
		const handler = actions.slice(
			actions.indexOf("export function createSnapshotHandler"),
		);
		const tryBlock = handler.slice(
			handler.indexOf("try {"),
			handler.indexOf("catch"),
		);
		const catchBlock = handler.slice(
			handler.indexOf("catch"),
			handler.indexOf("finally"),
		);

		expect(tryBlock).toContain('setBirthdayDraft("")');
		expect(catchBlock).not.toContain("setBirthdayDraft");
	});
});
