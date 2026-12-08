import { Hono } from "hono";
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
import type { CustomerAccountService } from "../../customer/customer-account-service.js";
import { AppError } from "../../errors/app-error.js";
import type { OrganizationRepository } from "../../repo/organization-repository.js";
import {
	type CoLocatedRouteSecurity,
	defineRouteSecurity,
} from "../shared/route-security-metadata.js";

export const ADMIN_CUSTOMER_CHILDREN_ROUTE_SECURITY = [
	defineRouteSecurity({
		method: "GET",
		path: "/organizations/:slug/admin/customers/:customerId/children",
		authenticationClass: "admin",
		csrfRequired: false,
		browserAllowed: true,
	}),
	defineRouteSecurity({
		method: "POST",
		path: "/organizations/:slug/admin/customers/:customerId/children/:childId/archive",
		authenticationClass: "admin",
		csrfRequired: false,
		browserAllowed: true,
	}),
	defineRouteSecurity({
		method: "POST",
		path: "/organizations/:slug/admin/customers/:customerId/children/:childId/unarchive",
		authenticationClass: "admin",
		csrfRequired: false,
		browserAllowed: true,
	}),
] as const satisfies readonly CoLocatedRouteSecurity[];

export interface AdminCustomerChildrenRoutesOptions {
	authVerifier: AuthVerifier;
	repository: OrganizationRepository;
	customerAccountService?: CustomerAccountService;
}

function requireCustomerAccountService(
	service: CustomerAccountService | undefined,
): CustomerAccountService {
	if (!service) {
		throw new AppError("Customer Account integration is not configured.", 503);
	}
	return service;
}

export function buildAdminCustomerChildrenRoutes(
	options: AdminCustomerChildrenRoutesOptions,
) {
	const { authVerifier, repository, customerAccountService } = options;
	const admin = [
		requireAuth(authVerifier),
		requireTenant(repository),
		requireTenantRole(["Admin"]),
	] as const;

	return new Hono<{ Variables: Partial<ApiVariables> }>()
		.get(
			"/organizations/:slug/admin/customers/:customerId/children",
			...admin,
			async (c) => {
				try {
					const accountService = requireCustomerAccountService(
						customerAccountService,
					);
					return c.json(
						await accountService.listAdminCustomerChildren(
							getRequiredTenant(c).organization.id,
							c.req.param("customerId"),
							getRequiredIdentity(c).uid,
						),
					);
				} catch (error) {
					return toJsonError(c, error);
				}
			},
		)
		.post(
			"/organizations/:slug/admin/customers/:customerId/children/:childId/archive",
			...admin,
			async (c) => {
				try {
					const accountService = requireCustomerAccountService(
						customerAccountService,
					);
					return c.json(
						await accountService.archiveAdminCustomerChild(
							getRequiredTenant(c).organization.id,
							c.req.param("customerId"),
							c.req.param("childId"),
							getRequiredIdentity(c).uid,
						),
					);
				} catch (error) {
					return toJsonError(c, error);
				}
			},
		)
		.post(
			"/organizations/:slug/admin/customers/:customerId/children/:childId/unarchive",
			...admin,
			async (c) => {
				try {
					const accountService = requireCustomerAccountService(
						customerAccountService,
					);
					return c.json(
						await accountService.unarchiveAdminCustomerChild(
							getRequiredTenant(c).organization.id,
							c.req.param("customerId"),
							c.req.param("childId"),
							getRequiredIdentity(c).uid,
						),
					);
				} catch (error) {
					return toJsonError(c, error);
				}
			},
		);
}

export type AdminCustomerChildrenRoutesType = ReturnType<
	typeof buildAdminCustomerChildrenRoutes
>;
