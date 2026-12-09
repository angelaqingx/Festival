import { describe, expect, it } from "bun:test";
import {
	AppError,
	CUSTOMER_STAFF_ACCESS_PRIVACY_NOTICE_VERSION,
} from "@festival/common";
import { Hono } from "hono";
import { InMemoryCheckoutRepository } from "../src/checkout/checkout-repository.js";
import { InMemoryMembershipCommerceRepository } from "../src/commerce/membership-commerce-repository.js";
import { CustomerAccountService } from "../src/customer/customer-account-service.js";
import { InMemoryCustomerAvailabilityRepository } from "../src/customer/customer-availability-repository.js";
import { CustomerAvailabilityService } from "../src/customer/customer-availability-service.js";
import { InMemoryCustomerAccountRepository } from "../src/customer/in-memory-customer-account-repository.js";
import { loadRestartResources } from "../src/domains/class-checkout/class-checkout-restart-selections.js";
import { validateChildOwnership } from "../src/domains/class-checkout/class-checkout-validation.js";
import { ClassEligibilityService } from "../src/domains/class-checkout/class-eligibility-service.js";
import { requireCustomerChildAge } from "../src/domains/class-checkout/customer-registration-port-queries.js";
import { WaitlistService as DomainWaitlistService } from "../src/domains/class-checkout/waitlist-service.js";
import { InMemoryOrganizationRepository } from "../src/repo/in-memory-organization-repository.js";
import { buildAdminCustomerChildrenRoutes } from "../src/routes/admin-shopify/admin-customer-children.routes.js";
import {
	SHOPIFY_CUSTOMER_CLIENT_SECRET_PURPOSE,
	SHOPIFY_CUSTOMER_TOKENS_PURPOSE,
	ShopifySecretKeyring,
} from "../src/shopify/encryption.js";
import { InMemoryWaitlistRepository } from "../src/waitlist/in-memory-waitlist-repository.js";
import { WaitlistService } from "../src/waitlist/waitlist-service.js";

const ORIGIN = "https://festival.example";
const NOW = new Date("2026-06-01T12:00:00.000Z");

async function expectAppErrorStatus(
	promise: Promise<unknown>,
	status: number,
	messagePart?: string,
) {
	try {
		await promise;
		throw new Error(`Expected AppError(${status}), but resolved.`);
	} catch (error) {
		expect(error).toBeInstanceOf(AppError);
		expect((error as AppError).status).toBe(status);
		if (messagePart) {
			expect((error as AppError).message).toContain(messagePart);
		}
	}
}

async function createServiceFixture(nowRef = { current: NOW }) {
	const orgRepo = new InMemoryOrganizationRepository();
	const accountRepo = new InMemoryCustomerAccountRepository();
	const checkoutRepo = new InMemoryCheckoutRepository();
	const commerceRepo = new InMemoryMembershipCommerceRepository(
		orgRepo,
		checkoutRepo,
	);
	const waitlistRepo = new InMemoryWaitlistRepository();
	const availabilityRepo = new InMemoryCustomerAvailabilityRepository();
	const keyring = ShopifySecretKeyring.fromEnvironment(
		JSON.stringify({ "1": Buffer.alloc(32, 7).toString("base64") }),
		"1",
	) as ShopifySecretKeyring;

	const org = await orgRepo.createOrganization({
		name: "Spring Festival",
		slug: "spring-fest",
	});
	await orgRepo.updateRegistrationAgeConfiguration({
		organizationId: org.id,
		registrationAgeDate: "2026-09-01",
	});
	const festival = await orgRepo.createFestival({
		id: "fest-spring-2026",
		organizationId: org.id,
		name: "Spring 2026",
		shortName: "spring-2026",
		code: "SP26",
		startDate: "2026-06-10",
		endDate: "2026-06-11",
		registrationOpensAt: "2026-01-01T00:00:00.000Z",
		registrationClosesAt: "2026-12-31T23:59:59.000Z",
	});
	const division = await orgRepo.createDivision({
		organizationId: org.id,
		displayName: "Piano",
		normalizedName: "piano",
	});
	const subtype = await orgRepo.createRegistrationCatalogValue({
		organizationId: org.id,
		kind: "class_subtype",
		displayName: "Solo",
		normalizedName: "solo",
	});
	const festivalClass = await orgRepo.createFestivalClassConfiguration({
		organizationId: org.id,
		festivalId: festival.id,
		divisionId: division.id,
		classSubtypeId: subtype.id,
		displayName: "Piano Solo Age 8-12",
		minimumAge: 8,
		maximumAge: 12,
		performanceMinutes: 5,
		maximumPerformancePieces: 2,
		capacity: 1,
		price: "25.00",
		isActive: true,
	});

	await accountRepo.upsertIntegration({
		organizationId: org.id,
		storefrontDomain: "spring-fest.myshopify.com",
		clientId: "client-1",
		encryptedClientSecret: keyring.encrypt("secret", {
			organizationId: org.id,
			purpose: SHOPIFY_CUSTOMER_CLIENT_SECRET_PURPOSE,
		}),
	});
	await accountRepo.setIntegrationReadiness(org.id, {
		readiness: "ready",
		canReadOrders: true,
	});
	const { customer, session } = await accountRepo.createCustomerSession({
		sessionId: "sess_1",
		organizationId: org.id,
		shopifyCustomerGid: "gid://shopify/Customer/1",
		encryptedTokens: keyring.encrypt(
			JSON.stringify({
				accessToken: "tok",
				expiresAtIso: "2026-12-01T00:00:00.000Z",
			}),
			{
				organizationId: org.id,
				purpose: SHOPIFY_CUSTOMER_TOKENS_PURPOSE,
			},
		),
		csrfToken: "csrf_1",
		integrationVersion: 1,
		createdAtIso: nowRef.current.toISOString(),
		lastSeenAtIso: nowRef.current.toISOString(),
		expiresAtIso: "2026-12-01T00:00:00.000Z",
	});

	const accountService = new CustomerAccountService(
		accountRepo,
		orgRepo,
		keyring,
		{ publicOrigin: ORIGIN, now: () => nowRef.current },
		commerceRepo,
		checkoutRepo,
	);
	const availabilityService = new CustomerAvailabilityService(
		availabilityRepo,
		orgRepo,
		accountRepo,
		accountService,
		() => nowRef.current,
		commerceRepo,
	);

	return {
		org,
		festival,
		division,
		festivalClass,
		customer,
		session,
		orgRepo,
		accountRepo,
		commerceRepo,
		checkoutRepo,
		waitlistRepo,
		accountService,
		availabilityService,
		nowRef,
	};
}

describe("customer child rename, archive, unarchive, and caller enforcement", () => {
	it("retains structured names and enforces verification and archive guards on edits", async () => {
		const { org, session, accountRepo, accountService } =
			await createServiceFixture();
		const { child } = await accountService.createChild(
			org.slug,
			session.sessionId,
			session.csrfToken,
			ORIGIN,
			{ displayName: "Alice", birthday: "2016-05-10" },
		);
		await accountService.createChild(
			org.slug,
			session.sessionId,
			session.csrfToken,
			ORIGIN,
			{ displayName: "Bob B", birthday: "2015-05-10" },
		);
		const update = (
			input: Parameters<CustomerAccountService["updateChild"]>[5],
		) =>
			accountService.updateChild(
				org.slug,
				session.sessionId,
				session.csrfToken,
				ORIGIN,
				child.id,
				input,
			);
		const nameParts = {
			firstName: "Alice Mae",
			familyName: "B",
			nickName: "Ace",
		};
		expect((await update({ nameParts })).child).toMatchObject({
			displayName: 'Alice Mae B "Ace"',
			nameParts,
			hasCurrentValidAgeSnapshot: true,
		});
		await accountRepo.createChildAgeSnapshot({
			organizationId: org.id,
			childId: child.id,
			age: 10,
			validUntilIso: "2026-05-01T00:00:00.000Z",
		});
		await expectAppErrorStatus(update({ nameParts }), 400, "Birthdate");
		await expectAppErrorStatus(
			update({
				nameParts: { ...nameParts, firstName: "x".repeat(200) },
				birthday: "2016-05-10",
			}),
			400,
			"200",
		);
		await expectAppErrorStatus(
			update({
				nameParts: { firstName: "bob", familyName: "b", nickName: "" },
				birthday: "2016-05-10",
			}),
			409,
		);
		expect(
			(await update({ nameParts, birthday: "2016-05-10" })).child
				.hasCurrentValidAgeSnapshot,
		).toBe(true);
		await accountRepo.archiveChild(
			org.id,
			session.customerId,
			child.id,
			NOW.toISOString(),
		);
		await expectAppErrorStatus(update({ nameParts }), 409, "Archived");
	});

	it("requires current staff consent on direct Admin performer read, archive, and restore routes", async () => {
		const { org, customer, accountRepo, accountService, orgRepo } =
			await createServiceFixture();
		const child = await accountRepo.createChild({
			organizationId: org.id,
			parentCustomerId: customer.id,
			displayName: "Existing Performer",
		});
		const admin = {
			uid: "admin-consent",
			email: "admin@example.com",
			displayName: "Admin",
		};
		const user = await orgRepo.upsertUser(admin);
		await orgRepo.createMembership({
			organizationId: org.id,
			userId: user.id,
			role: "Admin",
			origin: "creator",
		});
		const app = new Hono().route(
			"/",
			buildAdminCustomerChildrenRoutes({
				authVerifier: { verify: async () => admin },
				repository: orgRepo,
				customerAccountService: accountService,
			}),
		);
		const listPath = `/organizations/${org.slug}/admin/customers/${customer.id}/children`;
		const request = (method: string, path: string) =>
			app.request(path, { method, headers: { Authorization: "Bearer admin" } });
		expect((await request("GET", listPath)).status).toBe(404);
		await accountRepo.recordStaffAccessConsent({
			organizationId: org.id,
			customerId: customer.id,
			privacyNoticeVersion: "outdated",
			consentedAtIso: NOW.toISOString(),
		});
		expect((await request("GET", listPath)).status).toBe(404);
		expect(
			(await request("POST", `${listPath}/${child.id}/archive`)).status,
		).toBe(404);
		await accountRepo.archiveChild(
			org.id,
			customer.id,
			child.id,
			NOW.toISOString(),
		);
		expect(
			(await request("POST", `${listPath}/${child.id}/unarchive`)).status,
		).toBe(404);
		expect(
			(await accountRepo.findChild(org.id, customer.id, child.id))?.archivedAt,
		).toBe(NOW.toISOString());
		expect(accountRepo.profileAccessAudits).toHaveLength(0);

		await accountRepo.recordStaffAccessConsent({
			organizationId: org.id,
			customerId: customer.id,
			privacyNoticeVersion: CUSTOMER_STAFF_ACCESS_PRIVACY_NOTICE_VERSION,
			consentedAtIso: NOW.toISOString(),
		});
		expect((await request("GET", listPath)).status).toBe(200);
		expect(
			(await request("POST", `${listPath}/${child.id}/unarchive`)).status,
		).toBe(200);
		expect(
			(await request("POST", `${listPath}/${child.id}/archive`)).status,
		).toBe(200);
		expect(accountRepo.profileAccessAudits).toHaveLength(3);
	});

	it("supports admin list, archive blockers, idempotent archive, and unarchive collision check", async () => {
		const { org, customer, session, accountRepo, accountService } =
			await createServiceFixture();
		const { child } = await accountService.createChild(
			org.slug,
			session.sessionId,
			session.csrfToken,
			ORIGIN,
			{ displayName: "Clara", birthday: "2016-05-10" },
		);

		await accountRepo.recordStaffAccessConsent({
			organizationId: org.id,
			customerId: customer.id,
			privacyNoticeVersion: CUSTOMER_STAFF_ACCESS_PRIVACY_NOTICE_VERSION,
			consentedAtIso: NOW.toISOString(),
		});

		// Active waitlist blocker -> 409
		accountRepo.setChildArchiveBlockers(org.id, customer.id, child.id, {
			activeWaitlistCount: 1,
			pendingCheckoutCount: 0,
		});
		const blockedList = await accountService.listAdminCustomerChildren(
			org.id,
			customer.id,
			"admin-1",
		);
		expect(blockedList.children[0]?.canArchive).toBe(false);
		await expectAppErrorStatus(
			accountService.archiveAdminCustomerChild(
				org.id,
				customer.id,
				child.id,
				"admin-1",
			),
			409,
			"1 active waitlist entry",
		);

		// Pending checkout blocker -> 409
		accountRepo.setChildArchiveBlockers(org.id, customer.id, child.id, {
			activeWaitlistCount: 0,
			pendingCheckoutCount: 2,
		});
		await expectAppErrorStatus(
			accountService.archiveAdminCustomerChild(
				org.id,
				customer.id,
				child.id,
				"admin-1",
			),
			409,
			"2 pending checkouts",
		);

		// Clear blockers -> archive succeeds & is idempotent
		accountRepo.setChildArchiveBlockers(org.id, customer.id, child.id, {
			activeWaitlistCount: 0,
			pendingCheckoutCount: 0,
		});
		const archived = await accountService.archiveAdminCustomerChild(
			org.id,
			customer.id,
			child.id,
			"admin-1",
		);
		expect(archived.child.archivedAt).toBe(NOW.toISOString());
		expect(archived.child.canArchive).toBe(false);

		const archivedAgain = await accountService.archiveAdminCustomerChild(
			org.id,
			customer.id,
			child.id,
			"admin-1",
		);
		expect(archivedAgain.child.archivedAt).toBe(NOW.toISOString());

		// Creating active child with same name blocks restore -> 409
		await accountService.createChild(
			org.slug,
			session.sessionId,
			session.csrfToken,
			ORIGIN,
			{ displayName: "Clara", birthday: "2016-05-10" },
		);
		await expectAppErrorStatus(
			accountService.unarchiveAdminCustomerChild(
				org.id,
				customer.id,
				child.id,
				"admin-1",
			),
			409,
		);
		expect(accountRepo.profileAccessAudits.length).toBeGreaterThanOrEqual(4);
	});

	it("returns 404 without recording an access audit when archiving a nonexistent child", async () => {
		const { org, customer, accountRepo, accountService } =
			await createServiceFixture();

		await accountRepo.recordStaffAccessConsent({
			organizationId: org.id,
			customerId: customer.id,
			privacyNoticeVersion: CUSTOMER_STAFF_ACCESS_PRIVACY_NOTICE_VERSION,
			consentedAtIso: NOW.toISOString(),
		});

		await expectAppErrorStatus(
			accountService.archiveAdminCustomerChild(
				org.id,
				customer.id,
				"child_missing",
				"admin-1",
			),
			404,
			"Child not found.",
		);
		expect(accountRepo.profileAccessAudits).toHaveLength(0);
	});

	it("rejects archived child across refreshAge, waitlist join, eligibility, checkout validation, restart, and age-requirement checks", async () => {
		const {
			org,
			festival,
			division,
			festivalClass,
			customer,
			session,
			orgRepo,
			accountRepo,
			commerceRepo,
			checkoutRepo,
			waitlistRepo,
			accountService,
		} = await createServiceFixture();
		const { child } = await accountService.createChild(
			org.slug,
			session.sessionId,
			session.csrfToken,
			ORIGIN,
			{ displayName: "Daniel", birthday: "2016-05-10" },
		);
		await accountRepo.archiveChild(
			org.id,
			customer.id,
			child.id,
			NOW.toISOString(),
		);

		// 1. refreshChildAgeSnapshot
		await expectAppErrorStatus(
			accountService.refreshChildAgeSnapshot(
				org.slug,
				session.sessionId,
				session.csrfToken,
				ORIGIN,
				child.id,
				{ birthday: "2016-05-10" },
			),
			409,
		);

		// 2. Legacy WaitlistService join
		const legacyWaitlist = new WaitlistService(
			waitlistRepo,
			orgRepo,
			accountRepo,
			async () => 1,
		);
		await expectAppErrorStatus(
			legacyWaitlist.joinWaitlist({
				organizationId: org.id,
				festivalId: festival.id,
				festivalClassId: festivalClass.id,
				parentCustomerId: customer.id,
				childId: child.id,
				parentName: "Parent One",
				parentEmail: "parent@example.com",
				parentPhone: "555-0100",
				staffAccessConsent: true,
			}),
			409,
		);

		// 3. Domain WaitlistService join
		const domainWaitlist = new DomainWaitlistService({
			waitlistRepo,
			catalog: orgRepo,
			customers: accountRepo,
			entitlementCount: async () => 1,
		});
		await expectAppErrorStatus(
			domainWaitlist.joinWaitlist({
				organizationId: org.id,
				festivalId: festival.id,
				festivalClassId: festivalClass.id,
				parentCustomerId: customer.id,
				childId: child.id,
			}),
			409,
		);

		// 4. ClassEligibilityService
		const eligibilityService = new ClassEligibilityService(
			orgRepo,
			orgRepo,
			accountRepo,
			commerceRepo,
			() => NOW,
		);
		await expectAppErrorStatus(
			eligibilityService.evaluateEligibility({
				organizationId: org.id,
				customerId: customer.id,
				festivalId: festival.id,
				items: [{ childId: child.id, festivalClassId: festivalClass.id }],
			}),
			409,
		);

		// 5. validateChildOwnership (class-checkout-validation)
		await expectAppErrorStatus(
			validateChildOwnership(accountRepo, org.id, customer.id, child.id),
			409,
		);

		// 6. loadRestartResources (class-checkout-restart-selections)
		await expectAppErrorStatus(
			loadRestartResources(
				{
					organizations: orgRepo,
					checkout: checkoutRepo,
					catalog: orgRepo,
					customers: accountRepo,
					failureLogger: { error: () => {} },
					now: () => NOW,
				},
				{
					organizationId: org.id,
					customerId: customer.id,
					festivalShortName: festival.shortName,
					recoveryReference: "rec_1",
				},
				"intent_1",
				[
					{
						id: "line_1",
						checkoutIntentId: "intent_1",
						lineIndex: 0,
						lineType: "class_entry",
						offeringId: festivalClass.id,
						festivalClassId: festivalClass.id,
						childId: child.id,
						shopifyProductGid: "gid://shopify/Product/1",
						shopifyVariantGid: "gid://shopify/ProductVariant/1",
						amount: "25.00",
						currencyCode: "USD",
						divisionId: division.id,
						divisionNameSnapshot: division.displayName,
						createdAtIso: NOW.toISOString(),
					},
				],
			),
			409,
		);

		// 7. Registration age requirement checks
		await expectAppErrorStatus(
			accountService.listRegistrationTeachers(
				org.slug,
				festival.shortName,
				session.sessionId,
				child.id,
				division.id,
			),
			409,
		);
		await expectAppErrorStatus(
			requireCustomerChildAge(
				accountRepo,
				org.id,
				customer.id,
				child.id,
				NOW.toISOString(),
			),
			409,
		);
	});

	it("preserves archived child names in historical reads and gates availability on confirmed entitlement", async () => {
		const {
			org,
			festival,
			festivalClass,
			customer,
			session,
			orgRepo,
			accountRepo,
			commerceRepo,
			waitlistRepo,
			accountService,
			availabilityService,
		} = await createServiceFixture();
		const { child } = await accountService.createChild(
			org.slug,
			session.sessionId,
			session.csrfToken,
			ORIGIN,
			{ displayName: "Elena", birthday: "2016-05-10" },
		);

		// Seed waitlist entry before archiving
		await waitlistRepo.createOrReactivateEntry({
			organizationId: org.id,
			festivalId: festival.id,
			festivalClassId: festivalClass.id,
			parentCustomerId: customer.id,
			childId: child.id,
		});

		await accountRepo.archiveChild(
			org.id,
			customer.id,
			child.id,
			NOW.toISOString(),
		);

		// Waitlist listing preserves archived child displayName
		const legacyWaitlist = new WaitlistService(
			waitlistRepo,
			orgRepo,
			accountRepo,
			async () => 1,
		);
		const parentWaitlist = await legacyWaitlist.listParentWaitlistEntries({
			organizationId: org.id,
			parentCustomerId: customer.id,
			festivalId: festival.id,
		});
		expect(parentWaitlist[0]?.childName).toBe("Elena");

		// Availability excludes archived child without confirmed entitlement
		const availWithout = await availabilityService.getAvailability(
			org.slug,
			session.sessionId,
			festival.id,
		);
		expect(availWithout.subjects.some((s) => s.subjectId === child.id)).toBe(
			false,
		);

		// Grant confirmed class entitlement -> availability includes archived child & listClassRegistrations preserves name
		await commerceRepo.createClassEntitlement({
			organizationId: org.id,
			festivalId: festival.id,
			festivalClassId: festivalClass.id,
			parentCustomerId: customer.id,
			childId: child.id,
			checkoutIntentId: "intent_hist",
			checkoutIntentLineId: "line_hist",
			shopifyOrderGid: "gid://shopify/Order/99",
			shopifyOrderLineGid: "gid://shopify/LineItem/99",
			paidAmountCents: 2500,
			paidCurrencyCode: "USD",
			status: "confirmed",
		});

		const availWith = await availabilityService.getAvailability(
			org.slug,
			session.sessionId,
			festival.id,
		);
		expect(
			availWith.subjects.find((s) => s.subjectId === child.id)?.label,
		).toBe("Elena");

		const regs = await accountService.listClassRegistrations(
			org.slug,
			session.sessionId,
			festival.shortName,
		);
		expect(regs.registrations[0]?.child?.name).toBe("Elena");
	});
});
