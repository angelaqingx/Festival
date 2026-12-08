import { describe, expect, it } from "bun:test";
import {
	childDisplayName,
	legacyChildNameParts,
} from "../src/pages/CustomerChildrenPage.js";

describe("Customer children name entry", () => {
	it("stores the three name fields in the existing display-name format", () => {
		expect(childDisplayName(" Ada ", " Lovelace ", " Countess ")).toBe(
			'Ada Lovelace "Countess"',
		);
		expect(childDisplayName("Ada", "Lovelace", "   ")).toBe("Ada Lovelace");
	});

	it("prefills older names while allowing a blank family name for a mononym", () => {
		expect(legacyChildNameParts('Ada King Lovelace "Countess"')).toEqual({
			firstName: "Ada",
			familyName: "King Lovelace",
			nickName: "Countess",
		});
		expect(legacyChildNameParts("Cher")).toEqual({
			firstName: "Cher",
			familyName: "",
			nickName: "",
		});
	});

	it("round-trips legacy nicknames containing double quotes", () => {
		const firstName = "Ada";
		const familyName = "King Lovelace";
		for (const nickName of ['A "J" B', 'Countess "C"', '"C"']) {
			const displayName = childDisplayName(firstName, familyName, nickName);
			expect(legacyChildNameParts(displayName)).toEqual({
				firstName,
				familyName,
				nickName,
			});
		}
	});

	it("pairs the native calendar input with a persistent format hint", async () => {
		const page = await Bun.file("src/pages/CustomerChildrenPage.tsx").text();

		expect(page).toMatch(
			/<input[^>]+id="performer-birthdate"[^>]+type="date"[^>]+aria-describedby="performer-birthdate-format"/,
		);
		expect(page).toMatch(
			/<small id="performer-birthdate-format" class="muted">\s*mm\/dd\/yyyy\s*<\/small>/,
		);
	});

	it("directs parents to an administrator for duplicate performer removal", async () => {
		const page = await Bun.file("src/pages/CustomerChildrenPage.tsx").text();
		const helper =
			/Need to remove a duplicate performer\? Contact an administrator to\s+archive it\./;

		expect(page).toMatch(/aria-label=\{`Edit \$\{child\.displayName\}`\}/);
		expect(page).toMatch(helper);
		expect(page.replace(helper, "")).not.toMatch(/\b(?:archive|restore)\b/i);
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
});
