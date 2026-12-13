import type {
	EnsembleCustomerViewDto,
	EnsembleOwnerCustomerViewDto,
	FestivalSummary,
} from "@festival/common";
import { createEffect, createSignal, For, Show } from "solid-js";
import { listCustomerEnsembles } from "../lib/api.js";
import { buildFestivalRegistrationClassPath } from "../lib/routes.js";

export interface CustomerEnsembleListSectionProps {
	slug: string;
	festivals: readonly FestivalSummary[];
	festivalFilter: string;
}

export function CustomerEnsembleListSection(
	props: CustomerEnsembleListSectionProps,
) {
	const [entries, setEntries] = createSignal<
		Array<{ festival: FestivalSummary; ensemble: EnsembleCustomerViewDto }>
	>([]);
	const [isLoading, setIsLoading] = createSignal(false);

	createEffect(() => {
		const targetFestivals = props.festivalFilter
			? props.festivals.filter((f) => f.id === props.festivalFilter)
			: props.festivals;
		if (targetFestivals.length === 0) {
			setEntries([]);
			return;
		}
		let cancelled = false;
		setIsLoading(true);
		void Promise.allSettled(
			targetFestivals.map(async (festival) => {
				const res = await listCustomerEnsembles(props.slug, festival.shortName);
				return (res.ensembles ?? [])
					.filter(
						(e) =>
							e.registrationState !== "discarded" &&
							e.registrationState !== "withdrawn",
					)
					.map((ensemble) => ({ festival, ensemble }));
			}),
		)
			.then((results) => {
				if (cancelled) return;
				const next: Array<{
					festival: FestivalSummary;
					ensemble: EnsembleCustomerViewDto;
				}> = [];
				for (const r of results) {
					if (r.status === "fulfilled") next.push(...r.value);
				}
				setEntries(next);
			})
			.finally(() => {
				if (!cancelled) setIsLoading(false);
			});
		return () => {
			cancelled = true;
		};
	});

	const asOwner = (
		e: EnsembleCustomerViewDto,
	): EnsembleOwnerCustomerViewDto | null => (e.isOwner ? e : null);

	return (
		<Show when={!isLoading() && entries().length > 0}>
			<section
				class="panel flow-panel"
				data-testid="customer-account-ensembles"
				aria-labelledby="account-ensembles-heading"
			>
				<h2 id="account-ensembles-heading">Ensemble Registrations</h2>
				<For each={entries()}>
					{({ festival, ensemble }) => (
						<article class="registration-row">
							<div class="registration-row-main">
								<p class="eyebrow">{festival.name}</p>
								<div class="parent-inline">
									<h3>{ensemble.performingGroupName}</h3>
									<span class="badge badge-neutral">
										{ensemble.registrationState}
									</span>
								</div>
								<p>
									{ensemble.classDisplayName} · {ensemble.totalMemberCount} /{" "}
									{ensemble.minimumPerformers}–{ensemble.maximumPerformers}{" "}
									performers
								</p>
								<Show when={asOwner(ensemble)}>
									{(owner) => (
										<p class="muted">
											Join code: <strong>{owner().joinCode}</strong> (
											{owner().joinCodeActive ? "Active" : "Closed"})
										</p>
									)}
								</Show>
								<For each={ensemble.ownMembers}>
									{(m) => (
										<p class="muted">
											Your performer: {m.childDisplayName} ({m.role})
										</p>
									)}
								</For>
							</div>
							<Show when={ensemble.isOwner}>
								<div class="registration-row-actions">
									<a
										class="button secondary-button"
										href={buildFestivalRegistrationClassPath(
											props.slug,
											festival.shortName,
											ensemble.festivalClassId,
										)}
									>
										Manage Ensemble
									</a>
								</div>
							</Show>
						</article>
					)}
				</For>
			</section>
		</Show>
	);
}
