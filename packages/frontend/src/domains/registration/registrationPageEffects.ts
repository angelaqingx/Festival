import { useBeforeLeave } from "@solidjs/router";
import {
	createEffect,
	createResource,
	createSignal,
	onCleanup,
	type Resource,
} from "solid-js";
import {
	discoverClassCheckoutRestart,
	getPublicDivisions,
	getPublicFestival,
	listCustomerClassRegistrations,
} from "../../lib/api.js";
import type {
	ClassRegistrationDraft,
	ParentRegistrationWorkspace,
} from "../../lib/parent-registration-state.js";
import { readSafeResource } from "../../lib/readSafeResource.js";
import type { useRegistrationOptions } from "../../pages/festivalRegistrationHooks.js";
import type {
	RegistrationCart,
	WaitlistTarget,
} from "./registrationPageActions.js";

const PURCHASED_HISTORY_TIMEOUT_MS = 5_000;

export function createRegistrationResources(
	slug: string,
	festivalSlug: string,
	authenticated: () => boolean,
) {
	const [festival] = createResource(
		() => [slug, festivalSlug] as const,
		([s, shortName]) => getPublicFestival(s, shortName),
	);
	const [divisions, { refetch: retryDivisions }] = createResource(
		() => slug,
		getPublicDivisions,
	);
	const [purchased] = createResource(
		() => (authenticated() ? ([slug, festivalSlug] as const) : false),
		async ([s, shortName]) => {
			const controller = new AbortController();
			const timer = setTimeout(
				() => controller.abort(),
				PURCHASED_HISTORY_TIMEOUT_MS,
			);
			try {
				return await listCustomerClassRegistrations(s, shortName, {
					signal: controller.signal,
				});
			} finally {
				clearTimeout(timer);
			}
		},
	);
	return { festival, divisions, retryDivisions, purchased };
}

export function setupRestartDiscoveryEffect(params: {
	view: () => "workspace" | "class" | "cart";
	authenticated: () => boolean;
	slug: string;
	festivalSlug: string;
	setDiscoveredRestart: (ref: string | null) => void;
}) {
	createEffect(() => {
		if (params.view() !== "cart" || !params.authenticated()) {
			params.setDiscoveredRestart(null);
			return;
		}
		let active = true;
		let request = 0;
		function discoverRestart() {
			const current = ++request;
			params.setDiscoveredRestart(null);
			void discoverClassCheckoutRestart(params.slug, params.festivalSlug)
				.then(({ recoveryReference }) => {
					if (active && request === current) {
						params.setDiscoveredRestart(recoveryReference);
					}
				})
				.catch(() => {});
		}
		function pageShow(event: PageTransitionEvent) {
			if (event.persisted) discoverRestart();
		}
		window.addEventListener("pageshow", pageShow);
		onCleanup(() => {
			active = false;
			window.removeEventListener("pageshow", pageShow);
		});
		discoverRestart();
	});
}

export function setupLeaveAndRedirectGuards(params: {
	view: () => "workspace" | "class" | "cart";
	authenticated: () => boolean;
	slug: string;
	registerPath: () => string;
	navigate: (path: string) => void;
	options: ReturnType<typeof useRegistrationOptions>;
	classDraft: () => ClassRegistrationDraft | null;
	pieceDirty: () => boolean;
	workspace: Pick<
		ParentRegistrationWorkspace,
		"waitlistDraft" | "setWaitlistDraft"
	>;
	selectedChildId: () => string;
	selectedClassId: () => string;
	waitlistTarget: () => WaitlistTarget | null;
	isSharedWaitlistMode: () => boolean;
	hasWaitlistEntry: () => boolean;
	dismissWaitlist: () => void;
	isAdding: () => boolean;
	isSubmittingCheckout: () => boolean;
	isSubmittingWaitlist?: () => boolean;
	isHandingOff: () => boolean;
	setCheckoutError: (err: string | null) => void;
}) {
	let allowLeave = false;
	const [submittedClassWaitlist, setSubmittedClassWaitlist] = createSignal<{
		childId: string;
		classId: string;
	}>();
	const classWaitlistJustSubmitted = () => {
		const submitted = submittedClassWaitlist();
		return (
			params.isSharedWaitlistMode() &&
			submitted?.childId === params.selectedChildId() &&
			submitted.classId === params.selectedClassId()
		);
	};
	const hasJoinedClassWaitlist = () =>
		params.isSharedWaitlistMode() &&
		(params.hasWaitlistEntry() || classWaitlistJustSubmitted());
	const activeDraft = () => {
		if (params.view() !== "class" || allowLeave || hasJoinedClassWaitlist()) {
			return false;
		}
		const draft = params.classDraft();
		return (
			params.pieceDirty() ||
			Boolean(
				draft &&
					(draft.pieces().length ||
						draft.accompanistId() ||
						draft.instrumentId()),
			)
		);
	};
	const activeWaitlistDraft = () => {
		if (allowLeave || !params.authenticated()) return false;
		const target = params.waitlistTarget();
		if (target) {
			return (
				!params.hasWaitlistEntry() &&
				Boolean(params.workspace.waitlistDraft(target.childId, target.classId))
			);
		}
		return (
			params.isSharedWaitlistMode() &&
			!hasJoinedClassWaitlist() &&
			(activeDraft() ||
				Boolean(
					params.workspace.waitlistDraft(
						params.selectedChildId(),
						params.selectedClassId(),
					),
				))
		);
	};
	const confirmLeaveWaitlist = () =>
		!activeWaitlistDraft() ||
		window.confirm("You haven’t joined the waitlist yet. Leave this form?");
	const confirmDiscard = () =>
		!activeDraft() || window.confirm("Discard changes to this registration?");
	useBeforeLeave((event) => {
		if (event.defaultPrevented) return;
		if (params.isSubmittingCheckout() || !confirmLeaveWaitlist()) {
			event.preventDefault();
		}
	});
	const beforeUnload = (event: BeforeUnloadEvent) => {
		if (
			!params.isHandingOff() &&
			(activeWaitlistDraft() || activeDraft() || params.isSubmittingCheckout())
		) {
			event.preventDefault();
			event.returnValue = "";
		}
	};
	const requestSignOut = (event: Event) => {
		if (event.defaultPrevented) return;
		if (
			params.isAdding() ||
			params.isSubmittingCheckout() ||
			(params.isSubmittingWaitlist?.() && !hasJoinedClassWaitlist())
		) {
			event.preventDefault();
			params.setCheckoutError(
				"Please wait for the registration request to finish before signing out.",
			);
			return;
		}
		const canSignOut = activeWaitlistDraft()
			? confirmLeaveWaitlist()
			: confirmDiscard();
		if (!canSignOut) event.preventDefault();
		else allowLeave = true;
	};
	window.addEventListener("beforeunload", beforeUnload);
	window.addEventListener("festival:request-sign-out", requestSignOut);
	onCleanup(() => {
		window.removeEventListener("beforeunload", beforeUnload);
		window.removeEventListener("festival:request-sign-out", requestSignOut);
	});
	createEffect(() => {
		if (
			params.view() !== "cart" &&
			params.authenticated() &&
			params.options.childrenLoaded() &&
			!params.options.childrenLoading() &&
			!params.options.childrenError() &&
			params.options.children().length === 0
		) {
			params.navigate(
				`/org/${params.slug}/account/children?returnTo=${encodeURIComponent(params.registerPath())}`,
			);
		}
	});
	return {
		hasJoinedClassWaitlist,
		classWaitlistJustSubmitted,
		confirmLeaveWaitlist,
		closeWaitlist: () => {
			if (confirmLeaveWaitlist()) params.dismissWaitlist();
		},
		setAllowLeave: (value: boolean) => {
			allowLeave = value;
		},
		completeClassWaitlist: (childId: string, classId: string) => {
			setSubmittedClassWaitlist({ childId, classId });
			params.workspace.setWaitlistDraft(childId, classId, null);
		},
	};
}

export function createBirthdayDraftHelpers(
	workspace: Pick<
		ParentRegistrationWorkspace,
		"birthdayDraft" | "setBirthdayDraft"
	>,
	selectedChildId: () => string,
) {
	return {
		birthdayDraft: () =>
			selectedChildId() ? workspace.birthdayDraft(selectedChildId()) : "",
		setBirthdayDraft: (value: string) => {
			if (selectedChildId())
				workspace.setBirthdayDraft(selectedChildId(), value);
		},
		clearBirthdayDraft: (childId: string, submittedBirthdate: string) => {
			if (childId && workspace.birthdayDraft(childId) === submittedBirthdate) {
				workspace.setBirthdayDraft(childId, "");
			}
		},
	};
}

export function setupStaleSelectionCleanup(
	divisions: Resource<
		Awaited<ReturnType<typeof getPublicDivisions>> | undefined
	>,
	options: ReturnType<typeof useRegistrationOptions>,
	workspace: Pick<
		ParentRegistrationWorkspace,
		| "childId"
		| "setChildId"
		| "divisionId"
		| "setDivisionId"
		| "teacherId"
		| "setTeacherId"
	>,
	isCompletingOffer: () => boolean,
) {
	createEffect(() => {
		if (isCompletingOffer()) return;
		if (
			options.childrenLoaded() &&
			!options.childrenLoading() &&
			!options.childrenError()
		) {
			const childId = workspace.childId();
			const children = options.children();
			if (
				childId &&
				children.length > 0 &&
				!children.some((c) => c.id === childId)
			) {
				workspace.setChildId("");
				workspace.setDivisionId("");
				workspace.setTeacherId("");
				return;
			}
		}
		if (divisions.state === "ready" && !divisions.error) {
			const divisionIds = (readSafeResource(divisions)?.divisions ?? []).map(
				(d) => d.id,
			);
			const divisionId = workspace.divisionId();
			if (
				divisionIds.length > 0 &&
				divisionId &&
				!divisionIds.includes(divisionId)
			) {
				workspace.setDivisionId("");
				workspace.setTeacherId("");
				return;
			}
		}
		if (!options.teachersLoading() && !options.teachersError()) {
			const teacherId = workspace.teacherId();
			const teachers = options.teachers();
			if (
				teacherId &&
				teachers.length > 0 &&
				!teachers.some((t) => t.id === teacherId)
			) {
				workspace.setTeacherId("");
			}
		}
	});
}

export function createCheckoutRestartRef(
	cart: RegistrationCart,
	festivalSlug: string,
	discoveredRestart: () => string | null,
) {
	return () => {
		const recovery = cart.checkoutRecovery();
		if (
			recovery?.festivalShortName &&
			recovery.festivalShortName !== festivalSlug
		) {
			return null;
		}
		const reference = recovery?.restartAllowed
			? recovery.recoveryReference
			: recovery || cart.checkoutSubmission()
				? null
				: discoveredRestart();
		return reference === cart.lastRestoredRecoveryReference()
			? null
			: reference;
	};
}

export function createResumePendingCheckoutHandler(params: {
	slug: string;
	festivalSlug: string;
	getCsrf: () => string;
	cart: RegistrationCart;
	pendingCheckout: {
		ownerSlug: () => string | null;
		checkout: () => { recoveryReference?: string } | null;
		resumeWithProof: (idempotencyKey?: string) => Promise<{
			resolved?: boolean;
			submissionMatched?: boolean;
			checkoutUrl?: string | null;
		} | null>;
		markHandoff: (key: string, onComplete: () => void) => void;
	};
	isDisposed: () => boolean;
}) {
	return async () => {
		if (params.pendingCheckout.ownerSlug() !== params.slug) return;
		const submission = params.cart.checkoutSubmission();
		const reference = params.pendingCheckout.checkout()?.recoveryReference;
		const csrfToken = params.getCsrf();
		const result = await params.pendingCheckout.resumeWithProof(
			submission?.idempotencyKey,
		);
		if (
			params.isDisposed() ||
			!result ||
			params.getCsrf() !== csrfToken ||
			params.pendingCheckout.ownerSlug() !== params.slug
		)
			return;
		const submissionMatched =
			Boolean(submission) &&
			params.cart.checkoutSubmission() === submission &&
			result.submissionMatched === true;
		if (result.resolved) {
			if (submission && submissionMatched) {
				params.cart.completeCheckout(submission);
			}
			return;
		}
		if (params.pendingCheckout.checkout()?.recoveryReference !== reference) {
			return;
		}
		if (submission && submissionMatched) {
			params.pendingCheckout.markHandoff(
				`${params.festivalSlug}:${submission.idempotencyKey}`,
				() => params.cart.completeCheckout(submission),
			);
		}
		if (result.checkoutUrl) window.location.assign(result.checkoutUrl);
	};
}
