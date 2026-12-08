import { For, Show } from "solid-js";
import type { FestivalAppController } from "../app/useFestivalAppController.js";
import { AccessDeniedPanel } from "../components/AccessDeniedPanel.js";
import { Button } from "../components/Button.js";
import {
	createAdminCustomerPerformersController,
	formatDate,
	formatPerformerBlockerBadges,
} from "./adminCustomerPerformersController.js";

interface AdminCustomerPerformersPageProps {
	app: FestivalAppController;
}

export function AdminCustomerPerformersPage(
	props: AdminCustomerPerformersPageProps,
) {
	const orgSlug = () => {
		const r = props.app.route();
		if ("slug" in r && r.slug) return r.slug;
		return props.app.sessionMembership()?.organizationSlug ?? "";
	};

	const controller = createAdminCustomerPerformersController({
		slug: orgSlug,
	});

	function handleSearchSubmit(event: Event) {
		event.preventDefault();
		void controller.searchCustomers();
	}

	const isActionBusy = () => controller.actionChildId() !== null;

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
					<div class="alert alert-error" role="alert">
						<p>{controller.errorMessage()}</p>
					</div>
				</Show>
				<Show when={controller.feedbackMessage()}>
					<div class="alert alert-success" role="status">
						<p>{controller.feedbackMessage()}</p>
					</div>
				</Show>

				<form class="customer-search-form" onSubmit={handleSearchSubmit}>
					<label class="field">
						<span>Search Customer (Name or Email)</span>
						<input
							type="search"
							placeholder="e.g. customer@example.com"
							value={controller.searchQuery()}
							onInput={(event) =>
								controller.setSearchQuery(event.currentTarget.value)
							}
						/>
					</label>
					<Button type="submit" disabled={controller.isSearching()}>
						{controller.isSearching() ? "Searching…" : "Search"}
					</Button>
				</form>

				<Show when={controller.searchResults().length > 0}>
					<div class="search-results-list">
						<h3>Matching Customers</h3>
						<For each={controller.searchResults()}>
							{(cust) => (
								<button
									type="button"
									class={`customer-result-item ${
										controller.selectedCustomer()?.customerId ===
										cust.customerId
											? "is-selected"
											: ""
									}`}
									onClick={() => void controller.selectCustomer(cust)}
								>
									<strong>{cust.name ?? "Unnamed Customer"}</strong>
									<span>{cust.email ?? "No email"}</span>
									<small>{cust.phone ?? cust.customerId}</small>
								</button>
							)}
						</For>
					</div>
				</Show>

				<Show when={controller.selectedCustomer()}>
					<div class="customer-performers-sections">
						<h3>
							Performers for{" "}
							{controller.selectedCustomer()?.name ??
								controller.selectedCustomer()?.email ??
								controller.selectedCustomer()?.customerId}
						</h3>

						<Show when={controller.isLoadingChildren()}>
							<p>Loading performers…</p>
						</Show>

						<Show when={!controller.isLoadingChildren()}>
							<section class="performer-section">
								<h4>Active Performers</h4>
								<Show
									when={controller.activePerformers().length > 0}
									fallback={<p class="muted">No active performers.</p>}
								>
									<div class="table-container">
										<table class="admin-table">
											<thead>
												<tr>
													<th>Performer</th>
													<th>Created</th>
													<th>Blockers</th>
													<th>Actions</th>
												</tr>
											</thead>
											<tbody>
												<For each={controller.activePerformers()}>
													{(child) => {
														const blockers = () =>
															formatPerformerBlockerBadges(child);
														return (
															<tr>
																<td>
																	<strong>{child.displayName}</strong>
																</td>
																<td>{formatDate(child.createdAt)}</td>
																<td>
																	<Show
																		when={blockers().length > 0}
																		fallback={<span class="muted">None</span>}
																	>
																		<div class="blocker-badges">
																			<For each={blockers()}>
																				{(badge) => (
																					<span class="status-badge status-pending">
																						{badge}
																					</span>
																				)}
																			</For>
																		</div>
																	</Show>
																</td>
																<td class="action-cell">
																	<Show
																		when={
																			controller.confirmArchiveChildId() ===
																			child.id
																		}
																		fallback={
																			<Button
																				type="button"
																				class="button-secondary"
																				aria-label={`Archive ${child.displayName}`}
																				title={
																					!child.canArchive
																						? "Cannot archive while performer has active waitlist entries or pending checkouts."
																						: undefined
																				}
																				disabled={
																					!child.canArchive || isActionBusy()
																				}
																				onClick={() =>
																					controller.requestArchiveConfirmation(
																						child,
																					)
																				}
																			>
																				Archive
																			</Button>
																		}
																	>
																		<div class="confirm-box">
																			<p>
																				Archiving is non-destructive: it hides{" "}
																				<strong>{child.displayName}</strong>{" "}
																				from registration dropdowns and parent
																				views, preserves historical
																				registrations and orders, and can be
																				restored anytime.
																			</p>
																			<div class="action-buttons">
																				<Button
																					type="button"
																					class="button-danger"
																					disabled={isActionBusy()}
																					onClick={() =>
																						void controller.confirmArchive(
																							child.id,
																						)
																					}
																				>
																					{controller.actionChildId() ===
																					child.id
																						? "Archiving…"
																						: "Confirm Archive"}
																				</Button>
																				<Button
																					type="button"
																					class="button-secondary"
																					disabled={isActionBusy()}
																					onClick={() =>
																						controller.cancelArchiveConfirmation()
																					}
																				>
																					Cancel
																				</Button>
																			</div>
																		</div>
																	</Show>
																</td>
															</tr>
														);
													}}
												</For>
											</tbody>
										</table>
									</div>
								</Show>
							</section>

							<section class="performer-section">
								<h4>Archived Performers</h4>
								<Show
									when={controller.archivedPerformers().length > 0}
									fallback={<p class="muted">No archived performers.</p>}
								>
									<div class="table-container">
										<table class="admin-table">
											<thead>
												<tr>
													<th>Performer</th>
													<th>Archived</th>
													<th>Actions</th>
												</tr>
											</thead>
											<tbody>
												<For each={controller.archivedPerformers()}>
													{(child) => (
														<tr>
															<td>
																<strong>{child.displayName}</strong>
															</td>
															<td>{formatDate(child.archivedAt)}</td>
															<td class="action-cell">
																<Button
																	type="button"
																	class="button-primary"
																	aria-label={`Restore ${child.displayName}`}
																	disabled={isActionBusy()}
																	onClick={() =>
																		void controller.restoreChild(child.id)
																	}
																>
																	{controller.actionChildId() === child.id
																		? "Restoring…"
																		: "Restore"}
																</Button>
															</td>
														</tr>
													)}
												</For>
											</tbody>
										</table>
									</div>
								</Show>
							</section>
						</Show>
					</div>
				</Show>
			</section>
		</Show>
	);
}
