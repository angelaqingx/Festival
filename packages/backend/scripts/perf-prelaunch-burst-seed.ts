import { randomUUID } from "node:crypto";
import { sql } from "bun";
import type { composeAppDependencies } from "../src/app.js";
import {
	SHOPIFY_CLIENT_SECRET_PURPOSE,
	SHOPIFY_CUSTOMER_CLIENT_SECRET_PURPOSE,
	SHOPIFY_CUSTOMER_TOKENS_PURPOSE,
	type ShopifySecretKeyring,
} from "../src/shopify/encryption.js";

export const SHOP_DOMAIN = "burst-gate.myshopify.com";
export const TOTAL_USERS = 500;
export const SAMPLE_PIECE = {
	title: "Invention No. 1",
	composer: "J.S. Bach",
	durationSeconds: 120,
};

export interface BurstUser {
	idx: number;
	customerId: string;
	childId: string;
	sessionId: string;
	csrfToken: string;
}

export async function seedBurstEnvironment(
	schema: string,
	deps: Awaited<ReturnType<typeof composeAppDependencies>>,
	keyring: ShopifySecretKeyring,
) {
	const now = new Date();
	const opensAt = new Date(now.getTime() - 86_400_000).toISOString();
	const closesAt = new Date(now.getTime() + 30 * 86_400_000).toISOString();
	const validUntil = new Date(now.getTime() + 60 * 86_400_000).toISOString();
	const orgRepo = deps.tenantOrg.repository;
	const customerRepo = deps.customerIdentity.customerAccountRepository;
	const ensembleService = deps.classCheckout.ensembleRegistrationService;
	if (!customerRepo || !ensembleService) {
		throw new Error("Customer repository and ensemble service are required.");
	}

	const org = await orgRepo.createOrganization({
		name: "Prelaunch Burst Org",
		slug: `burst-org-${randomUUID().slice(0, 6)}`,
	});
	await sql.unsafe(
		`INSERT INTO ${schema}.shopify_integrations (organization_id, store_domain, client_id, encrypted_client_secret, verification_status, verified_shop_domain, integration_version)
		 VALUES ($1, $2, 'burst-client', $3, 'ok', $2, 1)`,
		[
			org.id,
			SHOP_DOMAIN,
			keyring.encrypt("burst-secret", {
				organizationId: org.id,
				purpose: SHOPIFY_CLIENT_SECRET_PURPOSE,
			}),
		],
	);
	await customerRepo.upsertIntegration({
		organizationId: org.id,
		storefrontDomain: SHOP_DOMAIN,
		clientId: "burst-client",
		encryptedClientSecret: keyring.encrypt("burst-cust-secret", {
			organizationId: org.id,
			purpose: SHOPIFY_CUSTOMER_CLIENT_SECRET_PURPOSE,
		}),
	});

	const festival = await orgRepo.createFestival({
		id: `fest-burst-${randomUUID().slice(0, 6)}`,
		organizationId: org.id,
		code: "BURST",
		shortName: "burst-2027",
		name: "Burst Gate Festival",
		startDate: "2027-04-01",
		endDate: "2027-04-05",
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
	const ensembleSubtype = await orgRepo.createRegistrationCatalogValue({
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
				price: "45.00",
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
			"burst-seed",
		);
	const [busiestOpen, contendedLastSeat, ensembleCap6] = await Promise.all([
		makeClass("busiest-open", soloSubtype.id, 500),
		makeClass("contended-last-seat", soloSubtype.id, 5),
		makeClass("ensemble-cap-6", ensembleSubtype.id, 10, { min: 3, max: 6 }),
	]);

	const teacherId = "burst-teacher";
	const teacherMembershipId = "burst-teacher-mem";
	const teacherOffering = await orgRepo.createMembershipProductRecord({
		organizationId: org.id,
		entitlementClass: "teacher_membership",
		durationDays: 365,
		isActive: true,
		shopifyProductGid: "gid://shopify/Product/burst-teacher",
		shopifyVariantGid: "gid://shopify/ProductVariant/burst-teacher",
		productNameSnapshot: "Teacher Membership",
	});
	await sql.unsafe(
		`INSERT INTO ${schema}.festival_customers (id, organization_id, shopify_customer_gid, name, email, created_at, updated_at)
		 VALUES ($1, $2, $3, 'Burst Teacher', 'teacher@burst.test', NOW(), NOW())`,
		[teacherId, org.id, `gid://shopify/Customer/${teacherId}`],
	);
	await sql.unsafe(
		`INSERT INTO ${schema}.membership_entitlements (id, organization_id, customer_id, entitlement_class, source, offering_id, starts_on, ends_on)
		 VALUES ($1, $2, $3, 'teacher_membership', 'teacher_checkout', $4, CURRENT_DATE - 10, CURRENT_DATE + 355)`,
		[teacherMembershipId, org.id, teacherId, teacherOffering.id],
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
		[teacherMembershipId, org.id, division.id],
	);

	const users: BurstUser[] = [];
	const custIds: string[] = [];
	const custGids: string[] = [];
	const custNames: string[] = [];
	const custEmails: string[] = [];
	const childIds: string[] = [];
	const childNames: string[] = [];
	const snapIds: string[] = [];
	const sessIds: string[] = [];
	const encTokens: string[] = [];
	const csrfTokens: string[] = [];

	for (let i = 0; i <= TOTAL_USERS; i += 1) {
		const isPrimary = i === TOTAL_USERS;
		const tag = isPrimary ? "ens-primary" : String(i).padStart(4, "0");
		const customerId = `burst-cust-${tag}`;
		const childId = `burst-child-${tag}`;
		const sessionId = `burst-sess-${tag}`;
		const csrfToken = `burst-csrf-${tag}`;
		custIds.push(customerId);
		custGids.push(`gid://shopify/Customer/${customerId}`);
		custNames.push(`Burst User ${tag}`);
		custEmails.push(`user.${tag}@burst.test`);
		childIds.push(childId);
		childNames.push(`Performer ${tag}`);
		snapIds.push(`burst-snap-${tag}`);
		sessIds.push(sessionId);
		csrfTokens.push(csrfToken);
		encTokens.push(
			keyring.encrypt(
				JSON.stringify({
					accessToken: `tok-${tag}`,
					refreshToken: `ref-${tag}`,
					idToken: `id-${tag}`,
					accessExpiresAtIso: "2035-01-01T00:00:00.000Z",
					issuer: "https://shopify.com/authentication/shop",
				}),
				{ organizationId: org.id, purpose: SHOPIFY_CUSTOMER_TOKENS_PURPOSE },
			),
		);
		if (!isPrimary)
			users.push({ idx: i, customerId, childId, sessionId, csrfToken });
	}

	await sql.unsafe(
		`INSERT INTO ${schema}.festival_customers (id, organization_id, shopify_customer_gid, name, email, phone, created_at, updated_at)
		 SELECT id, $1, gid, name, email, '+15555550199', NOW(), NOW()
		 FROM UNNEST($2::text[], $3::text[], $4::text[], $5::text[]) AS t(id, gid, name, email)`,
		[
			org.id,
			sql.array(custIds, "text"),
			sql.array(custGids, "text"),
			sql.array(custNames, "text"),
			sql.array(custEmails, "text"),
		],
	);
	await sql.unsafe(
		`INSERT INTO ${schema}.festival_children (id, organization_id, parent_customer_id, display_name, created_at)
		 SELECT cid, $1, pid, cname, NOW()
		 FROM UNNEST($2::text[], $3::text[], $4::text[]) AS t(cid, pid, cname)`,
		[
			org.id,
			sql.array(childIds, "text"),
			sql.array(custIds, "text"),
			sql.array(childNames, "text"),
		],
	);
	await sql.unsafe(
		`INSERT INTO ${schema}.festival_child_age_snapshots (id, child_id, organization_id, age, created_at, valid_until)
		 SELECT sid, cid, $1, 12, $2::timestamptz, $3::timestamptz
		 FROM UNNEST($4::text[], $5::text[]) AS t(sid, cid)`,
		[
			org.id,
			now.toISOString(),
			validUntil,
			sql.array(snapIds, "text"),
			sql.array(childIds, "text"),
		],
	);
	await sql.unsafe(
		`INSERT INTO ${schema}.shopify_customer_sessions
		   (session_id, organization_id, customer_id, shopify_customer_gid, encrypted_tokens, csrf_token, integration_version, created_at, last_seen_at, expires_at)
		 SELECT sid, $1, cid, gid, tok, csrf, 1, $2::timestamptz, $2::timestamptz, '2035-01-01T00:00:00.000Z'::timestamptz
		 FROM UNNEST($3::text[], $4::text[], $5::text[], $6::text[], $7::text[]) AS t(sid, cid, gid, tok, csrf)`,
		[
			org.id,
			now.toISOString(),
			sql.array(sessIds, "text"),
			sql.array(custIds, "text"),
			sql.array(custGids, "text"),
			sql.array(encTokens, "text"),
			sql.array(csrfTokens, "text"),
		],
	);

	const primaryCustomerId = custIds[TOTAL_USERS];
	const primaryChildId = childIds[TOTAL_USERS];
	if (!primaryCustomerId || !primaryChildId) {
		throw new Error("Ensemble primary customer seed missing.");
	}
	const ensembleDraft = await ensembleService.createEnsembleDraft({
		organizationId: org.id,
		festivalShortName: festival.shortName,
		customerId: primaryCustomerId,
		primaryChildId,
		festivalClassId: ensembleCap6.id,
		performingGroupName: "Burst Sextet",
		teacherMembershipId,
		pieces: [SAMPLE_PIECE],
	});

	return {
		org,
		festival,
		division,
		teacherId,
		busiestOpen,
		contendedLastSeat,
		ensembleCap6,
		ensembleDraft,
		users,
	};
}

export async function runPostBurstDbChecks(
	schema: string,
	orgId: string,
	busiestClassId: string,
	contendedClassId: string,
	ensembleGroupId: string,
) {
	const [
		intents,
		executions,
		carts,
		dupRegs,
		stranded,
		recoveryConflicts,
		contendedRegs,
		ensembleMembers,
		busiestIntents,
	] = await Promise.all([
		sql.unsafe(
			`SELECT status, COUNT(*)::int AS cnt FROM ${schema}.checkout_intents WHERE organization_id = $1 GROUP BY status`,
			[orgId],
		),
		sql.unsafe(
			`SELECT state, checkpoint, COUNT(*)::int AS cnt FROM ${schema}.class_checkout_executions WHERE organization_id = $1 GROUP BY state, checkpoint`,
			[orgId],
		),
		sql.unsafe(
			`SELECT COUNT(*)::int AS cnt FROM ${schema}.checkout_carts WHERE organization_id = $1`,
			[orgId],
		),
		sql.unsafe(
			`SELECT festival_class_id, child_id, COUNT(*)::int AS cnt
			 FROM ${schema}.class_registrations
			 WHERE organization_id = $1 AND state NOT IN ('withdrawn', 'discarded')
			 GROUP BY festival_class_id, child_id HAVING COUNT(*) > 1`,
			[orgId],
		),
		sql.unsafe(
			`SELECT COUNT(*)::int AS cnt
			 FROM ${schema}.checkout_intents i
			 LEFT JOIN ${schema}.class_checkout_executions e
				ON e.organization_id = i.organization_id AND e.intent_id = i.id
			 WHERE i.organization_id = $1 AND i.status = 'creating' AND i.cart_reference IS NULL
				AND e.state IS DISTINCT FROM 'recovery_required'`,
			[orgId],
		),
		sql.unsafe(
			`SELECT COUNT(*)::int AS cnt
			 FROM ${schema}.class_checkout_executions
			 WHERE organization_id = $1 AND state = 'recovery_required'`,
			[orgId],
		),
		sql.unsafe(
			`SELECT COUNT(*)::int AS cnt FROM ${schema}.class_registrations
			 WHERE organization_id = $1 AND festival_class_id = $2 AND state = 'registered'`,
			[orgId, contendedClassId],
		),
		sql.unsafe(
			`SELECT COUNT(*)::int AS cnt FROM ${schema}.ensemble_group_members
			 WHERE organization_id = $1 AND ensemble_group_id = $2 AND status = 'active'`,
			[orgId, ensembleGroupId],
		),
		sql.unsafe(
			`SELECT COUNT(*)::int AS cnt FROM ${schema}.checkout_intent_lines WHERE festival_class_id = $1`,
			[busiestClassId],
		),
	]);

	console.log("\n=== Post-Burst DB Invariant Checks ===");
	console.log(
		JSON.stringify(
			{
				checkoutIntentsByStatus: intents,
				classCheckoutExecutionsByStateCheckpoint: executions,
				checkoutCartsTotal: carts[0]?.cnt ?? 0,
				busiestOpenIntentLines: busiestIntents[0]?.cnt ?? 0,
				contendedRegisteredCount: contendedRegs[0]?.cnt ?? 0,
				ensembleActiveMembers: ensembleMembers[0]?.cnt ?? 0,
				duplicateActiveRegistrations: dupRegs.length,
				recoveryRequiredAttachmentConflicts: recoveryConflicts[0]?.cnt ?? 0,
				strandedCreatingIntents: stranded[0]?.cnt ?? 0,
			},
			null,
			2,
		),
	);
	if (dupRegs.length > 0)
		throw new Error("Duplicate active registrations detected.");
	if (Number(stranded[0]?.cnt ?? 0) > 0) {
		throw new Error("Stranded creating checkout intents detected.");
	}
	if (Number(ensembleMembers[0]?.cnt ?? 0) > 6) {
		throw new Error("Ensemble exceeded maximumPerformers=6.");
	}
	if (Number(contendedRegs[0]?.cnt ?? 0) > 5) {
		throw new Error("Contended class exceeded capacity=5.");
	}
}
