import type { RepertoirePiece } from "@festival/common";
import { batch, createMemo, createSignal, onCleanup } from "solid-js";
import type { FestivalAppController } from "../../app/useFestivalAppController.js";
import { readSafeResource } from "../../lib/readSafeResource.js";
import { buildFestivalRegistrationPath } from "../../lib/routes.js";
import {
	createRegistrationSelectHandlers,
	findById,
	isInstrumentSelectionValid,
	isRegistrationSelectionValid,
	type RepertoirePieceDraft,
} from "../../pages/festivalRegistrationHelpers.js";
import {
	useRegistrationOptions,
	useRegistrationWaitlist,
} from "../../pages/festivalRegistrationHooks.js";
import {
	type RegistrationCartItem,
	resetClassFormSelection,
} from "../../pages/registrationCartState.js";
import { useCartEligibility } from "../../pages/useCartEligibility.js";
import { useClassOptionEligibility } from "../../pages/useClassOptionEligibility.js";
import { useCustomerIdentity } from "../customer/CustomerIdentityContext.js";
import {
	isRegistrationPurchased,
	offerToEligibleClass,
} from "./registrationOfferHelpers.js";
import {
	canJoinCartWaitlistItem,
	createAddToCartHandler,
	createCheckoutRecoveryHandlers,
	createSnapshotHandler,
	formatClassStatus,
	type WaitlistTarget,
} from "./registrationPageActions.js";
import {
	createBirthdayDraftHelpers,
	createCheckoutRestartRef,
	createRegistrationResources,
	createResumePendingCheckoutHandler,
	setupLeaveAndRedirectGuards,
	setupRestartDiscoveryEffect,
	setupStaleSelectionCleanup,
} from "./registrationPageEffects.js";
import { useSharedFormWaitlist } from "./registrationWaitlistAction.js";
import { useOfferCompletion } from "./useOfferCompletion.js";

export interface FestivalClassRegistrationPageProps {
	app: FestivalAppController;
	slug: string;
	festivalSlug: string;
	view?: "workspace" | "class" | "cart";
	classId?: string;
}

export function useFestivalRegistrationPage(
	props: FestivalClassRegistrationPageProps,
) {
	const customerIdentity = useCustomerIdentity();
	const pendingCheckout = customerIdentity.pendingCheckout;
	const isRegistrationBlocked = () =>
		customerIdentity.isCustomerSessionLoading() || pendingCheckout.isBlocked();
	const registration = props.app.parentRegistration;
	const workspace = registration.workspace(props.slug, props.festivalSlug);
	registration.setActiveFestival(props.slug, props.festivalSlug);
	const {
		cart,
		childId: selectedChildId,
		setChildId: setSelectedChildId,
		divisionId: selectedDivisionId,
		setDivisionId: setSelectedDivisionId,
		teacherId: selectedTeacherId,
		setTeacherId: setSelectedTeacherId,
	} = workspace;
	const view = () => props.view ?? "workspace";
	const registerPath = () =>
		buildFestivalRegistrationPath(props.slug, props.festivalSlug);
	const authenticated = createMemo(
		() => customerIdentity.customerSession().authenticated,
	);
	const getCsrf = createMemo(() => {
		const session = customerIdentity.customerSession();
		return session.authenticated ? session.csrfToken : "";
	});
	const { festival, divisions, retryDivisions, purchased } =
		createRegistrationResources(props.slug, props.festivalSlug, authenticated);
	const [selectedWaitlistTarget, setWaitlistTarget] =
		createSignal<WaitlistTarget | null>(null);
	const [pieceDirty, setPieceDirty] = createSignal(false);
	const [isSubmittingCheckout, setIsSubmittingCheckout] = createSignal(false);
	const [isAdding, setIsAdding] = createSignal(false);
	const [checkoutError, setCheckoutError] = createSignal<string | null>(null);
	const [discoveredRestart, setDiscoveredRestart] = createSignal<string | null>(
		null,
	);
	const [capacityChanged, setCapacityChanged] = createSignal(false);
	const [isRefreshingSnapshot, setIsRefreshingSnapshot] = createSignal(false);
	const [snapshotError, setSnapshotError] = createSignal<string | null>(null);
	const waitlistTarget = () => {
		const target = selectedWaitlistTarget();
		return target?.lineId &&
			!cart.items().some((i) => i.lineId === target.lineId)
			? null
			: target;
	};
	const selectedClassId = () => props.classId ?? "";
	const currentClassDraft = createMemo(() => {
		const childId = selectedChildId();
		const divisionId = selectedDivisionId();
		const teacherId = selectedTeacherId();
		const classId = selectedClassId();
		if (!childId || !divisionId || !teacherId || !classId) return null;
		return workspace.classDraft({ childId, divisionId, teacherId, classId });
	});
	const selectedAccompanistId = () =>
		currentClassDraft()?.accompanistId() ?? "";
	const setSelectedAccompanistId = (id: string) =>
		currentClassDraft()?.setAccompanistId(id);
	const selectedInstrumentId = () => currentClassDraft()?.instrumentId() ?? "";
	const setSelectedInstrumentId = (id: string) =>
		currentClassDraft()?.setInstrumentId(id);
	const pieces = () => currentClassDraft()?.pieces() ?? [];
	const setPieces = (next: RepertoirePiece[]) =>
		currentClassDraft()?.setPieces(next);
	const pieceDraft = () => currentClassDraft()?.pieceDraft() ?? null;
	const activePieceIndex = () => currentClassDraft()?.activePieceIndex();
	const updatePieceDraft = (
		draft: RepertoirePieceDraft | null,
		activeIndex: number | null,
	) => {
		const cd = currentClassDraft();
		if (!cd) return;
		cd.setPieceDraft(draft);
		cd.setActivePieceIndex(activeIndex);
	};
	const { birthdayDraft, setBirthdayDraft, clearBirthdayDraft } =
		createBirthdayDraftHelpers(workspace, selectedChildId);
	const checkoutRestartReference = createCheckoutRestartRef(
		cart,
		props.festivalSlug,
		discoveredRestart,
	);

	let handingOff = false;
	let completeHandoff: (() => void) | undefined;
	let formRevision = 0;
	let disposed = false;
	onCleanup(() => {
		disposed = true;
		if (completeHandoff)
			window.removeEventListener("pagehide", completeHandoff);
	});
	setupRestartDiscoveryEffect({
		view,
		authenticated: () => authenticated() && !isRegistrationBlocked(),
		slug: props.slug,
		festivalSlug: props.festivalSlug,
		setDiscoveredRestart,
	});

	const options = useRegistrationOptions({
		slug: props.slug,
		festivalSlug: props.festivalSlug,
		isAuthenticated: authenticated,
		childId: selectedChildId,
		divisionId: selectedDivisionId,
		teacherId: selectedTeacherId,
		onAutoSelectChild: (id) =>
			batch(() => {
				setSelectedDivisionId("");
				setSelectedTeacherId("");
				setSelectedChildId(id);
			}),
	});
	const offerCompletion = useOfferCompletion({
		slug: props.slug,
		festivalSlug: props.festivalSlug,
		view,
		selectedClassId,
		purchased,
		workspace,
		navigate: props.app.navigate,
	});
	setupStaleSelectionCleanup(divisions, options, workspace, () =>
		Boolean(offerCompletion.completingOffer()),
	);
	const { children, teachers, eligibleClasses, accompanists, loadChildren } =
		options;
	const selectedChild = () => findById(children(), selectedChildId());
	const selectedClass = () =>
		findById(eligibleClasses(), selectedClassId()) ??
		offerToEligibleClass(offerCompletion.completingOffer());
	const selectedTeacher = () => findById(teachers(), selectedTeacherId());
	const selectedAccompanist = () =>
		findById(accompanists(), selectedAccompanistId());
	const instruments = () => readSafeResource(divisions)?.instruments ?? [];
	const selectedInstrument = () =>
		findById(instruments(), selectedInstrumentId());
	const selectedDivisionName = () =>
		findById(readSafeResource(divisions)?.divisions, selectedDivisionId())
			?.displayName ?? "Division";

	const classOptionEligibility = useClassOptionEligibility({
		slug: () => props.slug,
		festivalSlug: () => props.festivalSlug,
		csrfToken: getCsrf,
		childId: selectedChildId,
		classes: eligibleClasses,
		cart,
	});
	const eligibility = useCartEligibility({
		slug: () => props.slug,
		festivalSlug: () => props.festivalSlug,
		csrfToken: getCsrf,
		cart,
	});
	const waitlist = useRegistrationWaitlist({
		slug: props.slug,
		festivalSlug: props.festivalSlug,
		isAuthenticated: authenticated,
		selectedClassId,
		selectedChildId,
		waitlistTarget,
	});
	const dismissWaitlist = () => setWaitlistTarget(null);
	const selectHandlers = createRegistrationSelectHandlers(
		setSelectedChildId,
		setSelectedDivisionId,
		setSelectedTeacherId,
		dismissWaitlist,
		setSelectedAccompanistId,
		setSelectedInstrumentId,
	);
	const isSharedWaitlistMode = () =>
		view() === "class" &&
		!waitlistTarget() &&
		Boolean(selectedClass()) &&
		!offerCompletion.completingOffer() &&
		(capacityChanged() ||
			classOptionEligibility.isWaitlist(selectedClassId()) ||
			Boolean(waitlist.currentWaitlistEntry()));
	const clearForm = () => {
		const draft = currentClassDraft();
		formRevision++;
		resetClassFormSelection({
			setSelectedClassId: dismissWaitlist,
			setPieces,
			setSelectedAccompanistId,
			setSelectedInstrumentId,
		});
		draft?.clear();
		setPieceDirty(false);
	};

	let getIsSubmittingWaitlist = () => false;
	const {
		hasJoinedClassWaitlist,
		classWaitlistJustSubmitted,
		closeWaitlist,
		confirmLeaveWaitlist,
		completeClassWaitlist,
		setAllowLeave,
	} = setupLeaveAndRedirectGuards({
		view,
		authenticated,
		slug: props.slug,
		registerPath,
		navigate: props.app.navigate,
		options,
		classDraft: currentClassDraft,
		pieceDirty,
		workspace,
		selectedChildId,
		selectedClassId,
		waitlistTarget,
		isSharedWaitlistMode,
		hasWaitlistEntry: () => Boolean(waitlist.currentWaitlistEntry()),
		dismissWaitlist,
		isAdding,
		isSubmittingCheckout,
		isSubmittingWaitlist: () => getIsSubmittingWaitlist(),
		isHandingOff: () => handingOff,
		setCheckoutError,
	});

	const isPurchased = (classId: string) =>
		purchased.state === "ready" &&
		(readSafeResource(purchased)?.registrations ?? []).some(
			(item) =>
				item.entitlement.childId === selectedChildId() &&
				item.entitlement.festivalClassId === classId &&
				isRegistrationPurchased(item),
		);
	const status = (classId: string) =>
		formatClassStatus(
			classId,
			selectedChildId(),
			isPurchased,
			cart,
			classOptionEligibility,
		);
	const canJoinCartWaitlist = (item: RegistrationCartItem) =>
		canJoinCartWaitlistItem(item, isSubmittingCheckout(), cart, eligibility);
	const openCartWaitlist = (item: RegistrationCartItem) => {
		if (
			canJoinCartWaitlist(item) &&
			waitlistTarget()?.lineId !== item.lineId &&
			confirmLeaveWaitlist()
		) {
			setWaitlistTarget(item);
		}
	};
	const handleRefreshSnapshot = createSnapshotHandler({
		slug: props.slug,
		getCsrf,
		selectedChildId,
		birthdayDraft,
		clearBirthdayDraft,
		setIsRefreshingSnapshot,
		setSnapshotError,
		loadChildren,
	});
	const localSelectionValid = () =>
		isRegistrationSelectionValid(
			selectedChild(),
			selectedClass(),
			selectedDivisionId(),
			selectedTeacherId(),
			selectedClassId(),
			pieces(),
		) &&
		isInstrumentSelectionValid(instruments(), selectedInstrumentId()) &&
		Boolean(selectedTeacher()) &&
		!options.teachersLoading() &&
		!options.classesLoading() &&
		!divisions.loading &&
		!divisions.error &&
		(!selectedAccompanistId() || Boolean(selectedAccompanist()));
	const handleAddToCart = createAddToCartHandler({
		slug: props.slug,
		festivalSlug: props.festivalSlug,
		getCsrf,
		cart,
		view,
		registerPath,
		navigate: props.app.navigate,
		selectedChild,
		selectedDivisionId,
		selectedDivisionName,
		selectedTeacher,
		selectedClass,
		selectedAccompanist,
		selectedInstrument,
		pieces,
		pieceDirty,
		isAdding,
		setIsAdding,
		localSelectionValid,
		isPurchased,
		setCheckoutError,
		setCapacityChanged,
		recheckClassEligibility: classOptionEligibility.recheck,
		getFormRevision: () => formRevision,
		isDisposed: () => disposed,
		isRegistrationBlocked,
		setAllowLeave,
		clearForm,
		completingOfferRegistrationId:
			offerCompletion.completingOfferRegistrationId,
	});
	const sharedFormWaitlist = useSharedFormWaitlist({
		slug: props.slug,
		festivalSlug: props.festivalSlug,
		getCsrf,
		selectedChild,
		selectedClass,
		selectedTeacher,
		selectedAccompanist,
		selectedInstrument,
		pieces,
		pieceDirty,
		isRegistrationBlocked,
		classOptionEligibility,
		onEntryChanged: waitlist.handleWaitlistEntryChanged,
		clearWaitlistDraft: completeClassWaitlist,
	});
	getIsSubmittingWaitlist = sharedFormWaitlist.isSubmitting;
	const checkoutHandlers = createCheckoutRecoveryHandlers({
		slug: props.slug,
		festivalSlug: props.festivalSlug,
		getCsrf,
		refreshCustomerSession: customerIdentity.refreshCustomerSession,
		cart,
		eligibility,
		isSubmittingCheckout,
		setIsSubmittingCheckout,
		setCheckoutError,
		setDiscoveredRestart,
		checkoutRestartReference,
		isDisposed: () => disposed,
		setHandingOff: (val) => {
			handingOff = val;
		},
		isHandingOff: () => handingOff,
		setCompleteHandoff: (fn) => {
			completeHandoff = fn;
		},
		getCompleteHandoff: () => completeHandoff,
		isRegistrationBlocked,
		refreshPendingCheckout: pendingCheckout.invalidateAndRefresh,
		onCheckoutHandoff: (submission) =>
			pendingCheckout.markHandoff(
				`${props.festivalSlug}:${submission.idempotencyKey}`,
				() => cart.completeCheckout(submission),
			),
	});
	const handleResumePendingCheckout = createResumePendingCheckoutHandler({
		slug: props.slug,
		festivalSlug: props.festivalSlug,
		getCsrf,
		cart,
		pendingCheckout,
		isDisposed: () => disposed,
	});

	return {
		view,
		pendingCheckout,
		isRegistrationBlocked,
		handleResumePendingCheckout,
		registerPath,
		authenticated,
		festival,
		divisions,
		retryDivisions,
		purchased,
		...offerCompletion,
		isSharedWaitlistMode,
		hasJoinedClassWaitlist,
		classWaitlistJustSubmitted,
		sharedFormWaitlist,
		waitlistTarget,
		closeWaitlist,
		selectedChildId,
		selectedDivisionId,
		selectedTeacherId,
		selectedAccompanistId,
		selectedInstrumentId,
		pieces,
		setPieces,
		pieceDraft,
		activePieceIndex,
		updatePieceDraft,
		pieceDirty,
		setPieceDirty,
		isSubmittingCheckout,
		isAdding,
		checkoutError,
		capacityChanged,
		birthdayDraft,
		setBirthdayDraft,
		waitlistDraft: workspace.waitlistDraft,
		setWaitlistDraft: workspace.setWaitlistDraft,
		isRefreshingSnapshot,
		snapshotError,
		options,
		children,
		teachers,
		eligibleClasses,
		accompanists,
		loadChildren,
		selectedChild,
		selectedClass,
		selectedTeacher,
		instruments,
		selectedDivisionName,
		classOptionEligibility,
		eligibility,
		...waitlist,
		selectHandlers,
		getCsrf,
		isPurchased,
		status,
		canJoinCartWaitlist,
		openCartWaitlist,
		confirmCartLineRemoval: (lineId: string) =>
			waitlistTarget()?.lineId !== lineId || confirmLeaveWaitlist(),
		handleRefreshSnapshot,
		localSelectionValid,
		handleAddToCart,
		...checkoutHandlers,
		checkoutRestartReference,
		cart,
	};
}

export type FestivalRegistrationPageState = ReturnType<
	typeof useFestivalRegistrationPage
>;
