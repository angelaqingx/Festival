import { createSignal, For, Show } from "solid-js";
import type { FestivalAppController } from "../app/useFestivalAppController.js";
import { Button } from "../components/Button.js";
import { CUSTOMER_HELP_TEXT, HelpTooltip } from "../components/HelpTooltip.js";
import {
	type CustomerChildDto,
	createCustomerChild,
	getCustomerChildren,
	refreshCustomerChildAgeSnapshot,
} from "../lib/api.js";
import { buildFestivalRegistrationPath } from "../lib/routes.js";
import { CustomerAccountPageLayout } from "./CustomerAccountPageLayout.js";
import {
	createChildAgeEditor,
	createChildNameEditor,
	mergeUpdatedChild,
} from "./customerChildrenEditors.js";

export { createChildAgeEditor, createChildNameEditor, mergeUpdatedChild };

export function childDisplayName(
	firstName: string,
	familyName: string,
	nickName: string,
): string {
	const name = `${firstName.trim()} ${familyName.trim()}`;
	const nickname = nickName.trim();
	return nickname ? `${name} "${nickname}"` : name;
}

export function CustomerChildrenPage(props: {
	slug: string;
	app?: FestivalAppController;
}) {
	const [children, setChildren] = createSignal<CustomerChildDto[]>([]);
	const [isAdding, setIsAdding] = createSignal(false);
	const [status, setStatus] = createSignal("");
	const activeFestival = () =>
		props.app?.parentRegistration.activeFestival(props.slug);
	const [firstName, setFirstName] = createSignal("");
	const [familyName, setFamilyName] = createSignal("");
	const [nickName, setNickName] = createSignal("");
	const [nameFieldsStacked, setNameFieldsStacked] = createSignal(false);
	const [birthday, setBirthday] = createSignal("");
	const [error, setError] = createSignal("");
	let csrfToken = "";
	const [refreshingChildId, setRefreshingChildId] = createSignal("");
	const [refreshBirthday, setRefreshBirthday] = createSignal("");
	const nameEditor = createChildNameEditor({
		slug: () => props.slug,
		getCsrfToken: () => csrfToken,
		isBusy: () => ageEditor.saving(),
		onStartEdit: () => {
			ageEditor.cancelEdit();
			setStatus("");
			setError("");
		},
		onError: () => {
			setStatus("");
		},
		onUpdated: (updatedChild) => {
			setChildren((current) => mergeUpdatedChild(current, updatedChild));
			setError("");
			setStatus("Performer name updated.");
		},
	});
	const ageEditor = createChildAgeEditor({
		slug: () => props.slug,
		getCsrfToken: () => csrfToken,
		isBusy: () => nameEditor.saving(),
		onStartEdit: () => {
			nameEditor.cancelEdit();
			setStatus("");
			setError("");
		},
		onError: () => {
			setStatus("");
		},
		onUpdated: async () => {
			await load();
			setError("");
			setStatus("Performer age updated.");
		},
	});
	const isEditorSaving = () => nameEditor.saving() || ageEditor.saving();
	async function load() {
		setChildren((await getCustomerChildren(props.slug)).children);
		setError("");
	}
	return (
		<CustomerAccountPageLayout
			slug={props.slug}
			onAuthenticated={(session) => {
				csrfToken = session.csrfToken;
				void load().catch((reason) => {
					setStatus("");
					setError((reason as Error).message);
				});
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
						<h2>Your performers</h2>
						<Button type="button" onClick={() => setIsAdding(true)}>
							Add Performer
						</Button>
					</div>
					<Show when={status()}>
						<p role="status">{status()}</p>
					</Show>
					<div class="parent-performer-list">
						<For each={children()}>
							{(child) => (
								<>
									<div class="customer-child-status parent-performer-row">
										<p>
											<strong>{child.displayName}</strong>
											<span class="muted">
												{" "}
												—{" "}
												{child.hasCurrentValidAgeSnapshot
													? "Age verification current"
													: "Age verification needs refresh"}
											</span>
											<HelpTooltip
												id={`child-age-verification-help-${child.id}`}
												label="About age verification"
												text={CUSTOMER_HELP_TEXT.ageVerification}
											/>
										</p>
										<Show when={nameEditor.editingChildId() !== child.id}>
											<Button
												type="button"
												variant="secondary"
												disabled={isEditorSaving()}
												aria-label={`Edit name for ${child.displayName}`}
												onClick={() => nameEditor.startEdit(child)}
											>
												Edit name
											</Button>
										</Show>
										<Show
											when={
												child.hasCurrentValidAgeSnapshot &&
												ageEditor.editingChildId() !== child.id
											}
										>
											<Button
												type="button"
												variant="secondary"
												disabled={isEditorSaving()}
												aria-label={`Update age for ${child.displayName}`}
												onClick={() => ageEditor.startEdit(child)}
											>
												Update age
											</Button>
										</Show>
									</div>
									<Show when={nameEditor.editingChildId() === child.id}>
										<form
											class="customer-child-edit-form"
											onSubmit={(event) => {
												event.preventDefault();
												void nameEditor.saveEdit();
											}}
										>
											<label class="field">
												<span>Performer Name</span>
												<input
													value={nameEditor.draftName()}
													disabled={nameEditor.saving()}
													onInput={(event) =>
														nameEditor.setDraftName(event.currentTarget.value)
													}
												/>
											</label>
											<Button type="submit" disabled={nameEditor.saving()}>
												{nameEditor.saving() ? "Saving..." : "Save"}
											</Button>
											<Button
												type="button"
												variant="secondary"
												disabled={nameEditor.saving()}
												onClick={() => nameEditor.cancelEdit()}
											>
												Cancel
											</Button>
											<Show when={nameEditor.editError()}>
												<p role="alert">{nameEditor.editError()}</p>
											</Show>
										</form>
									</Show>
									<Show
										when={
											child.hasCurrentValidAgeSnapshot &&
											ageEditor.editingChildId() === child.id
										}
									>
										<form
											class="customer-child-edit-form"
											onSubmit={(event) => {
												event.preventDefault();
												void ageEditor.saveEdit();
											}}
										>
											<label class="field">
												<span>Birthday</span>
												<input
													type="date"
													value={ageEditor.draftBirthday()}
													disabled={ageEditor.saving()}
													onInput={(event) =>
														ageEditor.setDraftBirthday(
															event.currentTarget.value,
														)
													}
												/>
											</label>
											<p class="muted">
												Your birthday is used only to verify age eligibility and
												is never saved. Updating age may affect class
												eligibility.
											</p>
											<Button type="submit" disabled={ageEditor.saving()}>
												{ageEditor.saving() ? "Saving..." : "Save age"}
											</Button>
											<Button
												type="button"
												variant="secondary"
												disabled={ageEditor.saving()}
												onClick={() => ageEditor.cancelEdit()}
											>
												Cancel
											</Button>
											<Show when={ageEditor.editError()}>
												<p role="alert">{ageEditor.editError()}</p>
											</Show>
										</form>
									</Show>
									{!child.hasCurrentValidAgeSnapshot && (
										<form
											onSubmit={(event) => {
												event.preventDefault();
												void refreshCustomerChildAgeSnapshot(
													props.slug,
													child.id,
													csrfToken,
													refreshBirthday(),
												)
													.then(() => {
														setRefreshBirthday("");
														setRefreshingChildId("");
														setError("");
														return load();
													})
													.catch((reason) => {
														setStatus("");
														setError((reason as Error).message);
													});
											}}
										>
											<Button
												type="button"
												disabled={isEditorSaving()}
												onClick={() => {
													setStatus("");
													setError("");
													setRefreshingChildId(child.id);
												}}
											>
												Refresh age
											</Button>
											{refreshingChildId() === child.id && (
												<>
													<input
														required
														type="date"
														value={refreshBirthday()}
														onInput={(event) =>
															setRefreshBirthday(event.currentTarget.value)
														}
													/>
													<Button type="submit">Save age</Button>
												</>
											)}
										</form>
									)}
								</>
							)}
						</For>
					</div>
					<Show when={children().length > 0}>
						<p class="muted">
							Need to remove a duplicate performer? Contact an administrator to
							archive it.
						</p>
					</Show>
					<Show when={activeFestival() && children().length > 0}>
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
					<Show when={isAdding() || children().length === 0}>
						<h2>Add a performer</h2>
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
						<form
							class="customer-children-form"
							onSubmit={(event) => {
								event.preventDefault();
								void createCustomerChild(props.slug, csrfToken, {
									displayName: childDisplayName(
										firstName(),
										familyName(),
										nickName(),
									),
									birthday: birthday(),
								})
									.then(() => {
										setFirstName("");
										setFamilyName("");
										setNickName("");
										setBirthday("");
										setIsAdding(false);
										setError("");
										setStatus("Performer added.");
										return load();
									})
									.catch((reason) => {
										setStatus("");
										setError((reason as Error).message);
									});
							}}
						>
							<div
								class="customer-children-name-fields"
								classList={{ "is-stacked": nameFieldsStacked() }}
							>
								<label class="field">
									<span>First Name</span>
									<input
										required
										value={firstName()}
										onInput={(event) => setFirstName(event.currentTarget.value)}
									/>
								</label>
								<label class="field">
									<span>Family Name</span>
									<input
										required
										value={familyName()}
										onInput={(event) =>
											setFamilyName(event.currentTarget.value)
										}
									/>
								</label>
								<label class="field">
									<span>
										Nick Name{" "}
										<em class="customer-children-name-optional">(optional)</em>
									</span>
									<input
										value={nickName()}
										onInput={(event) => setNickName(event.currentTarget.value)}
									/>
								</label>
							</div>
							<div class="field">
								<div class="field-help-header">
									<label for="add-performer-birthday">Birthday</label>
									<HelpTooltip
										id="add-performer-birthday-help"
										label="About birthday and age verification"
										text={CUSTOMER_HELP_TEXT.ageVerification}
									/>
								</div>
								<input
									id="add-performer-birthday"
									required
									type="date"
									value={birthday()}
									onInput={(event) => setBirthday(event.currentTarget.value)}
								/>
							</div>
							<Button type="submit">Add Performer</Button>
						</form>
					</Show>
					{error() && <p role="alert">{error()}</p>}
				</>
			)}
		</CustomerAccountPageLayout>
	);
}
