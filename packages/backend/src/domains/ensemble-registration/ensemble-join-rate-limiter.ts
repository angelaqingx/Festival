import { AppError } from "@festival/common";

export interface EnsembleJoinRateLimiterOptions {
	maxAttempts?: number;
	windowMs?: number;
	maxEntries?: number;
	now?: () => number;
}

const DEFAULT_MAX_ATTEMPTS = 10;
const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_MAX_ENTRIES = 10_000;

/**
 * Bounded in-memory sliding-window rate limiter keyed by `${organizationId}:${customerId}`
 * to throttle brute-force guessing of 6-digit ensemble join codes.
 */
export class EnsembleJoinRateLimiter {
	private readonly maxAttempts: number;
	private readonly windowMs: number;
	private readonly maxEntries: number;
	private readonly now: () => number;
	private readonly buckets = new Map<string, number[]>();

	constructor(options: EnsembleJoinRateLimiterOptions = {}) {
		this.maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
		this.windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
		this.maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
		this.now = options.now ?? (() => Date.now());
	}

	consume(organizationId: string, customerId: string): void {
		const key = `${organizationId}:${customerId}`;
		const nowMs = this.now();
		const windowStart = nowMs - this.windowMs;
		const existing = this.buckets.get(key) ?? [];
		const recent = existing.filter((ts) => ts > windowStart);

		if (recent.length >= this.maxAttempts) {
			this.buckets.set(key, recent);
			throw new AppError(
				"Too many ensemble join attempts. Please wait before trying again.",
				429,
				"ensemble_join_rate_limited",
			);
		}

		recent.push(nowMs);
		if (this.buckets.has(key)) {
			this.buckets.delete(key);
		} else if (this.buckets.size >= this.maxEntries) {
			this.evictOldest(windowStart);
		}
		this.buckets.set(key, recent);
	}

	remainingAttempts(organizationId: string, customerId: string): number {
		const key = `${organizationId}:${customerId}`;
		const windowStart = this.now() - this.windowMs;
		const recent = (this.buckets.get(key) ?? []).filter(
			(ts) => ts > windowStart,
		);
		return Math.max(0, this.maxAttempts - recent.length);
	}

	reset(): void {
		this.buckets.clear();
	}

	private evictOldest(windowStart: number): void {
		for (const [entryKey, timestamps] of this.buckets) {
			if (!timestamps.some((ts) => ts > windowStart)) {
				this.buckets.delete(entryKey);
			}
		}
		while (this.buckets.size >= this.maxEntries) {
			const oldestKey = this.buckets.keys().next().value;
			if (oldestKey === undefined) break;
			this.buckets.delete(oldestKey);
		}
	}
}
