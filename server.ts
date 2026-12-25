/**
 * HOEOS Plane 2: Backend for Frontend (BFF)
 * Westview Luxury Apartments — Express + Vite Middleware Entry Point
 *
 * Security & Integrity Safeguards:
 * - Strict separation between public read-only endpoints and authenticated staff mutations.
 * - Signed HMAC-SHA256 HttpOnly session cookies (Secure; SameSite=None; Partitioned on HTTPS/proxy).
 * - Origin / X-Requested-With verification on cookie-authenticated mutations.
 * - Server-side scrypt password hashing + timingSafeEqual verification.
 * - Process.env.ADMIN_PASSCODE override + locked one-time first-run bootstrap setup.
 * - Path traversal confinement on /uploads/:filename.
 */
import cookieParser from 'cookie-parser';
import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import QRCode from 'qrcode';
import { createServer as createViteServer } from 'vite';
import {
  adminGetQrById,
  adminGetScanTelemetry,
  adminListQrManifest,
  adminRotateQrToken,
  adminSetQrStatus,
  adminUpdateApartment,
  getPublicApartmentByQrId,
  listPublicApartments,
  resolveQrToken,
} from './server/engine01Qr.ts';
import {
  adminArchiveCategory,
  adminArchiveMenuItem,
  adminCreateCategory,
  adminCreateDepartment,
  adminCreateMenuItem,
  adminGetAuditLogs,
  adminGetOverview,
  adminListCategories,
  adminListDepartments,
  adminListMenuItems,
  adminUpdateCategory,
  adminUpdateDepartment,
  adminUpdateMenuItem,
  getPublicCatalogue,
  getPublicDepartments,
  getPublicItemById,
} from './server/engine02Menu.ts';
import {
  adminCorrectRegistration,
  adminGetRegistrationById,
  adminListRegistrations,
  adminReadIdDocument,
  adminUpdateRegistrationStatus,
  getRegistrationDraft,
  saveRegistrationDraft,
  submitGuestRegistration,
} from './server/guestRegistration.ts';
import {
  UPLOADS_DIR,
  appendAuditLog,
  getDataSourceMode,
  mutationLock,
  readWorkbook,
  writeWorkbookAtomic,
} from './server/sheetsAdapter.ts';
import {
  generateId,
  hashPassword,
  isValidExternalHref,
  isValidMediaUrl,
  signSessionToken,
  timingSafeEqualStr,
  verifyPassword,
  verifySessionToken,
} from './server/utils.ts';
import { registerWestviewV6Routes } from './server/westviewV6Routes.ts';
import type { ApiResponse, StaffRole, StaffUserPublic } from './src/types/hoeos.ts';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const SESSION_COOKIE_NAME = 'westview_staff_session';
const DRAFT_COOKIE_NAME = 'westview_reg_draft';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const SESSION_SECRET =
  process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

interface AuthenticatedRequest extends Request {
  staffUser?: StaffUserPublic;
}

function sendEnvelope<T>(
  res: Response,
  status: number,
  action: string,
  data: T | null,
  error: { code: string; message: string; details?: Record<string, unknown> } | null = null,
  extraMeta: { cacheHit?: boolean; cacheBypassed?: boolean; readBackVerified?: boolean } = {}
): void {
  const payload: ApiResponse<T> = {
    ok: error === null,
    action,
    data,
    error,
    meta: {
      timestamp: new Date().toISOString(),
      source: getDataSourceMode(),
      requestId: generateId('REQ'),
      ...extraMeta,
    },
  };
  res.status(status).json(payload);
}

function isSecureRequest(req: Request): boolean {
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim() === 'https') {
    return true;
  }
  return req.secure;
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  if (isSecureRequest(req)) {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${maxAgeSec}`
    );
  } else {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}`
    );
  }
}

function clearSessionCookie(req: Request, res: Response): void {
  if (isSecureRequest(req)) {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0`
    );
  } else {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
    );
  }
}

function getAuthenticatedUser(req: Request): StaffUserPublic | null {
  const raw = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const payload = verifySessionToken(raw, SESSION_SECRET);
  if (!payload) return null;
  return {
    userId: payload.userId,
    email: payload.email,
    displayName: payload.displayName,
    role: payload.role,
  };
}

function getTrustedOrigins(): Set<string> {
  const allowed = new Set<string>();
  const rawList = [process.env.APP_URL || '', ...(process.env.TRUSTED_ORIGINS || '').split(',')];
  for (const entry of rawList) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    try {
      allowed.add(new URL(trimmed).origin);
    } catch {
      // Ignore malformed origin entries safely
    }
  }
  return allowed;
}

function verifyCsrfOrigin(req: Request): boolean {
  // BFF-03: Require valid Origin header matching request Host or explicit TRUSTED_ORIGINS/APP_URL.
  // Static custom headers and arbitrary X-Forwarded-Host headers are NOT trusted.
  const origin = req.headers.origin;
  if (typeof origin !== 'string' || !origin.trim()) {
    return false;
  }
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return false;
  }
  const host = req.headers.host;
  if (typeof host === 'string' && host.trim()) {
    if (parsedOrigin.host === host.trim()) {
      return true;
    }
  }
  return getTrustedOrigins().has(parsedOrigin.origin);
}

function requireStaffAuth(allowedRoles: StaffRole[] = ['super_admin', 'menu_manager', 'front_desk']) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const user = getAuthenticatedUser(req);
    if (!user) {
      sendEnvelope(res, 401, req.path, null, {
        code: 'UNAUTHORIZED',
        message: 'Staff authentication is required for this operation.',
      });
      return;
    }
    if (!allowedRoles.includes(user.role)) {
      sendEnvelope(res, 403, req.path, null, {
        code: 'FORBIDDEN',
        message: 'Your staff role does not have permission to perform this action.',
      });
      return;
    }
    const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase());
    if (isMutation && !verifyCsrfOrigin(req)) {
      sendEnvelope(res, 403, req.path, null, {
        code: 'CSRF_REJECTED',
        message: 'Request origin verification failed.',
      });
      return;
    }
    req.staffUser = user;
    next();
  };
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.use(cookieParser());
  app.use(express.json({ limit: '12mb' }));

  // Ensure initial workbook exists on startup
  readWorkbook();

  // Security headers (avoid X-Frame-Options so AI Studio preview iframe works)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Safe static route for uploaded owner-approved images with path traversal confinement
  app.get('/uploads/:filename', (req, res) => {
    const filename = req.params.filename;
    if (!/^[a-zA-Z0-9._-]+$/.test(filename)) {
      res.status(400).send('Invalid filename');
      return;
    }
    const baseDir = path.resolve(UPLOADS_DIR);
    const resolved = path.resolve(baseDir, filename);
    if (!resolved.startsWith(baseDir + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).send('Image not found');
      return;
    }
    res.sendFile(resolved);
  });

  // ============================================================
  // PUBLIC READ-ONLY ROUTES
  // ============================================================

  app.get('/api/v1/public/config', (_req, res) => {
    const wb = readWorkbook();
    sendEnvelope(res, 200, 'public.config', wb.APP_CONFIG);
  });

  // Engine 01: Public apartments list & detail
  app.get('/api/v1/public/apartments', (_req, res) => {
    const apartments = listPublicApartments();
    sendEnvelope(res, 200, 'engine01.apartments.list', apartments, null, { cacheBypassed: true });
  });

  app.get('/api/v1/public/apartments/:qrId', (req, res) => {
    const apt = getPublicApartmentByQrId(req.params.qrId);
    if (!apt) {
      sendEnvelope(res, 404, 'engine01.apartments.get', null, {
        code: 'NOT_FOUND',
        message: 'Apartment destination not found.',
      });
      return;
    }
    sendEnvelope(res, 200, 'engine01.apartments.get', apt, null, { cacheBypassed: true });
  });

  // Engine 01: QR Resolution (ALWAYS bypasses cache)
  app.get('/api/v1/public/qr/resolve', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const tokenParam = req.query.token;
    const rawToken = typeof tokenParam === 'string' ? tokenParam : '';
    const outcome = resolveQrToken(rawToken, {
      userAgent: req.headers['user-agent'] || '',
      referer: req.headers.referer || '',
    });

    if (!outcome.ok || !outcome.result) {
      sendEnvelope(
        res,
        outcome.httpStatus,
        'engine01.qr.resolve',
        null,
        {
          code: outcome.errorCode || 'NOT_FOUND',
          message: outcome.errorMessage || 'Invalid QR token.',
        },
        { cacheBypassed: true }
      );
      return;
    }

    sendEnvelope(res, 200, 'engine01.qr.resolve', outcome.result, null, {
      cacheBypassed: true,
    });
  });

  // Engine 02: Public departments, catalogue & item detail
  app.get('/api/v1/public/menu/departments', (_req, res) => {
    const result = getPublicDepartments();
    sendEnvelope(res, 200, 'engine02.departments.list', result.data, null, {
      cacheHit: result.cacheHit,
    });
  });

  app.get('/api/v1/public/menu/catalogue', (req, res) => {
    const department = typeof req.query.department === 'string' ? req.query.department : 'FOOD';
    const categorySlug = typeof req.query.category === 'string' ? req.query.category : undefined;
    const search = typeof req.query.q === 'string' ? req.query.q : undefined;
    const availableOnly = req.query.availableOnly === 'true';

    const result = getPublicCatalogue(department, {
      categorySlug,
      search,
      availableOnly,
    });
    if (!result.data) {
      sendEnvelope(res, 404, 'engine02.catalogue.get', null, {
        code: 'DEPARTMENT_NOT_FOUND',
        message: `Menu department "${department}" is not active or does not exist.`,
      });
      return;
    }
    sendEnvelope(res, 200, 'engine02.catalogue.get', result.data, null, {
      cacheHit: result.cacheHit,
    });
  });

  app.get('/api/v1/public/menu/items/:itemId', (req, res) => {
    const item = getPublicItemById(req.params.itemId);
    if (!item) {
      sendEnvelope(res, 404, 'engine02.items.get', null, {
        code: 'NOT_FOUND',
        message: 'Menu item not found or not published.',
      });
      return;
    }
    sendEnvelope(res, 200, 'engine02.items.get', item);
  });

  // ============================================================
  // WESTVIEW DIGITAL GUEST REGISTRATION (PUBLIC SUBMISSION & DRAFT)
  // ============================================================

  const setDraftCookie = (req: Request, res: Response, draftId: string) => {
    const maxAgeSec = 24 * 60 * 60;
    if (isSecureRequest(req)) {
      res.setHeader(
        'Set-Cookie',
        `${DRAFT_COOKIE_NAME}=${encodeURIComponent(draftId)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${maxAgeSec}`
      );
    } else {
      res.setHeader(
        'Set-Cookie',
        `${DRAFT_COOKIE_NAME}=${encodeURIComponent(draftId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}`
      );
    }
  };

  const clearDraftCookie = (req: Request, res: Response) => {
    if (isSecureRequest(req)) {
      res.setHeader(
        'Set-Cookie',
        `${DRAFT_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0`
      );
    } else {
      res.setHeader(
        'Set-Cookie',
        `${DRAFT_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
      );
    }
  };

  app.get('/api/v1/public/registrations/draft', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, private');
    const draftId = req.cookies?.[DRAFT_COOKIE_NAME] as string | undefined;
    const draft = getRegistrationDraft(draftId);
    sendEnvelope(res, 200, 'registration.draft.get', draft);
  });

  app.post('/api/v1/public/registrations/draft', async (req, res) => {
    if (!verifyCsrfOrigin(req)) {
      sendEnvelope(res, 403, 'registration.draft.save', null, {
        code: 'CSRF_REJECTED',
        message: 'Request origin verification failed.',
      });
      return;
    }
    try {
      const existingDraftId = req.cookies?.[DRAFT_COOKIE_NAME] as string | undefined;
      const saved = await saveRegistrationDraft(existingDraftId, req.body ?? {});
      setDraftCookie(req, res, saved.draftId);
      sendEnvelope(res, 200, 'registration.draft.save', {
        draftId: saved.draftId,
        currentStep: saved.currentStep,
        updatedAt: saved.updatedAt,
        expiresAt: saved.expiresAt,
      });
    } catch (err) {
      sendEnvelope(res, 400, 'registration.draft.save', null, {
        code: 'DRAFT_ERROR',
        message: err instanceof Error ? err.message : 'Unable to save progress.',
      });
    }
  });

  app.post('/api/v1/public/registrations/submit', async (req, res) => {
    if (!verifyCsrfOrigin(req)) {
      sendEnvelope(res, 403, 'registration.submit', null, {
        code: 'CSRF_REJECTED',
        message: 'Request origin verification failed.',
      });
      return;
    }
    try {
      const existingDraftId = req.cookies?.[DRAFT_COOKIE_NAME] as string | undefined;
      const confirmation = await submitGuestRegistration(
        (req.body ?? {}) as Record<string, unknown>,
        existingDraftId
      );
      clearDraftCookie(req, res);
      sendEnvelope(res, 201, 'registration.submit', confirmation, null, {
        readBackVerified: confirmation.readBackVerified,
      });
    } catch (err) {
      sendEnvelope(res, 400, 'registration.submit', null, {
        code: 'VALIDATION_ERROR',
        message: err instanceof Error ? err.message : 'Unable to submit registration.',
      });
    }
  });

  // ============================================================
  // STAFF AUTHENTICATION ROUTES
  // ============================================================

  app.get('/api/v1/staff/status', (req, res) => {
    const wb = readWorkbook();
    const envPasscodeActive = Boolean(process.env.ADMIN_PASSCODE?.trim());
    const user = getAuthenticatedUser(req);
    const needsBootstrap = !envPasscodeActive && wb.STAFF_USERS.length === 0;
    sendEnvelope(res, 200, 'staff.status', {
      authenticated: Boolean(user),
      needsBootstrap,
      envPasscodeActive,
      user,
    });
  });

  app.post('/api/v1/staff/bootstrap', async (req, res) => {
    if (!verifyCsrfOrigin(req)) {
      sendEnvelope(res, 403, 'staff.bootstrap', null, {
        code: 'CSRF_REJECTED',
        message: 'Request origin verification failed.',
      });
      return;
    }
    if (process.env.ADMIN_PASSCODE?.trim()) {
      sendEnvelope(res, 403, 'staff.bootstrap', null, {
        code: 'BOOTSTRAP_DISABLED',
        message: 'Server environment passcode is configured; first-run setup is disabled.',
      });
      return;
    }

    try {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const displayName =
        typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!email || !email.includes('@')) {
        sendEnvelope(res, 400, 'staff.bootstrap', null, {
          code: 'INVALID_EMAIL',
          message: 'Please provide a valid staff email address.',
        });
        return;
      }
      if (!displayName) {
        sendEnvelope(res, 400, 'staff.bootstrap', null, {
          code: 'INVALID_NAME',
          message: 'Please provide your display name.',
        });
        return;
      }
      if (password.length < 8) {
        sendEnvelope(res, 400, 'staff.bootstrap', null, {
          code: 'WEAK_PASSWORD',
          message: 'Password must be at least 8 characters long.',
        });
        return;
      }

      const createdUser = await mutationLock.runExclusive(async () => {
        const wb = readWorkbook();
        if (wb.STAFF_USERS.length > 0) {
          throw new Error('ALREADY_BOOTSTRAPPED');
        }
        const record = {
          userId: generateId('STF'),
          email,
          displayName: displayName.slice(0, 80),
          role: 'super_admin' as const,
          passwordHash: hashPassword(password),
          createdAt: new Date().toISOString(),
        };
        wb.STAFF_USERS.push(record);
        appendAuditLog(wb, {
          actorEmail: email,
          actorRole: 'super_admin',
          engine: 'auth',
          action: 'ADMIN_BOOTSTRAP',
          targetId: record.userId,
          summary: `Initial super_admin account claimed by ${email}`,
        });
        writeWorkbookAtomic(wb);
        return record;
      });

      const sessionToken = signSessionToken(
        {
          userId: createdUser.userId,
          email: createdUser.email,
          displayName: createdUser.displayName,
          role: createdUser.role,
          exp: Date.now() + SESSION_TTL_MS,
        },
        SESSION_SECRET
      );
      setSessionCookie(req, res, sessionToken);

      sendEnvelope(res, 201, 'staff.bootstrap', {
        user: {
          userId: createdUser.userId,
          email: createdUser.email,
          displayName: createdUser.displayName,
          role: createdUser.role,
        },
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'ALREADY_BOOTSTRAPPED') {
        sendEnvelope(res, 403, 'staff.bootstrap', null, {
          code: 'ALREADY_BOOTSTRAPPED',
          message: 'Administrator account has already been configured. Please sign in.',
        });
        return;
      }
      sendEnvelope(res, 500, 'staff.bootstrap', null, {
        code: 'BOOTSTRAP_ERROR',
        message: 'Unable to complete initial setup.',
      });
    }
  });

  app.post('/api/v1/staff/login', (req, res) => {
    if (!verifyCsrfOrigin(req)) {
      sendEnvelope(res, 403, 'staff.login', null, {
        code: 'CSRF_REJECTED',
        message: 'Request origin verification failed.',
      });
      return;
    }

    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!password) {
      sendEnvelope(res, 400, 'staff.login', null, {
        code: 'MISSING_CREDENTIALS',
        message: 'Please enter your email and password.',
      });
      return;
    }

    // Environment passcode always takes precedence when configured
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    const envEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase() || 'admin@westview.local';
    if (envPasscode) {
      // D5: Reject empty email in ADMIN_PASSCODE authentication while preserving the existing auth model
      if (Boolean(email) && timingSafeEqualStr(password, envPasscode) && email === envEmail) {
        const publicUser: StaffUserPublic = {
          userId: 'STF-ENV-ADMIN',
          email: envEmail,
          displayName: 'Westview Administrator',
          role: 'super_admin',
        };
        const token = signSessionToken(
          { ...publicUser, exp: Date.now() + SESSION_TTL_MS },
          SESSION_SECRET
        );
        setSessionCookie(req, res, token);
        sendEnvelope(res, 200, 'staff.login', { user: publicUser });
        return;
      }
      sendEnvelope(res, 401, 'staff.login', null, {
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or passcode.',
      });
      return;
    }

    const wb = readWorkbook();
    const record = wb.STAFF_USERS.find((u) => u.email === email);
    if (!record || !verifyPassword(password, record.passwordHash)) {
      sendEnvelope(res, 401, 'staff.login', null, {
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
      return;
    }

    const publicUser: StaffUserPublic = {
      userId: record.userId,
      email: record.email,
      displayName: record.displayName,
      role: record.role,
    };
    const token = signSessionToken(
      { ...publicUser, exp: Date.now() + SESSION_TTL_MS },
      SESSION_SECRET
    );
    setSessionCookie(req, res, token);
    sendEnvelope(res, 200, 'staff.login', { user: publicUser });
  });

  app.post('/api/v1/staff/logout', (req, res) => {
    clearSessionCookie(req, res);
    sendEnvelope(res, 200, 'staff.logout', { signedOut: true });
  });

  // ============================================================
  // PROTECTED STAFF ROUTES — CONFIG & IMAGE UPLOAD
  // ============================================================

  app.get('/api/v1/staff/config', requireStaffAuth(['super_admin', 'menu_manager', 'front_desk']), (_req, res) => {
    const wb = readWorkbook();
    sendEnvelope(res, 200, 'staff.config.get', wb.APP_CONFIG);
  });

  app.put('/api/v1/staff/config', requireStaffAuth(['super_admin']), async (req: AuthenticatedRequest, res) => {
    try {
      const updated = await mutationLock.runExclusive(async () => {
        const wb = readWorkbook();
        const b = req.body ?? {};
        const c = wb.APP_CONFIG;

        if (typeof b.tenantName === 'string' && b.tenantName.trim()) {
          c.tenantName = b.tenantName.trim().slice(0, 120);
        }
        if (typeof b.brandName === 'string' && b.brandName.trim()) {
          c.brandName = b.brandName.trim().slice(0, 60);
        }
        if (typeof b.city === 'string') c.city = b.city.trim().slice(0, 120);
        if (typeof b.businessCategory === 'string') {
          c.businessCategory = b.businessCategory.trim().slice(0, 120);
        }
        if (typeof b.heroHeadline === 'string') c.heroHeadline = b.heroHeadline.trim().slice(0, 160);
        if (typeof b.heroSubheadline === 'string') c.heroSubheadline = b.heroSubheadline.trim().slice(0, 500);
        if (typeof b.heroImageUrl === 'string') {
          if (!isValidMediaUrl(b.heroImageUrl)) throw new Error('Invalid hero image URL.');
          c.heroImageUrl = b.heroImageUrl.trim();
        }
        if (typeof b.streetAddress === 'string') c.streetAddress = b.streetAddress.trim().slice(0, 260);
        if (typeof b.telephone === 'string') c.telephone = b.telephone.trim().slice(0, 40);
        if (typeof b.whatsappNumber === 'string') c.whatsappNumber = b.whatsappNumber.trim().slice(0, 40);
        if (typeof b.email === 'string') c.email = b.email.trim().slice(0, 120);
        if (typeof b.websiteUrl === 'string') {
          if (!isValidExternalHref(b.websiteUrl)) throw new Error('Invalid website URL.');
          c.websiteUrl = b.websiteUrl.trim().slice(0, 200);
        }
        if (typeof b.registrationNumber === 'string') {
          c.registrationNumber = b.registrationNumber.trim().slice(0, 80);
        }
        if (typeof b.operatingHours === 'string') c.operatingHours = b.operatingHours.trim().slice(0, 160);
        if (typeof b.dataRetentionDays === 'number' && Number.isFinite(b.dataRetentionDays)) {
          c.dataRetentionDays = Math.min(Math.max(Math.round(b.dataRetentionDays), 30), 3650);
        }
        for (const field of ['instagramUrl', 'facebookUrl', 'xUrl'] as const) {
          if (typeof b[field] === 'string') {
            if (!isValidExternalHref(b[field])) throw new Error(`Invalid URL for ${field}.`);
            c[field] = b[field].trim();
          }
        }
        if (typeof b.defaultCurrency === 'string' && b.defaultCurrency.trim()) {
          c.defaultCurrency = b.defaultCurrency.trim().toUpperCase().slice(0, 8);
        }
        const now = new Date().toISOString();
        c.updatedAt = now;

        appendAuditLog(wb, {
          actorEmail: req.staffUser!.email,
          actorRole: req.staffUser!.role,
          engine: 'config',
          action: 'CONFIG_UPDATE',
          targetId: 'APP_CONFIG',
          summary: `Updated tenant hospitality configuration`,
        });

        writeWorkbookAtomic(wb);
        const verified = readWorkbook().APP_CONFIG;
        if (verified.updatedAt !== now) throw new Error('Config read-back verification failed.');
        return verified;
      });
      sendEnvelope(res, 200, 'staff.config.update', updated, null, { readBackVerified: true });
    } catch (err) {
      sendEnvelope(res, 400, 'staff.config.update', null, {
        code: 'VALIDATION_ERROR',
        message: err instanceof Error ? err.message : 'Unable to update configuration.',
      });
    }
  });

  app.post('/api/v1/staff/upload', requireStaffAuth(['super_admin', 'menu_manager']), (req: AuthenticatedRequest, res) => {
    try {
      const dataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl : '';
      const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
      if (!match) {
        sendEnvelope(res, 400, 'staff.upload', null, {
          code: 'INVALID_IMAGE',
          message: 'Only JPEG, PNG, or WebP images are supported.',
        });
        return;
      }
      const mime = match[1];
      const base64 = match[2];
      const buffer = Buffer.from(base64, 'base64');
      if (buffer.length > 5 * 1024 * 1024) {
        sendEnvelope(res, 400, 'staff.upload', null, {
          code: 'FILE_TOO_LARGE',
          message: 'Image must be 5 MB or smaller.',
        });
        return;
      }
      const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
      const filename = `${crypto.randomUUID()}.${ext}`;
      const baseDir = path.resolve(UPLOADS_DIR);
      if (!fs.existsSync(baseDir)) {
        fs.mkdirSync(baseDir, { recursive: true });
      }
      const dest = path.resolve(baseDir, filename);
      if (!dest.startsWith(baseDir + path.sep)) {
        throw new Error('Invalid destination path.');
      }
      fs.writeFileSync(dest, buffer);

      sendEnvelope(res, 201, 'staff.upload', {
        url: `/uploads/${filename}`,
        sizeBytes: buffer.length,
        mimeType: mime,
      });
    } catch (err) {
      sendEnvelope(res, 500, 'staff.upload', null, {
        code: 'UPLOAD_FAILED',
        message: err instanceof Error ? err.message : 'Unable to save image.',
      });
    }
  });

  // ============================================================
  // PROTECTED STAFF ROUTES — ENGINE 01 (QR & APARTMENTS)
  // ============================================================

  app.get(
    '/api/v1/staff/qr/manifest',
    requireStaffAuth(['super_admin', 'front_desk']),
    (_req, res) => {
      sendEnvelope(res, 200, 'engine01.staff.manifest', adminListQrManifest(), null, {
        cacheBypassed: true,
      });
    }
  );

  app.get(
    '/api/v1/staff/qr/telemetry',
    requireStaffAuth(['super_admin', 'front_desk']),
    (req, res) => {
      const qrId = typeof req.query.qrId === 'string' ? req.query.qrId : undefined;
      sendEnvelope(res, 200, 'engine01.staff.telemetry', adminGetScanTelemetry(qrId), null, {
        cacheBypassed: true,
      });
    }
  );

  app.get(
    '/api/v1/staff/qr/:qrId/image',
    requireStaffAuth(['super_admin', 'front_desk']),
    async (req, res) => {
      const entry = adminGetQrById(req.params.qrId);
      if (!entry) {
        sendEnvelope(res, 404, 'engine01.staff.qrImage', null, {
          code: 'NOT_FOUND',
          message: 'QR code identifier not found.',
        });
        return;
      }

      const format = req.query.format === 'svg' ? 'svg' : 'png';
      const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
      const protocol = isSecureRequest(req) ? 'https' : 'http';
      const defaultOrigin = host ? `${protocol}://${host.split(',')[0].trim()}` : '';
      const configuredBase = process.env.APP_URL?.startsWith('http')
        ? process.env.APP_URL.replace(/\/$/, '')
        : defaultOrigin;
      const targetUrl = `${configuredBase}${entry.publicPath}`;

      try {
        if (format === 'svg') {
          const svg = await QRCode.toString(targetUrl, {
            type: 'svg',
            margin: 2,
            color: { dark: '#163026', light: '#FAF8F4' },
          });
          res.setHeader('Content-Type', 'image/svg+xml');
          res.setHeader('Content-Disposition', `attachment; filename="${entry.qrId}.svg"`);
          res.send(svg);
          return;
        }
        const pngBuffer = await QRCode.toBuffer(targetUrl, {
          type: 'png',
          width: 900,
          margin: 2,
          color: { dark: '#163026', light: '#FAF8F4' },
        });
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Content-Disposition', `attachment; filename="${entry.qrId}.png"`);
        res.send(pngBuffer);
      } catch {
        sendEnvelope(res, 500, 'engine01.staff.qrImage', null, {
          code: 'QR_GEN_ERROR',
          message: 'Unable to generate QR image.',
        });
      }
    }
  );

  app.patch(
    '/api/v1/staff/qr/:qrId/status',
    requireStaffAuth(['super_admin']),
    async (req: AuthenticatedRequest, res) => {
      try {
        const result = await adminSetQrStatus(
          req.params.qrId,
          req.body?.status,
          req.staffUser!
        );
        sendEnvelope(res, 200, 'engine01.staff.qrStatus', result.entry, null, {
          readBackVerified: result.readBackVerified,
        });
      } catch (err) {
        sendEnvelope(res, 400, 'engine01.staff.qrStatus', null, {
          code: 'VALIDATION_ERROR',
          message: err instanceof Error ? err.message : 'Failed to update QR status.',
        });
      }
    }
  );

  app.post(
    '/api/v1/staff/qr/:qrId/rotate',
    requireStaffAuth(['super_admin']),
    async (req: AuthenticatedRequest, res) => {
      try {
        const result = await adminRotateQrToken(req.params.qrId, req.staffUser!);
        sendEnvelope(res, 200, 'engine01.staff.qrRotate', result.entry, null, {
          readBackVerified: result.readBackVerified,
        });
      } catch (err) {
        sendEnvelope(res, 400, 'engine01.staff.qrRotate', null, {
          code: 'VALIDATION_ERROR',
          message: err instanceof Error ? err.message : 'Failed to rotate QR token.',
        });
      }
    }
  );

  app.patch(
    '/api/v1/staff/apartments/:apartmentId',
    requireStaffAuth(['super_admin', 'front_desk']),
    async (req: AuthenticatedRequest, res) => {
      try {
        const result = await adminUpdateApartment(
          req.params.apartmentId,
          req.body ?? {},
          req.staffUser!
        );
        sendEnvelope(res, 200, 'engine01.staff.apartmentUpdate', result.apartment, null, {
          readBackVerified: result.readBackVerified,
        });
      } catch (err) {
        sendEnvelope(res, 400, 'engine01.staff.apartmentUpdate', null, {
          code: 'VALIDATION_ERROR',
          message: err instanceof Error ? err.message : 'Failed to update apartment.',
        });
      }
    }
  );

  // ============================================================
  // PROTECTED STAFF ROUTES — ENGINE 02 (MENU MANAGEMENT)
  // ============================================================

  app.get(
    '/api/v1/staff/menu/overview',
    requireStaffAuth(['super_admin', 'menu_manager', 'front_desk']),
    (_req, res) => {
      sendEnvelope(res, 200, 'engine02.staff.overview', adminGetOverview());
    }
  );

  app.get(
    '/api/v1/staff/menu/departments',
    requireStaffAuth(['super_admin', 'menu_manager']),
    (_req, res) => {
      sendEnvelope(res, 200, 'engine02.staff.departments.list', adminListDepartments());
    }
  );

  app.post(
    '/api/v1/staff/menu/departments',
    requireStaffAuth(['super_admin', 'menu_manager']),
    async (req: AuthenticatedRequest, res) => {
      try {
        const result = await adminCreateDepartment(req.body ?? {}, req.staffUser!);
        sendEnvelope(res, 201, 'engine02.staff.departments.create', result.department, null, {
          readBackVerified: result.readBackVerified,
        });
      } catch (err) {
        sendEnvelope(res, 400, 'engine02.staff.departments.create', null, {
          code: 'VALIDATION_ERROR',
          message: err instanceof Error ? err.message : 'Failed to create department.',
        });
      }
    }
  );

  app.patch(
    '/api/v1/staff/menu/departments/:departmentId',
    requireStaffAuth(['super_admin', 'menu_manager']),
    async (req: AuthenticatedRequest, res) => {
      try {
        const result = await adminUpdateDepartment(
          req.params.departmentId,
          req.body ?? {},
          req.staffUser!
        );
        sendEnvelope(res, 200, 'engine02.staff.departments.update', result.department, null, {
          readBackVerified: result.readBackVerified,
        });
      } catch (err) {
        sendEnvelope(res, 400, 'engine02.staff.departments.update', null, {
          code: 'VALIDATION_ERROR',
          message: err instanceof Error ? err.message : 'Failed to update department.',
        });
      }
    }
  );

  app.get(
    '/api/v1/staff/menu/categories',
    requireStaffAuth(['super_admin', 'menu_manager']),
    (_req, res) => {
      sendEnvelope(res, 200, 'engine02.staff.categories.list', adminListCategories());
    }
  );

  app.post(
    '/api/v1/staff/menu/categories',
    requireStaffAuth(['super_admin', 'menu_manager']),
    async (req: AuthenticatedRequest, res) => {
      try {
        const result = await adminCreateCategory(req.body ?? {}, req.staffUser!);
        sendEnvelope(res, 201, 'engine02.staff.categories.create', result.category, null, {
          readBackVerified: result.readBackVerified,
        });
      } catch (err) {
        sendEnvelope(res, 400, 'engine02.staff.categories.create', null, {
          code: 'VALIDATION_ERROR',
          message: err instanceof Error ? err.message : 'Failed to create category.',
        });
      }
    }
  );

  app.patch(
    '/api/v1/staff/menu/categories/:categoryId',
    requireStaffAuth(['super_admin', 'menu_manager']),
    async (req: AuthenticatedRequest, res) => {
      try {
        const result = await adminUpdateCategory(
          req.params.categoryId,
          req.body ?? {},
          req.staffUser!
        );
        sendEnvelope(res, 200, 'engine02.staff.categories.update', result.category, null, {
          readBackVerified: result.readBackVerified,
        });
      } catch (err) {
        sendEnvelope(res, 400, 'engine02.staff.categories.update', null, {
          code: 'VALIDATION_ERROR',
          message: err instanceof Error ? err.message : 'Failed to update category.',
        });
      }
    }
  );

  app.post(
    '/api/v1/staff/menu/categories/:categoryId/archive',
    requireStaffAuth(['super_admin', 'menu_manager']),
    async (req: AuthenticatedRequest, res) => {
      try {
        const result = await adminArchiveCategory(req.params.categoryId, req.staffUser!);
        sendEnvelope(res, 200, 'engine02.staff.categories.archive', result.category, null, {
          readBackVerified: result.readBackVerified,
        });
      } catch (err) {
        sendEnvelope(res, 400, 'engine02.staff.categories.archive', null, {
          code: 'VALIDATION_ERROR',
          message: err instanceof Error ? err.message : 'Failed to archive category.',
        });
      }
    }
  );

  app.get(
    '/api/v1/staff/menu/items',
    requireStaffAuth(['super_admin', 'menu_manager']),
    (_req, res) => {
      sendEnvelope(res, 200, 'engine02.staff.items.list', adminListMenuItems());
    }
  );

  app.post(
    '/api/v1/staff/menu/items',
    requireStaffAuth(['super_admin', 'menu_manager']),
    async (req: AuthenticatedRequest, res) => {
      try {
        const result = await adminCreateMenuItem(req.body ?? {}, req.staffUser!);
        sendEnvelope(res, 201, 'engine02.staff.items.create', result.item, null, {
          readBackVerified: result.readBackVerified,
        });
      } catch (err) {
        sendEnvelope(res, 400, 'engine02.staff.items.create', null, {
          code: 'VALIDATION_ERROR',
          message: err instanceof Error ? err.message : 'Failed to create menu item.',
        });
      }
    }
  );

  app.patch(
    '/api/v1/staff/menu/items/:itemId',
    requireStaffAuth(['super_admin', 'menu_manager']),
    async (req: AuthenticatedRequest, res) => {
      try {
        const result = await adminUpdateMenuItem(
          req.params.itemId,
          req.body ?? {},
          req.staffUser!
        );
        sendEnvelope(res, 200, 'engine02.staff.items.update', result.item, null, {
          readBackVerified: result.readBackVerified,
        });
      } catch (err) {
        sendEnvelope(res, 400, 'engine02.staff.items.update', null, {
          code: 'VALIDATION_ERROR',
          message: err instanceof Error ? err.message : 'Failed to update menu item.',
        });
      }
    }
  );

  app.post(
    '/api/v1/staff/menu/items/:itemId/archive',
    requireStaffAuth(['super_admin', 'menu_manager']),
    async (req: AuthenticatedRequest, res) => {
      try {
        const result = await adminArchiveMenuItem(req.params.itemId, req.staffUser!);
        sendEnvelope(res, 200, 'engine02.staff.items.archive', result.item, null, {
          readBackVerified: result.readBackVerified,
        });
      } catch (err) {
        sendEnvelope(res, 400, 'engine02.staff.items.archive', null, {
          code: 'VALIDATION_ERROR',
          message: err instanceof Error ? err.message : 'Failed to archive menu item.',
        });
      }
    }
  );

  // ============================================================
  // PROTECTED STAFF ROUTES — GUEST REGISTRATIONS & PRIVATE ID DOCS
  // ============================================================

  app.get(
    '/api/v1/staff/registrations',
    requireStaffAuth(['super_admin', 'front_desk']),
    (req, res) => {
      res.setHeader('Cache-Control', 'no-store, private');
      const rows = adminListRegistrations({
        search: typeof req.query.q === 'string' ? req.query.q : undefined,
        qrId: typeof req.query.qrId === 'string' ? req.query.qrId : undefined,
        checkInDate:
          typeof req.query.checkInDate === 'string' ? req.query.checkInDate : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
      });
      sendEnvelope(res, 200, 'registration.staff.list', rows, null, { cacheBypassed: true });
    }
  );

  app.get(
    '/api/v1/staff/registrations/:registrationId',
    requireStaffAuth(['super_admin', 'front_desk']),
    (req, res) => {
      res.setHeader('Cache-Control', 'no-store, private');
      const row = adminGetRegistrationById(req.params.registrationId);
      if (!row) {
        sendEnvelope(res, 404, 'registration.staff.get', null, {
          code: 'NOT_FOUND',
          message: 'Guest registration not found.',
        });
        return;
      }
      sendEnvelope(res, 200, 'registration.staff.get', row, null, { cacheBypassed: true });
    }
  );

  app.patch(
    '/api/v1/staff/registrations/:registrationId/status',
    requireStaffAuth(['super_admin', 'front_desk']),
    async (req: AuthenticatedRequest, res) => {
      try {
        const result = await adminUpdateRegistrationStatus(
          req.params.registrationId,
          String(req.body?.status || ''),
          String(req.body?.reason || ''),
          req.staffUser!
        );
        sendEnvelope(res, 200, 'registration.staff.status', result.registration, null, {
          readBackVerified: result.readBackVerified,
        });
      } catch (err) {
        sendEnvelope(res, 400, 'registration.staff.status', null, {
          code: 'VALIDATION_ERROR',
          message: err instanceof Error ? err.message : 'Status update failed.',
        });
      }
    }
  );

  app.patch(
    '/api/v1/staff/registrations/:registrationId/correct',
    requireStaffAuth(['super_admin', 'front_desk']),
    async (req: AuthenticatedRequest, res) => {
      try {
        const result = await adminCorrectRegistration(
          req.params.registrationId,
          (req.body ?? {}) as Record<string, unknown>,
          req.staffUser!
        );
        sendEnvelope(res, 200, 'registration.staff.correct', result.registration, null, {
          readBackVerified: result.readBackVerified,
        });
      } catch (err) {
        sendEnvelope(res, 400, 'registration.staff.correct', null, {
          code: 'VALIDATION_ERROR',
          message: err instanceof Error ? err.message : 'Correction failed.',
        });
      }
    }
  );

  app.get(
    '/api/v1/staff/registrations/:registrationId/id-document',
    requireStaffAuth(['super_admin', 'front_desk']),
    async (req: AuthenticatedRequest, res) => {
      try {
        const doc = await adminReadIdDocument(req.params.registrationId, req.staffUser!);
        res.setHeader('Cache-Control', 'no-store, private');
        res.setHeader('Content-Type', doc.mimeType);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${doc.originalName.replace(/"/g, '')}"`
        );
        res.sendFile(doc.filePath);
      } catch (err) {
        sendEnvelope(res, 404, 'registration.staff.idDocument', null, {
          code: 'NOT_FOUND',
          message: err instanceof Error ? err.message : 'ID document unavailable.',
        });
      }
    }
  );

  app.get(
    '/api/v1/staff/audit-logs',
    requireStaffAuth(['super_admin']),
    (_req, res) => {
      sendEnvelope(res, 200, 'staff.auditLogs', adminGetAuditLogs());
    }
  );

  // ============================================================
  // WESTVIEW v6.1 AUTHORITATIVE APPS SCRIPT /exec BFF (23 ACTIONS)
  // ============================================================
  registerWestviewV6Routes(app, {
    requireStaffAuth,
    verifyCsrfOrigin,
    getAuthenticatedUser,
  });

  // Unknown API route returns clean JSON 404
  app.use('/api', (_req, res) => {
    sendEnvelope(res, 404, 'api.notFound', null, {
      code: 'ENDPOINT_NOT_FOUND',
      message: 'API endpoint not found.',
    });
  });

  // ============================================================
  // VITE DEV MIDDLEWARE / PRODUCTION STATIC SERVING
  // ============================================================
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Westview HOEOS BFF] Running on http://localhost:${PORT} (${getDataSourceMode()})`);
  });
}

startServer().catch((err) => {
  console.error('[Westview HOEOS BFF] Fatal startup error:', err);
  process.exit(1);
});
