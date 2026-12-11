import type {
	AccompanistMembershipGrant,
	CanonicalWork,
	ClassRegistrationActorType,
	ClassRegistrationRecord,
	ClassRegistrationSnapshot,
	EntitlementGrantSnapshot,
	FestivalChildAgeSnapshot,
	FestivalChildRecord,
	FestivalClassConfiguration,
	FestivalRecord,
	OrganizationDivision,
	OrganizationRecord,
	RegistrationCatalogValue,
	RepertoirePiece,
} from "@festival/common";
import type { FestivalCustomerRecord } from "../customer-identity/index.js";

export interface EnsembleActor {
	actorType: ClassRegistrationActorType;
	actorId: string;
}

export interface EnsembleRegistrationDetailsData {
	teacherMembershipId: string;
	accompanistMembershipId: string | null;
	repertoireJson: RepertoirePiece[];
	registrationSnapshot?: ClassRegistrationSnapshot | null;
}

export interface EnsembleClassRegistrationPort {
	findById(
		organizationId: string,
		registrationId: string,
	): Promise<ClassRegistrationRecord | null>;
	findDetailsByRegistrationId(
		organizationId: string,
		registrationId: string,
	): Promise<{
		teacherMembershipId: string;
		accompanistMembershipId: string | null;
		repertoireJson: RepertoirePiece[];
		registrationSnapshot: ClassRegistrationSnapshot | null;
	} | null>;
	createDraft(input: {
		organizationId: string;
		festivalId: string;
		festivalClassId: string;
		parentCustomerId: string;
		childId: string;
		actor: EnsembleActor;
		details?: EnsembleRegistrationDetailsData;
	}): Promise<{ registration: ClassRegistrationRecord }>;
	changeDraftClass(input: {
		organizationId: string;
		registrationId: string;
		newFestivalClassId: string;
		actor: EnsembleActor;
	}): Promise<{ registration: ClassRegistrationRecord }>;
	updateDraftDetails(input: {
		organizationId: string;
		registrationId: string;
		actor: EnsembleActor;
		details: EnsembleRegistrationDetailsData;
	}): Promise<unknown>;
	submitDraftToWaitlist(input: {
		organizationId: string;
		registrationId: string;
		actor: EnsembleActor;
		details?: EnsembleRegistrationDetailsData;
	}): Promise<{ registration: ClassRegistrationRecord }>;
	discardDraft(input: {
		organizationId: string;
		registrationId: string;
		actor: EnsembleActor;
		reason?: string | null;
	}): Promise<{ registration: ClassRegistrationRecord }>;
}

export type EnsembleBlockingCheckoutState =
	| "none"
	| "open_checkout"
	| "needs_review_or_paid";

export interface EnsembleCheckoutPort {
	hasBlockingCheckoutForRegistration?(
		organizationId: string,
		registrationId: string,
		checkoutIntentId: string | null,
	): Promise<boolean> | boolean;
	getBlockingCheckoutStateForRegistration?(
		organizationId: string,
		registrationId: string,
		checkoutIntentId: string | null,
	): Promise<EnsembleBlockingCheckoutState> | EnsembleBlockingCheckoutState;
}

export interface EnsembleOrganizationCatalogPort {
	findOrganizationById?(id: string): Promise<OrganizationRecord | null>;
	findFestivalByShortName(
		organizationId: string,
		shortName: string,
	): Promise<FestivalRecord | null>;
	findFestivalClassConfigurationById(
		organizationId: string,
		festivalId: string,
		classId: string,
	): Promise<FestivalClassConfiguration | null>;
	listFestivalClassConfigurations(
		organizationId: string,
		festivalId: string,
		activeOnly?: boolean,
	): Promise<FestivalClassConfiguration[]>;
	listDivisions(
		organizationId: string,
		activeOnly?: boolean,
	): Promise<OrganizationDivision[]>;
	listRegistrationCatalogValues(
		organizationId: string,
		kind: "class_subtype" | "instrument" | "classification",
		activeOnly?: boolean,
	): Promise<RegistrationCatalogValue[]>;
	listEntitlementGrantSnapshots(
		organizationId: string,
		customerId?: string,
	): Promise<EntitlementGrantSnapshot[]>;
	findActiveTeacherEntitlementGrant?(input: {
		organizationId: string;
		customerId: string;
		divisionId: string;
	}): Promise<EntitlementGrantSnapshot | null>;
	listAccompanistMembershipGrants(input: {
		organizationId: string;
		customerId?: string;
		currentOnly?: boolean;
	}): Promise<AccompanistMembershipGrant[]>;
	findMembershipCustomerContacts?(
		organizationId: string,
		customerIds: string[],
	): Promise<
		Map<string, { customerId: string; name?: string; email?: string }>
	>;
}

export interface EnsembleCustomerPort {
	getCustomer(
		organizationId: string,
		customerId: string,
	): Promise<FestivalCustomerRecord | null>;
	findChild(
		organizationId: string,
		parentCustomerId: string,
		childId: string,
	): Promise<FestivalChildRecord | null>;
	findActiveChildAgeSnapshot(
		organizationId: string,
		childId: string,
	): Promise<FestivalChildAgeSnapshot | null>;
}

export interface EnsembleRepertoirePort {
	getCatalogWorkById(
		organizationId: string,
		workId: string,
	): Promise<CanonicalWork | null>;
}
