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

export function isConnectFallbackError(error: unknown): boolean {
	if (!error || typeof error !== "object" || postConnectErrors.has(error)) {
		return false;
	}
	const code = (error as NodeJS.ErrnoException).code;
	return typeof code === "string" && CONNECT_FALLBACK_CODES.has(code);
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

export interface DnsFailoverAttemptParams<T, A> {
	answers: readonly A[];
	startIndex: number;
	policy: DnsFailoverPolicy;
	budgetSignal: AbortSignal;
	attempt: (answer: A) => Promise<T>;
	onExhausted: () => void;
}

export async function executeDnsFailover<T, A>(
	params: DnsFailoverAttemptParams<T, A>,
): Promise<T> {
	const { answers, startIndex, policy, budgetSignal, attempt, onExhausted } =
		params;
	const count = answers.length;
	if (count === 0) throw new Error("Unsafe Customer Account DNS response.");
	const maxAttempts = policy === "none" ? 1 : count;
	let connectFailures = 0;
	let lastError: unknown;
	for (let offset = 0; offset < maxAttempts; offset++) {
		const answer = answers[(startIndex + offset) % count];
		if (!answer) throw new Error("Unsafe Customer Account DNS response.");
		try {
			return await attempt(answer);
		} catch (error) {
			lastError = error;
			if (budgetSignal.aborted || !isConnectFallbackError(error)) throw error;
			connectFailures++;
		}
	}
	if (policy === "all-answers" && connectFailures === count) {
		onExhausted();
	}
	throw lastError;
}
