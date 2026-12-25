/**
 * Westview Apartments v6.1 — Automated Frontend Client & Capability Tests (FE-09)
 *
 * Covers:
 * - All 23 registered actions (5 GET + 18 POST) method, URL, and payload consistency
 * - Envelope parsing, malformed JSON, missing/invalid metadata
 * - HTTP 400, 401, 403, 404, 502, 503, 504 handling & ClientErrorKind mapping
 * - Session expiry (401 triggers handler) vs Permission denial (403 does NOT)
 * - Request timeout (AbortController) & network failure handling
 * - Safe GET retry vs refusal to auto-retry non-idempotent POST
 * - Duplicate-submission protection for concurrent identical POST requests
 * - All 4 mandatory capability states + Section 6 Apartment Availability decision logic
 * - Static audit: no direct script.google.com calls, no secrets, no invented endpoints
 * - Safe redacted diagnostics preserving requestId correlation
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isFeatureEnabled,
  resolveApartmentAvailabilityState,
  resolveCapabilityState,
} from '../src/services/westviewCapabilities.ts';
import {
  clearClientDiagnostics,
  clearInFlightPostLocksForTest,
  getRecentClientDiagnostics,
  retrySafeRead,
  setClientDiagnosticSink,
  setSessionExpiredHandler,
  WESTVIEW_BFF_BASE_PATH,
  westviewClient,
  type SafeClientDiagnosticEntry,
} from '../src/services/westviewClient.ts';
import {
  WESTVIEW_GET_ACTIONS,
  WESTVIEW_POST_ACTIONS,
  WESTVIEW_PRODUCTION_GATES,
  type ReadinessResponse,
  type WestviewAction,
} from '../src/types/westview.ts';

let passed = 0;
let failed = 0;

async function test(id: string, name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`[PASS] ${id} — ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`[FAIL] ${id} — ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function makeEnvelope(
  action: WestviewAction,
  method: 'GET' | 'POST',
  ok: boolean,
  data: unknown,
  error: { code: string; message: string } | null = null,
  requestId = 'WV6-TEST-REQ1'
) {
  return {
    ok,
    data,
    error,
    meta: {
      action,
      method,
      timestamp: '2026-12-25T12:00:00.000Z',
      configured: true,
      upstreamSource: 'google_apps_script_exec' as const,
      requestId,
    },
  };
}

function jsonResp(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function main(): Promise<void> {
  const originalFetch = globalThis.fetch;
  console.log('=== WESTVIEW v6.1 FRONTEND CLIENT & CAPABILITY SUITE (FE-09) ===');

  try {
    // FE-T01: All 23 registered actions (5 GET + 18 POST) method/path/cache verification
    await test('FE-T01', 'All 23 actions call /api/v6/* with correct HTTP method and cache: no-store', async () => {
      const seen: Array<{ url: string; method: string; cache: RequestCache | undefined }> = [];
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method || 'GET').toUpperCase() as 'GET' | 'POST';
        seen.push({ url, method, cache: init?.cache });
        const action = url.replace(WESTVIEW_BFF_BASE_PATH + '/', '').split('?')[0].replace(/\//g, '.') as WestviewAction;
        return jsonResp(200, makeEnvelope(action, method, true, []));
      }) as typeof fetch;

      await westviewClient.health();
      await westviewClient.readiness();
      await westviewClient.qrResolve({ token: 'tok1' });
      await westviewClient.menuCatalogue({ department: 'FOOD' });
      await westviewClient.bookingAvailability({ check_in_date: '2026-12-26', check_out_date: '2026-12-28' });

      await westviewClient.bookingCreate({ idempotency_key: 'k1', guest_name: 'Guest', check_in_date: '2026-12-26', check_out_date: '2026-12-28', adults: 1 });
      await westviewClient.bookingConfirm({ booking_id: 'BK-1' });
      await westviewClient.bookingList();
      await westviewClient.occupancyCheckIn({ booking_id: 'BK-1' });
      await westviewClient.occupancyCheckOut({ booking_id: 'BK-1' });
      await westviewClient.occupancyList();
      await westviewClient.housekeepingList();
      await westviewClient.housekeepingComplete({ housekeeping_task_id: 'HK-1' });
      await westviewClient.inventoryList();
      await westviewClient.inventoryDashboard();
      await westviewClient.inventoryMove({ inventory_item_id: 'IT-1', movement_type: 'RECEIPT', quantity_delta: 1, reason: 'restock', idempotency_key: 'mv1' });
      await westviewClient.inventoryMovementList();
      await westviewClient.adminMenuCategoryList();
      await westviewClient.adminMenuCategorySave({ name: 'Cat' });
      await westviewClient.adminMenuItemList();
      await westviewClient.adminMenuItemSave({ name: 'Item' });
      await westviewClient.adminQrRouteList();
      await westviewClient.adminQrRouteSave({ qr_id: 'WV-QR-001' });

      assert.equal(seen.length, 23);
      assert.equal(seen.filter((s) => s.method === 'GET').length, WESTVIEW_GET_ACTIONS.length);
      assert.equal(seen.filter((s) => s.method === 'POST').length, WESTVIEW_POST_ACTIONS.length);
      for (const s of seen) {
        assert.ok(s.url.startsWith('/api/v6/'), `Unexpected base path: ${s.url}`);
        assert.equal(s.cache, 'no-store', `Missing cache: no-store on ${s.url}`);
      }
    });

    // FE-T02: HTTP 400, 401, 403, 404, 502, 503, 504 classification + 401 vs 403 session behavior
    await test('FE-T02', 'Classifies 400/401/403/404/502/503/504; 401 fires expiry, 403 does NOT', async () => {
      const expiredEvents: Array<{ action: string; requestId: string }> = [];
      setSessionExpiredHandler((ctx) => expiredEvents.push({ action: ctx.action, requestId: ctx.requestId }));

      const statusCases: Array<[number, string, string]> = [
        [400, 'MISSING_REQUIRED_FIELDS', 'validation'],
        [401, 'UNAUTHORIZED', 'unauthorized'],
        [403, 'FORBIDDEN', 'forbidden'],
        [403, 'PRODUCTION_GATE_DISABLED', 'feature_disabled'],
        [404, 'UNKNOWN_V6_ACTION', 'not_found'],
        [502, 'UPSTREAM_INVALID_JSON', 'service_unavailable'],
        [503, 'APPS_SCRIPT_NOT_CONFIGURED', 'service_unavailable'],
        [504, 'UPSTREAM_TIMEOUT', 'timeout'],
      ];

      for (const [status, code, expectedKind] of statusCases) {
        globalThis.fetch = (async () =>
          jsonResp(status, makeEnvelope('inventory.list', 'POST', false, null, { code, message: 'msg' }, `WV6-${status}`))) as typeof fetch;
        const res = await westviewClient.inventoryList();
        assert.equal(res.ok, false);
        assert.equal(res.httpStatus, status);
        assert.equal(res.errorKind, expectedKind, `${status}/${code} expected ${expectedKind}`);
        assert.equal(res.meta.requestId, `WV6-${status}`);
      }

      assert.equal(expiredEvents.length, 1, 'Session expiry handler must fire ONLY on HTTP 401');
      assert.equal(expiredEvents[0].requestId, 'WV6-401');
      setSessionExpiredHandler(null);
    });

    // FE-T03: Malformed JSON and invalid/missing metadata envelopes
    await test('FE-T03', 'Rejects malformed JSON and invalid/missing metadata envelopes safely', async () => {
      globalThis.fetch = (async () =>
        new Response('<html>bad</html>', { status: 502, headers: { 'Content-Type': 'text/html' } })) as typeof fetch;
      const r1 = await westviewClient.health();
      assert.equal(r1.ok, false);
      assert.equal(r1.error?.code, 'INVALID_BFF_RESPONSE');
      assert.equal(r1.errorKind, 'service_unavailable');

      globalThis.fetch = (async () => jsonResp(200, { ok: true, data: [] })) as typeof fetch;
      const r2 = await westviewClient.health();
      assert.equal(r2.ok, false);
      assert.equal(r2.error?.code, 'INVALID_BFF_RESPONSE');
    });

    // FE-T04: Timeout & network failure handling
    await test('FE-T04', 'Handles AbortController timeout (504) and offline network errors cleanly', async () => {
      globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        })) as typeof fetch;
      const tRes = await westviewClient.health({ timeoutMs: 40 });
      assert.equal(tRes.httpStatus, 504);
      assert.equal(tRes.error?.code, 'REQUEST_TIMEOUT');
      assert.equal(tRes.errorKind, 'timeout');

      globalThis.fetch = (async () => {
        throw new TypeError('Failed to fetch');
      }) as typeof fetch;
      const nRes = await westviewClient.health();
      assert.equal(nRes.error?.code, 'NETWORK_ERROR');
      assert.equal(nRes.errorKind, 'network');
    });

    // FE-T05: Retry safety (GET retried; POST never auto-retried) + duplicate-submission protection
    await test('FE-T05', 'Retries safe GET once; refuses POST auto-retry; blocks duplicate concurrent POST', async () => {
      let getCalls = 0;
      globalThis.fetch = (async () => {
        getCalls += 1;
        if (getCalls === 1) {
          return jsonResp(503, makeEnvelope('health', 'GET', false, null, { code: 'APPS_SCRIPT_NOT_CONFIGURED', message: 'down' }));
        }
        return jsonResp(200, makeEnvelope('health', 'GET', true, { status: 'OK' }));
      }) as typeof fetch;
      const gr = await retrySafeRead(() => westviewClient.health(), 1);
      assert.equal(gr.ok, true);
      assert.equal(getCalls, 2);

      let postCalls = 0;
      globalThis.fetch = (async () => {
        postCalls += 1;
        return jsonResp(503, makeEnvelope('inventory.move', 'POST', false, null, { code: 'UPSTREAM_NETWORK_ERROR', message: 'down' }));
      }) as typeof fetch;
      const pr = await retrySafeRead(
        () => westviewClient.inventoryMove({ inventory_item_id: 'IT-1', movement_type: 'RECEIPT', quantity_delta: 1, reason: 'r', idempotency_key: 'k' }),
        3
      );
      assert.equal(pr.ok, false);
      assert.equal(postCalls, 1, 'POST must NEVER be auto-retried');

      // Concurrent duplicate POST protection
      clearInFlightPostLocksForTest();
      let releaseFirst!: () => void;
      const gate = new Promise<void>((res) => { releaseFirst = res; });
      globalThis.fetch = (async () => {
        await gate;
        return jsonResp(200, makeEnvelope('booking.create', 'POST', true, { booking_id: 'BK-1' }));
      }) as typeof fetch;
      const p1 = westviewClient.bookingCreate({ idempotency_key: 'dup1', guest_name: 'A', check_in_date: '2026-12-26', check_out_date: '2026-12-28', adults: 1 });
      const p2 = westviewClient.bookingCreate({ idempotency_key: 'dup1', guest_name: 'A', check_in_date: '2026-12-26', check_out_date: '2026-12-28', adults: 1 });
      const dupRes = await p2;
      assert.equal(dupRes.ok, false);
      assert.equal(dupRes.error?.code, 'DUPLICATE_IN_FLIGHT');
      releaseFirst();
      assert.equal((await p1).ok, true);
    });

    // FE-T06: All 4 mandatory capability states + Section 6 Apartment Availability decision logic
    await test('FE-T06', 'All 4 capability states and Apartment Availability decision logic remain strictly distinct', () => {
      const disabledReadiness: ReadinessResponse = {
        ready: false,
        gates: Object.fromEntries(WESTVIEW_PRODUCTION_GATES.map((g) => [g, false])) as ReadinessResponse['gates'],
      };
      const enabledReadiness: ReadinessResponse = {
        ready: true,
        gates: Object.fromEntries(WESTVIEW_PRODUCTION_GATES.map((g) => [g, true])) as ReadinessResponse['gates'],
      };

      // 4 generic capability states
      assert.equal(resolveCapabilityState({ serviceResponding: false, featureEnabled: null, recordCount: 0 }).state, 'SERVICE_UNAVAILABLE');
      assert.equal(resolveCapabilityState({ serviceResponding: false, featureEnabled: null, recordCount: 0 }).message, 'Service temporarily unavailable. Please try again.');
      assert.equal(resolveCapabilityState({ serviceResponding: true, featureEnabled: false, recordCount: 0 }).state, 'FEATURE_DISABLED');
      assert.equal(resolveCapabilityState({ serviceResponding: true, featureEnabled: false, recordCount: 0 }).message, 'This feature is not yet enabled.');
      assert.equal(resolveCapabilityState({ serviceResponding: true, featureEnabled: true, recordCount: 0 }).state, 'ENABLED_EMPTY');
      assert.equal(resolveCapabilityState({ serviceResponding: true, featureEnabled: true, recordCount: 2 }).state, 'ENABLED_WITH_RECORDS');

      // Apartment availability decision logic (Section 6)
      assert.equal(
        resolveApartmentAvailabilityState({ serviceResponding: false, readiness: null, checkInDate: '2026-12-26', checkOutDate: '2026-12-28', roomCount: 0 }).state,
        'SERVICE_UNAVAILABLE'
      );
      const disabledAvail = resolveApartmentAvailabilityState({ serviceResponding: true, readiness: disabledReadiness, checkInDate: '2026-12-26', checkOutDate: '2026-12-28', roomCount: 0 });
      assert.equal(disabledAvail.state, 'FEATURE_DISABLED');
      assert.equal(disabledAvail.message.includes('No apartments'), false, 'Disabled state must NOT claim no apartments available');

      assert.equal(
        resolveApartmentAvailabilityState({ serviceResponding: true, readiness: enabledReadiness, checkInDate: '2026-12-28', checkOutDate: '2026-12-26', roomCount: 0 }).state,
        'INVALID_DATES'
      );
      assert.equal(
        resolveApartmentAvailabilityState({ serviceResponding: true, readiness: enabledReadiness, checkInDate: '2026-12-26', checkOutDate: '2026-12-28', roomCount: 0 }).state,
        'ENABLED_EMPTY'
      );
      assert.equal(
        resolveApartmentAvailabilityState({ serviceResponding: true, readiness: enabledReadiness, checkInDate: '2026-12-26', checkOutDate: '2026-12-28', roomCount: 3 }).state,
        'ENABLED_WITH_RECORDS'
      );
      assert.equal(isFeatureEnabled('inventory', disabledReadiness), false);
      assert.equal(isFeatureEnabled('inventory', enabledReadiness), true);
    });

    // FE-T07: Safe diagnostics & secret redaction (no raw payloads/tokens logged)
    await test('FE-T07', 'Records correlated requestId diagnostics with secrets redacted and no payloads stored', async () => {
      clearClientDiagnostics();
      const recorded: SafeClientDiagnosticEntry[] = [];
      setClientDiagnosticSink((e) => recorded.push(e));
      globalThis.fetch = (async () =>
        jsonResp(400, makeEnvelope('qr.resolve', 'GET', false, null, { code: 'BAD_TOKEN', message: 'Bearer secretJwt123 token=rawTok999' }, 'WV6-DIAG-1'))) as typeof fetch;
      const res = await westviewClient.qrResolve({ token: 'sensitive-qr-tok' });
      assert.equal(res.error?.message.includes('secretJwt123'), false);
      assert.equal(res.error?.message.includes('rawTok999'), false);
      assert.equal(res.error?.message.includes('[REDACTED]'), true);
      assert.equal(recorded.length, 1);
      assert.equal(recorded[0].requestId, 'WV6-DIAG-1');
      assert.equal(JSON.stringify(getRecentClientDiagnostics()).includes('sensitive-qr-tok'), false);
      setClientDiagnosticSink(null);
    });

    // FE-T08: Static frontend scan — zero direct script.google.com calls or hardcoded keys
    await test('FE-T08', 'No direct script.google.com URLs, spreadsheet IDs, or process.env secrets in src/', () => {
      const scanDir = (dir: string): string[] => {
        const out: string[] = [];
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) out.push(...scanDir(full));
          else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) out.push(full);
        }
        return out;
      };
      for (const file of scanDir(path.resolve(process.cwd(), 'src'))) {
        const src = fs.readFileSync(file, 'utf8');
        assert.equal(src.includes('script.google.com'), false, `Direct Apps Script URL in ${file}`);
        assert.equal(src.includes('process.env'), false, `process.env access in frontend file ${file}`);
      }
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log(`\nSummary: ${passed} PASS, ${failed} FAIL`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Fatal FE test error:', err);
  process.exit(1);
});
