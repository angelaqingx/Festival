import { randomUUID } from "node:crypto";
import {
	AppError,
	type FestivalChildAgeSnapshot,
	type FestivalChildRecord,
} from "@festival/common";
import type {
	ChildArchiveBlockers,
	ListChildrenOptions,
} from "./customer-account-repository.js";

const DUPLICATE_CHILD_NAME_MESSAGE =
	"Child display name is already registered.";

export class InMemoryChildProfileStore {
	private children = new Map<string, FestivalChildRecord>();
	private childAgeSnapshots = new Map<string, FestivalChildAgeSnapshot>();
	private archiveBlockers = new Map<string, ChildArchiveBlockers>();

	private blockerKey(
		organizationId: string,
		parentCustomerId: string,
		childId: string,
	) {
		return `${organizationId}\0${parentCustomerId}\0${childId}`;
	}

	private hasActiveDisplayNameCollision(
		organizationId: string,
		parentCustomerId: string,
		displayName: string,
		excludeChildId?: string,
	): boolean {
		const target = displayName.toLowerCase();
		return [...this.children.values()].some(
			(child) =>
				child.id !== excludeChildId &&
				child.organizationId === organizationId &&
				child.parentCustomerId === parentCustomerId &&
				!child.archivedAt &&
				child.displayName.toLowerCase() === target,
		);
	}

	setChildArchiveBlockers(
		organizationId: string,
		parentCustomerId: string,
		childId: string,
		blockers: ChildArchiveBlockers,
	) {
		this.archiveBlockers.set(
			this.blockerKey(organizationId, parentCustomerId, childId),
			{ ...blockers },
		);
	}

	async createChild(input: Omit<FestivalChildRecord, "id" | "createdAtIso">) {
		if (
			this.hasActiveDisplayNameCollision(
				input.organizationId,
				input.parentCustomerId,
				input.displayName,
			)
		) {
			throw new AppError(DUPLICATE_CHILD_NAME_MESSAGE, 409);
		}
		const child: FestivalChildRecord = {
			...input,
			id: randomUUID(),
			createdAtIso: new Date().toISOString(),
			archivedAt: input.archivedAt ?? null,
		};
		this.children.set(child.id, child);
		return child;
	}

	async findChild(
		organizationId: string,
		parentCustomerId: string,
		childId: string,
	) {
		const child = this.children.get(childId);
		return child &&
			child.organizationId === organizationId &&
			child.parentCustomerId === parentCustomerId
			? child
			: null;
	}

	async findChildrenByIds(
		organizationId: string,
		parentCustomerId: string,
		childIds: readonly string[],
	): Promise<FestivalChildRecord[]> {
		if (childIds.length === 0) return [];
		const targetIds = new Set(childIds);
		return [...this.children.values()].filter(
			(child) =>
				child.organizationId === organizationId &&
				child.parentCustomerId === parentCustomerId &&
				targetIds.has(child.id),
		);
	}

	async listChildren(
		organizationId: string,
		parentCustomerId: string,
		options?: ListChildrenOptions,
	) {
		return [...this.children.values()].filter(
			(child) =>
				child.organizationId === organizationId &&
				child.parentCustomerId === parentCustomerId &&
				(options?.includeArchived || !child.archivedAt),
		);
	}

	async updateChildDisplayName(
		organizationId: string,
		parentCustomerId: string,
		childId: string,
		displayName: string,
	): Promise<FestivalChildRecord | null> {
		const existing = await this.findChild(
			organizationId,
			parentCustomerId,
			childId,
		);
		if (!existing || existing.archivedAt) return null;
		if (
			this.hasActiveDisplayNameCollision(
				organizationId,
				parentCustomerId,
				displayName,
				childId,
			)
		) {
			throw new AppError(DUPLICATE_CHILD_NAME_MESSAGE, 409);
		}
		const updated: FestivalChildRecord = { ...existing, displayName };
		this.children.set(childId, updated);
		return updated;
	}

	async archiveChild(
		organizationId: string,
		parentCustomerId: string,
		childId: string,
		archivedAt: string,
	): Promise<FestivalChildRecord | null> {
		const existing = await this.findChild(
			organizationId,
			parentCustomerId,
			childId,
		);
		if (!existing) return null;
		const updated: FestivalChildRecord = {
			...existing,
			archivedAt: existing.archivedAt ?? archivedAt,
		};
		this.children.set(childId, updated);
		return updated;
	}

	async unarchiveChild(
		organizationId: string,
		parentCustomerId: string,
		childId: string,
	): Promise<FestivalChildRecord | null> {
		const existing = await this.findChild(
			organizationId,
			parentCustomerId,
			childId,
		);
		if (!existing) return null;
		if (
			this.hasActiveDisplayNameCollision(
				organizationId,
				parentCustomerId,
				existing.displayName,
				childId,
			)
		) {
			throw new AppError(DUPLICATE_CHILD_NAME_MESSAGE, 409);
		}
		const updated: FestivalChildRecord = { ...existing, archivedAt: null };
		this.children.set(childId, updated);
		return updated;
	}

	async getChildArchiveBlockers(
		organizationId: string,
		parentCustomerId: string,
		childId: string,
	): Promise<ChildArchiveBlockers> {
		return (
			this.archiveBlockers.get(
				this.blockerKey(organizationId, parentCustomerId, childId),
			) ?? {
				activeWaitlistCount: 0,
				pendingCheckoutCount: 0,
			}
		);
	}

	async getChildrenArchiveBlockers(
		organizationId: string,
		parentCustomerId: string,
		childIds: readonly string[],
	): Promise<Map<string, ChildArchiveBlockers>> {
		const result = new Map<string, ChildArchiveBlockers>();
		for (const childId of new Set(childIds)) {
			result.set(
				childId,
				await this.getChildArchiveBlockers(
					organizationId,
					parentCustomerId,
					childId,
				),
			);
		}
		return result;
	}

	async createChildAgeSnapshot(
		input: Omit<
			FestivalChildAgeSnapshot,
			"id" | "createdAtIso" | "supersededAtIso"
		> & { createdAtIso?: string },
	) {
		const now = input.createdAtIso ?? new Date().toISOString();
		for (const snapshot of this.childAgeSnapshots.values())
			if (
				snapshot.organizationId === input.organizationId &&
				snapshot.childId === input.childId &&
				!snapshot.supersededAtIso
			)
				this.childAgeSnapshots.set(snapshot.id, {
					...snapshot,
					supersededAtIso: now,
				});
		const snapshot: FestivalChildAgeSnapshot = {
			organizationId: input.organizationId,
			childId: input.childId,
			age: input.age,
			validUntilIso: input.validUntilIso,
			id: randomUUID(),
			createdAtIso: now,
		};
		this.childAgeSnapshots.set(snapshot.id, snapshot);
		return snapshot;
	}

	async findActiveChildAgeSnapshot(organizationId: string, childId: string) {
		return (
			[...this.childAgeSnapshots.values()]
				.filter(
					(snapshot) =>
						snapshot.organizationId === organizationId &&
						snapshot.childId === childId &&
						!snapshot.supersededAtIso,
				)
				.sort(
					(left, right) =>
						right.createdAtIso.localeCompare(left.createdAtIso) ||
						right.id.localeCompare(left.id),
				)[0] ?? null
		);
	}

	async listChildAgeSnapshots(organizationId: string, childId: string) {
		return [...this.childAgeSnapshots.values()].filter(
			(snapshot) =>
				snapshot.organizationId === organizationId &&
				snapshot.childId === childId,
		);
	}

	async createChildWithAgeSnapshot(input: {
		child: Omit<FestivalChildRecord, "id" | "createdAtIso">;
		snapshot: Omit<
			FestivalChildAgeSnapshot,
			"id" | "childId" | "organizationId" | "createdAtIso" | "supersededAtIso"
		>;
	}): Promise<{
		child: FestivalChildRecord;
		ageSnapshot: FestivalChildAgeSnapshot;
	}> {
		const child = await this.createChild(input.child);
		const ageSnapshot = await this.createChildAgeSnapshot({
			...input.snapshot,
			organizationId: input.child.organizationId,
			childId: child.id,
		});
		return { child, ageSnapshot };
	}
}
