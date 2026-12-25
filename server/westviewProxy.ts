/**
 * Westview Apartments v6.1 — Server-Side Apps Script /exec Proxy & Contract Validator
 *
 * Security & Integrity Guarantees (BFF-01 through BFF-10):
 * - WESTVIEW_API_KEY is read ONLY from process.env on the server and NEVER returned to clients.
 * - BFF-10 Transport Contract:
 *     GET  -> Public Apps Script GET request with query params only (no pretend API-key header).
 *     POST -> Server-to-server POST request with `api_key` inside the JSON body.
 * - Strict SSRF protection on upstream /exec URL (HTTPS required; loopback/private IPs blocked
 *   unless WESTVIEW_ALLOW_LOCAL_TEST_EXEC === 'true' in isolated local test runner).
 * - Preserves exact v6.1 validation ordering verified by Westview_v6_1_Regression_Tests_v2.gs.
 * - Never retries non-idempotent POST operations automatically.
 * - BFF-05: 502 on invalid JSON, empty body, unexpected content type, or network failure;
 *           504 on request timeout/abort; 503 when unconfigured.
 * - BFF-08: Safe structured logging with secret & PII redaction.
 * - BFF-09: Safe upstream diagnostics attached inside existing health/readiness meta (no secrets).
 */
import type { Response } from 'express';
import {
  ALLOWED_MOVEMENT_TYPES,
  WESTVIEW_GET_ACTIONS,
  WESTVIEW_POST_ACTIONS,
  type MovementType,
  type UpstreamDiagnostics,
  type UpstreamDiagnosticState,
  type WestviewAction,
  type WestviewBffResponse,
  type WestviewGetAction,
  type WestviewPostAction,
} from '../src/types/westview.ts';
import { logBffEvent, redactString } from './safeLogger.ts';
import { generateId } from './utils.ts';

const GET_ACTION_SET = new Set<string>(WESTVIEW_GET_ACTIONS);
const POST_ACTION_SET = new Set<string>(WESTVIEW_POST_ACTIONS);
const MOVEMENT_TYPE_SET = new Set<string>(ALLOWED_MOVEMENT_TYPES);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const DEFAULT_UPSTREAM_TIMEOUT_MS = 20_000;

function getUpstreamTimeoutMs(): number {
  const override = Number(process.env.WESTVIEW_UPSTREAM_TIMEOUT_MS);
  if (Number.isFinite(override) && override > 0 && override <= 60_000) {
    return override;
  }
  return DEFAULT_UPSTREAM_TIMEOUT_MS;
}

// ============================================================
// BFF-09: SAFE UPSTREAM DIAGNOSTICS STATE (ZERO SECRETS)
// ============================================================

let lastUpstreamContactOk: boolean | null = null;
let lastUpstreamStatus: number | null = null;
let lastCheckedAt: string | null = null;

export function resetWestviewDiagnosticsForTest(): void {
  lastUpstreamContactOk = null;
  lastUpstreamStatus = null;
  lastCheckedAt = null;
}

function recordUpstreamContact(ok: boolean, status: number | null): void {
  lastUpstreamContactOk = ok;
  lastUpstreamStatus = status;
  lastCheckedAt = new Date().toISOString();
}

export interface ExecEnvStatus {
  configured: boolean;
  hasExecUrl: boolean;
  hasApiKey: boolean;
  execUrlValid: boolean;
  missingVars: string[];
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0') return true;
  if (h.endsWith('.local') || h.endsWith('.internal')) return true;
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [, a, b] = ipv4.map(Number);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  return false;
}

function isExecUrlSyntacticallyAndPolicyValid(execUrl: string): boolean {
  if (!execUrl) return false;
  let parsed: URL;
  try {
    parsed = new URL(execUrl);
  } catch {
    return false;
  }
  const allowLocalTest = process.env.WESTVIEW_ALLOW_LOCAL_TEST_EXEC === 'true';
  if (allowLocalTest && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')) {
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  }
  return parsed.protocol === 'https:' && !isPrivateOrLoopbackHost(parsed.hostname);
}

export function getWestviewExecEnvStatus(): ExecEnvStatus {
  const execUrl = (
    process.env.WESTVIEW_APPS_SCRIPT_EXEC_URL ||
    process.env.GOOGLE_APPS_SCRIPT_URL ||
    ''
  ).trim();
  const apiKey = (process.env.WESTVIEW_API_KEY || '').trim();
  const missingVars: string[] = [];
  if (!execUrl) missingVars.push('WESTVIEW_APPS_SCRIPT_EXEC_URL');
  if (!apiKey) missingVars.push('WESTVIEW_API_KEY');
  return {
    configured: Boolean(execUrl && apiKey),
    hasExecUrl: Boolean(execUrl),
    hasApiKey: Boolean(apiKey),
    execUrlValid: isExecUrlSyntacticallyAndPolicyValid(execUrl),
    missingVars,
  };
}

export function getWestviewDiagnostics(): UpstreamDiagnostics {
  const env = getWestviewExecEnvStatus();
  let state: UpstreamDiagnosticState;
  if (!env.configured) {
    state = 'NOT_CONFIGURED';
  } else if (lastUpstreamContactOk === null) {
    state = 'CONFIGURED_NOT_TESTED';
  } else if (lastUpstreamContactOk) {
    state = 'CONNECTED';
  } else {
    state = 'UPSTREAM_ERROR';
  }
  return {
    state,
    execUrlConfigured: env.hasExecUrl,
    execUrlValid: env.execUrlValid,
    apiKeyConfigured: env.hasApiKey,
    lastUpstreamStatus,
    lastCheckedAt,
  };
}

function resolveSafeExecUrl(): { execUrl: string; apiKey: string } {
  const execUrl = (
    process.env.WESTVIEW_APPS_SCRIPT_EXEC_URL ||
    process.env.GOOGLE_APPS_SCRIPT_URL ||
    ''
  ).trim();
  const apiKey = (process.env.WESTVIEW_API_KEY || '').trim();

  if (!execUrl || !apiKey) {
    throw new Error('APPS_SCRIPT_NOT_CONFIGURED');
  }

  let parsed: URL;
  try {
    parsed = new URL(execUrl);
  } catch {
    throw new Error('INVALID_EXEC_URL');
  }

  const allowLocalTest = process.env.WESTVIEW_ALLOW_LOCAL_TEST_EXEC === 'true';
  if (allowLocalTest && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')) {
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('INVALID_EXEC_URL');
    }
    return { execUrl: parsed.toString(), apiKey };
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('INVALID_EXEC_URL_PROTOCOL');
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new Error('INVALID_EXEC_URL_HOST');
  }

  return { execUrl: parsed.toString(), apiKey };
}

export function sendV6Envelope<T>(
  res: Response,
  status: number,
  action: WestviewAction | 'api.v6.notFound',
  method: 'GET' | 'POST',
  data: T | null,
  error: {
    code: string;
    message: string;
    upstreamStatus?: number;
    details?: Record<string, unknown>;
  } | null = null,
  requestId?: string
): void {
  const envStatus = getWestviewExecEnvStatus();
  const rid = requestId || generateId('WV6');
  const safeError = error
    ? {
        ...error,
        message: redactString(error.message),
      }
    : null;
  const meta: WestviewBffResponse<T>['meta'] = {
    action,
    method,
    timestamp: new Date().toISOString(),
    configured: envStatus.configured,
    upstreamSource: envStatus.configured ? 'google_apps_script_exec' : 'unconfigured',
    requestId: rid,
  };
  // BFF-09: Attach safe diagnostics inside existing health/readiness endpoints only
  if (action === 'health' || action === 'readiness') {
    meta.diagnostics = getWestviewDiagnostics();
  }
  const body: WestviewBffResponse<T> = {
    ok: safeError === null,
    data,
    error: safeError,
    meta,
  };
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json(body);
}

// ============================================================
// STRICT PRE-FLIGHT CONTRACT VALIDATION (v6.1 REGRESSION ORDER)
// ============================================================

export interface ValidationFailure {
  code: string;
  message: string;
}

export function validateV6GetQuery(
  action: WestviewGetAction,
  query: Record<string, unknown>
): ValidationFailure | null {
  if (action === 'qr.resolve') {
    const token = typeof query.token === 'string' ? query.token : '';
    if (!token || token.trim().length === 0) {
      return { code: 'TOKEN_REQUIRED', message: 'token query parameter is required.' };
    }
  }
  if (action === 'booking.availability') {
    const checkIn = typeof query.check_in_date === 'string' ? query.check_in_date.trim() : '';
    const checkOut = typeof query.check_out_date === 'string' ? query.check_out_date.trim() : '';
    if (!DATE_RE.test(checkIn) || !DATE_RE.test(checkOut)) {
      return {
        code: 'INVALID_DATES',
        message: 'check_in_date and check_out_date (YYYY-MM-DD) are required.',
      };
    }
    if (Date.parse(`${checkOut}T00:00:00Z`) <= Date.parse(`${checkIn}T00:00:00Z`)) {
      return {
        code: 'INVALID_DATE_RANGE',
        message: 'check_out_date must be after check_in_date.',
      };
    }
  }
  return null;
}

export function validateV6PostPayload(
  action: WestviewPostAction,
  payload: Record<string, unknown>
): ValidationFailure | null {
  if (action === 'inventory.move') {
    // R02: movement_type MUST be checked before idempotency_key
    const movementType =
      typeof payload.movement_type === 'string' ? payload.movement_type.trim().toUpperCase() : '';
    if (!MOVEMENT_TYPE_SET.has(movementType as MovementType)) {
      return {
        code: 'INVALID_MOVEMENT_TYPE',
        message:
          'Invalid movement_type. Allowed: RECEIPT, ISSUE, ADJUSTMENT, WASTAGE, TRANSFER_IN, TRANSFER_OUT',
      };
    }

    // R03: required fields (inventory_item_id, non-zero quantity_delta, reason) checked before idempotency_key
    const itemId =
      typeof payload.inventory_item_id === 'string' ? payload.inventory_item_id.trim() : '';
    const qty = Number(payload.quantity_delta);
    const reason = typeof payload.reason === 'string' ? payload.reason.trim() : '';
    if (!itemId || !Number.isFinite(qty) || qty === 0 || !reason) {
      return {
        code: 'MISSING_REQUIRED_FIELDS',
        message: 'inventory_item_id, non-zero quantity_delta and reason are required.',
      };
    }

    // R04: idempotency_key required after type & field validation
    const idemp =
      typeof payload.idempotency_key === 'string' ? payload.idempotency_key.trim() : '';
    if (!idemp) {
      return {
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'IDEMPOTENCY_KEY_REQUIRED: idempotency_key is required for stock movements.',
      };
    }
    return null;
  }

  if (action === 'booking.create') {
    // R05: booking idempotency_key MUST be validated BEFORE gate evaluation
    const idemp =
      typeof payload.idempotency_key === 'string' ? payload.idempotency_key.trim() : '';
    if (!idemp) {
      return {
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'idempotency_key is required.',
      };
    }
    return null;
  }

  if (action === 'booking.confirm') {
    // R06: booking_id required
    const bookingId = typeof payload.booking_id === 'string' ? payload.booking_id.trim() : '';
    if (!bookingId) {
      return {
        code: 'BOOKING_ID_REQUIRED',
        message: 'BOOKING_ID_REQUIRED: booking_id is required.',
      };
    }
    return null;
  }

  if (action === 'occupancy.check_in' || action === 'occupancy.check_out') {
    const bookingId = typeof payload.booking_id === 'string' ? payload.booking_id.trim() : '';
    if (!bookingId) {
      return {
        code: 'BOOKING_ID_REQUIRED',
        message: 'booking_id is required.',
      };
    }
    return null;
  }

  if (action === 'housekeeping.complete') {
    const taskId =
      typeof payload.housekeeping_task_id === 'string'
        ? payload.housekeeping_task_id.trim()
        : '';
    if (!taskId) {
      return {
        code: 'HOUSEKEEPING_TASK_ID_REQUIRED',
        message: 'housekeeping_task_id is required.',
      };
    }
    return null;
  }

  if (action === 'admin.menu.category.save' || action === 'admin.menu.item.save') {
    const name = typeof payload.name === 'string' ? payload.name.trim() : '';
    if (!name) {
      return { code: 'NAME_REQUIRED', message: 'name is required.' };
    }
    return null;
  }

  if (action === 'admin.qr.route.save') {
    const qrId = typeof payload.qr_id === 'string' ? payload.qr_id.trim() : '';
    if (!qrId) {
      return { code: 'QR_ID_REQUIRED', message: 'qr_id is required.' };
    }
    return null;
  }

  return null;
}

// ============================================================
// UPSTREAM RESPONSE PARSING & ERROR CLASSIFICATION (BFF-05)
// ============================================================

export interface UpstreamCallResult {
  httpStatus: number;
  ok: boolean;
  data: unknown;
  error: {
    code: string;
    message: string;
    upstreamStatus?: number;
    details?: Record<string, unknown>;
  } | null;
}

function classifyUpstreamErrorCode(message: string): string {
  const upper = message.toUpperCase();
  if (upper.includes('IDEMPOTENCY_KEY_CONFLICT')) return 'IDEMPOTENCY_KEY_CONFLICT';
  if (upper.includes('IDEMPOTENCY_KEY_REQUIRED')) return 'IDEMPOTENCY_KEY_REQUIRED';
  if (upper.includes('PAYMENT_NOT_VERIFIED')) return 'PAYMENT_NOT_VERIFIED';
  if (upper.includes('BOOKING_ID_REQUIRED')) return 'BOOKING_ID_REQUIRED';
  if (upper.includes('GATE_DISABLED') || upper.includes('BOOKING_CREATION_DISABLED')) {
    return 'PRODUCTION_GATE_DISABLED';
  }
  if (upper.includes('NEGATIVE_STOCK') || upper.includes('INSUFFICIENT_STOCK')) {
    return 'INSUFFICIENT_STOCK';
  }
  if (upper.includes('INVALID MOVEMENT_TYPE')) return 'INVALID_MOVEMENT_TYPE';
  if (upper.includes('UNAUTHORIZED') || upper.includes('INVALID_API_KEY')) {
    return 'UPSTREAM_UNAUTHORIZED';
  }
  return 'UPSTREAM_ERROR';
}

async function parseUpstreamResponse(
  res: globalThis.Response,
  apiKey: string
): Promise<UpstreamCallResult> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const rawText = await res.text();
  const cleanText = redactString(rawText, [apiKey]);

  // Empty upstream response -> 502 without returning raw payload
  if (!cleanText.trim()) {
    recordUpstreamContact(false, res.status);
    return {
      httpStatus: 502,
      ok: false,
      data: null,
      error: {
        code: 'UPSTREAM_EMPTY_RESPONSE',
        message: 'Apps Script /exec returned an empty response body.',
        upstreamStatus: res.status,
      },
    };
  }

  // Unexpected non-JSON content type -> 502 (never leak raw HTML)
  if (contentType && !contentType.includes('json')) {
    recordUpstreamContact(false, res.status);
    return {
      httpStatus: 502,
      ok: false,
      data: null,
      error: {
        code: 'UPSTREAM_INVALID_CONTENT_TYPE',
        message: 'Apps Script /exec returned an unexpected non-JSON content type.',
        upstreamStatus: res.status,
      },
    };
  }

  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(cleanText) as Record<string, unknown>;
  } catch {
    recordUpstreamContact(false, res.status);
    return {
      httpStatus: 502,
      ok: false,
      data: null,
      error: {
        code: 'UPSTREAM_INVALID_JSON',
        message: 'Apps Script /exec did not return valid JSON.',
        upstreamStatus: res.status,
      },
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    recordUpstreamContact(false, res.status);
    return {
      httpStatus: 502,
      ok: false,
      data: null,
      error: {
        code: 'UPSTREAM_INVALID_JSON',
        message: 'Apps Script /exec returned a malformed response envelope.',
        upstreamStatus: res.status,
      },
    };
  }

  if (!res.ok || parsed.ok === false) {
    // Upstream responded with valid JSON (app error or HTTP 4xx/5xx)
    recordUpstreamContact(res.status < 500, res.status);
    const msg: string =
      (typeof parsed.error === 'string' && parsed.error) ||
      (parsed.error &&
      typeof parsed.error === 'object' &&
      typeof (parsed.error as Record<string, unknown>).message === 'string'
        ? String((parsed.error as Record<string, unknown>).message)
        : '') ||
      (typeof parsed.message === 'string' ? parsed.message : '') ||
      `Apps Script returned HTTP ${res.status}.`;
    return {
      httpStatus: res.ok ? 400 : res.status >= 400 && res.status < 600 ? res.status : 502,
      ok: false,
      data: null,
      error: {
        code: classifyUpstreamErrorCode(msg),
        message: redactString(msg, [apiKey]),
        upstreamStatus: res.status,
      },
    };
  }

  recordUpstreamContact(true, res.status);
  const dataPayload = 'data' in parsed ? parsed.data : parsed;
  return { httpStatus: 200, ok: true, data: dataPayload, error: null };
}

function mapFetchException(err: unknown): UpstreamCallResult {
  const isAbort = err instanceof Error && err.name === 'AbortError';
  recordUpstreamContact(false, null);
  return {
    // BFF-05: Timeout/abort -> 504; network/DNS/connection failure -> 502
    httpStatus: isAbort ? 504 : 502,
    ok: false,
    data: null,
    error: {
      code: isAbort ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_NETWORK_ERROR',
      message: isAbort
        ? 'Apps Script /exec request timed out.'
        : 'Failed to reach the configured Apps Script /exec endpoint.',
    },
  };
}

// ============================================================
// UPSTREAM FORWARDERS (BFF-10 TRANSPORT CONTRACT)
// ============================================================

export async function forwardGetToAppsScript(
  action: WestviewGetAction,
  params: Record<string, string | undefined>,
  requestId?: string
): Promise<UpstreamCallResult> {
  const startedAt = Date.now();
  if (!GET_ACTION_SET.has(action)) {
    return {
      httpStatus: 400,
      ok: false,
      data: null,
      error: { code: 'UNKNOWN_ACTION', message: `Unsupported GET action: ${action}` },
    };
  }

  let safeCfg: { execUrl: string; apiKey: string };
  try {
    safeCfg = resolveSafeExecUrl();
  } catch (err) {
    const code = err instanceof Error ? err.message : 'APPS_SCRIPT_NOT_CONFIGURED';
    const envStatus = getWestviewExecEnvStatus();
    logBffEvent('warn', 'bff.upstream.unconfigured', {
      requestId,
      action,
      method: 'GET',
      httpStatus: 503,
      errorCode: code,
      durationMs: Date.now() - startedAt,
    });
    return {
      httpStatus: 503,
      ok: false,
      data: null,
      error: {
        code,
        message:
          code === 'APPS_SCRIPT_NOT_CONFIGURED'
            ? `Apps Script /exec backend is not configured. Missing server env var(s): ${envStatus.missingVars.join(', ')}.`
            : 'Configured WESTVIEW_APPS_SCRIPT_EXEC_URL is invalid or blocked by security policy.',
        details: { missingEnvVars: envStatus.missingVars },
      },
    };
  }

  // BFF-10: Public Apps Script GET request — query params carry action & fields only.
  // Do NOT send pretend API-key HTTP headers on GET.
  const target = new URL(safeCfg.execUrl);
  target.searchParams.set('action', action);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') {
      target.searchParams.set(k, v);
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), getUpstreamTimeoutMs());

  try {
    const res = await fetch(target.toString(), {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    const result = await parseUpstreamResponse(res, safeCfg.apiKey);
    logBffEvent(result.ok ? 'info' : 'warn', 'bff.upstream.get', {
      requestId,
      action,
      method: 'GET',
      httpStatus: result.httpStatus,
      upstreamStatus: res.status,
      errorCode: result.error?.code,
      durationMs: Date.now() - startedAt,
    });
    return result;
  } catch (err) {
    const result = mapFetchException(err);
    logBffEvent('error', 'bff.upstream.get_failed', {
      requestId,
      action,
      method: 'GET',
      httpStatus: result.httpStatus,
      errorCode: result.error?.code,
      durationMs: Date.now() - startedAt,
    });
    return result;
  } finally {
    clearTimeout(timeout);
  }
}

export async function forwardPostToAppsScript(
  action: WestviewPostAction,
  payload: Record<string, unknown>,
  requestId?: string
): Promise<UpstreamCallResult> {
  const startedAt = Date.now();
  if (!POST_ACTION_SET.has(action)) {
    return {
      httpStatus: 400,
      ok: false,
      data: null,
      error: { code: 'UNKNOWN_ACTION', message: `Unsupported POST action: ${action}` },
    };
  }

  let safeCfg: { execUrl: string; apiKey: string };
  try {
    safeCfg = resolveSafeExecUrl();
  } catch (err) {
    const code = err instanceof Error ? err.message : 'APPS_SCRIPT_NOT_CONFIGURED';
    const envStatus = getWestviewExecEnvStatus();
    logBffEvent('warn', 'bff.upstream.unconfigured', {
      requestId,
      action,
      method: 'POST',
      httpStatus: 503,
      errorCode: code,
      durationMs: Date.now() - startedAt,
    });
    return {
      httpStatus: 503,
      ok: false,
      data: null,
      error: {
        code,
        message:
          code === 'APPS_SCRIPT_NOT_CONFIGURED'
            ? `Apps Script /exec backend is not configured. Missing server env var(s): ${envStatus.missingVars.join(', ')}.`
            : 'Configured WESTVIEW_APPS_SCRIPT_EXEC_URL is invalid or blocked by security policy.',
        details: { missingEnvVars: envStatus.missingVars },
      },
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), getUpstreamTimeoutMs());

  // BFF-10: Protected server-to-server POST carries `api_key` in the JSON payload.
  // Never retried automatically for non-idempotent safety.
  const upstreamBody = {
    action,
    api_key: safeCfg.apiKey,
    payload,
  };

  try {
    const res = await fetch(safeCfg.execUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(upstreamBody),
      redirect: 'follow',
      signal: controller.signal,
    });
    const result = await parseUpstreamResponse(res, safeCfg.apiKey);
    logBffEvent(result.ok ? 'info' : 'warn', 'bff.upstream.post', {
      requestId,
      action,
      method: 'POST',
      httpStatus: result.httpStatus,
      upstreamStatus: res.status,
      errorCode: result.error?.code,
      durationMs: Date.now() - startedAt,
    });
    return result;
  } catch (err) {
    const result = mapFetchException(err);
    logBffEvent('error', 'bff.upstream.post_failed', {
      requestId,
      action,
      method: 'POST',
      httpStatus: result.httpStatus,
      errorCode: result.error?.code,
      durationMs: Date.now() - startedAt,
    });
    return result;
  } finally {
    clearTimeout(timeout);
  }
}
