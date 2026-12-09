import { AppError } from "@festival/common";
import { type SQL, sql } from "bun";
import type { ChildArchiveBlockerRow } from "./mappers.js";
import type { ChildArchiveBlockers } from "./types.js";

const EMPTY_BLOCKERS: ChildArchiveBlockers = {
	activeWaitlistCount: 0,
	pendingCheckoutCount: 0,
};

export function assertCanArchiveChild(blockers = EMPTY_BLOCKERS): void {
	const reasons: string[] = [];
	if (blockers.activeWaitlistCount > 0) {
		const count = blockers.activeWaitlistCount;
		reasons.push(
			`${count} active waitlist ${count === 1 ? "entry" : "entries"}`,
		);
	}
	if (blockers.pendingCheckoutCount > 0) {
		const count = blockers.pendingCheckoutCount;
		reasons.push(`${count} pending ${count === 1 ? "checkout" : "checkouts"}`);
	}
	if (reasons.length) {
		throw new AppError(
			`Cannot archive performer profile because it has ${reasons.join(" and ")}.`,
			409,
		);
	}
}

export async function queryChildArchiveBlockers(
	runner: SQL,
	schema: string,
	organizationId: string,
	parentCustomerId: string,
	childIds: readonly string[],
): Promise<Map<string, ChildArchiveBlockers>> {
	if (!childIds.length) return new Map();
	// Match active canonical waitlists and class checkout recovery. An issued
	// cart can still require reconciliation after its intent has expired.
	const rows = (await runner.unsafe(
		`WITH requested_children AS (
			SELECT UNNEST($3::text[]) AS child_id
		),
		waitlist_counts AS (
			SELECT child_id, COUNT(*)::int AS active_waitlist_count
			FROM ${schema}.class_registrations
			WHERE organization_id = $1 AND parent_customer_id = $2
				AND child_id = ANY($3::text[])
				AND state IN ('waitlist', 'available_for_registration')
			GROUP BY child_id
		),
		pending_intents AS (
			SELECT ci.id, ci.child_id
			FROM ${schema}.checkout_intents ci
			LEFT JOIN ${schema}.class_checkout_executions e
				ON e.organization_id = ci.organization_id AND e.intent_id = ci.id
			WHERE ci.organization_id = $1 AND ci.customer_id = $2
				AND ci.intent_type = 'class_entry'
				AND (
					(ci.status IN ('creating', 'ready', 'checkout_started')
						AND ci.expires_at > CLOCK_TIMESTAMP())
					OR (
						NOT (
							ci.status = 'superseded'
							AND e.state IS NOT DISTINCT FROM 'rejected'
							AND e.result_code IS NOT DISTINCT FROM 'abandoned_cart_cleared'
						)
						AND (
							(ci.status <> 'approved'
								AND (ci.cart_reference IS NOT NULL OR e.checkpoint = 'attached'))
							OR ci.status = 'needs_review'
							OR (ci.status NOT IN ('approved', 'rejected', 'needs_review', 'superseded')
								AND (
									e.state = 'recovery_required'
									OR (e.state = 'running' AND e.lease_expires_at > CLOCK_TIMESTAMP())
									OR (e.checkpoint IN ('create_dispatched', 'remote_cart_known')
										AND e.state NOT IN ('completed', 'rejected'))
								))
						)
					)
				)
		),
		checkout_matches AS (
			SELECT child_id, id AS intent_id
			FROM pending_intents WHERE child_id = ANY($3::text[])
			UNION
			SELECT line.child_id, pending.id AS intent_id
			FROM pending_intents pending
			JOIN ${schema}.checkout_intent_lines line ON line.checkout_intent_id = pending.id
			WHERE line.child_id = ANY($3::text[])
		),
		checkout_counts AS (
			SELECT child_id, COUNT(*)::int AS pending_checkout_count
			FROM checkout_matches GROUP BY child_id
		)
		SELECT requested.child_id,
			COALESCE(waitlist_counts.active_waitlist_count, 0)::int AS active_waitlist_count,
			COALESCE(checkout_counts.pending_checkout_count, 0)::int AS pending_checkout_count
		FROM requested_children requested
		LEFT JOIN waitlist_counts USING (child_id)
		LEFT JOIN checkout_counts USING (child_id)`,
		[
			organizationId,
			parentCustomerId,
			sql.array([...new Set(childIds)], "text"),
		],
	)) as ChildArchiveBlockerRow[];
	return new Map(
		rows.map((row) => [
			row.child_id,
			{
				activeWaitlistCount: Number(row.active_waitlist_count),
				pendingCheckoutCount: Number(row.pending_checkout_count),
			},
		]),
	);
}
