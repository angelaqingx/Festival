import type {
	ChildProfileRepository,
	CustomerIntegrationRepository,
	CustomerProfileRepository,
	CustomerSessionRepository,
} from "../domains/customer-identity/index.js";

export type {
	ApplyCustomerProfileInput,
	ChildArchiveBlockers,
	CreateChildWithAgeSnapshotInput,
	CustomerAccountIntegrationRecord,
	CustomerOAuthStateRecord,
	CustomerProfileAccessAuditRecord,
	CustomerProfileFieldRecord,
	CustomerProfileSource,
	CustomerSessionRecord,
	CustomerSessionTokenReplacementInput,
	CustomerSessionTouchInput,
	CustomerStaffAccessConsentRecord,
	FestivalCustomerRecord,
	JoinedSessionCustomerIntegration,
	ListChildrenOptions,
} from "../domains/customer-identity/index.js";

export interface CustomerAccountRepository
	extends CustomerIntegrationRepository,
		CustomerSessionRepository,
		CustomerProfileRepository,
		ChildProfileRepository {}
