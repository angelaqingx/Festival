import type {
	EnsembleEligibilityBlocker,
	EnsembleOwnerCustomerViewDto,
} from "@festival/common";
import { For, Show } from "solid-js";
import { Button } from "../../components/Button.js";

function formatDraftBlocker(
	b: EnsembleEligibilityBlocker,
	joinCode: string,
): string {
	switch (b.kind) {
		case "below_minimum":
			return `Need at least ${b.requiredMinimum} performers (currently ${b.currentCount}). Share join code ${joinCode} so performers can join.`;
		case "above_maximum":
			return `Roster has ${b.currentCount} performers (max ${b.requiredMaximum}). Remove a non-primary member before checkout.`;
		case "age_band_mismatch":
			return `Oldest performer age (${b.oldestAge ?? "unknown"}) does not match class age bracket ${b.classMinimumAge}–${b.classMaximumAge}. Change to a matching ensemble class or adjust the roster.`;
		case "missing_draft":
			return "Save this ensemble draft to issue a join code.";
	}
}

export interface EnsembleDraftRosterProps {
	draft: EnsembleOwnerCustomerViewDto;
	busy: boolean;
	onRemoveMember: (memberId: string) => void;
}

export function EnsembleDraftRoster(props: EnsembleDraftRosterProps) {
	return (
		<>
			<div class="flow-panel" data-testid="ensemble-draft-roster">
				<p>
					Roster: <strong>{props.draft.totalMemberCount}</strong> /{" "}
					{props.draft.minimumPerformers}–{props.draft.maximumPerformers}{" "}
					performers · Oldest age:{" "}
					<strong>{props.draft.evaluation.oldestAge ?? "—"}</strong>
				</p>
				<For each={props.draft.roster}>
					{(member) => (
						<div
							class="parent-inline"
							data-testid={`ensemble-roster-member-${member.id}`}
						>
							<span>
								{member.childDisplayName} (age {member.age ?? "N/A"},{" "}
								{member.role})
							</span>
							<Show when={member.role !== "primary"}>
								<Button
									type="button"
									variant="secondary"
									disabled={
										props.busy ||
										props.draft.hasBlockingCheckout ||
										props.draft.registrationState === "registered"
									}
									onClick={() => props.onRemoveMember(member.id)}
								>
									Remove
								</Button>
							</Show>
						</div>
					)}
				</For>
			</div>
			<Show when={props.draft.blockers.length > 0}>
				<ul class="field-error" data-testid="ensemble-draft-blockers">
					<For each={props.draft.blockers}>
						{(b) => <li>{formatDraftBlocker(b, props.draft.joinCode)}</li>}
					</For>
				</ul>
			</Show>
		</>
	);
}
