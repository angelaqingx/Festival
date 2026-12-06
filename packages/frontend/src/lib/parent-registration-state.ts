import type { RepertoirePiece } from "@festival/common";
import { type Accessor, batch, createSignal, type Setter } from "solid-js";
import {
	clearPersistedRegistrationWorkspace,
	clearPersistedRegistrationWorkspacesForOrg,
	readPersistedRegistrationWorkspace,
	writePersistedRegistrationWorkspace,
} from "../domains/registration/registrationWorkspaceStorage.js";
import {
	clearCartCheckoutIdempotencyKey,
	getOrCreateCartCheckoutIdempotencyKey,
} from "../pages/checkoutIdempotency.js";
import type { RepertoirePieceDraft } from "../pages/festivalRegistrationHelpers.js";
import {
	createRegistrationCart,
	type RegistrationCartState,
} from "../pages/registrationCartState.js";

export {
	clearCartCheckoutIdempotencyKey,
	getOrCreateCartCheckoutIdempotencyKey,
};

export interface ClassDraftScope {
	childId: string;
	divisionId: string;
	teacherId: string;
	classId: string;
}

export interface ClassRegistrationDraft {
	instrumentId: Accessor<string>;
	setInstrumentId: Setter<string>;
	accompanistId: Accessor<string>;
	setAccompanistId: Setter<string>;
	pieces: Accessor<RepertoirePiece[]>;
	setPieces: Setter<RepertoirePiece[]>;
	pieceDraft: Accessor<RepertoirePieceDraft | null>;
	setPieceDraft: Setter<RepertoirePieceDraft | null>;
	activePieceIndex: Accessor<number | null | undefined>;
	setActivePieceIndex: Setter<number | null | undefined>;
	clear: () => void;
}

export interface WaitlistFormDraft {
	name: string;
	email: string;
	phone: string;
	consent: boolean;
}

export interface ParentRegistrationWorkspace {
	cart: RegistrationCartState;
	childId: Accessor<string>;
	setChildId: Setter<string>;
	divisionId: Accessor<string>;
	setDivisionId: Setter<string>;
	teacherId: Accessor<string>;
	setTeacherId: Setter<string>;
	classDraft: (scope: ClassDraftScope) => ClassRegistrationDraft;
	birthdayDraft: (childId: string) => string;
	setBirthdayDraft: (childId: string, value: string) => void;
	waitlistDraft: (childId: string, classId: string) => WaitlistFormDraft | null;
	setWaitlistDraft: (
		childId: string,
		classId: string,
		draft: WaitlistFormDraft | null,
	) => void;
}

function createClassRegistrationDraft(): ClassRegistrationDraft {
	const [instrumentId, setInstrumentId] = createSignal("");
	const [accompanistId, setAccompanistId] = createSignal("");
	const [pieces, setPieces] = createSignal<RepertoirePiece[]>([]);
	const [pieceDraft, setPieceDraft] = createSignal<RepertoirePieceDraft | null>(
		null,
	);
	const [activePieceIndex, setActivePieceIndex] = createSignal<
		number | null | undefined
	>(undefined);
	return {
		instrumentId,
		setInstrumentId,
		accompanistId,
		setAccompanistId,
		pieces,
		setPieces,
		pieceDraft,
		setPieceDraft,
		activePieceIndex,
		setActivePieceIndex,
		clear: () => {
			setInstrumentId("");
			setAccompanistId("");
			setPieces([]);
			setPieceDraft(null);
			setActivePieceIndex(undefined);
		},
	};
}

/** Parent navigation state lives only for this application instance. */
export function createParentRegistrationState() {
	const workspaces = new Map<string, ParentRegistrationWorkspace>();
	const workspaceClearers = new Map<string, () => void>();
	const workspaceHydrators = new Map<string, (sessionToken: string) => void>();
	const sessionTokens = new Map<string, string>();
	const [activeFestivals, setActiveFestivals] = createSignal<
		Record<string, string>
	>({});

	function wrapSetter(
		setter: Setter<string>,
		onAfter: () => void,
	): Setter<string> {
		return ((value: unknown) => {
			const next = setter(value as never);
			onAfter();
			return next;
		}) as Setter<string>;
	}

	function workspace(slug: string, festivalSlug: string) {
		const key = JSON.stringify([slug, festivalSlug]);
		let current = workspaces.get(key);
		if (!current) {
			const [childId, setChildId] = createSignal("");
			const [divisionId, setDivisionId] = createSignal("");
			const [teacherId, setTeacherId] = createSignal("");
			const classDrafts = new Map<string, ClassRegistrationDraft>();
			const [birthdayDrafts, setBirthdayDrafts] = createSignal<
				Record<string, string>
			>({});
			const [waitlistDrafts, setWaitlistDrafts] = createSignal<
				Record<string, WaitlistFormDraft>
			>({});
			const persist = () => {
				const sessionToken = sessionTokens.get(slug);
				if (!sessionToken) return;
				writePersistedRegistrationWorkspace(slug, festivalSlug, sessionToken, {
					childId: childId(),
					divisionId: divisionId(),
					teacherId: teacherId(),
					cartItems: cart.items(),
				});
			};
			const cart = createRegistrationCart([], {
				slug,
				festivalSlug,
				onItemsChange: persist,
				onCheckoutComplete: (remaining) => {
					const sessionToken = sessionTokens.get(slug);
					if (!sessionToken) return;
					if (remaining.length === 0) {
						clearPersistedRegistrationWorkspace(
							slug,
							festivalSlug,
							sessionToken,
						);
					} else {
						persist();
					}
				},
			});
			const hydrate = (sessionToken: string) => {
				const saved = readPersistedRegistrationWorkspace(
					slug,
					festivalSlug,
					sessionToken,
				);
				if (!saved) return;
				batch(() => {
					if (!childId() && saved.childId) setChildId(saved.childId);
					if (!divisionId() && saved.divisionId)
						setDivisionId(saved.divisionId);
					if (!teacherId() && saved.teacherId) setTeacherId(saved.teacherId);
					if (saved.cartItems.length > 0) cart.hydrateItems(saved.cartItems);
				});
			};
			const persistedChildSetter = wrapSetter(setChildId, persist);
			const persistedDivisionSetter = wrapSetter(setDivisionId, persist);
			const persistedTeacherSetter = wrapSetter(setTeacherId, persist);
			current = {
				cart,
				childId,
				setChildId: persistedChildSetter,
				divisionId,
				setDivisionId: persistedDivisionSetter,
				teacherId,
				setTeacherId: persistedTeacherSetter,
				classDraft: (scope) => {
					const draftKey = JSON.stringify([
						scope.childId,
						scope.divisionId,
						scope.teacherId,
						scope.classId,
					]);
					let draft = classDrafts.get(draftKey);
					if (!draft) {
						draft = createClassRegistrationDraft();
						classDrafts.set(draftKey, draft);
					}
					return draft;
				},
				birthdayDraft: (id) => {
					const drafts = birthdayDrafts();
					return Object.hasOwn(drafts, id) ? (drafts[id] ?? "") : "";
				},
				setBirthdayDraft: (id, value) => {
					setBirthdayDrafts((drafts) => ({ ...drafts, [id]: value }));
				},
				waitlistDraft: (wChildId, wClassId) => {
					const draftKey = JSON.stringify([wChildId, wClassId]);
					const drafts = waitlistDrafts();
					return Object.hasOwn(drafts, draftKey)
						? (drafts[draftKey] ?? null)
						: null;
				},
				setWaitlistDraft: (wChildId, wClassId, draft) => {
					const draftKey = JSON.stringify([wChildId, wClassId]);
					setWaitlistDrafts((drafts) => {
						if (draft === null) {
							if (!Object.hasOwn(drafts, draftKey)) return drafts;
							const next = { ...drafts };
							delete next[draftKey];
							return next;
						}
						return { ...drafts, [draftKey]: draft };
					});
				},
			};
			workspaces.set(key, current);
			workspaceHydrators.set(key, hydrate);
			workspaceClearers.set(key, () => {
				for (const draft of classDrafts.values()) draft.clear();
				classDrafts.clear();
				setBirthdayDrafts({});
				setWaitlistDrafts({});
			});
			const boundToken = sessionTokens.get(slug);
			if (boundToken) hydrate(boundToken);
		}
		return current;
	}

	function clear(slug?: string) {
		const previousTokens = new Map(sessionTokens);
		if (slug) sessionTokens.delete(slug);
		else sessionTokens.clear();
		for (const [key, current] of workspaces) {
			const [organizationSlug, festivalSlug] = JSON.parse(key) as [
				string,
				string,
			];
			if (slug && slug !== organizationSlug) continue;
			const previousToken = previousTokens.get(organizationSlug);
			if (previousToken) {
				clearPersistedRegistrationWorkspace(
					organizationSlug,
					festivalSlug,
					previousToken,
				);
			}
			current.cart.clearCart();
			clearCartCheckoutIdempotencyKey(organizationSlug, festivalSlug);
			current.setChildId("");
			current.setDivisionId("");
			current.setTeacherId("");
			workspaceClearers.get(key)?.();
		}
		clearPersistedRegistrationWorkspacesForOrg(slug);
	}

	function bindSession(slug: string, csrfToken: string) {
		const previousToken = sessionTokens.get(slug);
		if (previousToken && previousToken !== csrfToken) clear(slug);
		sessionTokens.set(slug, csrfToken);
		if (previousToken === csrfToken) return;
		for (const [key, hydrate] of workspaceHydrators) {
			const [organizationSlug] = JSON.parse(key) as [string, string];
			if (organizationSlug === slug) hydrate(csrfToken);
		}
	}

	return {
		workspace,
		activeFestival: (slug: string) =>
			Object.hasOwn(activeFestivals(), slug) ? activeFestivals()[slug] : null,
		setActiveFestival: (slug: string, festivalSlug: string) => {
			if (activeFestivals()[slug] === festivalSlug) return;
			setActiveFestivals((current) => ({ ...current, [slug]: festivalSlug }));
		},
		clear,
		bindSession,
	};
}

export type ParentRegistrationState = ReturnType<
	typeof createParentRegistrationState
>;
