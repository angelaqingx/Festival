import type {
	ClassEligibilityResult,
	EnsembleEligibilityBlocker,
} from "@festival/common";
import { For, Show } from "solid-js";
import { formatWaitlistPrerequisiteMessage } from "../domains/registration/registrationBlockers.js";
import { checkoutRecoveryMessage } from "../pages/checkoutRecoveryPresentation.js";
import { formatTotalDuration } from "../pages/festivalRegistrationHelpers.js";
import {
	formatPriceCents,
	type RegistrationCartItem,
	type RegistrationCartState,
} from "../pages/registrationCartState.js";
import type { CartEligibilityState } from "../pages/useCartEligibility.js";
import { Button } from "./Button.js";

export interface FestivalRegistrationCartViewProps {
	cart: RegistrationCartState;
	eligibility?: CartEligibilityState;
	isSubmitting: boolean;
	error: string | null;
	onSubmitCheckout: () => void;
	canJoinWaitlist: (item: RegistrationCartItem) => boolean;
	onJoinWaitlist: (item: RegistrationCartItem) => void;
	confirmRemoveItem?: (lineId: string) => boolean;
	onRefreshCheckout?: () => void;
	onRestartCheckout?: () => void;
	canRestoreCheckout?: boolean;
	onRestoreCheckout?: () => void;
}

function formatEnsembleBlockerMessage(
	blocker: EnsembleEligibilityBlocker,
): string {
	switch (blocker.kind) {
		case "below_minimum":
			return `Ensemble "${blocker.groupName}" needs at least ${blocker.requiredMinimum} performers (${blocker.currentCount}/${blocker.requiredMinimum} currently on roster). Remove this line to check out other classes, or have another performer join using your code.`;
		case "above_maximum":
			return `Ensemble "${blocker.groupName}" has ${blocker.currentCount} performers, exceeding the maximum of ${blocker.requiredMaximum}. Remove a non-primary performer or remove this line from your cart.`;
		case "age_band_mismatch":
			return `Ensemble "${blocker.groupName}" oldest performer age (${blocker.oldestAge ?? "unknown"}) does not match class bracket ${blocker.classMinimumAge}–${blocker.classMaximumAge}. Correct the ensemble class or adjust the roster.`;
		case "missing_draft":
			return `Ensemble "${blocker.groupName}" requires a saved ensemble draft before checkout.`;
	}
}

function CartItemBlockerMessage(props: { result?: ClassEligibilityResult }) {
	return (
		<Show when={props.result && !props.result.isEligible}>
			<Show
				when={props.result?.ensembleBlocker}
				fallback={
					<p class="field-error cart-item-ineligible-alert" role="alert">
						<Show
							when={props.result?.waitlistRequiredPrerequisite}
							fallback={
								props.result?.message ||
								"This registration is no longer eligible."
							}
						>
							{(prerequisite) =>
								`Remove this class from your cart. ${formatWaitlistPrerequisiteMessage(prerequisite())}`
							}
						</Show>
					</p>
				}
			>
				{(blocker) => (
					<div
						class="field-error cart-item-ineligible-alert"
						data-testid="ensemble-blocker-alert"
						role="alert"
					>
						<p>{formatEnsembleBlockerMessage(blocker())}</p>
					</div>
				)}
			</Show>
		</Show>
	);
}

export function FestivalRegistrationCartView(
	props: FestivalRegistrationCartViewProps,
) {
	const groups = () => {
		const map = new Map<string, { childName: string; subtotal: number }>();
		for (const item of props.cart.items()) {
			const group = map.get(item.childId) ?? {
				childName: item.childName,
				subtotal: 0,
			};
			group.subtotal += item.priceCents;
			map.set(item.childId, group);
		}
		return [...map.values()];
	};
	const disabled = () =>
		props.isSubmitting ||
		props.cart.itemCount() === 0 ||
		Boolean(
			props.cart.checkoutRecovery() &&
				!props.cart.checkoutRecovery()?.retryAllowed,
		) ||
		(!props.cart.checkoutSubmission() && !props.eligibility?.isCartEligible());
	return (
		<section aria-label="Registration cart">
			<Show when={props.cart.checkoutRecovery()}>
				{(recovery) => (
					<div class="parent-note parent-warning" role="status">
						<p>
							{checkoutRecoveryMessage(
								recovery(),
								Boolean(props.canRestoreCheckout),
							)}
						</p>
						<p>Checkout reference: {recovery().recoveryReference}.</p>
						<Button
							type="button"
							variant="secondary"
							disabled={props.isSubmitting}
							onClick={props.onRefreshCheckout}
						>
							Check checkout status
						</Button>
						<Show
							when={
								!props.canRestoreCheckout &&
								recovery().status === "resolved" &&
								["abandoned_unknown", "checkout_abandoned"].includes(
									recovery().reasonCode,
								)
							}
						>
							<Button
								type="button"
								variant="secondary"
								disabled={props.isSubmitting}
								onClick={props.onRestartCheckout}
							>
								Start a new checkout
							</Button>
						</Show>
					</div>
				)}
			</Show>
			<Show when={props.canRestoreCheckout}>
				<div class="parent-note parent-warning">
					<p>
						Your previous checkout is no longer available. Restore saved
						registrations to review and start a new checkout. Your current cart
						changes will be kept.
					</p>
					<p>
						If you already paid, contact the festival office before starting
						again. After restarting, use the new checkout instead of the old
						Shopify link.
					</p>
					<Button
						type="button"
						variant="secondary"
						disabled={props.isSubmitting}
						onClick={props.onRestoreCheckout}
					>
						{props.cart.checkoutRecovery()?.restartAllowed
							? "Start a new checkout"
							: "Restore saved registrations"}
					</Button>
				</div>
			</Show>
			<Show when={props.eligibility?.hasIneligibleItems()}>
				<div
					class="parent-note parent-warning cart-ineligible-banner"
					role="alert"
				>
					Some registrations cannot be checked out. They remain in your cart
					while you restore a prerequisite or remove the affected item.
				</div>
			</Show>
			<Show when={props.eligibility?.error()}>
				<div
					class="parent-note parent-warning cart-eligibility-error"
					role="alert"
				>
					{props.eligibility?.error()}{" "}
					<Button
						type="button"
						variant="secondary"
						onClick={() => void props.eligibility?.recheck()}
					>
						Retry eligibility
					</Button>
				</div>
			</Show>
			<Show when={props.error}>
				<p class="field-error cart-checkout-error-banner" role="alert">
					{props.error}
				</p>
			</Show>
			<Show
				when={props.cart.itemCount() > 0}
				fallback={
					<div class="parent-panel">
						<h2>Your cart is empty</h2>
						<p>Choose a class in Registration to get started.</p>
					</div>
				}
			>
				<div class="parent-content-grid">
					<div class="parent-panel">
						<For each={props.cart.items()}>
							{(item) => {
								const result = () =>
									props.eligibility?.getResult(item.childId, item.classId);
								return (
									<article class="parent-list-row">
										<div class="parent-row-main">
											<p class="parent-eyebrow">
												{item.childName}
												{item.performingGroupName
													? ` · Ensemble: ${item.performingGroupName}`
													: ""}
											</p>
											<h2>{item.className}</h2>
											<p>
												{item.divisionName} · {item.teacherName}
												{item.instrumentName ? ` · ${item.instrumentName}` : ""}
											</p>
											<For each={item.pieces}>
												{(piece) => (
													<p class="muted">
														{piece.title} · {piece.composer}
														{piece.movement ? ` · ${piece.movement}` : ""} ·{" "}
														{formatTotalDuration([piece])}
													</p>
												)}
											</For>
											<Show when={item.accompanistName}>
												<p class="muted">Accompanist: {item.accompanistName}</p>
											</Show>
											<CartItemBlockerMessage result={result()} />
											<Show
												when={props.cart.checkoutSubmission()}
												fallback={
													<Show when={result()?.isEligible}>
														<span class="parent-badge parent-status-available">
															Ready for checkout
														</span>
													</Show>
												}
											>
												<span class="parent-badge parent-status-neutral">
													Selection saved
												</span>
											</Show>
										</div>
										<div class="parent-row-actions">
											<strong>{formatPriceCents(item.priceCents)}</strong>
											<Show when={props.canJoinWaitlist(item)}>
												<Button
													type="button"
													variant="secondary"
													onClick={() => props.onJoinWaitlist(item)}
												>
													Join Waitlist
												</Button>
											</Show>
											<Button
												type="button"
												variant="secondary"
												disabled={
													props.isSubmitting ||
													Boolean(props.cart.checkoutSubmission())
												}
												onClick={() => {
													if (
														props.confirmRemoveItem?.(item.lineId) !== false
													) {
														props.cart.removeItem(item.lineId);
													}
												}}
											>
												Remove
											</Button>
										</div>
									</article>
								);
							}}
						</For>
					</div>
					<aside class="parent-side-summary parent-panel">
						<p class="parent-eyebrow">Order summary</p>
						<h2>{props.cart.itemCount()} registrations</h2>
						<dl class="parent-summary">
							<For each={groups()}>
								{(group) => (
									<>
										<dt>{group.childName}</dt>
										<dd>{formatPriceCents(group.subtotal)}</dd>
									</>
								)}
							</For>
							<dt>
								<strong>Total</strong>
							</dt>
							<dd>
								<strong>{props.cart.totalPriceFormatted()}</strong>
							</dd>
						</dl>
						<Button
							type="button"
							disabled={disabled()}
							onClick={props.onSubmitCheckout}
						>
							{props.isSubmitting
								? "Starting checkout…"
								: props.eligibility?.isEvaluating()
									? "Evaluating eligibility…"
									: "Continue to Checkout"}
						</Button>
						<p class="muted">
							Payment is completed securely with Shopify. Availability is
							checked again before checkout.
						</p>
					</aside>
				</div>
			</Show>
		</section>
	);
}
