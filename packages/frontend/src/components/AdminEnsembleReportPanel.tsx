import type { AdminEnsembleReportEntryDto } from "@festival/common";
import { createEffect, createSignal, For, Show } from "solid-js";
import { listAdminEnsembles, removeAdminEnsembleMember } from "../lib/api.js";
import { Button } from "./Button.js";

export interface AdminEnsembleReportPanelProps {
	isOpen: boolean;
	slug: string;
	festivalSlug: string;
	idToken?: string | null;
	getIdToken?: () => Promise<string | null>;
	initialEntries?: AdminEnsembleReportEntryDto[];
	onClose?: () => void;
}

export function AdminEnsembleReportPanel(props: AdminEnsembleReportPanelProps) {
	const [entries, setEntries] = createSignal<AdminEnsembleReportEntryDto[]>([]);
	const [isLoading, setIsLoading] = createSignal(false);
	const [error, setError] = createSignal<string | null>(null);
	const [actionError, setActionError] = createSignal<string | null>(null);
	const [removingMemberId, setRemovingMemberId] = createSignal<string | null>(
		null,
	);

	async function resolveToken(): Promise<string> {
		const token =
			props.idToken ?? (props.getIdToken ? await props.getIdToken() : null);
		if (!token) throw new Error("Authentication required.");
		return token;
	}

	async function loadReport() {
		if (props.initialEntries && !props.idToken && !props.getIdToken) {
			setEntries(props.initialEntries);
			return;
		}
		setIsLoading(true);
		setError(null);
		try {
			const token = await resolveToken();
			const res = await listAdminEnsembles(
				token,
				props.slug,
				props.festivalSlug,
			);
			setEntries(res.entries ?? []);
		} catch (err) {
			setError(
				err instanceof Error ? err.message : "Failed to load ensemble report.",
			);
		} finally {
			setIsLoading(false);
		}
	}

	createEffect(() => {
		if (props.isOpen) {
			setActionError(null);
			void loadReport();
		}
	});

	async function handleRemoveMember(
		entry: AdminEnsembleReportEntryDto,
		memberId: string,
	) {
		if (removingMemberId()) return;
		setRemovingMemberId(memberId);
		setActionError(null);
		try {
			const token = await resolveToken();
			const { entry: updated } = await removeAdminEnsembleMember(
				token,
				props.slug,
				props.festivalSlug,
				entry.registrationId,
				memberId,
			);
			setEntries((prev) =>
				prev.map((item) =>
					item.registrationId === updated.registrationId ? updated : item,
				),
			);
		} catch (err) {
			setActionError(
				err instanceof Error ? err.message : "Could not remove member.",
			);
		} finally {
			setRemovingMemberId(null);
		}
	}

	return (
		<Show when={props.isOpen}>
			<section
				class="panel flow-panel"
				data-testid="admin-ensemble-report-panel"
				aria-label="Ensemble rosters report"
			>
				<header class="admin-page-header">
					<div>
						<h3>Ensemble Rosters &amp; Owner Contact</h3>
						<p class="muted">
							Active collaborative ensemble groups, join codes, and parent
							contact details.
						</p>
					</div>
					<div class="listing-table-actions">
						<Button
							type="button"
							variant="secondary"
							disabled={isLoading()}
							onClick={() => void loadReport()}
						>
							Refresh rosters
						</Button>
						<Show when={props.onClose}>
							<Button
								type="button"
								variant="secondary"
								onClick={() => props.onClose?.()}
							>
								Close rosters
							</Button>
						</Show>
					</div>
				</header>
				<Show when={isLoading()}>
					<p class="muted" role="status">
						Loading ensemble rosters...
					</p>
				</Show>
				<Show when={error()}>
					<section class="banner error-banner" role="alert">
						<p>{error()}</p>
						<Button type="button" onClick={() => void loadReport()}>
							Try again
						</Button>
					</section>
				</Show>
				<Show when={actionError()}>
					<p class="field-error" role="alert">
						{actionError()}
					</p>
				</Show>
				<Show when={!isLoading() && !error() && entries().length === 0}>
					<p class="muted">
						No ensemble registrations found for this festival.
					</p>
				</Show>
				<For each={entries()}>
					{(entry) => {
						const canRemoveUnpaid = () =>
							entry.registrationState !== "registered" &&
							!entry.hasBlockingCheckout;
						return (
							<article
								class="panel flow-panel"
								data-testid={`admin-ensemble-entry-${entry.registrationId}`}
							>
								<div class="admin-page-header">
									<div>
										<h4>{entry.performingGroupName}</h4>
										<p class="muted">
											{entry.classDisplayName}
											{entry.divisionName ? ` · ${entry.divisionName}` : ""} ·{" "}
											{entry.currentCount} / {entry.minimumPerformers}–
											{entry.maximumPerformers} performers · Oldest age:{" "}
											{entry.oldestAge ?? "—"} (class{" "}
											{entry.ageRange.minimumAge}–{entry.ageRange.maximumAge})
										</p>
									</div>
									<div class="listing-table-badges">
										<span class="badge badge-neutral">
											{entry.registrationState}
										</span>
										<span
											class={`badge ${entry.joinCodeActive ? "badge-active" : "badge-inactive"}`}
										>
											Code {entry.joinCode} (
											{entry.joinCodeActive ? "Active" : "Closed"})
										</span>
									</div>
								</div>
								<p class="muted">
									Primary performer:{" "}
									<strong>
										{entry.primaryPerformer?.childDisplayName ?? "—"}
									</strong>{" "}
									· Owner contact: <strong>{entry.owner.displayName}</strong>
									{entry.owner.email ? ` · ${entry.owner.email}` : ""}
									{entry.owner.phone ? ` · ${entry.owner.phone}` : ""}
								</p>
								<Show when={entry.hasBlockingCheckout}>
									<p class="muted">
										Active checkout in progress — roster removals are locked.
									</p>
								</Show>
								<div class="flow-panel">
									<strong>Active roster</strong>
									<For each={entry.roster}>
										{(member) => (
											<div
												class="listing-table-row"
												data-testid={`admin-ensemble-member-${member.id}`}
											>
												<span>
													{member.childDisplayName} (age {member.age ?? "N/A"})
													· {member.role}
												</span>
												<Show when={member.role !== "primary"}>
													<Button
														type="button"
														variant="secondary"
														disabled={
															!canRemoveUnpaid() ||
															removingMemberId() === member.id
														}
														onClick={() =>
															void handleRemoveMember(entry, member.id)
														}
													>
														{removingMemberId() === member.id
															? "Removing..."
															: "Remove member"}
													</Button>
												</Show>
											</div>
										)}
									</For>
								</div>
							</article>
						);
					}}
				</For>
			</section>
		</Show>
	);
}
