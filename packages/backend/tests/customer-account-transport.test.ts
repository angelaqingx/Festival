import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { Agent } from "node:https";
import { createSecureContext } from "node:tls";
import { BoundedAsyncCache } from "../src/customer/bounded-async-cache.js";
import {
	buildCustomerAccountRequestOptions,
	CUSTOMER_ACCOUNT_TLS_OPTIONS,
	type CustomerAccountRawResponse,
	CustomerAccountTransport,
	createDnsFailoverMetrics,
	type DnsAnswer,
	isGlobalAddress,
	markPostConnectError,
	mergeDnsFailoverMetrics,
} from "../src/customer/customer-account-transport.js";

const DUAL_STACK_ANSWERS: DnsAnswer[] = [
	{ address: "2606:4700:4700::1111", family: 6, ttlSeconds: 60 },
	{ address: "1.1.1.1", family: 4, ttlSeconds: 60 },
];

function errno(code: string): NodeJS.ErrnoException {
	const err = new Error(`connect ${code}`) as NodeJS.ErrnoException;
	err.code = code;
	return err;
}

function raw(value: unknown): CustomerAccountRawResponse {
	const bytes = Buffer.from(JSON.stringify(value));
	return {
		status: 200,
		contentLength: bytes.byteLength,
		body: (async function* () {
			yield bytes;
		})(),
	};
}

describe("CustomerAccountTransport", () => {
	it("rejects non-global, reserved, mapped, and malformed DNS answers", () => {
		for (const answer of [
			{ address: "127.0.0.1", family: 4, ttlSeconds: 60 },
			{ address: "10.0.0.1", family: 4, ttlSeconds: 60 },
			{ address: "169.254.169.254", family: 4, ttlSeconds: 60 },
			{ address: "192.0.2.1", family: 4, ttlSeconds: 60 },
			{ address: "::1", family: 6, ttlSeconds: 60 },
			{ address: "::ffff:8.8.8.8", family: 6, ttlSeconds: 60 },
			{ address: "fc00::1", family: 6, ttlSeconds: 60 },
			{ address: "8.8.8.8", family: 6, ttlSeconds: 60 },
			{ address: "not-an-address", family: 4, ttlSeconds: 60 },
		] as DnsAnswer[])
			expect(isGlobalAddress(answer)).toBe(false);
		expect(
			isGlobalAddress({ address: "8.8.8.8", family: 4, ttlSeconds: 60 }),
		).toBe(true);
	});

	it("pins requests to validated answers and rotates the connection at DNS expiry", async () => {
		let now = 0;
		let resolves = 0;
		const seen: Array<{ address: string; agent: Agent }> = [];
		const transport = new CustomerAccountTransport({
			now: () => now,
			dnsTtlMs: 60_000,
			resolver: async () => {
				resolves++;
				return [
					{
						address: resolves === 1 ? "8.8.8.8" : "1.1.1.1",
						family: 4,
						ttlSeconds: 2,
					},
				];
			},
			requester: async (_url, answer, agent) => {
				seen.push({ address: answer.address, agent });
				return raw({ ok: true });
			},
		});
		const url = new URL("https://store.example.com/metadata");
		await transport.json(url, "store.example.com");
		now = 1_000;
		await transport.json(url, "store.example.com");
		now = 2_001;
		await transport.json(url, "store.example.com");
		expect(seen.map((value) => value.address)).toEqual([
			"8.8.8.8",
			"8.8.8.8",
			"1.1.1.1",
		]);
		expect(seen[0]?.agent).toBe(seen[1]?.agent);
		expect(seen[2]?.agent).not.toBe(seen[1]?.agent);
		expect(resolves).toBe(2);
	});

	it("retires an expired pool without aborting a response already in flight", async () => {
		let now = 0;
		let resolves = 0;
		let releaseFirstBody: (() => void) | undefined;
		let markFirstBodyStarted: (() => void) | undefined;
		const firstBodyStarted = new Promise<void>((resolve) => {
			markFirstBodyStarted = resolve;
		});
		const firstBodyReleased = new Promise<void>((resolve) => {
			releaseFirstBody = resolve;
		});
		const agents: Agent[] = [];
		const destroyCalls = new Map<Agent, number>();
		const transport = new CustomerAccountTransport({
			now: () => now,
			dnsTtlMs: 1_000,
			resolver: async () => {
				resolves++;
				return [{ address: "8.8.8.8", family: 4, ttlSeconds: 1 }];
			},
			requester: async (_url, _answer, agent) => {
				if (!destroyCalls.has(agent)) {
					agents.push(agent);
					destroyCalls.set(agent, 0);
					const destroy = agent.destroy.bind(agent);
					agent.destroy = () => {
						destroyCalls.set(agent, (destroyCalls.get(agent) ?? 0) + 1);
						destroy();
					};
				}
				if (agents.length !== 1) return raw({ request: "second" });
				return {
					status: 200,
					body: (async function* () {
						markFirstBodyStarted?.();
						await firstBodyReleased;
						yield Buffer.from(JSON.stringify({ request: "first" }));
					})(),
				};
			},
		});
		const url = new URL("https://store.example.com/metadata");
		const first = transport.json(url, "store.example.com");
		await firstBodyStarted;

		now = 1_001;
		/* A metrics read expires cache entries and must not kill the active socket. */
		expect(transport.metrics().expirations).toBe(1);
		expect(destroyCalls.get(agents[0] as Agent)).toBe(0);
		expect(await transport.json(url, "store.example.com")).toEqual({
			request: "second",
		});
		expect(agents).toHaveLength(2);
		expect(destroyCalls.get(agents[0] as Agent)).toBe(0);

		releaseFirstBody?.();
		expect(await first).toEqual({ request: "first" });
		expect(destroyCalls.get(agents[0] as Agent)).toBe(1);
		expect(destroyCalls.get(agents[1] as Agent)).toBe(0);
		expect(resolves).toBe(2);
	});

	it("rejects a mixed safe/private answer set before opening a request", async () => {
		let requests = 0;
		const transport = new CustomerAccountTransport({
			resolver: async () => [
				{ address: "8.8.8.8", family: 4, ttlSeconds: 60 },
				{ address: "127.0.0.1", family: 4, ttlSeconds: 60 },
			],
			requester: async () => {
				requests++;
				return raw({ ok: true });
			},
		});
		await expect(
			transport.json(
				new URL("https://store.example.com/metadata"),
				"store.example.com",
			),
		).rejects.toThrow("Unsafe");
		expect(requests).toBe(0);
	});

	it("rejects unsafe endpoint relationships and redirects", async () => {
		let requests = 0;
		const transport = new CustomerAccountTransport({
			resolver: async () => [{ address: "8.8.8.8", family: 4, ttlSeconds: 60 }],
			requester: async () => {
				requests++;
				return { ...raw({}), status: 302 };
			},
		});
		for (const url of [
			"http://store.example.com/path",
			"https://user:password@store.example.com/path",
			"https://store.example.com:8443/path",
			"https://evil.example.com/path",
			"https://127.0.0.1/path",
		])
			await expect(
				transport.json(new URL(url), "store.example.com"),
			).rejects.toThrow("Unsafe");
		expect(requests).toBe(0);
		await expect(
			transport.json(
				new URL("https://store.example.com/redirect"),
				"store.example.com",
			),
		).rejects.toThrow("upstream");
		expect(requests).toBe(1);
	});

	it("allows Shopify's root host without allowing suffix lookalikes", () => {
		const transport = new CustomerAccountTransport();
		for (const url of [
			"https://shopify.com/authentication/shop-1/oauth/authorize",
			"https://accounts.shopify.com/authentication/shop-1/oauth/token",
			"https://store.myshopify.com/customer/api/2026-07/graphql",
		])
			expect(() =>
				transport.assertDestination(new URL(url), "store.myshopify.com"),
			).not.toThrow();

		for (const url of [
			"https://evilshopify.com/auth",
			"https://shopify.com.example.com/auth",
		])
			expect(() =>
				transport.assertDestination(new URL(url), "store.myshopify.com"),
			).toThrow("Unsafe Customer Account destination.");
	});

	it("does not cache a failed DNS validation", async () => {
		let resolves = 0;
		const transport = new CustomerAccountTransport({
			resolver: async () => [
				{
					address: ++resolves === 1 ? "127.0.0.1" : "8.8.8.8",
					family: 4,
					ttlSeconds: 60,
				},
			],
			requester: async () => raw({ ok: true }),
		});
		const url = new URL("https://store.example.com/path");
		await expect(transport.json(url, "store.example.com")).rejects.toThrow(
			"Unsafe",
		);
		expect(await transport.json(url, "store.example.com")).toEqual({
			ok: true,
		});
		expect(resolves).toBe(2);
	});

	it("coalesces same-host DNS work without serializing different hosts", async () => {
		const releases = new Map<string, () => void>();
		const calls: string[] = [];
		const transport = new CustomerAccountTransport({
			resolver: (hostname) =>
				new Promise((resolve) => {
					calls.push(hostname);
					releases.set(hostname, () =>
						resolve([{ address: "8.8.8.8", family: 4, ttlSeconds: 60 }]),
					);
				}),
			requester: async () => raw({ ok: true }),
		});
		const same = Array.from({ length: 8 }, () =>
			transport.json(new URL("https://one.example.com/x"), "one.example.com"),
		);
		const other = transport.json(
			new URL("https://two.example.com/x"),
			"two.example.com",
		);
		await Promise.resolve();
		expect(calls.sort()).toEqual(["one.example.com", "two.example.com"]);
		releases.get("one.example.com")?.();
		releases.get("two.example.com")?.();
		await Promise.all([...same, other]);
		expect(transport.metrics().coalesced).toBe(7);
	});

	it("cancels one DNS wait without disrupting another caller", async () => {
		const lookup = Promise.withResolvers<DnsAnswer[]>();
		let requests = 0;
		const transport = new CustomerAccountTransport({
			resolver: () => lookup.promise,
			requester: async () => {
				requests++;
				return raw({ ok: true });
			},
		});
		const url = new URL("https://store.example.com/metadata");
		const controller = new AbortController();
		const cancelled = transport.json(url, url.hostname, {
			signal: controller.signal,
		});
		const active = transport.json(url, url.hostname);
		const reason = new Error("Checkout lookup timed out.");
		controller.abort(reason);
		await expect(cancelled).rejects.toBe(reason);
		expect(requests).toBe(0);
		lookup.resolve([{ address: "8.8.8.8", family: 4, ttlSeconds: 60 }]);
		await expect(active).resolves.toEqual({ ok: true });
		expect(requests).toBe(1);
		expect(transport.metrics().coalesced).toBe(1);
	});

	it("enforces the response limit while streaming", async () => {
		const transport = new CustomerAccountTransport({
			resolver: async () => [{ address: "8.8.8.8", family: 4, ttlSeconds: 60 }],
			requester: async () => ({
				status: 200,
				body: (async function* () {
					yield new Uint8Array(513 * 1_024);
				})(),
			}),
		});
		await expect(
			transport.json(
				new URL("https://store.example.com/large"),
				"store.example.com",
			),
		).rejects.toThrow("too large");
	});

	it("falls back to remaining validated answers on pre-response connect errors", async () => {
		const tried: Array<{ address: string; family: 4 | 6 }> = [];
		const transport = new CustomerAccountTransport({
			resolver: async () => [
				{ address: "2606:4700:4700::1111", family: 6, ttlSeconds: 60 },
				{ address: "1.1.1.1", family: 4, ttlSeconds: 60 },
			],
			requester: async (_url, answer) => {
				tried.push({ address: answer.address, family: answer.family });
				if (answer.family === 6) {
					const err = new Error(
						"connect ECONNREFUSED 2606:4700:4700::1111:443",
					) as NodeJS.ErrnoException;
					err.code = "ECONNREFUSED";
					throw err;
				}
				return raw({ ok: true });
			},
		});
		const result = await transport.json(
			new URL("https://store.example.com/metadata"),
			"store.example.com",
		);
		expect(result).toEqual({ ok: true });
		expect(tried).toEqual([
			{ address: "2606:4700:4700::1111", family: 6 },
			{ address: "1.1.1.1", family: 4 },
		]);
	});

	it("does not fall back on non-connect errors", async () => {
		const tried: string[] = [];
		const err = errno("ECONNRESET");
		const transport = new CustomerAccountTransport({
			resolver: async () => DUAL_STACK_ANSWERS,
			requester: async (_url, answer) => {
				tried.push(answer.address);
				throw err;
			},
		});
		await expect(
			transport.json(
				new URL("https://store.example.com/metadata"),
				"store.example.com",
			),
		).rejects.toBe(err);
		expect(tried).toEqual(["2606:4700:4700::1111"]);
	});

	it("halts fallback when AbortSignal is aborted during an attempt", async () => {
		const tried: string[] = [];
		const controller = new AbortController();
		const err = errno("ECONNREFUSED");
		const transport = new CustomerAccountTransport({
			resolver: async () => DUAL_STACK_ANSWERS,
			requester: async (_url, answer) => {
				tried.push(answer.address);
				controller.abort();
				throw err;
			},
		});
		await expect(
			transport.json(
				new URL("https://store.example.com/metadata"),
				"store.example.com",
				{ signal: controller.signal },
			),
		).rejects.toBe(err);
		expect(tried).toEqual(["2606:4700:4700::1111"]);
	});

	it("rethrows the final connect error when all answers are exhausted", async () => {
		const tried: string[] = [];
		const firstErr = errno("ECONNREFUSED");
		const secondErr = errno("ETIMEDOUT");
		const transport = new CustomerAccountTransport({
			resolver: async () => DUAL_STACK_ANSWERS,
			requester: async (_url, answer) => {
				tried.push(answer.address);
				throw answer.family === 6 ? firstErr : secondErr;
			},
		});
		await expect(
			transport.json(
				new URL("https://store.example.com/metadata"),
				"store.example.com",
			),
		).rejects.toBe(secondErr);
		expect(tried).toEqual(["2606:4700:4700::1111", "1.1.1.1"]);
	});

	it('disables failover when dnsFailoverPolicy is "none"', async () => {
		const tried: string[] = [];
		const err = errno("ECONNREFUSED");
		const transport = new CustomerAccountTransport({
			dnsFailoverPolicy: "none",
			resolver: async () => DUAL_STACK_ANSWERS,
			requester: async (_url, answer) => {
				tried.push(answer.address);
				throw err;
			},
		});
		await expect(
			transport.json(
				new URL("https://store.example.com/metadata"),
				"store.example.com",
			),
		).rejects.toBe(err);
		expect(tried).toEqual(["2606:4700:4700::1111"]);
	});

	it("stops failover when shared requestTimeoutMs budget expires mid-sequence", async () => {
		const tried: string[] = [];
		const err = errno("ETIMEDOUT");
		const transport = new CustomerAccountTransport({
			requestTimeoutMs: 30,
			resolver: async () => DUAL_STACK_ANSWERS,
			requester: async (_url, answer, _agent, init) => {
				tried.push(answer.address);
				await new Promise((resolve) => setTimeout(resolve, 60));
				expect(init?.signal?.aborted).toBe(true);
				throw err;
			},
		});
		await expect(
			transport.json(
				new URL("https://store.example.com/metadata"),
				"store.example.com",
			),
		).rejects.toBe(err);
		expect(tried).toEqual(["2606:4700:4700::1111"]);
	});

	it("does not fail over on post-connect ETIMEDOUT errors", async () => {
		const tried: string[] = [];
		const err = markPostConnectError(errno("ETIMEDOUT"));
		const transport = new CustomerAccountTransport({
			resolver: async () => DUAL_STACK_ANSWERS,
			requester: async (_url, answer) => {
				tried.push(answer.address);
				throw err;
			},
		});
		await expect(
			transport.json(
				new URL("https://store.example.com/metadata"),
				"store.example.com",
			),
		).rejects.toBe(err);
		expect(tried).toEqual(["2606:4700:4700::1111"]);
	});

	it("evicts the DNS lease when all answers fail with connect errors", async () => {
		let resolves = 0;
		const tried: string[] = [];
		const transport = new CustomerAccountTransport({
			resolver: async () => {
				resolves++;
				return resolves === 1
					? DUAL_STACK_ANSWERS
					: [{ address: "8.8.8.8", family: 4, ttlSeconds: 60 }];
			},
			requester: async (_url, answer) => {
				tried.push(answer.address);
				if (answer.address !== "8.8.8.8") throw errno("ECONNREFUSED");
				return raw({ ok: true });
			},
		});
		const url = new URL("https://store.example.com/metadata");
		await expect(transport.json(url, "store.example.com")).rejects.toThrow(
			"ECONNREFUSED",
		);
		await expect(transport.json(url, "store.example.com")).resolves.toEqual({
			ok: true,
		});
		expect(resolves).toBe(2);
		expect(tried).toEqual(["2606:4700:4700::1111", "1.1.1.1", "8.8.8.8"]);
	});

	it("evicts a single-answer lease on connect error so the next request re-resolves", async () => {
		let resolves = 0;
		const tried: string[] = [];
		const transport = new CustomerAccountTransport({
			resolver: async () => {
				resolves++;
				return [
					{
						address: resolves === 1 ? "1.1.1.1" : "8.8.8.8",
						family: 4,
						ttlSeconds: 60,
					},
				];
			},
			requester: async (_url, answer) => {
				tried.push(answer.address);
				if (answer.address === "1.1.1.1") throw errno("ECONNREFUSED");
				return raw({ ok: true });
			},
		});
		const url = new URL("https://store.example.com/metadata");
		await expect(transport.json(url, "store.example.com")).rejects.toThrow(
			"ECONNREFUSED",
		);
		await expect(transport.json(url, "store.example.com")).resolves.toEqual({
			ok: true,
		});
		expect(resolves).toBe(2);
		expect(tried).toEqual(["1.1.1.1", "8.8.8.8"]);
	});

	it("does not fail over on TLS errors", async () => {
		const tried: string[] = [];
		const err = errno("ERR_TLS_CERT_ALTNAME_INVALID");
		const transport = new CustomerAccountTransport({
			resolver: async () => DUAL_STACK_ANSWERS,
			requester: async (_url, answer) => {
				tried.push(answer.address);
				throw err;
			},
		});
		await expect(
			transport.json(
				new URL("https://store.example.com/metadata"),
				"store.example.com",
			),
		).rejects.toBe(err);
		expect(tried).toEqual(["2606:4700:4700::1111"]);
	});

	it("uses runtime-default TLS on lease HTTPS agents when pqTlsEnabled is omitted or false", async () => {
		let defaultAgent: Agent | undefined;
		let disabledAgent: Agent | undefined;
		const defaultTransport = new CustomerAccountTransport({
			resolver: async () => [{ address: "8.8.8.8", family: 4, ttlSeconds: 60 }],
			requester: async (_url, _answer, agent) => {
				defaultAgent = agent;
				return raw({ ok: true });
			},
		});
		const disabledTransport = new CustomerAccountTransport({
			pqTlsEnabled: false,
			resolver: async () => [{ address: "8.8.8.8", family: 4, ttlSeconds: 60 }],
			requester: async (_url, _answer, agent) => {
				disabledAgent = agent;
				return raw({ ok: true });
			},
		});
		const url = new URL("https://store.example.com/metadata");
		await defaultTransport.json(url, "store.example.com");
		await disabledTransport.json(url, "store.example.com");
		expect(defaultAgent?.options.keepAlive).toBe(true);
		expect(defaultAgent?.options.minVersion).toBeUndefined();
		expect(defaultAgent?.options.ecdhCurve).toBeUndefined();
		expect(disabledAgent?.options.keepAlive).toBe(true);
		expect(disabledAgent?.options.minVersion).toBeUndefined();
		expect(disabledAgent?.options.ecdhCurve).toBeUndefined();
	});

	it("enforces TLS 1.3 and hybrid PQ key exchange on lease HTTPS agents when pqTlsEnabled is true", async () => {
		let capturedAgent: Agent | undefined;
		const transport = new CustomerAccountTransport({
			pqTlsEnabled: true,
			resolver: async () => [{ address: "8.8.8.8", family: 4, ttlSeconds: 60 }],
			requester: async (_url, _answer, agent) => {
				capturedAgent = agent;
				return raw({ ok: true });
			},
		});
		await transport.json(
			new URL("https://store.example.com/metadata"),
			"store.example.com",
		);
		expect(capturedAgent?.options).toMatchObject({
			keepAlive: true,
			minVersion: "TLSv1.3",
			ecdhCurve: "X25519MLKEM768:X25519:P-256:P-384",
		});
	});

	it("leaves TLS constraints unset on HTTPS request options by default and enforces them when pqTlsEnabled is true", () => {
		const agent = new Agent({
			keepAlive: true,
		});
		const controller = new AbortController();
		try {
			const defaultOptions = buildCustomerAccountRequestOptions({
				url: new URL("https://store.example.com/metadata?foo=bar"),
				answer: { address: "8.8.8.8", family: 4, ttlSeconds: 60 },
				agent,
				headers: { host: "store.example.com" },
				signal: controller.signal,
				method: "POST",
			});
			expect(defaultOptions).toMatchObject({
				hostname: "8.8.8.8",
				family: 4,
				port: 443,
				servername: "store.example.com",
				path: "/metadata?foo=bar",
				method: "POST",
				agent,
				signal: controller.signal,
			});
			expect(defaultOptions.minVersion).toBeUndefined();
			expect(defaultOptions.ecdhCurve).toBeUndefined();

			const pqOptions = buildCustomerAccountRequestOptions({
				url: new URL("https://store.example.com/metadata?foo=bar"),
				answer: { address: "8.8.8.8", family: 4, ttlSeconds: 60 },
				agent,
				headers: { host: "store.example.com" },
				signal: controller.signal,
				method: "POST",
				pqTlsEnabled: true,
			});
			expect(pqOptions).toMatchObject({
				hostname: "8.8.8.8",
				family: 4,
				port: 443,
				servername: "store.example.com",
				path: "/metadata?foo=bar",
				method: "POST",
				agent,
				signal: controller.signal,
				minVersion: "TLSv1.3",
				ecdhCurve: "X25519MLKEM768:X25519:P-256:P-384",
			});
		} finally {
			agent.destroy();
		}
	});

	it("accepts configured TLS options in the runtime TLS stack and rejects invalid curves", () => {
		expect(() =>
			createSecureContext(CUSTOMER_ACCOUNT_TLS_OPTIONS),
		).not.toThrow();
		expect(() =>
			createSecureContext({
				...CUSTOMER_ACCOUNT_TLS_OPTIONS,
				ecdhCurve: "INVALID_CURVE_XYZ",
			}),
		).toThrow();
	});

	describe("DNS failover structured logging", () => {
		let warnSpy: ReturnType<typeof spyOn> | undefined;

		afterEach(() => {
			warnSpy?.mockRestore();
			warnSpy = undefined;
		});

		function captureFailoverLogs() {
			const events: Record<string, unknown>[] = [];
			warnSpy = spyOn(console, "warn").mockImplementation((...args) => {
				const rawLine = args[0];
				if (typeof rawLine !== "string") return;
				const parsed = JSON.parse(rawLine) as Record<string, unknown>;
				if (parsed.event === "customer_account_dns_failover") {
					events.push(parsed);
				}
			});
			return events;
		}

		it("emits no failover log on a healthy first attempt", async () => {
			const events = captureFailoverLogs();
			const transport = new CustomerAccountTransport({
				resolver: async () => DUAL_STACK_ANSWERS,
				requester: async () => raw({ ok: true }),
			});
			await expect(
				transport.json(
					new URL("https://store.example.com/metadata"),
					"store.example.com",
				),
			).resolves.toEqual({ ok: true });
			expect(events).toEqual([]);
		});

		it("emits recovered log when failover succeeds on a subsequent answer", async () => {
			const events = captureFailoverLogs();
			const transport = new CustomerAccountTransport({
				resolver: async () => DUAL_STACK_ANSWERS,
				requester: async (_url, answer) => {
					if (answer.family === 6) throw errno("ECONNREFUSED");
					return raw({ ok: true });
				},
			});
			await expect(
				transport.json(
					new URL("https://store.example.com/metadata"),
					"store.example.com",
				),
			).resolves.toEqual({ ok: true });
			expect(events).toEqual([
				{
					event: "customer_account_dns_failover",
					outcome: "recovered",
					policy: "all-answers",
					failedFamily: 6,
					recoveredFamily: 4,
					code: "ECONNREFUSED",
					attempts: 2,
					answerCount: 2,
					leaseEvicted: false,
				},
			]);
		});

		it('emits no failover log when dnsFailoverPolicy is "none"', async () => {
			const events = captureFailoverLogs();
			const err = errno("ECONNREFUSED");
			const transport = new CustomerAccountTransport({
				dnsFailoverPolicy: "none",
				resolver: async () => DUAL_STACK_ANSWERS,
				requester: async () => {
					throw err;
				},
			});
			await expect(
				transport.json(
					new URL("https://store.example.com/metadata"),
					"store.example.com",
				),
			).rejects.toBe(err);
			expect(events).toEqual([]);
		});

		it("emits no failover log on post-connect ETIMEDOUT", async () => {
			const events = captureFailoverLogs();
			const err = markPostConnectError(errno("ETIMEDOUT"));
			const transport = new CustomerAccountTransport({
				resolver: async () => DUAL_STACK_ANSWERS,
				requester: async () => {
					throw err;
				},
			});
			await expect(
				transport.json(
					new URL("https://store.example.com/metadata"),
					"store.example.com",
				),
			).rejects.toBe(err);
			expect(events).toEqual([]);
		});

		it("emits no failover log when shared requestTimeoutMs expires", async () => {
			const events = captureFailoverLogs();
			const err = errno("ETIMEDOUT");
			const transport = new CustomerAccountTransport({
				requestTimeoutMs: 30,
				resolver: async () => DUAL_STACK_ANSWERS,
				requester: async () => {
					await new Promise((resolve) => setTimeout(resolve, 60));
					throw err;
				},
			});
			await expect(
				transport.json(
					new URL("https://store.example.com/metadata"),
					"store.example.com",
				),
			).rejects.toBe(err);
			expect(events).toEqual([]);
		});

		it("emits no failover log when caller aborts during fallback after an initial connect failure", async () => {
			const events = captureFailoverLogs();
			const controller = new AbortController();
			const abortErr = new Error("Caller cancelled request.");
			const transport = new CustomerAccountTransport({
				requestTimeoutMs: 5_000,
				resolver: async () => DUAL_STACK_ANSWERS,
				requester: async (_url, answer) => {
					if (answer.family === 6) throw errno("ECONNREFUSED");
					controller.abort(abortErr);
					throw abortErr;
				},
			});
			await expect(
				transport.json(
					new URL("https://store.example.com/metadata"),
					"store.example.com",
					{ signal: controller.signal },
				),
			).rejects.toBe(abortErr);
			expect(events).toEqual([]);
		});

		it("emits exhausted log with leaseEvicted true when all answers fail", async () => {
			const events = captureFailoverLogs();
			const firstErr = errno("ECONNREFUSED");
			const secondErr = errno("ETIMEDOUT");
			const transport = new CustomerAccountTransport({
				resolver: async () => DUAL_STACK_ANSWERS,
				requester: async (_url, answer) => {
					throw answer.family === 6 ? firstErr : secondErr;
				},
			});
			await expect(
				transport.json(
					new URL("https://store.example.com/metadata"),
					"store.example.com",
				),
			).rejects.toBe(secondErr);
			expect(events).toEqual([
				{
					event: "customer_account_dns_failover",
					outcome: "exhausted",
					policy: "all-answers",
					failedFamily: 6,
					recoveredFamily: null,
					code: "ECONNREFUSED",
					attempts: 2,
					answerCount: 2,
					leaseEvicted: true,
				},
			]);
		});
	});

	describe("DNS failover metrics counters", () => {
		let warnSpy: ReturnType<typeof spyOn> | undefined;

		afterEach(() => {
			warnSpy?.mockRestore();
			warnSpy = undefined;
		});

		function silenceWarn() {
			warnSpy = spyOn(console, "warn").mockImplementation(() => {});
		}

		it("starts at all zeroes with only the 3 bounded numeric keys and returns a defensive copy", () => {
			const transport = new CustomerAccountTransport();
			const initial = transport.dnsFailoverMetrics();
			expect(initial).toEqual({
				recovered: 0,
				exhausted: 0,
				leaseEvicted: 0,
			});
			expect(Object.keys(initial).sort()).toEqual([
				"exhausted",
				"leaseEvicted",
				"recovered",
			]);
			for (const value of Object.values(initial)) {
				expect(typeof value).toBe("number");
			}
			Object.assign(initial, { recovered: 99 });
			expect(transport.dnsFailoverMetrics().recovered).toBe(0);
		});

		it("increments recovered and exhausted counters, increments leaseEvicted only on exhausted, and leaves counters at 0 for non-logged failures", async () => {
			silenceWarn();
			const url = new URL("https://store.example.com/metadata");

			const recoveredTransport = new CustomerAccountTransport({
				resolver: async () => DUAL_STACK_ANSWERS,
				requester: async (_url, answer) => {
					if (answer.family === 6) throw errno("ECONNREFUSED");
					return raw({ ok: true });
				},
			});
			await recoveredTransport.json(url, "store.example.com");
			expect(recoveredTransport.dnsFailoverMetrics()).toEqual({
				...createDnsFailoverMetrics(),
				recovered: 1,
			});

			const disabledTransport = new CustomerAccountTransport({
				dnsFailoverPolicy: "none",
				resolver: async () => DUAL_STACK_ANSWERS,
				requester: async () => {
					throw errno("ECONNREFUSED");
				},
			});
			await expect(
				disabledTransport.json(url, "store.example.com"),
			).rejects.toThrow("ECONNREFUSED");
			expect(disabledTransport.dnsFailoverMetrics()).toEqual(
				createDnsFailoverMetrics(),
			);

			const postConnectTransport = new CustomerAccountTransport({
				resolver: async () => DUAL_STACK_ANSWERS,
				requester: async () => {
					throw markPostConnectError(errno("ETIMEDOUT"));
				},
			});
			await expect(
				postConnectTransport.json(url, "store.example.com"),
			).rejects.toThrow("ETIMEDOUT");
			expect(postConnectTransport.dnsFailoverMetrics()).toEqual(
				createDnsFailoverMetrics(),
			);

			const budgetAbortedTransport = new CustomerAccountTransport({
				requestTimeoutMs: 30,
				resolver: async () => DUAL_STACK_ANSWERS,
				requester: async () => {
					await new Promise((resolve) => setTimeout(resolve, 60));
					throw errno("ETIMEDOUT");
				},
			});
			await expect(
				budgetAbortedTransport.json(url, "store.example.com"),
			).rejects.toThrow("ETIMEDOUT");
			expect(budgetAbortedTransport.dnsFailoverMetrics()).toEqual(
				createDnsFailoverMetrics(),
			);

			const exhaustedTransport = new CustomerAccountTransport({
				resolver: async () => DUAL_STACK_ANSWERS,
				requester: async () => {
					throw errno("ECONNREFUSED");
				},
			});
			await expect(
				exhaustedTransport.json(url, "store.example.com"),
			).rejects.toThrow("ECONNREFUSED");
			expect(exhaustedTransport.dnsFailoverMetrics()).toEqual({
				...createDnsFailoverMetrics(),
				exhausted: 1,
				leaseEvicted: 1,
			});
		});

		it("merges multiple DnsFailoverMetrics sources by summing all 3 fields", () => {
			expect(mergeDnsFailoverMetrics([])).toEqual(createDnsFailoverMetrics());
			expect(
				mergeDnsFailoverMetrics([
					{
						recovered: 2,
						exhausted: 1,
						leaseEvicted: 1,
					},
					{
						recovered: 4,
						exhausted: 2,
						leaseEvicted: 2,
					},
				]),
			).toEqual({
				recovered: 6,
				exhausted: 3,
				leaseEvicted: 3,
			});
		});
	});
});

describe("BoundedAsyncCache", () => {
	it("uses LRU bounds and does not serve stale values after loader errors", async () => {
		const cache = new BoundedAsyncCache<string, string>({
			maxEntries: 2,
			maxEntryBytes: 10,
			maxTotalBytes: 10,
		});
		cache.set("a", "a", 60_000, 4);
		cache.set("b", "b", 60_000, 4);
		expect(cache.get("a")).toBe("a");
		cache.set("c", "c", 60_000, 4);
		expect(cache.get("b")).toBeUndefined();
		await expect(
			cache.getOrLoad(
				"a",
				async () => {
					throw new Error("upstream failed");
				},
				true,
			),
		).rejects.toThrow("upstream failed");
		expect(cache.get("a")).toBeUndefined();
		expect(cache.metrics()).toMatchObject({
			evictions: 1,
			errors: 1,
			entries: 1,
		});
	});

	it("stays within entry and retained-byte bounds under churn", () => {
		const cache = new BoundedAsyncCache<number, string>({
			maxEntries: 3,
			maxEntryBytes: 6,
			maxTotalBytes: 12,
		});
		for (let key = 0; key < 100; key++) cache.set(key, `${key}`, 60_000, 4);
		expect(cache.metrics()).toMatchObject({
			entries: 3,
			retainedBytes: 12,
			evictions: 97,
		});
		expect(() => cache.set(101, "oversized", 60_000, 7)).toThrow("bounds");
	});
});
