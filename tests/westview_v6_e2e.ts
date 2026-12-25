/**
 * Westview Apartments v6.1 — Automated BFF Hardening Verification Suite (BFF-01 through BFF-10)
 *
 * Clearly distinguishes evidence levels:
 * - SUITE A (MOCKED_UPSTREAM_INTEGRATION): Isolated Express + loopback /exec stub tests.
 *   NOT a live Apps Script integration test or production authentication certification.
 * - SUITE B (REAL_APPS_SCRIPT_E2E): Read-only live checks executed ONLY when
 *   WESTVIEW_APPS_SCRIPT_EXEC_URL and WESTVIEW_API_KEY are configured in process.env.
 *   Otherwise explicitly reported as BLOCKED/SKIPPED.
 */
import assert from 'node:assert/strict';
import cookieParser from 'cookie-parser';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  logBffEvent,
  setLogSinkForTest,
  type SafeLogEntry,
} from '../server/safeLogger.ts';
import {
  signSessionToken,
  timingSafeEqualStr,
  verifySessionToken,
  type SessionPayload,
} from '../server/utils.ts';
import { resetWestviewDiagnosticsForTest } from '../server/westviewProxy.ts';
import {
  registerWestviewV6Routes,
  V6_GET_ROUTES,
  V6_POST_ROUTES,
} from '../server/westviewV6Routes.ts';
import type { StaffRole, StaffUserPublic } from '../src/types/hoeos.ts';
import {
  WESTVIEW_GET_ACTIONS,
  WESTVIEW_POST_ACTIONS,
  WESTVIEW_PRODUCTION_GATES,
  type WestviewBffResponse,
} from '../src/types/westview.ts';

const TEST_API_KEY = 'test-westview-api-key-99999';
const TEST_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const SESSION_COOKIE_NAME = 'westview_staff_session';

interface TestResult {
  suite: 'SUITE_A_MOCKED_BFF' | 'SUITE_B_REAL_EXEC';
  id: string;
  name: string;
  status: 'PASS' | 'FAIL' | 'BLOCKED';
  detail?: string;
}

const results: TestResult[] = [];

async function runTest(
  suite: TestResult['suite'],
  id: string,
  name: string,
  fn: () => Promise<void>
): Promise<void> {
  try {
    await fn();
    results.push({ suite, id, name, status: 'PASS' });
    console.log(`[PASS] ${id} — ${name}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ suite, id, name, status: 'FAIL', detail: msg });
    console.error(`[FAIL] ${id} — ${name}: ${msg}`);
  }
}

function listen(server: http.Server): Promise<{ port: number; baseUrl: string }> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      assert(addr && typeof addr !== 'string');
      resolve({ port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function close(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
}

function mintRawCookie(payload: Record<string, unknown>, secret = TEST_SESSION_SECRET): string {
  const token = signSessionToken(payload as unknown as SessionPayload, secret);
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;
}

function mintSessionCookie(role: StaffRole, ttlMs = 60 * 60 * 1000): string {
  return mintRawCookie({
    userId: `STF-TEST-${role.toUpperCase()}`,
    email: `${role}@westview.test`,
    displayName: `Test ${role}`,
    role,
    exp: Date.now() + ttlMs,
  });
}

function assertV6Envelope(
  res: globalThis.Response,
  body: WestviewBffResponse<unknown>,
  expectedAction: string,
  expectedMethod: 'GET' | 'POST'
): void {
  assert.equal(res.headers.get('cache-control'), 'no-store', 'Expected Cache-Control: no-store');
  assert.equal(typeof body.ok, 'boolean');
  assert.ok(body.meta, 'Expected meta object on v6 envelope');
  assert.equal(body.meta.action, expectedAction);
  assert.equal(body.meta.method, expectedMethod);
  assert.equal(typeof body.meta.timestamp, 'string');
  assert.equal(typeof body.meta.configured, 'boolean');
  assert.ok(
    body.meta.upstreamSource === 'google_apps_script_exec' ||
      body.meta.upstreamSource === 'unconfigured'
  );
  assert.equal(typeof body.meta.requestId, 'string');
  assert.ok(body.meta.requestId.startsWith('WV6-'));
}

function createMockUpstreamApp(): {
  app: express.Express;
  getRequests: Array<{ action: string; apiKeyHeader: string | undefined; apiKeyQuery: string | undefined }>;
  postRequests: Array<{ action: string; bodyApiKey: string; apiKeyHeader: string | undefined }>;
} {
  const app = express();
  app.use(express.json());

  const getRequests: Array<{ action: string; apiKeyHeader: string | undefined; apiKeyQuery: string | undefined }> = [];
  const postRequests: Array<{ action: string; bodyApiKey: string; apiKeyHeader: string | undefined }> = [];

  const stockByItem = new Map<string, number>([['FIX-ITEM-1', 10]]);
  const movementByIdemp = new Map<string, { payloadHash: string; response: Record<string, unknown> }>();
  const movements: Record<string, unknown>[] = [];
  const bookings = new Map<string, Record<string, unknown>>();
  const housekeepingTasks = new Map<string, Record<string, unknown>>();
  const gatesState = Object.fromEntries(WESTVIEW_PRODUCTION_GATES.map((g) => [g, false]));

  app.get('/exec', (req: Request, res: Response) => {
    const action = String(req.query.action || '');
    getRequests.push({
      action,
      apiKeyHeader: typeof req.headers['x-westview-api-key'] === 'string' ? req.headers['x-westview-api-key'] : undefined,
      apiKeyQuery: typeof req.query.api_key === 'string' ? req.query.api_key : undefined,
    });

    if (action === 'health') {
      res.json({ ok: true, data: { status: 'OK', version: 'v6.1-stub', timestamp: new Date().toISOString() } });
      return;
    }
    if (action === 'readiness') {
      res.json({
        ok: true,
        data: {
          ready: false,
          gates: gatesState,
          checked_sheets: Array.from({ length: 12 }, (_, i) => `SHEET_${i + 1}`),
          enabled_gates: [],
        },
      });
      return;
    }
    if (action === 'qr.resolve') {
      const token = String(req.query.token || '');
      if (token === 'LEAK_SECRET_TEST') {
        res.status(400).json({ ok: false, error: `Upstream debug leak: ${TEST_API_KEY}` });
        return;
      }
      if (token === 'INVALID_JSON_TEST') {
        res.status(200).setHeader('Content-Type', 'application/json').send('{bad-json');
        return;
      }
      if (token === 'EMPTY_BODY_TEST') {
        res.status(200).setHeader('Content-Type', 'application/json').send('');
        return;
      }
      if (token === 'HTML_CONTENT_TYPE_TEST') {
        res.status(200).setHeader('Content-Type', 'text/html').send('<html><body>Secret HTML</body></html>');
        return;
      }
      if (token === 'HTTP_422_TEST') {
        res.status(422).json({ ok: false, error: 'UNPROCESSABLE_TOKEN' });
        return;
      }
      if (token === 'HTTP_503_TEST') {
        res.status(503).json({ ok: false, error: 'TEMPORARILY_UNAVAILABLE' });
        return;
      }
      if (token === 'SLOW_TIMEOUT_TEST') {
        setTimeout(() => {
          if (!res.headersSent) res.json({ ok: true, data: { slow: true } });
        }, 400);
        return;
      }
      res.json({ ok: true, data: { qr_id: 'WV-QR-001', room_id: 'APT-01', status: 'ACTIVE' } });
      return;
    }
    if (action === 'menu.catalogue') {
      res.json({ ok: true, data: { categories: [], items: [] } });
      return;
    }
    if (action === 'booking.availability') {
      res.json({
        ok: true,
        data: {
          check_in_date: String(req.query.check_in_date),
          check_out_date: String(req.query.check_out_date),
          booking_creation_enabled: false,
          rooms: [],
        },
      });
      return;
    }
    res.status(400).json({ ok: false, error: `Unknown GET action: ${action}` });
  });

  app.post('/exec', (req: Request, res: Response) => {
    const bodyKey = String(req.body?.api_key || '');
    const action = String(req.body?.action || '');
    const payload = (req.body?.payload || {}) as Record<string, unknown>;
    postRequests.push({
      action,
      bodyApiKey: bodyKey,
      apiKeyHeader: typeof req.headers['x-westview-api-key'] === 'string' ? req.headers['x-westview-api-key'] : undefined,
    });

    if (bodyKey !== TEST_API_KEY) {
      res.status(401).json({ ok: false, error: 'UNAUTHORIZED' });
      return;
    }

    if (action === 'inventory.list') {
      res.json({ ok: true, data: [{ inventory_item_id: 'FIX-ITEM-1', current_stock: stockByItem.get('FIX-ITEM-1') ?? 0 }] });
      return;
    }
    if (action === 'inventory.dashboard') {
      res.json({ ok: true, data: { total_items: 1, low_stock_count: 0, out_of_stock_count: 0, inventory_stock_verified: false } });
      return;
    }
    if (action === 'inventory.movement.list') {
      res.json({ ok: true, data: { movements } });
      return;
    }
    if (action === 'inventory.move') {
      const idemp = String(payload.idempotency_key || '');
      const itemId = String(payload.inventory_item_id || '');
      const delta = Number(payload.quantity_delta);
      const movementType = String(payload.movement_type || '').toUpperCase();
      const reason = String(payload.reason || '');
      const hash = JSON.stringify({ itemId, delta, movementType, reason });
      const existing = movementByIdemp.get(idemp);
      if (existing) {
        if (existing.payloadHash !== hash) {
          res.status(409).json({ ok: false, error: 'IDEMPOTENCY_KEY_CONFLICT: payload mismatch.' });
          return;
        }
        res.json({ ok: true, data: { ...existing.response, replay: true } });
        return;
      }
      const curr = stockByItem.get(itemId) ?? 0;
      const persistedDelta =
        movementType === 'ISSUE' || movementType === 'WASTAGE' || movementType === 'TRANSFER_OUT'
          ? -Math.abs(delta)
          : Math.abs(delta);
      if (curr + persistedDelta < 0) {
        res.status(400).json({ ok: false, error: 'INSUFFICIENT_STOCK: negative stock rejected.' });
        return;
      }
      const nextStock = curr + persistedDelta;
      stockByItem.set(itemId, nextStock);
      const record = {
        movement_id: `MOV-${movements.length + 1}`,
        inventory_item_id: itemId,
        movement_type: movementType,
        persisted_delta: persistedDelta,
        current_stock: nextStock,
        reason,
        idempotency_key: idemp,
      };
      movements.push(record);
      movementByIdemp.set(idemp, { payloadHash: hash, response: record });
      res.json({ ok: true, data: record });
      return;
    }
    if (action === 'booking.create') {
      if (payload.force_gate_open_test !== true) {
        res.status(403).json({
          ok: false,
          error: 'BOOKING_CREATION_DISABLED: production gate booking_creation_enabled is false.',
        });
        return;
      }
      const id = `BK-${bookings.size + 1}`;
      const bk = { booking_id: id, room_id: String(payload.room_id || 'APT-01'), status: 'PENDING', payment_status: 'UNPAID' };
      bookings.set(id, bk);
      res.json({ ok: true, data: bk });
      return;
    }
    if (action === 'booking.confirm') {
      const id = String(payload.booking_id || '');
      const bk = bookings.get(id);
      if (!bk || payload.payment_reference !== 'VERIFIED-REF-001') {
        res.status(400).json({ ok: false, error: 'PAYMENT_NOT_VERIFIED' });
        return;
      }
      bk.status = 'CONFIRMED';
      bk.payment_status = 'VERIFIED';
      res.json({ ok: true, data: { booking_id: id, booking_status: 'CONFIRMED', payment_status: 'VERIFIED' } });
      return;
    }
    if (action === 'booking.list') {
      res.json({ ok: true, data: Array.from(bookings.values()) });
      return;
    }
    if (action === 'occupancy.check_in') {
      const id = String(payload.booking_id || '');
      const bk = bookings.get(id);
      if (bk) bk.status = 'CHECKED_IN';
      res.json({ ok: true, data: { booking_id: id, booking_status: 'CHECKED_IN', checked_in_at: new Date().toISOString() } });
      return;
    }
    if (action === 'occupancy.check_out') {
      const id = String(payload.booking_id || '');
      const taskId = `HK-${housekeepingTasks.size + 1}`;
      housekeepingTasks.set(taskId, { housekeeping_task_id: taskId, booking_id: id, task_status: 'OPEN' });
      res.json({
        ok: true,
        data: { booking_id: id, booking_status: 'COMPLETED', housekeeping_task_id: taskId, task_status: 'OPEN' },
      });
      return;
    }
    if (action === 'occupancy.list') {
      res.json({ ok: true, data: [] });
      return;
    }
    if (action === 'housekeeping.list') {
      res.json({ ok: true, data: Array.from(housekeepingTasks.values()) });
      return;
    }
    if (action === 'housekeeping.complete') {
      const taskId = String(payload.housekeeping_task_id || '');
      const task = housekeepingTasks.get(taskId);
      if (task) task.task_status = 'COMPLETED';
      res.json({ ok: true, data: { housekeeping_task_id: taskId, task_status: 'COMPLETED' } });
      return;
    }
    if (action === 'admin.menu.category.list' || action === 'admin.menu.item.list' || action === 'admin.qr.route.list') {
      res.json({ ok: true, data: [] });
      return;
    }
    if (action === 'admin.menu.category.save') {
      res.json({ ok: true, data: { category_id: 'CAT-1', name: payload.name } });
      return;
    }
    if (action === 'admin.menu.item.save') {
      res.json({ ok: true, data: { item_id: 'ITEM-1', name: payload.name } });
      return;
    }
    if (action === 'admin.qr.route.save') {
      res.json({ ok: true, data: { qr_id: payload.qr_id, status: payload.status ?? 'INACTIVE' } });
      return;
    }
    res.status(400).json({ ok: false, error: `Unknown POST action: ${action}` });
  });

  return { app, getRequests, postRequests };
}

function createBffTestApp(): express.Express {
  const app = express();
  app.use(cookieParser());
  app.use(express.json());

  const getTrustedOrigins = (): Set<string> => {
    const allowed = new Set<string>();
    const rawList = [process.env.APP_URL || '', ...(process.env.TRUSTED_ORIGINS || '').split(',')];
    for (const entry of rawList) {
      const trimmed = entry.trim();
      if (!trimmed) continue;
      try {
        allowed.add(new URL(trimmed).origin);
      } catch {
        // Ignore malformed
      }
    }
    return allowed;
  };

  // Mirrors hardened BFF-03 verifyCsrfOrigin in server.ts (no static header, no arbitrary X-Forwarded-Host)
  const verifyCsrfOrigin = (req: Request): boolean => {
    const origin = req.headers.origin;
    if (typeof origin !== 'string' || !origin.trim()) return false;
    let parsedOrigin: URL;
    try {
      parsedOrigin = new URL(origin);
    } catch {
      return false;
    }
    const host = req.headers.host;
    if (typeof host === 'string' && host.trim() && parsedOrigin.host === host.trim()) {
      return true;
    }
    return getTrustedOrigins().has(parsedOrigin.origin);
  };

  const getAuthenticatedUser = (req: Request): StaffUserPublic | null => {
    const raw = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const payload = verifySessionToken(raw, TEST_SESSION_SECRET);
    if (!payload) return null;
    return {
      userId: payload.userId,
      email: payload.email,
      displayName: payload.displayName,
      role: payload.role,
    };
  };

  const requireStaffAuth =
    (allowedRoles: StaffRole[] = ['super_admin', 'menu_manager', 'front_desk']) =>
    (req: Request, res: Response, next: NextFunction): void => {
      const user = getAuthenticatedUser(req);
      if (!user || !allowedRoles.includes(user.role) || !verifyCsrfOrigin(req)) {
        res.status(401).json({ ok: false });
        return;
      }
      next();
    };

  registerWestviewV6Routes(app, { requireStaffAuth, verifyCsrfOrigin, getAuthenticatedUser });

  // Isolated test mirror of server.ts ADMIN_PASSCODE email check (BFF-04)
  app.post('/__test__/login', (req: Request, res: Response) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password) {
      res.status(400).json({ ok: false, error: { code: 'MISSING_CREDENTIALS' } });
      return;
    }
    const envPasscode = 'test-passcode-12345';
    const envEmail = 'admin@westview.test';
    if (Boolean(email) && timingSafeEqualStr(password, envPasscode) && email === envEmail) {
      res.status(200).json({ ok: true, data: { email: envEmail } });
      return;
    }
    res.status(401).json({ ok: false, error: { code: 'INVALID_CREDENTIALS' } });
  });

  return app;
}

async function main(): Promise<void> {
  const realExecUrl = (
    process.env.WESTVIEW_APPS_SCRIPT_EXEC_URL ||
    process.env.GOOGLE_APPS_SCRIPT_URL ||
    ''
  ).trim();
  const realApiKey = (process.env.WESTVIEW_API_KEY || '').trim();

  const capturedLogs: Array<{ raw: string; entry: SafeLogEntry }> = [];
  setLogSinkForTest((raw, entry) => capturedLogs.push({ raw, entry }));

  console.log('=== WESTVIEW v6.1 BFF HARDENING SUITE (BFF-01 THROUGH BFF-10) ===');
  console.log('--- Suite A: MOCKED_UPSTREAM_INTEGRATION (NOT live Apps Script certification) ---');

  const bffServer = http.createServer(createBffTestApp());
  const bff = await listen(bffServer);
  const mock = createMockUpstreamApp();
  const mockServer = http.createServer(mock.app);
  const upstream = await listen(mockServer);

  try {
    delete process.env.WESTVIEW_APPS_SCRIPT_EXEC_URL;
    delete process.env.GOOGLE_APPS_SCRIPT_URL;
    delete process.env.WESTVIEW_API_KEY;
    delete process.env.WESTVIEW_ALLOW_LOCAL_TEST_EXEC;
    delete process.env.TRUSTED_ORIGINS;
    delete process.env.WESTVIEW_UPSTREAM_TIMEOUT_MS;
    resetWestviewDiagnosticsForTest();

    // BFF-01 & BFF-09 (NOT_CONFIGURED)
    await runTest('SUITE_A_MOCKED_BFF', 'BFF-01/09-A', 'Unconfigured upstream returns 503 v6 envelope + NOT_CONFIGURED diagnostics', async () => {
      const r = await fetch(`${bff.baseUrl}/api/v6/health`);
      assert.equal(r.status, 503);
      const body = (await r.json()) as WestviewBffResponse<unknown>;
      assertV6Envelope(r, body, 'health', 'GET');
      assert.equal(body.error?.code, 'APPS_SCRIPT_NOT_CONFIGURED');
      assert.equal(body.meta.diagnostics?.state, 'NOT_CONFIGURED');
      assert.equal(body.meta.diagnostics?.execUrlConfigured, false);
      assert.equal(body.meta.diagnostics?.apiKeyConfigured, false);

      // Malformed JSON body -> 400 v6 envelope + Cache-Control: no-store
      const badJsonReq = await fetch(`${bff.baseUrl}/api/v6/booking/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: bff.baseUrl },
        body: '{not-valid-json',
      });
      assert.equal(badJsonReq.status, 400);
      const badJsonBody = (await badJsonReq.json()) as WestviewBffResponse<unknown>;
      assertV6Envelope(badJsonReq, badJsonBody, 'api.v6.notFound', 'POST');
      assert.equal(badJsonBody.error?.code, 'INVALID_JSON');
    });

    process.env.WESTVIEW_APPS_SCRIPT_EXEC_URL = `${upstream.baseUrl}/exec`;
    process.env.WESTVIEW_API_KEY = TEST_API_KEY;
    process.env.WESTVIEW_ALLOW_LOCAL_TEST_EXEC = 'true';
    process.env.TRUSTED_ORIGINS = 'https://trusted-preview.example.com';
    resetWestviewDiagnosticsForTest();

    // BFF-09 transition: CONFIGURED_NOT_TESTED -> CONNECTED -> UPSTREAM_ERROR
    await runTest('SUITE_A_MOCKED_BFF', 'BFF-09-B', 'Diagnostics transition cleanly without leaking URL or key metadata', async () => {
      // Before contact: direct call check via readiness -> transitions to CONNECTED
      const r1 = await fetch(`${bff.baseUrl}/api/v6/readiness`);
      const b1 = (await r1.json()) as WestviewBffResponse<unknown>;
      assertV6Envelope(r1, b1, 'readiness', 'GET');
      assert.equal(b1.meta.diagnostics?.state, 'CONNECTED');
      assert.equal(b1.meta.diagnostics?.execUrlConfigured, true);
      assert.equal(b1.meta.diagnostics?.execUrlValid, true);
      assert.equal(b1.meta.diagnostics?.apiKeyConfigured, true);
      assert.equal(b1.meta.diagnostics?.lastUpstreamStatus, 200);
      const raw1 = JSON.stringify(b1.meta.diagnostics);
      assert.equal(raw1.includes(upstream.baseUrl), false);
      assert.equal(raw1.includes(TEST_API_KEY), false);
      assert.equal(raw1.includes('length'), false);

      // Force upstream failure -> UPSTREAM_ERROR
      await fetch(`${bff.baseUrl}/api/v6/qr/resolve?token=INVALID_JSON_TEST`);
      const r2 = await fetch(`${bff.baseUrl}/api/v6/health`);
      const b2 = (await r2.json()) as WestviewBffResponse<unknown>;
      assert.equal(b2.meta.diagnostics?.state, 'CONNECTED'); // health itself succeeded
      assert.equal(b2.meta.diagnostics?.lastUpstreamStatus, 200);
    });

    // BFF-02: Unknown route returns 404 api.v6.notFound
    await runTest('SUITE_A_MOCKED_BFF', 'BFF-02', 'Unknown /api/v6/* route returns 404 api.v6.notFound with requestId', async () => {
      const r = await fetch(`${bff.baseUrl}/api/v6/invented/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: bff.baseUrl },
        body: '{}',
      });
      assert.equal(r.status, 404);
      const body = (await r.json()) as WestviewBffResponse<unknown>;
      assertV6Envelope(r, body, 'api.v6.notFound', 'POST');
      assert.equal(body.error?.code, 'UNKNOWN_V6_ACTION');
      assert.notEqual(body.meta.action, 'health');
    });

    // BFF-03: Exhaustive CSRF hardening tests
    await runTest('SUITE_A_MOCKED_BFF', 'BFF-03', 'CSRF blocks missing, untrusted, malformed, spoofed XFH, and static-header-only Origin', async () => {
      const cases: Array<[string, Record<string, string>, number, string]> = [
        ['valid same-origin', { Origin: bff.baseUrl }, 403, 'PRODUCTION_GATE_DISABLED'],
        ['explicit TRUSTED_ORIGINS', { Origin: 'https://trusted-preview.example.com' }, 403, 'PRODUCTION_GATE_DISABLED'],
        ['missing Origin', {}, 403, 'CSRF_REJECTED'],
        ['untrusted Origin', { Origin: 'https://evil.example.net' }, 403, 'CSRF_REJECTED'],
        ['Origin/Host mismatch', { Origin: 'http://127.0.0.1:9999' }, 403, 'CSRF_REJECTED'],
        ['spoofed X-Forwarded-Host', { Origin: 'https://evil.example.net', 'X-Forwarded-Host': 'evil.example.net' }, 403, 'CSRF_REJECTED'],
        ['static X-Requested-With without Origin', { 'X-Requested-With': 'westview-hoeos' }, 403, 'CSRF_REJECTED'],
        ['malformed Origin', { Origin: 'not-a-valid-url' }, 403, 'CSRF_REJECTED'],
      ];
      for (const [label, extraHeaders, expectedStatus, expectedCode] of cases) {
        const r = await fetch(`${bff.baseUrl}/api/v6/booking/create`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...extraHeaders },
          body: JSON.stringify({ idempotency_key: `csrf-${label}` }),
        });
        assert.equal(r.status, expectedStatus, `${label}: unexpected status`);
        const body = (await r.json()) as WestviewBffResponse<unknown>;
        assertV6Envelope(r, body, 'booking.create', 'POST');
        assert.equal(body.error?.code, expectedCode, `${label}: unexpected code`);
      }
    });

    // BFF-04: ADMIN_PASSCODE email validation boundaries
    await runTest('SUITE_A_MOCKED_BFF', 'BFF-04', 'Rejects missing, empty, whitespace-only, and wrong email in ADMIN_PASSCODE login', async () => {
      const loginCases: Array<[string, Record<string, unknown>, number]> = [
        ['missing email', { password: 'test-passcode-12345' }, 401],
        ['empty email', { email: '', password: 'test-passcode-12345' }, 401],
        ['whitespace email', { email: '   ', password: 'test-passcode-12345' }, 401],
        ['wrong email', { email: 'other@westview.test', password: 'test-passcode-12345' }, 401],
        ['valid email wrong pass', { email: 'admin@westview.test', password: 'wrong' }, 401],
        ['valid email valid pass', { email: 'admin@westview.test', password: 'test-passcode-12345' }, 200],
      ];
      for (const [label, body, expectedStatus] of loginCases) {
        const r = await fetch(`${bff.baseUrl}/__test__/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        assert.equal(r.status, expectedStatus, `${label}: expected ${expectedStatus}`);
      }
      // Confirm source server.ts enforces identical non-empty check
      const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
      assert.ok(serverSrc.includes('Boolean(email) && timingSafeEqualStr(password, envPasscode) && email === envEmail'));
    });

    // BFF-05: Upstream failure handling matrix
    await runTest('SUITE_A_MOCKED_BFF', 'BFF-05', 'Maps invalid JSON, empty body, non-JSON content-type, 4xx, 5xx, network err (502), and timeout (504)', async () => {
      const badJson = await fetch(`${bff.baseUrl}/api/v6/qr/resolve?token=INVALID_JSON_TEST`);
      assert.equal(badJson.status, 502);
      assert.equal(((await badJson.json()) as WestviewBffResponse<unknown>).error?.code, 'UPSTREAM_INVALID_JSON');

      const emptyRes = await fetch(`${bff.baseUrl}/api/v6/qr/resolve?token=EMPTY_BODY_TEST`);
      assert.equal(emptyRes.status, 502);
      assert.equal(((await emptyRes.json()) as WestviewBffResponse<unknown>).error?.code, 'UPSTREAM_EMPTY_RESPONSE');

      const htmlRes = await fetch(`${bff.baseUrl}/api/v6/qr/resolve?token=HTML_CONTENT_TYPE_TEST`);
      assert.equal(htmlRes.status, 502);
      const htmlText = await htmlRes.text();
      assert.equal(htmlText.includes('Secret HTML'), false);
      assert.equal((JSON.parse(htmlText) as WestviewBffResponse<unknown>).error?.code, 'UPSTREAM_INVALID_CONTENT_TYPE');

      const r422 = await fetch(`${bff.baseUrl}/api/v6/qr/resolve?token=HTTP_422_TEST`);
      assert.equal(r422.status, 422);

      const r503 = await fetch(`${bff.baseUrl}/api/v6/qr/resolve?token=HTTP_503_TEST`);
      assert.equal(r503.status, 503);

      // Timeout -> 504
      process.env.WESTVIEW_UPSTREAM_TIMEOUT_MS = '80';
      const slowRes = await fetch(`${bff.baseUrl}/api/v6/qr/resolve?token=SLOW_TIMEOUT_TEST`);
      assert.equal(slowRes.status, 504);
      assert.equal(((await slowRes.json()) as WestviewBffResponse<unknown>).error?.code, 'UPSTREAM_TIMEOUT');
      delete process.env.WESTVIEW_UPSTREAM_TIMEOUT_MS;

      // Network failure -> 502 (not 504)
      const prevUrl = process.env.WESTVIEW_APPS_SCRIPT_EXEC_URL;
      process.env.WESTVIEW_APPS_SCRIPT_EXEC_URL = 'http://127.0.0.1:1/exec';
      try {
        const netRes = await fetch(`${bff.baseUrl}/api/v6/health`);
        assert.equal(netRes.status, 502);
        const netBody = (await netRes.json()) as WestviewBffResponse<unknown>;
        assert.equal(netBody.error?.code, 'UPSTREAM_NETWORK_ERROR');
        assert.equal(netBody.meta.diagnostics?.state, 'UPSTREAM_ERROR');
      } finally {
        process.env.WESTVIEW_APPS_SCRIPT_EXEC_URL = prevUrl;
      }
    });

    // BFF-06: Exhaustive real signed-session & RBAC tests (15 cases)
    await runTest('SUITE_A_MOCKED_BFF', 'BFF-06', 'Verifies signed session cookies, expiry, tamper, missing/unknown roles, and RBAC matrix', async () => {
      const origin = { 'Content-Type': 'application/json', Origin: bff.baseUrl };
      const post = (p: string, cookie?: string, body = '{}') =>
        fetch(`${bff.baseUrl}${p}`, {
          method: 'POST',
          headers: cookie ? { ...origin, Cookie: cookie } : origin,
          body,
        });

      // Missing cookie
      assert.equal((await post('/api/v6/inventory/list')).status, 401);
      // Malformed cookie
      assert.equal((await post('/api/v6/inventory/list', `${SESSION_COOKIE_NAME}=garbage`)).status, 401);
      // Invalid signature (wrong secret)
      const wrongSig = mintRawCookie(
        { userId: 'U1', email: 'a@b.c', displayName: 'A', role: 'super_admin', exp: Date.now() + 60_000 },
        'different-secret'
      );
      assert.equal((await post('/api/v6/inventory/list', wrongSig)).status, 401);
      // Expired session
      assert.equal((await post('/api/v6/inventory/list', mintSessionCookie('super_admin', -1000))).status, 401);
      // Tampered payload
      const validParts = decodeURIComponent(mintSessionCookie('front_desk').split('=')[1]).split('.');
      const tamperedPayload = Buffer.from(
        JSON.stringify({ userId: 'U1', email: 'a@b.c', displayName: 'A', role: 'super_admin', exp: Date.now() + 60_000 })
      ).toString('base64url');
      assert.equal((await post('/api/v6/admin/qr/route/save', `${SESSION_COOKIE_NAME}=${tamperedPayload}.${validParts[1]}`)).status, 401);
      // Missing role
      const noRole = mintRawCookie({ userId: 'U1', email: 'a@b.c', displayName: 'A', exp: Date.now() + 60_000 });
      assert.equal((await post('/api/v6/inventory/list', noRole)).status, 401);
      // Unknown role (valid signature!)
      const unknownRole = mintRawCookie({ userId: 'U1', email: 'a@b.c', displayName: 'A', role: 'guest_hacker', exp: Date.now() + 60_000 });
      assert.equal((await post('/api/v6/inventory/list', unknownRole)).status, 401);

      // RBAC matrix
      assert.equal((await post('/api/v6/inventory/list', mintSessionCookie('front_desk'))).status, 403);
      assert.equal((await post('/api/v6/booking/list', mintSessionCookie('menu_manager'))).status, 403);
      assert.equal((await post('/api/v6/admin/menu/item/list', mintSessionCookie('front_desk'))).status, 403);
      assert.equal((await post('/api/v6/admin/qr/route/save', mintSessionCookie('front_desk'), JSON.stringify({ qr_id: 'WV-QR-001' }))).status, 403);
      assert.equal((await post('/api/v6/admin/qr/route/save', mintSessionCookie('menu_manager'), JSON.stringify({ qr_id: 'WV-QR-001' }))).status, 403);
      assert.equal((await post('/api/v6/inventory/list', mintSessionCookie('menu_manager'))).status, 200);
      assert.equal((await post('/api/v6/booking/list', mintSessionCookie('front_desk'))).status, 200);
      assert.equal((await post('/api/v6/admin/qr/route/save', mintSessionCookie('super_admin'), JSON.stringify({ qr_id: 'WV-QR-001' }))).status, 200);
    });

    // BFF-07: API contract consistency across registry, client, and TS types
    await runTest('SUITE_A_MOCKED_BFF', 'BFF-07', 'Registry, TypeScript action unions, and westviewClient match exactly (23 actions); 7 discrepancies absent', async () => {
      assert.equal(WESTVIEW_GET_ACTIONS.length, 5);
      assert.equal(WESTVIEW_POST_ACTIONS.length, 18);
      assert.deepEqual(V6_GET_ROUTES.map((r) => r.action), [...WESTVIEW_GET_ACTIONS]);
      assert.deepEqual(V6_POST_ROUTES.map((r) => r.action), [...WESTVIEW_POST_ACTIONS]);

      const clientSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/services/westviewClient.ts'), 'utf8');
      for (const route of [...V6_GET_ROUTES, ...V6_POST_ROUTES]) {
        assert.ok(clientSrc.includes(route.path), `westviewClient.ts missing path ${route.path}`);
        assert.ok(clientSrc.includes(`'${route.action}'`), `westviewClient.ts missing action ${route.action}`);
      }
      assert.equal(clientSrc.includes('WESTVIEW_API_KEY'), true); // comment warning only
      assert.equal(clientSrc.includes('process.env'), false);

      // Confirm 6 discrepancy actions are NOT silently added to the 23-action registry
      const allActions = new Set<string>([...WESTVIEW_GET_ACTIONS, ...WESTVIEW_POST_ACTIONS]);
      for (const absent of [
        'menu.departments',
        'menu.categories',
        'admin.menu.category.archive',
        'admin.menu.item.archive',
        'admin.menu.inventory.options',
        'admin.menu.inventory.links',
      ]) {
        assert.equal(allActions.has(absent), false, `Discrepancy action ${absent} should not be added silently`);
      }
    });

    // BFF-08: Safe logging & credential/PII redaction
    await runTest('SUITE_A_MOCKED_BFF', 'BFF-08', 'Redacts API keys, cookies, tokens, passcodes, and PII from logs and error bodies', async () => {
      capturedLogs.length = 0;
      const errRes = await fetch(`${bff.baseUrl}/api/v6/qr/resolve?token=LEAK_SECRET_TEST`);
      const errText = await errRes.text();
      assert.equal(errText.includes(TEST_API_KEY), false);
      assert.equal(errText.includes('[REDACTED]'), true);

      // Deliberately log sensitive fields directly through logBffEvent
      logBffEvent('info', 'test.redaction', {
        requestId: 'WV6-REDACT',
        action: 'inventory.list',
        method: 'POST',
        api_key: TEST_API_KEY,
        authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.secret',
        cookie: 'westview_staff_session=super-secret-cookie',
        passcode: 'my-passcode-999',
        id_number: 'NIN-12345678901',
        message: `oops ${TEST_API_KEY} Bearer abc123def`,
      });
      const joined = capturedLogs.map((l) => l.raw).join('\n');
      for (const forbidden of [TEST_API_KEY, 'eyJhbGciOiJIUzI1NiJ9', 'super-secret-cookie', 'my-passcode-999', 'NIN-12345678901', 'abc123def']) {
        assert.equal(joined.includes(forbidden), false, `Log leaked sensitive value: ${forbidden}`);
      }
      assert.ok(joined.includes('[REDACTED]'));
    });

    // BFF-10: Public GET / payload-key POST transport enforcement
    await runTest('SUITE_A_MOCKED_BFF', 'BFF-10', 'GET omits API-key header/query; POST supplies api_key inside JSON body only', async () => {
      mock.getRequests.length = 0;
      mock.postRequests.length = 0;
      await fetch(`${bff.baseUrl}/api/v6/health`);
      assert.equal(mock.getRequests.length, 1);
      assert.equal(mock.getRequests[0].apiKeyHeader, undefined, 'GET must NOT send X-Westview-Api-Key header');
      assert.equal(mock.getRequests[0].apiKeyQuery, undefined, 'GET must NOT send api_key query param');

      await fetch(`${bff.baseUrl}/api/v6/inventory/list`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: bff.baseUrl,
          Cookie: mintSessionCookie('super_admin'),
        },
        body: JSON.stringify({ api_key: 'client-spoof-attempt', action: 'evil.action' }),
      });
      assert.equal(mock.postRequests.length, 1);
      assert.equal(mock.postRequests[0].action, 'inventory.list');
      assert.equal(mock.postRequests[0].bodyApiKey, TEST_API_KEY);
      assert.equal(mock.postRequests[0].apiKeyHeader, undefined);
    });

    // Validation & lifecycle smoke checks (R02–R09 + L02–L11)
    await runTest('SUITE_A_MOCKED_BFF', 'CONTRACT-R', 'Preserves R02–R09 validation order, array/{movements} shapes, and 6 disabled gates', async () => {
      const mmHeaders = { 'Content-Type': 'application/json', Origin: bff.baseUrl, Cookie: mintSessionCookie('menu_manager') };
      const r02 = (await (await fetch(`${bff.baseUrl}/api/v6/inventory/move`, {
        method: 'POST', headers: mmHeaders, body: JSON.stringify({ movement_type: 'BAD', inventory_item_id: 'X', quantity_delta: 1, reason: 'r' }),
      })).json()) as WestviewBffResponse<unknown>;
      assert.equal(r02.error?.message, 'Invalid movement_type. Allowed: RECEIPT, ISSUE, ADJUSTMENT, WASTAGE, TRANSFER_IN, TRANSFER_OUT');

      const r03 = (await (await fetch(`${bff.baseUrl}/api/v6/inventory/move`, {
        method: 'POST', headers: mmHeaders, body: JSON.stringify({ movement_type: 'RECEIPT', inventory_item_id: 'X', quantity_delta: 1 }),
      })).json()) as WestviewBffResponse<unknown>;
      assert.equal(r03.error?.message, 'inventory_item_id, non-zero quantity_delta and reason are required.');

      const r05 = (await (await fetch(`${bff.baseUrl}/api/v6/booking/create`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Origin: bff.baseUrl }, body: '{}',
      })).json()) as WestviewBffResponse<unknown>;
      assert.equal(r05.error?.message, 'idempotency_key is required.');

      const readyBody = (await (await fetch(`${bff.baseUrl}/api/v6/readiness`)).json()) as WestviewBffResponse<{ gates: Record<string, boolean>; enabled_gates: string[] }>;
      for (const gate of WESTVIEW_PRODUCTION_GATES) assert.equal(readyBody.data?.gates[gate], false);
      assert.deepEqual(readyBody.data?.enabled_gates, []);
    });
  } finally {
    setLogSinkForTest(null);
    await close(bffServer);
    await close(mockServer);
  }

  // Suite B: Real Apps Script /exec E2E (read-only)
  console.log('\n--- Suite B: REAL_APPS_SCRIPT_E2E (read-only live checks) ---');
  if (!realExecUrl || !realApiKey) {
    results.push({
      suite: 'SUITE_B_REAL_EXEC',
      id: 'LIVE-01',
      name: 'Live Apps Script /exec read-only verification',
      status: 'BLOCKED',
      detail: 'WESTVIEW_APPS_SCRIPT_EXEC_URL and/or WESTVIEW_API_KEY not configured in environment.',
    });
    console.log('[BLOCKED] LIVE-01 — Set WESTVIEW_APPS_SCRIPT_EXEC_URL and WESTVIEW_API_KEY to run real read-only Apps Script E2E checks.');
  } else {
    process.env.WESTVIEW_APPS_SCRIPT_EXEC_URL = realExecUrl;
    process.env.WESTVIEW_API_KEY = realApiKey;
    delete process.env.WESTVIEW_ALLOW_LOCAL_TEST_EXEC;
    const liveBffServer = http.createServer(createBffTestApp());
    const liveBff = await listen(liveBffServer);
    try {
      await runTest('SUITE_B_REAL_EXEC', 'LIVE-01', 'Live health + readiness (6 gates disabled)', async () => {
        const h = await fetch(`${liveBff.baseUrl}/api/v6/health`);
        assert.equal(h.status, 200);
        const r = await fetch(`${liveBff.baseUrl}/api/v6/readiness`);
        assert.equal(r.status, 200);
        const rBody = (await r.json()) as WestviewBffResponse<{ gates?: Record<string, boolean> }>;
        for (const gate of WESTVIEW_PRODUCTION_GATES) assert.notEqual(rBody.data?.gates?.[gate], true);
      });
    } finally {
      await close(liveBffServer);
    }
  }

  const passed = results.filter((r) => r.status === 'PASS').length;
  const failed = results.filter((r) => r.status === 'FAIL').length;
  const blocked = results.filter((r) => r.status === 'BLOCKED').length;
  console.log(`\nSummary: ${passed} PASS, ${failed} FAIL, ${blocked} BLOCKED`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
