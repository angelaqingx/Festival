import type { AdminCustomerChildItem } from "@festival/common";
import { createMemo, createSignal } from "solid-js";
import {
	type AdminCustomerSearchResult,
	archiveAdminCustomerChild,
	getAdminCustomerChildren,
	searchAdminCustomers,
	unarchiveAdminCustomerChild,
} from "../lib/api.js";

export interface AdminCustomerPerformersControllerOptions {
	slug: () => string;
	getIdToken?: () => string | undefined;
}

export function formatDate(iso: string | null): string {
	if (!iso) return "—";
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return iso;
	return date.toLocaleDateString();
}

export function formatPerformerBlockerBadges(
	child: Pick<
		AdminCustomerChildItem,
		"activeWaitlistCount" | "pendingCheckoutCount"
	>,
): string[] {
	const badges: string[] = [];
	if (child.activeWaitlistCount > 0) {
		const unit = child.activeWaitlistCount === 1 ? "entry" : "entries";
		badges.push(`${child.activeWaitlistCount} active waitlist ${unit}`);
	}
	if (child.pendingCheckoutCount > 0) {
		const unit = child.pendingCheckoutCount === 1 ? "checkout" : "checkouts";
		badges.push(`${child.pendingCheckoutCount} pending ${unit}`);
	}
	return badges;
}

function replaceChildInList(
	list: AdminCustomerChildItem[],
	updated: AdminCustomerChildItem,
): AdminCustomerChildItem[] {
	return list.map((item) => (item.id === updated.id ? updated : item));
}

export function createAdminCustomerPerformersController(
	options: AdminCustomerPerformersControllerOptions,
) {
	const [searchQuery, setSearchQuery] = createSignal("");
	const [isSearching, setIsSearching] = createSignal(false);
	const [searchResults, setSearchResults] = createSignal<
		AdminCustomerSearchResult[]
	>([]);
	const [selectedCustomer, setSelectedCustomer] =
		createSignal<AdminCustomerSearchResult | null>(null);
	const [children, setChildren] = createSignal<AdminCustomerChildItem[]>([]);
	const [isLoadingChildren, setIsLoadingChildren] = createSignal(false);
	const [actionChildId, setActionChildId] = createSignal<string | null>(null);
	const [confirmArchiveChildId, setConfirmArchiveChildId] = createSignal<
		string | null
	>(null);
	const [feedbackMessage, setFeedbackMessage] = createSignal<string | null>(
		null,
	);
	const [errorMessage, setErrorMessage] = createSignal<string | null>(null);

	let loadSeq = 0;

	const activePerformers = createMemo(() =>
		children().filter((child) => child.archivedAt === null),
	);
	const archivedPerformers = createMemo(() =>
		children().filter((child) => child.archivedAt !== null),
	);

	async function searchCustomers(): Promise<void> {
		if (actionChildId() !== null) return;
		const query = searchQuery().trim();
		if (query.length < 2) {
			setErrorMessage("Please enter at least 2 characters to search.");
			return;
		}
		loadSeq += 1;
		setSelectedCustomer(null);
		setChildren([]);
		setConfirmArchiveChildId(null);
		setIsLoadingChildren(false);
		setErrorMessage(null);
		setFeedbackMessage(null);
		setIsSearching(true);
		try {
			const res = await searchAdminCustomers(
				options.slug(),
				query,
				options.getIdToken?.(),
			);
			setSearchResults(res.customers);
			if (res.customers.length === 0) {
				setFeedbackMessage("No customers found matching that query.");
			}
		} catch (err) {
			setErrorMessage(
				err instanceof Error ? err.message : "Customer search failed.",
			);
		} finally {
			setIsSearching(false);
		}
	}

	async function loadCustomerChildren(customerId: string): Promise<void> {
		if (actionChildId() !== null) return;
		const requestId = ++loadSeq;
		setIsLoadingChildren(true);
		setErrorMessage(null);
		try {
			const res = await getAdminCustomerChildren(
				options.slug(),
				customerId,
				options.getIdToken?.(),
			);
			if (
				requestId !== loadSeq ||
				selectedCustomer()?.customerId !== customerId
			) {
				return;
			}
			setChildren(res.children);
		} catch (err) {
			if (
				requestId !== loadSeq ||
				selectedCustomer()?.customerId !== customerId
			) {
				return;
			}
			setErrorMessage(
				err instanceof Error
					? err.message
					: "Failed to load customer performers.",
			);
		} finally {
			if (requestId === loadSeq) {
				setIsLoadingChildren(false);
			}
		}
	}

	async function selectCustomer(
		customer: AdminCustomerSearchResult,
	): Promise<void> {
		if (actionChildId() !== null) return;
		setSelectedCustomer(customer);
		setChildren([]);
		setConfirmArchiveChildId(null);
		setFeedbackMessage(null);
		setErrorMessage(null);
		await loadCustomerChildren(customer.customerId);
	}

	function requestArchiveConfirmation(child: AdminCustomerChildItem): void {
		if (!child.canArchive || actionChildId() !== null) return;
		setErrorMessage(null);
		setConfirmArchiveChildId(child.id);
	}

	function cancelArchiveConfirmation(): void {
		if (actionChildId() !== null) return;
		setConfirmArchiveChildId(null);
	}

	async function confirmArchive(childId: string): Promise<void> {
		if (actionChildId() !== null) return;
		const customer = selectedCustomer();
		if (!customer) return;
		const target = children().find((item) => item.id === childId);
		if (!target?.canArchive) return;

		setActionChildId(childId);
		setErrorMessage(null);
		setFeedbackMessage(null);
		try {
			const res = await archiveAdminCustomerChild(
				options.slug(),
				customer.customerId,
				childId,
				options.getIdToken?.(),
			);
			if (selectedCustomer()?.customerId !== customer.customerId) return;
			setChildren((current) => replaceChildInList(current, res.child));
			setConfirmArchiveChildId(null);
			setFeedbackMessage(`Archived "${res.child.displayName}".`);
		} catch (err) {
			if (selectedCustomer()?.customerId !== customer.customerId) return;
			setErrorMessage(
				err instanceof Error ? err.message : "Failed to archive performer.",
			);
		} finally {
			setActionChildId(null);
		}
	}

	async function restoreChild(childId: string): Promise<void> {
		if (actionChildId() !== null) return;
		const customer = selectedCustomer();
		if (!customer) return;

		setActionChildId(childId);
		setErrorMessage(null);
		setFeedbackMessage(null);
		try {
			const res = await unarchiveAdminCustomerChild(
				options.slug(),
				customer.customerId,
				childId,
				options.getIdToken?.(),
			);
			if (selectedCustomer()?.customerId !== customer.customerId) return;
			setChildren((current) => replaceChildInList(current, res.child));
			setFeedbackMessage(`Restored "${res.child.displayName}".`);
		} catch (err) {
			if (selectedCustomer()?.customerId !== customer.customerId) return;
			setErrorMessage(
				err instanceof Error ? err.message : "Failed to restore performer.",
			);
		} finally {
			setActionChildId(null);
		}
	}

	return {
		searchQuery,
		setSearchQuery,
		isSearching,
		searchResults,
		selectedCustomer,
		children,
		activePerformers,
		archivedPerformers,
		isLoadingChildren,
		actionChildId,
		confirmArchiveChildId,
		feedbackMessage,
		errorMessage,
		searchCustomers,
		loadCustomerChildren,
		selectCustomer,
		requestArchiveConfirmation,
		cancelArchiveConfirmation,
		confirmArchive,
		restoreChild,
	};
}
