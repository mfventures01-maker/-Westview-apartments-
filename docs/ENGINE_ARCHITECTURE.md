# Westview Luxury Apartments — HOEOS Engine 01 + Engine 02 Architecture

## Overview

This application implements exactly two reusable hospitality engines under the HOEOS four-plane architecture:

| Engine | Responsibility | Isolation |
|---|---|---|
| **Engine 01** | QR Resolution & Apartment Routing (`WV-QR-001`..`WV-QR-005`) | Zero caching, strict token validation, independent scan telemetry |
| **Engine 02** | Configurable Food & Drinks Menu + Staff Admin Management | Department-isolated cache (`dept:FOOD`, `dept:DRINKS`), publication state gating |

Excluded by scope: booking engine, payment engine, checkout, food ordering engine, loyalty engine, AI concierge.

## Four-Plane Layout

1. **Plane 1 — Frontend (`src/`)**
   - `src/types/hoeos.ts` — Shared typed contracts.
   - `src/services/api.ts` — Typed BFF client with CSRF custom header (`X-Requested-With: westview-hoeos`).
   - `src/engines/engine01_qr/` — Apartment landing page, `/q/{token}` resolver view, QR error view.
   - `src/engines/engine02_menu/` — Customer Food & Drinks catalogue, category filter, search, item detail modal.
   - `src/pages/AdminPortal.tsx` — Staff authentication (first-run bootstrap or env passcode), Engine 01 QR management, Engine 02 menu CRUD, tenant settings, audit logs.
2. **Plane 2 — Backend for Frontend (`server.ts`)**
   - Public read-only endpoints under `/api/v1/public/*`.
   - Protected staff mutations under `/api/v1/staff/*` requiring signed HMAC-SHA256 `HttpOnly` session cookies and RBAC checks.
   - Consistent `{ ok, action, data, error, meta }` response envelope.
3. **Plane 3 — Application Logic (`server/engine01Qr.ts`, `server/engine02Menu.ts`, `gas/Code.gs`)**
   - Mutex locking (`AsyncMutex` locally / `LockService.getScriptLock()` in Apps Script).
   - Persistence read-back verification after every mutation.
   - Audit logging (`AUDIT_LOGS`).
4. **Plane 4 — System of Record (`server/sheetsAdapter.ts`, Google Sheets)**
   - Exact worksheet schema: `APARTMENTS`, `APARTMENT_QR_MANIFEST`, `QR_SCAN_EVENTS`, `DEPARTMENTS`, `CATEGORIES`, `MENU_ITEMS`, `VARIANTS`, `EXTRAS`, `OFFERS`, `APP_CONFIG`, `AUDIT_LOGS`.
   - Local standalone runtime uses atomic file writes to `data/westview_workbook.json`.
   - Setting `GOOGLE_APPS_SCRIPT_URL` configures live delegation to the Google Apps Script adapter (`gas/Code.gs`).

## Baseline Integrity & Limitations

- Zero fabricated Westview menu items, prices, stock photographs, street addresses, or operating hours are seeded.
- Categories (`FOOD` 8 suggested categories, `DRINKS` 7 suggested categories) are marked `isSuggestedTemplate: true`.
- Google Sheets production deployment requires configuring `WESTVIEW_SHEET_ID`, `STAFF_API_SECRET`, and `GOOGLE_APPS_SCRIPT_URL`.
- Live Android hardware camera QR scanning and external Google Sheets production write-back require an external HTTPS deployment URL.
- For the Westview v6.1 BFF-to-Apps-Script transport contract (public GET / payload-key POST), provenance qualification, and registry discrepancy audit, see `docs/APPS_SCRIPT_TRANSPORT_CONTRACT.md`.
