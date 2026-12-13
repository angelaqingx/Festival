import {
	buildDefaultEnsembleGroupName,
	type EnsembleCustomerViewDto,
	type EnsembleOwnerCustomerViewDto,
	type RegistrationEligibleClass,
} from "@festival/common";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { Button } from "../../components/Button.js";
import { listCustomerEnsembles } from "../../lib/api.js";
import { buildFestivalCartPath } from "../../lib/routes.js";
import { EnsembleDraftRoster } from "./EnsembleDraftRoster.js";
import {
	addEnsembleDraftToCart,
	createOwnedEnsembleDraft,
	discardOwnedEnsembleDraft,
	findOwnedDraft,
	removeOwnedEnsembleMember,
	saveOwnedEnsembleEdits,
	submitOwnedEnsembleWaitlist,
} from "./ensembleDraftHelpers.js";
import type {
	FestivalClassRegistrationPageProps,
	FestivalRegistrationPageState,
} from "./useFestivalRegistrationPage.js";

export interface EnsembleDraftPanelProps {
	page: FestivalClassRegistrationPageProps;
	state: FestivalRegistrationPageState;
	cls: RegistrationEligibleClass;
}

export function EnsembleDraftPanel(props: EnsembleDraftPanelProps) {
	const { page, state } = props;
	const [ensembles, setEnsembles] = createSignal<EnsembleCustomerViewDto[]>([]);
	const [groupName, setGroupName] = createSignal("");
	const [targetClassId, setTargetClassId] = createSignal(props.cls.id);
	const [hydratedId, setHydratedId] = createSignal("");
	const [busy, setBusy] = createSignal(false);
	const [error, setError] = createSignal<string | null>(null);
	const [notice, setNotice] = createSignal<string | null>(null);

	const activeDraft = createMemo(() =>
		findOwnedDraft(ensembles(), props.cls.id, state.selectedChildId()),
	);
	const collaborativeClasses = createMemo(() =>
		state.eligibleClasses().filter((c) => c.collaborative),
	);
	const inCart = createMemo(() => {
		const draft = activeDraft();
		if (!draft) return false;
		return state.cart
			.items()
			.some(
				(i) =>
					i.classRegistrationId === draft.registrationId ||
					(i.childId === state.selectedChildId() && i.classId === props.cls.id),
			);
	});

	async function loadEnsembles() {
		if (!state.authenticated()) return;
		try {
			const res = await listCustomerEnsembles(page.slug, page.festivalSlug);
			setEnsembles(res.ensembles ?? []);
		} catch (err) {
			setError(
				err instanceof Error ? err.message : "Could not load ensemble drafts.",
			);
		}
	}

	createEffect(() => {
		if (state.authenticated()) void loadEnsembles();
	});

	createEffect(() => {
		const draft = activeDraft();
		if (draft) {
			if (hydratedId() !== draft.registrationId) {
				setHydratedId(draft.registrationId);
				setGroupName(draft.performingGroupName);
				setTargetClassId(draft.festivalClassId);
				if (state.pieces().length === 0 && draft.pieces.length > 0) {
					state.setPieces(draft.pieces);
				}
			}
			return;
		}
		setHydratedId("");
		setTargetClassId(props.cls.id);
		const childName = state.selectedChild()?.displayName;
		if (childName && !groupName().trim()) {
			setGroupName(
				buildDefaultEnsembleGroupName(
					childName,
					props.cls.minimumPerformers ?? 3,
				),
			);
		}
	});

	function upsertEnsemble(updated: EnsembleCustomerViewDto) {
		setEnsembles((prev) => [
			...prev.filter((e) => e.registrationId !== updated.registrationId),
			updated,
		]);
	}

	async function runBusyAction(
		action: () => Promise<void>,
		fallbackError: string,
	) {
		setError(null);
		setNotice(null);
		setBusy(true);
		try {
			await action();
		} catch (err) {
			setError(err instanceof Error ? err.message : fallbackError);
		} finally {
			setBusy(false);
		}
	}

	function handleAddToCart(draft: EnsembleOwnerCustomerViewDto) {
		setError(null);
		if (state.isRegistrationBlocked() || inCart()) return;
		try {
			addEnsembleDraftToCart(state, props.cls, draft);
			setNotice("Ensemble added to your cart.");
		} catch (err) {
			setError(
				err instanceof Error ? err.message : "Could not add ensemble to cart.",
			);
		}
	}

	const onCreateDraft = () =>
		void runBusyAction(async () => {
			const ensemble = await createOwnedEnsembleDraft(
				page,
				state,
				props.cls,
				groupName(),
			);
			upsertEnsemble(ensemble);
			setNotice("Ensemble draft saved. Share the 6-digit join code below.");
		}, "Could not save ensemble draft.");

	const onSaveEdits = (draft: EnsembleOwnerCustomerViewDto) =>
		void runBusyAction(async () => {
			const updated = await saveOwnedEnsembleEdits(
				page,
				state,
				props.cls,
				draft,
				groupName(),
				targetClassId(),
			);
			upsertEnsemble(updated);
			setNotice("Ensemble details updated.");
		}, "Could not update ensemble draft.");

	const onRemoveMember = (
		draft: EnsembleOwnerCustomerViewDto,
		memberId: string,
	) =>
		void runBusyAction(async () => {
			const updated = await removeOwnedEnsembleMember(
				page,
				state,
				props.cls,
				draft,
				memberId,
			);
			upsertEnsemble(updated);
			setNotice("Performer removed from ensemble roster.");
		}, "Could not remove performer.");

	const onSubmitWaitlist = (draft: EnsembleOwnerCustomerViewDto) =>
		void runBusyAction(async () => {
			const updated = await submitOwnedEnsembleWaitlist(
				page,
				state,
				props.cls,
				draft,
			);
			upsertEnsemble(updated);
			setNotice("Ensemble submitted to the waitlist.");
		}, "Could not submit ensemble to waitlist.");

	const onDiscardDraft = (draft: EnsembleOwnerCustomerViewDto) =>
		void runBusyAction(async () => {
			await discardOwnedEnsembleDraft(page, state, draft);
			setEnsembles((prev) =>
				prev.filter((e) => e.registrationId !== draft.registrationId),
			);
			setNotice("Ensemble draft discarded.");
		}, "Could not discard draft.");

	return (
		<section
			class="parent-panel flow-panel"
			data-testid="ensemble-draft-panel"
			aria-labelledby="ensemble-draft-heading"
		>
			<div class="parent-section-heading">
				<h2 id="ensemble-draft-heading">Ensemble Group &amp; Roster</h2>
				<p class="muted">
					Requires {props.cls.minimumPerformers ?? 3}–
					{props.cls.maximumPerformers ?? 6} performers. Oldest performer age
					determines eligibility ({props.cls.minimumAge}–{props.cls.maximumAge}{" "}
					yrs).
				</p>
			</div>
			<label class="field">
				<span>Performing Group name</span>
				<input
					type="text"
					value={groupName()}
					onInput={(e) => setGroupName(e.currentTarget.value)}
					disabled={busy()}
					placeholder="e.g. Alice Trio"
				/>
			</label>
			<p class="muted" data-testid="ensemble-privacy-notice">
				Other households joining this ensemble will see this Performing Group
				name.
			</p>
			<Show when={error()}>
				<p class="field-error" role="alert">
					{error()}
				</p>
			</Show>
			<Show when={notice()}>
				<p class="parent-note" role="status">
					{notice()}
				</p>
			</Show>
			<Show
				when={activeDraft()}
				fallback={
					<div>
						<Button
							type="button"
							disabled={
								busy() ||
								state.isRegistrationBlocked() ||
								state.pieces().length === 0 ||
								state.pieceDirty()
							}
							onClick={onCreateDraft}
						>
							{busy() ? "Saving draft..." : "Save Ensemble Draft"}
						</Button>
					</div>
				}
			>
				{(draft) => (
					<div class="flow-panel">
						<div class="parent-inline">
							<span
								class="parent-badge parent-status-available"
								data-testid="ensemble-join-code"
							>
								Join code: {draft().joinCode}
							</span>
							<span class="parent-badge parent-status-neutral">
								{draft().joinCodeActive ? "Code active" : "Code closed"} ·{" "}
								{draft().registrationState}
							</span>
						</div>
						<Show when={collaborativeClasses().length > 1}>
							<label class="field">
								<span>Ensemble class</span>
								<select
									value={targetClassId()}
									onChange={(e) => setTargetClassId(e.currentTarget.value)}
									disabled={busy() || draft().registrationState !== "draft"}
								>
									<For each={collaborativeClasses()}>
										{(c) => (
											<option value={c.id}>
												{c.displayName} ({c.minimumAge}–{c.maximumAge} yrs · $
												{c.price})
											</option>
										)}
									</For>
								</select>
							</label>
						</Show>
						<EnsembleDraftRoster
							draft={draft()}
							busy={busy()}
							onRemoveMember={(memberId) => onRemoveMember(draft(), memberId)}
						/>
						<div class="parent-row-actions">
							<Button
								type="button"
								variant="secondary"
								disabled={busy() || draft().registrationState !== "draft"}
								onClick={() => onSaveEdits(draft())}
							>
								Save Changes
							</Button>
							<Show
								when={
									!state.isSharedWaitlistMode() &&
									draft().registrationState === "draft"
								}
							>
								<Show
									when={!inCart()}
									fallback={
										<Button
											type="button"
											onClick={() =>
												page.app.navigate(
													buildFestivalCartPath(page.slug, page.festivalSlug),
												)
											}
										>
											View Cart
										</Button>
									}
								>
									<Button
										type="button"
										disabled={busy() || state.isRegistrationBlocked()}
										onClick={() => handleAddToCart(draft())}
									>
										Add to Cart
									</Button>
								</Show>
							</Show>
							<Show
								when={
									state.isSharedWaitlistMode() &&
									draft().registrationState === "draft"
								}
							>
								<Button
									type="button"
									disabled={
										busy() ||
										draft().blockers.length > 0 ||
										draft().hasBlockingCheckout
									}
									onClick={() => onSubmitWaitlist(draft())}
								>
									Submit to Waitlist
								</Button>
							</Show>
							<Show when={draft().registrationState === "draft"}>
								<Button
									type="button"
									variant="secondary"
									disabled={busy() || draft().hasBlockingCheckout}
									onClick={() => onDiscardDraft(draft())}
								>
									Discard Draft
								</Button>
							</Show>
						</div>
					</div>
				)}
			</Show>
		</section>
	);
}
