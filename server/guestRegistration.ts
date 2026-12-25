/**
 * Westview Digital Guest Reservation & Registration Module
 *
 * Strictly handles guest stay information & private identification documents.
 * Does NOT perform booking, payment, checkout, or automated room allocation.
 *
 * Security Safeguards:
 * - Magic-byte MIME verification for uploaded ID documents (JPEG, PNG, WebP, PDF).
 * - Restricted private storage inside data/private_id_docs/ (mode 0o600).
 * - Zero public exposure of ID documents or guest personal data.
 * - Full audit logging on submission, status changes, corrections, and ID document access.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  GuestRegistrationAdminView,
  GuestRegistrationRecord,
  IdDocumentType,
  PurposeOfVisitOption,
  RegistrationCorrectionEntry,
  RegistrationDraftRecord,
  RegistrationStatus,
  StaffUserPublic,
} from '../src/types/hoeos.ts';
import {
  PRIVATE_ID_DOCS_DIR,
  appendAuditLog,
  mutationLock,
  readWorkbook,
  writeWorkbookAtomic,
} from './sheetsAdapter.ts';
import { generateId } from './utils.ts';

export const CONSENT_VERSION = 'WV-PRIVACY-2026-V1';

const VALID_ID_TYPES = new Set<IdDocumentType>([
  'International Passport',
  'National ID (NIN)',
  "Driver's Licence",
  "Voter's Card",
  'Other Government ID',
]);

const VALID_PURPOSES = new Set<PurposeOfVisitOption>([
  'Business',
  'Leisure',
  'Official / Government',
  'Event',
  'Wedding',
  'Relocation',
  'Medical',
  'Other',
]);

const VALID_REG_STATUSES = new Set<RegistrationStatus>([
  'submitted',
  'under_review',
  'verified',
  'checked_in',
  'checked_out',
  'flagged',
  'archived',
]);

const MAX_DOC_BYTES = 8 * 1024 * 1024; // 8 MB
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

const PHONE_PATTERN = /^\+?[0-9\s\-()]{7,20}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function cleanStr(val: unknown, maxLen = 200): string {
  return typeof val === 'string' ? val.trim().slice(0, maxLen) : '';
}

function detectMimeByMagicBytes(buf: Buffer): { mime: string; ext: string } | null {
  if (buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return { mime: 'image/png', ext: 'png' };
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  // PDF: %PDF-
  if (buf.subarray(0, 5).toString('ascii') === '%PDF-') {
    return { mime: 'application/pdf', ext: 'pdf' };
  }
  return null;
}

function savePrivateIdDocument(
  dataUrl: string,
  originalName: string
): {
  storedFilename: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
} {
  const match = dataUrl.match(
    /^data:(image\/(?:jpeg|png|webp)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/
  );
  if (!match) {
    throw new Error('ID document must be a valid JPEG, PNG, WebP, or PDF file.');
  }
  const declaredMime = match[1];
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length === 0) {
    throw new Error('Uploaded ID document is empty.');
  }
  if (buffer.length > MAX_DOC_BYTES) {
    throw new Error('ID document must be 8 MB or smaller.');
  }

  const detected = detectMimeByMagicBytes(buffer);
  if (!detected || detected.mime !== declaredMime) {
    throw new Error(
      'Uploaded file content does not match the declared image or PDF format.'
    );
  }

  const baseDir = path.resolve(PRIVATE_ID_DOCS_DIR);
  if (!fs.existsSync(baseDir)) {
    fs.mkdirSync(baseDir, { recursive: true, mode: 0o700 });
  }
  const storedFilename = `${crypto.randomUUID()}.${detected.ext}`;
  const dest = path.resolve(baseDir, storedFilename);
  if (!dest.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid private storage path.');
  }

  fs.writeFileSync(dest, buffer, { mode: 0o600 });

  const safeOriginalName = path
    .basename(originalName || `id_document.${detected.ext}`)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 120);

  return {
    storedFilename,
    originalName: safeOriginalName,
    mimeType: detected.mime,
    sizeBytes: buffer.length,
    uploadedAt: new Date().toISOString(),
  };
}

function toAdminView(record: GuestRegistrationRecord): GuestRegistrationAdminView {
  const { documentStoredFilename, ...safeId } = record.identification;
  return {
    ...record,
    identification: {
      ...safeId,
      hasDocument: Boolean(documentStoredFilename),
    },
  };
}

function generateRegistrationRef(dateIso: string): string {
  const ymd = dateIso.slice(0, 10).replace(/-/g, '');
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `WV-REG-${ymd}-${suffix}`;
}

export function calculateNights(checkInDate: string, checkOutDate: string): number {
  const start = Date.parse(`${checkInDate}T00:00:00Z`);
  const end = Date.parse(`${checkOutDate}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.round((end - start) / (24 * 60 * 60 * 1000));
}

// ============================================================
// SERVER-SIDE DRAFT PROGRESS (NO PII IN localStorage)
// ============================================================

export async function saveRegistrationDraft(
  existingDraftId: string | undefined,
  input: {
    apartmentQrId?: unknown;
    lockedFromQr?: unknown;
    currentStep?: unknown;
    payload?: unknown;
  }
): Promise<RegistrationDraftRecord> {
  return mutationLock.runExclusive(async () => {
    const wb = readWorkbook();
    const nowMs = Date.now();
    // Prune expired drafts opportunistically
    wb.REGISTRATION_DRAFTS = wb.REGISTRATION_DRAFTS.filter(
      (d) => Date.parse(d.expiresAt) > nowMs
    );

    const payloadObj =
      input.payload && typeof input.payload === 'object' && !Array.isArray(input.payload)
        ? (input.payload as Record<string, unknown>)
        : {};

    // Never persist raw base64 ID document bytes inside draft JSON
    const safePayload: Record<string, unknown> = { ...payloadObj };
    delete safePayload.idDocumentDataUrl;

    const draftId =
      existingDraftId && /^[A-Za-z0-9_-]{12,64}$/.test(existingDraftId)
        ? existingDraftId
        : `DRF-${crypto.randomBytes(12).toString('base64url')}`;

    const stepNum = Math.min(Math.max(Number(input.currentStep) || 1, 1), 6);
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(nowMs + DRAFT_TTL_MS).toISOString();

    const record: RegistrationDraftRecord = {
      draftId,
      apartmentQrId: cleanStr(input.apartmentQrId, 32),
      lockedFromQr: Boolean(input.lockedFromQr),
      currentStep: stepNum,
      payload: safePayload,
      expiresAt,
      updatedAt: nowIso,
    };

    const existingIdx = wb.REGISTRATION_DRAFTS.findIndex((d) => d.draftId === draftId);
    if (existingIdx >= 0) {
      wb.REGISTRATION_DRAFTS[existingIdx] = record;
    } else {
      wb.REGISTRATION_DRAFTS.push(record);
    }

    writeWorkbookAtomic(wb);
    return record;
  });
}

export function getRegistrationDraft(draftId: string | undefined): RegistrationDraftRecord | null {
  if (!draftId || !/^[A-Za-z0-9_-]{12,64}$/.test(draftId)) return null;
  const wb = readWorkbook();
  const draft = wb.REGISTRATION_DRAFTS.find((d) => d.draftId === draftId);
  if (!draft) return null;
  if (Date.parse(draft.expiresAt) < Date.now()) return null;
  return draft;
}

// ============================================================
// PUBLIC SUBMISSION
// ============================================================

export async function submitGuestRegistration(
  body: Record<string, unknown>,
  draftIdToClear?: string
): Promise<{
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
  readBackVerified: boolean;
}> {
  return mutationLock.runExclusive(async () => {
    const wb = readWorkbook();

    const stayIn = (body.stayDetails || {}) as Record<string, unknown>;
    const guestIn = (body.guest || {}) as Record<string, unknown>;
    const idIn = (body.identification || {}) as Record<string, unknown>;
    const purposeIn = (body.purposeOfVisit || {}) as Record<string, unknown>;
    const kinIn = (body.nextOfKin || {}) as Record<string, unknown>;

    // --- Apartment Context & Lock Validation ---
    const lockedFromQr = Boolean(body.lockedFromQr);
    const requestedQrId = cleanStr(body.qrId, 32).toUpperCase();
    const requestedAptNum = cleanStr(stayIn.apartmentNumber, 32);

    let apartment = wb.APARTMENTS.find(
      (a) => requestedQrId && a.qrId.toUpperCase() === requestedQrId
    );
    if (!apartment && !lockedFromQr && requestedAptNum) {
      apartment = wb.APARTMENTS.find(
        (a) => a.number === requestedAptNum || a.qrId.toUpperCase() === requestedAptNum.toUpperCase()
      );
    }
    if (!apartment || !apartment.active) {
      throw new Error('Please select a valid active Westview apartment.');
    }

    // If locked by QR context, verify guest did not attempt to swap apartment number
    if (lockedFromQr && requestedAptNum && requestedAptNum !== apartment.number && requestedAptNum !== apartment.qrId) {
      throw new Error(
        'Apartment assignment is locked to your scanned QR code. Only reception staff can reassign it.'
      );
    }

    // --- Section 1: Reservation & Stay Details ---
    const checkInDate = cleanStr(stayIn.checkInDate, 10);
    const checkOutDate = cleanStr(stayIn.checkOutDate, 10);
    if (!DATE_PATTERN.test(checkInDate) || !DATE_PATTERN.test(checkOutDate)) {
      throw new Error('Valid check-in and check-out dates are required.');
    }
    const computedNights = calculateNights(checkInDate, checkOutDate);
    if (computedNights < 1) {
      throw new Error('Check-out date must be after check-in date.');
    }
    const adults = Math.round(Number(stayIn.adults));
    const children = Math.round(Number(stayIn.children || 0));
    if (!Number.isFinite(adults) || adults < 1 || adults > 20) {
      throw new Error('Number of adults must be at least 1.');
    }
    if (!Number.isFinite(children) || children < 0 || children > 20) {
      throw new Error('Number of children must be 0 or greater.');
    }

    const rateRaw = stayIn.ratePerNight;
    const ratePerNight =
      rateRaw === null || rateRaw === '' || rateRaw === undefined
        ? apartment.nightlyPrice
        : Number(rateRaw);
    if (ratePerNight !== null && (!Number.isFinite(ratePerNight) || ratePerNight < 0)) {
      throw new Error('Rate per night must be a valid non-negative number.');
    }

    // --- Section 2: Guest Personal Information ---
    const surname = cleanStr(guestIn.surname, 80);
    const firstName = cleanStr(guestIn.firstName, 80);
    const nationality = cleanStr(guestIn.nationality, 80);
    const stateOfOrigin = cleanStr(guestIn.stateOfOrigin, 80);
    const phoneNumber = cleanStr(guestIn.phoneNumber, 24);
    const altPhoneWhatsapp = cleanStr(guestIn.altPhoneWhatsapp, 24);
    const email = cleanStr(guestIn.email, 120).toLowerCase();
    const residentialAddress = cleanStr(guestIn.residentialAddress, 260);
    const city = cleanStr(guestIn.city, 80);
    const stateProvince = cleanStr(guestIn.stateProvince, 80);
    const country = cleanStr(guestIn.country, 80);

    if (!surname || !firstName) {
      throw new Error('Guest surname and first name are required.');
    }
    if (!nationality) {
      throw new Error('Guest nationality is required.');
    }
    if (nationality.toLowerCase() === 'nigerian' || nationality.toLowerCase() === 'nigeria') {
      if (!stateOfOrigin) {
        throw new Error('State of origin is required for Nigerian guests.');
      }
    }
    if (!PHONE_PATTERN.test(phoneNumber)) {
      throw new Error('Please provide a valid primary phone number.');
    }
    if (altPhoneWhatsapp && !PHONE_PATTERN.test(altPhoneWhatsapp)) {
      throw new Error('Alternative phone / WhatsApp number format is invalid.');
    }
    if (email && !EMAIL_PATTERN.test(email)) {
      throw new Error('Please provide a valid email address.');
    }
    if (!residentialAddress || !city || !country) {
      throw new Error('Residential address, city/town, and country are required.');
    }

    // --- Section 3: Identification (Mandatory) ---
    const idType = cleanStr(idIn.idType, 60) as IdDocumentType;
    const idNumber = cleanStr(idIn.idNumber, 64);
    const dateIssued = cleanStr(idIn.dateIssued, 10);
    const expiryDate = cleanStr(idIn.expiryDate, 10);
    const nationalityOnId = cleanStr(idIn.nationalityOnId, 80);
    const photoMatchesGuest = cleanStr(idIn.photoMatchesGuest, 4);
    const visaPermitNumber = cleanStr(idIn.visaPermitNumber, 64);

    if (!VALID_ID_TYPES.has(idType)) {
      throw new Error('Please select a valid identification document type.');
    }
    if (!idNumber) {
      throw new Error('Identification number is mandatory.');
    }
    if (!nationalityOnId) {
      throw new Error('Nationality on ID is required.');
    }
    if (photoMatchesGuest !== 'Yes' && photoMatchesGuest !== 'No') {
      throw new Error('Please confirm whether the ID photo matches the guest.');
    }
    const idDocumentDataUrl =
      typeof body.idDocumentDataUrl === 'string' ? body.idDocumentDataUrl : '';
    const idDocumentOriginalName = cleanStr(body.idDocumentOriginalName, 120);
    if (!idDocumentDataUrl) {
      throw new Error('Uploading an identification document (image or PDF) is mandatory.');
    }

    // --- Section 4: Purpose of Visit ---
    const rawPurposes = Array.isArray(purposeIn.purposes) ? purposeIn.purposes : [];
    const purposes = rawPurposes
      .map((p) => cleanStr(p, 40) as PurposeOfVisitOption)
      .filter((p) => VALID_PURPOSES.has(p));
    if (purposes.length === 0) {
      throw new Error('Please select at least one purpose of visit.');
    }

    // --- Section 5: Next of Kin / Emergency Contact ---
    const kinFullName = cleanStr(kinIn.fullName, 120);
    const kinRelationship = cleanStr(kinIn.relationship, 60);
    const kinPhone = cleanStr(kinIn.phoneNumber, 24);
    const kinAltPhone = cleanStr(kinIn.altPhone, 24);
    const kinAddress = cleanStr(kinIn.contactAddress, 260);
    if (!kinFullName || !kinRelationship || !PHONE_PATTERN.test(kinPhone) || !kinAddress) {
      throw new Error(
        'Next of kin full name, relationship, valid phone number, and contact address are required.'
      );
    }
    if (kinAltPhone && !PHONE_PATTERN.test(kinAltPhone)) {
      throw new Error('Next of kin alternative phone number format is invalid.');
    }

    // --- Declaration & Privacy Consent ---
    if (body.privacyConsentAccepted !== true || body.declarationAccepted !== true) {
      throw new Error(
        'Both the guest accuracy declaration and privacy notice consent are required before submission.'
      );
    }

    // Save private ID document securely AFTER all validation passes
    const savedDoc = savePrivateIdDocument(idDocumentDataUrl, idDocumentOriginalName);

    const now = new Date().toISOString();
    const retentionDays = Math.max(wb.APP_CONFIG.dataRetentionDays || 365, 30);
    const retentionUntil = new Date(
      Date.now() + retentionDays * 24 * 60 * 60 * 1000
    ).toISOString();

    const registrationId = generateId('REG');
    const registrationRef = generateRegistrationRef(now);

    const record: GuestRegistrationRecord = {
      registrationId,
      registrationRef,
      apartmentId: apartment.apartmentId,
      qrId: apartment.qrId,
      lockedFromQr,
      stayDetails: {
        reservationNumber: cleanStr(stayIn.reservationNumber, 64),
        reservationDate: DATE_PATTERN.test(cleanStr(stayIn.reservationDate, 10))
          ? cleanStr(stayIn.reservationDate, 10)
          : now.slice(0, 10),
        checkInDate,
        checkInTime: cleanStr(stayIn.checkInTime, 10) || '14:00',
        checkOutDate,
        numberOfNights: computedNights,
        apartmentNumber: apartment.number,
        ratePerNight,
        currency: apartment.currency || wb.APP_CONFIG.defaultCurrency || 'NGN',
        adults,
        children,
      },
      guest: {
        surname,
        firstName,
        otherNames: cleanStr(guestIn.otherNames, 80),
        title: cleanStr(guestIn.title, 24),
        gender: cleanStr(guestIn.gender, 24),
        dateOfBirth: cleanStr(guestIn.dateOfBirth, 10),
        maritalStatus: cleanStr(guestIn.maritalStatus, 32),
        nationality,
        stateOfOrigin,
        occupation: cleanStr(guestIn.occupation, 100),
        phoneNumber,
        altPhoneWhatsapp,
        email,
        residentialAddress,
        city,
        stateProvince,
        country,
      },
      identification: {
        idType,
        idNumber,
        dateIssued,
        expiryDate,
        nationalityOnId,
        photoMatchesGuest,
        visaPermitNumber,
        documentStoredFilename: savedDoc.storedFilename,
        documentOriginalName: savedDoc.originalName,
        documentMimeType: savedDoc.mimeType,
        documentSizeBytes: savedDoc.sizeBytes,
        documentUploadedAt: savedDoc.uploadedAt,
      },
      purposeOfVisit: {
        purposes,
        otherPurposeDetail: cleanStr(purposeIn.otherPurposeDetail, 200),
        companyName: cleanStr(purposeIn.companyName, 140),
        companyAddress: cleanStr(purposeIn.companyAddress, 260),
      },
      nextOfKin: {
        fullName: kinFullName,
        relationship: kinRelationship,
        phoneNumber: kinPhone,
        altPhone: kinAltPhone,
        contactAddress: kinAddress,
      },
      privacyConsentAccepted: true,
      declarationAccepted: true,
      consentVersion: CONSENT_VERSION,
      consentedAt: now,
      status: 'submitted',
      correctionHistory: [],
      retentionUntil,
      submittedAt: now,
      updatedAt: now,
    };

    wb.GUEST_REGISTRATIONS.unshift(record);
    if (draftIdToClear) {
      wb.REGISTRATION_DRAFTS = wb.REGISTRATION_DRAFTS.filter(
        (d) => d.draftId !== draftIdToClear
      );
    }

    appendAuditLog(wb, {
      actorEmail: 'guest-submission',
      actorRole: 'front_desk',
      engine: 'guest_registration',
      action: 'GUEST_REGISTRATION_SUBMIT',
      targetId: registrationId,
      summary: `Submitted ${registrationRef} for ${apartment.qrId} (Apt ${apartment.number})`,
    });

    writeWorkbookAtomic(wb);

    const verifyWb = readWorkbook();
    const verified = verifyWb.GUEST_REGISTRATIONS.find(
      (r) => r.registrationId === registrationId
    );
    if (!verified) {
      throw new Error('Persistence read-back verification failed for guest registration.');
    }

    return {
      registrationId: record.registrationId,
      registrationRef: record.registrationRef,
      apartmentQrId: record.qrId,
      apartmentNumber: record.stayDetails.apartmentNumber,
      checkInDate: record.stayDetails.checkInDate,
      checkOutDate: record.stayDetails.checkOutDate,
      numberOfNights: record.stayDetails.numberOfNights,
      guestFullName: `${record.guest.firstName} ${record.guest.surname}`.trim(),
      status: record.status,
      submittedAt: record.submittedAt,
      readBackVerified: true,
    };
  });
}

// ============================================================
// RECEPTION / STAFF ADMINISTRATION
// ============================================================

export function adminListRegistrations(filters?: {
  search?: string;
  qrId?: string;
  checkInDate?: string;
  status?: string;
}): GuestRegistrationAdminView[] {
  const wb = readWorkbook();
  let rows = wb.GUEST_REGISTRATIONS;

  if (filters?.qrId && filters.qrId !== 'all') {
    const target = filters.qrId.trim().toUpperCase();
    rows = rows.filter((r) => r.qrId.toUpperCase() === target);
  }
  if (filters?.checkInDate && DATE_PATTERN.test(filters.checkInDate.trim())) {
    const targetDate = filters.checkInDate.trim();
    rows = rows.filter((r) => r.stayDetails.checkInDate === targetDate);
  }
  if (filters?.status && filters.status !== 'all') {
    rows = rows.filter((r) => r.status === filters.status);
  }
  if (filters?.search && filters.search.trim()) {
    const q = filters.search.trim().toLowerCase();
    rows = rows.filter(
      (r) =>
        r.registrationRef.toLowerCase().includes(q) ||
        `${r.guest.firstName} ${r.guest.otherNames} ${r.guest.surname}`
          .toLowerCase()
          .includes(q) ||
        r.guest.phoneNumber.toLowerCase().includes(q) ||
        r.stayDetails.reservationNumber.toLowerCase().includes(q)
    );
  }

  return rows.map(toAdminView);
}

export function adminGetRegistrationById(
  registrationId: string
): GuestRegistrationAdminView | null {
  const wb = readWorkbook();
  const record = wb.GUEST_REGISTRATIONS.find((r) => r.registrationId === registrationId);
  return record ? toAdminView(record) : null;
}

export async function adminUpdateRegistrationStatus(
  registrationId: string,
  nextStatus: string,
  reason: string,
  actor: StaffUserPublic
): Promise<{ registration: GuestRegistrationAdminView; readBackVerified: boolean }> {
  if (!VALID_REG_STATUSES.has(nextStatus as RegistrationStatus)) {
    throw new Error('Invalid registration status.');
  }
  return mutationLock.runExclusive(async () => {
    const wb = readWorkbook();
    const record = wb.GUEST_REGISTRATIONS.find((r) => r.registrationId === registrationId);
    if (!record) throw new Error('Guest registration not found.');

    const previous = record.status;
    const now = new Date().toISOString();
    record.status = nextStatus as RegistrationStatus;
    record.updatedAt = now;

    const correction: RegistrationCorrectionEntry = {
      correctionId: generateId('COR'),
      actorEmail: actor.email,
      actorRole: actor.role,
      field: 'status',
      previousValue: previous,
      newValue: nextStatus,
      reason: cleanStr(reason, 300) || 'Status updated by reception staff.',
      timestamp: now,
    };
    record.correctionHistory.unshift(correction);

    appendAuditLog(wb, {
      actorEmail: actor.email,
      actorRole: actor.role,
      engine: 'guest_registration',
      action: 'REG_STATUS_UPDATE',
      targetId: registrationId,
      summary: `${record.registrationRef}: status changed ${previous} -> ${nextStatus}`,
    });

    writeWorkbookAtomic(wb);

    const verified = readWorkbook().GUEST_REGISTRATIONS.find(
      (r) => r.registrationId === registrationId
    );
    if (!verified || verified.status !== nextStatus) {
      throw new Error('Read-back verification failed for status update.');
    }
    return { registration: toAdminView(verified), readBackVerified: true };
  });
}

export async function adminCorrectRegistration(
  registrationId: string,
  input: {
    qrId?: unknown;
    reservationNumber?: unknown;
    checkInDate?: unknown;
    checkOutDate?: unknown;
    ratePerNight?: unknown;
    notes?: unknown;
    reason?: unknown;
  },
  actor: StaffUserPublic
): Promise<{ registration: GuestRegistrationAdminView; readBackVerified: boolean }> {
  const reason = cleanStr(input.reason, 300);
  if (!reason) {
    throw new Error('An administrative correction reason is required for audit logging.');
  }

  return mutationLock.runExclusive(async () => {
    const wb = readWorkbook();
    const record = wb.GUEST_REGISTRATIONS.find((r) => r.registrationId === registrationId);
    if (!record) throw new Error('Guest registration not found.');

    const now = new Date().toISOString();
    const changes: string[] = [];

    const addChange = (field: string, prev: string, next: string) => {
      if (prev === next) return;
      record.correctionHistory.unshift({
        correctionId: generateId('COR'),
        actorEmail: actor.email,
        actorRole: actor.role,
        field,
        previousValue: prev,
        newValue: next,
        reason,
        timestamp: now,
      });
      changes.push(`${field}: ${prev || '(empty)'} -> ${next || '(empty)'}`);
    };

    if (typeof input.qrId === 'string' && input.qrId.trim()) {
      const targetApt = wb.APARTMENTS.find(
        (a) => a.qrId.toUpperCase() === input.qrId!.toString().trim().toUpperCase()
      );
      if (!targetApt) throw new Error('Target apartment QR reference not found.');
      if (targetApt.qrId !== record.qrId) {
        addChange('apartment', `${record.qrId} (Apt ${record.stayDetails.apartmentNumber})`, `${targetApt.qrId} (Apt ${targetApt.number})`);
        record.apartmentId = targetApt.apartmentId;
        record.qrId = targetApt.qrId;
        record.stayDetails.apartmentNumber = targetApt.number;
      }
    }

    if (typeof input.reservationNumber === 'string') {
      const next = input.reservationNumber.trim().slice(0, 64);
      addChange('reservationNumber', record.stayDetails.reservationNumber, next);
      record.stayDetails.reservationNumber = next;
    }

    if (typeof input.checkInDate === 'string' && DATE_PATTERN.test(input.checkInDate.trim())) {
      const nextIn = input.checkInDate.trim();
      addChange('checkInDate', record.stayDetails.checkInDate, nextIn);
      record.stayDetails.checkInDate = nextIn;
    }

    if (typeof input.checkOutDate === 'string' && DATE_PATTERN.test(input.checkOutDate.trim())) {
      const nextOut = input.checkOutDate.trim();
      addChange('checkOutDate', record.stayDetails.checkOutDate, nextOut);
      record.stayDetails.checkOutDate = nextOut;
    }

    const nights = calculateNights(record.stayDetails.checkInDate, record.stayDetails.checkOutDate);
    if (nights < 1) {
      throw new Error('Corrected check-out date must be after check-in date.');
    }
    record.stayDetails.numberOfNights = nights;

    if (input.ratePerNight !== undefined) {
      const nextRate =
        input.ratePerNight === null || input.ratePerNight === ''
          ? null
          : Number(input.ratePerNight);
      if (nextRate !== null && (!Number.isFinite(nextRate) || nextRate < 0)) {
        throw new Error('Rate per night must be a valid non-negative number.');
      }
      addChange(
        'ratePerNight',
        record.stayDetails.ratePerNight === null ? '' : String(record.stayDetails.ratePerNight),
        nextRate === null ? '' : String(nextRate)
      );
      record.stayDetails.ratePerNight = nextRate;
    }

    if (changes.length === 0) {
      throw new Error('No field changes detected.');
    }

    record.updatedAt = now;
    appendAuditLog(wb, {
      actorEmail: actor.email,
      actorRole: actor.role,
      engine: 'guest_registration',
      action: 'REG_ADMIN_CORRECTION',
      targetId: registrationId,
      summary: `${record.registrationRef}: ${changes.join('; ')} (${reason})`,
    });

    writeWorkbookAtomic(wb);

    const verified = readWorkbook().GUEST_REGISTRATIONS.find(
      (r) => r.registrationId === registrationId
    );
    if (!verified || verified.updatedAt !== now) {
      throw new Error('Read-back verification failed for administrative correction.');
    }
    return { registration: toAdminView(verified), readBackVerified: true };
  });
}

/**
 * Resolves the private ID document file path strictly inside PRIVATE_ID_DOCS_DIR
 * and records an audit log entry for every staff access.
 */
export async function adminReadIdDocument(
  registrationId: string,
  actor: StaffUserPublic
): Promise<{
  filePath: string;
  mimeType: string;
  originalName: string;
}> {
  return mutationLock.runExclusive(async () => {
    const wb = readWorkbook();
    const record = wb.GUEST_REGISTRATIONS.find((r) => r.registrationId === registrationId);
    if (!record) throw new Error('Guest registration not found.');

    const stored = record.identification.documentStoredFilename;
    if (!stored || !/^[a-zA-Z0-9._-]+$/.test(stored)) {
      throw new Error('No ID document is stored for this registration.');
    }

    const baseDir = path.resolve(PRIVATE_ID_DOCS_DIR);
    const resolved = path.resolve(baseDir, stored);
    if (!resolved.startsWith(baseDir + path.sep) || !fs.existsSync(resolved)) {
      throw new Error('Stored ID document file could not be located.');
    }

    appendAuditLog(wb, {
      actorEmail: actor.email,
      actorRole: actor.role,
      engine: 'guest_registration',
      action: 'ID_DOCUMENT_ACCESS',
      targetId: registrationId,
      summary: `Accessed ID document for ${record.registrationRef}`,
    });
    writeWorkbookAtomic(wb);

    return {
      filePath: resolved,
      mimeType: record.identification.documentMimeType || 'application/octet-stream',
      originalName: record.identification.documentOriginalName || 'id_document',
    };
  });
}
