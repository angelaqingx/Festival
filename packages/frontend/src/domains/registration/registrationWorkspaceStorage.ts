import { computePayloadHash } from "../../pages/checkoutIdempotency.js";
import type { RegistrationCartItem } from "../../pages/registrationCartState.js";

const STORAGE_PREFIX = "festival-registration-workspace:";
const STORAGE_VERSION = 1;

export interface PersistedRegistrationWorkspace {
	childId: string;
	divisionId: string;
	teacherId: string;
	cartItems: RegistrationCartItem[];
}

interface StoredWorkspaceEnvelope extends PersistedRegistrationWorkspace {
	version: number;
}

function getSessionStorage(): Storage | null {
	try {
		if (typeof window !== "undefined" && window.sessionStorage) {
			return window.sessionStorage;
		}
		if (typeof sessionStorage !== "undefined") {
			return sessionStorage;
		}
	} catch {
		// Private browsing or security restriction
	}
	return null;
}

function buildOrgPrefix(slug: string): string {
	return `${STORAGE_PREFIX}${encodeURIComponent(slug)}:`;
}

function buildStorageKey(
	slug: string,
	festivalSlug: string,
	sessionScope: string,
): string {
	const scopeHash = computePayloadHash(sessionScope);
	return `${buildOrgPrefix(slug)}${encodeURIComponent(festivalSlug)}:${scopeHash}`;
}

function isValidCartItem(value: unknown): value is RegistrationCartItem {
	if (!value || typeof value !== "object") return false;
	const item = value as Record<string, unknown>;
	return (
		typeof item.lineId === "string" &&
		typeof item.childId === "string" &&
		typeof item.childName === "string" &&
		typeof item.divisionId === "string" &&
		typeof item.divisionName === "string" &&
		typeof item.teacherId === "string" &&
		typeof item.teacherName === "string" &&
		typeof item.classId === "string" &&
		typeof item.className === "string" &&
		typeof item.priceCents === "number" &&
		Number.isFinite(item.priceCents) &&
		Array.isArray(item.pieces)
	);
}

function parseEnvelope(raw: string): PersistedRegistrationWorkspace | null {
	const parsed = JSON.parse(raw) as Partial<StoredWorkspaceEnvelope> | null;
	if (!parsed || parsed.version !== STORAGE_VERSION) return null;
	if (
		typeof parsed.childId !== "string" ||
		typeof parsed.divisionId !== "string" ||
		typeof parsed.teacherId !== "string" ||
		!Array.isArray(parsed.cartItems)
	) {
		return null;
	}
	const cartItems = parsed.cartItems.filter(isValidCartItem);
	return {
		childId: parsed.childId,
		divisionId: parsed.divisionId,
		teacherId: parsed.teacherId,
		cartItems,
	};
}

export function readPersistedRegistrationWorkspace(
	slug: string,
	festivalSlug: string,
	sessionScope: string,
): PersistedRegistrationWorkspace | null {
	if (!slug || !festivalSlug || !sessionScope) return null;
	const storage = getSessionStorage();
	if (!storage) return null;
	try {
		const raw = storage.getItem(
			buildStorageKey(slug, festivalSlug, sessionScope),
		);
		return raw ? parseEnvelope(raw) : null;
	} catch {
		return null;
	}
}

export function writePersistedRegistrationWorkspace(
	slug: string,
	festivalSlug: string,
	sessionScope: string,
	data: PersistedRegistrationWorkspace,
): void {
	if (!slug || !festivalSlug || !sessionScope) return;
	const storage = getSessionStorage();
	if (!storage) return;
	const key = buildStorageKey(slug, festivalSlug, sessionScope);
	if (
		!data.childId &&
		!data.divisionId &&
		!data.teacherId &&
		data.cartItems.length === 0
	) {
		try {
			storage.removeItem(key);
		} catch {
			// Ignore storage errors
		}
		return;
	}
	const envelope: StoredWorkspaceEnvelope = {
		version: STORAGE_VERSION,
		childId: data.childId,
		divisionId: data.divisionId,
		teacherId: data.teacherId,
		cartItems: data.cartItems,
	};
	try {
		storage.setItem(key, JSON.stringify(envelope));
	} catch {
		// Ignore quota or private-mode errors
	}
}

export function clearPersistedRegistrationWorkspace(
	slug: string,
	festivalSlug: string,
	sessionScope: string,
): void {
	if (!slug || !festivalSlug || !sessionScope) return;
	const storage = getSessionStorage();
	if (!storage) return;
	try {
		storage.removeItem(buildStorageKey(slug, festivalSlug, sessionScope));
	} catch {
		// Ignore storage errors
	}
}

export function clearPersistedRegistrationWorkspacesForOrg(
	slug?: string,
): void {
	const storage = getSessionStorage();
	if (!storage) return;
	if (typeof storage.length !== "number" || typeof storage.key !== "function") {
		return;
	}
	const prefix = slug ? buildOrgPrefix(slug) : STORAGE_PREFIX;
	try {
		const keysToRemove: string[] = [];
		for (let i = 0; i < storage.length; i++) {
			const key = storage.key(i);
			if (key?.startsWith(prefix)) keysToRemove.push(key);
		}
		for (const key of keysToRemove) {
			storage.removeItem(key);
		}
	} catch {
		// Ignore storage errors
	}
}
