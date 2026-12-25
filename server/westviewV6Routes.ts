/**
 * Westview Apartments v6.1 — Express BFF Route Registration (Exact 23 Authoritative Actions)
 *
 * Extracted as a reusable registration function so both `server.ts` and the automated
 * E2E test runner execute the exact same route, validation, CSRF, and RBAC logic.
 *
 * GET (5, public):
 *   health, readiness, qr.resolve, menu.catalogue, booking.availability
 *
 * POST (18):
 *   booking.create (public, CSRF-verified, gate-controlled, idempotency required)
 *   booking.confirm, occupancy.check_in, occupancy.check_out, booking.list,
 *   occupancy.list, housekeeping.list, housekeeping.complete, admin.qr.route.list
 *   inventory.list, inventory.dashboard, inventory.move, inventory.movement.list,
 *   admin.menu.category.list, admin.menu.category.save,
 *   admin.menu.item.list, admin.menu.item.save
 *   admin.qr.route.save (super_admin only)
 *
 * No additional or invented actions are registered.
 */
import type { Application, NextFunction, Request, Response } from 'express';
import type { StaffRole, StaffUserPublic } from '../src/types/hoeos.ts';
import type { WestviewGetAction, WestviewPostAction } from '../src/types/westview.ts';
import { logBffEvent } from './safeLogger.ts';
import { generateId } from './utils.ts';
import {
  forwardGetToAppsScript,
  forwardPostToAppsScript,
  sendV6Envelope,
  validateV6GetQuery,
  validateV6PostPayload,
} from './westviewProxy.ts';

export interface V6RouteSecurityDeps {
  requireStaffAuth: (
    allowedRoles?: StaffRole[]
  ) => (req: Request, res: Response, next: NextFunction) => void;
  verifyCsrfOrigin: (req: Request) => boolean;
  getAuthenticatedUser?: (req: Request) => StaffUserPublic | null;
}

interface GetRouteConfig {
  path: string;
  action: WestviewGetAction;
  allowedQueryParams: readonly string[];
}

interface PostRouteConfig {
  path: string;
  action: WestviewPostAction;
  auth: 'public_csrf' | readonly StaffRole[];
}

export const V6_GET_ROUTES: readonly GetRouteConfig[] = [
  { path: '/api/v6/health', action: 'health', allowedQueryParams: [] },
  { path: '/api/v6/readiness', action: 'readiness', allowedQueryParams: [] },
  { path: '/api/v6/qr/resolve', action: 'qr.resolve', allowedQueryParams: ['token'] },
  {
    path: '/api/v6/menu/catalogue',
    action: 'menu.catalogue',
    allowedQueryParams: ['department', 'category', 'search'],
  },
  {
    path: '/api/v6/booking/availability',
    action: 'booking.availability',
    allowedQueryParams: ['check_in_date', 'check_out_date', 'room_id', 'adults', 'children'],
  },
];

export const V6_POST_ROUTES: readonly PostRouteConfig[] = [
  // Public, gate-controlled booking creation (CSRF + idempotency key enforced)
  { path: '/api/v6/booking/create', action: 'booking.create', auth: 'public_csrf' },

  // Front Desk & Super Admin
  {
    path: '/api/v6/booking/confirm',
    action: 'booking.confirm',
    auth: ['super_admin', 'front_desk'],
  },
  {
    path: '/api/v6/occupancy/check_in',
    action: 'occupancy.check_in',
    auth: ['super_admin', 'front_desk'],
  },
  {
    path: '/api/v6/occupancy/check_out',
    action: 'occupancy.check_out',
    auth: ['super_admin', 'front_desk'],
  },
  {
    path: '/api/v6/booking/list',
    action: 'booking.list',
    auth: ['super_admin', 'front_desk'],
  },
  {
    path: '/api/v6/occupancy/list',
    action: 'occupancy.list',
    auth: ['super_admin', 'front_desk'],
  },
  {
    path: '/api/v6/housekeeping/list',
    action: 'housekeeping.list',
    auth: ['super_admin', 'front_desk'],
  },
  {
    path: '/api/v6/housekeeping/complete',
    action: 'housekeeping.complete',
    auth: ['super_admin', 'front_desk'],
  },

  // Inventory & Menu Manager / Super Admin
  {
    path: '/api/v6/inventory/list',
    action: 'inventory.list',
    auth: ['super_admin', 'menu_manager'],
  },
  {
    path: '/api/v6/inventory/dashboard',
    action: 'inventory.dashboard',
    auth: ['super_admin', 'menu_manager'],
  },
  {
    path: '/api/v6/inventory/move',
    action: 'inventory.move',
    auth: ['super_admin', 'menu_manager'],
  },
  {
    path: '/api/v6/inventory/movement/list',
    action: 'inventory.movement.list',
    auth: ['super_admin', 'menu_manager'],
  },
  {
    path: '/api/v6/admin/menu/category/list',
    action: 'admin.menu.category.list',
    auth: ['super_admin', 'menu_manager'],
  },
  {
    path: '/api/v6/admin/menu/category/save',
    action: 'admin.menu.category.save',
    auth: ['super_admin', 'menu_manager'],
  },
  {
    path: '/api/v6/admin/menu/item/list',
    action: 'admin.menu.item.list',
    auth: ['super_admin', 'menu_manager'],
  },
  {
    path: '/api/v6/admin/menu/item/save',
    action: 'admin.menu.item.save',
    auth: ['super_admin', 'menu_manager'],
  },

  // QR Route Administration
  {
    path: '/api/v6/admin/qr/route/list',
    action: 'admin.qr.route.list',
    auth: ['super_admin', 'front_desk'],
  },
  {
    path: '/api/v6/admin/qr/route/save',
    action: 'admin.qr.route.save',
    auth: ['super_admin'],
  },
];

function extractPlainObject(body: unknown): Record<string, unknown> | null {
  if (body === undefined || body === null) return {};
  if (typeof body !== 'object' || Array.isArray(body)) return null;
  return body as Record<string, unknown>;
}

function pickQueryParams(
  query: Record<string, unknown>,
  allowed: readonly string[]
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const key of allowed) {
    const val = query[key];
    if (typeof val === 'string') {
      out[key] = val;
    } else if (Array.isArray(val) && typeof val[0] === 'string') {
      out[key] = val[0];
    }
  }
  return out;
}

export function registerWestviewV6Routes(app: Application, deps: V6RouteSecurityDeps): void {
  const { requireStaffAuth, verifyCsrfOrigin, getAuthenticatedUser } = deps;

  // BFF-01: Catch malformed JSON parser errors inside /api/v6 so Express never emits HTML 400
  app.use('/api/v6', (err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (
      err &&
      typeof err === 'object' &&
      'type' in err &&
      (err as { type?: string }).type === 'entity.parse.failed'
    ) {
      const requestId = generateId('WV6');
      const method = req.method.toUpperCase() === 'POST' ? 'POST' : 'GET';
      logBffEvent('warn', 'bff.request.invalid_json', {
        requestId,
        action: 'api.v6.notFound',
        method,
        httpStatus: 400,
        errorCode: 'INVALID_JSON',
      });
      sendV6Envelope(
        res,
        400,
        'api.v6.notFound',
        method,
        null,
        { code: 'INVALID_JSON', message: 'Request body contains malformed JSON.' },
        requestId
      );
      return;
    }
    next(err);
  });

  // Register 5 authoritative GET actions
  for (const route of V6_GET_ROUTES) {
    app.get(route.path, async (req: Request, res: Response) => {
      const requestId = generateId('WV6');
      const picked = pickQueryParams(
        (req.query ?? {}) as Record<string, unknown>,
        route.allowedQueryParams
      );
      const validationErr = validateV6GetQuery(route.action, picked);
      if (validationErr) {
        logBffEvent('warn', 'bff.validation.failed', {
          requestId,
          action: route.action,
          method: 'GET',
          httpStatus: 400,
          errorCode: validationErr.code,
        });
        sendV6Envelope(res, 400, route.action, 'GET', null, validationErr, requestId);
        return;
      }
      const result = await forwardGetToAppsScript(route.action, picked, requestId);
      sendV6Envelope(
        res,
        result.httpStatus,
        route.action,
        'GET',
        result.data,
        result.error,
        requestId
      );
    });
  }

  // Register 18 authoritative POST actions
  for (const route of V6_POST_ROUTES) {
    const allowedRoles = route.auth;
    const guardMiddleware =
      allowedRoles === 'public_csrf'
        ? (req: Request, res: Response, next: NextFunction): void => {
            if (!verifyCsrfOrigin(req)) {
              const requestId = generateId('WV6');
              logBffEvent('warn', 'bff.csrf.rejected', {
                requestId,
                action: route.action,
                method: 'POST',
                httpStatus: 403,
                errorCode: 'CSRF_REJECTED',
              });
              sendV6Envelope(
                res,
                403,
                route.action,
                'POST',
                null,
                {
                  code: 'CSRF_REJECTED',
                  message: 'Request origin verification failed.',
                },
                requestId
              );
              return;
            }
            next();
          }
        : (req: Request, res: Response, next: NextFunction): void => {
            // BFF-01: Emit exact v6 envelope & Cache-Control: no-store on all 401/403 responses
            if (getAuthenticatedUser) {
              const user = getAuthenticatedUser(req);
              if (!user) {
                const requestId = generateId('WV6');
                logBffEvent('warn', 'bff.auth.unauthorized', {
                  requestId,
                  action: route.action,
                  method: 'POST',
                  httpStatus: 401,
                  errorCode: 'UNAUTHORIZED',
                });
                sendV6Envelope(
                  res,
                  401,
                  route.action,
                  'POST',
                  null,
                  {
                    code: 'UNAUTHORIZED',
                    message: 'Staff authentication is required for this operation.',
                  },
                  requestId
                );
                return;
              }
              if (!allowedRoles.includes(user.role)) {
                const requestId = generateId('WV6');
                logBffEvent('warn', 'bff.auth.forbidden', {
                  requestId,
                  action: route.action,
                  method: 'POST',
                  httpStatus: 403,
                  errorCode: 'FORBIDDEN',
                });
                sendV6Envelope(
                  res,
                  403,
                  route.action,
                  'POST',
                  null,
                  {
                    code: 'FORBIDDEN',
                    message: 'Your staff role does not have permission to perform this action.',
                  },
                  requestId
                );
                return;
              }
              if (!verifyCsrfOrigin(req)) {
                const requestId = generateId('WV6');
                logBffEvent('warn', 'bff.csrf.rejected', {
                  requestId,
                  action: route.action,
                  method: 'POST',
                  httpStatus: 403,
                  errorCode: 'CSRF_REJECTED',
                });
                sendV6Envelope(
                  res,
                  403,
                  route.action,
                  'POST',
                  null,
                  {
                    code: 'CSRF_REJECTED',
                    message: 'Request origin verification failed.',
                  },
                  requestId
                );
                return;
              }
              (req as Request & { staffUser?: StaffUserPublic }).staffUser = user;
              next();
              return;
            }
            requireStaffAuth([...allowedRoles])(req, res, next);
          };

    app.post(route.path, guardMiddleware, async (req: Request, res: Response) => {
      const requestId = generateId('WV6');
      const payload = extractPlainObject(req.body);
      if (!payload) {
        sendV6Envelope(
          res,
          400,
          route.action,
          'POST',
          null,
          {
            code: 'INVALID_PAYLOAD',
            message: 'Request body must be a JSON object.',
          },
          requestId
        );
        return;
      }
      // Strip any client-supplied api_key or action fields before forwarding
      const sanitized: Record<string, unknown> = { ...payload };
      delete sanitized.api_key;
      delete sanitized.action;

      const validationErr = validateV6PostPayload(route.action, sanitized);
      if (validationErr) {
        logBffEvent('warn', 'bff.validation.failed', {
          requestId,
          action: route.action,
          method: 'POST',
          httpStatus: 400,
          errorCode: validationErr.code,
        });
        sendV6Envelope(res, 400, route.action, 'POST', null, validationErr, requestId);
        return;
      }
      const result = await forwardPostToAppsScript(route.action, sanitized, requestId);
      sendV6Envelope(
        res,
        result.httpStatus,
        route.action,
        'POST',
        result.data,
        result.error,
        requestId
      );
    });
  }

  // BFF-02: Explicitly reject any unknown /api/v6/* route with api.v6.notFound
  app.use('/api/v6', (req: Request, res: Response) => {
    const requestId = generateId('WV6');
    const method = req.method.toUpperCase() === 'POST' ? 'POST' : 'GET';
    logBffEvent('warn', 'bff.route.not_found', {
      requestId,
      action: 'api.v6.notFound',
      method,
      httpStatus: 404,
      errorCode: 'UNKNOWN_V6_ACTION',
    });
    sendV6Envelope(
      res,
      404,
      'api.v6.notFound',
      method,
      null,
      {
        code: 'UNKNOWN_V6_ACTION',
        message: 'The requested v6.1 endpoint is not part of the authoritative backend contract.',
      },
      requestId
    );
  });
}
