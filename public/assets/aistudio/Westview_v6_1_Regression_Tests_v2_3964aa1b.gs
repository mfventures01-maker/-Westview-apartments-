/**
 * WESTVIEW v6.1 REGRESSION TESTS
 *
 * Add as a NEW Apps Script file. Do not replace Code.gs or the existing
 * Westview_E2E_Tests.gs file.
 *
 * Safe mode: READ ONLY. These tests exercise request validation through the
 * existing routePost_ handler. They do not create bookings, stock movements,
 * inventory rows, or change production gates.
 *
 * Run:
 *   runWestviewV61RegressionSuite()
 */

function runWestviewV61RegressionSuite() {
  var report = {
    suite: 'WESTVIEW_V6_1_REGRESSION',
    mode: 'READ_ONLY',
    started_at: new Date().toISOString(),
    tests: [],
    passed: 0,
    failed: 0
  };

  function assert_(condition, message) {
    if (!condition) throw new Error(message || 'Assertion failed');
  }

  function expectError_(label, fn, expectedText) {
    var caught = null;
    try {
      fn();
    } catch (err) {
      caught = err;
    }
    assert_(!!caught, label + ': expected an error containing "' + expectedText + '"');
    var message = safeMessage_(caught);
    assert_(
      message.toLowerCase().indexOf(expectedText.toLowerCase()) !== -1,
      label + ': expected "' + expectedText + '", received "' + message + '"'
    );
    return message;
  }

  function test_(name, fn) {
    try {
      var detail = fn();
      report.tests.push({ name: name, status: 'PASS', detail: detail === undefined ? null : detail });
      report.passed++;
    } catch (err) {
      report.tests.push({ name: name, status: 'FAIL', error: safeMessage_(err) });
      report.failed++;
    }
  }

  // Verify the exact workbook schema before exercising route validation.
  test_('R01 configuration and required headers', function() {
    var result = buildConfigurationCheck_();
    assert_(result && result.ok === true, JSON.stringify(result && result.issues || result));
    return {
      spreadsheet_id: WV.SPREADSHEET_ID,
      checked_sheets: result.checked_sheets.length
    };
  });

  // Regression: movement type validation must happen before idempotency check.
  test_('R02 invalid movement type returns movement-type error', function() {
    return expectError_(
      'Invalid movement type',
      function() {
        routePost_('inventory.move', {
          inventory_item_id: 'WV-REGRESSION-NONEXISTENT',
          movement_type: 'INVALID',
          quantity_delta: 1,
          reason: 'v6.1 validation regression'
        });
      },
      'Invalid movement_type'
    );
  });

  // Regression: missing reason must be reported before missing idempotency key.
  test_('R03 missing movement reason returns required-fields error', function() {
    return expectError_(
      'Missing movement reason',
      function() {
        routePost_('inventory.move', {
          inventory_item_id: 'WV-REGRESSION-NONEXISTENT',
          movement_type: 'RECEIPT',
          quantity_delta: 1
        });
      },
      'reason are required'
    );
  });

  // Valid movement payload with no key must still be rejected for idempotency.
  test_('R04 valid movement payload requires idempotency key', function() {
    return expectError_(
      'Missing idempotency key',
      function() {
        routePost_('inventory.move', {
          inventory_item_id: 'WV-REGRESSION-NONEXISTENT',
          movement_type: 'RECEIPT',
          quantity_delta: 1,
          reason: 'v6.1 idempotency validation'
        });
      },
      'IDEMPOTENCY_KEY_REQUIRED'
    );
  });

  // Booking idempotency must be validated before the disabled booking gate.
  test_('R05 booking create requires idempotency key before gate evaluation', function() {
    return expectError_(
      'Missing booking idempotency key',
      function() {
        routePost_('booking.create', {
          guest_name: 'Regression Test',
          check_in_date: '2027-06-10',
          check_out_date: '2027-06-12',
          adults: 1
        });
      },
      'idempotency_key is required'
    );
  });

  // Booking lifecycle identifiers must be explicitly required.
  test_('R06 booking confirmation requires booking_id', function() {
    return expectError_(
      'Missing booking ID',
      function() {
        routePost_('booking.confirm', {});
      },
      'BOOKING_ID_REQUIRED'
    );
  });

  // Read-only inventory and ledger handlers remain reachable.
  test_('R07 inventory list handler', function() {
    var result = routePost_('inventory.list', {});
    assert_(Array.isArray(result), 'Inventory list response must be an array');
    return { item_count: result.length };
  });

  test_('R08 stock movement list handler', function() {
    var result = routePost_('inventory.movement.list', {});
    assert_(result && Array.isArray(result.movements), 'Movement list response is invalid');
    return { movement_count: result.movements.length };
  });

  // Confirm all safety gates remain disabled. This function only reads config.
  test_('R09 production gates remain disabled', function() {
    var cfg = configMap_();
    var gateKeys = [
      'public_catalogue_enabled',
      'qr_routing_enabled',
      'apartment_rates_and_capacity_configured',
      'any_qr_route_active',
      'inventory_stock_verified',
      'booking_creation_enabled'
    ];
    var enabled = gateKeys.filter(function(key) {
      return truthy_(cfg[key]);
    });
    assert_(enabled.length === 0, 'Production gates unexpectedly enabled: ' + enabled.join(', '));
    return { checked_gates: gateKeys, enabled_gates: enabled };
  });

  report.completed_at = new Date().toISOString();
  report.verdict = report.failed === 0 ? 'PASS' : 'FAIL';

  Logger.log('=== WESTVIEW v6.1 REGRESSION SUMMARY ===');
  Logger.log(JSON.stringify(report));
  report.tests.forEach(function(t) {
    Logger.log(t.status + ' | ' + t.name + (t.error ? ' | ' + t.error : ''));
  });
  Logger.log('=== END WESTVIEW v6.1 REGRESSION SUMMARY ===');

  return report;
}
