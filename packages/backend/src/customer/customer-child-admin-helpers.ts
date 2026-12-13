import {
	type AdminCustomerChildItem,
	type AdminCustomerChildResponse,
	type AdminCustomerChildrenResponse,
	CUSTOMER_STAFF_ACCESS_PRIVACY_NOTICE_VERSION,
	type FestivalChildRecord,
} from "@festival/common";
import { AppError } from "../errors/app-error.js";
import type {
	ChildArchiveBlockers,
	CustomerAccountRepository,
} from "./customer-account-repository.js";

const EMPTY_BLOCKERS: ChildArchiveBlockers = {
	activeWaitlistCount: 0,
	pendingCheckoutCount: 0,
};

export function toAdminCustomerChildItem(
	child: FestivalChildRecord,
	blockers: ChildArchiveBlockers = EMPTY_BLOCKERS,
): AdminCustomerChildItem {
	const archivedAt = child.archivedAt ?? null;
	return {
		id: child.id,
		displayName: child.displayName,
		createdAt: child.createdAtIso,
		archivedAt,
		activeWaitlistCount: blockers.activeWaitlistCount,
		pendingCheckoutCount: blockers.pendingCheckoutCount,
		canArchive:
			archivedAt === null &&
			blockers.activeWaitlistCount === 0 &&
			blockers.pendingCheckoutCount === 0,
	};
}

async function requireAdminCustomer(
	repository: CustomerAccountRepository,
	organizationId: string,
	customerId: string,
) {
	const customer = await repository.getConsentedCustomer(
		organizationId,
		customerId,
		CUSTOMER_STAFF_ACCESS_PRIVACY_NOTICE_VERSION,
	);
	if (!customer) {
		throw new AppError("Customer not found.", 404);
	}
	return customer;
}

async function recordAdminChildAccessAudit(
	repository: CustomerAccountRepository,
	organizationId: string,
	customerId: string,
	actorUid: string,
	now: () => Date,
): Promise<void> {
	await repository.recordCustomerProfileAccessAudit({
		organizationId,
		actorUid,
		action: "view",
		targetCustomerId: customerId,
		occurredAtIso: now().toISOString(),
	});
}

export async function listAdminCustomerChildrenHelper(
	repository: CustomerAccountRepository,
	now: () => Date,
	organizationId: string,
	customerId: string,
	actorUid: string,
): Promise<AdminCustomerChildrenResponse> {
	const customer = await requireAdminCustomer(
		repository,
		organizationId,
		customerId,
	);
	await recordAdminChildAccessAudit(
		repository,
		organizationId,
		customerId,
		actorUid,
		now,
	);
	const children = await repository.listChildren(organizationId, customerId, {
		includeArchived: true,
	});
	const blockersByChildId = await repository.getChildrenArchiveBlockers(
		organizationId,
		customerId,
		children.map((item) => item.id),
	);
	return {
		customer: {
			customerId: customer.id,
			name: customer.name.value,
			email: customer.email.value,
		},
		children: children.map((item) =>
			toAdminCustomerChildItem(item, blockersByChildId.get(item.id)),
		),
	};
}

export async function archiveAdminCustomerChildHelper(
	repository: CustomerAccountRepository,
	now: () => Date,
	organizationId: string,
	customerId: string,
	childId: string,
	actorUid: string,
): Promise<AdminCustomerChildResponse> {
	await requireAdminCustomer(repository, organizationId, customerId);
	// Verify child exists before recording an access audit so 404 probes do not pollute audit logs.
	const child = await repository.findChild(organizationId, customerId, childId);
	if (!child) {
		throw new AppError("Child not found.", 404);
	}
	await recordAdminChildAccessAudit(
		repository,
		organizationId,
		customerId,
		actorUid,
		now,
	);
	const archived = await repository.archiveChild(
		organizationId,
		customerId,
		childId,
		now().toISOString(),
	);
	if (!archived) {
		throw new AppError("Child not found.", 404);
	}
	const blockers = await repository.getChildArchiveBlockers(
		organizationId,
		customerId,
		childId,
	);
	return { child: toAdminCustomerChildItem(archived, blockers) };
}

export async function unarchiveAdminCustomerChildHelper(
	repository: CustomerAccountRepository,
	now: () => Date,
	organizationId: string,
	customerId: string,
	childId: string,
	actorUid: string,
): Promise<AdminCustomerChildResponse> {
	await requireAdminCustomer(repository, organizationId, customerId);
	const child = await repository.findChild(organizationId, customerId, childId);
	if (!child) {
		throw new AppError("Child not found.", 404);
	}
	await recordAdminChildAccessAudit(
		repository,
		organizationId,
		customerId,
		actorUid,
		now,
	);
	const unarchived = await repository.unarchiveChild(
		organizationId,
		customerId,
		childId,
	);
	if (!unarchived) {
		throw new AppError("Child not found.", 404);
	}
	const blockers = await repository.getChildArchiveBlockers(
		organizationId,
		customerId,
		childId,
	);
	return { child: toAdminCustomerChildItem(unarchived, blockers) };
}
