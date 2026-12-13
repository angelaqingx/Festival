// biome-ignore-all lint/a11y/useSemanticElements: Listing tables use the shared grid layout with explicit table roles.
// biome-ignore-all lint/a11y/useFocusableInteractive: Table rows and headers are static. The controls inside them are focusable.
import type { CustomerChildNameParts } from "@festival/common";
import { batch, createSignal, For, Show } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import type { FestivalAppController } from "../app/useFestivalAppController.js";
import { Button } from "../components/Button.js";
import { CUSTOMER_HELP_TEXT, HelpTooltip } from "../components/HelpTooltip.js";
import {
	type CustomerChildDto,
	createCustomerChild,
	getCustomerChildren,
	updateCustomerChild,
} from "../lib/api.js";
import { buildFestivalRegistrationPath } from "../lib/routes.js";
import { CustomerAccountPageLayout } from "./CustomerAccountPageLayout.js";

const EMPTY_NAME = { firstName: "", familyName: "", nickName: "" };
const PERFORMER_FORM_ID = "performer-form";

type PerformerEditor = {
	trigger: HTMLButtonElement;
	child?: CustomerChildDto;
};

function focusWithoutJump(element: HTMLElement) {
	element.focus({ preventScroll: true });
	const { top, bottom } = element.getBoundingClientRect();
	if (top < 0 || bottom > element.ownerDocument.documentElement.clientHeight) {
		element.scrollIntoView({
			block: "nearest",
			inline: "nearest",
			behavior: "instant",
		});
	}
}

export function childDisplayName(
	firstName: string,
	familyName: string,
	nickName: string,
): string {
	const name = `${firstName.trim()} ${familyName.trim()}`;
	const nickname = nickName.trim();
	return nickname ? `${name} "${nickname}"` : name;
}

export function legacyChildNameParts(
	displayName: string,
): CustomerChildNameParts {
	const trimmed = displayName.trim();
	// The old formatter did not escape quotes. Use the first opening delimiter and final quote.
	const nickname = /\s+"([\s\S]*)"$/.exec(trimmed);
	const name = nickname ? trimmed.slice(0, nickname.index) : trimmed;
	const [, firstName = "", familyName = ""] =
		/^(\S+)(?:\s+([\s\S]+))?$/.exec(name) ?? [];
	return { firstName, familyName, nickName: nickname?.[1] ?? "" };
}

export function CustomerChildrenPage(props: {
	slug: string;
	app?: FestivalAppController;
}) {
	const [children, setChildren] = createStore<CustomerChildDto[]>([]);
	const [editor, setEditor] = createSignal<PerformerEditor>();
	const editing = () => editor()?.child;
	const isAdding = () => Boolean(editor()) && !editing();
	const [loading, setLoading] = createSignal(true);
	const [saving, setSaving] = createSignal(false);
	const [status, setStatus] = createSignal("");
	const [error, setError] = createSignal("");
	const [formError, setFormError] = createSignal("");
	const [name, setName] = createStore<CustomerChildNameParts>({
		...EMPTY_NAME,
	});
	const [originalName, setOriginalName] = createSignal(EMPTY_NAME);
	const [nameFieldsStacked, setNameFieldsStacked] = createSignal(false);
	let csrfToken = "";
	const activeFestival = () =>
		props.app?.parentRegistration.activeFestival(props.slug);
	const birthdateOptional = () =>
		editing()?.hasCurrentValidAgeSnapshot === true;
	const nameChanged = () =>
		name.firstName.trim() !== originalName().firstName.trim() ||
		name.familyName.trim() !== originalName().familyName.trim() ||
		name.nickName.trim() !== originalName().nickName.trim();
	const nameRequired = () => !editing() || nameChanged();

	async function load() {
		const slug = props.slug;
		const token = csrfToken;
		const result = await getCustomerChildren(slug);
		if (slug === props.slug && token === csrfToken)
			setChildren(reconcile(result.children, { key: "id" }));
	}

	function closeForm() {
		const trigger = editor()?.trigger;
		setEditor(undefined);
		if (trigger?.isConnected) focusWithoutJump(trigger);
	}

	function openForm(trigger: HTMLButtonElement, child?: CustomerChildDto) {
		if (saving()) return;
		const current = editor();
		if (current?.trigger === trigger) {
			closeForm();
			return;
		}
		const previousTop = current && trigger.getBoundingClientRect().top;
		const parts = child
			? (child.nameParts ?? legacyChildNameParts(child.displayName))
			: EMPTY_NAME;
		batch(() => {
			setOriginalName({ ...parts });
			setName(parts);
			setFormError("");
			setEditor({ trigger, child });
		});
		if (previousTop !== undefined) {
			const shift = trigger.getBoundingClientRect().top - previousTop;
			if (shift)
				trigger.ownerDocument.defaultView?.scrollBy({
					top: shift,
					behavior: "instant",
				});
		}
		const firstInput = trigger.ownerDocument
			.getElementById(PERFORMER_FORM_ID)
			?.querySelector<HTMLInputElement>("input");
		if (firstInput) focusWithoutJump(firstInput);
	}

	async function savePerformer(form: HTMLFormElement) {
		const opened = editor();
		if (!opened || saving()) return;
		setFormError("");
		const dateValue = new FormData(form).get("birthdate");
		const birthday =
			typeof dateValue === "string" && dateValue ? dateValue : undefined;
		if (!birthday && !birthdateOptional()) {
			setFormError("Enter a birthdate.");
			return;
		}

		const child = opened.child;
		const nameParts = {
			firstName: name.firstName.trim(),
			familyName: name.familyName.trim(),
			nickName: name.nickName.trim(),
		};
		const hasNameChange = nameChanged();
		if (
			(!child || hasNameChange) &&
			(!nameParts.firstName || !nameParts.familyName)
		) {
			setFormError("Enter both a first name and a family name.");
			return;
		}
		if (child && !hasNameChange && !birthday) {
			closeForm();
			return;
		}

		setSaving(true);
		setStatus("");
		setError("");
		const slug = props.slug;
		const token = csrfToken;
		try {
			let updated: CustomerChildDto | undefined;
			if (child) {
				const response = await updateCustomerChild(slug, child.id, token, {
					nameParts: hasNameChange ? nameParts : undefined,
					birthday,
				});
				updated = response.child;
			} else if (birthday) {
				await createCustomerChild(slug, token, {
					displayName: childDisplayName(
						nameParts.firstName,
						nameParts.familyName,
						nameParts.nickName,
					),
					nameParts,
					birthday,
				});
			}
			if (slug !== props.slug || token !== csrfToken) return;
			if (updated) {
				const index = children.findIndex((item) => item.id === updated.id);
				if (index >= 0) setChildren(index, updated);
			}
			if (editor() === opened) closeForm();
			setStatus(child ? "Performer updated." : "Performer added.");
			if (!child) await load();
		} catch (reason) {
			if (slug !== props.slug || token !== csrfToken) return;
			const message = (reason as Error).message;
			if (editor() === opened) setFormError(message);
			else setError(message);
		} finally {
			setSaving(false);
		}
	}

	function PerformerForm() {
		return (
			<form
				id={PERFORMER_FORM_ID}
				class="customer-children-form"
				aria-labelledby="performer-form-title"
				aria-busy={saving()}
				onSubmit={(event) => {
					event.preventDefault();
					void savePerformer(event.currentTarget);
				}}
			>
				<div class="customer-children-form-heading">
					<h3 id="performer-form-title">
						{editing() ? "Edit performer" : "Add a performer"}
					</h3>
					<button
						type="button"
						class="customer-children-name-layout-toggle"
						classList={{ "is-stacked": nameFieldsStacked() }}
						aria-label={
							nameFieldsStacked()
								? "Show name fields side by side"
								: "Show name fields one per row"
						}
						aria-pressed={nameFieldsStacked()}
						onClick={() => setNameFieldsStacked((current) => !current)}
					/>
				</div>
				<div
					class="customer-children-name-fields"
					classList={{ "is-stacked": nameFieldsStacked() }}
				>
					<label class="field">
						<span>First Name</span>
						<input
							required={nameRequired()}
							readOnly={saving()}
							value={name.firstName}
							onInput={(event) =>
								setName("firstName", event.currentTarget.value)
							}
						/>
					</label>
					<label class="field">
						<span>Family Name</span>
						<input
							required={nameRequired()}
							readOnly={saving()}
							value={name.familyName}
							onInput={(event) =>
								setName("familyName", event.currentTarget.value)
							}
						/>
					</label>
					<label class="field">
						<span>
							Nick Name{" "}
							<em class="customer-children-name-optional">(optional)</em>
						</span>
						<input
							readOnly={saving()}
							value={name.nickName}
							onInput={(event) =>
								setName("nickName", event.currentTarget.value)
							}
						/>
					</label>
				</div>
				<div class="field">
					<div class="field-help-header">
						<label for="performer-birthdate">
							<Show when={birthdateOptional()}>
								<span class="customer-children-age-check" aria-hidden="true">
									✓
								</span>{" "}
								<span class="sr-only">Age verification current. </span>
							</Show>
							Birthdate
							<Show when={birthdateOptional()}>
								{" "}
								<em class="customer-children-name-optional">(optional)</em>
							</Show>
						</label>
						<HelpTooltip
							id="performer-birthdate-help"
							label="About birthdate and age verification"
							text={CUSTOMER_HELP_TEXT.ageVerification}
						/>
					</div>
					<input
						id="performer-birthdate"
						name="birthdate"
						required={!birthdateOptional()}
						readOnly={saving()}
						type="date"
						autocomplete="off"
						aria-describedby="performer-birthdate-format"
					/>
					<small id="performer-birthdate-format" class="muted">
						mm/dd/yyyy
					</small>
				</div>
				<Show when={formError()}>
					<p class="error-text" role="alert">
						{formError()}
					</p>
				</Show>
				<div class="stack-actions">
					<Button type="submit" disabled={saving()}>
						{saving()
							? "Saving…"
							: editing()
								? "Save changes"
								: "Add Performer"}
					</Button>
					<Button
						type="button"
						variant="secondary"
						onClick={closeForm}
						disabled={saving()}
					>
						Cancel
					</Button>
				</div>
			</form>
		);
	}

	return (
		<CustomerAccountPageLayout
			slug={props.slug}
			onAuthenticated={(session) => {
				csrfToken = session.csrfToken;
				setEditor(undefined);
				setChildren([]);
				setLoading(true);
				setStatus("");
				setError("");
				const token = csrfToken;
				void load()
					.catch((reason) => {
						if (token === csrfToken) setError((reason as Error).message);
					})
					.finally(() => {
						if (token === csrfToken) setLoading(false);
					});
			}}
			onUnauthenticated={() => {
				csrfToken = "";
				setEditor(undefined);
				setChildren([]);
				setStatus("");
			}}
		>
			{() => (
				<>
					<div class="parent-page-heading">
						<p class="eyebrow">Your family</p>
						<h1>Performers</h1>
						<p class="muted">
							Manage your children’s records. Choose their classes separately in
							Registration.
						</p>
					</div>
					<div class="parent-section-heading">
						<h2 id="performers-title">Your performers</h2>
						<Button
							type="button"
							aria-expanded={isAdding()}
							aria-controls={isAdding() ? PERFORMER_FORM_ID : undefined}
							onClick={(event) => openForm(event.currentTarget)}
							disabled={loading()}
							aria-disabled={saving() || undefined}
						>
							Add Performer
						</Button>
					</div>
					<Show when={isAdding()}>
						<div class="customer-children-add-form">
							<PerformerForm />
						</div>
					</Show>
					<div
						class="listing-table customer-children-table"
						role="table"
						aria-labelledby="performers-title"
						aria-busy={loading()}
					>
						<div class="listing-table-header" role="row">
							<span role="columnheader">Name</span>
							<span role="columnheader">Age Verification</span>
							<span role="columnheader" class="customer-children-edit-column">
								Edit
							</span>
						</div>
						<For
							each={children}
							fallback={
								<div role="row">
									<div class="listing-table-empty" role="cell" aria-colspan={3}>
										{loading()
											? "Loading performers…"
											: error()
												? "Performers unavailable."
												: "No performers yet."}
									</div>
								</div>
							}
						>
							{(child) => {
								const isEditing = () => editing()?.id === child.id;
								return (
									<>
										<div class="listing-table-row" role="row">
											<strong role="cell">{child.displayName}</strong>
											<div role="cell" class="customer-child-status">
												<span
													class={
														child.hasCurrentValidAgeSnapshot
															? "badge badge-active"
															: "badge badge-rejected"
													}
												>
													<span aria-hidden="true">
														{child.hasCurrentValidAgeSnapshot ? "Age" : "NA"}
													</span>
													<span class="sr-only">
														{child.hasCurrentValidAgeSnapshot
															? "Age verification current"
															: "Age verification needed"}
													</span>
												</span>
												<HelpTooltip
													id={`child-age-verification-help-${child.id}`}
													label="About age verification"
													text={CUSTOMER_HELP_TEXT.ageVerification}
												/>
											</div>
											<div role="cell" class="customer-children-edit-column">
												<button
													type="button"
													class="secondary-button customer-children-edit"
													aria-label={`Edit ${child.displayName}`}
													aria-expanded={isEditing()}
													aria-controls={
														isEditing() ? PERFORMER_FORM_ID : undefined
													}
													onClick={(event) =>
														openForm(event.currentTarget, child)
													}
													aria-disabled={saving() || undefined}
												>
													<span aria-hidden="true">✎</span>
												</button>
											</div>
										</div>
										<Show when={isEditing()}>
											<div class="customer-children-form-row" role="row">
												<div role="cell" aria-colspan={3}>
													<PerformerForm />
												</div>
											</div>
										</Show>
									</>
								);
							}}
						</For>
					</div>
					<Show when={status()}>
						<p role="status">{status()}</p>
					</Show>
					<Show when={error()}>
						<p class="error-text" role="alert">
							{error()}
						</p>
					</Show>
					<Show when={children.length > 0}>
						<p class="muted">
							Need to remove a duplicate performer? Contact an administrator to
							archive it.
						</p>
					</Show>
					<Show when={activeFestival() && children.length > 0}>
						<a
							class="parent-continue-link"
							href={buildFestivalRegistrationPath(
								props.slug,
								activeFestival() ?? "",
							)}
							onClick={(event) => {
								if (
									event.button !== 0 ||
									event.metaKey ||
									event.ctrlKey ||
									event.shiftKey ||
									event.altKey
								)
									return;
								event.preventDefault();
								props.app?.navigate(
									buildFestivalRegistrationPath(
										props.slug,
										activeFestival() ?? "",
									),
								);
							}}
						>
							Continue Registration →
						</a>
					</Show>
				</>
			)}
		</CustomerAccountPageLayout>
	);
}
