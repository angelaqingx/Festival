import type { AdminAbandonedClassCart } from "@festival/common";
import {
	createEffect,
	createSignal,
	For,
	on,
	onCleanup,
	onMount,
	Show,
} from "solid-js";
import {
	clearAdminAbandonedClassCart,
	listAdminAbandonedClassCarts,
} from "../lib/api/class-checkout-recovery.js";
import { ApiError } from "../lib/api/client.js";
import {
	formatRecoveryTime,
	recoveryErrorMessage,
} from "../pages/adminClassCheckoutRecoveryHelpers.js";
import { Button } from "./Button.js";
import { ModalBackdrop } from "./ModalBackdrop.js";

type CartLookup = Parameters<typeof listAdminAbandonedClassCarts>[1];

interface ClearCartDialogProps {
	cart: AdminAbandonedClassCart;
	saving: boolean;
	error: string | null;
	onCancel: () => void;
	onConfirm: () => void;
}

function ClearCartDialog(props: ClearCartDialogProps) {
	const [confirmed, setConfirmed] = createSignal(false);
	const customer = () =>
		[props.cart.customerName, props.cart.customerEmail]
			.filter(Boolean)
			.join(" · ") || props.cart.customerId;
	let cancelButton: HTMLButtonElement | undefined;
	onMount(() => cancelButton?.focus?.());

	return (
		<ModalBackdrop>
			<section
				class="modal-card panel flow-panel class-modal-card"
				role="dialog"
				aria-modal="true"
				aria-labelledby="clear-abandoned-cart-title"
				onKeyDown={(event) => {
					if (event.key === "Escape" && !props.saving) props.onCancel();
				}}
			>
				<header class="class-modal-header">
					<h3 id="clear-abandoned-cart-title">Clear abandoned cart?</h3>
					<p>
						Clearing <code>{props.cart.recoveryReference}</code> releases its
						registration hold in Festival.
					</p>
				</header>
				<dl>
					<dt>Customer</dt>
					<dd>{customer()}</dd>
					<dt>
						Shopify checkout attribute <code>festival_checkout_intent_id</code>
					</dt>
					<dd>
						<code>{props.cart.correlationId}</code>
					</dd>
				</dl>
				<form
					class="flow-panel"
					onSubmit={(event) => {
						event.preventDefault();
						if (confirmed() && !props.saving) props.onConfirm();
					}}
				>
					<label class="field-checkbox">
						<input
							type="checkbox"
							checked={confirmed()}
							disabled={props.saving}
							onChange={(event) => setConfirmed(event.currentTarget.checked)}
						/>
						<span>
							I verified in Shopify that this cart was abandoned and has no
							attached payment that needs to be refunded.
						</span>
					</label>
					<Show when={props.error}>
						<p class="field-error" role="alert">
							{props.error}
						</p>
					</Show>
					<div class="class-modal-actions">
						<Button
							ref={cancelButton}
							type="button"
							variant="secondary"
							disabled={props.saving}
							onClick={props.onCancel}
						>
							Cancel
						</Button>
						<Button type="submit" disabled={!confirmed() || props.saving}>
							{props.saving ? "Clearing…" : "Confirm and clear"}
						</Button>
					</div>
				</form>
			</section>
		</ModalBackdrop>
	);
}

interface AbandonedClassCartsProps {
	slug: string;
	customer?: {
		customerId: string;
		name: string | null;
		email: string | null;
	} | null;
	completedSweeps: number;
	onCleared: () => void;
}

export function AdminAbandonedClassCarts(props: AbandonedClassCartsProps) {
	const [reference, setReference] = createSignal("");
	const [lookup, setLookup] = createSignal<CartLookup | null>(null);
	const [carts, setCarts] = createSignal<AdminAbandonedClassCart[]>([]);
	const [loading, setLoading] = createSignal(false);
	const [loadError, setLoadError] = createSignal<string | null>(null);
	const [notice, setNotice] = createSignal<string | null>(null);
	const [feedback, setFeedback] = createSignal<string | null>(null);
	const [target, setTarget] = createSignal<AdminAbandonedClassCart | null>(
		null,
	);
	const [saving, setSaving] = createSignal(false);
	const [dialogError, setDialogError] = createSignal<string | null>(null);
	let latestLookup = 0;
	let scope = 0;

	onCleanup(() => {
		latestLookup += 1;
		scope += 1;
	});

	async function load(slug: string, filter: CartLookup) {
		const request = ++latestLookup;
		setLookup(filter);
		setCarts([]);
		setLoading(true);
		setLoadError(null);
		try {
			const result = await listAdminAbandonedClassCarts(slug, filter);
			if (request === latestLookup) setCarts(result.carts);
		} catch (error) {
			if (request === latestLookup) setLoadError(recoveryErrorMessage(error));
		} finally {
			if (request === latestLookup) setLoading(false);
		}
	}

	function resetLookup() {
		latestLookup += 1;
		setLookup(null);
		setCarts([]);
		setLoading(false);
		setLoadError(null);
		setNotice(null);
		setFeedback(null);
		setTarget(null);
		setDialogError(null);
	}

	function showCustomerCarts() {
		setReference("");
		resetLookup();
		const customerId = props.customer?.customerId;
		if (props.slug && customerId) void load(props.slug, { customerId });
	}

	createEffect(
		on([() => props.slug, () => props.customer?.customerId], () => {
			scope += 1;
			setSaving(false);
			showCustomerCarts();
		}),
	);
	createEffect(
		on(
			() => props.completedSweeps,
			() => {
				const filter = lookup();
				if (props.slug && filter) void load(props.slug, filter);
			},
			{ defer: true },
		),
	);

	function searchReference(event: SubmitEvent) {
		event.preventDefault();
		if (saving() || !props.slug) return;
		resetLookup();
		const recoveryReference = reference().trim().toUpperCase();
		if (!/^CCR-[0-9A-F]{12}$/.test(recoveryReference)) {
			setLoadError("Enter the full checkout reference beginning with CCR-.");
			return;
		}
		void load(props.slug, { recoveryReference });
	}

	async function clearCart() {
		const cart = target();
		const filter = lookup();
		if (!cart || !filter || saving()) return;
		const slug = props.slug;
		const actionScope = scope;
		const isCurrent = () => scope === actionScope && props.slug === slug;
		setSaving(true);
		setDialogError(null);
		setNotice(null);
		setFeedback(null);
		try {
			await clearAdminAbandonedClassCart(slug, cart.recoveryReference, {
				expectedGeneration: cart.generation,
				confirmNoPayment: true,
			});
			if (!isCurrent()) return;
			setTarget(null);
			setFeedback(
				`Cleared ${cart.recoveryReference}. Its registration hold was released.`,
			);
			void load(slug, filter);
			props.onCleared();
		} catch (error) {
			if (!isCurrent()) return;
			if (error instanceof ApiError && error.status === 409) {
				setTarget(null);
				setNotice(recoveryErrorMessage(error));
				void load(slug, filter);
			} else {
				setDialogError(recoveryErrorMessage(error));
			}
		} finally {
			if (isCurrent()) setSaving(false);
		}
	}

	return (
		<section class="flow-panel" aria-labelledby="abandoned-carts-title">
			<h4 id="abandoned-carts-title">Clear abandoned carts</h4>
			<p class="muted">
				Select a customer above or look up an expired cart by its checkout
				reference.
			</p>
			<form
				aria-label="Find an abandoned cart"
				class="customer-search-form"
				onSubmit={searchReference}
			>
				<label class="field">
					<span>Checkout reference</span>
					<input
						type="text"
						placeholder="CCR-…"
						autocomplete="off"
						value={reference()}
						onInput={(event) => setReference(event.currentTarget.value)}
					/>
				</label>
				<Button variant="secondary" type="submit" disabled={saving()}>
					Find cart
				</Button>
			</form>
			<Show when={props.customer && !("customerId" in (lookup() ?? {}))}>
				<div>
					<Button
						variant="secondary"
						type="button"
						disabled={saving()}
						onClick={showCustomerCarts}
					>
						Show carts for{" "}
						{props.customer?.name ??
							props.customer?.email ??
							"selected customer"}
					</Button>
				</div>
			</Show>
			<Show when={loadError() ?? notice()}>
				<p class="field-error" role="alert">
					{loadError() ?? notice()}
				</p>
			</Show>
			<Show when={feedback()}>
				<div class="alert alert-success" role="status">
					<p>{feedback()}</p>
				</div>
			</Show>
			<Show when={loading()}>
				<p class="muted" role="status">
					Looking up abandoned carts…
				</p>
			</Show>
			<Show
				when={
					lookup() &&
					!loading() &&
					!loadError() &&
					carts().length === 0 &&
					!feedback()
				}
			>
				<p class="muted">No eligible abandoned carts found.</p>
			</Show>
			<Show when={carts().length > 0}>
				<div class="table-container">
					<table class="admin-table">
						<thead>
							<tr>
								<th>Checkout reference</th>
								<th>Expired</th>
								<th>Action</th>
							</tr>
						</thead>
						<tbody>
							<For each={carts()}>
								{(cart) => (
									<tr>
										<td>
											<code>{cart.recoveryReference}</code>
										</td>
										<td>{formatRecoveryTime(cart.expiresAtIso)}</td>
										<td>
											<Button
												type="button"
												variant="secondary"
												disabled={saving()}
												onClick={() => {
													setDialogError(null);
													setTarget(cart);
												}}
											>
												Clear cart
											</Button>
										</td>
									</tr>
								)}
							</For>
						</tbody>
					</table>
				</div>
			</Show>
			<Show when={target()} keyed>
				{(cart) => (
					<ClearCartDialog
						cart={cart}
						saving={saving()}
						error={dialogError()}
						onCancel={() => setTarget(null)}
						onConfirm={() => void clearCart()}
					/>
				)}
			</Show>
		</section>
	);
}
