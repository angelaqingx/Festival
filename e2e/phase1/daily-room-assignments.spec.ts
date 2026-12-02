import { randomUUID } from "node:crypto";
import { expect, isExternalTarget, signInAdmin, test } from "./helpers/fixtures.ts";

const orgPath = "/org/pafe-northwest";
const festival = "spring-2026";
const solo = "Junior Piano Solo (Ages 8-11)";
const concerto = "Senior Piano Concerto (Ages 12-18)";

test.skip(isExternalTarget(), "Requires the local admin session and catalog fixtures");

test("staff save and clear room-day assignments without double-booking an adjudicator", async ({
	page,
}) => {
	await signInAdmin(page);
	await page.goto(`${orgPath}/admin/rooms`);
	await page.getByRole("combobox", { name: "Festival" }).selectOption(festival);
	const suffix = randomUUID().slice(0, 8);
	const rooms = [`Main Hall ${suffix}`, `Recital Hall ${suffix}`];
	for (const room of rooms) {
		await page.getByRole("textbox", { name: "Room name" }).fill(room);
		await page.getByRole("spinbutton", { name: "Grand pianos (optional)" }).fill("1");
		await page.getByRole("button", { name: "Create room" }).click();
		await expect(page.getByText(room, { exact: true })).toBeVisible();
	}

	const [mainHall, recitalHall] = rooms;
	await page.goto(`${orgPath}/festival/${festival}/admin`);
	await page.getByRole("button", { name: "Room assignments" }).click();
	const adjudicator = `Piano adjudicator ${suffix}`;
	await page.getByRole("button", { name: "Add adjudicator" }).click();
	const rosterEditor = page.getByRole("dialog", { name: "Add adjudicator" });
	await rosterEditor.getByRole("textbox", { name: "Name", exact: true }).fill(adjudicator);
	await rosterEditor.getByRole("checkbox", { name: solo }).check();
	await rosterEditor.getByRole("button", { name: "Save adjudicator" }).click();
	await expect(rosterEditor).toBeHidden();

	const firstDay = "2026-11-10";
	const nextDay = "2026-11-11";
	const assignmentEditor = page.getByRole("dialog", { name: /Room assignments for/ });
	const judge = assignmentEditor.getByRole("combobox", { name: "Adjudicator" });
	const assign = (room: string, date: string) =>
		page.getByRole("button", { name: `Assign ${room} on ${date}`, exact: true });
	const edit = (room: string, date: string) =>
		page.getByRole("button", { name: `Edit ${room} on ${date}: ${adjudicator}`, exact: true });
	await assign(mainHall, firstDay).click();
	await judge.selectOption({ label: adjudicator });
	await expect(assignmentEditor.getByRole("checkbox", { name: concerto })).toHaveCount(0);
	await assignmentEditor.getByRole("checkbox", { name: solo }).check();
	await assignmentEditor.getByRole("button", { name: "Save assignment" }).click();
	await expect(edit(mainHall, firstDay)).toBeVisible();
	await expect(edit(mainHall, firstDay)).toBeFocused();

	await assign(recitalHall, firstDay).click();
	await expect(judge.getByRole("option", { name: new RegExp(adjudicator) })).toBeDisabled();
	await page.keyboard.press("Escape");
	await assign(recitalHall, nextDay).click();
	await judge.selectOption({ label: adjudicator });
	await assignmentEditor.getByRole("checkbox", { name: solo }).check();
	await assignmentEditor.getByRole("button", { name: "Save assignment" }).click();
	await expect(edit(recitalHall, nextDay)).toBeVisible();

	await page.reload();
	await edit(mainHall, firstDay).click();
	await expect(assignmentEditor.getByRole("checkbox", { name: solo })).toBeChecked();
	await assignmentEditor.getByRole("button", { name: "Clear assignment" }).click();
	await expect(assign(mainHall, firstDay)).toBeVisible();
	await expect(assign(mainHall, firstDay)).toBeFocused();
	await expect(edit(recitalHall, nextDay)).toBeVisible();
});
