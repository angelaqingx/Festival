import {
	CreateEnsembleDraftInputSchema,
	DiscardDraftClassRegistrationBodySchema,
	JoinEnsembleByCodeInputSchema,
	UpdateEnsembleDraftInputSchema,
} from "@festival/common";
import { type Context, Hono } from "hono";
import { getCookie } from "hono/cookie";
import { type ApiVariables, toJsonError } from "../../auth/tenant-context.js";
import {
	CUSTOMER_SESSION_COOKIE,
	type CustomerAccountService,
} from "../../customer/customer-account-service.js";
import type { EnsembleRegistrationService } from "../../domains/ensemble-registration/index.js";
import { AppError } from "../../errors/app-error.js";
import { assertNoBearerPrincipal } from "../customer-auth/customer-auth.routes.js";
import { resolveRequestOrigin } from "../shared/csrf-guard.js";
import {
	type CoLocatedRouteSecurity,
	defineRouteSecurity,
} from "../shared/route-security-metadata.js";
import {
	jsonValidator,
	preValidationGuard,
} from "../shared/schema-validator.js";

type CustomerEnv = { Variables: Partial<ApiVariables> };

const ENS_BASE = "/festivals/:festivalShortName/ensembles";

const ensembleRoute = (
	method: "GET" | "POST" | "PATCH" | "DELETE",
	path: string,
	csrfRequired: boolean,
): CoLocatedRouteSecurity =>
	defineRouteSecurity({
		method,
		path,
		authenticationClass: "customer",
		csrfRequired,
		browserAllowed: true,
	});

export const CUSTOMER_ENSEMBLE_ROUTE_SECURITY = [
	ensembleRoute("GET", ENS_BASE, false),
	ensembleRoute("GET", `${ENS_BASE}/:registrationId`, false),
	ensembleRoute("POST", ENS_BASE, true),
	ensembleRoute("POST", `${ENS_BASE}/join`, true),
	ensembleRoute("PATCH", `${ENS_BASE}/:registrationId`, true),
	ensembleRoute("POST", `${ENS_BASE}/:registrationId/waitlist`, true),
	ensembleRoute("POST", `${ENS_BASE}/:registrationId/discard`, true),
	ensembleRoute(
		"DELETE",
		`${ENS_BASE}/:registrationId/members/:memberId`,
		true,
	),
] as const satisfies readonly CoLocatedRouteSecurity[];

export interface CustomerEnsembleRoutesOptions {
	customerAccountService?: CustomerAccountService;
	ensembleRegistrationService?: EnsembleRegistrationService;
}

interface CustomerEnsembleContext {
	accountService: CustomerAccountService;
	ensembleService: EnsembleRegistrationService;
	session: { organizationId: string; customerId: string };
	festivalShortName: string;
}

const mutationCtxCache = new WeakMap<Request, CustomerEnsembleContext>();

function requireServices(options: CustomerEnsembleRoutesOptions) {
	if (!options.customerAccountService) {
		throw new AppError("Customer Account is unavailable.", 503);
	}
	if (!options.ensembleRegistrationService) {
		throw new AppError("Ensemble registration service is unavailable.", 503);
	}
	return {
		accountService: options.customerAccountService,
		ensembleService: options.ensembleRegistrationService,
	};
}

function requireSlugAndFestival(c: Context<CustomerEnv>) {
	const slug = c.req.param("slug");
	const festivalShortName = c.req.param("festivalShortName");
	if (!slug || !festivalShortName) {
		throw new AppError(
			"Organization slug and festival short name are required.",
			400,
		);
	}
	return { slug, festivalShortName };
}

async function resolveReadContext(
	c: Context<CustomerEnv>,
	options: CustomerEnsembleRoutesOptions,
): Promise<CustomerEnsembleContext> {
	assertNoBearerPrincipal(c.req.header("Authorization"));
	const { accountService, ensembleService } = requireServices(options);
	const { slug, festivalShortName } = requireSlugAndFestival(c);
	const session = await accountService.customerReadAccess(
		slug,
		getCookie(c, CUSTOMER_SESSION_COOKIE),
	);
	return { accountService, ensembleService, session, festivalShortName };
}

async function resolveMutationContext(
	c: Context<CustomerEnv>,
	options: CustomerEnsembleRoutesOptions,
): Promise<CustomerEnsembleContext> {
	const cached = mutationCtxCache.get(c.req.raw);
	if (cached) return cached;
	assertNoBearerPrincipal(c.req.header("Authorization"));
	const { accountService, ensembleService } = requireServices(options);
	const { slug, festivalShortName } = requireSlugAndFestival(c);
	const session = await accountService.customerSession(
		slug,
		getCookie(c, CUSTOMER_SESSION_COOKIE),
		c.req.header("X-CSRF-Token"),
		resolveRequestOrigin(c),
	);
	const ctx = { accountService, ensembleService, session, festivalShortName };
	mutationCtxCache.set(c.req.raw, ctx);
	return ctx;
}

export function buildCustomerEnsembleRoutes(
	options: CustomerEnsembleRoutesOptions,
) {
	const guardMutation = preValidationGuard<CustomerEnv>(async (c) => {
		await resolveMutationContext(c, options);
	});

	return new Hono<CustomerEnv>()
		.get(ENS_BASE, async (c) => {
			c.header("Cache-Control", "no-store");
			try {
				const ctx = await resolveReadContext(c, options);
				const ensembles = await ctx.ensembleService.listCustomerEnsembles({
					organizationId: ctx.session.organizationId,
					festivalShortName: ctx.festivalShortName,
					customerId: ctx.session.customerId,
				});
				return c.json({ ensembles });
			} catch (error) {
				return toJsonError(c, error);
			}
		})
		.get(`${ENS_BASE}/:registrationId`, async (c) => {
			c.header("Cache-Control", "no-store");
			try {
				const ctx = await resolveReadContext(c, options);
				const ensemble = await ctx.ensembleService.getCustomerEnsemble({
					organizationId: ctx.session.organizationId,
					festivalShortName: ctx.festivalShortName,
					customerId: ctx.session.customerId,
					registrationId: c.req.param("registrationId") ?? "",
				});
				return c.json({ ensemble });
			} catch (error) {
				return toJsonError(c, error);
			}
		})
		.post(
			ENS_BASE,
			guardMutation,
			jsonValidator(CreateEnsembleDraftInputSchema, {
				invalidJsonMessage: "Invalid ensemble draft request.",
			}),
			async (c) => {
				c.header("Cache-Control", "no-store");
				try {
					const ctx = await resolveMutationContext(c, options);
					const body = c.req.valid("json");
					const ensemble = await ctx.ensembleService.createEnsembleDraft({
						...body,
						organizationId: ctx.session.organizationId,
						festivalShortName: ctx.festivalShortName,
						customerId: ctx.session.customerId,
					});
					return c.json({ ensemble }, 201);
				} catch (error) {
					return toJsonError(c, error);
				}
			},
		)
		.post(
			`${ENS_BASE}/join`,
			guardMutation,
			jsonValidator(JoinEnsembleByCodeInputSchema, {
				invalidJsonMessage: "Invalid ensemble join request.",
			}),
			async (c) => {
				c.header("Cache-Control", "no-store");
				try {
					const ctx = await resolveMutationContext(c, options);
					const body = c.req.valid("json");
					const ensemble = await ctx.ensembleService.joinEnsembleByCode({
						...body,
						organizationId: ctx.session.organizationId,
						festivalShortName: ctx.festivalShortName,
						customerId: ctx.session.customerId,
					});
					return c.json({ ensemble });
				} catch (error) {
					return toJsonError(c, error);
				}
			},
		)
		.patch(
			`${ENS_BASE}/:registrationId`,
			guardMutation,
			jsonValidator(UpdateEnsembleDraftInputSchema, {
				invalidJsonMessage: "Invalid ensemble update request.",
			}),
			async (c) => {
				c.header("Cache-Control", "no-store");
				try {
					const ctx = await resolveMutationContext(c, options);
					const body = c.req.valid("json");
					const ensemble = await ctx.ensembleService.updateEnsembleDraft({
						...body,
						organizationId: ctx.session.organizationId,
						festivalShortName: ctx.festivalShortName,
						customerId: ctx.session.customerId,
						registrationId: c.req.param("registrationId") ?? "",
					});
					return c.json({ ensemble });
				} catch (error) {
					return toJsonError(c, error);
				}
			},
		)
		.post(`${ENS_BASE}/:registrationId/waitlist`, guardMutation, async (c) => {
			c.header("Cache-Control", "no-store");
			try {
				const ctx = await resolveMutationContext(c, options);
				const ensemble =
					await ctx.ensembleService.submitEnsembleDraftToWaitlist({
						organizationId: ctx.session.organizationId,
						festivalShortName: ctx.festivalShortName,
						customerId: ctx.session.customerId,
						registrationId: c.req.param("registrationId") ?? "",
					});
				return c.json({ ensemble });
			} catch (error) {
				return toJsonError(c, error);
			}
		})
		.post(
			`${ENS_BASE}/:registrationId/discard`,
			guardMutation,
			jsonValidator(DiscardDraftClassRegistrationBodySchema, {
				allowEmptyJsonObject: true,
			}),
			async (c) => {
				c.header("Cache-Control", "no-store");
				try {
					const ctx = await resolveMutationContext(c, options);
					const body = c.req.valid("json");
					const ensemble = await ctx.ensembleService.discardEnsembleDraft({
						organizationId: ctx.session.organizationId,
						festivalShortName: ctx.festivalShortName,
						customerId: ctx.session.customerId,
						registrationId: c.req.param("registrationId") ?? "",
						reason: typeof body.reason === "string" ? body.reason : null,
					});
					return c.json({ ensemble });
				} catch (error) {
					return toJsonError(c, error);
				}
			},
		)
		.delete(
			`${ENS_BASE}/:registrationId/members/:memberId`,
			guardMutation,
			async (c) => {
				c.header("Cache-Control", "no-store");
				try {
					const ctx = await resolveMutationContext(c, options);
					const ensemble = await ctx.ensembleService.removeEnsembleMember({
						organizationId: ctx.session.organizationId,
						festivalShortName: ctx.festivalShortName,
						registrationId: c.req.param("registrationId") ?? "",
						memberId: c.req.param("memberId") ?? "",
						actorType: "parent",
						actorId: ctx.session.customerId,
					});
					return c.json({ ensemble });
				} catch (error) {
					return toJsonError(c, error);
				}
			},
		);
}
