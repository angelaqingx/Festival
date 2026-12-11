import { randomUUID } from "node:crypto";
import { sql } from "bun";
import { composeAppDependencies } from "../src/app.js";
import type { AuthVerifier } from "../src/auth/types.js";
import {
	ClassCheckoutService,
	type ClassCheckoutStorefront,
} from "../src/checkout/class-checkout-service.js";
import {
	bindDomainCacheInvalidators,
	buildRuntimeApp,
} from "../src/composition/runtime.js";
import type { AppEnv } from "../src/config/env.js";
import { CUSTOMER_SESSION_COOKIE } from "../src/customer/customer-account-service.js";
import { silentClassCheckoutFailureLogger } from "../src/domains/class-checkout/index.js";
import { PendingClassCheckoutService } from "../src/domains/class-checkout/pending-class-checkout-service.js";
import {
	initializePostgresSchema,
	provisionPostgresTestSchema,
} from "../src/repo/postgres-schema.js";
import { ShopifySecretKeyring } from "../src/shopify/encryption.js";
import {
	type BurstUser,
	runPostBurstDbChecks,
	SAMPLE_PIECE,
	SHOP_DOMAIN,
	seedBurstEnvironment,
	TOTAL_USERS,
} from "./perf-prelaunch-burst-seed.js";
import {
	type BurstOutcomeKind,
	classifyBurstOutcome,
	computeMetricStats,
	renderStatusBreakdown,
} from "./perf-scenario-helpers.js";

const AES_KEY = Buffer.alloc(32, 17).toString("base64");
const PUBLIC_ORIGIN = "https://burst.artsfestival.test";
const ENSEMBLE_CONCURRENCY = 200;

interface BurstRecord {
	status: number;
	latencyMs: number;
	outcome: BurstOutcomeKind;
	bodyText: string;
}

let stubCartSeq = 0;
const nextStubCart = async () => {
	stubCartSeq += 1;
	return { shopifyCartId: `gid://shopify/Cart/burst-${stubCartSeq}` };
};

function makeStubStorefront(): ClassCheckoutStorefront {
	return {
		createCart: nextStubCart,
		async checkout(input) {
			const tail = input.shopifyCartId.split("/").pop() ?? "1";
			return { checkoutUrl: `https://${SHOP_DOMAIN}/checkouts/${tail}` };
		},
	};
}

function summarizeBurst(
	name: string,
	concurrency: number,
	wallMs: number,
	records: readonly BurstRecord[],
) {
	const stats = computeMetricStats(
		records.map((r) => r.latencyMs),
		records.map((r) => r.status),
		wallMs,
	);
	const successes = records.filter((r) => r.outcome === "success").length;
	const expectedConflicts = records.filter(
		(r) => r.outcome === "expected_conflict",
	).length;
	const unexpectedErrors = records.filter(
		(r) => r.outcome === "unexpected_error",
	);
	console.log(`\n=== ${name} ===`);
	console.log(
		JSON.stringify(
			{
				totalRequests: stats.totalRequests,
				concurrency,
				wallTimeMs: Number(wallMs.toFixed(1)),
				throughputReqPerSec: Number(stats.throughput.toFixed(1)),
				minMs: Number(stats.min.toFixed(1)),
				meanMs: Number(stats.mean.toFixed(1)),
				p50Ms: Number(stats.p50.toFixed(1)),
				p90Ms: Number(stats.p90.toFixed(1)),
				p95Ms: Number(stats.p95.toFixed(1)),
				p99Ms: Number(stats.p99.toFixed(1)),
				maxMs: Number(stats.max.toFixed(1)),
				successes,
				expectedConflicts,
				unexpectedFailures: unexpectedErrors.length,
			},
			null,
			2,
		),
	);
	console.log(renderStatusBreakdown(stats.statusCounts, stats.totalRequests));
	if (unexpectedErrors.length > 0) {
		console.log(
			"Sample unexpected errors:",
			unexpectedErrors.slice(0, 5).map((e) => ({
				status: e.status,
				snippet: e.bodyText.slice(0, 200),
			})),
		);
	}
	return { stats, successes, expectedConflicts, unexpectedErrors };
}

async function main() {
	const schema = `it_perf_burst_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
	const poolMax = Number(process.env.DB_POOL_MAX ?? "80");
	if (sql.options) sql.options.max = poolMax;
	const tStart = performance.now();
	const mark = (msg: string) =>
		console.log(`[+${(performance.now() - tStart).toFixed(0)}ms] ${msg}`);
	const keyring = ShopifySecretKeyring.fromEnvironment(
		JSON.stringify({ k1: AES_KEY }),
		"k1",
	);
	if (!keyring) throw new Error("Failed to initialize keyring.");

	let fetchHandler: (req: Request) => Promise<Response> | Response = () =>
		new Response("Not ready", { status: 503 });
	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: (req) => fetchHandler(req),
	});
	const baseUrl = `http://127.0.0.1:${server.port}`;

	let stopReaper: (() => Promise<void>) | undefined;
	let drain: (() => Promise<void>) | undefined;

	try {
		mark(`provisioning schema ${schema} (poolMax=${poolMax})`);
		await provisionPostgresTestSchema(schema);
		await initializePostgresSchema(schema);
		mark("schema initialized");

		const env: AppEnv = {
			port: server.port ?? 0,
			databaseUrl: process.env.DATABASE_URL,
			databaseSchema: schema,
			databasePoolMax: poolMax,
			festivalSecretKeysJson: JSON.stringify({ k1: AES_KEY }),
			festivalActiveSecretKeyId: "k1",
			allowedApiOrigins: [PUBLIC_ORIGIN],
			publicOrigin: PUBLIC_ORIGIN,
			trustProxyHeaders: false,
		};
		const dummyAuth: AuthVerifier = {
			async verify() {
				throw new Error("Admin auth unused in customer burst gate.");
			},
		};
		const stubStorefront = makeStubStorefront();
		const deps = await composeAppDependencies(
			{ env, authVerifier: dummyAuth },
			env,
		);
		const customerRepo = deps.customerIdentity.customerAccountRepository;
		if (!customerRepo) {
			throw new Error("CustomerAccountRepository is required for burst gate.");
		}
		deps.classCheckout.classCheckoutService = new ClassCheckoutService(
			deps.tenantOrg.repository,
			customerRepo,
			deps.classCheckout.checkoutRepository,
			stubStorefront,
			deps.commerceProjection.commerceRepository,
			undefined,
			silentClassCheckoutFailureLogger,
			deps.catalogRepertoire.repertoireRepository,
			deps.classCheckout.classRegistrationRepository,
			deps.classCheckout.ensembleRegistrationRepository,
		);
		deps.classCheckout.pendingClassCheckoutService =
			new PendingClassCheckoutService({
				checkout: deps.classCheckout.checkoutRepository,
				organizations: deps.tenantOrg.repository,
				catalog: deps.tenantOrg.repository,
				customers: customerRepo,
				storefront: {
					createCart: nextStubCart,
					checkout: (i) => stubStorefront.checkout(i),
				},
				orders: {
					async listCustomerOrders() {
						return { orders: [], complete: true };
					},
				},
			});
		bindDomainCacheInvalidators(deps);
		const runtime = buildRuntimeApp(deps);
		stopReaper = runtime.stopReaper;
		drain = runtime.drain;
		fetchHandler = runtime.app.fetch;

		const seeded = await seedBurstEnvironment(schema, deps, keyring);
		mark("seeded 500 users + 3 classes + ensemble draft");
		const checkoutUrl = `${baseUrl}/api/organizations/${seeded.org.slug}/customer/festivals/${seeded.festival.shortName}/registration/checkout`;
		const joinUrl = `${baseUrl}/api/organizations/${seeded.org.slug}/customer/festivals/${seeded.festival.shortName}/ensembles/join`;
		const headersFor = (u: BurstUser, withIdempotency: boolean) => ({
			Origin: PUBLIC_ORIGIN,
			Cookie: `${CUSTOMER_SESSION_COOKIE}=${u.sessionId}`,
			"X-CSRF-Token": u.csrfToken,
			"Content-Type": "application/json",
			...(withIdempotency ? { "Idempotency-Key": randomUUID() } : {}),
		});

		mark("starting Burst 1 (500 concurrent checkout on busiest-open)");
		const t1 = performance.now();
		const burst1 = await Promise.all(
			seeded.users.map(async (u): Promise<BurstRecord> => {
				const t0 = performance.now();
				const res = await fetch(checkoutUrl, {
					method: "POST",
					headers: headersFor(u, true),
					body: JSON.stringify({
						festivalClassId: seeded.busiestOpen.id,
						childId: u.childId,
						teacherId: seeded.teacherId,
						pieces: [SAMPLE_PIECE],
					}),
				});
				const bodyText = await res.text();
				return {
					status: res.status,
					latencyMs: performance.now() - t0,
					outcome: classifyBurstOutcome(res.status, bodyText, []),
					bodyText,
				};
			}),
		);
		const s1 = summarizeBurst(
			"Burst 1: 500 Concurrent Checkout (busiest-open, cap=500)",
			TOTAL_USERS,
			performance.now() - t1,
			burst1,
		);

		await sql.unsafe(
			`UPDATE ${schema}.checkout_intents SET status = 'approved' WHERE organization_id = $1`,
			[seeded.org.id],
		);

		mark("starting Burst 2 (500 concurrent checkout on contended-last-seat)");
		let confirmedCount = 0;
		const regService = deps.classCheckout.classRegistrationService;
		const t2 = performance.now();
		const burst2 = await Promise.all(
			seeded.users.map(async (u): Promise<BurstRecord> => {
				const t0 = performance.now();
				const res = await fetch(checkoutUrl, {
					method: "POST",
					headers: headersFor(u, true),
					body: JSON.stringify({
						festivalClassId: seeded.contendedLastSeat.id,
						childId: u.childId,
						teacherId: seeded.teacherId,
						pieces: [SAMPLE_PIECE],
					}),
				});
				const bodyText = await res.text();
				if (res.status === 200 && confirmedCount < 5) {
					confirmedCount += 1;
					const slot = confirmedCount;
					await regService.confirmVerifiedPayment({
						organizationId: seeded.org.id,
						festivalId: seeded.festival.id,
						festivalClassId: seeded.contendedLastSeat.id,
						parentCustomerId: u.customerId,
						childId: u.childId,
						shopifyOrderGid: `gid://shopify/Order/contended-${slot}`,
						shopifyOrderLineGid: `gid://shopify/LineItem/contended-${slot}`,
						paidAmountCents: 4500,
						paidCurrencyCode: "USD",
						actor: { actorType: "system", actorId: "webhook" },
					});
				}
				return {
					status: res.status,
					latencyMs: performance.now() - t0,
					outcome: classifyBurstOutcome(res.status, bodyText, [
						/sold_out|SOLD_OUT|class_capacity_full|capacity|checkout_attachment_incomplete/i,
					]),
					bodyText,
				};
			}),
		);
		const s2 = summarizeBurst(
			"Burst 2: 500 Concurrent Checkout (contended-last-seat, cap=5)",
			TOTAL_USERS,
			performance.now() - t2,
			burst2,
		);

		mark("starting Burst 3 (200 concurrent ensemble joins)");
		const t3 = performance.now();
		const burst3 = await Promise.all(
			seeded.users
				.slice(0, ENSEMBLE_CONCURRENCY)
				.map(async (u): Promise<BurstRecord> => {
					const t0 = performance.now();
					const res = await fetch(joinUrl, {
						method: "POST",
						headers: headersFor(u, false),
						body: JSON.stringify({
							joinCode: seeded.ensembleDraft.joinCode,
							childId: u.childId,
						}),
					});
					const bodyText = await res.text();
					return {
						status: res.status,
						latencyMs: performance.now() - t0,
						outcome: classifyBurstOutcome(res.status, bodyText, [
							/maximum|performers|ensemble/i,
						]),
						bodyText,
					};
				}),
		);
		const s3 = summarizeBurst(
			"Burst 3: 200 Concurrent Ensemble Joins (ensemble-cap-6, max=6)",
			ENSEMBLE_CONCURRENCY,
			performance.now() - t3,
			burst3,
		);

		await runPostBurstDbChecks(
			schema,
			seeded.org.id,
			seeded.busiestOpen.id,
			seeded.contendedLastSeat.id,
			seeded.ensembleDraft.ensembleGroupId,
		);

		const maxP95 = Math.max(s1.stats.p95, s2.stats.p95, s3.stats.p95);
		const totalUnexpected =
			s1.unexpectedErrors.length +
			s2.unexpectedErrors.length +
			s3.unexpectedErrors.length;
		if (totalUnexpected > 0 || maxP95 > 2500) {
			console.error(
				`\n[BURST GATE WARNING] unexpected=${totalUnexpected}, maxP95Ms=${maxP95.toFixed(1)}`,
			);
			process.exitCode = 1;
		}
	} finally {
		await stopReaper?.();
		await drain?.();
		server.stop(true);
		await sql.unsafe(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
	}
}

await main();
