import { expect, test } from "bun:test";
import { AppError, type CustomerMailingAddress } from "@festival/common";
import { sql } from "bun";
import { PostgresCustomerAccountRepository } from "../src/customer/postgres-customer-account-repository.js";
import { PostgresOrganizationRepository } from "../src/repo/postgres-organization-repository.js";
import {
	currentPostgresFixture,
	resetPostgresFixture,
} from "./postgres-test-fixture.js";

const ISO_8601_UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const currentSchema = currentPostgresFixture("customer_account_repo");
const integrationTest = process.env.POSTGRES_INTEGRATION_URL ? test : test.skip;

function assertIsoTimestampString(value: unknown): asserts value is string {
	expect(typeof value).toBe("string");
	expect(value).toMatch(ISO_8601_UTC_PATTERN);
}

integrationTest(
	"separates version-guarded authentication readiness and order capability",
	async () => {
		const schema = await currentSchema();
		try {
			const organizations = new PostgresOrganizationRepository(schema);
			const repo = new PostgresCustomerAccountRepository(schema);
			const org = await organizations.createOrganization({
				name: "Health Org",
				slug: "health-org",
			});
			const saved = await repo.upsertIntegration({
				organizationId: org.id,
				storefrontDomain: "health.myshopify.com",
				clientId: "client",
				encryptedClientSecret: "encrypted-secret",
			});
			const verifiedAtIso = "2026-11-16T00:00:00.000Z";
			await repo.setIntegrationReadiness(org.id, {
				readiness: "failed",
				canReadOrders: true,
				lastError: "Customer Account discovery verification failed.",
				verifiedAtIso,
			});
			expect(
				await repo.recordIntegrationHealth(org.id, saved.integrationVersion, {
					kind: "order_access",
					canReadOrders: false,
				}),
			).toBe(true);
			expect(await repo.getIntegration(org.id)).toMatchObject({
				readiness: "failed",
				canReadOrders: false,
				lastError: "Customer Account discovery verification failed.",
				verifiedAtIso,
			});
			expect(
				await repo.recordIntegrationHealth(org.id, saved.integrationVersion, {
					kind: "discovery_verified",
					verifiedAtIso,
				}),
			).toBe(true);
			expect(await repo.getIntegration(org.id)).toMatchObject({
				readiness: "ready",
				canReadOrders: false,
				lastError: undefined,
				integrationVersion: saved.integrationVersion,
				encryptedClientSecret: saved.encryptedClientSecret,
			});
			expect(
				await repo.recordIntegrationHealth(org.id, saved.integrationVersion, {
					kind: "order_access",
					canReadOrders: true,
				}),
			).toBe(true);
			expect((await repo.getIntegration(org.id))?.canReadOrders).toBe(true);
			await repo.upsertIntegration({ ...saved, clientId: "rotated-client" });
			const rotated = await repo.getIntegration(org.id);
			expect(
				await repo.recordIntegrationHealth(org.id, saved.integrationVersion, {
					kind: "discovery_verified",
					verifiedAtIso,
				}),
			).toBe(false);
			expect(
				await repo.recordIntegrationHealth(org.id, saved.integrationVersion, {
					kind: "order_access",
					canReadOrders: true,
				}),
			).toBe(false);
			expect(await repo.getIntegration(org.id)).toEqual(rotated);
		} finally {
			await resetPostgresFixture(schema);
		}
	},
);

integrationTest(
	"createChildWithAgeSnapshot returns canonical ISO-8601 strings from Postgres 17 CTE RETURNING",
	async () => {
		const schema = await currentSchema();
		try {
			const orgRepo = new PostgresOrganizationRepository(schema);
			const accountRepo = new PostgresCustomerAccountRepository(schema);
			const org = await orgRepo.createOrganization({
				name: "CTE Child Org",
				slug: "cte-child-org",
			});
			const nowIso = "2026-11-12T18:00:00.000Z";
			const { customer } = await accountRepo.createCustomerSession({
				sessionId: "sess-cte-child-1",
				organizationId: org.id,
				shopifyCustomerGid: "gid://shopify/Customer/101",
				encryptedTokens: "enc-tokens-101",
				csrfToken: "csrf-101",
				integrationVersion: 1,
				createdAtIso: nowIso,
				lastSeenAtIso: nowIso,
				expiresAtIso: "2026-11-13T18:00:00.000Z",
			});

			const validUntilIso = "2027-02-10T18:00:00.000Z";
			const nameParts = {
				firstName: "Clara",
				familyName: "Schumann",
				nickName: "",
			};
			const result = await accountRepo.createChildWithAgeSnapshot({
				child: {
					organizationId: org.id,
					parentCustomerId: customer.id,
					displayName: "Clara Schumann",
					nameParts,
				},
				snapshot: {
					age: 11,
					validUntilIso,
				},
			});

			expect(result.child.organizationId).toBe(org.id);
			expect(result.child.parentCustomerId).toBe(customer.id);
			expect(result.child.displayName).toBe("Clara Schumann");
			expect(result.child.nameParts).toEqual(nameParts);
			assertIsoTimestampString(result.child.createdAtIso);

			expect(result.ageSnapshot.childId).toBe(result.child.id);
			expect(result.ageSnapshot.organizationId).toBe(org.id);
			expect(result.ageSnapshot.age).toBe(11);
			assertIsoTimestampString(result.ageSnapshot.createdAtIso);
			assertIsoTimestampString(result.ageSnapshot.validUntilIso);
			expect(result.ageSnapshot.validUntilIso).toBe(validUntilIso);
			expect(result.ageSnapshot.supersededAtIso ?? null).toBeNull();
			expect(result.ageSnapshot.supersededAtIso).toBeUndefined();

			const replacement = await accountRepo.createChildAgeSnapshot({
				organizationId: org.id,
				childId: result.child.id,
				age: 12,
				createdAtIso: "2026-12-01T00:00:00.000Z",
				validUntilIso: "2027-03-01T00:00:00.000Z",
			});
			const snapshots = await accountRepo.listChildAgeSnapshots(
				org.id,
				result.child.id,
			);
			expect(snapshots).toHaveLength(2);
			const superseded = snapshots.find((s) => s.id === result.ageSnapshot.id);
			const active = snapshots.find((s) => s.id === replacement.id);
			assertIsoTimestampString(superseded?.createdAtIso);
			assertIsoTimestampString(superseded?.validUntilIso);
			assertIsoTimestampString(superseded?.supersededAtIso);
			assertIsoTimestampString(active?.createdAtIso);
			assertIsoTimestampString(active?.validUntilIso);
			expect(active?.supersededAtIso).toBeUndefined();

			const childScope = {
				organizationId: org.id,
				parentCustomerId: customer.id,
				childId: result.child.id,
				nowIso: "2026-12-07T00:00:00.000Z",
			};
			const editedName = {
				displayName: 'Clara Josephine Schumann "Clärchen"',
				nameParts: {
					firstName: "Clara Josephine",
					familyName: "Schumann",
					nickName: "Clärchen",
				},
			};
			await expect(
				accountRepo.updateChildProfile({
					...childScope,
					parentCustomerId: "other-parent",
					name: editedName,
				}),
			).resolves.toBeNull();
			await expect(
				accountRepo.updateChildProfile({
					...childScope,
					name: editedName,
					snapshot: { age: Number.MAX_SAFE_INTEGER, validUntilIso },
				}),
			).rejects.toThrow();
			expect(await accountRepo.listChildren(org.id, customer.id)).toEqual([
				result.child,
			]);
			expect(
				await accountRepo.findActiveChildAgeSnapshot(org.id, result.child.id),
			).toEqual(replacement);

			const updated = await accountRepo.updateChildProfile({
				...childScope,
				name: editedName,
				snapshot: { age: 13, validUntilIso },
			});
			if (!updated) throw new Error("Expected the updated child.");
			expect(updated).toMatchObject(editedName);
			expect(await accountRepo.listChildren(org.id, customer.id)).toEqual([
				updated,
			]);
			expect(
				await accountRepo.findActiveChildAgeSnapshot(org.id, result.child.id),
			).toMatchObject({ age: 13, validUntilIso });
		} finally {
			await resetPostgresFixture(schema);
		}
	},
);

integrationTest(
	"findSessionCustomerAndIntegration round-trips joined session, customer, and integration with ISO-8601 strings",
	async () => {
		const schema = await currentSchema();
		try {
			const orgRepo = new PostgresOrganizationRepository(schema);
			const accountRepo = new PostgresCustomerAccountRepository(schema);
			const org = await orgRepo.createOrganization({
				name: "Joined Read Org",
				slug: "joined-read-org",
			});
			const otherOrg = await orgRepo.createOrganization({
				name: "Other Org",
				slug: "other-org",
			});

			await accountRepo.upsertIntegration({
				organizationId: org.id,
				storefrontDomain: "joined-org.myshopify.com",
				clientId: "client-joined",
				encryptedClientSecret: "secret-joined",
			});
			const verifiedAtIso = "2026-11-12T17:30:00.000Z";
			await accountRepo.setIntegrationReadiness(org.id, {
				readiness: "ready",
				canReadOrders: true,
				verifiedAtIso,
			});

			const createdAtIso = "2026-11-12T18:00:00.000Z";
			const lastSeenAtIso = "2026-11-12T18:05:00.000Z";
			const expiresAtIso = "2026-11-19T18:00:00.000Z";
			const { customer } = await accountRepo.createCustomerSession({
				sessionId: "sess-joined-1",
				organizationId: org.id,
				shopifyCustomerGid: "gid://shopify/Customer/202",
				encryptedTokens: "enc-tokens-202",
				csrfToken: "csrf-202",
				integrationVersion: 1,
				createdAtIso,
				lastSeenAtIso,
				expiresAtIso,
			});

			const address: CustomerMailingAddress = {
				line1: "400 Pine St",
				city: "Seattle",
				region: "WA",
				postalCode: "98101",
				countryCode: "US",
			};
			const profileUpdatedAtIso = "2026-11-12T18:10:00.000Z";
			await accountRepo.applyCustomerProfile({
				organizationId: org.id,
				customerId: customer.id,
				source: "festival",
				updatedAtIso: profileUpdatedAtIso,
				profile: {
					name: "Felix Mendelssohn",
					email: "felix@example.org",
					mailingAddress: address,
					phone: "+12065550199",
				},
			});

			const found = await accountRepo.findSessionCustomerAndIntegration(
				"sess-joined-1",
				org.id,
			);
			expect(found).not.toBeNull();
			if (!found || "organizationMismatch" in found) {
				throw new Error("Expected joined session, customer, and integration.");
			}

			expect(found.session.sessionId).toBe("sess-joined-1");
			expect(found.session.customerId).toBe(customer.id);
			expect(found.session.organizationId).toBe(org.id);
			expect(found.session.csrfToken).toBe("csrf-202");
			expect(found.session.integrationVersion).toBe(1);
			assertIsoTimestampString(found.session.createdAtIso);
			assertIsoTimestampString(found.session.lastSeenAtIso);
			assertIsoTimestampString(found.session.expiresAtIso);
			expect(found.session.revokedAtIso).toBeUndefined();

			expect(found.customer?.id).toBe(customer.id);
			expect(found.customer?.name.value).toBe("Felix Mendelssohn");
			expect(found.customer?.email.value).toBe("felix@example.org");
			expect(found.customer?.mailingAddress.value).toEqual(address);
			expect(found.customer?.phone.value).toBe("+12065550199");
			assertIsoTimestampString(found.customer?.createdAtIso);
			assertIsoTimestampString(found.customer?.updatedAtIso);
			assertIsoTimestampString(found.customer?.name.updatedAtIso);
			assertIsoTimestampString(found.customer?.email.updatedAtIso);
			assertIsoTimestampString(found.customer?.mailingAddress.updatedAtIso);
			assertIsoTimestampString(found.customer?.phone.updatedAtIso);

			expect(found.integration?.organizationId).toBe(org.id);
			expect(found.integration?.storefrontDomain).toBe(
				"joined-org.myshopify.com",
			);
			expect(found.integration?.readiness).toBe("ready");
			expect(found.integration?.canReadOrders).toBe(true);
			expect(found.integration?.integrationVersion).toBe(1);
			assertIsoTimestampString(found.integration?.createdAtIso);
			assertIsoTimestampString(found.integration?.updatedAtIso);
			assertIsoTimestampString(found.integration?.verifiedAtIso);

			expect(
				await accountRepo.findSessionCustomerAndIntegration(
					"sess-joined-1",
					otherOrg.id,
				),
			).toEqual({ organizationMismatch: true });
			expect(
				await accountRepo.findSessionCustomerAndIntegration(
					"sess-missing",
					org.id,
				),
			).toBeNull();
		} finally {
			await resetPostgresFixture(schema);
		}
	},
);

integrationTest(
	"listChildren filters archived by default and archiveChild/unarchiveChild are idempotent",
	async () => {
		const schema = await currentSchema();
		try {
			const orgRepo = new PostgresOrganizationRepository(schema);
			const repo = new PostgresCustomerAccountRepository(schema);
			const org = await orgRepo.createOrganization({
				name: "Archive List Org",
				slug: "archive-list-org",
			});
			const nowIso = "2026-11-12T18:00:00.000Z";
			const { customer } = await repo.createCustomerSession({
				sessionId: "sess-archive-list-1",
				organizationId: org.id,
				shopifyCustomerGid: "gid://shopify/Customer/301",
				encryptedTokens: "enc-tokens-301",
				csrfToken: "csrf-301",
				integrationVersion: 1,
				createdAtIso: nowIso,
				lastSeenAtIso: nowIso,
				expiresAtIso: "2026-11-13T18:00:00.000Z",
			});

			const activeChild = await repo.createChild({
				organizationId: org.id,
				parentCustomerId: customer.id,
				displayName: "Clara",
			});
			const archivedChild = await repo.createChild({
				organizationId: org.id,
				parentCustomerId: customer.id,
				displayName: "Robert",
			});
			expect(activeChild.archivedAt).toBeNull();

			const firstArchivedAt = "2026-11-15T10:00:00.000Z";
			const secondArchivedAt = "2026-11-16T10:00:00.000Z";
			const archivedFirst = await repo.archiveChild(
				org.id,
				customer.id,
				archivedChild.id,
				firstArchivedAt,
			);
			expect(archivedFirst?.archivedAt).toBe(firstArchivedAt);

			// Re-archiving preserves the original archived_at timestamp
			const archivedSecond = await repo.archiveChild(
				org.id,
				customer.id,
				archivedChild.id,
				secondArchivedAt,
			);
			expect(archivedSecond?.archivedAt).toBe(firstArchivedAt);
			expect(
				await repo.archiveChild(
					org.id,
					customer.id,
					"missing-child",
					firstArchivedAt,
				),
			).toBeNull();

			const defaultList = await repo.listChildren(org.id, customer.id);
			expect(defaultList.map((c) => c.id)).toEqual([activeChild.id]);
			expect(defaultList[0]?.archivedAt).toBeNull();

			const allList = await repo.listChildren(org.id, customer.id, {
				includeArchived: true,
			});
			expect(allList.map((c) => c.id).sort()).toEqual(
				[activeChild.id, archivedChild.id].sort(),
			);
			expect(allList.find((c) => c.id === archivedChild.id)?.archivedAt).toBe(
				firstArchivedAt,
			);

			// Unarchiving is idempotent
			const restoredFirst = await repo.unarchiveChild(
				org.id,
				customer.id,
				archivedChild.id,
			);
			expect(restoredFirst?.archivedAt).toBeNull();
			const restoredSecond = await repo.unarchiveChild(
				org.id,
				customer.id,
				archivedChild.id,
			);
			expect(restoredSecond?.archivedAt).toBeNull();
			expect(
				(await repo.listChildren(org.id, customer.id)).map((c) => c.id).sort(),
			).toEqual([activeChild.id, archivedChild.id].sort());
		} finally {
			await resetPostgresFixture(schema);
		}
	},
);

integrationTest(
	"enforces partial unique index idx_festival_children_parent_name across archive, rename, and unarchive",
	async () => {
		const schema = await currentSchema();
		try {
			const orgRepo = new PostgresOrganizationRepository(schema);
			const repo = new PostgresCustomerAccountRepository(schema);
			const org = await orgRepo.createOrganization({
				name: "Unique Index Org",
				slug: "unique-index-org",
			});
			const nowIso = "2026-11-12T18:00:00.000Z";
			const { customer } = await repo.createCustomerSession({
				sessionId: "sess-unique-idx-1",
				organizationId: org.id,
				shopifyCustomerGid: "gid://shopify/Customer/302",
				encryptedTokens: "enc-tokens-302",
				csrfToken: "csrf-302",
				integrationVersion: 1,
				createdAtIso: nowIso,
				lastSeenAtIso: nowIso,
				expiresAtIso: "2026-11-13T18:00:00.000Z",
			});

			const originalPerrie = await repo.createChild({
				organizationId: org.id,
				parentCustomerId: customer.id,
				displayName: "Perrie",
			});
			await repo.archiveChild(
				org.id,
				customer.id,
				originalPerrie.id,
				"2026-11-15T12:00:00.000Z",
			);

			const childScope = {
				organizationId: org.id,
				parentCustomerId: customer.id,
				nowIso,
			};
			const snapshot = { age: 10, validUntilIso: "2027-01-01T00:00:00.000Z" };
			await expect(
				repo.updateChildProfile({
					...childScope,
					childId: originalPerrie.id,
					name: {
						displayName: "Perrie Renamed",
						nameParts: {
							firstName: "Perrie",
							familyName: "Renamed",
							nickName: "",
						},
					},
					snapshot,
				}),
			).rejects.toMatchObject({
				status: 409,
				message: "Archived performer profiles cannot be edited.",
			});
			await expect(
				repo.createChildAgeSnapshot(
					{
						organizationId: org.id,
						childId: originalPerrie.id,
						...snapshot,
					},
					customer.id,
				),
			).rejects.toMatchObject({ status: 409 });
			expect(
				await repo.listChildAgeSnapshots(org.id, originalPerrie.id),
			).toHaveLength(0);

			// Archiving "Perrie" allows creating a new active child named "Perrie"
			const newPerrie = await repo.createChild({
				organizationId: org.id,
				parentCustomerId: customer.id,
				displayName: "Perrie",
			});
			expect(newPerrie.id).not.toBe(originalPerrie.id);

			// Unarchiving originalPerrie collides case-insensitively with active newPerrie -> 409
			let unarchiveErr: unknown;
			try {
				await repo.unarchiveChild(org.id, customer.id, originalPerrie.id);
			} catch (err) {
				unarchiveErr = err;
			}
			expect(unarchiveErr).toBeInstanceOf(AppError);
			expect((unarchiveErr as AppError).status).toBe(409);
			expect((unarchiveErr as AppError).message).toBe(
				"Child display name is already registered.",
			);

			// Renaming another active child to "perrie" collides case-insensitively -> 409
			const otherChild = await repo.createChild({
				organizationId: org.id,
				parentCustomerId: customer.id,
				displayName: "Maya",
			});
			let renameErr: unknown;
			try {
				await repo.updateChildProfile({
					...childScope,
					childId: otherChild.id,
					name: {
						displayName: "perrie",
						nameParts: {
							firstName: "Perrie",
							familyName: "Short",
							nickName: "",
						},
					},
					snapshot,
				});
			} catch (err) {
				renameErr = err;
			}
			expect(renameErr).toBeInstanceOf(AppError);
			expect((renameErr as AppError).status).toBe(409);
			expect((renameErr as AppError).message).toBe(
				"Child display name is already registered.",
			);

			// Renaming to a non-colliding name succeeds
			const nameParts = { firstName: "Maya", familyName: "Lin", nickName: "" };
			const renamed = await repo.updateChildProfile({
				...childScope,
				childId: otherChild.id,
				name: { displayName: "Maya Lin", nameParts },
				snapshot,
			});
			expect(renamed).toMatchObject({ displayName: "Maya Lin", nameParts });
			expect(
				await repo.findChild(org.id, customer.id, otherChild.id),
			).toMatchObject({ nameParts });
		} finally {
			await resetPostgresFixture(schema);
		}
	},
);

integrationTest(
	"getChildrenArchiveBlockers counts active waitlist and pending single/multi-line checkout intents without double counting",
	async () => {
		const schema = await currentSchema();
		try {
			const orgRepo = new PostgresOrganizationRepository(schema);
			const repo = new PostgresCustomerAccountRepository(schema);
			const org = await orgRepo.createOrganization({
				name: "Blocker Org",
				slug: "blocker-org",
			});
			const nowIso = "2026-11-12T18:00:00.000Z";
			const { customer } = await repo.createCustomerSession({
				sessionId: "sess-blocker-1",
				organizationId: org.id,
				shopifyCustomerGid: "gid://shopify/Customer/303",
				encryptedTokens: "enc-tokens-303",
				csrfToken: "csrf-303",
				integrationVersion: 1,
				createdAtIso: nowIso,
				lastSeenAtIso: nowIso,
				expiresAtIso: "2026-11-13T18:00:00.000Z",
			});

			const childA = await repo.createChild({
				organizationId: org.id,
				parentCustomerId: customer.id,
				displayName: "Child A",
			});
			const childB = await repo.createChild({
				organizationId: org.id,
				parentCustomerId: customer.id,
				displayName: "Child B",
			});

			await sql.unsafe(`
				INSERT INTO ${schema}.organization_divisions (id, organization_id, display_name, normalized_name, display_order)
				VALUES ('div-b1', '${org.id}', 'Piano', 'piano', 0);
				INSERT INTO ${schema}.registration_catalog_values (id, organization_id, kind, display_name, normalized_name, display_order)
				VALUES ('sub-b1', '${org.id}', 'class_subtype', 'Solo', 'solo', 0);
				INSERT INTO ${schema}.festivals (id, organization_id, code, short_name, is_primary, name, start_date, end_date)
				VALUES ('fest-b1', '${org.id}', 'FEST', 'fest', TRUE, 'Festival', '2027-01-01', '2027-01-02');
				INSERT INTO ${schema}.festival_class_configurations (id, organization_id, festival_id, display_name, class_subtype_id, division_id, minimum_age, maximum_age, price, maximum_performance_pieces, performance_minutes, capacity, shopify_product_gid, shopify_variant_gid)
				VALUES
					('cls-b1', '${org.id}', 'fest-b1', 'Class 1', 'sub-b1', 'div-b1', 5, 18, '50.00', 2, 10, 20, 'gid://shopify/Product/1', 'gid://shopify/ProductVariant/1'),
					('cls-b2', '${org.id}', 'fest-b1', 'Class 2', 'sub-b1', 'div-b1', 5, 18, '50.00', 2, 10, 20, 'gid://shopify/Product/2', 'gid://shopify/ProductVariant/2');

				INSERT INTO ${schema}.class_registrations (id, organization_id, festival_id, festival_class_id, parent_customer_id, child_id, state)
				VALUES
					('waitlisted', '${org.id}', 'fest-b1', 'cls-b1', '${customer.id}', '${childA.id}', 'waitlist'),
					('withdrawn', '${org.id}', 'fest-b1', 'cls-b2', '${customer.id}', '${childA.id}', 'withdrawn'),
					('offered', '${org.id}', 'fest-b1', 'cls-b1', '${customer.id}', '${childB.id}', 'available_for_registration'),
					('confirmed', '${org.id}', 'fest-b1', 'cls-b2', '${customer.id}', '${childB.id}', 'registered');

				-- A stale legacy row must not count as a current waitlist.
				INSERT INTO ${schema}.festival_class_waitlist_entries (organization_id, festival_id, festival_class_id, parent_customer_id, child_id, status)
				VALUES ('${org.id}', 'fest-b1', 'cls-b2', '${customer.id}', '${childA.id}', 'active');

				-- Pending single-line intent (header child_id = childA, status = 'ready', expires in future)
				INSERT INTO ${schema}.checkout_intents (id, correlation_id, organization_id, customer_id, session_id, idempotency_key, intent_type, festival_class_id, child_id, shopify_product_gid, shopify_variant_gid, amount, currency_code, status, expires_at)
				VALUES
					('intent-single', 'corr-single', '${org.id}', '${customer.id}', 'sess-blocker-1', 'idem-single', 'class_entry', 'cls-b1', '${childA.id}', 'gid://shopify/Product/1', 'gid://shopify/ProductVariant/1', '50.00', 'USD', 'ready', NOW() + INTERVAL '1 hour'),
					-- Pending multi-line intent referencing childA on BOTH header and 2 lines -> must count as 1 intent, not 3
					('intent-multi', 'corr-multi', '${org.id}', '${customer.id}', 'sess-blocker-1', 'idem-multi', 'class_entry', 'cls-b1', '${childA.id}', 'gid://shopify/Product/1', 'gid://shopify/ProductVariant/1', '100.00', 'USD', 'checkout_started', NOW() + INTERVAL '1 hour'),
					-- Expired intent (status = 'creating' but expires_at in past) -> must be ignored
					('intent-expired-time', 'corr-exp-time', '${org.id}', '${customer.id}', 'sess-blocker-1', 'idem-exp-time', 'class_entry', 'cls-b1', '${childA.id}', 'gid://shopify/Product/1', 'gid://shopify/ProductVariant/1', '50.00', 'USD', 'creating', NOW() - INTERVAL '1 hour'),
					-- An issued cart remains unresolved after expiration.
					('intent-expired-status', 'corr-exp-status', '${org.id}', '${customer.id}', 'sess-blocker-1', 'idem-exp-status', 'class_entry', 'cls-b1', '${childA.id}', 'gid://shopify/Product/1', 'gid://shopify/ProductVariant/1', '50.00', 'USD', 'expired', NOW() + INTERVAL '1 hour'),
					-- A paid order awaiting manual review blocks archive even without a locally attached cart.
					('intent-review-prepared', 'corr-review-prepared', '${org.id}', '${customer.id}', 'sess-blocker-1', 'idem-review-prepared', 'class_entry', 'cls-b1', '${childB.id}', 'gid://shopify/Product/1', 'gid://shopify/ProductVariant/1', '50.00', 'USD', 'needs_review', NOW() - INTERVAL '1 hour'),
					('intent-review-legacy', 'corr-review-legacy', '${org.id}', '${customer.id}', 'sess-blocker-1', 'idem-review-legacy', 'class_entry', 'cls-b1', '${childB.id}', 'gid://shopify/Product/1', 'gid://shopify/ProductVariant/1', '50.00', 'USD', 'needs_review', NOW() - INTERVAL '1 hour'),
					-- Approved status -> must be ignored
					('intent-approved', 'corr-approved', '${org.id}', '${customer.id}', 'sess-blocker-1', 'idem-approved', 'class_entry', 'cls-b1', '${childA.id}', 'gid://shopify/Product/1', 'gid://shopify/ProductVariant/1', '50.00', 'USD', 'approved', NOW() + INTERVAL '1 hour');

				INSERT INTO ${schema}.class_checkout_executions
					(intent_id, organization_id, customer_id, fingerprint, request_snapshot, state, checkpoint, recovery_reference, result_code)
				VALUES
					('intent-expired-status', '${org.id}', '${customer.id}', 'fingerprint', '{}'::jsonb, 'ready', 'attached', 'archive-checkout-recovery', NULL),
					('intent-review-prepared', '${org.id}', '${customer.id}', 'fingerprint', '{}'::jsonb, 'recovery_required', 'prepared', 'archive-checkout-review', 'paid_order_requires_review');

				INSERT INTO ${schema}.checkout_intent_lines (id, checkout_intent_id, line_index, line_type, festival_class_id, child_id, shopify_product_gid, shopify_variant_gid, amount, currency_code)
				VALUES
					('line-m1', 'intent-multi', 0, 'class_entry', 'cls-b1', '${childA.id}', 'gid://shopify/Product/1', 'gid://shopify/ProductVariant/1', '50.00', 'USD'),
					('line-m2', 'intent-multi', 1, 'class_entry', 'cls-b2', '${childA.id}', 'gid://shopify/Product/2', 'gid://shopify/ProductVariant/2', '50.00', 'USD'),
					('line-m3', 'intent-multi', 2, 'class_entry', 'cls-b2', '${childB.id}', 'gid://shopify/Product/2', 'gid://shopify/ProductVariant/2', '50.00', 'USD');
			`);

			const blockers = await repo.getChildrenArchiveBlockers(
				org.id,
				customer.id,
				[childA.id, childB.id],
			);
			expect(blockers.get(childA.id)).toEqual({
				activeWaitlistCount: 1,
				pendingCheckoutCount: 3,
			});
			expect(blockers.get(childB.id)).toEqual({
				activeWaitlistCount: 1,
				pendingCheckoutCount: 3,
			});

			expect(
				await repo.getChildArchiveBlockers(org.id, customer.id, childA.id),
			).toEqual({
				activeWaitlistCount: 1,
				pendingCheckoutCount: 3,
			});
			await expect(
				repo.archiveChild(org.id, customer.id, childA.id, nowIso),
			).rejects.toMatchObject({
				status: 409,
				message:
					"Cannot archive performer profile because it has 1 active waitlist entry and 3 pending checkouts.",
			});
			await expect(
				repo.archiveChild(org.id, customer.id, childB.id, nowIso),
			).rejects.toMatchObject({
				status: 409,
				message:
					"Cannot archive performer profile because it has 1 active waitlist entry and 3 pending checkouts.",
			});

			const childC = await repo.createChild({
				organizationId: org.id,
				parentCustomerId: customer.id,
				displayName: "Child C",
			});
			let archiveResult: Promise<unknown> | undefined;
			await sql.begin(async (tx) => {
				const [{ pid }] = await tx.unsafe("SELECT pg_backend_pid() AS pid");
				await tx.unsafe(
					`SELECT id FROM ${schema}.festival_children
					WHERE organization_id = $1 AND parent_customer_id = $2 AND id = $3 FOR SHARE`,
					[org.id, customer.id, childC.id],
				);
				archiveResult = repo
					.archiveChild(org.id, customer.id, childC.id, nowIso)
					.catch((error) => error);
				let waiting = false;
				for (let attempt = 0; attempt < 100; attempt += 1) {
					const blocked = await sql.unsafe(
						"SELECT pid FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))",
						[pid],
					);
					if (blocked.length) {
						waiting = true;
						break;
					}
					await Bun.sleep(10);
				}
				expect(waiting).toBe(true);
				await tx.unsafe(
					`INSERT INTO ${schema}.class_registrations
						(id, organization_id, festival_id, festival_class_id, parent_customer_id, child_id, state)
					VALUES ('writer-first', $1, 'fest-b1', 'cls-b1', $2, $3, 'waitlist')`,
					[org.id, customer.id, childC.id],
				);
			});
			expect(await archiveResult).toMatchObject({
				status: 409,
				message:
					"Cannot archive performer profile because it has 1 active waitlist entry.",
			});
			expect(
				(await repo.findChild(org.id, customer.id, childC.id))?.archivedAt,
			).toBeNull();
		} finally {
			await resetPostgresFixture(schema);
		}
	},
);
