import { Show } from "solid-js";
import { Button } from "../../components/Button.js";
import { formatTotalDuration } from "../../pages/festivalRegistrationHelpers.js";
import type { FestivalRegistrationPageState } from "./useFestivalRegistrationPage.js";

export function ClassRegistrationSummarySidebar(props: {
	state: FestivalRegistrationPageState;
	cls: NonNullable<ReturnType<FestivalRegistrationPageState["selectedClass"]>>;
}) {
	const { state, cls } = props;
	const isOffer = () => Boolean(state.completingOffer());
	return (
		<aside class="parent-side-summary parent-panel">
			<p class="parent-eyebrow">Registration summary</p>
			<h2>{state.selectedChild()?.displayName}</h2>
			<Show when={isOffer()}>
				<p class="parent-note" data-testid="offer-completion-banner">
					Completing waitlist offer — performer and class are fixed for this
					registration.
				</p>
			</Show>
			<dl class="parent-summary">
				<dt>Class</dt>
				<dd>{cls.displayName}</dd>
				<dt>Division</dt>
				<dd>{state.selectedDivisionName()}</dd>
				<dt>Teacher</dt>
				<dd>{state.selectedTeacher()?.name}</dd>
				<dt>Pieces saved</dt>
				<dd>
					{state.pieces().length} of {cls.maximumPerformancePieces}
				</dd>
				<dt>Total duration</dt>
				<dd>{formatTotalDuration(state.pieces())}</dd>
				<dt>Class fee</dt>
				<dd>${cls.price}</dd>
			</dl>
			<Show when={state.checkoutError()}>
				<p class="field-error" role="alert">
					{state.checkoutError()}
				</p>
			</Show>
			<Show
				when={
					!state.isSharedWaitlistMode() && (!cls.collaborative || isOffer())
				}
			>
				<Button
					type="button"
					disabled={
						state.isRegistrationBlocked() ||
						!state.localSelectionValid() ||
						state.pieceDirty() ||
						state.isAdding() ||
						Boolean(state.cart.checkoutSubmission()) ||
						state.cart.hasItem(state.selectedChildId(), cls.id) ||
						(!isOffer() && state.isPurchased(cls.id))
					}
					onClick={() => void state.handleAddToCart()}
				>
					{state.isAdding() ? "Checking eligibility…" : "Add to Cart"}
				</Button>
			</Show>
			<Show when={cls.collaborative && !isOffer()}>
				<p class="muted">
					Save your Ensemble Draft below to issue a 6-digit join code and add
					this group to your cart.
				</p>
			</Show>
			<p class="muted">
				At least one saved piece is required. An empty next-piece form can be
				skipped.
			</p>
		</aside>
	);
}
