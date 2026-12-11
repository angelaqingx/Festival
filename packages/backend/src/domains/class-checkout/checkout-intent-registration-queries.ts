import { AppError, evaluateEnsembleEligibility } from "@festival/common";
import {
	acquireClassCapacityLockTx,
	acquireClassRegistrationAdvisoryLocksTx,
} from "../class-registration/index.js";
import { ABANDONED_CART_CLEARED } from "./checkout-execution-types.js";
import type {
	BlockingCheckoutState,
	CheckoutIntentLineItemRecord,
	CreateCheckoutIntentInput,
} from "./checkout-types.js";
import type { SqlRunner } from "./registration-metadata-queries.js";

interface LockedRegistrationRow {
	id: string;
	organization_id: string;
	festival_id: string;
	festival_class_id: string;
	parent_customer_id: string;
	child_id: string;
	state: string;
}

export function collectLineRegistrationIds(
	input: CreateCheckoutIntentInput,
): string[] {
	const ids = new Set<string>();
	for (const line of input.lines ?? []) {
		const trimmed = line.classRegistrationId?.trim();
		if (trimmed) ids.add(trimmed);
	}
	return [...ids];
}

export async function acquireIntentLocksTx(
	tx: SqlRunner,
	schema: string,
	input: CreateCheckoutIntentInput,
	registrationIds: readonly string[],
): Promise<void> {
	if (registrationIds.length > 0) {
		await acquireClassCapacityLockTx(tx, schema);
	}
	await tx.unsafe("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
		`${input.organizationId}:${input.customerId}`,
	]);
	if (registrationIds.length > 0) {
		await acquireClassRegistrationAdvisoryLocksTx(
			tx,
			input.organizationId,
			registrationIds,
		);
	}
}

export async function lockAndValidateIntentRegistrationsTx(
	tx: SqlRunner,
	schema: string,
	input: CreateCheckoutIntentInput,
	nowIso: string = new Date().toISOString(),
): Promise<void> {
	for (const line of input.lines ?? []) {
		const registrationId = line.classRegistrationId?.trim();
		if (!registrationId) continue;
		const rows = (await tx.unsafe(
			`SELECT id, organization_id, festival_id, festival_class_id,
				parent_customer_id, child_id, state
			FROM ${schema}.class_registrations
			WHERE organization_id = $1 AND id = $2
			FOR UPDATE`,
			[input.organizationId, registrationId],
		)) as LockedRegistrationRow[];
		const row = rows[0];
		if (!row) {
			throw new AppError(
				"Class registration not found.",
				404,
				"registration_not_found",
			);
		}
		if (row.parent_customer_id !== input.customerId) {
			throw new AppError(
				"You are not authorized to purchase this class registration.",
				403,
				"registration_forbidden",
			);
		}
		if (row.state === "registered") {
			throw new AppError(
				"Child is already registered for this class.",
				409,
				"already_registered",
			);
		}
		if (row.state !== "draft" && row.state !== "available_for_registration") {
			throw new AppError(
				"Registration is not eligible for purchase.",
				409,
				"registration_not_purchasable",
			);
		}
		if (row.festival_class_id !== (line.festivalClassId ?? null)) {
			throw new AppError(
				"Registration class has changed; refresh your cart.",
				409,
				"registration_class_changed",
			);
		}
		if (row.child_id !== (line.childId ?? null)) {
			throw new AppError(
				"Registration does not match checkout line.",
				409,
				"registration_mismatch",
			);
		}
		await lockAndValidateEnsembleRosterTx(
			tx,
			schema,
			input.organizationId,
			row.id,
			row.festival_class_id,
			nowIso,
		);
	}
}

async function lockAndValidateEnsembleRosterTx(
	tx: SqlRunner,
	schema: string,
	organizationId: string,
	registrationId: string,
	festivalClassId: string,
	nowIso: string,
): Promise<void> {
	const groupRows = (await tx.unsafe(
		`SELECT g.id,
		        c.minimum_age,
		        c.maximum_age,
		        c.minimum_performers,
		        c.maximum_performers
		 FROM ${schema}.ensemble_groups g
		 INNER JOIN ${schema}.festival_class_configurations c
		   ON c.organization_id = $1 AND c.id = $3
		 WHERE g.organization_id = $1 AND g.class_registration_id = $2
		 FOR UPDATE OF g`,
		[organizationId, registrationId, festivalClassId],
	)) as Array<{
		id: string;
		minimum_age: number | string;
		maximum_age: number | string;
		minimum_performers: number | string;
		maximum_performers: number | string;
	}>;
	const group = groupRows[0];
	if (!group) return;
	const memberRows = (await tx.unsafe(
		`SELECT m.id, snap.age
		 FROM ${schema}.ensemble_group_members m
		 LEFT JOIN LATERAL (
		   SELECT s.age
		   FROM ${schema}.festival_child_age_snapshots s
		   WHERE s.organization_id = m.organization_id
		     AND s.child_id = m.child_id
		     AND s.superseded_at IS NULL
		     AND s.valid_until > $3::timestamptz
		   ORDER BY s.created_at DESC, s.id DESC
		   LIMIT 1
		 ) snap ON TRUE
		 WHERE m.organization_id = $1
		   AND m.ensemble_group_id = $2
		   AND m.status = 'active'`,
		[organizationId, group.id, nowIso],
	)) as Array<{ id: string; age: number | string | null }>;
	if (memberRows.some((m) => m.age === null)) {
		throw new AppError(
			"All active ensemble performers must have an active age snapshot.",
			409,
			"ensemble_missing_age_snapshot",
		);
	}
	const evaluation = evaluateEnsembleEligibility({
		memberAges: memberRows.map((m) => Number(m.age)),
		minimumAge: Number(group.minimum_age),
		maximumAge: Number(group.maximum_age),
		minimumPerformers: Number(group.minimum_performers),
		maximumPerformers: Number(group.maximum_performers),
	});
	if (!evaluation.eligible) {
		throw new AppError(
			evaluation.reasons.join(" "),
			409,
			"ensemble_ineligible_for_checkout",
		);
	}
}

export async function queryBlockingCheckoutStateForRegistration(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	registrationId: string,
	checkoutIntentId: string | null,
): Promise<BlockingCheckoutState> {
	const rows = (await runner.unsafe(
		`SELECT ci.id,
		        ci.status,
		        EXISTS (
		          SELECT 1
		          FROM ${schema}.shopify_order_projections sop
		          WHERE sop.organization_id = ci.organization_id
		            AND sop.correlation_id = ci.correlation_id
		            AND sop.fully_paid_at IS NOT NULL
		        ) AS has_paid_order
		 FROM ${schema}.checkout_intents ci
		 LEFT JOIN ${schema}.class_checkout_executions e
		   ON e.organization_id = ci.organization_id AND e.intent_id = ci.id
		 WHERE ci.organization_id = $1
		   AND (
		     ($2::text IS NOT NULL AND ci.id = $2)
		     OR EXISTS (
		       SELECT 1
		       FROM ${schema}.checkout_intent_lines cil
		       WHERE cil.checkout_intent_id = ci.id
		         AND cil.class_registration_id = $3
		     )
		   )
		   AND ci.status <> 'approved'
		   AND NOT (
		     ci.status = 'superseded'
		     AND e.state IS NOT DISTINCT FROM 'rejected'
		     AND e.result_code IS NOT DISTINCT FROM $4
		   )
		   AND NOT (
		     ci.status = 'superseded'
		     AND ci.cart_reference IS NULL
		     AND e.checkpoint IS NOT NULL
		     AND e.checkpoint <> 'attached'
		     AND e.result_code IS NOT NULL
		     AND e.result_code IN ('checkout_restarted_unissued', 'abandoned_unknown', 'checkout_abandoned')
		   )
		   AND (
		     ci.status = 'needs_review'
		     OR ci.cart_reference IS NOT NULL
		     OR e.checkpoint IN ('create_dispatched', 'remote_cart_known', 'attached')
		     OR (
		       ci.status IN ('creating', 'ready', 'checkout_started')
		       AND ci.expires_at > clock_timestamp()
		       AND (e.state IS NULL OR e.state <> 'rejected')
		     )
		   )
		 LIMIT 1`,
		[organizationId, checkoutIntentId, registrationId, ABANDONED_CART_CLEARED],
	)) as Array<{ id: string; status: string; has_paid_order: boolean }>;
	const row = rows[0];
	if (!row) return "none";
	if (row.status === "needs_review" || row.has_paid_order) {
		return "needs_review_or_paid";
	}
	return "open_checkout";
}

export async function insertIntentLinesTx(
	tx: SqlRunner,
	schema: string,
	lines: CheckoutIntentLineItemRecord[],
): Promise<void> {
	for (const line of lines) {
		await tx.unsafe(
			`INSERT INTO ${schema}.checkout_intent_lines (
				id, checkout_intent_id, line_index, line_type,
				festival_class_id, child_id, class_registration_id, offering_id,
				shopify_product_gid, shopify_variant_gid,
				amount, currency_code, division_id, division_name_snapshot
			) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
			[
				line.id,
				line.checkoutIntentId,
				line.lineIndex,
				line.lineType,
				line.festivalClassId,
				line.childId,
				line.classRegistrationId ?? null,
				line.offeringId,
				line.shopifyProductGid,
				line.shopifyVariantGid,
				line.amount,
				line.currencyCode,
				line.divisionId,
				line.divisionNameSnapshot,
			],
		);
	}
}

export async function linkIntentLinesToRegistrationsTx(
	tx: SqlRunner,
	schema: string,
	organizationId: string,
	intentId: string,
	lines: readonly CheckoutIntentLineItemRecord[],
): Promise<void> {
	for (const line of lines) {
		const registrationId = line.classRegistrationId?.trim();
		if (!registrationId) continue;
		await tx.unsafe(
			`UPDATE ${schema}.class_registrations
			SET checkout_intent_id = $3,
				checkout_intent_line_id = $4,
				updated_at = NOW()
			WHERE organization_id = $1 AND id = $2`,
			[organizationId, registrationId, intentId, line.id],
		);
	}
}

export async function hasClassEntryProcessingIntentQuery(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	customerId: string,
	nowIso: string,
): Promise<boolean> {
	const rows = (await runner.unsafe(
		`SELECT (
			EXISTS (
				SELECT 1
				FROM ${schema}.class_checkout_executions e
				JOIN ${schema}.checkout_intents i
					ON i.id = e.intent_id AND i.organization_id = e.organization_id
				WHERE e.organization_id = $1
					AND e.customer_id = $2
					AND NOT (
						i.status = 'superseded' AND e.state = 'rejected'
						AND e.result_code IS NOT DISTINCT FROM $4
					)
					AND (
						(i.status <> 'approved' AND (i.cart_reference IS NOT NULL OR e.checkpoint = 'attached'))
						OR (i.status = 'needs_review' AND e.checkpoint <> 'prepared')
						OR (i.status NOT IN ('approved', 'rejected', 'needs_review', 'superseded') AND (
							e.state = 'recovery_required'
							OR (e.state = 'running' AND e.lease_expires_at > clock_timestamp())
							OR (
								e.checkpoint IN ('create_dispatched', 'remote_cart_known')
								AND e.state NOT IN ('completed', 'rejected')
							)
							OR (
								e.checkpoint = 'attached'
								AND e.state IN ('ready', 'retryable', 'completed', 'running')
								AND i.expires_at <= clock_timestamp()
							)
						))
					)
			)
			OR EXISTS (
				SELECT 1 FROM ${schema}.checkout_intents i
				WHERE i.organization_id = $1 AND i.customer_id = $2
					AND i.intent_type = 'class_entry' AND i.status <> 'approved'
					AND i.cart_reference IS NOT NULL
					AND NOT (
						i.status = 'superseded' AND EXISTS (
							SELECT 1 FROM ${schema}.class_checkout_executions e
							WHERE e.organization_id = i.organization_id AND e.intent_id = i.id
								AND e.state = 'rejected' AND e.result_code = $4
						)
					)
			)
			OR EXISTS (
				SELECT 1 FROM ${schema}.checkout_intents
				WHERE organization_id = $1
					AND customer_id = $2
					AND expires_at > $3::timestamptz
					AND status IN ('creating', 'ready', 'checkout_started')
			)
		) AS active`,
		[organizationId, customerId, nowIso, ABANDONED_CART_CLEARED],
	)) as Array<{ active: boolean }>;
	return Boolean(rows[0]?.active);
}
