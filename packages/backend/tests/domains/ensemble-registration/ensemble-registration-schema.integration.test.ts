import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
	buildDefaultEnsembleGroupName,
	evaluateEnsembleEligibility,
} from "@festival/common";
import { sql } from "bun";
import {
	ClassRegistrationService,
	InMemoryClassRegistrationRepository,
	PostgresClassRegistrationRepository,
} from "../../../src/domains/class-registration/index.js";
import {
	InMemoryEnsembleRegistrationRepository,
	PostgresEnsembleRegistrationRepository,
} from "../../../src/domains/ensemble-registration/index.js";
import { InMemoryOrganizationRepository } from "../../../src/repo/in-memory-organization-repository.js";
import { PostgresOrganizationRepository } from "../../../src/repo/postgres-organization-repository.js";
import {
	currentPostgresFixture,
	resetPostgresFixture,
} from "../../postgres-test-fixture.js";

const currentSchema = currentPostgresFixture("ensemble_reg_schema");
const integrationTest = process.env.POSTGRES_INTEGRATION_URL ? test : test.skip;

interface PgFixture {
	schema: string;
	orgRepo: PostgresOrganizationRepository;
	regRepo: PostgresClassRegistrationRepository;
	regService: ClassRegistrationService;
	ensembleRepo: PostgresEnsembleRegistrationRepository;
	orgId: string;
	festivalAId: string;
	festivalBId: string;
	divisionId: string;
	soloSubtypeId: string;
	ensembleSubtypeId: string;
	soloClassId: string;
	defaultEnsembleClassId: string;
	customEnsembleClassId: string;
	festivalBEnsembleClassId: string;
	parentAId: string;
	parentBId: string;
	parentCId: string;
	childA1Id: string;
	childA2Id: string;
	childB1Id: string;
	childC1Id: string;
	childC2Id: string;
}

async function seedPostgresFixture(
	joinCodeGenerator?: () => string,
): Promise<PgFixture> {
	const schema = await currentSchema();
	const orgRepo = new PostgresOrganizationRepository(schema);
	const regRepo = new PostgresClassRegistrationRepository(schema);
	const regService = new ClassRegistrationService(regRepo);
	const ensembleRepo = new PostgresEnsembleRegistrationRepository(
		schema,
		joinCodeGenerator,
	);

	const org = await orgRepo.createOrganization({
		name: `Ensemble Org ${randomUUID().slice(0, 8)}`,
		slug: `ens-org-${randomUUID().slice(0, 8)}`,
	});
	const festivalA = await orgRepo.createFestival({
		id: `fest-a-${randomUUID().slice(0, 8)}`,
		organizationId: org.id,
		code: "FA",
		shortName: "fa",
		name: "Festival A",
		startDate: "2027-04-01",
		endDate: "2027-04-05",
	});
	const festivalB = await orgRepo.createFestival({
		id: `fest-b-${randomUUID().slice(0, 8)}`,
		organizationId: org.id,
		code: "FB",
		shortName: "fb",
		name: "Festival B",
		startDate: "2027-05-01",
		endDate: "2027-05-05",
	});
	const division = await orgRepo.createDivision({
		organizationId: org.id,
		displayName: "Chamber",
		normalizedName: "chamber",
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

	const soloClass =
		await orgRepo.createFestivalClassConfigurationWithCapacityAudit(
			{
				organizationId: org.id,
				festivalId: festivalA.id,
				displayName: "Piano Solo",
				divisionId: division.id,
				classSubtypeId: soloSubtype.id,
				minimumAge: 8,
				maximumAge: 18,
				price: "40.00",
				maximumPerformancePieces: 1,
				performanceMinutes: 8,
				capacity: 10,
				shopifyProductGid: `gid://shopify/Product/${randomUUID()}`,
				shopifyVariantGid: `gid://shopify/ProductVariant/${randomUUID()}`,
			},
			"admin-seed",
		);

	const defaultEnsembleClass =
		await orgRepo.createFestivalClassConfigurationWithCapacityAudit(
			{
				organizationId: org.id,
				festivalId: festivalA.id,
				displayName: "Chamber Trio-Sextet",
				divisionId: division.id,
				classSubtypeId: ensembleSubtype.id,
				minimumAge: 10,
				maximumAge: 15,
				price: "60.00",
				maximumPerformancePieces: 1,
				performanceMinutes: 12,
				capacity: 10,
				shopifyProductGid: `gid://shopify/Product/${randomUUID()}`,
				shopifyVariantGid: `gid://shopify/ProductVariant/${randomUUID()}`,
			},
			"admin-seed",
		);

	const customEnsembleClass =
		await orgRepo.createFestivalClassConfigurationWithCapacityAudit(
			{
				organizationId: org.id,
				festivalId: festivalA.id,
				displayName: "Chamber Quartet Max 4",
				divisionId: division.id,
				classSubtypeId: ensembleSubtype.id,
				minimumAge: 10,
				maximumAge: 16,
				minimumPerformers: 2,
				maximumPerformers: 4,
				price: "65.00",
				maximumPerformancePieces: 1,
				performanceMinutes: 15,
				capacity: 10,
				shopifyProductGid: `gid://shopify/Product/${randomUUID()}`,
				shopifyVariantGid: `gid://shopify/ProductVariant/${randomUUID()}`,
			},
			"admin-seed",
		);

	const festivalBEnsembleClass =
		await orgRepo.createFestivalClassConfigurationWithCapacityAudit(
			{
				organizationId: org.id,
				festivalId: festivalB.id,
				displayName: "Festival B Chamber",
				divisionId: division.id,
				classSubtypeId: ensembleSubtype.id,
				minimumAge: 10,
				maximumAge: 18,
				minimumPerformers: 2,
				maximumPerformers: 4,
				price: "55.00",
				maximumPerformancePieces: 1,
				performanceMinutes: 12,
				capacity: 10,
				shopifyProductGid: `gid://shopify/Product/${randomUUID()}`,
				shopifyVariantGid: `gid://shopify/ProductVariant/${randomUUID()}`,
			},
			"admin-seed",
		);

	const parentAId = `cust-a-${randomUUID().slice(0, 8)}`;
	const parentBId = `cust-b-${randomUUID().slice(0, 8)}`;
	const parentCId = `cust-c-${randomUUID().slice(0, 8)}`;
	const childA1Id = `child-a1-${randomUUID().slice(0, 8)}`;
	const childA2Id = `child-a2-${randomUUID().slice(0, 8)}`;
	const childB1Id = `child-b1-${randomUUID().slice(0, 8)}`;
	const childC1Id = `child-c1-${randomUUID().slice(0, 8)}`;
	const childC2Id = `child-c2-${randomUUID().slice(0, 8)}`;

	await sql.unsafe(
		`INSERT INTO ${schema}.festival_customers (id, organization_id, shopify_customer_gid, name, email, created_at, updated_at)
		 VALUES ($1, $4, $5, 'Parent A', 'a@example.com', NOW(), NOW()),
		        ($2, $4, $6, 'Parent B', 'b@example.com', NOW(), NOW()),
		        ($3, $4, $7, 'Parent C', 'c@example.com', NOW(), NOW())`,
		[
			parentAId,
			parentBId,
			parentCId,
			org.id,
			`gid://shopify/Customer/${parentAId}`,
			`gid://shopify/Customer/${parentBId}`,
			`gid://shopify/Customer/${parentCId}`,
		],
	);
	await sql.unsafe(
		`INSERT INTO ${schema}.festival_children (id, organization_id, parent_customer_id, display_name, created_at)
		 VALUES ($1, $6, $7, 'Alice', NOW()),
		        ($2, $6, $7, 'Alex', NOW()),
		        ($3, $6, $8, 'Ben', NOW()),
		        ($4, $6, $9, 'Cara', NOW()),
		        ($5, $6, $9, 'Cole', NOW())`,
		[
			childA1Id,
			childA2Id,
			childB1Id,
			childC1Id,
			childC2Id,
			org.id,
			parentAId,
			parentBId,
			parentCId,
		],
	);

	// Seed active age snapshots (no birthdates stored)
	await sql.unsafe(
		`INSERT INTO ${schema}.festival_child_age_snapshots (id, child_id, organization_id, age, created_at, valid_until)
		 VALUES ($1, $6, $11, 12, NOW(), NOW() + interval '180 days'),
		        ($2, $7, $11, 13, NOW(), NOW() + interval '180 days'),
		        ($3, $8, $11, 15, NOW(), NOW() + interval '180 days'),
		        ($4, $9, $11, 14, NOW(), NOW() + interval '180 days'),
		        ($5, $10, $11, 16, NOW(), NOW() + interval '180 days')`,
		[
			`snap-${childA1Id}`,
			`snap-${childA2Id}`,
			`snap-${childB1Id}`,
			`snap-${childC1Id}`,
			`snap-${childC2Id}`,
			childA1Id,
			childA2Id,
			childB1Id,
			childC1Id,
			childC2Id,
			org.id,
		],
	);

	return {
		schema,
		orgRepo,
		regRepo,
		regService,
		ensembleRepo,
		orgId: org.id,
		festivalAId: festivalA.id,
		festivalBId: festivalB.id,
		divisionId: division.id,
		soloSubtypeId: soloSubtype.id,
		ensembleSubtypeId: ensembleSubtype.id,
		soloClassId: soloClass.id,
		defaultEnsembleClassId: defaultEnsembleClass.id,
		customEnsembleClassId: customEnsembleClass.id,
		festivalBEnsembleClassId: festivalBEnsembleClass.id,
		parentAId,
		parentBId,
		parentCId,
		childA1Id,
		childA2Id,
		childB1Id,
		childC1Id,
		childC2Id,
	};
}

describe("Ensemble registration schema & repository (InMemory)", () => {
	test("class performer defaults, join code uniqueness/reuse, roster rules, and lifecycle hooks", async () => {
		const orgRepo = new InMemoryOrganizationRepository();
		const org = await orgRepo.createOrganization({
			name: "InMem Ensemble Org",
			slug: "inmem-ens",
		});
		const festA = await orgRepo.createFestival({
			id: "fest-a",
			organizationId: org.id,
			code: "FA",
			shortName: "fa",
			name: "Festival A",
			startDate: "2027-04-01",
			endDate: "2027-04-05",
		});
		const festB = await orgRepo.createFestival({
			id: "fest-b",
			organizationId: org.id,
			code: "FB",
			shortName: "fb",
			name: "Festival B",
			startDate: "2027-05-01",
			endDate: "2027-05-05",
		});
		const div = await orgRepo.createDivision({
			organizationId: org.id,
			displayName: "Strings",
			normalizedName: "strings",
		});
		const sub = await orgRepo.createRegistrationCatalogValue({
			organizationId: org.id,
			kind: "class_subtype",
			displayName: "Ensemble",
			normalizedName: "ensemble",
			collaborative: true,
		});

		const defaultClass = await orgRepo.createFestivalClassConfiguration({
			organizationId: org.id,
			festivalId: festA.id,
			displayName: "Default Ensemble",
			classSubtypeId: sub.id,
			divisionId: div.id,
			minimumAge: 10,
			maximumAge: 15,
			price: "50.00",
			maximumPerformancePieces: 1,
			performanceMinutes: 10,
			capacity: 10,
			isActive: true,
			shopifyProductGid: "p1",
			shopifyVariantGid: "v1",
		});
		expect(defaultClass.minimumPerformers).toBe(3);
		expect(defaultClass.maximumPerformers).toBe(6);

		const customClass = await orgRepo.createFestivalClassConfiguration({
			organizationId: org.id,
			festivalId: festA.id,
			displayName: "Custom Trio",
			classSubtypeId: sub.id,
			divisionId: div.id,
			minimumAge: 10,
			maximumAge: 15,
			minimumPerformers: 2,
			maximumPerformers: 3,
			price: "55.00",
			maximumPerformancePieces: 1,
			performanceMinutes: 10,
			capacity: 10,
			isActive: true,
			shopifyProductGid: "p2",
			shopifyVariantGid: "v2",
		});
		expect(customClass.minimumPerformers).toBe(2);
		expect(customClass.maximumPerformers).toBe(3);

		await expect(
			orgRepo.createFestivalClassConfiguration({
				organizationId: org.id,
				festivalId: festA.id,
				displayName: "Bad Min",
				classSubtypeId: sub.id,
				divisionId: div.id,
				minimumAge: 10,
				maximumAge: 15,
				minimumPerformers: 1,
				maximumPerformers: 3,
				price: "55.00",
				maximumPerformancePieces: 1,
				performanceMinutes: 10,
				capacity: 10,
				isActive: true,
				shopifyProductGid: "p3",
				shopifyVariantGid: "v3",
			}),
		).rejects.toMatchObject({ status: 400 });

		const codes = ["111111", "111111", "222222", "111111"];
		let codeIndex = 0;
		const regRepo = new InMemoryClassRegistrationRepository();
		const ensembleRepo = new InMemoryEnsembleRegistrationRepository({
			joinCodeGenerator: () => codes[codeIndex++] ?? "999999",
			findRegistration: (orgId, regId) => {
				const rec = regRepo.snapshotState().records.get(regId);
				return rec && rec.organizationId === orgId ? rec : null;
			},
			findClassMaxPerformers: (orgId, classId) =>
				orgId === org.id && classId === customClass.id ? 3 : 6,
		});
		regRepo.setEnsembleHooks(ensembleRepo);
		regRepo.registerClass(org.id, customClass.id, {
			festivalId: festA.id,
			capacity: 10,
			collaborative: true,
		});
		regRepo.registerClass(org.id, defaultClass.id, {
			festivalId: festA.id,
			capacity: 10,
			collaborative: true,
		});
		regRepo.registerClass(org.id, "solo-class", {
			festivalId: festA.id,
			capacity: 10,
			collaborative: false,
		});

		ensembleRepo.registerChildSnapshot(org.id, "child-1", {
			childDisplayName: "Alice",
			age: 12,
			ageSnapshotId: "s1",
		});
		ensembleRepo.registerChildSnapshot(org.id, "child-2", {
			childDisplayName: "Ben",
			age: 13,
			ageSnapshotId: "s2",
		});
		ensembleRepo.registerChildSnapshot(org.id, "child-3", {
			childDisplayName: "Cara",
			age: 15,
			ageSnapshotId: "s3",
		});

		const draft1 = await regRepo.createDraft({
			organizationId: org.id,
			festivalId: festA.id,
			festivalClassId: customClass.id,
			parentCustomerId: "parent-1",
			childId: "child-1",
			actor: { actorType: "parent", actorId: "parent-1" },
		});
		const created1 = await ensembleRepo.createGroup({
			organizationId: org.id,
			festivalId: festA.id,
			classRegistrationId: draft1.registration.id,
			performingGroupName: buildDefaultEnsembleGroupName("Alice", 3),
			primaryParentCustomerId: "parent-1",
			primaryChildId: "child-1",
		});
		expect(created1.group.joinCode).toBe("111111");
		expect(created1.group.performingGroupName).toBe("Alice Trio");

		// Collision retry skips "111111" -> gets "222222"
		const draft2 = await regRepo.createDraft({
			organizationId: org.id,
			festivalId: festA.id,
			festivalClassId: defaultClass.id,
			parentCustomerId: "parent-2",
			childId: "child-2",
			actor: { actorType: "parent", actorId: "parent-2" },
		});
		const created2 = await ensembleRepo.createGroup({
			organizationId: org.id,
			festivalId: festA.id,
			classRegistrationId: draft2.registration.id,
			performingGroupName: "Second Trio",
			primaryParentCustomerId: "parent-2",
			primaryChildId: "child-2",
		});
		expect(created2.group.joinCode).toBe("222222");

		// Cross-festival reuse of active code "111111" is allowed
		regRepo.registerClass(org.id, "fest-b-class", {
			festivalId: festB.id,
			capacity: 10,
			collaborative: true,
		});
		const draftB = await regRepo.createDraft({
			organizationId: org.id,
			festivalId: festB.id,
			festivalClassId: "fest-b-class",
			parentCustomerId: "parent-3",
			childId: "child-3",
			actor: { actorType: "parent", actorId: "parent-3" },
		});
		const createdB = await ensembleRepo.createGroup({
			organizationId: org.id,
			festivalId: festB.id,
			classRegistrationId: draftB.registration.id,
			performingGroupName: "Fest B Group",
			primaryParentCustomerId: "parent-3",
			primaryChildId: "child-3",
		});
		expect(createdB.group.joinCode).toBe("111111");

		// Add partners up to max 3 on customClass
		const member2 = await ensembleRepo.addMember({
			organizationId: org.id,
			festivalId: festA.id,
			joinCode: "111111",
			parentCustomerId: "parent-2",
			childId: "child-2",
		});
		await ensembleRepo.addMember({
			organizationId: org.id,
			festivalId: festA.id,
			joinCode: "111111",
			parentCustomerId: "parent-3",
			childId: "child-3",
		});
		await expect(
			ensembleRepo.addMember({
				organizationId: org.id,
				festivalId: festA.id,
				joinCode: "111111",
				parentCustomerId: "parent-4",
				childId: "child-4",
			}),
		).rejects.toMatchObject({ status: 409 });

		// Primary removal protected; partner removal works
		const roster1 = await ensembleRepo.listRoster(org.id, created1.group.id);
		const primaryMember = roster1?.members.find(
			(m) => m.member.role === "primary",
		);
		expect(primaryMember).toBeDefined();
		if (primaryMember) {
			await expect(
				ensembleRepo.removeMember({
					organizationId: org.id,
					ensembleGroupId: created1.group.id,
					memberId: primaryMember.member.id,
					actorType: "parent",
					actorId: "parent-1",
				}),
			).rejects.toMatchObject({ status: 409 });
		}

		// Oldest-performer age check on roster (12, 13, 15 -> 15)
		const ages =
			roster1?.members
				.map((m) => m.age)
				.filter((a): a is number => a !== null) ?? [];
		expect(
			evaluateEnsembleEligibility({
				memberAges: ages,
				minimumAge: customClass.minimumAge,
				maximumAge: customClass.maximumAge,
				minimumPerformers: customClass.minimumPerformers,
				maximumPerformers: customClass.maximumPerformers,
			}).oldestAge,
		).toBe(15);

		// Remove partner, then discard draft2 -> closes code & clears draft2 members
		await ensembleRepo.removeMember({
			organizationId: org.id,
			ensembleGroupId: created1.group.id,
			memberId: member2.id,
			actorType: "parent",
			actorId: "parent-2",
		});
		await regRepo.discardDraft({
			organizationId: org.id,
			registrationId: draft2.registration.id,
			actor: { actorType: "parent", actorId: "parent-2" },
		});
		const discardedRoster = await ensembleRepo.listRoster(
			org.id,
			created2.group.id,
			{ includeRemoved: true },
		);
		expect(discardedRoster?.group.joinCodeActive).toBe(false);
		expect(discardedRoster?.members[0]?.member.status).toBe("removed");

		// Confirm payment on draft1 -> closes join code, exports scheduling handoff alongside solo
		await regRepo.confirmVerifiedPayment({
			organizationId: org.id,
			festivalId: festA.id,
			festivalClassId: customClass.id,
			parentCustomerId: "parent-1",
			childId: "child-1",
			registrationId: draft1.registration.id,
			shopifyOrderGid: "gid://shopify/Order/1",
			shopifyOrderLineGid: "gid://shopify/LineItem/1",
			paidAmountCents: 5500,
			paidCurrencyCode: "USD",
			actor: { actorType: "system", actorId: "webhook" },
		});
		await regRepo.confirmVerifiedPayment({
			organizationId: org.id,
			festivalId: festA.id,
			festivalClassId: "solo-class",
			parentCustomerId: "parent-9",
			childId: "child-9",
			shopifyOrderGid: "gid://shopify/Order/2",
			shopifyOrderLineGid: "gid://shopify/LineItem/2",
			paidAmountCents: 4000,
			paidCurrencyCode: "USD",
			actor: { actorType: "system", actorId: "webhook" },
		});

		const registeredGroup = await ensembleRepo.findById(
			org.id,
			created1.group.id,
		);
		expect(registeredGroup?.joinCodeActive).toBe(false);

		const scheduling = await regRepo.listSchedulingEligibleRegistrations(
			org.id,
			festA.id,
		);
		expect(scheduling).toHaveLength(2);
		const ensHandoff = scheduling.find(
			(s) => s.registrationId === draft1.registration.id,
		);
		const soloHandoff = scheduling.find(
			(s) => s.festivalClassId === "solo-class",
		);
		expect(ensHandoff?.ensembleGroup?.ensembleGroupId).toBe(created1.group.id);
		expect(ensHandoff?.ensembleGroup?.members).toHaveLength(2);
		expect(soloHandoff?.ensembleGroup).toBeNull();
	});
});

describe("Ensemble registration schema & lifecycle (Postgres 17)", () => {
	integrationTest(
		"enforces per-class performer defaults/custom bounds and DB check constraints",
		async () => {
			const ctx = await seedPostgresFixture();
			try {
				const defCls = await ctx.orgRepo.findFestivalClassConfigurationById(
					ctx.orgId,
					ctx.festivalAId,
					ctx.defaultEnsembleClassId,
				);
				expect(defCls?.minimumPerformers).toBe(3);
				expect(defCls?.maximumPerformers).toBe(6);

				const customCls = await ctx.orgRepo.findFestivalClassConfigurationById(
					ctx.orgId,
					ctx.festivalAId,
					ctx.customEnsembleClassId,
				);
				expect(customCls?.minimumPerformers).toBe(2);
				expect(customCls?.maximumPerformers).toBe(4);

				await expect(
					ctx.orgRepo.createFestivalClassConfiguration({
						organizationId: ctx.orgId,
						festivalId: ctx.festivalAId,
						displayName: "Invalid Min",
						divisionId: ctx.divisionId,
						classSubtypeId: ctx.ensembleSubtypeId,
						minimumAge: 10,
						maximumAge: 15,
						minimumPerformers: 1,
						maximumPerformers: 4,
						price: "50.00",
						maximumPerformancePieces: 1,
						performanceMinutes: 10,
						capacity: 5,
						shopifyProductGid: `gid://shopify/Product/${randomUUID()}`,
						shopifyVariantGid: `gid://shopify/ProductVariant/${randomUUID()}`,
					}),
				).rejects.toMatchObject({ status: 400 });

				await expect(
					ctx.orgRepo.createFestivalClassConfiguration({
						organizationId: ctx.orgId,
						festivalId: ctx.festivalAId,
						displayName: "Invalid Inverted",
						divisionId: ctx.divisionId,
						classSubtypeId: ctx.ensembleSubtypeId,
						minimumAge: 10,
						maximumAge: 15,
						minimumPerformers: 5,
						maximumPerformers: 4,
						price: "50.00",
						maximumPerformancePieces: 1,
						performanceMinutes: 10,
						capacity: 5,
						shopifyProductGid: `gid://shopify/Product/${randomUUID()}`,
						shopifyVariantGid: `gid://shopify/ProductVariant/${randomUUID()}`,
					}),
				).rejects.toMatchObject({ status: 400 });
			} finally {
				await resetPostgresFixture(ctx.schema);
			}
		},
	);

	integrationTest(
		"enforces join code uniqueness, collision retry, reuse after close, cross-festival reuse, single primary, unique active child, and max size",
		async () => {
			const codes = ["246810", "246810", "135791", "246810", "246810"];
			let idx = 0;
			const ctx = await seedPostgresFixture(() => codes[idx++] ?? "999999");
			try {
				const draft1 = await ctx.regService.createDraft({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					festivalClassId: ctx.customEnsembleClassId,
					parentCustomerId: ctx.parentAId,
					childId: ctx.childA1Id,
					actor: { actorType: "parent", actorId: ctx.parentAId },
				});
				const g1 = await ctx.ensembleRepo.createGroup({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					classRegistrationId: draft1.registration.id,
					performingGroupName: "Alice Duo",
					primaryParentCustomerId: ctx.parentAId,
					primaryChildId: ctx.childA1Id,
				});
				expect(g1.group.joinCode).toBe("246810");
				expect(g1.group.classRegistrationId).toBe(draft1.registration.id);
				expect(g1.members).toHaveLength(1);
				expect(g1.members[0]?.member.role).toBe("primary");

				// Duplicate group for same registration fails
				await expect(
					ctx.ensembleRepo.createGroup({
						organizationId: ctx.orgId,
						festivalId: ctx.festivalAId,
						classRegistrationId: draft1.registration.id,
						performingGroupName: "Dup",
						primaryParentCustomerId: ctx.parentAId,
						primaryChildId: ctx.childA1Id,
					}),
				).rejects.toMatchObject({ status: 409 });

				// Update performing group name preserves IDs
				const renamed = await ctx.ensembleRepo.updatePerformingGroupName({
					organizationId: ctx.orgId,
					ensembleGroupId: g1.group.id,
					performingGroupName: "Emerald Quartet",
				});
				expect(renamed.id).toBe(g1.group.id);
				expect(renamed.classRegistrationId).toBe(draft1.registration.id);
				expect(renamed.performingGroupName).toBe("Emerald Quartet");

				// Second draft in same org+festival collides on "246810" and retries to "135791"
				const draft2 = await ctx.regService.createDraft({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					festivalClassId: ctx.defaultEnsembleClassId,
					parentCustomerId: ctx.parentBId,
					childId: ctx.childB1Id,
					actor: { actorType: "parent", actorId: ctx.parentBId },
				});
				const g2 = await ctx.ensembleRepo.createGroup({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					classRegistrationId: draft2.registration.id,
					performingGroupName: "Ben Trio",
					primaryParentCustomerId: ctx.parentBId,
					primaryChildId: ctx.childB1Id,
				});
				expect(g2.group.joinCode).toBe("135791");

				// Cross-festival reuse of active code "246810" succeeds
				const draftB = await ctx.regService.createDraft({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalBId,
					festivalClassId: ctx.festivalBEnsembleClassId,
					parentCustomerId: ctx.parentCId,
					childId: ctx.childC1Id,
					actor: { actorType: "parent", actorId: ctx.parentCId },
				});
				const gB = await ctx.ensembleRepo.createGroup({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalBId,
					classRegistrationId: draftB.registration.id,
					performingGroupName: "Cara Fest B",
					primaryParentCustomerId: ctx.parentCId,
					primaryChildId: ctx.childC1Id,
				});
				expect(gB.group.joinCode).toBe("246810");

				// Direct DB check: single active primary constraint blocks 2nd primary
				await expect(
					(async () =>
						sql.unsafe(
							`INSERT INTO ${ctx.schema}.ensemble_group_members
							   (id, organization_id, festival_id, ensemble_group_id, parent_customer_id, child_id, role, status)
							 VALUES ($1, $2, $3, $4, $5, $6, 'primary', 'active')`,
							[
								randomUUID(),
								ctx.orgId,
								ctx.festivalAId,
								g1.group.id,
								ctx.parentBId,
								ctx.childB1Id,
							],
						))(),
				).rejects.toThrow();

				// Add partners up to customEnsembleClass max = 4
				await ctx.ensembleRepo.addMember({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					joinCode: "246810",
					parentCustomerId: ctx.parentAId,
					childId: ctx.childA2Id,
				});
				const mBen = await ctx.ensembleRepo.addMember({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					joinCode: "246810",
					parentCustomerId: ctx.parentBId,
					childId: ctx.childB1Id,
				});
				// Duplicate active student rejected
				await expect(
					ctx.ensembleRepo.addMember({
						organizationId: ctx.orgId,
						festivalId: ctx.festivalAId,
						joinCode: "246810",
						parentCustomerId: ctx.parentBId,
						childId: ctx.childB1Id,
					}),
				).rejects.toMatchObject({ status: 409 });

				await ctx.ensembleRepo.addMember({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					joinCode: "246810",
					parentCustomerId: ctx.parentCId,
					childId: ctx.childC1Id,
				});
				// 5th performer exceeds maximumPerformers = 4
				await expect(
					ctx.ensembleRepo.addMember({
						organizationId: ctx.orgId,
						festivalId: ctx.festivalAId,
						joinCode: "246810",
						parentCustomerId: ctx.parentCId,
						childId: ctx.childC2Id,
					}),
				).rejects.toMatchObject({ status: 409 });

				// Age snapshot reuse: Alice(12), Alex(13), Ben(15), Cara(14) -> oldestAge 15
				const roster = await ctx.ensembleRepo.listRoster(
					ctx.orgId,
					g1.group.id,
				);
				expect(roster?.members).toHaveLength(4);
				const memberAges =
					roster?.members
						.map((m) => m.age)
						.filter((a): a is number => a !== null) ?? [];
				const eligibility = evaluateEnsembleEligibility({
					memberAges,
					minimumAge: 10,
					maximumAge: 16,
					minimumPerformers: 2,
					maximumPerformers: 4,
				});
				expect(eligibility).toEqual({
					eligible: true,
					oldestAge: 15,
					memberCount: 4,
					ageEligible: true,
					sizeEligible: true,
					reasons: [],
				});

				// Removing primary protected; removing partner frees slot for childC2
				const primaryId = g1.members[0]?.member.id ?? "";
				await expect(
					ctx.ensembleRepo.removeMember({
						organizationId: ctx.orgId,
						ensembleGroupId: g1.group.id,
						memberId: primaryId,
						actorType: "parent",
						actorId: ctx.parentAId,
					}),
				).rejects.toMatchObject({ status: 409 });

				await ctx.ensembleRepo.removeMember({
					organizationId: ctx.orgId,
					ensembleGroupId: g1.group.id,
					memberId: mBen.id,
					actorType: "parent",
					actorId: ctx.parentBId,
				});
				const mCole = await ctx.ensembleRepo.addMember({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					joinCode: "246810",
					parentCustomerId: ctx.parentCId,
					childId: ctx.childC2Id,
				});
				expect(mCole.childId).toBe(ctx.childC2Id);

				// Close join code on g1 -> subsequent addMember rejected & code "246810" can be reused in festivalA
				const closed = await ctx.ensembleRepo.closeJoinCode(
					ctx.orgId,
					g1.group.id,
				);
				expect(closed.joinCodeActive).toBe(false);
				expect(closed.joinCodeClosedAt).not.toBeNull();
				await expect(
					ctx.ensembleRepo.addMember({
						organizationId: ctx.orgId,
						festivalId: ctx.festivalAId,
						joinCode: "246810",
						parentCustomerId: ctx.parentBId,
						childId: ctx.childB1Id,
					}),
				).rejects.toMatchObject({ status: 404 });

				const draft3 = await ctx.regService.createDraft({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					festivalClassId: ctx.customEnsembleClassId,
					parentCustomerId: ctx.parentCId,
					childId: ctx.childC2Id,
					actor: { actorType: "parent", actorId: ctx.parentCId },
				});
				const g3 = await ctx.ensembleRepo.createGroup({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					classRegistrationId: draft3.registration.id,
					performingGroupName: "Reused Code Group",
					primaryParentCustomerId: ctx.parentCId,
					primaryChildId: ctx.childC2Id,
				});
				expect(g3.group.joinCode).toBe("246810");
			} finally {
				await resetPostgresFixture(ctx.schema);
			}
		},
	);

	integrationTest(
		"hooks registered, discarded, withdrawn transitions, replacement draft, and scheduling handoff",
		async () => {
			const ctx = await seedPostgresFixture();
			try {
				// 1. Discarded draft closes code and marks active members removed while retaining history
				const draftDiscard = await ctx.regService.createDraft({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					festivalClassId: ctx.customEnsembleClassId,
					parentCustomerId: ctx.parentAId,
					childId: ctx.childA1Id,
					actor: { actorType: "parent", actorId: ctx.parentAId },
				});
				const discardedGroup = await ctx.ensembleRepo.createGroup({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					classRegistrationId: draftDiscard.registration.id,
					performingGroupName: "Discard Me",
					primaryParentCustomerId: ctx.parentAId,
					primaryChildId: ctx.childA1Id,
				});
				await ctx.ensembleRepo.addMember({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					joinCode: discardedGroup.group.joinCode,
					parentCustomerId: ctx.parentBId,
					childId: ctx.childB1Id,
				});
				await ctx.regService.discardDraft({
					organizationId: ctx.orgId,
					registrationId: draftDiscard.registration.id,
					actor: { actorType: "parent", actorId: ctx.parentAId },
				});
				const afterDiscard = await ctx.ensembleRepo.listRoster(
					ctx.orgId,
					discardedGroup.group.id,
					{ includeRemoved: true },
				);
				expect(afterDiscard?.group.joinCodeActive).toBe(false);
				expect(afterDiscard?.group.joinCodeClosedAt).not.toBeNull();
				expect(afterDiscard?.members).toHaveLength(2);
				expect(
					afterDiscard?.members.every((m) => m.member.status === "removed"),
				).toBe(true);
				// History retained
				expect(
					await ctx.regRepo.findById(ctx.orgId, draftDiscard.registration.id),
				).toMatchObject({ state: "discarded" });
				expect(
					await ctx.regRepo.listTransitions(
						ctx.orgId,
						draftDiscard.registration.id,
					),
				).toHaveLength(2);

				// 2. Replacement draft starts a new registration ID and new group/code, then confirms payment -> registered
				const draftActive = await ctx.regService.createDraft({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					festivalClassId: ctx.customEnsembleClassId,
					parentCustomerId: ctx.parentAId,
					childId: ctx.childA1Id,
					actor: { actorType: "parent", actorId: ctx.parentAId },
				});
				expect(draftActive.registration.id).not.toBe(
					draftDiscard.registration.id,
				);
				const activeGroup = await ctx.ensembleRepo.createGroup({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					classRegistrationId: draftActive.registration.id,
					performingGroupName: "Active Quartet",
					primaryParentCustomerId: ctx.parentAId,
					primaryChildId: ctx.childA1Id,
				});
				expect(activeGroup.group.id).not.toBe(discardedGroup.group.id);
				await ctx.ensembleRepo.addMember({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					joinCode: activeGroup.group.joinCode,
					parentCustomerId: ctx.parentBId,
					childId: ctx.childB1Id,
				});

				await ctx.regService.confirmVerifiedPayment({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					festivalClassId: ctx.customEnsembleClassId,
					parentCustomerId: ctx.parentAId,
					childId: ctx.childA1Id,
					registrationId: draftActive.registration.id,
					shopifyOrderGid: "gid://shopify/Order/ens-1",
					shopifyOrderLineGid: "gid://shopify/LineItem/ens-1",
					paidAmountCents: 6500,
					paidCurrencyCode: "USD",
					actor: { actorType: "system", actorId: "webhook-1" },
				});
				const afterPaidGroup = await ctx.ensembleRepo.findById(
					ctx.orgId,
					activeGroup.group.id,
				);
				expect(afterPaidGroup?.joinCodeActive).toBe(false);
				expect(afterPaidGroup?.joinCodeClosedAt).not.toBeNull();

				// 3. Another group gets registered then withdrawn -> closes code & retains active roster
				const draftWithdraw = await ctx.regService.createDraft({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					festivalClassId: ctx.defaultEnsembleClassId,
					parentCustomerId: ctx.parentCId,
					childId: ctx.childC1Id,
					actor: { actorType: "parent", actorId: ctx.parentCId },
				});
				const withdrawGroup = await ctx.ensembleRepo.createGroup({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					classRegistrationId: draftWithdraw.registration.id,
					performingGroupName: "Withdrawn Trio",
					primaryParentCustomerId: ctx.parentCId,
					primaryChildId: ctx.childC1Id,
				});
				await ctx.ensembleRepo.addMember({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					joinCode: withdrawGroup.group.joinCode,
					parentCustomerId: ctx.parentAId,
					childId: ctx.childA2Id,
				});
				await ctx.regService.confirmVerifiedPayment({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					festivalClassId: ctx.defaultEnsembleClassId,
					parentCustomerId: ctx.parentCId,
					childId: ctx.childC1Id,
					registrationId: draftWithdraw.registration.id,
					shopifyOrderGid: "gid://shopify/Order/ens-withdraw",
					shopifyOrderLineGid: "gid://shopify/LineItem/ens-withdraw",
					paidAmountCents: 6000,
					paidCurrencyCode: "USD",
					actor: { actorType: "system", actorId: "webhook-1" },
				});
				await ctx.regService.withdraw({
					organizationId: ctx.orgId,
					registrationId: draftWithdraw.registration.id,
					actor: { actorType: "parent", actorId: ctx.parentCId },
					reason: "Schedule conflict",
				});
				const afterWithdrawRoster = await ctx.ensembleRepo.listRoster(
					ctx.orgId,
					withdrawGroup.group.id,
				);
				expect(afterWithdrawRoster?.group.joinCodeActive).toBe(false);
				expect(afterWithdrawRoster?.members).toHaveLength(2);
				expect(
					afterWithdrawRoster?.members.every(
						(m) => m.member.status === "active",
					),
				).toBe(true);

				// 4. Solo registration + ready ensemble scheduling handoff
				const soloPaid = await ctx.regService.confirmVerifiedPayment({
					organizationId: ctx.orgId,
					festivalId: ctx.festivalAId,
					festivalClassId: ctx.soloClassId,
					parentCustomerId: ctx.parentCId,
					childId: ctx.childC2Id,
					shopifyOrderGid: "gid://shopify/Order/solo-1",
					shopifyOrderLineGid: "gid://shopify/LineItem/solo-1",
					paidAmountCents: 4000,
					paidCurrencyCode: "USD",
					actor: { actorType: "system", actorId: "webhook-1" },
				});

				const readyGroups = await ctx.ensembleRepo.listReadySchedulingGroups(
					ctx.orgId,
					ctx.festivalAId,
				);
				expect(readyGroups).toHaveLength(1);
				expect(readyGroups[0]?.classRegistrationId).toBe(
					draftActive.registration.id,
				);
				expect(readyGroups[0]?.ensembleGroup.performingGroupName).toBe(
					"Active Quartet",
				);
				expect(readyGroups[0]?.ensembleGroup.members).toHaveLength(2);

				const handoffs =
					await ctx.regService.listSchedulingEligibleRegistrations(
						ctx.orgId,
						ctx.festivalAId,
					);
				expect(handoffs).toHaveLength(2);
				const ensHandoff = handoffs.find(
					(h) => h.registrationId === draftActive.registration.id,
				);
				const soloHandoff = handoffs.find(
					(h) => h.registrationId === soloPaid.registration.id,
				);
				expect(ensHandoff?.ensembleGroup).toEqual({
					ensembleGroupId: activeGroup.group.id,
					performingGroupName: "Active Quartet",
					members: expect.arrayContaining([
						expect.objectContaining({
							childId: ctx.childA1Id,
							parentCustomerId: ctx.parentAId,
							role: "primary",
						}),
						expect.objectContaining({
							childId: ctx.childB1Id,
							parentCustomerId: ctx.parentBId,
							role: "member",
						}),
					]),
				});
				expect(soloHandoff?.ensembleGroup).toBeNull();
			} finally {
				await resetPostgresFixture(ctx.schema);
			}
		},
	);
});
