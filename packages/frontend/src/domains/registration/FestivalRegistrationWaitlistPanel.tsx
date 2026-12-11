import { Show } from "solid-js";
import { Button } from "../../components/Button.js";
import { FestivalWaitlistCard } from "../../components/FestivalWaitlistCard.js";
import { customerFestivalRegistrationSignInPath } from "../../lib/api.js";
import type { RegistrationViewProps } from "./FestivalRegistrationForm.js";
import { formatWaitlistPrerequisiteMessage } from "./registrationBlockers.js";

export function FestivalRegistrationWaitlistPanel(
	props: RegistrationViewProps,
) {
	const { page, state } = props;
	return (
		<Show when={state.waitlistTarget()} keyed>
			{(target) => (
				<div class="parent-panel">
					<Show when={state.view() === "cart"}>
						<p
							class="parent-eyebrow"
							tabIndex={-1}
							ref={(label) => queueMicrotask(() => label.focus())}
						>
							Waitlist for {target.childName}
						</p>
					</Show>
					<Button
						type="button"
						variant="secondary"
						onClick={state.closeWaitlist}
					>
						Close waitlist
					</Button>
					<Show
						when={
							state.eligibility.getResult(target.childId, target.classId)
								?.waitlistRequiredPrerequisite
						}
						fallback={
							<FestivalWaitlistCard
								orgSlug={page.slug}
								festivalSlug={page.festivalSlug}
								classId={target.classId}
								className={target.className}
								childId={target.childId}
								childName={target.childName}
								isAuthenticated={state.authenticated()}
								csrfToken={state.getCsrf()}
								draft={state.waitlistDraft(target.childId, target.classId)}
								onDraftChange={(d) =>
									state.setWaitlistDraft(target.childId, target.classId, d)
								}
								initialProfile={{
									name: state.sessionProfile()?.name ?? "",
									email: state.sessionProfile()?.email ?? "",
									phone: state.sessionProfile()?.phone ?? "",
								}}
								onSignInRequest={() =>
									window.location.assign(
										customerFestivalRegistrationSignInPath(
											page.slug,
											page.festivalSlug,
										),
									)
								}
								existingEntry={state.currentWaitlistEntry()}
								onEntryChanged={state.handleWaitlistEntryChanged}
							/>
						}
					>
						{(prerequisite) => (
							<p class="parent-note" role="status">
								Remove this class from your cart.{" "}
								{formatWaitlistPrerequisiteMessage(prerequisite())}
							</p>
						)}
					</Show>
				</div>
			)}
		</Show>
	);
}
