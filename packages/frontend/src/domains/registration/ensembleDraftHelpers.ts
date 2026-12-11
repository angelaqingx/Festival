import {
	buildDefaultEnsembleGroupName,
	type EnsembleCustomerViewDto,
	type EnsembleOwnerCustomerViewDto,
	type RegistrationEligibleClass,
} from "@festival/common";
import {
	createEnsembleDraft,
	discardEnsembleDraft,
	removeEnsembleMember,
	submitEnsembleWaitlist,
	updateEnsembleDraft,
} from "../../lib/api.js";
import { buildFestivalRegistrationClassPath } from "../../lib/routes.js";
import {
	buildCartItemInput,
	parsePriceToCents,
} from "../../pages/registrationCartState.js";
import type {
	FestivalClassRegistrationPageProps,
	FestivalRegistrationPageState,
} from "./useFestivalRegistrationPage.js";

export function findOwnedDraft(
	list: readonly EnsembleCustomerViewDto[],
	classId: string,
	childId: string,
): EnsembleOwnerCustomerViewDto | null {
	const owned = list.filter(
		(e): e is EnsembleOwnerCustomerViewDto =>
			e.isOwner &&
			e.festivalClassId === classId &&
			e.registrationState !== "discarded" &&
			e.registrationState !== "withdrawn",
	);
	return (
		owned.find((e) => e.ownMembers.some((m) => m.childId === childId)) ??
		owned[0] ??
		null
	);
}

export function syncEnsembleToCart(
	state: FestivalRegistrationPageState,
	fallbackClass: RegistrationEligibleClass,
	updated: EnsembleCustomerViewDto,
): void {
	if (!updated.isOwner) return;
	const nextCls =
		state.eligibleClasses().find((c) => c.id === updated.festivalClassId) ??
		fallbackClass;
	const acc = state
		.accompanists()
		.find((a) => a.id === updated.accompanistMembershipId);
	state.cart.updateItemByRegistrationId(updated.registrationId, (item) => ({
		...item,
		classId: nextCls.id,
		className: nextCls.displayName,
		minimumAge: nextCls.minimumAge,
		maximumAge: nextCls.maximumAge,
		priceCents: parsePriceToCents(nextCls.price),
		performingGroupName: updated.performingGroupName,
		accompanistId: updated.accompanistMembershipId,
		accompanistName: acc?.name ?? null,
		pieces: [...updated.pieces],
	}));
}

export function addEnsembleDraftToCart(
	state: FestivalRegistrationPageState,
	cls: RegistrationEligibleClass,
	draft: EnsembleOwnerCustomerViewDto,
): void {
	const child = state.selectedChild();
	if (!child) return;
	const accompanist = state
		.accompanists()
		.find(
			(a) =>
				a.id ===
				(state.selectedAccompanistId() || draft.accompanistMembershipId),
		);
	const piecesToUse = state.pieces().length > 0 ? state.pieces() : draft.pieces;
	state.cart.addItem(
		buildCartItemInput(
			child,
			state.selectedDivisionId(),
			state.selectedDivisionName(),
			state.selectedTeacher(),
			cls,
			accompanist ?? null,
			piecesToUse,
			undefined,
			draft.registrationId,
			draft.performingGroupName,
		),
	);
}

export async function createOwnedEnsembleDraft(
	page: FestivalClassRegistrationPageProps,
	state: FestivalRegistrationPageState,
	cls: RegistrationEligibleClass,
	rawGroupName: string,
): Promise<EnsembleCustomerViewDto> {
	const child = state.selectedChild();
	const teacher = state.selectedTeacher();
	if (!child || !teacher) {
		throw new Error("Select a performer and teacher first.");
	}
	if (state.pieces().length === 0 || state.pieceDirty()) {
		throw new Error(
			"Save at least one repertoire piece before creating the draft.",
		);
	}
	const name =
		rawGroupName.trim() ||
		buildDefaultEnsembleGroupName(
			child.displayName,
			cls.minimumPerformers ?? 3,
		);
	const { ensemble } = await createEnsembleDraft(
		page.slug,
		page.festivalSlug,
		state.getCsrf(),
		{
			festivalClassId: cls.id,
			primaryChildId: child.id,
			teacherMembershipId: teacher.id,
			accompanistMembershipId: state.selectedAccompanistId() || null,
			performingGroupName: name,
			pieces: [...state.pieces()],
		},
	);
	return ensemble;
}

export async function saveOwnedEnsembleEdits(
	page: FestivalClassRegistrationPageProps,
	state: FestivalRegistrationPageState,
	cls: RegistrationEligibleClass,
	draft: EnsembleOwnerCustomerViewDto,
	rawGroupName: string,
	targetClassId: string,
): Promise<EnsembleCustomerViewDto> {
	const name = rawGroupName.trim();
	if (!name) throw new Error("Performing Group name is required.");
	if (state.pieceDirty()) {
		throw new Error("Save or discard your unsaved piece changes first.");
	}
	const nextClassId = targetClassId || draft.festivalClassId;
	const { ensemble } = await updateEnsembleDraft(
		page.slug,
		page.festivalSlug,
		draft.registrationId,
		state.getCsrf(),
		{
			performingGroupName: name,
			...(nextClassId !== draft.festivalClassId
				? { festivalClassId: nextClassId }
				: {}),
			...(state.selectedTeacherId()
				? { teacherMembershipId: state.selectedTeacherId() }
				: {}),
			accompanistMembershipId: state.selectedAccompanistId() || null,
			...(state.pieces().length > 0 ? { pieces: [...state.pieces()] } : {}),
		},
	);
	syncEnsembleToCart(state, cls, ensemble);
	if (ensemble.festivalClassId !== cls.id) {
		page.app.navigate(
			buildFestivalRegistrationClassPath(
				page.slug,
				page.festivalSlug,
				ensemble.festivalClassId,
			),
		);
	}
	return ensemble;
}

export async function removeOwnedEnsembleMember(
	page: FestivalClassRegistrationPageProps,
	state: FestivalRegistrationPageState,
	cls: RegistrationEligibleClass,
	draft: EnsembleOwnerCustomerViewDto,
	memberId: string,
): Promise<EnsembleCustomerViewDto> {
	const { ensemble } = await removeEnsembleMember(
		page.slug,
		page.festivalSlug,
		draft.registrationId,
		memberId,
		state.getCsrf(),
	);
	syncEnsembleToCart(state, cls, ensemble);
	return ensemble;
}

export async function submitOwnedEnsembleWaitlist(
	page: FestivalClassRegistrationPageProps,
	state: FestivalRegistrationPageState,
	cls: RegistrationEligibleClass,
	draft: EnsembleOwnerCustomerViewDto,
): Promise<EnsembleCustomerViewDto> {
	const { ensemble } = await submitEnsembleWaitlist(
		page.slug,
		page.festivalSlug,
		draft.registrationId,
		state.getCsrf(),
	);
	syncEnsembleToCart(state, cls, ensemble);
	return ensemble;
}

export async function discardOwnedEnsembleDraft(
	page: FestivalClassRegistrationPageProps,
	state: FestivalRegistrationPageState,
	draft: EnsembleOwnerCustomerViewDto,
): Promise<void> {
	await discardEnsembleDraft(
		page.slug,
		page.festivalSlug,
		draft.registrationId,
		state.getCsrf(),
	);
	for (const item of state.cart.items()) {
		if (item.classRegistrationId === draft.registrationId) {
			state.cart.removeItem(item.lineId);
		}
	}
}
