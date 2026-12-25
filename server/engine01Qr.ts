/**
 * HOEOS Engine 01: QR Resolution & Apartment Routing
 *
 * Strictly isolated from Engine 02 (Menu Management).
 * - Bypasses all catalogue caches.
 * - Never exposes internal apartmentId on public responses.
 * - Handles all boundary cases with explicit controlled error codes.
 */
import type {
  Apartment,
  ApartmentPhoto,
  PublicApartmentView,
  QrManifestAdminView,
  QrResolutionErrorCode,
  QrResolutionResult,
  QrScanEvent,
  QrStatus,
  StaffUserPublic,
} from '../src/types/hoeos.ts';
import {
  appendAuditLog,
  mutationLock,
  readWorkbook,
  writeWorkbookAtomic,
} from './sheetsAdapter.ts';
import {
  generateId,
  generateSecureQrToken,
  isValidMediaUrl,
  normalizeStringArray,
} from './utils.ts';

const VALID_TOKEN_PATTERN = /^[A-Za-z0-9_-]{10,64}$/;
const MAX_SCAN_EVENTS = 1000;

export function toPublicApartmentView(apt: Apartment): PublicApartmentView {
  return {
    qrId: apt.qrId,
    name: apt.name,
    number: apt.number,
    category: apt.category,
    description: apt.description,
    bedrooms: apt.bedrooms,
    bedConfiguration: apt.bedConfiguration,
    maxOccupancy: apt.maxOccupancy,
    amenities: apt.amenities,
    facilities: apt.facilities,
    houseRules: apt.houseRules,
    nightlyPrice: apt.nightlyPrice,
    currency: apt.currency,
    photos: [...apt.photos].sort((a, b) => a.displayOrder - b.displayOrder),
    displayOrder: apt.displayOrder,
    updatedAt: apt.updatedAt,
  };
}

function recordScanEvent(
  event: Omit<QrScanEvent, 'eventId' | 'scannedAt'>,
  matchedQrId?: string
): void {
  // Append-only telemetry write locked to prevent race conditions
  void mutationLock.runExclusive(async () => {
    const wb = readWorkbook();
    const now = new Date().toISOString();
    wb.QR_SCAN_EVENTS.unshift({
      eventId: generateId('SCN'),
      scannedAt: now,
      ...event,
    });
    if (wb.QR_SCAN_EVENTS.length > MAX_SCAN_EVENTS) {
      wb.QR_SCAN_EVENTS.length = MAX_SCAN_EVENTS;
    }
    if (matchedQrId) {
      const entry = wb.APARTMENT_QR_MANIFEST.find((m) => m.qrId === matchedQrId);
      if (entry) {
        entry.scanCount += 1;
        entry.lastScannedAt = now;
      }
    }
    writeWorkbookAtomic(wb);
  });
}

export interface QrResolveOutcome {
  ok: boolean;
  httpStatus: number;
  result: QrResolutionResult | null;
  errorCode: QrResolutionErrorCode | null;
  errorMessage: string | null;
}

/**
 * Resolves a scanned QR token. ALWAYS bypasses cache.
 */
export function resolveQrToken(
  rawToken: unknown,
  context: { userAgent: string; referer: string }
): QrResolveOutcome {
  const safeUa = (context.userAgent || '').slice(0, 240);
  const safeRef = (context.referer || '').slice(0, 240);

  if (typeof rawToken !== 'string' || rawToken.length === 0) {
    recordScanEvent({
      qrId: null,
      tokenAttempt: '',
      outcome: 'EMPTY_TOKEN',
      userAgent: safeUa,
      referer: safeRef,
    });
    return {
      ok: false,
      httpStatus: 400,
      result: null,
      errorCode: 'EMPTY_TOKEN',
      errorMessage: 'No QR token was provided. Please scan the apartment QR code again.',
    };
  }

  // Strictly reject any whitespace (leading, trailing, or internal) rather than silently normalizing
  if (/\s/.test(rawToken)) {
    recordScanEvent({
      qrId: null,
      tokenAttempt: rawToken.slice(0, 64),
      outcome: 'MALFORMED_TOKEN',
      userAgent: safeUa,
      referer: safeRef,
    });
    return {
      ok: false,
      httpStatus: 400,
      result: null,
      errorCode: 'MALFORMED_TOKEN',
      errorMessage: 'This QR code contains invalid whitespace characters and cannot be resolved.',
    };
  }

  if (!VALID_TOKEN_PATTERN.test(rawToken)) {
    recordScanEvent({
      qrId: null,
      tokenAttempt: rawToken.slice(0, 64),
      outcome: 'MALFORMED_TOKEN',
      userAgent: safeUa,
      referer: safeRef,
    });
    return {
      ok: false,
      httpStatus: 400,
      result: null,
      errorCode: 'MALFORMED_TOKEN',
      errorMessage: 'This QR code format is invalid. Please contact reception for assistance.',
    };
  }

  const wb = readWorkbook();
  const exactEntry = wb.APARTMENT_QR_MANIFEST.find((m) => m.token === rawToken);

  if (!exactEntry) {
    // Check case-insensitive match strictly to report CASE_MISMATCH without resolving!
    const caseFoldMatch = wb.APARTMENT_QR_MANIFEST.find(
      (m) => m.token.toLowerCase() === rawToken.toLowerCase()
    );
    if (caseFoldMatch) {
      recordScanEvent({
        qrId: caseFoldMatch.qrId,
        tokenAttempt: rawToken.slice(0, 64),
        outcome: 'CASE_MISMATCH',
        userAgent: safeUa,
        referer: safeRef,
      });
      return {
        ok: false,
        httpStatus: 404,
        result: null,
        errorCode: 'CASE_MISMATCH',
        errorMessage:
          'QR tokens are case-sensitive. The scanned link does not match any active apartment token.',
      };
    }

    recordScanEvent({
      qrId: null,
      tokenAttempt: rawToken.slice(0, 64),
      outcome: 'NOT_FOUND',
      userAgent: safeUa,
      referer: safeRef,
    });
    return {
      ok: false,
      httpStatus: 404,
      result: null,
      errorCode: 'NOT_FOUND',
      errorMessage: 'We could not find an apartment destination matching this QR code.',
    };
  }

  if (exactEntry.status !== 'active') {
    recordScanEvent({
      qrId: exactEntry.qrId,
      tokenAttempt: rawToken.slice(0, 64),
      outcome: 'REVOKED_TOKEN',
      userAgent: safeUa,
      referer: safeRef,
    });
    return {
      ok: false,
      httpStatus: 410,
      result: null,
      errorCode: 'REVOKED_TOKEN',
      errorMessage:
        'This apartment QR code has been revoked by Westview management. Please request an updated code from reception.',
    };
  }

  const apartment = wb.APARTMENTS.find((a) => a.apartmentId === exactEntry.apartmentId);
  if (!apartment) {
    recordScanEvent({
      qrId: exactEntry.qrId,
      tokenAttempt: rawToken.slice(0, 64),
      outcome: 'MISSING_APARTMENT',
      userAgent: safeUa,
      referer: safeRef,
    });
    return {
      ok: false,
      httpStatus: 404,
      result: null,
      errorCode: 'MISSING_APARTMENT',
      errorMessage:
        'No apartment configuration is currently mapped to this QR code. Please contact reception.',
    };
  }

  if (!apartment.active) {
    recordScanEvent({
      qrId: exactEntry.qrId,
      tokenAttempt: rawToken.slice(0, 64),
      outcome: 'INACTIVE_APARTMENT',
      userAgent: safeUa,
      referer: safeRef,
    });
    return {
      ok: false,
      httpStatus: 404,
      result: null,
      errorCode: 'INACTIVE_APARTMENT',
      errorMessage:
        'This apartment destination is currently inactive. Please contact reception for assistance.',
    };
  }

  const resolvedAt = new Date().toISOString();
  recordScanEvent(
    {
      qrId: exactEntry.qrId,
      tokenAttempt: `${rawToken.slice(0, 4)}…${rawToken.slice(-4)}`,
      outcome: 'resolved',
      userAgent: safeUa,
      referer: safeRef,
    },
    exactEntry.qrId
  );

  return {
    ok: true,
    httpStatus: 200,
    result: {
      canonicalQrId: exactEntry.qrId,
      canonicalPath: `/q/${exactEntry.token}`,
      apartment: toPublicApartmentView(apartment),
      resolvedAt,
    },
    errorCode: null,
    errorMessage: null,
  };
}

export function listPublicApartments(): PublicApartmentView[] {
  const wb = readWorkbook();
  return wb.APARTMENTS.filter((a) => a.active)
    .sort((a, b) => a.displayOrder - b.displayOrder)
    .map(toPublicApartmentView);
}

export function getPublicApartmentByQrId(qrId: string): PublicApartmentView | null {
  const wb = readWorkbook();
  const normalized = qrId.trim().toUpperCase();
  const apt = wb.APARTMENTS.find((a) => a.qrId.toUpperCase() === normalized && a.active);
  return apt ? toPublicApartmentView(apt) : null;
}

// ============================================================
// ENGINE 01 ADMIN OPERATIONS (LOCKED, AUDITED, READ-BACK)
// ============================================================

export function adminListQrManifest(): QrManifestAdminView[] {
  const wb = readWorkbook();
  return wb.APARTMENT_QR_MANIFEST.map((entry) => {
    const apartment = wb.APARTMENTS.find((a) => a.apartmentId === entry.apartmentId) ?? null;
    return {
      ...entry,
      apartment,
      publicPath: `/q/${entry.token}`,
    };
  }).sort((a, b) => a.qrId.localeCompare(b.qrId));
}

export function adminGetQrById(qrId: string): QrManifestAdminView | null {
  const list = adminListQrManifest();
  return list.find((item) => item.qrId === qrId) ?? null;
}

export function adminGetScanTelemetry(qrId?: string): {
  totalScans: number;
  resolvedScans: number;
  rejectedScans: number;
  recentEvents: QrScanEvent[];
} {
  const wb = readWorkbook();
  const filtered = qrId
    ? wb.QR_SCAN_EVENTS.filter((e) => e.qrId === qrId)
    : wb.QR_SCAN_EVENTS;
  const resolvedScans = filtered.filter((e) => e.outcome === 'resolved').length;
  return {
    totalScans: filtered.length,
    resolvedScans,
    rejectedScans: filtered.length - resolvedScans,
    recentEvents: filtered.slice(0, 100),
  };
}

export async function adminSetQrStatus(
  qrId: string,
  status: QrStatus,
  actor: StaffUserPublic
): Promise<{ entry: QrManifestAdminView; readBackVerified: boolean }> {
  if (status !== 'active' && status !== 'revoked') {
    throw new Error('Status must be "active" or "revoked".');
  }
  return mutationLock.runExclusive(async () => {
    const wb = readWorkbook();
    const entry = wb.APARTMENT_QR_MANIFEST.find((m) => m.qrId === qrId);
    if (!entry) {
      throw new Error(`QR identifier ${qrId} not found.`);
    }
    const now = new Date().toISOString();
    entry.status = status;
    entry.updatedAt = now;
    entry.revokedAt = status === 'revoked' ? now : null;

    appendAuditLog(wb, {
      actorEmail: actor.email,
      actorRole: actor.role,
      engine: 'engine01_qr',
      action: status === 'revoked' ? 'QR_REVOKE' : 'QR_ACTIVATE',
      targetId: qrId,
      summary: `Set ${qrId} status to ${status}`,
    });

    writeWorkbookAtomic(wb);

    // Persistence read-back verification
    const verifyWb = readWorkbook();
    const verified = verifyWb.APARTMENT_QR_MANIFEST.find((m) => m.qrId === qrId);
    if (!verified || verified.status !== status) {
      throw new Error('Persistence read-back verification failed for QR status update.');
    }
    const apartment =
      verifyWb.APARTMENTS.find((a) => a.apartmentId === verified.apartmentId) ?? null;

    return {
      entry: {
        ...verified,
        apartment,
        publicPath: `/q/${verified.token}`,
      },
      readBackVerified: true,
    };
  });
}

export async function adminRotateQrToken(
  qrId: string,
  actor: StaffUserPublic
): Promise<{ entry: QrManifestAdminView; readBackVerified: boolean }> {
  return mutationLock.runExclusive(async () => {
    const wb = readWorkbook();
    const entry = wb.APARTMENT_QR_MANIFEST.find((m) => m.qrId === qrId);
    if (!entry) {
      throw new Error(`QR identifier ${qrId} not found.`);
    }

    let nextToken = generateSecureQrToken();
    const existingTokens = new Set(wb.APARTMENT_QR_MANIFEST.map((m) => m.token));
    while (existingTokens.has(nextToken)) {
      nextToken = generateSecureQrToken();
    }

    const now = new Date().toISOString();
    entry.token = nextToken;
    entry.status = 'active';
    entry.revokedAt = null;
    entry.updatedAt = now;

    appendAuditLog(wb, {
      actorEmail: actor.email,
      actorRole: actor.role,
      engine: 'engine01_qr',
      action: 'QR_ROTATE_TOKEN',
      targetId: qrId,
      summary: `Rotated unique token for ${qrId}`,
    });

    writeWorkbookAtomic(wb);

    const verifyWb = readWorkbook();
    const verified = verifyWb.APARTMENT_QR_MANIFEST.find((m) => m.qrId === qrId);
    if (!verified || verified.token !== nextToken) {
      throw new Error('Persistence read-back verification failed for QR token rotation.');
    }
    const apartment =
      verifyWb.APARTMENTS.find((a) => a.apartmentId === verified.apartmentId) ?? null;

    return {
      entry: {
        ...verified,
        apartment,
        publicPath: `/q/${verified.token}`,
      },
      readBackVerified: true,
    };
  });
}

export interface ApartmentUpdateInput {
  name?: unknown;
  number?: unknown;
  category?: unknown;
  description?: unknown;
  bedrooms?: unknown;
  bedConfiguration?: unknown;
  maxOccupancy?: unknown;
  amenities?: unknown;
  facilities?: unknown;
  houseRules?: unknown;
  nightlyPrice?: unknown;
  currency?: unknown;
  photos?: unknown;
  active?: unknown;
}

const VALID_PHOTO_CATEGORIES = new Set<ApartmentPhoto['category']>([
  'main',
  'bedroom',
  'living_room',
  'bathroom',
  'kitchen',
  'facility',
]);

export async function adminUpdateApartment(
  apartmentId: string,
  input: ApartmentUpdateInput,
  actor: StaffUserPublic
): Promise<{ apartment: Apartment; readBackVerified: boolean }> {
  return mutationLock.runExclusive(async () => {
    const wb = readWorkbook();
    const apt = wb.APARTMENTS.find((a) => a.apartmentId === apartmentId);
    if (!apt) {
      throw new Error(`Apartment ${apartmentId} not found.`);
    }

    if (typeof input.name === 'string') {
      const trimmed = input.name.trim();
      if (!trimmed) throw new Error('Apartment name cannot be empty.');
      apt.name = trimmed.slice(0, 120);
    }
    if (typeof input.number === 'string') {
      apt.number = input.number.trim().slice(0, 20);
    }
    if (typeof input.category === 'string') {
      apt.category = input.category.trim().slice(0, 80);
    }
    if (typeof input.description === 'string') {
      apt.description = input.description.trim().slice(0, 1500);
    }
    if (input.bedrooms === null || input.bedrooms === '') {
      apt.bedrooms = null;
    } else if (typeof input.bedrooms === 'number' && Number.isFinite(input.bedrooms)) {
      if (input.bedrooms < 0 || input.bedrooms > 20) {
        throw new Error('Bedrooms must be between 0 and 20.');
      }
      apt.bedrooms = Math.round(input.bedrooms);
    }
    if (typeof input.bedConfiguration === 'string') {
      apt.bedConfiguration = input.bedConfiguration.trim().slice(0, 200);
    }
    if (input.maxOccupancy === null || input.maxOccupancy === '') {
      apt.maxOccupancy = null;
    } else if (typeof input.maxOccupancy === 'number' && Number.isFinite(input.maxOccupancy)) {
      if (input.maxOccupancy < 1 || input.maxOccupancy > 30) {
        throw new Error('Maximum occupancy must be between 1 and 30.');
      }
      apt.maxOccupancy = Math.round(input.maxOccupancy);
    }
    if (input.nightlyPrice === null || input.nightlyPrice === '') {
      apt.nightlyPrice = null;
    } else if (typeof input.nightlyPrice === 'number' && Number.isFinite(input.nightlyPrice)) {
      if (input.nightlyPrice < 0) throw new Error('Nightly price cannot be negative.');
      apt.nightlyPrice = input.nightlyPrice;
    }
    if (typeof input.currency === 'string' && input.currency.trim()) {
      apt.currency = input.currency.trim().toUpperCase().slice(0, 8);
    }
    if (input.amenities !== undefined) {
      apt.amenities = normalizeStringArray(input.amenities);
    }
    if (input.facilities !== undefined) {
      apt.facilities = normalizeStringArray(input.facilities);
    }
    if (input.houseRules !== undefined) {
      apt.houseRules = normalizeStringArray(input.houseRules);
    }
    if (typeof input.active === 'boolean') {
      apt.active = input.active;
    }
    if (Array.isArray(input.photos)) {
      const sanitizedPhotos: ApartmentPhoto[] = [];
      for (let i = 0; i < Math.min(input.photos.length, 24); i++) {
        const p = input.photos[i] as Record<string, unknown>;
        if (!p || typeof p.url !== 'string') continue;
        const url = p.url.trim();
        if (!url || !isValidMediaUrl(url)) {
          throw new Error(`Invalid photo URL detected: ${url}`);
        }
        const category = VALID_PHOTO_CATEGORIES.has(p.category as ApartmentPhoto['category'])
          ? (p.category as ApartmentPhoto['category'])
          : 'facility';
        sanitizedPhotos.push({
          id: typeof p.id === 'string' && p.id.trim() ? p.id.trim() : generateId('PHT'),
          url,
          label: typeof p.label === 'string' ? p.label.trim().slice(0, 100) : '',
          category,
          altText:
            typeof p.altText === 'string' && p.altText.trim()
              ? p.altText.trim().slice(0, 180)
              : `${apt.name} photograph`,
          displayOrder: typeof p.displayOrder === 'number' ? p.displayOrder : i + 1,
        });
      }
      apt.photos = sanitizedPhotos;
    }

    const updatedAt = new Date().toISOString();
    apt.updatedAt = updatedAt;

    appendAuditLog(wb, {
      actorEmail: actor.email,
      actorRole: actor.role,
      engine: 'engine01_qr',
      action: 'APARTMENT_UPDATE',
      targetId: apartmentId,
      summary: `Updated destination configuration for ${apt.name} (${apt.qrId})`,
    });

    writeWorkbookAtomic(wb);

    const verifyWb = readWorkbook();
    const verified = verifyWb.APARTMENTS.find((a) => a.apartmentId === apartmentId);
    if (!verified || verified.updatedAt !== updatedAt) {
      throw new Error('Persistence read-back verification failed for apartment update.');
    }

    return { apartment: verified, readBackVerified: true };
  });
}
