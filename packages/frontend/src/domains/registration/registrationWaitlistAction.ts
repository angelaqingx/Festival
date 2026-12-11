import type {
	CustomerWaitlistEntryDto,
	RepertoirePiece,
} from "@festival/common";
import { createSignal } from "solid-js";
import {
	type JoinClassWaitlistPayload,
	joinClassWaitlist,
} from "../../lib/api.js";
import type { ClassOptionEligibilityState } from "../../pages/useClassOptionEligibility.js";
import { formatWaitlistPrerequisiteMessage } from "./registrationBlockers.js";

export interface WaitlistContactInput {
	name: string;
	email: string;
	phone: string;
	consent: boolean;
}

export interface SharedFormWaitlistContext {
	slug: string;
	festivalSlug: string;
	getCsrf: () => string;
	selectedChild: () => { id: string } | null | undefined;
	selectedClass: () => { id: string } | null | undefined;
	selectedTeacher: () => { id: string } | null | undefined;
	selectedAccompanist: () => { id: string } | null | undefined;
	selectedInstrument: () => { id: string } | null | undefined;
	pieces: () => RepertoirePiece[];
	pieceDirty: () => boolean;
	isRegistrationBlocked: () => boolean;
	classOptionEligibility?: Pick<
		ClassOptionEligibilityState,
		"getOption" | "isEvaluating" | "error"
	>;
	isSubmitting: () => boolean;
	setIsSubmitting: (val: boolean) => void;
	setError: (err: string | null) => void;
	onEntryChanged?: (
		entry?: CustomerWaitlistEntryDto | null,
	) => void | Promise<void>;
	clearWaitlistDraft?: (childId: string, classId: string) => void;
}

export function createSharedFormWaitlistHandler(
	ctx: SharedFormWaitlistContext,
) {
	return async function handleJoinWaitlistFromForm(
		contact: WaitlistContactInput,
	): Promise<boolean> {
		ctx.setError(null);
		const child = ctx.selectedChild();
		const cls = ctx.selectedClass();
		if (
			!child ||
			!cls ||
			ctx.pieceDirty() ||
			ctx.isSubmitting() ||
			ctx.isRegistrationBlocked() ||
			ctx.classOptionEligibility?.isEvaluating() ||
			ctx.classOptionEligibility?.error()
		) {
			return false;
		}
		const prerequisite = ctx.classOptionEligibility?.getOption(
			cls.id,
		)?.waitlistRequiredPrerequisite;
		if (prerequisite) {
			ctx.setError(formatWaitlistPrerequisiteMessage(prerequisite));
			return false;
		}
		if (!contact.consent) {
			ctx.setError(
				"Please consent to festival staff accessing your contact information.",
			);
			return false;
		}
		const parentName = contact.name.trim();
		const parentEmail = contact.email.trim();
		const parentPhone = contact.phone.trim();
		if (!parentName || !parentEmail || !parentPhone) {
			ctx.setError("Please enter your name, email, and phone number.");
			return false;
		}
		const payload: JoinClassWaitlistPayload = {
			childId: child.id,
			festivalClassId: cls.id,
			parentName,
			parentEmail,
			parentPhone,
			staffAccessConsent: true,
			teacherMembershipId: ctx.selectedTeacher()?.id ?? null,
			accompanistMembershipId: ctx.selectedAccompanist()?.id ?? null,
			instrumentId: ctx.selectedInstrument()?.id ?? null,
			pieces: [...ctx.pieces()],
		};
		ctx.setIsSubmitting(true);
		try {
			const res = await joinClassWaitlist(
				ctx.slug,
				ctx.festivalSlug,
				cls.id,
				ctx.getCsrf(),
				payload,
			);
			ctx.clearWaitlistDraft?.(child.id, cls.id);
			await ctx.onEntryChanged?.(res.entry);
			return true;
		} catch (err) {
			ctx.setError(
				err instanceof Error
					? err.message
					: "Unable to join waitlist. Please try again.",
			);
			return false;
		} finally {
			ctx.setIsSubmitting(false);
		}
	};
}

export function useSharedFormWaitlist(
	ctx: Omit<
		SharedFormWaitlistContext,
		"isSubmitting" | "setIsSubmitting" | "setError"
	>,
) {
	const [isSubmitting, setIsSubmitting] = createSignal(false);
	const [error, setError] = createSignal<string | null>(null);
	const submit = createSharedFormWaitlistHandler({
		...ctx,
		isSubmitting,
		setIsSubmitting,
		setError,
	});
	return {
		isSubmitting,
		error,
		submit,
	};
}
