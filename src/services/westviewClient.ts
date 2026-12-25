/**
 * Westview Apartments v6.1 — Centralized Frontend API Client (FE-01 through FE-10)
 *
 * Single frontend access layer for the authoritative 23-action `/api/v6` Express BFF.
 * - NEVER calls Google Apps Script /exec directly from the browser.
 * - NEVER embeds, stores, or transmits WESTVIEW_API_KEY, cookies, or session secrets.
 * - Enforces no-store cache, AbortController timeout, strict envelope validation,
 *   HTTP 401 session-expiry handling (distinct from 403 permission denial),
 *   duplicate-submission protection on concurrent POSTs, and safe redacted diagnostics.
 * - Retries ONLY safe read operations when explicitly requested (never auto-retries POST).
 */
import type {
  BookingAvailabilityQuery,
  BookingAvailabilityResponse,
  BookingConfirmRequest,
  BookingConfirmResponse,
  BookingCreateRequest,
  BookingCreateResponse,
  BookingListRequest,
  BookingRecord,
  HealthResponse,
  HousekeepingCompleteRequest,
  HousekeepingCompleteResponse,
  HousekeepingListRequest,
  HousekeepingTask,
  InventoryDashboardResponse,
  InventoryItem,
  InventoryListRequest,
  InventoryMoveRequest,
  InventoryMoveResponse,
  InventoryMovementListRequest,
  InventoryMovementListResponse,
  MenuCatalogueQuery,
  MenuCatalogueResponse,
  MenuCategoryRecord,
  MenuCategorySaveRequest,
  MenuItemRecord,
  MenuItemSaveRequest,
  OccupancyCheckInRequest,
  OccupancyCheckInResponse,
  OccupancyCheckOutRequest,
  OccupancyCheckOutResponse,
  OccupancyListRequest,
  OccupancyRecord,
  QrResolveQuery,
  QrResolveResponse,
  QrRouteRecord,
  QrRouteSaveRequest,
  ReadinessResponse,
  WestviewAction,
  WestviewBffResponse,
} from '../types/westview';

export const WESTVIEW_BFF_BASE_PATH = '/api/v6' as const;
export const DEFAULT_REQUEST_TIMEOUT_MS = 20_000;
const MAX_DIAGNOSTIC_LOG_ENTRIES = 25;

export type ClientErrorKind =
  | 'service_unavailable'
  | 'feature_disabled'
  | 'unauthorized'
  | 'forbidden'
  | 'validation'
  | 'not_found'
  | 'timeout'
  | 'network'
  | 'conflict'
  | 'server_error';

export interface SafeClientDiagnosticEntry {
  timestamp: string;
  requestId: string;
  action: WestviewAction | 'api.v6.notFound';
  method: 'GET' | 'POST';
  httpStatus: number;
  ok: boolean;
  errorCode: string | null;
  errorKind: ClientErrorKind | null;
  durationMs: number;
  configured: boolean;
}

export interface SessionExpiredContext {
  action: WestviewAction;
  requestId: string;
  message: string;
}

export interface ClientRequestOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  dedupeKey?: string;
}

export interface NormalizedClientResult<T> extends WestviewBffResponse<T> {
  httpStatus: number;
  errorKind: ClientErrorKind | null;
  durationMs: number;
}

type SessionExpiredListener = (ctx: SessionExpiredContext) => void;
type DiagnosticListener = (entry: SafeClientDiagnosticEntry) => void;

let sessionExpiredListener: SessionExpiredListener | null = null;
let diagnosticListener: DiagnosticListener | null = null;
const diagnosticHistory: SafeClientDiagnosticEntry[] = [];
const inFlightPosts = new Set<string>();

export function setSessionExpiredHandler(listener: SessionExpiredListener | null): void {
  sessionExpiredListener = listener;
}

export function setClientDiagnosticSink(listener: DiagnosticListener | null): void {
  diagnosticListener = listener;
}

export function getRecentClientDiagnostics(): readonly SafeClientDiagnosticEntry[] {
  return [...diagnosticHistory];
}

export function clearClientDiagnostics(): void {
  diagnosticHistory.length = 0;
}

export function clearInFlightPostLocksForTest(): void {
  inFlightPosts.clear();
}

export function createIdempotencyKey(prefix = 'wv'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}

export function redactClientMessage(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [REDACTED]')
    .replace(/(api_key|apiKey|passcode|password|token|cookie|session)=([^&\s;]+)/gi, '$1=[REDACTED]');
}

export function classifyClientError(
  httpStatus: number,
  errorCode?: string | null
): ClientErrorKind {
  const code = (errorCode || '').toUpperCase();
  if (httpStatus === 401 || code === 'UNAUTHORIZED' || code === 'UPSTREAM_UNAUTHORIZED') {
    return 'unauthorized';
  }
  if (code === 'PRODUCTION_GATE_DISABLED' || code === 'BOOKING_CREATION_DISABLED' || code === 'GATE_DISABLED') {
    return 'feature_disabled';
  }
  if (httpStatus === 403 || code === 'FORBIDDEN' || code === 'CSRF_REJECTED') {
    return 'forbidden';
  }
  if (httpStatus === 404 || code === 'UNKNOWN_V6_ACTION' || code === 'NOT_FOUND') {
    return 'not_found';
  }
  if (httpStatus === 409 || code === 'IDEMPOTENCY_KEY_CONFLICT' || code === 'DUPLICATE_IN_FLIGHT') {
    return 'conflict';
  }
  if (httpStatus === 504 || code === 'UPSTREAM_TIMEOUT' || code === 'REQUEST_TIMEOUT') {
    return 'timeout';
  }
  if (code === 'NETWORK_ERROR') {
    return 'network';
  }
  if (
    httpStatus === 502 ||
    httpStatus === 503 ||
    code === 'APPS_SCRIPT_NOT_CONFIGURED' ||
    code === 'UPSTREAM_NETWORK_ERROR' ||
    code === 'UPSTREAM_INVALID_JSON' ||
    code === 'UPSTREAM_EMPTY_RESPONSE' ||
    code === 'UPSTREAM_INVALID_CONTENT_TYPE' ||
    code === 'INVALID_BFF_RESPONSE'
  ) {
    return 'service_unavailable';
  }
  if (httpStatus >= 400 && httpStatus < 500) {
    return 'validation';
  }
  return 'server_error';
}

export function isRetryableReadResult(result: NormalizedClientResult<unknown>): boolean {
  if (result.ok || result.meta.method !== 'GET') return false;
  return (
    result.errorKind === 'service_unavailable' ||
    result.errorKind === 'timeout' ||
    result.errorKind === 'network' ||
    result.errorKind === 'server_error'
  );
}

function recordDiagnostic(entry: SafeClientDiagnosticEntry): void {
  diagnosticHistory.unshift(entry);
  if (diagnosticHistory.length > MAX_DIAGNOSTIC_LOG_ENTRIES) {
    diagnosticHistory.length = MAX_DIAGNOSTIC_LOG_ENTRIES;
  }
  if (diagnosticListener) {
    diagnosticListener(entry);
  }
}

function isValidV6Envelope(raw: unknown): raw is WestviewBffResponse<unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.ok !== 'boolean') return false;
  if (!('data' in obj) || !('error' in obj)) return false;
  const meta = obj.meta;
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return false;
  const m = meta as Record<string, unknown>;
  return (
    typeof m.action === 'string' &&
    (m.method === 'GET' || m.method === 'POST') &&
    typeof m.timestamp === 'string' &&
    typeof m.configured === 'boolean' &&
    (m.upstreamSource === 'google_apps_script_exec' || m.upstreamSource === 'unconfigured') &&
    typeof m.requestId === 'string'
  );
}

function makeClientFallback<T>(
  action: WestviewAction,
  method: 'GET' | 'POST',
  httpStatus: number,
  code: string,
  message: string,
  durationMs: number
): NormalizedClientResult<T> {
  const safeMessage = redactClientMessage(message);
  const errorKind = classifyClientError(httpStatus, code);
  const requestId = `CLIENT-${Date.now().toString(36).toUpperCase()}`;
  const result: NormalizedClientResult<T> = {
    ok: false,
    data: null,
    error: { code, message: safeMessage },
    meta: {
      action,
      method,
      timestamp: new Date().toISOString(),
      configured: false,
      upstreamSource: 'unconfigured',
      requestId,
    },
    httpStatus,
    errorKind,
    durationMs,
  };
  recordDiagnostic({
    timestamp: result.meta.timestamp,
    requestId,
    action,
    method,
    httpStatus,
    ok: false,
    errorCode: code,
    errorKind,
    durationMs,
    configured: false,
  });
  return result;
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') qs.set(k, String(v));
  }
  const str = qs.toString();
  return str ? `?${str}` : '';
}

async function callBff<T>(
  action: WestviewAction,
  method: 'GET' | 'POST',
  bffPath: string,
  body?: unknown,
  options: ClientRequestOptions = {}
): Promise<NormalizedClientResult<T>> {
  if (!bffPath.startsWith(`${WESTVIEW_BFF_BASE_PATH}/`)) {
    throw new Error(`Invalid BFF path: must start with ${WESTVIEW_BFF_BASE_PATH}/`);
  }
  const startedAt = Date.now();
  const url = bffPath;
  const lockKey = method === 'POST' ? options.dedupeKey || `${method}:${bffPath}` : null;

  // FE-06: Duplicate-submission protection for concurrent identical POST requests
  if (lockKey && inFlightPosts.has(lockKey)) {
    return makeClientFallback<T>(
      action,
      method,
      409,
      'DUPLICATE_IN_FLIGHT',
      'A matching request is already in progress. Please wait before submitting again.',
      0
    );
  }
  if (lockKey) inFlightPosts.add(lockKey);

  const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) {
      clearTimeout(timer);
      if (lockKey) inFlightPosts.delete(lockKey);
      return makeClientFallback<T>(
        action,
        method,
        499,
        'REQUEST_ABORTED',
        'Request was cancelled.',
        Date.now() - startedAt
      );
    }
    options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
  }

  try {
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        credentials: 'include',
        cache: 'no-store',
        headers,
        body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
        signal: controller.signal,
      });
    } catch (err) {
      const durationMs = Date.now() - startedAt;
      if (timedOut) {
        return makeClientFallback<T>(
          action,
          method,
          504,
          'REQUEST_TIMEOUT',
          'The request timed out. Please check your connection and try again.',
          durationMs
        );
      }
      if (err instanceof Error && err.name === 'AbortError') {
        return makeClientFallback<T>(
          action,
          method,
          499,
          'REQUEST_ABORTED',
          'Request was cancelled.',
          durationMs
        );
      }
      return makeClientFallback<T>(
        action,
        method,
        0,
        'NETWORK_ERROR',
        'Unable to reach the server. Check your internet connection and try again.',
        durationMs
      );
    }

    let rawJson: unknown;
    try {
      rawJson = await res.json();
    } catch {
      return makeClientFallback<T>(
        action,
        method,
        res.status || 502,
        'INVALID_BFF_RESPONSE',
        `Service temporarily unavailable. Unexpected response format (HTTP ${res.status}).`,
        Date.now() - startedAt
      );
    }

    if (!isValidV6Envelope(rawJson)) {
      return makeClientFallback<T>(
        action,
        method,
        res.status || 502,
        'INVALID_BFF_RESPONSE',
        'Service temporarily unavailable. Invalid response envelope received.',
        Date.now() - startedAt
      );
    }

    const durationMs = Date.now() - startedAt;
    const envelope = rawJson as WestviewBffResponse<T>;
    const safeError = envelope.error
      ? { ...envelope.error, message: redactClientMessage(envelope.error.message) }
      : null;
    const errorKind = envelope.ok ? null : classifyClientError(res.status, safeError?.code);

    const normalized: NormalizedClientResult<T> = {
      ...envelope,
      error: safeError,
      httpStatus: res.status,
      errorKind,
      durationMs,
    };

    recordDiagnostic({
      timestamp: envelope.meta.timestamp,
      requestId: envelope.meta.requestId,
      action: envelope.meta.action,
      method: envelope.meta.method,
      httpStatus: res.status,
      ok: envelope.ok,
      errorCode: safeError?.code ?? null,
      errorKind,
      durationMs,
      configured: envelope.meta.configured,
    });

    // FE-05: Trigger session-expiry handler strictly on HTTP 401 — NEVER on 403 permission denial
    if (res.status === 401 && sessionExpiredListener) {
      sessionExpiredListener({
        action,
        requestId: envelope.meta.requestId,
        message: 'Your staff session has expired. Please sign in again.',
      });
    }

    return normalized;
  } finally {
    clearTimeout(timer);
    if (options.signal) {
      options.signal.removeEventListener('abort', onExternalAbort);
    }
    if (lockKey) {
      inFlightPosts.delete(lockKey);
    }
  }
}

/**
 * FE-06: Safe retry helper strictly for GET operations.
 * Refuses to auto-retry POST calls so non-idempotent mutations are never duplicated.
 */
export async function retrySafeRead<T>(
  fn: () => Promise<NormalizedClientResult<T>>,
  maxRetries = 1
): Promise<NormalizedClientResult<T>> {
  let result = await fn();
  let attempt = 0;
  while (attempt < maxRetries && isRetryableReadResult(result)) {
    attempt += 1;
    result = await fn();
  }
  return result;
}

export const westviewClient = {
  // ============================================================
  // 5 AUTHORITATIVE GET ACTIONS
  // ============================================================
  health: (opts?: ClientRequestOptions) =>
    callBff<HealthResponse>('health', 'GET', '/api/v6/health', undefined, opts),

  readiness: (opts?: ClientRequestOptions) =>
    callBff<ReadinessResponse>('readiness', 'GET', '/api/v6/readiness', undefined, opts),

  qrResolve: (query: QrResolveQuery, opts?: ClientRequestOptions) =>
    callBff<QrResolveResponse>(
      'qr.resolve',
      'GET',
      `/api/v6/qr/resolve${buildQuery({ token: query.token })}`,
      undefined,
      opts
    ),

  menuCatalogue: (query: MenuCatalogueQuery = {}, opts?: ClientRequestOptions) =>
    callBff<MenuCatalogueResponse>(
      'menu.catalogue',
      'GET',
      `/api/v6/menu/catalogue${buildQuery({
        department: query.department,
        category: query.category,
        search: query.search,
      })}`,
      undefined,
      opts
    ),

  bookingAvailability: (query: BookingAvailabilityQuery, opts?: ClientRequestOptions) =>
    callBff<BookingAvailabilityResponse>(
      'booking.availability',
      'GET',
      `/api/v6/booking/availability${buildQuery({
        check_in_date: query.check_in_date,
        check_out_date: query.check_out_date,
        room_id: query.room_id,
        adults: query.adults,
        children: query.children,
      })}`,
      undefined,
      opts
    ),

  // ============================================================
  // 18 AUTHORITATIVE POST ACTIONS (never auto-retried)
  // ============================================================
  bookingCreate: (payload: BookingCreateRequest, opts?: ClientRequestOptions) =>
    callBff<BookingCreateResponse>('booking.create', 'POST', '/api/v6/booking/create', payload, opts),

  bookingConfirm: (payload: BookingConfirmRequest, opts?: ClientRequestOptions) =>
    callBff<BookingConfirmResponse>('booking.confirm', 'POST', '/api/v6/booking/confirm', payload, opts),

  bookingList: (payload: BookingListRequest = {}, opts?: ClientRequestOptions) =>
    callBff<BookingRecord[]>('booking.list', 'POST', '/api/v6/booking/list', payload, opts),

  occupancyCheckIn: (payload: OccupancyCheckInRequest, opts?: ClientRequestOptions) =>
    callBff<OccupancyCheckInResponse>('occupancy.check_in', 'POST', '/api/v6/occupancy/check_in', payload, opts),

  occupancyCheckOut: (payload: OccupancyCheckOutRequest, opts?: ClientRequestOptions) =>
    callBff<OccupancyCheckOutResponse>('occupancy.check_out', 'POST', '/api/v6/occupancy/check_out', payload, opts),

  occupancyList: (payload: OccupancyListRequest = {}, opts?: ClientRequestOptions) =>
    callBff<OccupancyRecord[]>('occupancy.list', 'POST', '/api/v6/occupancy/list', payload, opts),

  housekeepingList: (payload: HousekeepingListRequest = {}, opts?: ClientRequestOptions) =>
    callBff<HousekeepingTask[]>('housekeeping.list', 'POST', '/api/v6/housekeeping/list', payload, opts),

  housekeepingComplete: (payload: HousekeepingCompleteRequest, opts?: ClientRequestOptions) =>
    callBff<HousekeepingCompleteResponse>(
      'housekeeping.complete',
      'POST',
      '/api/v6/housekeeping/complete',
      payload,
      opts
    ),

  inventoryList: (payload: InventoryListRequest = {}, opts?: ClientRequestOptions) =>
    callBff<InventoryItem[]>('inventory.list', 'POST', '/api/v6/inventory/list', payload, opts),

  inventoryDashboard: (opts?: ClientRequestOptions) =>
    callBff<InventoryDashboardResponse>('inventory.dashboard', 'POST', '/api/v6/inventory/dashboard', {}, opts),

  inventoryMove: (payload: InventoryMoveRequest, opts?: ClientRequestOptions) =>
    callBff<InventoryMoveResponse>('inventory.move', 'POST', '/api/v6/inventory/move', payload, opts),

  inventoryMovementList: (payload: InventoryMovementListRequest = {}, opts?: ClientRequestOptions) =>
    callBff<InventoryMovementListResponse>(
      'inventory.movement.list',
      'POST',
      '/api/v6/inventory/movement/list',
      payload,
      opts
    ),

  adminMenuCategoryList: (opts?: ClientRequestOptions) =>
    callBff<MenuCategoryRecord[]>('admin.menu.category.list', 'POST', '/api/v6/admin/menu/category/list', {}, opts),

  adminMenuCategorySave: (payload: MenuCategorySaveRequest, opts?: ClientRequestOptions) =>
    callBff<MenuCategoryRecord>('admin.menu.category.save', 'POST', '/api/v6/admin/menu/category/save', payload, opts),

  adminMenuItemList: (opts?: ClientRequestOptions) =>
    callBff<MenuItemRecord[]>('admin.menu.item.list', 'POST', '/api/v6/admin/menu/item/list', {}, opts),

  adminMenuItemSave: (payload: MenuItemSaveRequest, opts?: ClientRequestOptions) =>
    callBff<MenuItemRecord>('admin.menu.item.save', 'POST', '/api/v6/admin/menu/item/save', payload, opts),

  adminQrRouteList: (opts?: ClientRequestOptions) =>
    callBff<QrRouteRecord[]>('admin.qr.route.list', 'POST', '/api/v6/admin/qr/route/list', {}, opts),

  adminQrRouteSave: (payload: QrRouteSaveRequest, opts?: ClientRequestOptions) =>
    callBff<QrRouteRecord>('admin.qr.route.save', 'POST', '/api/v6/admin/qr/route/save', payload, opts),
};
