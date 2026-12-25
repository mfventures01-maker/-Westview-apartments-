/**
 * HOEOS Engine 01 + Engine 02 Shared Contracts
 * Westview Luxury Apartments — Sapele, Delta State, Nigeria
 *
 * Plane 1–4 shared TypeScript interfaces.
 */

export type PublicationState =
  | 'published_available'
  | 'published_unavailable'
  | 'unpublished'
  | 'archived';

export type QrStatus = 'active' | 'revoked';

export type StaffRole = 'super_admin' | 'menu_manager' | 'front_desk';

export type QrResolutionErrorCode =
  | 'EMPTY_TOKEN'
  | 'MALFORMED_TOKEN'
  | 'CASE_MISMATCH'
  | 'NOT_FOUND'
  | 'REVOKED_TOKEN'
  | 'MISSING_APARTMENT'
  | 'INACTIVE_APARTMENT';

export interface ApiMeta {
  timestamp: string;
  source: 'local_workbook_adapter' | 'google_apps_script';
  cacheHit?: boolean;
  cacheBypassed?: boolean;
  readBackVerified?: boolean;
  requestId?: string;
}

export interface ApiError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface ApiResponse<T> {
  ok: boolean;
  action: string;
  data: T | null;
  error: ApiError | null;
  meta: ApiMeta;
}

// ============================================================
// ENGINE 01: QR RESOLUTION & APARTMENT ROUTING
// ============================================================

export interface ApartmentPhoto {
  id: string;
  url: string;
  label: string;
  category:
    | 'main'
    | 'bedroom'
    | 'living_room'
    | 'bathroom'
    | 'kitchen'
    | 'facility';
  altText: string;
  displayOrder: number;
}

export interface Apartment {
  apartmentId: string;
  qrId: string; // WV-QR-001 .. WV-QR-005
  name: string;
  number: string;
  category: string;
  description: string;
  bedrooms: number | null;
  bedConfiguration: string;
  maxOccupancy: number | null;
  amenities: string[];
  facilities: string[];
  houseRules: string[];
  nightlyPrice: number | null;
  currency: string;
  photos: ApartmentPhoto[];
  active: boolean;
  displayOrder: number;
  updatedAt: string;
}

export interface PublicApartmentView {
  qrId: string;
  name: string;
  number: string;
  category: string;
  description: string;
  bedrooms: number | null;
  bedConfiguration: string;
  maxOccupancy: number | null;
  amenities: string[];
  facilities: string[];
  houseRules: string[];
  nightlyPrice: number | null;
  currency: string;
  photos: ApartmentPhoto[];
  displayOrder: number;
  updatedAt: string;
}

export interface QrManifestEntry {
  qrId: string; // WV-QR-001 .. WV-QR-005
  token: string;
  apartmentId: string;
  status: QrStatus;
  createdAt: string;
  updatedAt: string;
  revokedAt: string | null;
  scanCount: number;
  lastScannedAt: string | null;
}

export interface QrManifestAdminView extends QrManifestEntry {
  apartment: Apartment | null;
  publicPath: string;
}

export interface QrScanEvent {
  eventId: string;
  qrId: string | null;
  tokenAttempt: string;
  outcome: 'resolved' | QrResolutionErrorCode;
  userAgent: string;
  referer: string;
  scannedAt: string;
}

export interface QrResolutionResult {
  canonicalQrId: string;
  canonicalPath: string;
  apartment: PublicApartmentView;
  resolvedAt: string;
}

// ============================================================
// ENGINE 02: CONFIGURABLE MENU & CATALOGUE ENGINE
// ============================================================

export interface MenuDepartment {
  departmentId: string;
  code: string; // e.g., FOOD, DRINKS
  name: string;
  description: string;
  active: boolean;
  displayOrder: number;
  updatedAt: string;
}

export interface MenuCategory {
  categoryId: string;
  departmentId: string;
  slug: string;
  name: string;
  description: string;
  imageUrl: string;
  publicationStatus: 'published' | 'unpublished' | 'archived';
  isSuggestedTemplate: boolean;
  displayOrder: number;
  updatedAt: string;
}

export interface MenuItemVariant {
  variantId: string;
  itemId: string;
  name: string;
  priceDelta: number;
  available: boolean;
}

export interface MenuItemExtra {
  extraId: string;
  itemId: string;
  name: string;
  price: number;
  available: boolean;
}

export interface MenuOffer {
  offerId: string;
  departmentId: string;
  title: string;
  description: string;
  publicationStatus: 'published' | 'unpublished' | 'archived';
  validFrom: string | null;
  validUntil: string | null;
}

export interface MenuItem {
  itemId: string;
  name: string;
  sku: string;
  departmentId: string;
  categoryId: string;
  description: string;
  price: number;
  currency: string;
  imageUrl: string;
  altText: string;
  publicationState: PublicationState;
  displayOrder: number;
  variants: MenuItemVariant[];
  extras: MenuItemExtra[];
  updatedAt: string;
}

export interface PublicMenuItemView extends MenuItem {
  isAvailable: boolean;
  categoryName: string;
  departmentCode: string;
}

export interface PublicCatalogueResponse {
  department: MenuDepartment;
  categories: MenuCategory[];
  items: PublicMenuItemView[];
  totalPublishedItems: number;
}

export interface CatalogueOverview {
  totalDepartments: number;
  activeDepartments: number;
  totalCategories: number;
  publishedCategories: number;
  archivedCategories: number;
  totalMenuItems: number;
  publishedAvailableItems: number;
  publishedUnavailableItems: number;
  unpublishedItems: number;
  archivedItems: number;
}

// ============================================================
// TENANT CONFIG, STAFF AUTH & AUDIT
// ============================================================

export interface AppConfig {
  tenantName: string;
  brandName: string;
  city: string;
  businessCategory: string;
  heroHeadline: string;
  heroSubheadline: string;
  heroImageUrl: string;
  streetAddress: string;
  telephone: string;
  whatsappNumber: string;
  email: string;
  websiteUrl: string;
  registrationNumber: string;
  operatingHours: string;
  instagramUrl: string;
  facebookUrl: string;
  xUrl: string;
  defaultCurrency: string;
  dataRetentionDays: number;
  updatedAt: string;
}

export interface StaffUserRecord {
  userId: string;
  email: string;
  displayName: string;
  role: StaffRole;
  passwordHash: string;
  createdAt: string;
}

export interface StaffUserPublic {
  userId: string;
  email: string;
  displayName: string;
  role: StaffRole;
}

export interface AuditLogEntry {
  auditId: string;
  actorEmail: string;
  actorRole: StaffRole;
  engine: 'engine01_qr' | 'engine02_menu' | 'guest_registration' | 'config' | 'auth';
  action: string;
  targetId: string;
  summary: string;
  timestamp: string;
}

// ============================================================
// WESTVIEW DIGITAL GUEST REGISTRATION FORM
// ============================================================

export type RegistrationStatus =
  | 'submitted'
  | 'under_review'
  | 'verified'
  | 'checked_in'
  | 'checked_out'
  | 'flagged'
  | 'archived';

export type IdDocumentType =
  | 'International Passport'
  | 'National ID (NIN)'
  | "Driver's Licence"
  | "Voter's Card"
  | 'Other Government ID';

export type PurposeOfVisitOption =
  | 'Business'
  | 'Leisure'
  | 'Official / Government'
  | 'Event'
  | 'Wedding'
  | 'Relocation'
  | 'Medical'
  | 'Other';

export interface RegistrationStayDetails {
  reservationNumber: string;
  reservationDate: string;
  checkInDate: string;
  checkInTime: string;
  checkOutDate: string;
  numberOfNights: number;
  apartmentNumber: string;
  ratePerNight: number | null;
  currency: string;
  adults: number;
  children: number;
}

export interface RegistrationGuestPersonal {
  surname: string;
  firstName: string;
  otherNames: string;
  title: string;
  gender: string;
  dateOfBirth: string;
  maritalStatus: string;
  nationality: string;
  stateOfOrigin: string;
  occupation: string;
  phoneNumber: string;
  altPhoneWhatsapp: string;
  email: string;
  residentialAddress: string;
  city: string;
  stateProvince: string;
  country: string;
}

export interface RegistrationIdentification {
  idType: IdDocumentType;
  idNumber: string;
  dateIssued: string;
  expiryDate: string;
  nationalityOnId: string;
  photoMatchesGuest: 'Yes' | 'No';
  visaPermitNumber: string;
  /** Private server-side storage reference only — never a public URL */
  documentStoredFilename: string;
  documentOriginalName: string;
  documentMimeType: string;
  documentSizeBytes: number;
  documentUploadedAt: string;
}

export interface RegistrationPurposeOfVisit {
  purposes: PurposeOfVisitOption[];
  otherPurposeDetail: string;
  companyName: string;
  companyAddress: string;
}

export interface RegistrationNextOfKin {
  fullName: string;
  relationship: string;
  phoneNumber: string;
  altPhone: string;
  contactAddress: string;
}

export interface RegistrationCorrectionEntry {
  correctionId: string;
  actorEmail: string;
  actorRole: StaffRole;
  field: string;
  previousValue: string;
  newValue: string;
  reason: string;
  timestamp: string;
}

export interface GuestRegistrationRecord {
  registrationId: string;
  registrationRef: string;
  apartmentId: string;
  qrId: string;
  lockedFromQr: boolean;
  stayDetails: RegistrationStayDetails;
  guest: RegistrationGuestPersonal;
  identification: RegistrationIdentification;
  purposeOfVisit: RegistrationPurposeOfVisit;
  nextOfKin: RegistrationNextOfKin;
  privacyConsentAccepted: boolean;
  declarationAccepted: boolean;
  consentVersion: string;
  consentedAt: string;
  status: RegistrationStatus;
  correctionHistory: RegistrationCorrectionEntry[];
  retentionUntil: string;
  submittedAt: string;
  updatedAt: string;
}

/**
 * Safe admin list summary (never exposes raw document filename on list views).
 */
export interface GuestRegistrationAdminView
  extends Omit<GuestRegistrationRecord, 'identification'> {
  identification: Omit<RegistrationIdentification, 'documentStoredFilename'> & {
    hasDocument: boolean;
  };
}

export interface RegistrationDraftRecord {
  draftId: string;
  apartmentQrId: string;
  lockedFromQr: boolean;
  currentStep: number;
  payload: Record<string, unknown>;
  expiresAt: string;
  updatedAt: string;
}

export interface WorkbookData {
  APARTMENTS: Apartment[];
  APARTMENT_QR_MANIFEST: QrManifestEntry[];
  QR_SCAN_EVENTS: QrScanEvent[];
  DEPARTMENTS: MenuDepartment[];
  CATEGORIES: MenuCategory[];
  MENU_ITEMS: MenuItem[];
  VARIANTS: MenuItemVariant[];
  EXTRAS: MenuItemExtra[];
  OFFERS: MenuOffer[];
  GUEST_REGISTRATIONS: GuestRegistrationRecord[];
  REGISTRATION_DRAFTS: RegistrationDraftRecord[];
  APP_CONFIG: AppConfig;
  AUDIT_LOGS: AuditLogEntry[];
  STAFF_USERS: StaffUserRecord[];
}
