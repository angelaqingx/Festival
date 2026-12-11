import type {
	AdminEnsembleOwnerContactDto,
	AdminEnsembleReportEntryDto,
	AdminEnsembleReportResponseDto,
	CreateEnsembleDraftInput,
	EnsembleBracketEvaluation,
	EnsembleCustomerViewDto,
	EnsembleEligibilityBlocker,
	EnsembleHouseholdMemberDto,
	EnsembleOwnerCustomerViewDto,
	EnsembleParticipantCustomerViewDto,
	EnsembleRosterMemberDto,
	JoinEnsembleByCodeInput,
	UpdateEnsembleDraftInput,
} from "@festival/common";
import {
	apiPrefix,
	createRpcFetch,
	resolveAuthToken,
	rpcCall,
} from "./client.js";

export type {
	AdminEnsembleOwnerContactDto,
	AdminEnsembleReportEntryDto,
	AdminEnsembleReportResponseDto,
	CreateEnsembleDraftInput,
	EnsembleBracketEvaluation,
	EnsembleCustomerViewDto,
	EnsembleEligibilityBlocker,
	EnsembleHouseholdMemberDto,
	EnsembleOwnerCustomerViewDto,
	EnsembleParticipantCustomerViewDto,
	EnsembleRosterMemberDto,
	JoinEnsembleByCodeInput,
	UpdateEnsembleDraftInput,
};

const enc = encodeURIComponent;

function customerEnsembleBase(slug: string, festivalShortName: string): string {
	return `${apiPrefix(false)}/organizations/${enc(slug)}/customer/festivals/${enc(festivalShortName)}/ensembles`;
}

function adminEnsembleBase(slug: string, festivalShortName: string): string {
	return `${apiPrefix(true)}/organizations/${enc(slug)}/festivals/${enc(festivalShortName)}/admin/ensembles`;
}

function customerRequest<T>(
	path: string,
	method: "GET" | "POST" | "PATCH" | "DELETE",
	options?: { csrfToken?: string; body?: unknown },
): Promise<T> {
	const fetchFn = createRpcFetch(
		options?.csrfToken
			? { extraHeaders: { "X-CSRF-Token": options.csrfToken } }
			: undefined,
	);
	return rpcCall<T>(
		fetchFn(path, {
			method,
			...(options?.body !== undefined
				? { body: JSON.stringify(options.body) }
				: {}),
		}),
		path,
	);
}

async function adminRequest<T>(
	idToken: string | null | undefined,
	path: string,
	method: "GET" | "DELETE",
): Promise<T> {
	const token = await resolveAuthToken(idToken);
	const fetchFn = createRpcFetch({ idToken: token });
	return rpcCall<T>(fetchFn(path, { method }), path);
}

export function listCustomerEnsembles(
	slug: string,
	festivalShortName: string,
): Promise<{ ensembles: EnsembleCustomerViewDto[] }> {
	return customerRequest(customerEnsembleBase(slug, festivalShortName), "GET");
}

export function getCustomerEnsemble(
	slug: string,
	festivalShortName: string,
	registrationId: string,
): Promise<{ ensemble: EnsembleCustomerViewDto }> {
	return customerRequest(
		`${customerEnsembleBase(slug, festivalShortName)}/${enc(registrationId)}`,
		"GET",
	);
}

export function createEnsembleDraft(
	slug: string,
	festivalShortName: string,
	csrfToken: string,
	input: CreateEnsembleDraftInput,
): Promise<{ ensemble: EnsembleCustomerViewDto }> {
	return customerRequest(
		customerEnsembleBase(slug, festivalShortName),
		"POST",
		{ csrfToken, body: input },
	);
}

export function joinEnsembleByCode(
	slug: string,
	festivalShortName: string,
	csrfToken: string,
	input: JoinEnsembleByCodeInput,
): Promise<{ ensemble: EnsembleCustomerViewDto }> {
	return customerRequest(
		`${customerEnsembleBase(slug, festivalShortName)}/join`,
		"POST",
		{ csrfToken, body: input },
	);
}

export function updateEnsembleDraft(
	slug: string,
	festivalShortName: string,
	registrationId: string,
	csrfToken: string,
	input: UpdateEnsembleDraftInput,
): Promise<{ ensemble: EnsembleCustomerViewDto }> {
	return customerRequest(
		`${customerEnsembleBase(slug, festivalShortName)}/${enc(registrationId)}`,
		"PATCH",
		{ csrfToken, body: input },
	);
}

export function submitEnsembleWaitlist(
	slug: string,
	festivalShortName: string,
	registrationId: string,
	csrfToken: string,
): Promise<{ ensemble: EnsembleCustomerViewDto }> {
	return customerRequest(
		`${customerEnsembleBase(slug, festivalShortName)}/${enc(registrationId)}/waitlist`,
		"POST",
		{ csrfToken, body: {} },
	);
}

export function discardEnsembleDraft(
	slug: string,
	festivalShortName: string,
	registrationId: string,
	csrfToken: string,
	reason?: string | null,
): Promise<{ ensemble: EnsembleCustomerViewDto }> {
	return customerRequest(
		`${customerEnsembleBase(slug, festivalShortName)}/${enc(registrationId)}/discard`,
		"POST",
		{ csrfToken, body: reason ? { reason } : {} },
	);
}

export function removeEnsembleMember(
	slug: string,
	festivalShortName: string,
	registrationId: string,
	memberId: string,
	csrfToken: string,
): Promise<{ ensemble: EnsembleCustomerViewDto }> {
	return customerRequest(
		`${customerEnsembleBase(slug, festivalShortName)}/${enc(registrationId)}/members/${enc(memberId)}`,
		"DELETE",
		{ csrfToken },
	);
}

export function listAdminEnsembles(
	idToken: string | null | undefined,
	slug: string,
	festivalShortName: string,
): Promise<AdminEnsembleReportResponseDto> {
	return adminRequest(
		idToken,
		adminEnsembleBase(slug, festivalShortName),
		"GET",
	);
}

export function removeAdminEnsembleMember(
	idToken: string | null | undefined,
	slug: string,
	festivalShortName: string,
	registrationId: string,
	memberId: string,
): Promise<{ entry: AdminEnsembleReportEntryDto }> {
	return adminRequest(
		idToken,
		`${adminEnsembleBase(slug, festivalShortName)}/${enc(registrationId)}/members/${enc(memberId)}`,
		"DELETE",
	);
}
