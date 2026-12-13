import type { ClientRequest } from "node:http";

/**
 * General DNS-address failover policy for SSRF-pinned HTTPS requests.
 *
 * Pinning requests to pre-validated IP addresses bypasses Node's built-in
 * Happy Eyeballs (`autoSelectFamily`) fallback across resolved addresses and
 * address families. This module compensates by failing over across validated
 * DNS answers on pre-connect network errors within a shared request budget.
 *
 * Revisit conditions:
 * 1. Shopify/Cloudflare introduces per-client IP caching or affinity that
 *    breaks when failing over across resolved IPs or IP families.
 * 2. Another infrastructure or runtime layer takes over validated DNS failover.
 */
export type DnsFailoverPolicy = "all-answers" | "none";

export type DnsFailoverOutcome = "recovered" | "exhausted";

export interface DnsFailoverLogEvent {
	event: "customer_account_dns_failover";
	outcome: DnsFailoverOutcome;
	policy: DnsFailoverPolicy;
	failedFamily: 4 | 6;
	recoveredFamily: 4 | 6 | null;
	code: string;
	attempts: number;
	answerCount: number;
	leaseEvicted: boolean;
}

export interface DnsFailoverMetrics {
	readonly recovered: number;
	readonly exhausted: number;
	readonly leaseEvicted: number;
}

export interface MutableDnsFailoverMetrics {
	recovered: number;
	exhausted: number;
	leaseEvicted: number;
}

export function createMutableDnsFailoverMetrics(): MutableDnsFailoverMetrics {
	return {
		recovered: 0,
		exhausted: 0,
		leaseEvicted: 0,
	};
}

export function createDnsFailoverMetrics(): DnsFailoverMetrics {
	return createMutableDnsFailoverMetrics();
}

export function recordDnsFailoverEvent(
	counters: MutableDnsFailoverMetrics,
	event: DnsFailoverLogEvent,
): void {
	counters[event.outcome] += 1;
	if (event.leaseEvicted) {
		counters.leaseEvicted += 1;
	}
}

export function mergeDnsFailoverMetrics(
	sources: readonly DnsFailoverMetrics[],
): DnsFailoverMetrics {
	const merged = createMutableDnsFailoverMetrics();
	for (const source of sources) {
		merged.recovered += source.recovered;
		merged.exhausted += source.exhausted;
		merged.leaseEvicted += source.leaseEvicted;
	}
	return merged;
}

export const DEFAULT_DNS_FAILOVER_POLICY: DnsFailoverPolicy = "all-answers";

const CONNECT_FALLBACK_CODES = new Set([
	"ECONNREFUSED",
	"ENETUNREACH",
	"EHOSTUNREACH",
	"EADDRNOTAVAIL",
	"ETIMEDOUT",
]);

const postConnectErrors = new WeakSet<object>();

export function markPostConnectError(error: unknown): unknown {
	if (error && typeof error === "object") {
		postConnectErrors.add(error);
	}
	return error;
}

export function isPostConnectError(error: unknown): boolean {
	return Boolean(
		error && typeof error === "object" && postConnectErrors.has(error),
	);
}

function getConnectFallbackCode(error: unknown): string | null {
	if (!error || typeof error !== "object") return null;
	const code = (error as NodeJS.ErrnoException).code;
	return typeof code === "string" && CONNECT_FALLBACK_CODES.has(code)
		? code
		: null;
}

export function isConnectFallbackError(error: unknown): boolean {
	return !isPostConnectError(error) && getConnectFallbackCode(error) !== null;
}

export function createRequestBudgetSignal(
	callerSignal: AbortSignal | null | undefined,
	timeoutMs: number,
): AbortSignal {
	const timeout = AbortSignal.timeout(timeoutMs);
	return callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout;
}

export function trackPostConnectErrors(
	request: ClientRequest,
	reject: (reason?: unknown) => void,
): void {
	let socketConnected = false;
	request.on("socket", (socket) => {
		if (!socket.connecting) {
			socketConnected = true;
		} else {
			socket.once("connect", () => {
				socketConnected = true;
			});
		}
	});
	request.on("error", (error) => {
		reject(socketConnected ? markPostConnectError(error) : error);
	});
}

interface FailoverState {
	connectFailures: number;
	firstFailedFamily: 4 | 6 | null;
	firstFailedCode: string | null;
}

function logDnsFailoverEvent(
	event: Omit<DnsFailoverLogEvent, "event">,
	onEvent?: (event: DnsFailoverLogEvent) => void,
): void {
	const payload: DnsFailoverLogEvent = {
		event: "customer_account_dns_failover",
		...event,
	};
	console.warn(JSON.stringify(payload));
	onEvent?.(payload);
}

function logRecovered(
	policy: DnsFailoverPolicy,
	state: FailoverState,
	meta: { family: 4 | 6; attempts: number; answerCount: number },
	onEvent?: (event: DnsFailoverLogEvent) => void,
): void {
	if (!state.firstFailedFamily || !state.firstFailedCode) return;
	logDnsFailoverEvent(
		{
			outcome: "recovered",
			policy,
			failedFamily: state.firstFailedFamily,
			recoveredFamily: meta.family,
			code: state.firstFailedCode,
			attempts: meta.attempts,
			answerCount: meta.answerCount,
			leaseEvicted: false,
		},
		onEvent,
	);
}

function finishFailoverFailure<T, A extends { family: 4 | 6 }>(
	params: DnsFailoverAttemptParams<T, A>,
	state: FailoverState,
	answerCount: number,
): void {
	if (!state.firstFailedFamily || !state.firstFailedCode) return;
	if (
		params.policy === "all-answers" &&
		state.connectFailures === answerCount
	) {
		params.onExhausted();
		logDnsFailoverEvent(
			{
				outcome: "exhausted",
				policy: params.policy,
				failedFamily: state.firstFailedFamily,
				recoveredFamily: null,
				code: state.firstFailedCode,
				attempts: state.connectFailures,
				answerCount,
				leaseEvicted: true,
			},
			params.onEvent,
		);
	}
}

export interface DnsFailoverAttemptParams<T, A extends { family: 4 | 6 }> {
	answers: readonly A[];
	startIndex: number;
	policy: DnsFailoverPolicy;
	budgetSignal: AbortSignal;
	attempt: (answer: A) => Promise<T>;
	onExhausted: () => void;
	onEvent?: (event: DnsFailoverLogEvent) => void;
}

export async function executeDnsFailover<T, A extends { family: 4 | 6 }>(
	params: DnsFailoverAttemptParams<T, A>,
): Promise<T> {
	const { answers, startIndex, policy, budgetSignal } = params;
	const count = answers.length;
	if (count === 0) throw new Error("Unsafe Customer Account DNS response.");
	const maxAttempts = policy === "none" ? 1 : count;
	const state: FailoverState = {
		connectFailures: 0,
		firstFailedFamily: null,
		firstFailedCode: null,
	};
	let lastError: unknown;
	for (let offset = 0; offset < maxAttempts; offset++) {
		const answer = answers[(startIndex + offset) % count];
		if (!answer) throw new Error("Unsafe Customer Account DNS response.");
		try {
			const result = await params.attempt(answer);
			if (offset > 0)
				logRecovered(
					policy,
					state,
					{
						family: answer.family,
						attempts: offset + 1,
						answerCount: count,
					},
					params.onEvent,
				);
			return result;
		} catch (error) {
			lastError = error;
			const code = getConnectFallbackCode(error);
			if (budgetSignal.aborted || isPostConnectError(error) || code === null) {
				throw error;
			}
			state.connectFailures++;
			state.firstFailedFamily ??= answer.family;
			state.firstFailedCode ??= code;
		}
	}
	finishFailoverFailure(params, state, count);
	throw lastError;
}
