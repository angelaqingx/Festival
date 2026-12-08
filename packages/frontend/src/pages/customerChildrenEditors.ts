import { createSignal } from "solid-js";
import {
	type CustomerChildDto,
	refreshCustomerChildAgeSnapshot,
	updateCustomerChild,
} from "../lib/api.js";

export function mergeUpdatedChild(
	current: CustomerChildDto[],
	updatedChild: Pick<CustomerChildDto, "id" | "displayName"> &
		Partial<Pick<CustomerChildDto, "hasCurrentValidAgeSnapshot">>,
): CustomerChildDto[] {
	return current.map((item) =>
		item.id === updatedChild.id
			? {
					...item,
					displayName: updatedChild.displayName,
					hasCurrentValidAgeSnapshot:
						updatedChild.hasCurrentValidAgeSnapshot ??
						item.hasCurrentValidAgeSnapshot,
				}
			: item,
	);
}

export function createChildNameEditor(options: {
	slug: () => string;
	getCsrfToken: () => string;
	onUpdated: (child: CustomerChildDto) => void;
	onStartEdit?: () => void;
	onError?: (message: string) => void;
	isBusy?: () => boolean;
}) {
	const [editingChildId, setEditingChildId] = createSignal("");
	const [draftName, setDraftName] = createSignal("");
	const [saving, setSaving] = createSignal(false);
	const [editError, setEditError] = createSignal("");

	function startEdit(child: CustomerChildDto) {
		if (saving() || options.isBusy?.()) return;
		options.onStartEdit?.();
		setEditingChildId(child.id);
		setDraftName(child.displayName);
		setEditError("");
	}

	function cancelEdit() {
		if (saving()) return;
		setEditingChildId("");
		setDraftName("");
		setEditError("");
	}

	async function saveEdit() {
		const childId = editingChildId();
		if (!childId || saving()) return;
		const trimmed = draftName().trim();
		if (!trimmed) {
			const message = "Performer name is required.";
			setEditError(message);
			options.onError?.(message);
			return;
		}
		setSaving(true);
		setEditError("");
		try {
			const response = await updateCustomerChild(
				options.slug(),
				childId,
				options.getCsrfToken(),
				{ displayName: trimmed },
			);
			options.onUpdated(response.child);
			setEditingChildId("");
			setDraftName("");
		} catch (reason) {
			const message = (reason as Error).message;
			setEditError(message);
			options.onError?.(message);
		} finally {
			setSaving(false);
		}
	}

	return {
		editingChildId,
		draftName,
		setDraftName,
		saving,
		editError,
		startEdit,
		cancelEdit,
		saveEdit,
	};
}

export function createChildAgeEditor(options: {
	slug: () => string;
	getCsrfToken: () => string;
	onUpdated: () => Promise<void> | void;
	onStartEdit?: () => void;
	onError?: (message: string) => void;
	isBusy?: () => boolean;
}) {
	const [editingChildId, setEditingChildId] = createSignal("");
	const [draftBirthday, setDraftBirthday] = createSignal("");
	const [saving, setSaving] = createSignal(false);
	const [editError, setEditError] = createSignal("");

	function startEdit(child: CustomerChildDto) {
		if (saving() || options.isBusy?.()) return;
		options.onStartEdit?.();
		setEditingChildId(child.id);
		setDraftBirthday("");
		setEditError("");
	}

	function cancelEdit() {
		if (saving()) return;
		setEditingChildId("");
		setDraftBirthday("");
		setEditError("");
	}

	async function saveEdit() {
		const childId = editingChildId();
		if (!childId || saving()) return;
		const trimmed = draftBirthday().trim();
		if (!trimmed) {
			const message = "Birthday is required.";
			setEditError(message);
			options.onError?.(message);
			return;
		}
		setSaving(true);
		setEditError("");
		try {
			await refreshCustomerChildAgeSnapshot(
				options.slug(),
				childId,
				options.getCsrfToken(),
				trimmed,
			);
			await options.onUpdated();
			setEditingChildId("");
			setDraftBirthday("");
		} catch (reason) {
			const message = (reason as Error).message;
			setEditError(message);
			options.onError?.(message);
		} finally {
			setSaving(false);
		}
	}

	return {
		editingChildId,
		draftBirthday,
		setDraftBirthday,
		saving,
		editError,
		startEdit,
		cancelEdit,
		saveEdit,
	};
}
