import fs from 'fs';
import path from 'path';
import type {
  Apartment,
  AuditLogEntry,
  MenuCategory,
  MenuDepartment,
  QrManifestEntry,
  WorkbookData,
} from '../src/types/hoeos.ts';
import { AsyncMutex, generateId, generateSecureQrToken } from './utils.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const WORKBOOK_FILE = path.join(DATA_DIR, 'westview_workbook.json');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
/** Strictly private storage directory for guest ID documents — never served publicly. */
export const PRIVATE_ID_DOCS_DIR = path.join(DATA_DIR, 'private_id_docs');

export const mutationLock = new AsyncMutex();

/**
 * Generates the initial baseline workbook for Westview Luxury Apartments.
 *
 * Integrity Guarantee:
 * - Exactly five configured apartment routes (WV-QR-001 .. WV-QR-005).
 * - Unique, cryptographically generated non-sequential QR tokens.
 * - Unverified apartment prices, bedrooms, amenities, photos, and business contact
 *   details are left empty/null rather than fabricated.
 * - Two initial departments (FOOD, DRINKS) with suggested template categories.
 * - Zero fabricated menu items, descriptions, prices, or stock photographs.
 */
function buildInitialWorkbook(): WorkbookData {
  const now = new Date().toISOString();

  const apartments: Apartment[] = [1, 2, 3, 4, 5].map((num) => {
    const padded = String(num).padStart(2, '0');
    const idPad = String(num).padStart(3, '0');
    return {
      apartmentId: `WV-APT-${idPad}`,
      qrId: `WV-QR-${idPad}`,
      name: `Westview Apartment ${padded}`,
      number: padded,
      category: 'Private Residence',
      description: '',
      bedrooms: null,
      bedConfiguration: '',
      maxOccupancy: null,
      amenities: [],
      facilities: [],
      houseRules: [],
      nightlyPrice: null,
      currency: 'NGN',
      photos: [],
      active: true,
      displayOrder: num,
      updatedAt: now,
    };
  });

  const qrManifest: QrManifestEntry[] = apartments.map((apt) => ({
    qrId: apt.qrId,
    token: generateSecureQrToken(),
    apartmentId: apt.apartmentId,
    status: 'active',
    createdAt: now,
    updatedAt: now,
    revokedAt: null,
    scanCount: 0,
    lastScannedAt: null,
  }));

  const departments: MenuDepartment[] = [
    {
      departmentId: 'DEPT-FOOD',
      code: 'FOOD',
      name: 'Food',
      description: 'Breakfast, Nigerian classics, continental dishes, grills, and desserts.',
      active: true,
      displayOrder: 1,
      updatedAt: now,
    },
    {
      departmentId: 'DEPT-DRINKS',
      code: 'DRINKS',
      name: 'Drinks',
      description: 'Soft drinks, bottled water, fresh juices, mocktails, cocktails, and wines.',
      active: true,
      displayOrder: 2,
      updatedAt: now,
    },
  ];

  const suggestedFoodCategories = [
    'Breakfast',
    'Nigerian Cuisine',
    'Continental Meals',
    'Rice Dishes',
    'Soups and Swallow',
    'Grills and Barbecue',
    'Snacks',
    'Desserts',
  ];

  const suggestedDrinksCategories = [
    'Soft Drinks',
    'Bottled Water',
    'Fresh Juices',
    'Mocktails',
    'Cocktails',
    'Wines',
    'Other Beverages',
  ];

  const toSlug = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');

  const categories: MenuCategory[] = [
    ...suggestedFoodCategories.map((name, idx) => ({
      categoryId: `CAT-FOOD-${String(idx + 1).padStart(2, '0')}`,
      departmentId: 'DEPT-FOOD',
      slug: toSlug(name),
      name,
      description: '',
      imageUrl: '',
      publicationStatus: 'published' as const,
      isSuggestedTemplate: true,
      displayOrder: idx + 1,
      updatedAt: now,
    })),
    ...suggestedDrinksCategories.map((name, idx) => ({
      categoryId: `CAT-DRINKS-${String(idx + 1).padStart(2, '0')}`,
      departmentId: 'DEPT-DRINKS',
      slug: toSlug(name),
      name,
      description: '',
      imageUrl: '',
      publicationStatus: 'published' as const,
      isSuggestedTemplate: true,
      displayOrder: idx + 1,
      updatedAt: now,
    })),
  ];

  return {
    APARTMENTS: apartments,
    APARTMENT_QR_MANIFEST: qrManifest,
    QR_SCAN_EVENTS: [],
    DEPARTMENTS: departments,
    CATEGORIES: categories,
    MENU_ITEMS: [],
    VARIANTS: [],
    EXTRAS: [],
    OFFERS: [],
    GUEST_REGISTRATIONS: [],
    REGISTRATION_DRAFTS: [],
    APP_CONFIG: {
      tenantName: 'WESTVIEW LUXURY APARTMENTS',
      brandName: 'WESTVIEW',
      city: 'Sapele, Delta State, Nigeria',
      businessCategory: 'Luxury Apartments and Hospitality',
      heroHeadline: 'Your Comfort. Your Private Escape.',
      heroSubheadline:
        'Five thoughtfully appointed private residences with direct apartment QR access, digital guest registration, and a curated food & drinks catalogue.',
      heroImageUrl: '',
      streetAddress: '',
      telephone: '',
      whatsappNumber: '',
      email: '',
      websiteUrl: '',
      registrationNumber: '',
      operatingHours: '',
      instagramUrl: '',
      facebookUrl: '',
      xUrl: '',
      defaultCurrency: 'NGN',
      dataRetentionDays: 365,
      updatedAt: now,
    },
    AUDIT_LOGS: [],
    STAFF_USERS: [],
  };
}

function ensureStorageDirs(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
  if (!fs.existsSync(PRIVATE_ID_DOCS_DIR)) {
    fs.mkdirSync(PRIVATE_ID_DOCS_DIR, { recursive: true, mode: 0o700 });
  }
}

export function getDataSourceMode(): 'local_workbook_adapter' | 'google_apps_script' {
  return process.env.GOOGLE_APPS_SCRIPT_URL?.trim()
    ? 'google_apps_script'
    : 'local_workbook_adapter';
}

export function readWorkbook(): WorkbookData {
  ensureStorageDirs();
  if (!fs.existsSync(WORKBOOK_FILE)) {
    const initial = buildInitialWorkbook();
    writeWorkbookAtomic(initial);
    return initial;
  }
  const raw = fs.readFileSync(WORKBOOK_FILE, 'utf8');
  const parsed = JSON.parse(raw) as Partial<WorkbookData>;
  // Backward-compatible schema hydration for existing workbooks
  const wb = parsed as WorkbookData;
  if (!Array.isArray(wb.GUEST_REGISTRATIONS)) wb.GUEST_REGISTRATIONS = [];
  if (!Array.isArray(wb.REGISTRATION_DRAFTS)) wb.REGISTRATION_DRAFTS = [];
  if (wb.APP_CONFIG) {
    if (!wb.APP_CONFIG.brandName) wb.APP_CONFIG.brandName = 'WESTVIEW';
    if (!wb.APP_CONFIG.businessCategory) {
      wb.APP_CONFIG.businessCategory = 'Luxury Apartments and Hospitality';
    }
    if (wb.APP_CONFIG.websiteUrl === undefined) wb.APP_CONFIG.websiteUrl = '';
    if (wb.APP_CONFIG.registrationNumber === undefined) wb.APP_CONFIG.registrationNumber = '';
    if (typeof wb.APP_CONFIG.dataRetentionDays !== 'number') {
      wb.APP_CONFIG.dataRetentionDays = 365;
    }
  }
  return wb;
}

/**
 * Writes workbook atomically (write temp file -> rename) to prevent partial corruption.
 */
export function writeWorkbookAtomic(data: WorkbookData): void {
  ensureStorageDirs();
  const tmpFile = `${WORKBOOK_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpFile, WORKBOOK_FILE);
}

/**
 * Appends an audit log record inside an active mutation.
 */
export function appendAuditLog(
  wb: WorkbookData,
  entry: Omit<AuditLogEntry, 'auditId' | 'timestamp'>
): void {
  wb.AUDIT_LOGS.unshift({
    auditId: generateId('AUD'),
    timestamp: new Date().toISOString(),
    ...entry,
  });
  // Keep latest 500 audit records in workbook adapter
  if (wb.AUDIT_LOGS.length > 500) {
    wb.AUDIT_LOGS.length = 500;
  }
}

/**
 * Optional pass-through hook for live Google Apps Script Web App integration.
 * Only used when GOOGLE_APPS_SCRIPT_URL is configured in server environment.
 */
export async function callAppsScriptIfConfigured<T>(
  action: string,
  payload: Record<string, unknown> = {}
): Promise<T | null> {
  const endpoint = process.env.GOOGLE_APPS_SCRIPT_URL?.trim();
  if (!endpoint) return null;

  const parsed = new URL(endpoint);
  if (parsed.protocol !== 'https:') {
    throw new Error('GOOGLE_APPS_SCRIPT_URL must use HTTPS');
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...payload }),
  });

  if (!res.ok) {
    throw new Error(`Google Apps Script returned HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}
