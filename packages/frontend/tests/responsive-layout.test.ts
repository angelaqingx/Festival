import { describe, expect, it } from "bun:test";

const styles = await Bun.file(
	new URL("../src/styles.css", import.meta.url),
).text();
const classesPage = await Bun.file(
	new URL("../src/pages/FestivalAdminClassesPage.tsx", import.meta.url),
).text();
const roomAssignmentsPage = await Bun.file(
	new URL("../src/pages/FestivalRoomAssignmentsPage.tsx", import.meta.url),
).text();

describe("Responsive header and wide admin table layout (#547)", () => {
	it("collapses .masthead.home-masthead to a single column inside @media (max-width: 720px)", () => {
		const mediaStart = styles.indexOf("@media (max-width: 720px)");
		expect(mediaStart).toBeGreaterThan(-1);
		const mobileBlock = styles.slice(mediaStart, mediaStart + 1500);
		expect(mobileBlock).toMatch(
			/\.masthead,\s*\.masthead\.home-masthead\s*\{\s*grid-template-columns:\s*1fr;\s*\}/,
		);
	});

	it("renders the festival-classes-panel wide-panel class on FestivalAdminClassesPage", () => {
		expect(classesPage).toContain(
			'<section class="panel flow-panel festival-classes-panel">',
		);
		expect(roomAssignmentsPage).toContain(
			'<section class="panel flow-panel room-assignments">',
		);
	});

	it("applies full-width wide-panel overrides to room-assignments and festival-classes-panel", () => {
		expect(styles).toMatch(
			/\.admin-page-content\s*>\s*\.panel\.flow-panel\.entitlement-report,\s*\.admin-page-content\s*>\s*\.panel\.flow-panel\.room-assignments,\s*\.admin-page-content\s*>\s*\.panel\.flow-panel\.festival-classes-panel\s*\{\s*width:\s*100%;\s*min-width:\s*0;\s*max-width:\s*none;\s*\}/,
		);
	});

	it("allows horizontal scrolling on .listing-table.festival-classes-table instead of clipping columns", () => {
		expect(styles).toMatch(
			/\.listing-table\.festival-classes-table\s*\{[\s\S]*?overflow-x:\s*auto;/,
		);
	});
});
