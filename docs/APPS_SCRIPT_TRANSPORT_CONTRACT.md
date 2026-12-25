# Westview Apartments v6.1 — Apps Script Transport & Authorization Contract

## 1. Architecture Boundary

```
Browser / Frontend (React)
        │  same-origin /api/v6/* + HttpOnly session cookie + Origin check
        ▼
Express BFF (server.ts, server/westviewV6Routes.ts, server/westviewProxy.ts)
        │  public GET (query params)  |  protected POST (JSON body w/ api_key)
        ▼
Google Apps Script Web App (/exec)
        ▼
Google Sheets System of Record
```

- The browser **never** calls Google Apps Script `/exec` directly.
- The browser **never** supplies, stores, or receives `WESTVIEW_API_KEY`.
- Staff authentication and RBAC live exclusively at the **Express BFF layer** using signed HMAC-SHA256 `HttpOnly` session cookies (`westview_staff_session`).

## 2. Transport Contract (BFF-10)

### Public `GET` (5 Actions)
`health`, `readiness`, `qr.resolve`, `menu.catalogue`, `booking.availability`

- Forwarded as HTTP `GET` to `<EXEC_URL>?action=<action>&...allowedQueryParams`.
- **No API-key header is sent** on GET requests. Google Apps Script `doGet(e)` does not expose HTTP request headers, so sending `X-Westview-Api-Key` would falsely imply authenticated transport.
- BFF enforces query allow-listing, pre-flight validation, `Cache-Control: no-store`, and strict response envelope wrapping.

### Protected `POST` (18 Actions)
- Forwarded as HTTP `POST` with `Content-Type: application/json`, `Accept: application/json`.
- JSON payload shape:
  ```json
  {
    "action": "<authoritative.action>",
    "api_key": "<server-side WESTVIEW_API_KEY>",
    "payload": { "...sanitized client payload..." }
  }
  ```
- Client-supplied `api_key` and `action` properties are stripped before forwarding.
- Non-idempotent `POST` requests are **never** automatically retried by the BFF.
- `booking.create` is CSRF-verified, requires `idempotency_key` before gate evaluation, and remains blocked by the production gate (`booking_creation_enabled = false`).
- The other 17 `POST` actions require a valid signed staff session cookie, authorized role, and valid `Origin` verification.

## 3. Source Provenance Qualification (Mandatory)

| Layer | Status in This Workspace |
|---|---|
| **1. Inspected uploaded source** | `gas/Code.gs` (HOEOS Engine 01 + 02 reference adapter, 278 lines) and `public/assets/aistudio/Westview_v6_1_Regression_Tests_v2_3964aa1b.gs` (183 lines) + execution logs were inspected. |
| **2. Actual deployed Apps Script Version 6 source** | **NOT available and NOT independently verified.** The deployed v6 `Code.gs` source was not attached to this workspace. |
| **3. BFF implementation assumptions** | Validation ordering (`R02`–`R06`), response shapes (`R07`–`R09`), lifecycle responses (`L02`–`L11`), public GET / payload-key POST contract, and the exact 23-action registry are implemented from the regression tests, logs, and user specification. |

### Evidence Required to Verify Deployed Version 6 Later
1. Export or attach the exact deployed `Code.gs` Version 6 source (and `appsscript.json` manifest) from the Apps Script project editor.
2. Confirm `doGet(e)` action handling and absence of undocumented GET auth assumptions.
3. Confirm `doPost(e)` validates `api_key` against Script Properties using constant-time comparison or equivalent server-side check.
4. Configure `WESTVIEW_APPS_SCRIPT_EXEC_URL` and `WESTVIEW_API_KEY` on a controlled runtime and run `npm run test:v6-e2e` Suite B (read-only live checks + gate-rejection check for `booking.create`).

## 4. Action Registry Discrepancies Reported Separately (Unchanged)

The BFF enforces the exact **23-action registry** (5 GET + 18 POST). The following items were audited against the registry and were **NOT** silently added:

| Action / Item | Present in v6 BFF Registry? | Notes |
|---|---|---|
| `menu.departments` | No (absent) | Exists only in local HOEOS v1 (`/api/v1/public/menu/departments`), not in v6 registry. |
| `menu.categories` | No (absent) | Not in the authoritative 23-action v6 registry; `menu.catalogue` returns catalogue categories. |
| `admin.menu.category.archive` | No (absent) | Exists in local HOEOS v1 (`/api/v1/staff/menu/categories/:categoryId/archive`), not in v6 registry. |
| `admin.menu.item.archive` | No (absent) | Exists in local HOEOS v1 (`/api/v1/staff/menu/items/:itemId/archive`), not in v6 registry. |
| `admin.menu.inventory.options` | No (absent) | Not present in v6 registry or TypeScript contracts. |
| `admin.menu.inventory.links` | No (absent) | Not present in v6 registry or TypeScript contracts. |
| `booking.availability` | Yes (`GET`) | Registered as public `GET /api/v6/booking/availability` with query params `check_in_date`, `check_out_date`, `room_id`, `adults`, `children`. Confirm against deployed v6 `Code.gs` whether upstream expects `GET` query params or `POST`. |
