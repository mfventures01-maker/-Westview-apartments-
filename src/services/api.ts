import type {
  Apartment,
  ApiResponse,
  AppConfig,
  AuditLogEntry,
  CatalogueOverview,
  GuestRegistrationAdminView,
  MenuCategory,
  MenuDepartment,
  MenuItem,
  PublicApartmentView,
  PublicCatalogueResponse,
  PublicMenuItemView,
  QrManifestAdminView,
  QrResolutionResult,
  QrScanEvent,
  QrStatus,
  RegistrationDraftRecord,
  RegistrationStatus,
  StaffUserPublic,
} from '../types/hoeos';

const CSRF_HEADER = { 'X-Requested-With': 'westview-hoeos' };

async function requestJson<T>(
  url: string,
  options: RequestInit = {}
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = {
    ...CSRF_HEADER,
    ...((options.headers as Record<string, string>) || {}),
  };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(url, {
    credentials: 'include',
    ...options,
    headers,
  });

  try {
    return (await res.json()) as ApiResponse<T>;
  } catch {
    return {
      ok: false,
      action: url,
      data: null,
      error: {
        code: 'INVALID_RESPONSE',
        message: `Server returned an unexpected response (HTTP ${res.status}).`,
      },
      meta: {
        timestamp: new Date().toISOString(),
        source: 'local_workbook_adapter',
      },
    };
  }
}

export function formatNgnPrice(amount: number | null, currency = 'NGN'): string {
  if (amount === null || !Number.isFinite(amount)) return 'Available on enquiry';
  try {
    return new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency: currency || 'NGN',
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString('en-NG')}`;
  }
}

export const publicApi = {
  getConfig: () => requestJson<AppConfig>('/api/v1/public/config'),
  getApartments: () => requestJson<PublicApartmentView[]>('/api/v1/public/apartments'),
  getApartmentByQrId: (qrId: string) =>
    requestJson<PublicApartmentView>(`/api/v1/public/apartments/${encodeURIComponent(qrId)}`),
  resolveQrToken: (rawToken: string) =>
    requestJson<QrResolutionResult>(
      `/api/v1/public/qr/resolve?token=${encodeURIComponent(rawToken)}`,
      { cache: 'no-store' }
    ),
  getDepartments: () => requestJson<MenuDepartment[]>('/api/v1/public/menu/departments'),
  getCatalogue: (
    departmentCode: string,
    opts?: { category?: string; q?: string; availableOnly?: boolean }
  ) => {
    const params = new URLSearchParams({ department: departmentCode });
    if (opts?.category && opts.category !== 'all') params.set('category', opts.category);
    if (opts?.q && opts.q.trim()) params.set('q', opts.q.trim());
    if (opts?.availableOnly) params.set('availableOnly', 'true');
    return requestJson<PublicCatalogueResponse>(
      `/api/v1/public/menu/catalogue?${params.toString()}`
    );
  },
  getMenuItem: (itemId: string) =>
    requestJson<PublicMenuItemView>(`/api/v1/public/menu/items/${encodeURIComponent(itemId)}`),

  // Westview Digital Guest Registration
  getRegistrationDraft: () =>
    requestJson<RegistrationDraftRecord | null>('/api/v1/public/registrations/draft', {
      cache: 'no-store',
    }),
  saveRegistrationDraft: (payload: {
    apartmentQrId: string;
    lockedFromQr: boolean;
    currentStep: number;
    payload: Record<string, unknown>;
  }) =>
    requestJson<{ draftId: string; currentStep: number; updatedAt: string; expiresAt: string }>(
      '/api/v1/public/registrations/draft',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  submitRegistration: (payload: Record<string, unknown>) =>
    requestJson<{
      registrationId: string;
      registrationRef: string;
      apartmentQrId: string;
      apartmentNumber: string;
      checkInDate: string;
      checkOutDate: string;
      numberOfNights: number;
      guestFullName: string;
      status: RegistrationStatus;
      submittedAt: string;
    }>('/api/v1/public/registrations/submit', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

export interface StaffStatus {
  authenticated: boolean;
  needsBootstrap: boolean;
  envPasscodeActive: boolean;
  user: StaffUserPublic | null;
}

export const staffApi = {
  getStatus: () => requestJson<StaffStatus>('/api/v1/staff/status'),
  bootstrap: (payload: { email: string; displayName: string; password: string }) =>
    requestJson<{ user: StaffUserPublic }>('/api/v1/staff/bootstrap', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (payload: { email: string; password: string }) =>
    requestJson<{ user: StaffUserPublic }>('/api/v1/staff/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logout: () =>
    requestJson<{ signedOut: boolean }>('/api/v1/staff/logout', { method: 'POST' }),

  getConfig: () => requestJson<AppConfig>('/api/v1/staff/config'),
  updateConfig: (patch: Partial<AppConfig>) =>
    requestJson<AppConfig>('/api/v1/staff/config', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  uploadImage: (dataUrl: string) =>
    requestJson<{ url: string; sizeBytes: number; mimeType: string }>('/api/v1/staff/upload', {
      method: 'POST',
      body: JSON.stringify({ dataUrl }),
    }),

  // Engine 01
  getQrManifest: () => requestJson<QrManifestAdminView[]>('/api/v1/staff/qr/manifest'),
  getQrTelemetry: (qrId?: string) =>
    requestJson<{
      totalScans: number;
      resolvedScans: number;
      rejectedScans: number;
      recentEvents: QrScanEvent[];
    }>(`/api/v1/staff/qr/telemetry${qrId ? `?qrId=${encodeURIComponent(qrId)}` : ''}`),
  setQrStatus: (qrId: string, status: QrStatus) =>
    requestJson<QrManifestAdminView>(`/api/v1/staff/qr/${encodeURIComponent(qrId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
  rotateQrToken: (qrId: string) =>
    requestJson<QrManifestAdminView>(`/api/v1/staff/qr/${encodeURIComponent(qrId)}/rotate`, {
      method: 'POST',
    }),
  updateApartment: (apartmentId: string, patch: Partial<Apartment>) =>
    requestJson<Apartment>(`/api/v1/staff/apartments/${encodeURIComponent(apartmentId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  // Engine 02
  getMenuOverview: () => requestJson<CatalogueOverview>('/api/v1/staff/menu/overview'),
  getDepartments: () => requestJson<MenuDepartment[]>('/api/v1/staff/menu/departments'),
  createDepartment: (payload: Partial<MenuDepartment>) =>
    requestJson<MenuDepartment>('/api/v1/staff/menu/departments', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateDepartment: (departmentId: string, patch: Partial<MenuDepartment>) =>
    requestJson<MenuDepartment>(
      `/api/v1/staff/menu/departments/${encodeURIComponent(departmentId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) }
    ),

  getCategories: () => requestJson<MenuCategory[]>('/api/v1/staff/menu/categories'),
  createCategory: (payload: Partial<MenuCategory>) =>
    requestJson<MenuCategory>('/api/v1/staff/menu/categories', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateCategory: (categoryId: string, patch: Partial<MenuCategory>) =>
    requestJson<MenuCategory>(
      `/api/v1/staff/menu/categories/${encodeURIComponent(categoryId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) }
    ),
  archiveCategory: (categoryId: string) =>
    requestJson<MenuCategory>(
      `/api/v1/staff/menu/categories/${encodeURIComponent(categoryId)}/archive`,
      { method: 'POST' }
    ),

  getItems: () => requestJson<MenuItem[]>('/api/v1/staff/menu/items'),
  createItem: (payload: Partial<MenuItem>) =>
    requestJson<MenuItem>('/api/v1/staff/menu/items', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateItem: (itemId: string, patch: Partial<MenuItem>) =>
    requestJson<MenuItem>(`/api/v1/staff/menu/items/${encodeURIComponent(itemId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  archiveItem: (itemId: string) =>
    requestJson<MenuItem>(`/api/v1/staff/menu/items/${encodeURIComponent(itemId)}/archive`, {
      method: 'POST',
    }),

  getAuditLogs: () => requestJson<AuditLogEntry[]>('/api/v1/staff/audit-logs'),

  // Guest Registrations (reception / super_admin)
  getRegistrations: (filters?: {
    q?: string;
    qrId?: string;
    checkInDate?: string;
    status?: string;
  }) => {
    const params = new URLSearchParams();
    if (filters?.q?.trim()) params.set('q', filters.q.trim());
    if (filters?.qrId && filters.qrId !== 'all') params.set('qrId', filters.qrId);
    if (filters?.checkInDate) params.set('checkInDate', filters.checkInDate);
    if (filters?.status && filters.status !== 'all') params.set('status', filters.status);
    const qs = params.toString();
    return requestJson<GuestRegistrationAdminView[]>(
      `/api/v1/staff/registrations${qs ? `?${qs}` : ''}`,
      { cache: 'no-store' }
    );
  },
  updateRegistrationStatus: (
    registrationId: string,
    status: RegistrationStatus,
    reason: string
  ) =>
    requestJson<GuestRegistrationAdminView>(
      `/api/v1/staff/registrations/${encodeURIComponent(registrationId)}/status`,
      { method: 'PATCH', body: JSON.stringify({ status, reason }) }
    ),
  correctRegistration: (
    registrationId: string,
    payload: {
      qrId?: string;
      reservationNumber?: string;
      checkInDate?: string;
      checkOutDate?: string;
      ratePerNight?: number | null;
      reason: string;
    }
  ) =>
    requestJson<GuestRegistrationAdminView>(
      `/api/v1/staff/registrations/${encodeURIComponent(registrationId)}/correct`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),
};
