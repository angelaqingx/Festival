// biome-ignore-all lint/a11y/useSemanticElements: Listing tables use the shared grid layout with explicit table roles.
// biome-ignore-all lint/a11y/useFocusableInteractive: Table rows and headers are static. Their controls are focusable.
import { For, Show } from "solid-js";
import type { FestivalAppController } from "../app/useFestivalAppController.js";
import { AccessDeniedPanel } from "../components/AccessDeniedPanel.js";
import { Button } from "../components/Button.js";
import { HelpTooltip } from "../components/HelpTooltip.js";
import {
	createAdminCustomerPerformersController,
	formatDate,
	formatPerformerBlockerBadges,
} from "./adminCustomerPerformersController.js";

interface AdminCustomerPerformersPageProps {
	app: FestivalAppController;
}

const ACTIVE_TITLE_ID = "active-customer-performers-title";
const ARCHIVED_TITLE_ID = "archived-customer-performers-title";
const BLOCKERS_HELP_ID = "customer-performer-archive-blockers";
const BLOCKERS_HELP =
	"Archive is available after active waitlist entries and pending checkouts clear.";

function performerActionId(
	action: "archive" | "restore" | "confirm",
	id: string,
) {
	return `customer-performer-${action}-${id}`;
}

function focusAction(
	document: Document,
	targetId: string,
	fallbackId?: string,
) {
	const control = document.getElementById(targetId);
	if (control && !control.matches(":disabled")) control.focus();
	else if (fallbackId) document.getElementById(fallbackId)?.focus();
}

export function AdminCustomerPerformersPage(
	props: AdminCustomerPerformersPageProps,
) {
	const orgSlug = () => {
		const route = props.app.route();
		if ("slug" in route && route.slug) return route.slug;
		return props.app.sessionMembership()?.organizationSlug ?? "";
	};
	const controller = createAdminCustomerPerformersController({ slug: orgSlug });
	const isActionBusy = () => controller.actionChildId() !== null;

	async function movePerformer(
		action: "archive" | "restore",
		childId: string,
		opener: HTMLButtonElement,
	) {
		const customer = controller.selectedCustomer();
		const owner = opener.ownerDocument;
		if (action === "archive") await controller.confirmArchive(childId);
		else await controller.restoreChild(childId);
		if (controller.selectedCustomer() !== customer) return;
		const focused = owner.activeElement;
		if (focused && focused !== opener && focused !== owner.body) return;
		if (opener.isConnected) {
			opener.focus();
			return;
		}
		const nextAction = action === "archive" ? "restore" : "archive";
		focusAction(
			owner,
			performerActionId(nextAction, childId),
			nextAction === "archive" ? ACTIVE_TITLE_ID : ARCHIVED_TITLE_ID,
		);
	}

	function PerformerTable(section: { archived?: boolean }) {
		const performers = section.archived
			? controller.archivedPerformers
			: controller.activePerformers;
		const title = section.archived
			? "Archived Performers"
			: "Active Performers";
		const titleId = section.archived ? ARCHIVED_TITLE_ID : ACTIVE_TITLE_ID;

		return (
			<section class="admin-performer-section" aria-labelledby={titleId}>
				<header class="help-heading-row">
					<h4 id={titleId} tabIndex={-1}>
						{title}
					</h4>
					<Show when={!section.archived}>
						<HelpTooltip
							id="customer-performer-archive-help"
							label="About archiving performers"
							text="Archiving hides a performer from registration and the parent account. Registration and order history stays available, and the performer can be restored."
						/>
					</Show>
				</header>
				<Show
					when={
						!section.archived && performers().some((child) => !child.canArchive)
					}
				>
					<p id={BLOCKERS_HELP_ID} class="muted">
						{BLOCKERS_HELP}
					</p>
				</Show>
				<Show
					when={performers().length > 0}
					fallback={
						<p class="muted">
							No {section.archived ? "archived" : "active"} performers.
						</p>
					}
				>
					<p
						class="muted admin-performer-scroll-hint"
						classList={{ archived: section.archived }}
					>
						Scroll the table to see all columns and actions.
					</p>
					<section
						class="admin-performer-table-scroll"
						aria-label={`${title} table`}
						// biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users need to scroll the table.
						tabIndex={0}
					>
						<div
							class="listing-table admin-performer-table"
							classList={{
								"admin-performer-active-table": !section.archived,
								"admin-performer-archived-table": section.archived,
							}}
							role="table"
							aria-labelledby={titleId}
						>
							<div class="listing-table-header" role="row">
								<span role="columnheader">Performer</span>
								<span role="columnheader">
									{section.archived ? "Archived" : "Created"}
								</span>
								<Show when={!section.archived}>
									<span role="columnheader">Blockers</span>
								</Show>
								<span role="columnheader">Actions</span>
							</div>
							<For each={performers()}>
								{(child) => {
									const blockers = formatPerformerBlockerBadges(child);
									const confirming = () =>
										controller.confirmArchiveChildId() === child.id;
									const confirmationId = `customer-performer-confirmation-${child.id}`;
									const archiveId = performerActionId("archive", child.id);
									const confirmId = performerActionId("confirm", child.id);

									return (
										<>
											<div class="listing-table-row" role="row">
												<strong role="cell">{child.displayName}</strong>
												<span role="cell">
													{formatDate(
														section.archived
															? child.archivedAt
															: child.createdAt,
													)}
												</span>
												<Show when={!section.archived}>
													<div class="listing-table-badges" role="cell">
														<For
															each={blockers}
															fallback={<span class="muted">None</span>}
														>
															{(badge) => (
																<span class="badge badge-review">{badge}</span>
															)}
														</For>
													</div>
												</Show>
												<div role="cell">
													<Show
														when={section.archived}
														fallback={
															<Button
																id={archiveId}
																type="button"
																variant="secondary"
																aria-label={`Archive ${child.displayName}`}
																aria-expanded={confirming()}
																aria-controls={
																	confirming() ? confirmationId : undefined
																}
																aria-describedby={
																	!child.canArchive
																		? BLOCKERS_HELP_ID
																		: undefined
																}
																disabled={!child.canArchive || isActionBusy()}
																onClick={(event) => {
																	const owner =
																		event.currentTarget.ownerDocument;
																	if (confirming()) {
																		controller.cancelArchiveConfirmation();
																		return;
																	}
																	controller.requestArchiveConfirmation(child);
																	focusAction(owner, confirmId);
																}}
															>
																Archive
															</Button>
														}
													>
														<Button
															id={performerActionId("restore", child.id)}
															type="button"
															variant="secondary"
															aria-label={`Restore ${child.displayName}`}
															disabled={isActionBusy()}
															onClick={(event) =>
																void movePerformer(
																	"restore",
																	child.id,
																	event.currentTarget,
																)
															}
														>
															{controller.actionChildId() === child.id
																? "Restoring…"
																: "Restore"}
														</Button>
													</Show>
												</div>
											</div>
											<Show when={!section.archived && confirming()}>
												<div
													class="admin-performer-confirmation-row"
													role="row"
												>
													<div
														id={confirmationId}
														class="flow-panel admin-performer-confirmation"
														role="cell"
														aria-colspan={4}
													>
														<p id={`${confirmationId}-details`}>
															Archiving <strong>{child.displayName}</strong>{" "}
															hides their profile from registration and the
															parent account. You can restore the performer
															later. Registration and order history stays
															available.
														</p>
														<div class="stack-actions">
															<Button
																id={confirmId}
																type="button"
																variant="secondary"
																aria-describedby={`${confirmationId}-details`}
																disabled={isActionBusy()}
																onClick={(event) =>
																	void movePerformer(
																		"archive",
																		child.id,
																		event.currentTarget,
																	)
																}
															>
																{controller.actionChildId() === child.id
																	? "Archiving…"
																	: "Confirm Archive"}
															</Button>
															<Button
																type="button"
																variant="secondary"
																disabled={isActionBusy()}
																onClick={(event) => {
																	const owner =
																		event.currentTarget.ownerDocument;
																	controller.cancelArchiveConfirmation();
																	focusAction(owner, archiveId);
																}}
															>
																Cancel
															</Button>
														</div>
													</div>
												</div>
											</Show>
										</>
									);
								}}
							</For>
						</div>
					</section>
				</Show>
			</section>
		);
	}

	return (
		<Show
			when={props.app.isAdminMember()}
			fallback={
				<AccessDeniedPanel message="Only Admin members can manage customer performers." />
			}
		>
			<section class="panel flow-panel admin-customer-performers">
				<header class="admin-page-header">
					<div>
						<h2>Customer Performers</h2>
						<p>
							Search customers to review, archive, or restore performer
							profiles.
						</p>
					</div>
				</header>
				<Show when={controller.errorMessage()}>
					<p class="error-text" role="alert">
						{controller.errorMessage()}
					</p>
				</Show>
				<Show when={controller.feedbackMessage()}>
					<p role="status">{controller.feedbackMessage()}</p>
				</Show>
				<form
					class="admin-performer-search"
					onSubmit={(event) => {
						event.preventDefault();
						void controller.searchCustomers();
					}}
				>
					<label class="field">
						<span>Search Customer (Name or Email)</span>
						<input
							type="search"
							placeholder="e.g. customer@example.com"
							disabled={isActionBusy()}
							value={controller.searchQuery()}
							onInput={(event) =>
								controller.setSearchQuery(event.currentTarget.value)
							}
						/>
					</label>
					<Button
						type="submit"
						disabled={controller.isSearching() || isActionBusy()}
					>
						{controller.isSearching() ? "Searching…" : "Search"}
					</Button>
				</form>
				<Show when={controller.searchResults().length > 0}>
					<div class="admin-performer-results">
						<h3>Matching Customers</h3>
						<For each={controller.searchResults()}>
							{(customer) => (
								<Button
									type="button"
									variant="secondary"
									class="admin-performer-result"
									disabled={isActionBusy()}
									aria-pressed={
										controller.selectedCustomer()?.customerId ===
										customer.customerId
									}
									onClick={() => void controller.selectCustomer(customer)}
								>
									<strong>{customer.name ?? "Unnamed Customer"}</strong>
									<span>{customer.email ?? "No email"}</span>
									<small>{customer.phone ?? customer.customerId}</small>
								</Button>
							)}
						</For>
					</div>
				</Show>
				<Show when={controller.selectedCustomer()}>
					{(customer) => (
						<div class="admin-performer-sections">
							<h3>
								Performers for{" "}
								{customer().name ?? customer().email ?? customer().customerId}
							</h3>
							<Show
								when={!controller.isLoadingChildren()}
								fallback={<p>Loading performers…</p>}
							>
								<PerformerTable />
								<PerformerTable archived />
							</Show>
						</div>
					)}
				</Show>
			</section>
		</Show>
	);
}
