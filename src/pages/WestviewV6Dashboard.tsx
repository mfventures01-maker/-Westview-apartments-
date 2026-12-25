import { ArrowLeft, LogOut, RefreshCw } from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { CapabilityStatePanel } from '../components/CapabilityStatePanel';
import { staffApi, type StaffStatus } from '../services/api';
import {
  isFeatureEnabled,
  resolveApartmentAvailabilityState,
  resolveCapabilityState,
} from '../services/westviewCapabilities';
import {
  createIdempotencyKey,
  getRecentClientDiagnostics,
  retrySafeRead,
  setClientDiagnosticSink,
  setSessionExpiredHandler,
  westviewClient,
  type ClientErrorKind,
  type SafeClientDiagnosticEntry,
} from '../services/westviewClient';
import {
  ALLOWED_MOVEMENT_TYPES,
  WESTVIEW_PRODUCTION_GATES,
  type BookingAvailabilityResponse,
  type BookingRecord,
  type HealthResponse,
  type HousekeepingTask,
  type InventoryDashboardResponse,
  type InventoryItem,
  type MenuCategoryRecord,
  type MenuItemRecord,
  type MovementType,
  type OccupancyRecord,
  type QrResolveResponse,
  type QrRouteRecord,
  type ReadinessResponse,
  type StockMovementRecord,
  type UpstreamDiagnostics,
} from '../types/westview';

interface WestviewV6DashboardProps {
  onNavigate: (path: string) => void;
}

type ConsoleTab = 'health' | 'bookings' | 'occupancy' | 'inventory' | 'menu' | 'qr';

interface UiNotice {
  variant:
    | 'ok'
    | 'SERVICE_UNAVAILABLE'
    | 'FEATURE_DISABLED'
    | 'FORBIDDEN'
    | 'VALIDATION_ERROR'
    | 'SERVER_ERROR';
  text: string;
  requestId?: string | null;
}

function mapErrorKindToNoticeVariant(kind: ClientErrorKind | null): UiNotice['variant'] {
  if (kind === 'feature_disabled') return 'FEATURE_DISABLED';
  if (kind === 'forbidden') return 'FORBIDDEN';
  if (kind === 'validation' || kind === 'conflict' || kind === 'not_found') {
    return 'VALIDATION_ERROR';
  }
  if (kind === 'service_unavailable' || kind === 'timeout' || kind === 'network') {
    return 'SERVICE_UNAVAILABLE';
  }
  return 'SERVER_ERROR';
}

export const WestviewV6Dashboard: React.FC<WestviewV6DashboardProps> = ({ onNavigate }) => {
  const [authStatus, setAuthStatus] = useState<StaffStatus | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authEmail, setAuthEmail] = useState('');
  const [authName, setAuthName] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [sessionExpiredBanner, setSessionExpiredBanner] = useState<{
    message: string;
    requestId: string;
  } | null>(null);
  const [returnTabAfterAuth, setReturnTabAfterAuth] = useState<ConsoleTab | null>(null);

  const [activeTab, setActiveTab] = useState<ConsoleTab>('health');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<UiNotice | null>(null);
  const [serviceResponding, setServiceResponding] = useState(false);
  const [upstreamConfigured, setUpstreamConfigured] = useState<boolean | null>(null);
  const [upstreamDiagnostics, setUpstreamDiagnostics] = useState<UpstreamDiagnostics | null>(null);
  const [recentLogs, setRecentLogs] = useState<readonly SafeClientDiagnosticEntry[]>(() =>
    getRecentClientDiagnostics()
  );

  // Tab 1: Health & Readiness
  const [healthData, setHealthData] = useState<HealthResponse | null>(null);
  const [readinessData, setReadinessData] = useState<ReadinessResponse | null>(null);

  // Tab 2: Booking & Availability
  const [availQuery, setAvailQuery] = useState({
    check_in_date: '',
    check_out_date: '',
    room_id: '',
  });
  const [availResponse, setAvailResponse] = useState<BookingAvailabilityResponse | null>(null);
  const [availSearched, setAvailSearched] = useState(false);
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [newBooking, setNewBooking] = useState({
    room_id: '',
    guest_name: '',
    guest_phone: '',
    guest_email: '',
    check_in_date: '',
    check_out_date: '',
    adults: 1,
    children: 0,
    idempotency_key: createIdempotencyKey('bk'),
  });
  const [confirmForm, setConfirmForm] = useState({
    booking_id: '',
    payment_reference: '',
  });

  // Tab 3: Occupancy & Housekeeping
  const [occupancies, setOccupancies] = useState<OccupancyRecord[]>([]);
  const [housekeepingTasks, setHousekeepingTasks] = useState<HousekeepingTask[]>([]);
  const [checkInBookingId, setCheckInBookingId] = useState('');
  const [checkOutBookingId, setCheckOutBookingId] = useState('');
  const [lastCheckOutResult, setLastCheckOutResult] = useState<Record<string, unknown> | null>(
    null
  );

  // Tab 4: Inventory & Movements
  const [invDashboard, setInvDashboard] = useState<InventoryDashboardResponse | null>(null);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  const [movements, setMovements] = useState<StockMovementRecord[]>([]);
  const [moveForm, setMoveForm] = useState<{
    inventory_item_id: string;
    movement_type: MovementType;
    quantity_delta: string;
    reason: string;
    idempotency_key: string;
    reference: string;
  }>({
    inventory_item_id: '',
    movement_type: 'RECEIPT',
    quantity_delta: '',
    reason: '',
    idempotency_key: createIdempotencyKey('mv'),
    reference: '',
  });

  // Tab 5: Menu & Categories
  const [categories, setCategories] = useState<MenuCategoryRecord[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItemRecord[]>([]);
  const [catForm, setCatForm] = useState({
    category_id: '',
    department: 'FOOD',
    name: '',
    description: '',
    active: true,
  });
  const [itemForm, setItemForm] = useState({
    item_id: '',
    category_id: '',
    department: 'FOOD',
    name: '',
    description: '',
    price: '',
    currency: 'NGN',
    available: true,
  });

  // Tab 6: QR Routes
  const [qrRoutes, setQrRoutes] = useState<QrRouteRecord[]>([]);
  const [qrResolveToken, setQrResolveToken] = useState('');
  const [qrResolveResult, setQrResolveResult] = useState<QrResolveResponse | null>(null);
  const [qrForm, setQrForm] = useState<{
    qr_id: string;
    room_id: string;
    apartment_name: string;
    status: 'ACTIVE' | 'REVOKED' | 'INACTIVE';
    destination_path: string;
    rotate_token: boolean;
  }>({
    qr_id: '',
    room_id: '',
    apartment_name: '',
    status: 'INACTIVE',
    destination_path: '',
    rotate_token: false,
  });

  const setOk = useCallback((text: string, requestId?: string | null) => {
    setNotice({ variant: 'ok', text, requestId });
  }, []);

  const setErr = useCallback(
    (
      errorKind: ClientErrorKind | null,
      error: { code: string; message: string } | null,
      requestId?: string | null
    ) => {
      // 401 is handled centrally by setSessionExpiredHandler
      if (errorKind === 'unauthorized') return;
      const text = error ? `${error.code}: ${error.message}` : 'Request failed.';
      setNotice({
        variant: mapErrorKindToNoticeVariant(errorKind),
        text,
        requestId,
      });
    },
    []
  );

  // Subscribe to safe redacted diagnostics & centralized HTTP 401 expiry
  useEffect(() => {
    setClientDiagnosticSink(() => {
      setRecentLogs(getRecentClientDiagnostics());
    });
    setSessionExpiredHandler(({ requestId, message }) => {
      setReturnTabAfterAuth(activeTab);
      setSessionExpiredBanner({ message, requestId });
      setAuthStatus((prev) => (prev ? { ...prev, authenticated: false, user: null } : null));
    });
    return () => {
      setClientDiagnosticSink(null);
      setSessionExpiredHandler(null);
    };
  }, [activeTab]);

  const loadHealthAndReadiness = useCallback(async () => {
    setBusy(true);
    setNotice(null);
    // FE-06: Safe GET reads may use retrySafeRead
    const [hRes, rRes] = await Promise.all([
      retrySafeRead(() => westviewClient.health(), 1),
      retrySafeRead(() => westviewClient.readiness(), 1),
    ]);
    setUpstreamConfigured(hRes.meta.configured);
    setUpstreamDiagnostics(hRes.meta.diagnostics ?? rRes.meta.diagnostics ?? null);
    setServiceResponding(hRes.ok && rRes.ok);
    if (hRes.ok && hRes.data) setHealthData(hRes.data);
    else setHealthData(null);
    if (rRes.ok && rRes.data) setReadinessData(rRes.data);
    else setReadinessData(null);

    if (!hRes.ok) {
      setErr(hRes.errorKind, hRes.error, hRes.meta.requestId);
    } else if (!rRes.ok) {
      setErr(rRes.errorKind, rRes.error, rRes.meta.requestId);
    }
    setBusy(false);
  }, [setErr]);

  const loadTabData = useCallback(
    async (tab: ConsoleTab) => {
      if (tab === 'health') {
        await loadHealthAndReadiness();
        return;
      }
      setBusy(true);
      setNotice(null);

      // Refresh readiness alongside feature tabs so gate status stays authoritative
      const readyRes = await retrySafeRead(() => westviewClient.readiness(), 1);
      setUpstreamConfigured(readyRes.meta.configured);
      setUpstreamDiagnostics(readyRes.meta.diagnostics ?? null);
      if (readyRes.ok && readyRes.data) {
        setReadinessData(readyRes.data);
        setServiceResponding(true);
      } else {
        setReadinessData(null);
        setServiceResponding(false);
      }

      if (tab === 'bookings') {
        const res = await westviewClient.bookingList();
        if (res.ok && Array.isArray(res.data)) {
          setBookings(res.data);
        } else if (!res.ok) {
          setErr(res.errorKind, res.error, res.meta.requestId);
        }
      } else if (tab === 'occupancy') {
        const [occRes, hkRes] = await Promise.all([
          westviewClient.occupancyList(),
          westviewClient.housekeepingList(),
        ]);
        if (occRes.ok && Array.isArray(occRes.data)) setOccupancies(occRes.data);
        if (hkRes.ok && Array.isArray(hkRes.data)) setHousekeepingTasks(hkRes.data);
        if (!occRes.ok) setErr(occRes.errorKind, occRes.error, occRes.meta.requestId);
        else if (!hkRes.ok) setErr(hkRes.errorKind, hkRes.error, hkRes.meta.requestId);
      } else if (tab === 'inventory') {
        const [dashRes, listRes, movRes] = await Promise.all([
          westviewClient.inventoryDashboard(),
          westviewClient.inventoryList(),
          westviewClient.inventoryMovementList({ limit: 50 }),
        ]);
        if (dashRes.ok && dashRes.data) setInvDashboard(dashRes.data);
        if (listRes.ok && Array.isArray(listRes.data)) setInventoryItems(listRes.data);
        if (movRes.ok && movRes.data && Array.isArray(movRes.data.movements)) {
          setMovements(movRes.data.movements);
        }
        if (!dashRes.ok) setErr(dashRes.errorKind, dashRes.error, dashRes.meta.requestId);
        else if (!listRes.ok) setErr(listRes.errorKind, listRes.error, listRes.meta.requestId);
        else if (!movRes.ok) setErr(movRes.errorKind, movRes.error, movRes.meta.requestId);
      } else if (tab === 'menu') {
        const [cRes, iRes] = await Promise.all([
          westviewClient.adminMenuCategoryList(),
          westviewClient.adminMenuItemList(),
        ]);
        if (cRes.ok && Array.isArray(cRes.data)) setCategories(cRes.data);
        if (iRes.ok && Array.isArray(iRes.data)) setMenuItems(iRes.data);
        if (!cRes.ok) setErr(cRes.errorKind, cRes.error, cRes.meta.requestId);
        else if (!iRes.ok) setErr(iRes.errorKind, iRes.error, iRes.meta.requestId);
      } else if (tab === 'qr') {
        const res = await westviewClient.adminQrRouteList();
        if (res.ok && Array.isArray(res.data)) setQrRoutes(res.data);
        else if (!res.ok) setErr(res.errorKind, res.error, res.meta.requestId);
      }

      setBusy(false);
    },
    [loadHealthAndReadiness, setErr]
  );

  const checkAuth = useCallback(async () => {
    setAuthLoading(true);
    const res = await staffApi.getStatus();
    if (res.ok && res.data) {
      setAuthStatus(res.data);
      if (res.data.authenticated) {
        const targetTab = returnTabAfterAuth || 'health';
        setActiveTab(targetTab);
        setReturnTabAfterAuth(null);
        await loadTabData(targetTab);
      }
    }
    setAuthLoading(false);
  }, [loadTabData, returnTabAfterAuth]);

  useEffect(() => {
    void checkAuth();
    // Run once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setNotice(null);
    const res = authStatus?.needsBootstrap
      ? await staffApi.bootstrap({
          email: authEmail,
          displayName: authName,
          password: authPassword,
        })
      : await staffApi.login({
          email: authEmail,
          password: authPassword,
        });
    setAuthBusy(false);
    if (!res.ok) {
      setNotice({
        variant: 'VALIDATION_ERROR',
        text: res.error?.message || 'Authentication failed.',
      });
      return;
    }
    setAuthPassword('');
    setSessionExpiredBanner(null);
    await checkAuth();
  };

  const handleLogout = async () => {
    await staffApi.logout();
    setAuthStatus((prev) => (prev ? { ...prev, authenticated: false, user: null } : null));
    setSessionExpiredBanner(null);
    setHealthData(null);
    setReadinessData(null);
  };

  const handleTabSelect = (tab: ConsoleTab) => {
    setActiveTab(tab);
    void loadTabData(tab);
  };

  // ============================================================
  // AUTH GATE
  // ============================================================
  if (authLoading) {
    return (
      <section className="mx-auto max-w-4xl px-4 py-16">
        <CapabilityStatePanel variant="LOADING" message="Verifying staff session..." />
      </section>
    );
  }

  if (!authStatus?.authenticated || !authStatus.user) {
    return (
      <section className="mx-auto max-w-md px-4 py-14 sm:py-16">
        <p className="text-xs font-medium tracking-wider text-[#9A7D43] uppercase">
          Westview v6.1 Operations Console
        </p>
        <h1 className="mt-2 font-display text-3xl font-medium text-[#163026]">
          {authStatus?.needsBootstrap ? 'Initial Admin Setup' : 'Staff Sign In'}
        </h1>
        <p className="mt-2 text-sm text-[#5C605D]">
          Authenticate to access the 23-action backend console through the Express BFF.
        </p>

        {sessionExpiredBanner && (
          <div className="mt-5">
            <CapabilityStatePanel
              variant="UNAUTHORIZED"
              message={sessionExpiredBanner.message}
              requestId={sessionExpiredBanner.requestId}
            />
          </div>
        )}

        {notice && (
          <div className="mt-4">
            <CapabilityStatePanel
              variant={notice.variant === 'ok' ? 'ENABLED_WITH_RECORDS' : notice.variant}
              message={notice.text}
              requestId={notice.requestId}
            />
          </div>
        )}

        <form
          onSubmit={handleAuthSubmit}
          className="mt-6 space-y-4 border border-[rgba(22,48,38,0.14)] bg-[#F3EFE7]/50 p-6"
        >
          {authStatus?.needsBootstrap && (
            <div>
              <label className="block text-xs font-medium text-[#163026]" htmlFor="v6-auth-name">
                Display Name
              </label>
              <input
                id="v6-auth-name"
                type="text"
                required
                value={authName}
                onChange={(e) => setAuthName(e.target.value)}
                className="mt-1 min-h-[44px] w-full border border-[rgba(22,48,38,0.2)] bg-[#FAF8F4] px-3 text-sm text-[#1D211F]"
              />
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-[#163026]" htmlFor="v6-auth-email">
              Staff Email
            </label>
            <input
              id="v6-auth-email"
              type="email"
              required
              autoComplete="email"
              value={authEmail}
              onChange={(e) => setAuthEmail(e.target.value)}
              className="mt-1 min-h-[44px] w-full border border-[rgba(22,48,38,0.2)] bg-[#FAF8F4] px-3 text-sm text-[#1D211F]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#163026]" htmlFor="v6-auth-pass">
              Passcode
            </label>
            <input
              id="v6-auth-pass"
              type="password"
              required
              autoComplete={authStatus?.needsBootstrap ? 'new-password' : 'current-password'}
              value={authPassword}
              onChange={(e) => setAuthPassword(e.target.value)}
              className="mt-1 min-h-[44px] w-full border border-[rgba(22,48,38,0.2)] bg-[#FAF8F4] px-3 text-sm text-[#1D211F]"
            />
          </div>
          <button
            type="submit"
            disabled={authBusy}
            className="min-h-[44px] w-full bg-[#163026] px-4 text-xs font-medium tracking-wider text-[#FAF8F4] uppercase hover:bg-[#1E3F32] disabled:opacity-60"
          >
            {authBusy
              ? 'Authenticating...'
              : authStatus?.needsBootstrap
                ? 'Create Super Admin'
                : 'Sign In'}
          </button>
        </form>
      </section>
    );
  }

  const user = authStatus.user;

  // Derived capability descriptors (FE-07 & FE-08)
  const availabilityCap = resolveApartmentAvailabilityState({
    serviceResponding,
    readiness: readinessData,
    checkInDate: availQuery.check_in_date,
    checkOutDate: availQuery.check_out_date,
    roomCount: availResponse?.rooms?.length ?? 0,
  });

  const inventoryCap = resolveCapabilityState({
    serviceResponding,
    featureEnabled: isFeatureEnabled('inventory', readinessData),
    recordCount: inventoryItems.length,
    emptyMessage: 'Inventory is verified and enabled, with zero items currently listed.',
  });

  const qrCap = resolveCapabilityState({
    serviceResponding,
    featureEnabled: isFeatureEnabled('qrRouting', readinessData),
    recordCount: qrRoutes.length,
    emptyMessage: 'QR routing is enabled, with zero active routes returned.',
  });

  const catalogueCap = resolveCapabilityState({
    serviceResponding,
    featureEnabled: isFeatureEnabled('publicCatalogue', readinessData),
    recordCount: menuItems.length,
    emptyMessage: 'Catalogue is enabled, with zero items currently listed.',
  });

  return (
    <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8 lg:py-14">
      {/* Header */}
      <div className="flex flex-col gap-4 border-b border-[rgba(22,48,38,0.12)] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium tracking-wider text-[#9A7D43] uppercase">
            <span>{user.displayName}</span>
            <span className="mx-2 text-[#D9CEB8]" aria-hidden="true">
              /
            </span>
            <span className="font-mono">{user.role}</span>
          </p>
          <h1 className="mt-1 font-display text-3xl font-medium text-[#163026] sm:text-4xl">
            Westview v6.1 Operations Console
          </h1>
          <p className="mt-1 text-xs text-[#5C605D]">
            Connected strictly via the centralized <span className="font-mono">/api/v6</span> BFF
            client (5 GET, 18 POST). Capabilities reflect live backend readiness gates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start">
          <button
            type="button"
            onClick={() => onNavigate('/admin')}
            className="inline-flex min-h-[44px] items-center gap-2 border border-[rgba(22,48,38,0.2)] px-4 text-xs font-medium text-[#163026] hover:bg-[#F3EFE7]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Admin Portal
          </button>
          <button
            type="button"
            onClick={() => void loadTabData(activeTab)}
            disabled={busy}
            className="inline-flex min-h-[44px] items-center gap-2 border border-[rgba(22,48,38,0.2)] px-4 text-xs font-medium text-[#163026] hover:bg-[#F3EFE7] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex min-h-[44px] items-center gap-2 border border-[rgba(22,48,38,0.2)] px-4 text-xs font-medium text-[#163026] hover:bg-[#F3EFE7]"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </div>

      {/* Upstream configuration banner when BFF reports unconfigured */}
      {upstreamConfigured === false && (
        <div className="mt-6">
          <CapabilityStatePanel
            variant="SERVICE_UNAVAILABLE"
            title="Service Temporarily Unavailable"
            message="Service temporarily unavailable. Please try again. The server-side backend connection is not yet configured; no placeholder business records are displayed."
            onRetry={() => void loadTabData(activeTab)}
            retryLabel="Retry Check"
          />
        </div>
      )}

      {notice && (
        <div className="mt-5">
          {notice.variant === 'ok' ? (
            <div
              role="status"
              className="border border-[#1D5740]/30 bg-[#EDF5F1] px-4 py-3 text-xs text-[#1D5740]"
            >
              <p>{notice.text}</p>
              {notice.requestId && (
                <p className="mt-1 font-mono text-[11px] text-[#5C605D]">
                  Reference ID: {notice.requestId}
                </p>
              )}
            </div>
          ) : (
            <CapabilityStatePanel
              variant={notice.variant}
              message={notice.text}
              requestId={notice.requestId}
              onRetry={
                notice.variant === 'SERVICE_UNAVAILABLE'
                  ? () => void loadTabData(activeTab)
                  : undefined
              }
            />
          )}
        </div>
      )}

      {/* Navigation Tabs */}
      <div
        role="tablist"
        aria-label="Westview v6.1 console sections"
        className="mt-6 flex gap-1 overflow-x-auto border-b border-[rgba(22,48,38,0.12)]"
      >
        {(
          [
            ['health', 'Health & Readiness'],
            ['bookings', 'Booking & Availability'],
            ['occupancy', 'Occupancy & Housekeeping'],
            ['inventory', 'Inventory & Movements'],
            ['menu', 'Menu & Categories'],
            ['qr', 'QR Routes'],
          ] as [ConsoleTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            onClick={() => handleTabSelect(id)}
            className={`min-h-[44px] shrink-0 whitespace-nowrap border-b-2 px-4 text-xs font-medium transition-colors ${
              activeTab === id
                ? 'border-[#163026] text-[#163026]'
                : 'border-transparent text-[#5C605D] hover:text-[#163026]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: HEALTH & READINESS */}
      {activeTab === 'health' && (
        <div className="mt-8 space-y-8">
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <div className="border border-[rgba(22,48,38,0.12)] bg-[#FAF8F4] p-6">
              <p className="text-xs font-medium tracking-wider text-[#9A7D43] uppercase">
                GET /api/v6/health
              </p>
              <h2 className="mt-1 font-display text-2xl text-[#163026]">Service Health</h2>
              {healthData ? (
                <dl className="mt-4 divide-y divide-[rgba(22,48,38,0.08)] text-xs">
                  <div className="flex justify-between py-2">
                    <dt className="text-[#5C605D]">Status</dt>
                    <dd className="font-mono text-[#163026]">
                      {String(healthData.status ?? (healthData.ok ? 'OK' : 'UNKNOWN'))}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-[#5C605D]">Version</dt>
                    <dd className="font-mono text-[#163026]">
                      {String(healthData.version ?? '—')}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-[#5C605D]">Upstream State</dt>
                    <dd className="font-mono text-[#163026]">
                      {upstreamDiagnostics?.state ?? 'UNKNOWN'}
                    </dd>
                  </div>
                </dl>
              ) : (
                <div className="mt-4">
                  <CapabilityStatePanel
                    variant="SERVICE_UNAVAILABLE"
                    onRetry={() => void loadHealthAndReadiness()}
                  />
                </div>
              )}
            </div>

            <div className="border border-[rgba(22,48,38,0.12)] bg-[#FAF8F4] p-6">
              <p className="text-xs font-medium tracking-wider text-[#9A7D43] uppercase">
                GET /api/v6/readiness
              </p>
              <h2 className="mt-1 font-display text-2xl text-[#163026]">Readiness Summary</h2>
              {readinessData ? (
                <dl className="mt-4 divide-y divide-[rgba(22,48,38,0.08)] text-xs">
                  <div className="flex justify-between py-2">
                    <dt className="text-[#5C605D]">Ready</dt>
                    <dd className="font-mono text-[#163026]">
                      {String(readinessData.ready ?? false).toUpperCase()}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-[#5C605D]">Checked Sheets</dt>
                    <dd className="font-mono tabular-nums text-[#163026]">
                      {Array.isArray(readinessData.checked_sheets)
                        ? readinessData.checked_sheets.length
                        : (readinessData.checked_sheets ?? '—')}
                    </dd>
                  </div>
                  <div className="flex justify-between py-2">
                    <dt className="text-[#5C605D]">Enabled Gates</dt>
                    <dd className="font-mono tabular-nums text-[#163026]">
                      {Array.isArray(readinessData.enabled_gates)
                        ? readinessData.enabled_gates.length
                        : 0}{' '}
                      / {WESTVIEW_PRODUCTION_GATES.length}
                    </dd>
                  </div>
                </dl>
              ) : (
                <div className="mt-4">
                  <CapabilityStatePanel
                    variant="SERVICE_UNAVAILABLE"
                    onRetry={() => void loadHealthAndReadiness()}
                  />
                </div>
              )}
            </div>
          </div>

          {/* 6 Production Gates */}
          <div className="border-t border-[rgba(22,48,38,0.12)] pt-6">
            <h2 className="font-display text-2xl text-[#163026]">
              Production Gates (Live Backend State)
            </h2>
            <p className="mt-1 text-xs text-[#5C605D]">
              Capabilities remain unavailable in the UI until the backend confirms each required
              readiness gate is enabled.
            </p>
            <div className="mt-4 overflow-x-auto border border-[rgba(22,48,38,0.12)]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[rgba(22,48,38,0.12)] bg-[#F3EFE7] text-[#163026]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Gate Key</th>
                    <th className="px-4 py-3 font-medium">Reported State</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[rgba(22,48,38,0.08)]">
                  {WESTVIEW_PRODUCTION_GATES.map((gate) => {
                    const value = readinessData?.gates?.[gate];
                    const stateLabel =
                      value === true
                        ? 'ENABLED'
                        : value === false
                          ? 'DISABLED'
                          : 'UNKNOWN (UNAVAILABLE)';
                    return (
                      <tr key={gate}>
                        <td className="px-4 py-3 font-mono text-[#163026]">{gate}</td>
                        <td
                          className={`px-4 py-3 font-mono font-medium ${
                            value === true
                              ? 'text-[#1D5740]'
                              : value === false
                                ? 'text-[#8A5D18]'
                                : 'text-[#5C605D]'
                          }`}
                        >
                          {stateLabel}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* FE-10: Safe Request Correlation Log */}
          <div className="border-t border-[rgba(22,48,38,0.12)] pt-6">
            <h2 className="font-display text-2xl text-[#163026]">
              Safe Request Diagnostics (FE-10)
            </h2>
            <p className="mt-1 text-xs text-[#5C605D]">
              Displays correlation IDs, HTTP status codes, and timings only. No payloads, cookies,
              tokens, or credentials are logged.
            </p>
            <div className="mt-4 overflow-x-auto border border-[rgba(22,48,38,0.12)]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[rgba(22,48,38,0.12)] bg-[#F3EFE7] text-[#163026]">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">Request ID</th>
                    <th className="px-3 py-2.5 font-medium">Method</th>
                    <th className="px-3 py-2.5 font-medium">Action</th>
                    <th className="px-3 py-2.5 font-medium">Status</th>
                    <th className="px-3 py-2.5 font-medium">Code</th>
                    <th className="px-3 py-2.5 font-medium">Duration</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[rgba(22,48,38,0.08)]">
                  {recentLogs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-6 text-center text-[#5C605D]">
                        No requests recorded yet in this session.
                      </td>
                    </tr>
                  ) : (
                    recentLogs.slice(0, 12).map((entry) => (
                      <tr key={`${entry.requestId}-${entry.timestamp}`}>
                        <td className="px-3 py-2 font-mono text-[11px]">{entry.requestId}</td>
                        <td className="px-3 py-2 font-mono">{entry.method}</td>
                        <td className="px-3 py-2 font-mono">{entry.action}</td>
                        <td className="px-3 py-2 font-mono tabular-nums">{entry.httpStatus}</td>
                        <td className="px-3 py-2 font-mono">{entry.errorCode ?? 'OK'}</td>
                        <td className="px-3 py-2 font-mono tabular-nums">
                          {entry.durationMs} ms
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: BOOKING & AVAILABILITY */}
      {activeTab === 'bookings' && (
        <div className="mt-8 space-y-10">
          {/* Exact Section 6 Capability-Aware Availability Decision State */}
          {availabilityCap.state !== 'ENABLED_WITH_RECORDS' &&
            (availabilityCap.state !== 'INVALID_DATES' || availSearched) && (
              <CapabilityStatePanel
                variant={availabilityCap.state}
                message={availabilityCap.message}
                onRetry={
                  availabilityCap.canRetry ? () => void loadTabData('bookings') : undefined
                }
              />
            )}

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setAvailSearched(true);
              setBusy(true);
              setNotice(null);
              const res = await westviewClient.bookingAvailability({
                check_in_date: availQuery.check_in_date,
                check_out_date: availQuery.check_out_date,
                room_id: availQuery.room_id || undefined,
              });
              setBusy(false);
              if (res.ok && res.data) {
                setAvailResponse(res.data);
                setOk('Availability query completed.', res.meta.requestId);
              } else {
                setAvailResponse(null);
                setErr(res.errorKind, res.error, res.meta.requestId);
              }
            }}
            className="border border-[rgba(22,48,38,0.12)] bg-[#FAF8F4] p-6"
          >
            <h2 className="font-display text-2xl text-[#163026]">Check Availability</h2>
            <p className="mt-1 text-xs text-[#5C605D]">GET /api/v6/booking/availability</p>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-4">
              <input
                type="date"
                required
                aria-label="Check-in date"
                value={availQuery.check_in_date}
                onChange={(e) => setAvailQuery({ ...availQuery, check_in_date: e.target.value })}
                className="min-h-[44px] border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs"
              />
              <input
                type="date"
                required
                aria-label="Check-out date"
                value={availQuery.check_out_date}
                onChange={(e) => setAvailQuery({ ...availQuery, check_out_date: e.target.value })}
                className="min-h-[44px] border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs"
              />
              <input
                type="text"
                placeholder="Room ID (optional)"
                value={availQuery.room_id}
                onChange={(e) => setAvailQuery({ ...availQuery, room_id: e.target.value })}
                className="min-h-[44px] border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs"
              />
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] bg-[#163026] px-4 text-xs font-medium text-[#FAF8F4] hover:bg-[#1E3F32] disabled:opacity-50"
              >
                Query Availability
              </button>
            </div>
            {availResponse && availabilityCap.state === 'ENABLED_WITH_RECORDS' && (
              <pre className="mt-4 overflow-x-auto border border-[rgba(22,48,38,0.12)] bg-[#F3EFE7] p-3 font-mono text-[11px] text-[#163026]">
                {JSON.stringify(availResponse, null, 2)}
              </pre>
            )}
          </form>

          {/* Gate-controlled booking create & confirm */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setNotice(null);
                const res = await westviewClient.bookingCreate({
                  idempotency_key: newBooking.idempotency_key,
                  room_id: newBooking.room_id || undefined,
                  guest_name: newBooking.guest_name,
                  guest_phone: newBooking.guest_phone || undefined,
                  guest_email: newBooking.guest_email || undefined,
                  check_in_date: newBooking.check_in_date,
                  check_out_date: newBooking.check_out_date,
                  adults: Number(newBooking.adults) || 1,
                  children: Number(newBooking.children) || 0,
                });
                setBusy(false);
                if (res.ok && res.data) {
                  setOk(
                    `Booking created: ${res.data.booking_id} (${res.data.status})`,
                    res.meta.requestId
                  );
                  setNewBooking((prev) => ({
                    ...prev,
                    idempotency_key: createIdempotencyKey('bk'),
                  }));
                  void loadTabData('bookings');
                } else {
                  setErr(res.errorKind, res.error, res.meta.requestId);
                }
              }}
              className="space-y-3 border border-[rgba(22,48,38,0.12)] bg-[#FAF8F4] p-6"
            >
              <h2 className="font-display text-2xl text-[#163026]">
                Create Booking (Gate-Controlled)
              </h2>
              <p className="text-xs text-[#5C605D]">
                POST /api/v6/booking/create — form data is preserved on failure and duplicate
                submissions are blocked while in flight.
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input
                  type="text"
                  required
                  placeholder="Guest full name"
                  value={newBooking.guest_name}
                  onChange={(e) => setNewBooking({ ...newBooking, guest_name: e.target.value })}
                  className="min-h-[44px] border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs"
                />
                <input
                  type="text"
                  placeholder="Room ID"
                  value={newBooking.room_id}
                  onChange={(e) => setNewBooking({ ...newBooking, room_id: e.target.value })}
                  className="min-h-[44px] border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs"
                />
                <input
                  type="date"
                  required
                  value={newBooking.check_in_date}
                  onChange={(e) => setNewBooking({ ...newBooking, check_in_date: e.target.value })}
                  className="min-h-[44px] border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs"
                />
                <input
                  type="date"
                  required
                  value={newBooking.check_out_date}
                  onChange={(e) => setNewBooking({ ...newBooking, check_out_date: e.target.value })}
                  className="min-h-[44px] border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs"
                />
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  aria-label="Booking idempotency key"
                  value={newBooking.idempotency_key}
                  onChange={(e) =>
                    setNewBooking({ ...newBooking, idempotency_key: e.target.value })
                  }
                  className="min-h-[44px] flex-1 border border-[rgba(22,48,38,0.2)] bg-white px-3 font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={() =>
                    setNewBooking({ ...newBooking, idempotency_key: createIdempotencyKey('bk') })
                  }
                  className="min-h-[44px] border border-[rgba(22,48,38,0.2)] px-3 text-xs text-[#163026] hover:bg-[#F3EFE7]"
                >
                  New Key
                </button>
              </div>
              <button
                type="submit"
                disabled={busy || isFeatureEnabled('bookingCreation', readinessData) === false}
                className="min-h-[44px] w-full bg-[#163026] px-4 text-xs font-medium text-[#FAF8F4] hover:bg-[#1E3F32] disabled:opacity-50"
              >
                {isFeatureEnabled('bookingCreation', readinessData) === false
                  ? 'Booking Creation Not Yet Enabled'
                  : 'Submit booking.create'}
              </button>
            </form>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setNotice(null);
                const res = await westviewClient.bookingConfirm({
                  booking_id: confirmForm.booking_id,
                  payment_reference: confirmForm.payment_reference || undefined,
                });
                setBusy(false);
                if (res.ok && res.data) {
                  setOk(
                    `Booking ${res.data.booking_id}: ${res.data.booking_status} / ${res.data.payment_status}`,
                    res.meta.requestId
                  );
                  void loadTabData('bookings');
                } else {
                  setErr(res.errorKind, res.error, res.meta.requestId);
                }
              }}
              className="space-y-3 border border-[rgba(22,48,38,0.12)] bg-[#FAF8F4] p-6"
            >
              <h2 className="font-display text-2xl text-[#163026]">Confirm Verified Booking</h2>
              <p className="text-xs text-[#5C605D]">
                POST /api/v6/booking/confirm — unverified payments are rejected by the backend.
              </p>
              <input
                type="text"
                required
                placeholder="Booking ID"
                value={confirmForm.booking_id}
                onChange={(e) => setConfirmForm({ ...confirmForm, booking_id: e.target.value })}
                className="min-h-[44px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 font-mono text-xs"
              />
              <input
                type="text"
                placeholder="Payment reference (optional)"
                value={confirmForm.payment_reference}
                onChange={(e) =>
                  setConfirmForm({ ...confirmForm, payment_reference: e.target.value })
                }
                className="min-h-[44px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 font-mono text-xs"
              />
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] w-full border border-[#163026] bg-[#163026] px-4 text-xs font-medium text-[#FAF8F4] hover:bg-[#1E3F32] disabled:opacity-50"
              >
                Submit booking.confirm
              </button>
            </form>
          </div>

          <div>
            <h2 className="font-display text-2xl text-[#163026]">Bookings (POST booking.list)</h2>
            <div className="mt-4 overflow-x-auto border border-[rgba(22,48,38,0.12)]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[rgba(22,48,38,0.12)] bg-[#F3EFE7] text-[#163026]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Booking ID</th>
                    <th className="px-4 py-3 font-medium">Guest</th>
                    <th className="px-4 py-3 font-medium">Room</th>
                    <th className="px-4 py-3 font-medium">Dates</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Payment</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[rgba(22,48,38,0.08)]">
                  {bookings.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-[#5C605D]">
                        {!serviceResponding
                          ? 'Service temporarily unavailable. Please try again.'
                          : isFeatureEnabled('bookingCreation', readinessData) === false
                            ? 'This feature is not yet enabled.'
                            : 'No bookings returned by the backend.'}
                      </td>
                    </tr>
                  ) : (
                    bookings.map((b) => (
                      <tr key={b.booking_id}>
                        <td className="px-4 py-3 font-mono text-[#163026]">{b.booking_id}</td>
                        <td className="px-4 py-3">{b.guest_name ?? '—'}</td>
                        <td className="px-4 py-3 font-mono">{b.room_id ?? '—'}</td>
                        <td className="px-4 py-3 font-mono">
                          {b.check_in_date ?? '—'} → {b.check_out_date ?? '—'}
                        </td>
                        <td className="px-4 py-3 font-mono">{b.status}</td>
                        <td className="px-4 py-3 font-mono">{b.payment_status}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: OCCUPANCY & HOUSEKEEPING */}
      {activeTab === 'occupancy' && (
        <div className="mt-8 space-y-10">
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setNotice(null);
                const res = await westviewClient.occupancyCheckIn({ booking_id: checkInBookingId });
                setBusy(false);
                if (res.ok && res.data) {
                  setOk(
                    `Checked in ${res.data.booking_id} at ${res.data.checked_in_at}`,
                    res.meta.requestId
                  );
                  setCheckInBookingId('');
                  void loadTabData('occupancy');
                } else {
                  setErr(res.errorKind, res.error, res.meta.requestId);
                }
              }}
              className="space-y-3 border border-[rgba(22,48,38,0.12)] bg-[#FAF8F4] p-6"
            >
              <h2 className="font-display text-2xl text-[#163026]">Guest Check-In</h2>
              <p className="text-xs text-[#5C605D]">POST /api/v6/occupancy/check_in</p>
              <input
                type="text"
                required
                placeholder="Confirmed Booking ID"
                value={checkInBookingId}
                onChange={(e) => setCheckInBookingId(e.target.value)}
                className="min-h-[44px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 font-mono text-xs"
              />
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] w-full bg-[#163026] px-4 text-xs font-medium text-[#FAF8F4] disabled:opacity-50"
              >
                Execute Check-In
              </button>
            </form>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setNotice(null);
                const res = await westviewClient.occupancyCheckOut({
                  booking_id: checkOutBookingId,
                });
                setBusy(false);
                if (res.ok && res.data) {
                  setLastCheckOutResult(res.data as Record<string, unknown>);
                  setOk(
                    `Checked out ${res.data.booking_id}. Housekeeping task: ${res.data.housekeeping_task_id ?? 'none'}`,
                    res.meta.requestId
                  );
                  setCheckOutBookingId('');
                  void loadTabData('occupancy');
                } else {
                  setErr(res.errorKind, res.error, res.meta.requestId);
                }
              }}
              className="space-y-3 border border-[rgba(22,48,38,0.12)] bg-[#FAF8F4] p-6"
            >
              <h2 className="font-display text-2xl text-[#163026]">Guest Check-Out</h2>
              <p className="text-xs text-[#5C605D]">POST /api/v6/occupancy/check_out</p>
              <input
                type="text"
                required
                placeholder="Checked-In Booking ID"
                value={checkOutBookingId}
                onChange={(e) => setCheckOutBookingId(e.target.value)}
                className="min-h-[44px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 font-mono text-xs"
              />
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] w-full bg-[#163026] px-4 text-xs font-medium text-[#FAF8F4] disabled:opacity-50"
              >
                Execute Check-Out
              </button>
              {lastCheckOutResult && (
                <pre className="overflow-x-auto border border-[rgba(22,48,38,0.12)] bg-[#F3EFE7] p-3 font-mono text-[11px]">
                  {JSON.stringify(lastCheckOutResult, null, 2)}
                </pre>
              )}
            </form>
          </div>

          <div>
            <h2 className="font-display text-2xl text-[#163026]">Active & Historical Occupancy</h2>
            <div className="mt-3 overflow-x-auto border border-[rgba(22,48,38,0.12)]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[rgba(22,48,38,0.12)] bg-[#F3EFE7] text-[#163026]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Booking ID</th>
                    <th className="px-4 py-3 font-medium">Room</th>
                    <th className="px-4 py-3 font-medium">Guest</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Checked In</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[rgba(22,48,38,0.08)]">
                  {occupancies.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-[#5C605D]">
                        {!serviceResponding
                          ? 'Service temporarily unavailable. Please try again.'
                          : 'No occupancy records returned by the backend.'}
                      </td>
                    </tr>
                  ) : (
                    occupancies.map((o, idx) => (
                      <tr key={o.occupancy_id ?? `${o.booking_id}-${idx}`}>
                        <td className="px-4 py-3 font-mono">{o.booking_id}</td>
                        <td className="px-4 py-3 font-mono">{o.room_id}</td>
                        <td className="px-4 py-3">{o.guest_name ?? '—'}</td>
                        <td className="px-4 py-3 font-mono">{o.status ?? '—'}</td>
                        <td className="px-4 py-3 font-mono">{o.checked_in_at ?? '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <h2 className="font-display text-2xl text-[#163026]">Housekeeping Tasks</h2>
            <div className="mt-3 overflow-x-auto border border-[rgba(22,48,38,0.12)]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[rgba(22,48,38,0.12)] bg-[#F3EFE7] text-[#163026]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Task ID</th>
                    <th className="px-4 py-3 font-medium">Booking</th>
                    <th className="px-4 py-3 font-medium">Room</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[rgba(22,48,38,0.08)]">
                  {housekeepingTasks.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-[#5C605D]">
                        {!serviceResponding
                          ? 'Service temporarily unavailable. Please try again.'
                          : 'No housekeeping tasks returned by the backend.'}
                      </td>
                    </tr>
                  ) : (
                    housekeepingTasks.map((t) => (
                      <tr key={t.housekeeping_task_id}>
                        <td className="px-4 py-3 font-mono">{t.housekeeping_task_id}</td>
                        <td className="px-4 py-3 font-mono">{t.booking_id ?? '—'}</td>
                        <td className="px-4 py-3 font-mono">{t.room_id ?? '—'}</td>
                        <td className="px-4 py-3 font-mono">{t.task_status}</td>
                        <td className="px-4 py-3">
                          {t.task_status !== 'COMPLETED' ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                setBusy(true);
                                const res = await westviewClient.housekeepingComplete({
                                  housekeeping_task_id: t.housekeeping_task_id,
                                });
                                setBusy(false);
                                if (res.ok) {
                                  setOk(
                                    `Completed task ${t.housekeeping_task_id}`,
                                    res.meta.requestId
                                  );
                                  void loadTabData('occupancy');
                                } else {
                                  setErr(res.errorKind, res.error, res.meta.requestId);
                                }
                              }}
                              className="min-h-[36px] border border-[#163026] px-3 text-xs text-[#163026] hover:bg-[#163026] hover:text-[#FAF8F4]"
                            >
                              Mark Complete
                            </button>
                          ) : (
                            <span className="font-mono text-[#1D5740]">DONE</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: INVENTORY & MOVEMENTS */}
      {activeTab === 'inventory' && (
        <div className="mt-8 space-y-10">
          {inventoryCap.state !== 'ENABLED_WITH_RECORDS' && (
            <CapabilityStatePanel
              variant={inventoryCap.state}
              message={inventoryCap.message}
              onRetry={inventoryCap.canRetry ? () => void loadTabData('inventory') : undefined}
            />
          )}

          {invDashboard && (
            <dl className="grid grid-cols-2 gap-6 border-y border-[rgba(22,48,38,0.12)] py-6 sm:grid-cols-4">
              <div>
                <dt className="text-xs text-[#5C605D]">Total Items</dt>
                <dd className="mt-1 font-display text-3xl tabular-nums text-[#163026]">
                  {invDashboard.total_items ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#5C605D]">Low Stock</dt>
                <dd className="mt-1 font-display text-3xl tabular-nums text-[#8A5D18]">
                  {invDashboard.low_stock_count ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#5C605D]">Out of Stock</dt>
                <dd className="mt-1 font-display text-3xl tabular-nums text-[#8E2C28]">
                  {invDashboard.out_of_stock_count ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#5C605D]">Stock Verified Gate</dt>
                <dd className="mt-1 font-mono text-sm text-[#163026]">
                  {invDashboard.inventory_stock_verified === true ? 'TRUE' : 'FALSE'}
                </dd>
              </div>
            </dl>
          )}

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const delta = Number(moveForm.quantity_delta);
              if (!Number.isFinite(delta) || delta === 0) {
                setNotice({
                  variant: 'VALIDATION_ERROR',
                  text: 'quantity_delta must be a non-zero number.',
                });
                return;
              }
              setBusy(true);
              setNotice(null);
              const res = await westviewClient.inventoryMove({
                inventory_item_id: moveForm.inventory_item_id,
                movement_type: moveForm.movement_type,
                quantity_delta: delta,
                reason: moveForm.reason,
                idempotency_key: moveForm.idempotency_key,
                reference: moveForm.reference || undefined,
              });
              setBusy(false);
              if (res.ok && res.data) {
                setOk(
                  `Movement ${res.data.movement_id}: persisted_delta=${res.data.persisted_delta}, current_stock=${res.data.current_stock}${res.data.replay ? ' (idempotent replay)' : ''}`,
                  res.meta.requestId
                );
                setMoveForm((prev) => ({
                  ...prev,
                  quantity_delta: '',
                  reason: '',
                  reference: '',
                  idempotency_key: createIdempotencyKey('mv'),
                }));
                void loadTabData('inventory');
              } else {
                setErr(res.errorKind, res.error, res.meta.requestId);
              }
            }}
            className="space-y-4 border border-[rgba(22,48,38,0.12)] bg-[#FAF8F4] p-6"
          >
            <div>
              <h2 className="font-display text-2xl text-[#163026]">Record Stock Movement</h2>
              <p className="text-xs text-[#5C605D]">
                POST /api/v6/inventory/move — never auto-retried; form values preserved on error.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <input
                type="text"
                required
                placeholder="inventory_item_id"
                value={moveForm.inventory_item_id}
                onChange={(e) => setMoveForm({ ...moveForm, inventory_item_id: e.target.value })}
                className="min-h-[44px] border border-[rgba(22,48,38,0.2)] bg-white px-3 font-mono text-xs"
              />
              <select
                aria-label="Movement type"
                value={moveForm.movement_type}
                onChange={(e) =>
                  setMoveForm({ ...moveForm, movement_type: e.target.value as MovementType })
                }
                className="min-h-[44px] border border-[rgba(22,48,38,0.2)] bg-white px-3 font-mono text-xs"
              >
                {ALLOWED_MOVEMENT_TYPES.map((mt) => (
                  <option key={mt} value={mt}>
                    {mt}
                  </option>
                ))}
              </select>
              <input
                type="number"
                required
                step="any"
                placeholder="quantity_delta (non-zero)"
                value={moveForm.quantity_delta}
                onChange={(e) => setMoveForm({ ...moveForm, quantity_delta: e.target.value })}
                className="min-h-[44px] border border-[rgba(22,48,38,0.2)] bg-white px-3 font-mono text-xs"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <input
                type="text"
                required
                placeholder="reason (required)"
                value={moveForm.reason}
                onChange={(e) => setMoveForm({ ...moveForm, reason: e.target.value })}
                className="min-h-[44px] border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs"
              />
              <input
                type="text"
                placeholder="reference (optional)"
                value={moveForm.reference}
                onChange={(e) => setMoveForm({ ...moveForm, reference: e.target.value })}
                className="min-h-[44px] border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs"
              />
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                required
                aria-label="Movement idempotency key"
                value={moveForm.idempotency_key}
                onChange={(e) => setMoveForm({ ...moveForm, idempotency_key: e.target.value })}
                className="min-h-[44px] flex-1 border border-[rgba(22,48,38,0.2)] bg-white px-3 font-mono text-xs"
              />
              <button
                type="button"
                onClick={() =>
                  setMoveForm({ ...moveForm, idempotency_key: createIdempotencyKey('mv') })
                }
                className="min-h-[44px] border border-[rgba(22,48,38,0.2)] px-4 text-xs text-[#163026] hover:bg-[#F3EFE7]"
              >
                New Key
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] bg-[#163026] px-6 text-xs font-medium text-[#FAF8F4] disabled:opacity-50"
              >
                Post Movement
              </button>
            </div>
          </form>

          {inventoryItems.length > 0 && (
            <div>
              <h2 className="font-display text-2xl text-[#163026]">
                Inventory Items (POST inventory.list)
              </h2>
              <div className="mt-3 overflow-x-auto border border-[rgba(22,48,38,0.12)]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[rgba(22,48,38,0.12)] bg-[#F3EFE7] text-[#163026]">
                    <tr>
                      <th className="px-4 py-3 font-medium">Item ID</th>
                      <th className="px-4 py-3 font-medium">Name</th>
                      <th className="px-4 py-3 font-medium">Category</th>
                      <th className="px-4 py-3 font-medium">Current Stock</th>
                      <th className="px-4 py-3 font-medium">Unit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[rgba(22,48,38,0.08)]">
                    {inventoryItems.map((it) => (
                      <tr key={it.inventory_item_id}>
                        <td className="px-4 py-3 font-mono">{it.inventory_item_id}</td>
                        <td className="px-4 py-3">{it.name ?? '—'}</td>
                        <td className="px-4 py-3">{it.category ?? '—'}</td>
                        <td className="px-4 py-3 font-mono tabular-nums">{it.current_stock}</td>
                        <td className="px-4 py-3">{it.unit ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {movements.length > 0 && (
            <div>
              <h2 className="font-display text-2xl text-[#163026]">
                Stock Movements (POST inventory.movement.list)
              </h2>
              <div className="mt-3 overflow-x-auto border border-[rgba(22,48,38,0.12)]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[rgba(22,48,38,0.12)] bg-[#F3EFE7] text-[#163026]">
                    <tr>
                      <th className="px-4 py-3 font-medium">Movement ID</th>
                      <th className="px-4 py-3 font-medium">Item</th>
                      <th className="px-4 py-3 font-medium">Type</th>
                      <th className="px-4 py-3 font-medium">Delta</th>
                      <th className="px-4 py-3 font-medium">Reason</th>
                      <th className="px-4 py-3 font-medium">Idempotency Key</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[rgba(22,48,38,0.08)]">
                    {movements.map((m) => (
                      <tr key={m.movement_id}>
                        <td className="px-4 py-3 font-mono">{m.movement_id}</td>
                        <td className="px-4 py-3 font-mono">{m.inventory_item_id}</td>
                        <td className="px-4 py-3 font-mono">{m.movement_type}</td>
                        <td className="px-4 py-3 font-mono tabular-nums">
                          {m.persisted_delta ?? m.quantity_delta}
                        </td>
                        <td className="px-4 py-3">{m.reason}</td>
                        <td className="px-4 py-3 font-mono text-[11px] text-[#5C605D]">
                          {m.idempotency_key}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 5: MENU & CATEGORIES */}
      {activeTab === 'menu' && (
        <div className="mt-8 space-y-10">
          {catalogueCap.state !== 'ENABLED_WITH_RECORDS' && (
            <CapabilityStatePanel
              variant={catalogueCap.state}
              message={catalogueCap.message}
              onRetry={catalogueCap.canRetry ? () => void loadTabData('menu') : undefined}
            />
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                const res = await westviewClient.adminMenuCategorySave({
                  category_id: catForm.category_id || undefined,
                  department: catForm.department,
                  name: catForm.name,
                  description: catForm.description || undefined,
                  active: catForm.active,
                });
                setBusy(false);
                if (res.ok) {
                  setOk(`Saved category ${catForm.name}`, res.meta.requestId);
                  setCatForm({
                    category_id: '',
                    department: 'FOOD',
                    name: '',
                    description: '',
                    active: true,
                  });
                  void loadTabData('menu');
                } else {
                  setErr(res.errorKind, res.error, res.meta.requestId);
                }
              }}
              className="space-y-3 border border-[rgba(22,48,38,0.12)] bg-[#FAF8F4] p-6"
            >
              <h2 className="font-display text-2xl text-[#163026]">Save Menu Category</h2>
              <p className="text-xs text-[#5C605D]">POST /api/v6/admin/menu/category/save</p>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  placeholder="category_id (optional)"
                  value={catForm.category_id}
                  onChange={(e) => setCatForm({ ...catForm, category_id: e.target.value })}
                  className="min-h-[44px] border border-[rgba(22,48,38,0.2)] bg-white px-3 font-mono text-xs"
                />
                <input
                  type="text"
                  placeholder="Department (FOOD / DRINKS)"
                  value={catForm.department}
                  onChange={(e) => setCatForm({ ...catForm, department: e.target.value })}
                  className="min-h-[44px] border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs"
                />
              </div>
              <input
                type="text"
                required
                placeholder="Category name"
                value={catForm.name}
                onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
                className="min-h-[44px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs"
              />
              <input
                type="text"
                placeholder="Description (optional)"
                value={catForm.description}
                onChange={(e) => setCatForm({ ...catForm, description: e.target.value })}
                className="min-h-[44px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs"
              />
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] w-full bg-[#163026] px-4 text-xs font-medium text-[#FAF8F4] disabled:opacity-50"
              >
                Save Category
              </button>
            </form>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                const parsedPrice = itemForm.price === '' ? null : Number(itemForm.price);
                const res = await westviewClient.adminMenuItemSave({
                  item_id: itemForm.item_id || undefined,
                  category_id: itemForm.category_id || undefined,
                  department: itemForm.department,
                  name: itemForm.name,
                  description: itemForm.description || undefined,
                  price: parsedPrice !== null && Number.isFinite(parsedPrice) ? parsedPrice : null,
                  currency: itemForm.currency,
                  available: itemForm.available,
                });
                setBusy(false);
                if (res.ok) {
                  setOk(`Saved menu item ${itemForm.name}`, res.meta.requestId);
                  setItemForm({
                    item_id: '',
                    category_id: '',
                    department: 'FOOD',
                    name: '',
                    description: '',
                    price: '',
                    currency: 'NGN',
                    available: true,
                  });
                  void loadTabData('menu');
                } else {
                  setErr(res.errorKind, res.error, res.meta.requestId);
                }
              }}
              className="space-y-3 border border-[rgba(22,48,38,0.12)] bg-[#FAF8F4] p-6"
            >
              <h2 className="font-display text-2xl text-[#163026]">Save Menu Item</h2>
              <p className="text-xs text-[#5C605D]">POST /api/v6/admin/menu/item/save</p>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  placeholder="item_id (optional)"
                  value={itemForm.item_id}
                  onChange={(e) => setItemForm({ ...itemForm, item_id: e.target.value })}
                  className="min-h-[44px] border border-[rgba(22,48,38,0.2)] bg-white px-3 font-mono text-xs"
                />
                <input
                  type="text"
                  placeholder="category_id"
                  value={itemForm.category_id}
                  onChange={(e) => setItemForm({ ...itemForm, category_id: e.target.value })}
                  className="min-h-[44px] border border-[rgba(22,48,38,0.2)] bg-white px-3 font-mono text-xs"
                />
              </div>
              <input
                type="text"
                required
                placeholder="Item name"
                value={itemForm.name}
                onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })}
                className="min-h-[44px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="number"
                  step="any"
                  placeholder="Price (from backend only)"
                  value={itemForm.price}
                  onChange={(e) => setItemForm({ ...itemForm, price: e.target.value })}
                  className="min-h-[44px] border border-[rgba(22,48,38,0.2)] bg-white px-3 font-mono text-xs"
                />
                <input
                  type="text"
                  placeholder="Department"
                  value={itemForm.department}
                  onChange={(e) => setItemForm({ ...itemForm, department: e.target.value })}
                  className="min-h-[44px] border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] w-full bg-[#163026] px-4 text-xs font-medium text-[#FAF8F4] disabled:opacity-50"
              >
                Save Menu Item
              </button>
            </form>
          </div>

          <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
            {categories.length > 0 && (
              <div>
                <h3 className="font-display text-xl text-[#163026]">
                  Categories ({categories.length})
                </h3>
                <div className="mt-3 overflow-x-auto border border-[rgba(22,48,38,0.12)]">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[rgba(22,48,38,0.12)] bg-[#F3EFE7]">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">ID</th>
                        <th className="px-4 py-2.5 font-medium">Name</th>
                        <th className="px-4 py-2.5 font-medium">Dept</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[rgba(22,48,38,0.08)]">
                      {categories.map((c) => (
                        <tr key={c.category_id}>
                          <td className="px-4 py-2.5 font-mono">{c.category_id}</td>
                          <td className="px-4 py-2.5">{c.name}</td>
                          <td className="px-4 py-2.5 font-mono">{c.department ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {menuItems.length > 0 && (
              <div>
                <h3 className="font-display text-xl text-[#163026]">
                  Menu Items ({menuItems.length})
                </h3>
                <div className="mt-3 overflow-x-auto border border-[rgba(22,48,38,0.12)]">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[rgba(22,48,38,0.12)] bg-[#F3EFE7]">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">ID</th>
                        <th className="px-4 py-2.5 font-medium">Name</th>
                        <th className="px-4 py-2.5 font-medium">Price</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[rgba(22,48,38,0.08)]">
                      {menuItems.map((it) => (
                        <tr key={it.item_id}>
                          <td className="px-4 py-2.5 font-mono">{it.item_id}</td>
                          <td className="px-4 py-2.5">{it.name}</td>
                          <td className="px-4 py-2.5 font-mono tabular-nums">
                            {typeof it.price === 'number'
                              ? `${it.currency ?? 'NGN'} ${it.price.toLocaleString()}`
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 6: QR ROUTES */}
      {activeTab === 'qr' && (
        <div className="mt-8 space-y-10">
          {qrCap.state !== 'ENABLED_WITH_RECORDS' && (
            <CapabilityStatePanel
              variant={qrCap.state}
              message={qrCap.message}
              onRetry={qrCap.canRetry ? () => void loadTabData('qr') : undefined}
            />
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                const res = await westviewClient.qrResolve({ token: qrResolveToken });
                setBusy(false);
                if (res.ok && res.data) {
                  setQrResolveResult(res.data);
                  setOk('Token resolved via GET /api/v6/qr/resolve.', res.meta.requestId);
                } else {
                  setQrResolveResult(null);
                  setErr(res.errorKind, res.error, res.meta.requestId);
                }
              }}
              className="space-y-3 border border-[rgba(22,48,38,0.12)] bg-[#FAF8F4] p-6"
            >
              <h2 className="font-display text-2xl text-[#163026]">Test QR Resolution</h2>
              <p className="text-xs text-[#5C605D]">GET /api/v6/qr/resolve?token=...</p>
              <input
                type="text"
                required
                placeholder="Paste QR token"
                value={qrResolveToken}
                onChange={(e) => setQrResolveToken(e.target.value)}
                className="min-h-[44px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 font-mono text-xs"
              />
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] w-full bg-[#163026] px-4 text-xs font-medium text-[#FAF8F4] disabled:opacity-50"
              >
                Resolve Token
              </button>
              {qrResolveResult && (
                <pre className="overflow-x-auto border border-[rgba(22,48,38,0.12)] bg-[#F3EFE7] p-3 font-mono text-[11px]">
                  {JSON.stringify(qrResolveResult, null, 2)}
                </pre>
              )}
            </form>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                const res = await westviewClient.adminQrRouteSave({
                  qr_id: qrForm.qr_id,
                  room_id: qrForm.room_id || undefined,
                  apartment_name: qrForm.apartment_name || undefined,
                  status: qrForm.status,
                  destination_path: qrForm.destination_path || undefined,
                  rotate_token: qrForm.rotate_token,
                });
                setBusy(false);
                if (res.ok) {
                  setOk(`Saved QR route ${qrForm.qr_id}`, res.meta.requestId);
                  void loadTabData('qr');
                } else {
                  setErr(res.errorKind, res.error, res.meta.requestId);
                }
              }}
              className="space-y-3 border border-[rgba(22,48,38,0.12)] bg-[#FAF8F4] p-6"
            >
              <h2 className="font-display text-2xl text-[#163026]">
                Save QR Route (Super Admin Only)
              </h2>
              <p className="text-xs text-[#5C605D]">POST /api/v6/admin/qr/route/save</p>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  placeholder="qr_id (e.g. WV-QR-001)"
                  value={qrForm.qr_id}
                  onChange={(e) => setQrForm({ ...qrForm, qr_id: e.target.value })}
                  className="min-h-[44px] border border-[rgba(22,48,38,0.2)] bg-white px-3 font-mono text-xs"
                />
                <input
                  type="text"
                  placeholder="room_id"
                  value={qrForm.room_id}
                  onChange={(e) => setQrForm({ ...qrForm, room_id: e.target.value })}
                  className="min-h-[44px] border border-[rgba(22,48,38,0.2)] bg-white px-3 font-mono text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  placeholder="Apartment name"
                  value={qrForm.apartment_name}
                  onChange={(e) => setQrForm({ ...qrForm, apartment_name: e.target.value })}
                  className="min-h-[44px] border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs"
                />
                <select
                  aria-label="QR route status"
                  value={qrForm.status}
                  onChange={(e) =>
                    setQrForm({
                      ...qrForm,
                      status: e.target.value as 'ACTIVE' | 'REVOKED' | 'INACTIVE',
                    })
                  }
                  className="min-h-[44px] border border-[rgba(22,48,38,0.2)] bg-white px-3 font-mono text-xs"
                >
                  <option value="INACTIVE">INACTIVE</option>
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="REVOKED">REVOKED</option>
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs text-[#163026]">
                <input
                  type="checkbox"
                  checked={qrForm.rotate_token}
                  onChange={(e) => setQrForm({ ...qrForm, rotate_token: e.target.checked })}
                />
                Rotate cryptographic token on save
              </label>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] w-full bg-[#163026] px-4 text-xs font-medium text-[#FAF8F4] disabled:opacity-50"
              >
                Save QR Route
              </button>
            </form>
          </div>

          {qrRoutes.length > 0 && (
            <div>
              <h2 className="font-display text-2xl text-[#163026]">
                QR Routes (POST admin.qr.route.list)
              </h2>
              <div className="mt-3 overflow-x-auto border border-[rgba(22,48,38,0.12)]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[rgba(22,48,38,0.12)] bg-[#F3EFE7]">
                    <tr>
                      <th className="px-4 py-3 font-medium">QR ID</th>
                      <th className="px-4 py-3 font-medium">Room</th>
                      <th className="px-4 py-3 font-medium">Apartment</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium">Scans</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[rgba(22,48,38,0.08)]">
                    {qrRoutes.map((r) => (
                      <tr key={r.qr_id}>
                        <td className="px-4 py-3 font-mono">{r.qr_id}</td>
                        <td className="px-4 py-3 font-mono">{r.room_id ?? '—'}</td>
                        <td className="px-4 py-3">{r.apartment_name ?? '—'}</td>
                        <td className="px-4 py-3 font-mono">{r.status}</td>
                        <td className="px-4 py-3 font-mono tabular-nums">{r.scan_count ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
