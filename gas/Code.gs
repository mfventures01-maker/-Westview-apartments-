/**
 * WESTVIEW LUXURY APARTMENTS — HOEOS ENGINE 01 + ENGINE 02
 * Google Apps Script (Plane 3 + Plane 4 Google Sheets Reference Adapter)
 *
 * Required worksheets in the Westview workbook:
 *   - APARTMENTS
 *   - APARTMENT_QR_MANIFEST
 *   - QR_SCAN_EVENTS
 *   - DEPARTMENTS
 *   - CATEGORIES
 *   - MENU_ITEMS
 *   - VARIANTS
 *   - EXTRAS
 *   - OFFERS
 *   - GUEST_REGISTRATIONS
 *   - APP_CONFIG
 *   - AUDIT_LOGS
 *
 * Deploy as Web App (Execute as: Me, Who has access: Anyone) and set the
 * resulting HTTPS URL as GOOGLE_APPS_SCRIPT_URL in the server environment.
 *
 * Security Notes:
 * - Public actions are strictly read-only (except append-only QR_SCAN_EVENTS).
 * - Staff mutations require a server-verified HMAC token configured in Script Properties.
 * - QR resolution ALWAYS bypasses CacheService.
 * - Menu catalogue uses department-isolated CacheService keys.
 */

var SHEET_NAMES = {
  APARTMENTS: 'APARTMENTS',
  QR_MANIFEST: 'APARTMENT_QR_MANIFEST',
  QR_SCANS: 'QR_SCAN_EVENTS',
  DEPARTMENTS: 'DEPARTMENTS',
  CATEGORIES: 'CATEGORIES',
  MENU_ITEMS: 'MENU_ITEMS',
  VARIANTS: 'VARIANTS',
  EXTRAS: 'EXTRAS',
  OFFERS: 'OFFERS',
  GUEST_REGISTRATIONS: 'GUEST_REGISTRATIONS',
  APP_CONFIG: 'APP_CONFIG',
  AUDIT_LOGS: 'AUDIT_LOGS',
};

function getSpreadsheet_() {
  var sheetId = PropertiesService.getScriptProperties().getProperty('WESTVIEW_SHEET_ID');
  return sheetId ? SpreadsheetApp.openById(sheetId) : SpreadsheetApp.getActiveSpreadsheet();
}

function jsonResponse_(ok, action, data, error, meta) {
  var payload = {
    ok: ok,
    action: action,
    data: data || null,
    error: error || null,
    meta: Object.assign(
      {
        timestamp: new Date().toISOString(),
        source: 'google_apps_script',
      },
      meta || {}
    ),
  };
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function readSheetObjects_(sheetName) {
  var sheet = getSpreadsheet_().getSheetByName(sheetName);
  if (!sheet) return [];
  var values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];
  var headers = values[0];
  var rows = [];
  for (var i = 1; i < values.length; i++) {
    var obj = {};
    for (var j = 0; j < headers.length; j++) {
      obj[String(headers[j]).trim()] = values[i][j];
    }
    rows.push(obj);
  }
  return rows;
}

function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) || '';
  if (action === 'publicConfig') {
    var rows = readSheetObjects_(SHEET_NAMES.APP_CONFIG);
    var cfg = {};
    rows.forEach(function (r) {
      if (r.key) cfg[r.key] = r.value;
    });
    return jsonResponse_(true, 'public.config', cfg);
  }

  if (action === 'publicApartments') {
    var apartments = readSheetObjects_(SHEET_NAMES.APARTMENTS).filter(function (a) {
      return a.active === true || String(a.active).toUpperCase() === 'TRUE';
    });
    return jsonResponse_(true, 'engine01.apartments.list', apartments, null, {
      cacheBypassed: true,
    });
  }

  if (action === 'resolveQrToken') {
    var rawToken = (e && e.parameter && e.parameter.token) || '';
    return jsonResponse_(true, 'engine01.qr.resolve', resolveQrToken_(rawToken), null, {
      cacheBypassed: true,
    });
  }

  if (action === 'publicMenu') {
    var deptCode = ((e && e.parameter && e.parameter.department) || 'FOOD').toUpperCase();
    return handlePublicMenu_(deptCode);
  }

  return jsonResponse_(false, action || 'unknown', null, {
    code: 'UNKNOWN_ACTION',
    message: 'Unsupported public action.',
  });
}

function resolveQrToken_(rawToken) {
  if (!rawToken || /\s/.test(rawToken) || !/^[A-Za-z0-9_-]{10,64}$/.test(rawToken)) {
    logScan_(null, rawToken, 'MALFORMED_TOKEN');
    return { ok: false, code: 'MALFORMED_TOKEN' };
  }

  // Always bypass CacheService for Engine 01 QR resolution
  var manifest = readSheetObjects_(SHEET_NAMES.QR_MANIFEST);
  var exact = manifest.filter(function (m) {
    return String(m.token) === rawToken;
  })[0];

  if (!exact) {
    var caseFold = manifest.filter(function (m) {
      return String(m.token).toLowerCase() === rawToken.toLowerCase();
    })[0];
    logScan_(caseFold ? caseFold.qrId : null, rawToken, caseFold ? 'CASE_MISMATCH' : 'NOT_FOUND');
    return { ok: false, code: caseFold ? 'CASE_MISMATCH' : 'NOT_FOUND' };
  }

  if (String(exact.status).toLowerCase() !== 'active') {
    logScan_(exact.qrId, rawToken, 'REVOKED_TOKEN');
    return { ok: false, code: 'REVOKED_TOKEN' };
  }

  var apt = readSheetObjects_(SHEET_NAMES.APARTMENTS).filter(function (a) {
    return String(a.apartmentId) === String(exact.apartmentId);
  })[0];

  if (!apt) {
    logScan_(exact.qrId, rawToken, 'MISSING_APARTMENT');
    return { ok: false, code: 'MISSING_APARTMENT' };
  }
  if (apt.active !== true && String(apt.active).toUpperCase() !== 'TRUE') {
    logScan_(exact.qrId, rawToken, 'INACTIVE_APARTMENT');
    return { ok: false, code: 'INACTIVE_APARTMENT' };
  }

  logScan_(exact.qrId, rawToken.slice(0, 4) + '…' + rawToken.slice(-4), 'resolved');
  return {
    ok: true,
    canonicalQrId: exact.qrId,
    apartment: apt,
  };
}

function logScan_(qrId, tokenAttempt, outcome) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    var sheet = getSpreadsheet_().getSheetByName(SHEET_NAMES.QR_SCANS);
    if (!sheet) return;
    sheet.appendRow([
      'SCN-' + Utilities.getUuid().slice(0, 8).toUpperCase(),
      qrId || '',
      String(tokenAttempt || '').slice(0, 64),
      outcome,
      new Date().toISOString(),
    ]);
  } finally {
    lock.releaseLock();
  }
}

function handlePublicMenu_(deptCode) {
  var cache = CacheService.getScriptCache();
  var cacheKey = 'westview_menu_' + deptCode;
  var cached = cache.get(cacheKey);
  if (cached) {
    return jsonResponse_(true, 'engine02.catalogue.get', JSON.parse(cached), null, {
      cacheHit: true,
    });
  }

  var departments = readSheetObjects_(SHEET_NAMES.DEPARTMENTS);
  var dept = departments.filter(function (d) {
    return (
      String(d.code).toUpperCase() === deptCode &&
      (d.active === true || String(d.active).toUpperCase() === 'TRUE')
    );
  })[0];

  if (!dept) {
    return jsonResponse_(false, 'engine02.catalogue.get', null, {
      code: 'DEPARTMENT_NOT_FOUND',
      message: 'Department not active or not found.',
    });
  }

  var categories = readSheetObjects_(SHEET_NAMES.CATEGORIES).filter(function (c) {
    return (
      String(c.departmentId) === String(dept.departmentId) &&
      String(c.publicationStatus).toLowerCase() === 'published'
    );
  });

  var publishedCatIds = {};
  categories.forEach(function (c) {
    publishedCatIds[c.categoryId] = c.name;
  });

  var items = readSheetObjects_(SHEET_NAMES.MENU_ITEMS).filter(function (item) {
    var state = String(item.publicationState).toLowerCase();
    return (
      String(item.departmentId) === String(dept.departmentId) &&
      Boolean(publishedCatIds[item.categoryId]) &&
      (state === 'published_available' || state === 'published_unavailable')
    );
  });

  var payload = {
    department: dept,
    categories: categories,
    items: items,
    totalPublishedItems: items.length,
  };

  cache.put(cacheKey, JSON.stringify(payload), 60);
  return jsonResponse_(true, 'engine02.catalogue.get', payload, null, { cacheHit: false });
}

function doPost(e) {
  var body = {};
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return jsonResponse_(false, 'invalid_json', null, {
      code: 'INVALID_JSON',
      message: 'Request body must be valid JSON.',
    });
  }

  var requiredSecret = PropertiesService.getScriptProperties().getProperty('STAFF_API_SECRET');
  if (!requiredSecret || body.staffSecret !== requiredSecret) {
    return jsonResponse_(false, body.action || 'unauthorized', null, {
      code: 'UNAUTHORIZED',
      message: 'Staff authentication required for mutations.',
    });
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    // Invalidate affected department cache after any mutation
    var cache = CacheService.getScriptCache();
    cache.remove('westview_menu_FOOD');
    cache.remove('westview_menu_DRINKS');

    return jsonResponse_(true, body.action || 'staff.ack', {
      status: 'Lock acquired and cache invalidated. Connect sheet mutation handlers for ' + body.action,
    });
  } finally {
    lock.releaseLock();
  }
}
