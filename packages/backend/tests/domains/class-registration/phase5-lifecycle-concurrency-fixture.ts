import { randomUUID } from "node:crypto";
import { sql } from "bun";
import {
	ClassCheckoutService,
	type ClassCheckoutStorefront,
} from "../../../src/checkout/class-checkout-service.js";
import { PostgresCheckoutRepository } from "../../../src/checkout/postgres-checkout-repository.js";
import { PostgresMembershipCommerceRepository } from "../../../src/commerce/postgres-membership-commerce-repository.js";
import { CustomerAccountService } from "../../../src/customer/customer-account-service.js";
import { PostgresCustomerAccountRepository } from "../../../src/customer/postgres-customer-account-repository.js";
import { CustomerRegistrationQueryService } from "../../../src/domains/class-checkout/customer-registration-query-service.js";
import {
	ClassRegistrationService,
	PostgresClassRegistrationRepository,
} from "../../../src/domains/class-registration/index.js";
import {
	EnsembleRegistrationService,
	PostgresEnsembleRegistrationRepository,
} from "../../../src/domains/ensemble-registration/index.js";
import { PostgresRepertoireRepository } from "../../../src/repertoire/postgres-repertoire-repository.js";
import { PostgresOrganizationRepository } from "../../../src/repo/postgres-organization-repository.js";
import {
	SHOPIFY_CLIENT_SECRET_PURPOSE,
	SHOPIFY_CUSTOMER_CLIENT_SECRET_PURPOSE,
	SHOPIFY_CUSTOMER_TOKENS_PURPOSE,
	ShopifySecretKeyring,
} from "../../../src/shopify/encryption.js";
import {
	PostgresWaitlistRepository,
	WaitlistService,
} from "../../../src/waitlist/index.js";
import {
	currentPostgresFixture,
	resetPostgresFixture,
} from "../../postgres-test-fixture.js";

const AES_KEY = Buffer.alloc(32, 11).toString("base64");
export const PHASE5_ORIGIN = "http://127.0.0.1:5173";
export const PHASE5_SHOP_DOMAIN = "phase5-test.myshopify.com";
export const currentPhase5Schema = currentPostgresFixture("phase_five_races");

export interface ParentFixture {
	customerId: string;
	childId: string;
	sessionId: string;
	csrfToken: string;
	email: string;
	name: string;
	phone: string;
}

export interface Phase5Fixture {
	schema: string;
	now: Date;
	orgRepo: PostgresOrganizationRepository;
	regRepo: PostgresClassRegistrationRepository;
	regService: ClassRegistrationService;
	checkoutRepo: PostgresCheckoutRepository;
	ensembleRepo: PostgresEnsembleRegistrationRepository;
	ensembleService: EnsembleRegistrationService;
	waitlistService: WaitlistService;
	queryService: CustomerRegistrationQueryService;
	customerAccountService: CustomerAccountService;
	orgId: string;
	orgSlug: string;
	festivalId: string;
	festivalShortName: string;
	divisionId: string;
	soloClassId: string;
	collabClass1Id: string;
	collabClass2Id: string;
	ensembleClassId: string;
	teacherCustomerId: string;
	teacherMembershipId: string;
	makeCheckoutService: (s?: ClassCheckoutStorefront) => ClassCheckoutService;
	createParent: (tag: string, age?: number) => Promise<ParentFixture>;
}

export function makeFastStubStorefront(hooks?: {
	beforeCreateCart?: (correlationId: string) => Promise<void>;
}): ClassCheckoutStorefront {
	let seq = 0;
	return {
		async createCart(input) {
			if (hooks?.beforeCreateCart) {
				await hooks.beforeCreateCart(input.correlationId);
			}
			seq += 1;
			return { shopifyCartId: `gid://shopify/Cart/p5-${seq}` };
		},
		async checkout(input) {
			const tail = input.shopifyCartId.split("/").pop() ?? "1";
			return { checkoutUrl: `https://${PHASE5_SHOP_DOMAIN}/checkouts/${tail}` };
		},
	};
}

export async function seedPhase5Fixture(): Promise<Phase5Fixture> {
	const schema = await currentPhase5Schema();
	try {
		return await seedPhase5FixtureInner(schema);
	} catch (error) {
		await resetPostgresFixture(schema);
		throw error;
	}
}

async function seedTeacherMembership(params: {
	schema: string;
	orgRepo: PostgresOrganizationRepository;
	orgId: string;
	divisionId: string;
	suffix: string;
}) {
	const { schema, orgRepo, orgId, divisionId, suffix } = params;
	const teacherId = `teacher-${suffix}`;
	const teacherMembershipId = `mem-teacher-${suffix}`;
	const offering = await orgRepo.createMembershipProductRecord({
		organizationId: orgId,
		entitlementClass: "teacher_membership",
		durationDays: 365,
		isActive: true,
		shopifyProductGid: "gid://shopify/Product/teacher-p5",
		shopifyVariantGid: "gid://shopify/ProductVariant/teacher-p5",
		productNameSnapshot: "Teacher Membership",
	});
	await sql.unsafe(
		`INSERT INTO ${schema}.festival_customers (id, organization_id, shopify_customer_gid, name, email, created_at, updated_at)
		 VALUES ($1, $2, $3, 'Teacher One', 'teacher@example.com', NOW(), NOW())`,
		[teacherId, orgId, `gid://shopify/Customer/${teacherId}`],
	);
	await sql.unsafe(
		`INSERT INTO ${schema}.membership_entitlements (id, organization_id, customer_id, entitlement_class, source, offering_id, starts_on, ends_on)
		 VALUES ($1, $2, $3, 'teacher_membership', 'teacher_checkout', $4, CURRENT_DATE - 10, CURRENT_DATE + 355)`,
		[teacherMembershipId, orgId, teacherId, offering.id],
	);
	await sql.unsafe(
		`INSERT INTO ${schema}.teacher_membership_entitlement_details (entitlement_id, checkout_intent_id, shopify_order_gid, shopify_order_line_gid, paid_amount, paid_currency_code, duration_days)
		 VALUES ($1, $2, $3, $4, '75.00', 'USD', 365)`,
		[
			teacherMembershipId,
			`intent-${teacherMembershipId}`,
			`gid://shopify/Order/${teacherMembershipId}`,
			`gid://shopify/LineItem/${teacherMembershipId}`,
		],
	);
	await sql.unsafe(
		`INSERT INTO ${schema}.membership_entitlement_divisions (entitlement_id, organization_id, division_id, division_name_snapshot)
		 VALUES ($1, $2, $3, 'Piano')`,
		[teacherMembershipId, orgId, divisionId],
	);
	return { teacherId, teacherMembershipId };
}

async function seedPhase5FixtureInner(schema: string): Promise<Phase5Fixture> {
	const now = new Date();
	const opensAt = new Date(now.getTime() - 86_400_000).toISOString();
	const closesAt = new Date(now.getTime() + 30 * 86_400_000).toISOString();
	const validUntil = new Date(now.getTime() + 60 * 86_400_000).toISOString();
	const keyring = ShopifySecretKeyring.fromEnvironment(
		JSON.stringify({ k1: AES_KEY }),
		"k1",
	);
	if (!keyring) throw new Error("Failed to build phase5 keyring.");

	const orgRepo = new PostgresOrganizationRepository(schema);
	const regRepo = new PostgresClassRegistrationRepository(schema);
	const regService = new ClassRegistrationService(regRepo);
	const checkoutRepo = new PostgresCheckoutRepository(schema, () => now);
	const customerRepo = new PostgresCustomerAccountRepository(schema);
	const commerceRepo = new PostgresMembershipCommerceRepository(schema);
	const repertoireRepo = new PostgresRepertoireRepository(schema);
	const ensembleRepo = new PostgresEnsembleRegistrationRepository(schema);

	const suffix = randomUUID().slice(0, 8);
	const org = await orgRepo.createOrganization({
		name: `Phase5 Org ${suffix}`,
		slug: `phase5-org-${suffix}`,
	});
	await sql.unsafe(
		`INSERT INTO ${schema}.shopify_integrations (organization_id, store_domain, client_id, encrypted_client_secret, verification_status, verified_shop_domain, integration_version)
		 VALUES ($1, $2, 'client-1', $3, 'ok', $2, 1)`,
		[
			org.id,
			PHASE5_SHOP_DOMAIN,
			keyring.encrypt("secret-1", {
				organizationId: org.id,
				purpose: SHOPIFY_CLIENT_SECRET_PURPOSE,
			}),
		],
	);
	await customerRepo.upsertIntegration({
		organizationId: org.id,
		storefrontDomain: PHASE5_SHOP_DOMAIN,
		clientId: "client-1",
		encryptedClientSecret: keyring.encrypt("cust-secret-1", {
			organizationId: org.id,
			purpose: SHOPIFY_CUSTOMER_CLIENT_SECRET_PURPOSE,
		}),
	});
	const festival = await orgRepo.createFestival({
		id: `fest-p5-${suffix}`,
		organizationId: org.id,
		code: "P5",
		shortName: `p5-${suffix}`,
		name: "Phase 5 Festival",
		startDate: "2027-03-10",
		endDate: "2027-03-15",
		registrationOpensAt: opensAt,
		registrationClosesAt: closesAt,
	});
	const division = await orgRepo.createDivision({
		organizationId: org.id,
		displayName: "Piano",
		normalizedName: "piano",
	});
	const soloSubtype = await orgRepo.createRegistrationCatalogValue({
		organizationId: org.id,
		kind: "class_subtype",
		displayName: "Solo",
		normalizedName: "solo",
	});
	const collabSubtype = await orgRepo.createRegistrationCatalogValue({
		organizationId: org.id,
		kind: "class_subtype",
		displayName: "Ensemble",
		normalizedName: "ensemble",
		collaborative: true,
	});

	const makeClass = (
		name: string,
		subtypeId: string,
		capacity: number,
		performers?: { min: number; max: number },
	) =>
		orgRepo.createFestivalClassConfigurationWithCapacityAudit(
			{
				organizationId: org.id,
				festivalId: festival.id,
				displayName: name,
				divisionId: division.id,
				classSubtypeId: subtypeId,
				minimumAge: 6,
				maximumAge: 18,
				price: "40.00",
				maximumPerformancePieces: 2 as const,
				performanceMinutes: 10,
				capacity,
				...(performers
					? {
							minimumPerformers: performers.min,
							maximumPerformers: performers.max,
						}
					: {}),
				shopifyProductGid: `gid://shopify/Product/${randomUUID().slice(0, 8)}`,
				shopifyVariantGid: `gid://shopify/ProductVariant/${randomUUID().slice(0, 8)}`,
			},
			"phase5-seed",
		);
	const [soloClass, collabClass1, collabClass2, ensembleClass] =
		await Promise.all([
			makeClass("Solo Cap 1", soloSubtype.id, 1),
			makeClass("Duet I", collabSubtype.id, 4, { min: 2, max: 2 }),
			makeClass("Duet II", collabSubtype.id, 4, { min: 2, max: 2 }),
			makeClass("Quartet Cap 4", collabSubtype.id, 5, { min: 2, max: 4 }),
		]);
	const { teacherId, teacherMembershipId } = await seedTeacherMembership({
		schema,
		orgRepo,
		orgId: org.id,
		divisionId: division.id,
		suffix,
	});

	const waitlistService = new WaitlistService({
		waitlistRepo: new PostgresWaitlistRepository(schema),
		orgRepo,
		customerRepo,
		entitlementCount: (oId, cId) =>
			commerceRepo.countConfirmedClassEntitlements(oId, cId),
		entitlementRepository: commerceRepo,
		repertoire: repertoireRepo,
		classRegistrations: regService,
	});
	const ensembleService = new EnsembleRegistrationService({
		ensembles: ensembleRepo,
		classRegistrations: regService,
		organizations: orgRepo,
		customers: customerRepo,
		checkout: checkoutRepo,
		repertoire: repertoireRepo,
		now: () => now,
	});
	const queryService = new CustomerRegistrationQueryService({
		organizations: orgRepo,
		catalog: orgRepo,
		customers: customerRepo,
		teachers: orgRepo,
		commerce: commerceRepo,
		checkout: checkoutRepo,
		schema,
		useSqlReadModels: true,
		now: () => now,
	});
	const customerAccountService = new CustomerAccountService(
		customerRepo,
		orgRepo,
		keyring,
		{
			publicOrigin: PHASE5_ORIGIN,
			now: () => now,
			repertoire: repertoireRepo,
			classRegistrations: regService,
		},
		commerceRepo,
		checkoutRepo,
		repertoireRepo,
	);

	const createParent = async (
		tag: string,
		age = 10,
	): Promise<ParentFixture> => {
		const uid = `${tag}-${randomUUID().slice(0, 8)}`;
		const [customerId, childId, sessionId, csrfToken] = [
			`cust-${uid}`,
			`child-${uid}`,
			`sess-${uid}`,
			`csrf-${uid}`,
		];
		const [email, name, phone, shopifyCustomerGid] = [
			`${uid}@example.com`,
			`Parent ${uid}`,
			"+15555550100",
			`gid://shopify/Customer/${customerId}`,
		];
		await sql.unsafe(
			`INSERT INTO ${schema}.festival_customers (id, organization_id, shopify_customer_gid, name, email, phone, created_at, updated_at)
			 VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())`,
			[customerId, org.id, shopifyCustomerGid, name, email, phone],
		);
		await sql.unsafe(
			`INSERT INTO ${schema}.festival_children (id, organization_id, parent_customer_id, display_name, created_at)
			 VALUES ($1, $2, $3, $4, NOW())`,
			[childId, org.id, customerId, `Child ${uid}`],
		);
		await sql.unsafe(
			`INSERT INTO ${schema}.festival_child_age_snapshots (id, child_id, organization_id, age, created_at, valid_until)
			 VALUES ($1, $2, $3, $4, $5::timestamptz, $6::timestamptz)`,
			[`snap-${uid}`, childId, org.id, age, now.toISOString(), validUntil],
		);
		await customerRepo.createCustomerSession({
			sessionId,
			organizationId: org.id,
			shopifyCustomerGid,
			encryptedTokens: keyring.encrypt(
				JSON.stringify({
					accessToken: `tok-${uid}`,
					refreshToken: `ref-${uid}`,
					idToken: `id-${uid}`,
					accessExpiresAtIso: "2035-01-01T00:00:00.000Z",
					issuer: "https://shopify.com/authentication/shop",
				}),
				{ organizationId: org.id, purpose: SHOPIFY_CUSTOMER_TOKENS_PURPOSE },
			),
			csrfToken,
			integrationVersion: 1,
			createdAtIso: now.toISOString(),
			lastSeenAtIso: now.toISOString(),
			expiresAtIso: "2035-01-01T00:00:00.000Z",
		});
		return { customerId, childId, sessionId, csrfToken, email, name, phone };
	};

	const makeCheckoutService = (
		storefront: ClassCheckoutStorefront = makeFastStubStorefront(),
	) =>
		new ClassCheckoutService(
			orgRepo,
			customerRepo,
			checkoutRepo,
			storefront,
			commerceRepo,
			() => now,
			undefined,
			repertoireRepo,
			regRepo,
			ensembleRepo,
		);

	return {
		schema,
		now,
		orgRepo,
		regRepo,
		regService,
		checkoutRepo,
		ensembleRepo,
		ensembleService,
		waitlistService,
		queryService,
		customerAccountService,
		orgId: org.id,
		orgSlug: org.slug,
		festivalId: festival.id,
		festivalShortName: festival.shortName,
		divisionId: division.id,
		soloClassId: soloClass.id,
		collabClass1Id: collabClass1.id,
		collabClass2Id: collabClass2.id,
		ensembleClassId: ensembleClass.id,
		teacherCustomerId: teacherId,
		teacherMembershipId,
		makeCheckoutService,
		createParent,
	};
}

export function makeIntentInput(
	f: Phase5Fixture,
	opts: {
		parent: ParentFixture;
		festivalClassId: string;
		classRegistrationId?: string;
		keyTag: string;
	},
) {
	const line = {
		festivalClassId: opts.festivalClassId,
		childId: opts.parent.childId,
		...(opts.classRegistrationId
			? { classRegistrationId: opts.classRegistrationId }
			: {}),
		shopifyProductGid: "gid://shopify/Product/p5",
		shopifyVariantGid: "gid://shopify/ProductVariant/p5",
		amount: "40.00",
		currencyCode: "USD",
	};
	return {
		organizationId: f.orgId,
		customerId: opts.parent.customerId,
		sessionId: opts.parent.sessionId,
		idempotencyKey: `idem-${opts.keyTag}-${randomUUID().slice(0, 8)}`,
		intentType: "class_entry" as const,
		...line,
		expiresAtIso: new Date(f.now.getTime() + 1_800_000).toISOString(),
		lines: [line],
	};
}

export async function createOfferedReg(f: Phase5Fixture, p: ParentFixture) {
	const created = await f.regService.createWaitlistRegistration({
		organizationId: f.orgId,
		festivalId: f.festivalId,
		festivalClassId: f.soloClassId,
		parentCustomerId: p.customerId,
		childId: p.childId,
		actor: { actorType: "parent", actorId: p.customerId },
	});
	await f.regService.offerWaitlistRegistration({
		organizationId: f.orgId,
		registrationId: created.registration.id,
		actor: { actorType: "admin", actorId: "admin-1" },
	});
	return created.registration.id;
}

export async function createCollabDraft(f: Phase5Fixture, p: ParentFixture) {
	const created = await f.regService.createDraft({
		organizationId: f.orgId,
		festivalId: f.festivalId,
		festivalClassId: f.collabClass1Id,
		parentCustomerId: p.customerId,
		childId: p.childId,
		actor: { actorType: "parent", actorId: p.customerId },
	});
	return created.registration.id;
}

export function confirmPayment(
	f: Phase5Fixture,
	p: ParentFixture,
	opts: {
		orderTag: string;
		lineGid?: string;
		registrationId?: string;
		checkoutIntentId?: string;
	},
) {
	return f.regService.confirmVerifiedPayment({
		organizationId: f.orgId,
		festivalId: f.festivalId,
		festivalClassId: f.soloClassId,
		parentCustomerId: p.customerId,
		childId: p.childId,
		registrationId: opts.registrationId,
		checkoutIntentId: opts.checkoutIntentId,
		shopifyOrderGid: `gid://shopify/Order/${opts.orderTag}`,
		shopifyOrderLineGid:
			opts.lineGid ?? `gid://shopify/LineItem/${opts.orderTag}`,
		paidAmountCents: 4000,
		paidCurrencyCode: "USD",
		actor: { actorType: "system", actorId: "webhook" },
	});
}

export async function assertContiguousTransitions(
	f: Phase5Fixture,
	registrationId: string,
) {
	const history = await f.regRepo.listTransitions(f.orgId, registrationId);
	for (let i = 1; i < history.length; i += 1) {
		if (history[i]?.fromState !== history[i - 1]?.toState) {
			throw new Error(`Non-contiguous transition at ${i}`);
		}
	}
	return history;
}
