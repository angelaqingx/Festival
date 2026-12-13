import { randomUUID } from "node:crypto";
import { sql } from "bun";
import {
	ClassCheckoutService,
	type ClassCheckoutStorefront,
} from "../../../src/checkout/class-checkout-service.js";
import { PostgresCheckoutRepository } from "../../../src/checkout/postgres-checkout-repository.js";
import { PostgresMembershipCommerceRepository } from "../../../src/commerce/postgres-membership-commerce-repository.js";
import { ShopifyOrderProjectionService } from "../../../src/commerce/shopify-order-projection-service.js";
import { PostgresCustomerAccountRepository } from "../../../src/customer/postgres-customer-account-repository.js";
import type { CheckoutIntentRecord } from "../../../src/domains/class-checkout/index.js";
import {
	ClassRegistrationService,
	PostgresClassRegistrationRepository,
} from "../../../src/domains/class-registration/index.js";
import {
	EnsembleRegistrationService,
	PostgresEnsembleRegistrationRepository,
} from "../../../src/domains/ensemble-registration/index.js";
import { PostgresOrganizationRepository } from "../../../src/repo/postgres-organization-repository.js";
import {
	SHOPIFY_CUSTOMER_TOKENS_PURPOSE,
	ShopifySecretKeyring,
} from "../../../src/shopify/encryption.js";
import type {
	ShopifyPaidOrder,
	ShopifyPaidOrderReader,
} from "../../../src/shopify/types.js";

const DAY_MS = 86_400_000;

class StubPaidOrders implements ShopifyPaidOrderReader {
	readonly values = new Map<string, ShopifyPaidOrder>();
	readPaidOrderByGid = async (_context: unknown, orderGid: string) => ({
		value: this.values.get(orderGid) ?? null,
	});
	listPaidOrdersSince = async () => ({ value: [] as ShopifyPaidOrder[] });
	readOrderCustomerProfileByGid = async () => ({ value: null });
}

export async function createEnsemblePgFixture(schema: string) {
	const now = new Date(Date.now() - 2 * 3_600_000);
	const nowFn = () => now;

	const organizations = new PostgresOrganizationRepository(schema);
	const customers = new PostgresCustomerAccountRepository(schema);
	const checkout = new PostgresCheckoutRepository(schema, nowFn);
	const commerce = new PostgresMembershipCommerceRepository(schema);
	const registrations = new PostgresClassRegistrationRepository(schema);
	const registrationService = new ClassRegistrationService(registrations);
	const ensembles = new PostgresEnsembleRegistrationRepository(schema);

	const keyring = ShopifySecretKeyring.fromEnvironment(
		JSON.stringify({ test: Buffer.alloc(32, 1).toString("base64") }),
		"test",
	);
	if (!keyring) throw new Error("Missing test keyring.");
	const enc = (
		value: string,
		purpose: Parameters<ShopifySecretKeyring["encrypt"]>[1]["purpose"],
	) => keyring.encrypt(value, { organizationId: org.id, purpose });

	const org = await organizations.createOrganization({
		name: `Ens PG Org ${randomUUID().slice(0, 8)}`,
		slug: `ens-pg-${randomUUID().slice(0, 8)}`,
	});
	await organizations.updateOrganizationTimezone(org.id, "UTC");
	await organizations.updateRegistrationAgeConfiguration({
		organizationId: org.id,
		registrationAgeDate: "2026-09-01",
	});

	const storeDomain = `ens-${randomUUID().slice(0, 6)}.myshopify.com`;
	await organizations.upsertShopifyIntegration({
		organizationId: org.id,
		storeDomain,
		clientId: "app-client",
		encryptedClientSecret: enc("app-secret", "shopify-client-secret"),
		encryptedStorefrontPrivateToken: "storefront-token",
	});
	await organizations.updateShopifyVerification({
		organizationId: org.id,
		verificationStatus: "ok",
		verifiedAtIso: now.toISOString(),
		lastTestedAtIso: now.toISOString(),
		verifiedShopGid: `gid://shopify/Shop/${randomUUID()}`,
		verifiedShopDomain: storeDomain,
		grantedScopes: ["read_orders"],
		capabilities: {
			read_products: "missing",
			write_products: "missing",
			write_inventory: "missing",
			read_orders: "granted",
			write_orders: "disabled",
		},
	});
	await customers.upsertIntegration({
		organizationId: org.id,
		storefrontDomain: storeDomain,
		clientId: "cust-client",
		encryptedClientSecret: enc("cust-secret", SHOPIFY_CUSTOMER_TOKENS_PURPOSE),
	});

	const festival = await organizations.createFestival({
		id: `fest-${randomUUID().slice(0, 8)}`,
		organizationId: org.id,
		code: "EPG26",
		shortName: "spring-pg",
		name: "Spring PG",
		startDate: "2030-07-01",
		endDate: "2030-07-10",
		registrationOpensAt: new Date(now.getTime() - 10 * DAY_MS).toISOString(),
		registrationClosesAt: new Date(now.getTime() + 10 * DAY_MS).toISOString(),
	});
	await organizations.setPrimaryFestival(org.id, festival.id);

	const division = await organizations.createDivision({
		organizationId: org.id,
		displayName: "Chamber Strings",
		normalizedName: "chamber-strings",
	});
	const ensembleSubtype = await organizations.createRegistrationCatalogValue({
		organizationId: org.id,
		kind: "class_subtype",
		displayName: "Small Ensemble",
		normalizedName: "small-ensemble",
		collaborative: true,
	});
	const soloSubtype = await organizations.createRegistrationCatalogValue({
		organizationId: org.id,
		kind: "class_subtype",
		displayName: "Solo",
		normalizedName: "solo",
		collaborative: false,
	});

	const se8To13 = await organizations.createFestivalClassConfiguration({
		organizationId: org.id,
		festivalId: festival.id,
		displayName: "SE.8-13",
		classSubtypeId: ensembleSubtype.id,
		divisionId: division.id,
		minimumAge: 8,
		maximumAge: 13,
		minimumPerformers: 3,
		maximumPerformers: 6,
		price: "60.00",
		maximumPerformancePieces: 2,
		performanceMinutes: 15,
		capacity: 10,
		isActive: true,
		shopifyProductGid: `gid://shopify/Product/${randomUUID()}`,
		shopifyVariantGid: `gid://shopify/ProductVariant/${randomUUID()}`,
	});
	const se14To18 = await organizations.createFestivalClassConfiguration({
		organizationId: org.id,
		festivalId: festival.id,
		displayName: "SE.14-18",
		classSubtypeId: ensembleSubtype.id,
		divisionId: division.id,
		minimumAge: 14,
		maximumAge: 18,
		minimumPerformers: 3,
		maximumPerformers: 6,
		price: "75.00",
		maximumPerformancePieces: 2,
		performanceMinutes: 20,
		capacity: 10,
		isActive: true,
		shopifyProductGid: `gid://shopify/Product/${randomUUID()}`,
		shopifyVariantGid: `gid://shopify/ProductVariant/${randomUUID()}`,
	});
	const soloClass = await organizations.createFestivalClassConfiguration({
		organizationId: org.id,
		festivalId: festival.id,
		displayName: "Solo Strings",
		classSubtypeId: soloSubtype.id,
		divisionId: division.id,
		minimumAge: 8,
		maximumAge: 18,
		price: "40.00",
		maximumPerformancePieces: 2,
		performanceMinutes: 10,
		capacity: 10,
		isActive: true,
		shopifyProductGid: `gid://shopify/Product/${randomUUID()}`,
		shopifyVariantGid: `gid://shopify/ProductVariant/${randomUUID()}`,
	});

	async function createParentWithChildren(params: {
		name: string;
		email: string;
		phone: string;
		children: Array<{ displayName: string; age: number }>;
	}) {
		const sessionId = `sess-${randomUUID().slice(0, 8)}`;
		const shopifyCustomerGid = `gid://shopify/Customer/${randomUUID().slice(0, 8)}`;
		const { customer } = await customers.createCustomerSession({
			sessionId,
			organizationId: org.id,
			shopifyCustomerGid,
			encryptedTokens: enc(
				JSON.stringify({ accessToken: "tok", idToken: "id" }),
				SHOPIFY_CUSTOMER_TOKENS_PURPOSE,
			),
			csrfToken: `csrf-${randomUUID().slice(0, 6)}`,
			integrationVersion: 1,
			createdAtIso: now.toISOString(),
			lastSeenAtIso: now.toISOString(),
			expiresAtIso: "2035-01-01T00:00:00.000Z",
		});
		await customers.applyCustomerProfile({
			organizationId: org.id,
			customerId: customer.id,
			source: "shopify",
			updatedAtIso: now.toISOString(),
			profile: {
				name: params.name,
				email: params.email,
				phone: params.phone,
			},
		});
		const kids = [];
		for (const c of params.children) {
			const child = await customers.createChild({
				organizationId: org.id,
				parentCustomerId: customer.id,
				displayName: c.displayName,
			});
			await customers.createChildAgeSnapshot({
				organizationId: org.id,
				childId: child.id,
				age: c.age,
				createdAtIso: now.toISOString(),
				validUntilIso: "2035-12-31T00:00:00.000Z",
			});
			kids.push(child);
		}
		return { customer, sessionId, shopifyCustomerGid, children: kids };
	}

	const parentA = await createParentWithChildren({
		name: "Alice Owner",
		email: "alice-owner@example.com",
		phone: "555-1001",
		children: [
			{ displayName: "Alice", age: 12 },
			{ displayName: "Amy", age: 11 },
		],
	});
	const parentB = await createParentWithChildren({
		name: "Bob Partner",
		email: "bob-partner@example.com",
		phone: "555-1002",
		children: [
			{ displayName: "Ben", age: 13 },
			{ displayName: "Bella", age: 15 },
		],
	});
	const parentC = await createParentWithChildren({
		name: "Cara Partner",
		email: "cara-partner@example.com",
		phone: "555-1003",
		children: [{ displayName: "Cara", age: 12 }],
	});

	const teacherId = `teacher-${randomUUID().slice(0, 8)}`;
	await sql.unsafe(
		`INSERT INTO ${schema}.festival_customers (id, organization_id, shopify_customer_gid, name, email, created_at, updated_at)
		 VALUES ($1, $2, $3, 'Teacher Maestro', 'teacher@example.com', NOW(), NOW())`,
		[teacherId, org.id, `gid://shopify/Customer/${teacherId}`],
	);
	const teacherOffering = await organizations.createMembershipProductRecord({
		organizationId: org.id,
		entitlementClass: "teacher_membership",
		durationDays: 365,
		isActive: true,
		shopifyProductGid: `gid://shopify/Product/tm-${randomUUID().slice(0, 6)}`,
		shopifyVariantGid: `gid://shopify/ProductVariant/tm-${randomUUID().slice(0, 6)}`,
		productNameSnapshot: "Teacher Membership",
	});
	const teacherGrant = await organizations.createEntitlementGrantSnapshot({
		organizationId: org.id,
		customerId: teacherId,
		entitlementClass: "teacher_membership",
		offeringId: teacherOffering.id,
		durationDays: 365,
		divisionId: division.id,
		divisionNameSnapshot: division.displayName,
		paidAmount: "50.00",
		paidCurrencyCode: "USD",
		checkoutIntentId: `tm-intent-${randomUUID().slice(0, 6)}`,
		shopifyOrderGid: `gid://shopify/Order/tm-${randomUUID().slice(0, 6)}`,
		shopifyOrderLineGid: `gid://shopify/LineItem/tm-${randomUUID().slice(0, 6)}`,
		startsOn: new Date(now.getTime() - DAY_MS).toISOString().slice(0, 10),
		endsOn: new Date(now.getTime() + 364 * DAY_MS).toISOString().slice(0, 10),
		status: "active",
		verifiedIdentityEmail: "teacher@example.com",
	});

	let cartSeq = 0;
	const storefront: ClassCheckoutStorefront = {
		createCart: async () => ({
			shopifyCartId: `gid://shopify/Cart/${++cartSeq}`,
		}),
		checkout: async () => ({
			checkoutUrl: `https://${storeDomain}/checkouts/c-${cartSeq}`,
		}),
	};

	const checkoutService = new ClassCheckoutService(
		organizations,
		customers,
		checkout,
		storefront,
		commerce,
		nowFn,
		undefined,
		undefined,
		registrations,
		ensembles,
	);
	const orders = new StubPaidOrders();
	const orderProjectionService = new ShopifyOrderProjectionService(
		organizations,
		checkout,
		commerce,
		orders,
		keyring,
		customers,
		nowFn,
	);
	const ensembleService = new EnsembleRegistrationService({
		ensembles,
		classRegistrations: registrationService,
		organizations,
		customers,
		checkout,
		now: nowFn,
	});

	async function deliverPaidOrder(params: {
		intent: CheckoutIntentRecord;
		orderGid: string;
		webhookId: string;
		customerGid: string;
	}) {
		const lines = params.intent.lines ?? [];
		const paidOrder: ShopifyPaidOrder = {
			id: params.orderGid,
			customerGid: params.customerGid,
			customerEmail: "alice-owner@example.com",
			fullyPaid: true,
			fullyPaidAtIso: now.toISOString(),
			currencyCode: "USD",
			customAttributes: [
				{
					key: "festival_checkout_intent_id",
					value: params.intent.correlationId,
				},
			],
			lineItems: lines.map((line, idx) => ({
				id: `gid://shopify/LineItem/${params.orderGid.split("/").pop()}-${idx}`,
				productGid: line.shopifyProductGid,
				variantGid: line.shopifyVariantGid,
				quantity: 1,
				paidAmount: line.amount,
				paidCurrencyCode: line.currencyCode,
				customAttributes: [
					{ key: "festival_checkout_intent_line_id", value: line.id },
				],
			})),
		};
		orders.values.set(paidOrder.id, paidOrder);
		const rec = await commerce.recordDelivery({
			organizationId: org.id,
			shopDomain: storeDomain,
			webhookId: params.webhookId,
			topic: "orders/paid",
			apiVersion: "2026-07",
			shopifyOrderGid: paidOrder.id,
			payloadSha256: "b".repeat(64),
			receivedAtIso: now.toISOString(),
		});
		if (rec.kind !== "accepted") throw new Error("Delivery rejected");
		return orderProjectionService.processDelivery(rec.delivery.id);
	}

	return {
		schema,
		organizations,
		customers,
		checkout,
		commerce,
		registrations,
		registrationService,
		ensembles,
		ensembleService,
		checkoutService,
		orderProjectionService,
		deliverPaidOrder,
		org,
		festival,
		division,
		se8To13,
		se14To18,
		soloClass,
		teacherId,
		teacherGrant,
		parentA,
		parentB,
		parentC,
	};
}
