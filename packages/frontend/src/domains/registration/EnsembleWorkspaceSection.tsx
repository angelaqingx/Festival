import type { EnsembleCustomerViewDto } from "@festival/common";
import { createEffect, createSignal } from "solid-js";
import { listCustomerEnsembles } from "../../lib/api.js";
import { buildFestivalRegistrationClassPath } from "../../lib/routes.js";
import { EnsembleJoinPanel } from "./EnsembleJoinPanel.js";
import type { RegistrationViewProps } from "./FestivalRegistrationForm.js";

export function EnsembleWorkspaceSection(props: RegistrationViewProps) {
	const { page, state } = props;
	const [ensembles, setEnsembles] = createSignal<EnsembleCustomerViewDto[]>([]);
	const [isLoading, setIsLoading] = createSignal(false);
	const [error, setError] = createSignal<string | null>(null);

	async function loadEnsembles() {
		if (!state.authenticated()) {
			setEnsembles([]);
			return;
		}
		setIsLoading(true);
		setError(null);
		try {
			const res = await listCustomerEnsembles(page.slug, page.festivalSlug);
			setEnsembles(res.ensembles ?? []);
		} catch (err) {
			setError(
				err instanceof Error ? err.message : "Could not load your ensembles.",
			);
		} finally {
			setIsLoading(false);
		}
	}

	createEffect(() => {
		if (state.authenticated()) {
			void loadEnsembles();
		} else {
			setEnsembles([]);
		}
	});

	return (
		<EnsembleJoinPanel
			slug={page.slug}
			festivalSlug={page.festivalSlug}
			csrfToken={state.getCsrf()}
			children={state.children()}
			selectedChildId={state.selectedChildId()}
			ensembles={ensembles()}
			isBlocked={state.isRegistrationBlocked()}
			isLoading={isLoading()}
			error={error()}
			onEnsemblesChanged={() => loadEnsembles()}
			onOpenClass={(classId) =>
				page.app.navigate(
					buildFestivalRegistrationClassPath(
						page.slug,
						page.festivalSlug,
						classId,
					),
				)
			}
		/>
	);
}
