import { type Context, Hono } from "hono";
import {
	type ApiVariables,
	getRequiredIdentity,
	getRequiredTenant,
	requireAuth,
	requireTenant,
	requireTenantRole,
	toJsonError,
} from "../../auth/tenant-context.js";
import type { AuthVerifier } from "../../auth/types.js";
import type { EnsembleRegistrationService } from "../../domains/ensemble-registration/index.js";
import { AppError } from "../../errors/app-error.js";
import type { OrganizationService } from "../../services/organization-service.js";
import {
	type CoLocatedRouteSecurity,
	defineRouteSecurity,
} from "../shared/route-security-metadata.js";

type AdminEnv = { Variables: Partial<ApiVariables> };

export interface AdminEnsembleRoutesOptions {
	organizationService: OrganizationService;
	authVerifier: AuthVerifier;
	ensembleRegistrationService?: EnsembleRegistrationService;
}

const REPORT_PATH =
	"/organizations/:slug/festivals/:festivalShortName/admin/ensembles";
const MEMBER_PATH = `${REPORT_PATH}/:registrationId/members/:memberId`;

export const ADMIN_ENSEMBLE_ROUTE_SECURITY = [
	defineRouteSecurity({
		method: "GET",
		path: REPORT_PATH,
		authenticationClass: "admin",
		csrfRequired: false,
		browserAllowed: true,
	}),
	defineRouteSecurity({
		method: "DELETE",
		path: MEMBER_PATH,
		authenticationClass: "admin",
		csrfRequired: false,
		browserAllowed: true,
	}),
] as const satisfies readonly CoLocatedRouteSecurity[];

function requireEnsembleService(
	service: EnsembleRegistrationService | undefined,
): EnsembleRegistrationService {
	if (!service) {
		throw new AppError("Ensemble registration service is unavailable.", 503);
	}
	return service;
}

async function handleGetAdminEnsembleReport(
	c: Context<AdminEnv>,
	options: AdminEnsembleRoutesOptions,
) {
	c.header("Cache-Control", "no-store");
	try {
		const tenant = getRequiredTenant(c);
		const festivalShortName = c.req.param("festivalShortName");
		if (!festivalShortName) {
			throw new AppError("Festival short name is required.", 400);
		}
		const service = requireEnsembleService(options.ensembleRegistrationService);
		return c.json(
			await service.listAdminEnsembleReport({
				organizationId: tenant.organization.id,
				festivalShortName,
			}),
		);
	} catch (error) {
		return toJsonError(c, error);
	}
}

async function handleAdminRemoveEnsembleMember(
	c: Context<AdminEnv>,
	options: AdminEnsembleRoutesOptions,
) {
	c.header("Cache-Control", "no-store");
	try {
		const tenant = getRequiredTenant(c);
		const identity = getRequiredIdentity(c);
		const festivalShortName = c.req.param("festivalShortName");
		const registrationId = c.req.param("registrationId");
		const memberId = c.req.param("memberId");
		if (!festivalShortName || !registrationId || !memberId) {
			throw new AppError(
				"Festival short name, registration ID, and member ID are required.",
				400,
			);
		}
		const service = requireEnsembleService(options.ensembleRegistrationService);
		const entry = await service.removeEnsembleMemberAsAdmin({
			organizationId: tenant.organization.id,
			festivalShortName,
			registrationId,
			memberId,
			adminActorId: identity.uid,
		});
		return c.json({ entry });
	} catch (error) {
		return toJsonError(c, error);
	}
}

export function buildAdminEnsembleRoutes(options: AdminEnsembleRoutesOptions) {
	const auth = requireAuth(options.authVerifier);
	const tenant = requireTenant(options.organizationService.repository);
	const admin = requireTenantRole(["Admin"]);

	return new Hono<AdminEnv>()
		.get(REPORT_PATH, auth, tenant, admin, (c) =>
			handleGetAdminEnsembleReport(c, options),
		)
		.delete(MEMBER_PATH, auth, tenant, admin, (c) =>
			handleAdminRemoveEnsembleMember(c, options),
		);
}
