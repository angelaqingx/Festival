import { randomUUID } from "node:crypto";
import {
	assertExecutionFingerprint,
	assertSafeExecutionSnapshot,
	computeRecoveryReference,
	executionClaimMatches,
	rowToExecution,
} from "./checkout-execution-helpers.js";
import {
	ABANDONED_CART_CLEARED,
	type ClassCheckoutCheckpoint,
	type ClassCheckoutClaim,
	type ClassCheckoutEvidence,
	type ClassCheckoutExecution,
	type ClassCheckoutExecutionState,
	type PrepareClassCheckoutExecution,
	type TransitionClassCheckoutExecution,
} from "./checkout-execution-types.js";
import type { SqlRunner } from "./registration-metadata-queries.js";

export async function advisoryLockExecutionTx(
	tx: SqlRunner,
	organizationId: string,
	key: string,
): Promise<void> {
	await tx.unsafe("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
		`${organizationId}:checkout:${key}`,
	]);
}

export async function dbClockNowIso(runner: SqlRunner): Promise<string> {
	const rows = (await runner.unsafe(
		"SELECT clock_timestamp()::text AS now",
	)) as Array<{ now: string }>;
	return new Date(
		String(rows[0]?.now ?? new Date().toISOString()),
	).toISOString();
}

export async function selectExecutionRowWithClock(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	intentId: string,
	lock: boolean,
): Promise<{ row: Record<string, unknown> | null; nowIso: string }> {
	const suffix = lock ? "FOR UPDATE" : "";
	const rows = (await runner.unsafe(
		`SELECT *, lease_expires_at::text, recovery_recorded_at::text,
			created_at::text, updated_at::text, clock_timestamp()::text AS db_clock_now
		FROM ${schema}.class_checkout_executions
		WHERE organization_id = $1 AND intent_id = $2 ${suffix}`,
		[organizationId, intentId],
	)) as Record<string, unknown>[];
	const row = rows[0] ?? null;
	const nowIso = row?.db_clock_now
		? new Date(String(row.db_clock_now)).toISOString()
		: new Date().toISOString();
	return { row, nowIso };
}

export async function selectExecutionRow(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	intentId: string,
	lock: boolean,
): Promise<Record<string, unknown> | null> {
	const { row } = await selectExecutionRowWithClock(
		runner,
		schema,
		organizationId,
		intentId,
		lock,
	);
	return row;
}

export async function appendExecutionEventTx(
	runner: SqlRunner,
	schema: string,
	input: {
		id?: string;
		organizationId: string;
		intentId: string;
		generation: number;
		eventType: string;
		evidence?: ClassCheckoutEvidence;
	},
): Promise<void> {
	await runner.unsafe(
		`INSERT INTO ${schema}.class_checkout_execution_events (
			id, organization_id, intent_id, generation, event_type, evidence
		) VALUES ($1, $2, $3, $4, $5, $6::jsonb)
		ON CONFLICT (id) DO NOTHING`,
		[
			input.id ?? randomUUID(),
			input.organizationId,
			input.intentId,
			input.generation,
			input.eventType,
			input.evidence ?? {},
		],
	);
}

export async function prepareExecutionTx(
	tx: SqlRunner,
	schema: string,
	input: PrepareClassCheckoutExecution,
): Promise<ClassCheckoutExecution> {
	assertSafeExecutionSnapshot(input.requestSnapshot);
	const claim = Boolean(input.claimOwner && input.leaseExpiresAtIso);
	if (!claim) {
		await advisoryLockExecutionTx(tx, input.organizationId, input.intentId);
	}
	const ref = computeRecoveryReference(input.organizationId, input.intentId);
	const cols = claim
		? "intent_id, organization_id, customer_id, fingerprint, request_snapshot, recovery_reference, state, generation, lease_owner, lease_expires_at"
		: "intent_id, organization_id, customer_id, fingerprint, request_snapshot, recovery_reference";
	const sel = claim
		? "id, organization_id, customer_id, $4, $5::jsonb, $6, 'running', 1, $8, $9::timestamptz"
		: "id, organization_id, customer_id, $4, $5::jsonb, $6";
	const params: unknown[] = [
		input.intentId,
		input.organizationId,
		input.customerId,
		input.fingerprint,
		input.requestSnapshot,
		ref,
		randomUUID(),
		...(claim ? [input.claimOwner, input.leaseExpiresAtIso] : []),
	];
	const inserted = (await tx.unsafe(
		`WITH ins AS (
			INSERT INTO ${schema}.class_checkout_executions (${cols})
			SELECT ${sel}
			FROM ${schema}.checkout_intents
			WHERE id = $1 AND organization_id = $2
				AND customer_id = $3 AND intent_type = 'class_entry'
			ON CONFLICT (intent_id) DO NOTHING
			RETURNING *, lease_expires_at::text, recovery_recorded_at::text,
				created_at::text, updated_at::text
		),
		ev AS (
			INSERT INTO ${schema}.class_checkout_execution_events (
				id, organization_id, intent_id, generation, event_type, evidence
			)
			SELECT $7, organization_id, intent_id, 0, 'prepared', '{}'::jsonb
			FROM ins
		)
		SELECT * FROM ins`,
		params,
	)) as Record<string, unknown>[];
	const row =
		inserted[0] ??
		(await selectExecutionRow(
			tx,
			schema,
			input.organizationId,
			input.intentId,
			true,
		));
	if (!row) throw new Error("Class checkout intent not found.");
	const value = rowToExecution(row);
	assertExecutionFingerprint(value, input.fingerprint);
	return value;
}

function isClaimableExecution(
	current: ClassCheckoutExecution,
	nowIso: string,
	allowCompleted?: boolean,
): boolean {
	if (current.state === "rejected" || current.state === "recovery_required") {
		return false;
	}
	if (
		current.state === "completed" &&
		!(allowCompleted && current.checkpoint === "attached")
	) {
		return false;
	}
	if (current.leaseExpiresAtIso && current.leaseExpiresAtIso > nowIso) {
		return false;
	}
	return !(
		current.state === "running" && current.checkpoint === "create_dispatched"
	);
}

export async function claimExecutionTx(
	tx: SqlRunner,
	schema: string,
	input: {
		organizationId: string;
		intentId: string;
		owner: string;
		leaseMs?: number;
		allowCompleted?: boolean;
	},
): Promise<ClassCheckoutExecution | null> {
	const pre = await selectExecutionRow(
		tx,
		schema,
		input.organizationId,
		input.intentId,
		false,
	);
	if (!pre) return null;
	await tx.unsafe(
		`WITH cust_lock AS (
			SELECT pg_advisory_xact_lock(hashtextextended($1, 0))
		)
		SELECT pg_advisory_xact_lock(hashtextextended($2, 0)) FROM cust_lock`,
		[
			`${input.organizationId}:${String(pre.customer_id)}`,
			`${input.organizationId}:checkout:${input.intentId}`,
		],
	);
	const { row, nowIso } = await selectExecutionRowWithClock(
		tx,
		schema,
		input.organizationId,
		input.intentId,
		true,
	);
	if (!row) return null;
	const current = rowToExecution(row);
	if (!isClaimableExecution(current, nowIso, input.allowCompleted)) return null;
	const blockingRow = await findBlockingRowTx(
		tx,
		schema,
		input.organizationId,
		current.customerId,
		current.intentId,
	);
	if (blockingRow) return null;
	const leaseMs = Math.max(1000, input.leaseMs ?? 30_000);
	const leaseExpiresAt = new Date(Date.now() + leaseMs).toISOString();
	const updated = (await tx.unsafe(
		`UPDATE ${schema}.class_checkout_executions
		SET state = 'running',
			generation = generation + 1,
			lease_owner = $3,
			lease_expires_at = $4::timestamptz,
			updated_at = clock_timestamp()
		WHERE organization_id = $1 AND intent_id = $2
		RETURNING *, lease_expires_at::text, recovery_recorded_at::text,
			created_at::text, updated_at::text`,
		[input.organizationId, input.intentId, input.owner, leaseExpiresAt],
	)) as Record<string, unknown>[];
	return updated[0] ? rowToExecution(updated[0]) : null;
}

export async function findBlockingRowTx(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	customerId: string,
	excludeIntentId?: string,
): Promise<Record<string, unknown> | null> {
	const rows = (await runner.unsafe(
		`SELECT e.*, e.lease_expires_at::text, e.recovery_recorded_at::text,
			e.created_at::text, e.updated_at::text
		FROM ${schema}.class_checkout_executions e
		JOIN ${schema}.checkout_intents i
			ON i.id = e.intent_id AND i.organization_id = e.organization_id
		WHERE e.organization_id = $1
			AND e.customer_id = $2
			AND ($3::text IS NULL OR e.intent_id <> $3)
			AND NOT (
				i.status = 'superseded' AND e.state = 'rejected'
				AND e.result_code IS NOT DISTINCT FROM $4
			)
			AND (
				(i.status <> 'approved' AND
					(i.cart_reference IS NOT NULL OR e.checkpoint = 'attached'))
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
			)))
		ORDER BY e.created_at DESC
		LIMIT 1`,
		[
			organizationId,
			customerId,
			excludeIntentId ?? null,
			ABANDONED_CART_CLEARED,
		],
	)) as Record<string, unknown>[];
	return rows[0] ?? null;
}

export async function findBlockingExecutionQuery(
	runner: SqlRunner,
	schema: string,
	organizationId: string,
	customerId: string,
): Promise<ClassCheckoutExecution | null> {
	const row = await findBlockingRowTx(
		runner,
		schema,
		organizationId,
		customerId,
	);
	return row ? rowToExecution(row) : null;
}

async function persistExecutionTransitionTx(
	tx: SqlRunner,
	schema: string,
	current: ClassCheckoutExecution,
	input: TransitionClassCheckoutExecution,
): Promise<ClassCheckoutExecutionState> {
	const nextCheckpoint: ClassCheckoutCheckpoint =
		input.checkpoint ?? current.checkpoint;
	const nextState: ClassCheckoutExecutionState = input.state ?? current.state;
	const releaseLease = input.releaseLease || nextState !== "running";
	const leaseOwner = releaseLease ? null : current.leaseOwner;
	const leaseExpires = releaseLease ? null : current.leaseExpiresAtIso;
	const cartId =
		input.shopifyCartId !== undefined
			? input.shopifyCartId
			: current.shopifyCartId;
	const binding =
		(input.storefrontBinding !== undefined
			? input.storefrontBinding
			: current.storefrontBinding) ?? null;
	const resultCode =
		input.resultCode !== undefined ? input.resultCode : current.resultCode;
	if (input.eventType) {
		await tx.unsafe(
			`WITH updated AS (
				UPDATE ${schema}.class_checkout_executions
				SET checkpoint = $3, state = $4, lease_owner = $5,
					lease_expires_at = $6::timestamptz, shopify_cart_id = $7,
					storefront_binding = $8::jsonb, result_code = $9,
					recovery_recorded_at = CASE WHEN $4 = 'recovery_required' THEN COALESCE(recovery_recorded_at, clock_timestamp()) ELSE recovery_recorded_at END,
					updated_at = clock_timestamp()
				WHERE organization_id = $1 AND intent_id = $2
				RETURNING organization_id, intent_id
			)
			INSERT INTO ${schema}.class_checkout_execution_events (
				id, organization_id, intent_id, generation, event_type, evidence
			)
			SELECT $10, organization_id, intent_id, $11, $12, $13::jsonb FROM updated`,
			[
				input.claim.organizationId,
				input.claim.intentId,
				nextCheckpoint,
				nextState,
				leaseOwner,
				leaseExpires,
				cartId,
				binding,
				resultCode,
				randomUUID(),
				input.claim.generation,
				input.eventType,
				input.evidence ?? {},
			],
		);
	} else {
		await tx.unsafe(
			`UPDATE ${schema}.class_checkout_executions
			SET checkpoint = $3, state = $4, lease_owner = $5,
				lease_expires_at = $6::timestamptz, shopify_cart_id = $7,
				storefront_binding = $8::jsonb, result_code = $9,
				recovery_recorded_at = CASE WHEN $4 = 'recovery_required' THEN COALESCE(recovery_recorded_at, clock_timestamp()) ELSE recovery_recorded_at END,
				updated_at = clock_timestamp()
			WHERE organization_id = $1 AND intent_id = $2`,
			[
				input.claim.organizationId,
				input.claim.intentId,
				nextCheckpoint,
				nextState,
				leaseOwner,
				leaseExpires,
				cartId,
				binding,
				resultCode,
			],
		);
	}
	return nextState;
}

export async function transitionExecutionTx(
	tx: SqlRunner,
	schema: string,
	input: TransitionClassCheckoutExecution,
): Promise<boolean> {
	await advisoryLockExecutionTx(
		tx,
		input.claim.organizationId,
		input.claim.intentId,
	);
	const { row, nowIso } = await selectExecutionRowWithClock(
		tx,
		schema,
		input.claim.organizationId,
		input.claim.intentId,
		true,
	);
	if (!row) return false;
	const current = rowToExecution(row);
	if (!executionClaimMatches(current, input.claim, nowIso)) {
		return false;
	}
	if (input.state === "rejected" && current.checkpoint !== "prepared") {
		throw new Error(
			"An externally dispatched checkout requires audited recovery.",
		);
	}
	const nextState = await persistExecutionTransitionTx(
		tx,
		schema,
		current,
		input,
	);
	if (nextState === "rejected") {
		await tx.unsafe(
			`UPDATE ${schema}.checkout_intents SET status = 'superseded'
			WHERE organization_id = $1 AND id = $2`,
			[input.claim.organizationId, input.claim.intentId],
		);
	}
	return true;
}

export async function recordRecoveryRequiredTx(
	tx: SqlRunner,
	schema: string,
	input: {
		claim: ClassCheckoutClaim;
		reason: string;
		evidence?: ClassCheckoutEvidence;
	},
): Promise<boolean> {
	const { organizationId: orgId, intentId, generation } = input.claim;
	await advisoryLockExecutionTx(tx, orgId, intentId);
	const { row, nowIso } = await selectExecutionRowWithClock(
		tx,
		schema,
		orgId,
		intentId,
		true,
	);
	if (
		!row ||
		!executionClaimMatches(rowToExecution(row), input.claim, nowIso)
	) {
		return false;
	}
	await tx.unsafe(
		`WITH updated AS (
			UPDATE ${schema}.class_checkout_executions
			SET state = 'recovery_required', lease_owner = NULL, lease_expires_at = NULL,
				result_code = $3,
				recovery_recorded_at = COALESCE(recovery_recorded_at, clock_timestamp()),
				updated_at = clock_timestamp()
			WHERE organization_id = $1 AND intent_id = $2
			RETURNING organization_id, intent_id
		)
		INSERT INTO ${schema}.class_checkout_execution_events (
			id, organization_id, intent_id, generation, event_type, evidence
		)
		SELECT $4, organization_id, intent_id, $5, 'recovery_required', $6::jsonb FROM updated`,
		[
			orgId,
			intentId,
			input.reason,
			randomUUID(),
			generation,
			{ code: input.reason, ...input.evidence },
		],
	);
	return true;
}

export {
	findUnissuedInvalidCartRestartQuery,
	isUnissuedCartReplacementBlockedQuery,
	resolveExecutionTx,
	restartUnissuedInvalidCartTx,
} from "./checkout-execution-restart-queries.js";
