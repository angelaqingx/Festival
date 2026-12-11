import { randomUUID } from "node:crypto";
import { AppError } from "@festival/common";
import type { ClassCheckoutClaim } from "./checkout-execution-types.js";
import {
	type CheckoutCartRow,
	mapCheckoutCartRow,
} from "./checkout-intent-helpers.js";
import type { CheckoutCartRecord } from "./checkout-types.js";
import type { SqlRunner } from "./registration-metadata-queries.js";

async function verifyClassEntryCapacityTx(
	tx: SqlRunner,
	schema: string,
	organizationId: string,
	intentId: string,
	fallback: { festival_class_id: string | null; child_id: string | null },
): Promise<AppError | null> {
	const rows = (await tx.unsafe(
		`WITH raw_lines AS (
			SELECT cil.festival_class_id, cil.child_id, cr.state AS registration_state
			FROM ${schema}.checkout_intent_lines cil
			LEFT JOIN ${schema}.class_registrations cr
				ON cr.id = cil.class_registration_id
				AND cr.organization_id = $2
			WHERE cil.checkout_intent_id = $1 AND cil.line_type = 'class_entry'
			ORDER BY cil.line_index ASC
		),
		effective_lines AS (
			SELECT festival_class_id, child_id
			FROM raw_lines
			WHERE registration_state IS DISTINCT FROM 'available_for_registration'
			UNION ALL
			SELECT $3::text AS festival_class_id, $4::text AS child_id
			WHERE NOT EXISTS (SELECT 1 FROM raw_lines)
		)
		SELECT el.festival_class_id, el.child_id,
			fc.id AS fc_id, fc.festival_id, fc.capacity, fc.is_active,
			COALESCE(cr.count, 0)::int AS placed_count
		FROM effective_lines el
		LEFT JOIN ${schema}.festival_class_configurations fc
			ON fc.organization_id = $2 AND fc.id = el.festival_class_id
		LEFT JOIN (
			SELECT festival_class_id, COUNT(*)::int AS count
			FROM ${schema}.class_registrations
			WHERE organization_id = $2
				AND festival_class_id IN (SELECT DISTINCT festival_class_id FROM effective_lines)
				AND state = 'registered'
			GROUP BY festival_class_id
		) cr ON cr.festival_class_id = fc.id`,
		[intentId, organizationId, fallback.festival_class_id, fallback.child_id],
	)) as Array<{
		festival_class_id: string | null;
		child_id: string | null;
		fc_id: string | null;
		festival_id: string | null;
		capacity: number | string | null;
		is_active: boolean | null;
		placed_count: number;
	}>;
	if (rows.length === 0) return null;
	const lines = rows.map((r) => ({
		festivalClassId: String(r.festival_class_id ?? ""),
		childId: String(r.child_id ?? ""),
	}));
	const classIds = [...new Set(lines.map((l) => l.festivalClassId))];
	const configs = rows
		.filter((r) => r.fc_id !== null)
		.map((r) => ({
			id: r.fc_id,
			festival_id: r.festival_id,
			capacity: r.capacity,
			is_active: r.is_active,
			placed_count: r.placed_count,
		}));
	return buildClassCapacityError(lines, classIds, configs);
}

function buildClassCapacityError(
	lines: Array<{ festivalClassId: string; childId: string }>,
	classIds: string[],
	configs: Array<Record<string, unknown>>,
): AppError | null {
	const byId = new Map(configs.map((c) => [String(c.id), c]));
	const festivalId = configs[0] ? String(configs[0].festival_id) : "";
	const failures: Record<string, unknown>[] = [];
	for (const classId of classIds) {
		const cls = byId.get(classId);
		const cap = cls ? Number(cls.capacity) : 0;
		const placed = cls ? Number(cls.placed_count ?? 0) : 0;
		const requested = lines.filter(
			(item) => item.festivalClassId === classId,
		).length;
		if (
			!cls?.is_active ||
			String(cls.festival_id) !== festivalId ||
			cap <= 0 ||
			placed + requested > cap
		) {
			const msg = !cls?.is_active
				? "Class is no longer available and is in waitlist state."
				: "Class has reached capacity and is now on the waitlist.";
			for (const l of lines.filter(
				(item) => item.festivalClassId === classId,
			)) {
				failures.push({
					childId: l.childId,
					festivalClassId: classId,
					reasonCode: "SOLD_OUT",
					availability: "waitlist",
					reason: msg,
					message: msg,
					capacity: cap,
					placedCount: placed,
				});
			}
		}
	}
	if (failures.length === 0) return null;
	return new AppError(String(failures[0].message), 400, "sold_out", {
		failures,
		waitlistedClassIds: [
			...new Set(failures.map((f) => String(f.festivalClassId))),
		],
	});
}

async function loadExistingAttachedCartTx(
	tx: SqlRunner,
	schema: string,
	cartReference: string | null,
	shopifyCartId: string,
): Promise<CheckoutCartRecord | null> {
	if (!cartReference) return null;
	const existing = (await tx.unsafe(
		`SELECT reference, shopify_cart_id, organization_id, customer_id,
			session_id, integration_version, status, expires_at::text, created_at::text
		FROM ${schema}.checkout_carts
		WHERE reference = $1 AND shopify_cart_id = $2`,
		[cartReference, shopifyCartId],
	)) as CheckoutCartRow[];
	return existing[0] ? mapCheckoutCartRow(existing[0]) : null;
}

async function insertAndLinkCartTx(
	tx: SqlRunner,
	schema: string,
	input: Omit<CheckoutCartRecord, "reference" | "createdAtIso" | "status"> & {
		intentId: string;
		executionClaim?: ClassCheckoutClaim;
		completeExecution?: boolean;
	},
): Promise<CheckoutCartRecord> {
	const reference = randomUUID();
	const cartRows = (
		input.executionClaim
			? await tx.unsafe(
					`WITH inserted_cart AS (
						INSERT INTO ${schema}.checkout_carts (
							reference, shopify_cart_id, organization_id, customer_id,
							session_id, integration_version, status, expires_at
						) VALUES ($1, $2, $3, $4, $5, $6, 'ready', $7::timestamptz)
						RETURNING reference, shopify_cart_id, organization_id, customer_id,
							session_id, integration_version, status, expires_at::text, created_at::text
					),
					updated_intent AS (
						UPDATE ${schema}.checkout_intents
						SET status = 'ready', cart_reference = $1
						WHERE id = $8 AND organization_id = $3
					),
					updated_exec AS (
						UPDATE ${schema}.class_checkout_executions
						SET checkpoint = 'attached',
							${
								input.completeExecution
									? "state = 'completed', shopify_cart_id = $2, lease_owner = NULL, lease_expires_at = NULL,"
									: ""
							}
							updated_at = clock_timestamp()
						WHERE intent_id = $8 AND organization_id = $3
						RETURNING organization_id, intent_id
					),
					inserted_event AS (
						INSERT INTO ${schema}.class_checkout_execution_events (
							id, organization_id, intent_id, generation, event_type, evidence
						)
						SELECT $9, organization_id, intent_id, $10, 'cart_attached',
							${
								input.completeExecution
									? "jsonb_build_object('shopifyCartId', $2::text)"
									: "'{}'::jsonb"
							}
						FROM updated_exec
					)
					SELECT * FROM inserted_cart`,
					[
						reference,
						input.shopifyCartId,
						input.organizationId,
						input.customerId,
						input.sessionId,
						input.integrationVersion,
						input.expiresAtIso,
						input.intentId,
						randomUUID(),
						input.executionClaim.generation,
					],
				)
			: await tx.unsafe(
					`WITH inserted_cart AS (
						INSERT INTO ${schema}.checkout_carts (
							reference, shopify_cart_id, organization_id, customer_id,
							session_id, integration_version, status, expires_at
						) VALUES ($1, $2, $3, $4, $5, $6, 'ready', $7::timestamptz)
						RETURNING reference, shopify_cart_id, organization_id, customer_id,
							session_id, integration_version, status, expires_at::text, created_at::text
					),
					updated_intent AS (
						UPDATE ${schema}.checkout_intents
						SET status = 'ready', cart_reference = $1
						WHERE id = $8 AND organization_id = $3
					)
					SELECT * FROM inserted_cart`,
					[
						reference,
						input.shopifyCartId,
						input.organizationId,
						input.customerId,
						input.sessionId,
						input.integrationVersion,
						input.expiresAtIso,
						input.intentId,
					],
				)
	) as CheckoutCartRow[];
	if (!cartRows[0]) throw new Error("Checkout cart persistence failed.");
	return mapCheckoutCartRow(cartRows[0]);
}

export async function attachCartTx(
	tx: SqlRunner,
	schema: string,
	input: Omit<CheckoutCartRecord, "reference" | "createdAtIso" | "status"> & {
		intentId: string;
		capacityCheck?: () => Promise<AppError | null>;
		executionClaim?: ClassCheckoutClaim;
		completeExecution?: boolean;
	},
): Promise<CheckoutCartRecord> {
	if (input.executionClaim) {
		await tx.unsafe(
			`WITH cutoff AS (SELECT pg_advisory_xact_lock(hashtextextended($1, 0)))
			SELECT pg_advisory_xact_lock(hashtextextended($2, 0)) FROM cutoff`,
			[
				`${schema}:class-capacity-cutoff`,
				`${input.organizationId}:checkout:${input.intentId}`,
			],
		);
	} else {
		await tx.unsafe("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
			`${schema}:class-capacity-cutoff`,
		]);
	}
	const intents = (await tx.unsafe(
		input.executionClaim
			? `SELECT i.id, i.intent_type, i.festival_class_id, i.child_id,
					i.cart_reference, i.status,
					e.intent_id AS exec_intent_id,
					(e.generation = $3 AND e.lease_owner = $4
						AND e.lease_expires_at > clock_timestamp()
						AND e.state = 'running') AS claim_valid
				FROM ${schema}.checkout_intents i
				LEFT JOIN ${schema}.class_checkout_executions e
					ON e.intent_id = i.id AND e.organization_id = i.organization_id
				WHERE i.id = $1 AND i.organization_id = $2
				FOR UPDATE OF i`
			: `SELECT id, intent_type, festival_class_id, child_id, cart_reference, status
				FROM ${schema}.checkout_intents
				WHERE id = $1 AND organization_id = $2
				FOR UPDATE`,
		input.executionClaim
			? [
					input.intentId,
					input.organizationId,
					input.executionClaim.generation,
					input.executionClaim.owner,
				]
			: [input.intentId, input.organizationId],
	)) as Array<{
		id: string;
		intent_type: string;
		festival_class_id: string | null;
		child_id: string | null;
		cart_reference: string | null;
		status: string;
		exec_intent_id?: string | null;
		claim_valid?: boolean | null;
	}>;
	if (!intents[0]) {
		throw new Error("Checkout intent cannot accept a cart.");
	}
	if (input.executionClaim) {
		if (!intents[0].exec_intent_id || !intents[0].claim_valid) {
			throw new Error("Checkout execution claim is stale.");
		}
		const existing = await loadExistingAttachedCartTx(
			tx,
			schema,
			intents[0].cart_reference,
			input.shopifyCartId,
		);
		if (existing) return existing;
	}
	if (intents[0].status !== "creating") {
		throw new Error("Checkout intent cannot accept a cart.");
	}
	const capacityError = input.capacityCheck
		? await input.capacityCheck()
		: intents[0].intent_type === "class_entry"
			? await verifyClassEntryCapacityTx(
					tx,
					schema,
					input.organizationId,
					input.intentId,
					intents[0],
				)
			: null;
	if (capacityError) throw capacityError;
	return insertAndLinkCartTx(tx, schema, input);
}
