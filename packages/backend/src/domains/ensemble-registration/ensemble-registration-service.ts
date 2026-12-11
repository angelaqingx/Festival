import type {
	AdminEnsembleReportEntryDto,
	AdminEnsembleReportResponseDto,
	ClassRegistrationActorType,
	CreateEnsembleDraftInput,
	EnsembleCustomerViewDto,
	EnsembleOwnerCustomerViewDto,
	JoinEnsembleByCodeInput,
	UpdateEnsembleDraftInput,
} from "@festival/common";
import { EnsembleJoinRateLimiter } from "./ensemble-join-rate-limiter.js";
import {
	createEnsembleDraftOp,
	type DraftOpsDeps,
	updateEnsembleDraftOp,
} from "./ensemble-registration-draft-ops.js";
import {
	discardEnsembleDraftOp,
	submitEnsembleDraftToWaitlistOp,
} from "./ensemble-registration-lifecycle-ops.js";
import {
	joinEnsembleByCodeOp,
	removeEnsembleMemberAsAdminOp,
	removeEnsembleMemberOp,
} from "./ensemble-registration-membership-ops.js";
import {
	getCustomerEnsembleOp,
	listAdminEnsembleReportOp,
	listCustomerEnsemblesOp,
} from "./ensemble-registration-queries.js";
import type {
	EnsembleCheckoutPort,
	EnsembleClassRegistrationPort,
	EnsembleCustomerPort,
	EnsembleOrganizationCatalogPort,
	EnsembleRepertoirePort,
} from "./ensemble-registration-service-ports.js";
import type { EnsembleRegistrationRepository } from "./types.js";

export interface EnsembleRegistrationServiceDeps {
	ensembles: EnsembleRegistrationRepository;
	classRegistrations: EnsembleClassRegistrationPort;
	organizations: EnsembleOrganizationCatalogPort;
	customers: EnsembleCustomerPort;
	checkout?: EnsembleCheckoutPort;
	repertoire?: EnsembleRepertoirePort;
	joinRateLimiter?: EnsembleJoinRateLimiter;
	now?: () => Date;
}

export class EnsembleRegistrationService {
	private readonly joinRateLimiter: EnsembleJoinRateLimiter;
	private readonly now: () => Date;

	constructor(private readonly deps: EnsembleRegistrationServiceDeps) {
		this.joinRateLimiter =
			deps.joinRateLimiter ?? new EnsembleJoinRateLimiter();
		this.now = deps.now ?? (() => new Date());
	}

	private opsDeps(): DraftOpsDeps {
		return {
			ensembles: this.deps.ensembles,
			classRegistrations: this.deps.classRegistrations,
			organizations: this.deps.organizations,
			customers: this.deps.customers,
			checkout: this.deps.checkout,
			repertoire: this.deps.repertoire,
			now: this.now,
		};
	}

	createEnsembleDraft(
		input: CreateEnsembleDraftInput & {
			organizationId: string;
			festivalShortName: string;
			customerId: string;
		},
	): Promise<EnsembleOwnerCustomerViewDto> {
		return createEnsembleDraftOp(this.opsDeps(), input);
	}

	joinEnsembleByCode(
		input: JoinEnsembleByCodeInput & {
			organizationId: string;
			festivalShortName: string;
			customerId: string;
		},
	): Promise<EnsembleCustomerViewDto> {
		return joinEnsembleByCodeOp(
			{ ...this.opsDeps(), joinRateLimiter: this.joinRateLimiter },
			input,
		);
	}

	updateEnsembleDraft(
		input: UpdateEnsembleDraftInput & {
			organizationId: string;
			festivalShortName: string;
			customerId: string;
			registrationId: string;
		},
	): Promise<EnsembleOwnerCustomerViewDto> {
		return updateEnsembleDraftOp(this.opsDeps(), input);
	}

	removeEnsembleMember(input: {
		organizationId: string;
		festivalShortName: string;
		registrationId: string;
		memberId: string;
		actorType: ClassRegistrationActorType;
		actorId: string;
	}): Promise<EnsembleCustomerViewDto> {
		return removeEnsembleMemberOp(this.opsDeps(), input);
	}

	removeEnsembleMemberAsAdmin(input: {
		organizationId: string;
		festivalShortName: string;
		registrationId: string;
		memberId: string;
		adminActorId: string;
	}): Promise<AdminEnsembleReportEntryDto> {
		return removeEnsembleMemberAsAdminOp(this.opsDeps(), input);
	}

	submitEnsembleDraftToWaitlist(input: {
		organizationId: string;
		festivalShortName: string;
		customerId: string;
		registrationId: string;
	}): Promise<EnsembleOwnerCustomerViewDto> {
		return submitEnsembleDraftToWaitlistOp(this.opsDeps(), input);
	}

	discardEnsembleDraft(input: {
		organizationId: string;
		festivalShortName: string;
		customerId: string;
		registrationId: string;
		reason?: string | null;
	}): Promise<EnsembleOwnerCustomerViewDto> {
		return discardEnsembleDraftOp(this.opsDeps(), input);
	}

	listCustomerEnsembles(input: {
		organizationId: string;
		festivalShortName: string;
		customerId: string;
	}): Promise<EnsembleCustomerViewDto[]> {
		return listCustomerEnsemblesOp(this.opsDeps(), input);
	}

	getCustomerEnsemble(input: {
		organizationId: string;
		festivalShortName: string;
		customerId: string;
		registrationId: string;
	}): Promise<EnsembleCustomerViewDto> {
		return getCustomerEnsembleOp(this.opsDeps(), input);
	}

	listAdminEnsembleReport(input: {
		organizationId: string;
		festivalShortName: string;
	}): Promise<AdminEnsembleReportResponseDto> {
		return listAdminEnsembleReportOp(this.opsDeps(), input);
	}
}
