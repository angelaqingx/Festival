import {
	ENSEMBLE_JOIN_CODE_REGEX,
	type EnsembleCustomerViewDto,
	type EnsembleOwnerCustomerViewDto,
} from "@festival/common";
import { createEffect, createSignal, For, Show } from "solid-js";
import { Button } from "../../components/Button.js";
import {
	type CustomerChildDto,
	joinEnsembleByCode,
	removeEnsembleMember,
} from "../../lib/api.js";

export interface EnsembleJoinPanelProps {
	slug: string;
	festivalSlug: string;
	csrfToken: string;
	children: readonly CustomerChildDto[];
	selectedChildId?: string;
	ensembles: readonly EnsembleCustomerViewDto[];
	isBlocked?: boolean;
	isLoading?: boolean;
	error?: string | null;
	onEnsemblesChanged: (
		updated?: EnsembleCustomerViewDto,
	) => Promise<void> | void;
	onOpenClass?: (classId: string) => void;
}

export function EnsembleJoinPanel(props: EnsembleJoinPanelProps) {
	const [joinCode, setJoinCode] = createSignal("");
	const [childId, setChildId] = createSignal("");
	const [isJoining, setIsJoining] = createSignal(false);
	const [joinError, setJoinError] = createSignal<string | null>(null);
	const [joinNotice, setJoinNotice] = createSignal<string | null>(null);
	const [removingId, setRemovingId] = createSignal<string | null>(null);
	const [removeError, setRemoveError] = createSignal<string | null>(null);

	createEffect(() => {
		if (childId()) return;
		if (
			props.selectedChildId &&
			props.children.some((c) => c.id === props.selectedChildId)
		) {
			setChildId(props.selectedChildId);
			return;
		}
		if (props.children.length === 1 && props.children[0]) {
			setChildId(props.children[0].id);
		}
	});

	const visibleEnsembles = () =>
		props.ensembles.filter(
			(e) =>
				e.registrationState !== "discarded" &&
				e.registrationState !== "withdrawn",
		);
	const asOwner = (
		e: EnsembleCustomerViewDto,
	): EnsembleOwnerCustomerViewDto | null => (e.isOwner ? e : null);

	async function handleJoinSubmit(event: Event) {
		event.preventDefault();
		setJoinError(null);
		setJoinNotice(null);
		const trimmedCode = joinCode().trim();
		const targetChildId = childId().trim();
		if (!ENSEMBLE_JOIN_CODE_REGEX.test(trimmedCode)) {
			setJoinError("Enter a valid 6-digit ensemble join code.");
			return;
		}
		if (!targetChildId) {
			setJoinError("Select a performer from your account.");
			return;
		}
		if (!props.csrfToken) {
			setJoinError("Your session is not ready yet. Please try again.");
			return;
		}
		setIsJoining(true);
		try {
			const { ensemble } = await joinEnsembleByCode(
				props.slug,
				props.festivalSlug,
				props.csrfToken,
				{ joinCode: trimmedCode, childId: targetChildId },
			);
			setJoinCode("");
			setJoinNotice(
				`Joined "${ensemble.performingGroupName}" (${ensemble.totalMemberCount}/${ensemble.minimumPerformers}–${ensemble.maximumPerformers} performers).`,
			);
			await props.onEnsemblesChanged(ensemble);
		} catch (err) {
			setJoinError(
				err instanceof Error ? err.message : "Could not join ensemble.",
			);
		} finally {
			setIsJoining(false);
		}
	}

	async function handleRemoveOwnMember(
		ensemble: EnsembleCustomerViewDto,
		memberId: string,
	) {
		if (removingId() || !props.csrfToken) return;
		setRemovingId(memberId);
		setRemoveError(null);
		try {
			const { ensemble: updated } = await removeEnsembleMember(
				props.slug,
				props.festivalSlug,
				ensemble.registrationId,
				memberId,
				props.csrfToken,
			);
			await props.onEnsemblesChanged(updated);
		} catch (err) {
			setRemoveError(
				err instanceof Error ? err.message : "Could not remove performer.",
			);
		} finally {
			setRemovingId(null);
		}
	}

	return (
		<section
			class="parent-panel flow-panel"
			data-testid="ensemble-join-panel"
			aria-labelledby="ensemble-join-heading"
		>
			<div class="parent-section-heading">
				<h2 id="ensemble-join-heading">Join an Ensemble by Code</h2>
				<p class="muted">
					Have a 6-digit ensemble code from your group organizer, or adding
					another performer from your family? Enter it below.
				</p>
			</div>
			<form class="form-grid-2col" onSubmit={(e) => void handleJoinSubmit(e)}>
				<label class="field">
					<span>6-digit join code</span>
					<input
						type="text"
						inputMode="numeric"
						maxLength={6}
						placeholder="123456"
						value={joinCode()}
						onInput={(e) => {
							setJoinCode(e.currentTarget.value);
							setJoinError(null);
						}}
						disabled={isJoining() || props.isBlocked}
					/>
				</label>
				<label class="field">
					<span>Performer</span>
					<select
						value={childId()}
						onChange={(e) => {
							setChildId(e.currentTarget.value);
							setJoinError(null);
						}}
						disabled={isJoining() || props.isBlocked}
					>
						<option value="">Select a performer</option>
						<For each={props.children}>
							{(child) => <option value={child.id}>{child.displayName}</option>}
						</For>
					</select>
				</label>
				<div>
					<Button type="submit" disabled={isJoining() || props.isBlocked}>
						{isJoining() ? "Joining..." : "Join Ensemble"}
					</Button>
				</div>
			</form>
			<Show when={joinError()}>
				<p class="field-error" role="alert">
					{joinError()}
				</p>
			</Show>
			<Show when={joinNotice()}>
				<p class="parent-note" role="status">
					{joinNotice()}
				</p>
			</Show>
			<Show when={props.error}>
				<p class="field-error" role="alert">
					{props.error}
				</p>
			</Show>
			<Show when={removeError()}>
				<p class="field-error" role="alert">
					{removeError()}
				</p>
			</Show>
			<Show when={props.isLoading}>
				<p class="muted" role="status">
					Loading your ensembles...
				</p>
			</Show>
			<Show when={visibleEnsembles().length > 0}>
				<div class="flow-panel" data-testid="customer-ensembles-list">
					<h3>Your Ensembles</h3>
					<For each={visibleEnsembles()}>
						{(ensemble) => (
							<article
								class="parent-list-row"
								data-testid={`customer-ensemble-${ensemble.registrationId}`}
							>
								<div class="parent-row-main">
									<div class="parent-row-heading">
										<h4>{ensemble.performingGroupName}</h4>
										<span class="parent-badge parent-status-neutral">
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
										{(member) => (
											<div class="parent-inline">
												<span class="muted">
													Your performer: {member.childDisplayName} (age{" "}
													{member.age ?? "N/A"}, {member.role})
												</span>
												<Show when={member.role !== "primary"}>
													<Button
														type="button"
														variant="secondary"
														disabled={
															props.isBlocked ||
															ensemble.registrationState === "registered" ||
															(ensemble.isOwner &&
																ensemble.hasBlockingCheckout) ||
															removingId() === member.id
														}
														onClick={() =>
															void handleRemoveOwnMember(ensemble, member.id)
														}
													>
														{removingId() === member.id
															? "Removing..."
															: "Remove"}
													</Button>
												</Show>
											</div>
										)}
									</For>
								</div>
								<Show when={ensemble.isOwner && props.onOpenClass}>
									<div class="parent-row-actions">
										<Button
											type="button"
											variant="secondary"
											onClick={() =>
												props.onOpenClass?.(ensemble.festivalClassId)
											}
										>
											Manage Ensemble
										</Button>
									</div>
								</Show>
							</article>
						)}
					</For>
				</div>
			</Show>
		</section>
	);
}
