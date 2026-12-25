import {
  ArrowLeft,
  ArrowRight,
  Check,
  FileText,
  Lock,
  Save,
  Upload,
} from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { formatNgnPrice, publicApi } from '../services/api';
import type {
  AppConfig,
  IdDocumentType,
  PublicApartmentView,
  PurposeOfVisitOption,
  RegistrationStatus,
} from '../types/hoeos';

interface GuestRegistrationPageProps {
  config: AppConfig | null;
  apartments: PublicApartmentView[];
  activeApartmentContext: { qrId: string; name: string; fromQr?: boolean } | null;
  onNavigate: (path: string) => void;
}

const STEP_LABELS = [
  'Stay Details',
  'Guest Details',
  'Identification',
  'Purpose of Visit',
  'Next of Kin',
  'Review & Submit',
];

const ID_TYPES: IdDocumentType[] = [
  'International Passport',
  'National ID (NIN)',
  "Driver's Licence",
  "Voter's Card",
  'Other Government ID',
];

const PURPOSE_OPTIONS: PurposeOfVisitOption[] = [
  'Business',
  'Leisure',
  'Official / Government',
  'Event',
  'Wedding',
  'Relocation',
  'Medical',
  'Other',
];

const NIGERIAN_STATES = [
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue',
  'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu',
  'FCT - Abuja', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina',
  'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo',
  'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara',
];

const PHONE_REGEX = /^\+?[0-9\s\-()]{7,20}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function computeNights(checkIn: string, checkOut: string): number {
  const s = Date.parse(`${checkIn}T00:00:00Z`);
  const e = Date.parse(`${checkOut}T00:00:00Z`);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return 0;
  return Math.round((e - s) / (24 * 60 * 60 * 1000));
}

async function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Could not read the selected file.'));
    r.readAsDataURL(file);
  });
}

interface ConfirmationState {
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
}

export const GuestRegistrationPage: React.FC<GuestRegistrationPageProps> = ({
  config,
  apartments,
  activeApartmentContext,
  onNavigate,
}) => {
  const isLockedFromQr = Boolean(activeApartmentContext?.fromQr && activeApartmentContext?.qrId);

  const [step, setStep] = useState(1);
  const [selectedQrId, setSelectedQrId] = useState<string>(
    activeApartmentContext?.qrId || apartments[0]?.qrId || ''
  );

  // Section 1: Reservation & Stay Details
  const [stay, setStay] = useState({
    reservationNumber: '',
    reservationDate: todayIso(),
    checkInDate: '',
    checkInTime: '14:00',
    checkOutDate: '',
    ratePerNight: '' as string | number,
    adults: 1,
    children: 0,
  });

  // Section 2: Guest Personal Information
  const [guest, setGuest] = useState({
    title: 'Mr',
    surname: '',
    firstName: '',
    otherNames: '',
    gender: '',
    dateOfBirth: '',
    maritalStatus: '',
    nationality: 'Nigerian',
    stateOfOrigin: '',
    occupation: '',
    phoneNumber: '',
    altPhoneWhatsapp: '',
    email: '',
    residentialAddress: '',
    city: '',
    stateProvince: '',
    country: 'Nigeria',
  });

  // Section 3: Identification (Mandatory)
  const [identification, setIdentification] = useState({
    idType: 'National ID (NIN)' as IdDocumentType,
    idNumber: '',
    dateIssued: '',
    expiryDate: '',
    nationalityOnId: 'Nigerian',
    photoMatchesGuest: '' as '' | 'Yes' | 'No',
    visaPermitNumber: '',
  });
  const [idDocumentDataUrl, setIdDocumentDataUrl] = useState('');
  const [idDocumentOriginalName, setIdDocumentOriginalName] = useState('');
  const [idDocumentSize, setIdDocumentSize] = useState<number>(0);

  // Section 4: Purpose of Visit
  const [purpose, setPurpose] = useState({
    purposes: [] as PurposeOfVisitOption[],
    otherPurposeDetail: '',
    companyName: '',
    companyAddress: '',
  });

  // Section 5: Next of Kin / Emergency Contact
  const [nextOfKin, setNextOfKin] = useState({
    fullName: '',
    relationship: '',
    phoneNumber: '',
    altPhone: '',
    contactAddress: '',
  });

  // Consent & Declaration
  const [declarationAccepted, setDeclarationAccepted] = useState(false);
  const [privacyConsentAccepted, setPrivacyConsentAccepted] = useState(false);

  // UI feedback
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [draftMsg, setDraftMsg] = useState<string | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmation, setConfirmation] = useState<ConfirmationState | null>(null);
  const [draftLoaded, setDraftLoaded] = useState(false);

  const selectedApartment = useMemo(
    () => apartments.find((a) => a.qrId === selectedQrId) || null,
    [apartments, selectedQrId]
  );

  const numberOfNights = useMemo(
    () => computeNights(stay.checkInDate, stay.checkOutDate),
    [stay.checkInDate, stay.checkOutDate]
  );

  const isNigerian =
    guest.nationality.trim().toLowerCase() === 'nigerian' ||
    guest.nationality.trim().toLowerCase() === 'nigeria';

  // Sync apartment context when coming from QR code
  useEffect(() => {
    if (activeApartmentContext?.qrId) {
      setSelectedQrId(activeApartmentContext.qrId);
    } else if (!selectedQrId && apartments.length > 0) {
      setSelectedQrId(apartments[0].qrId);
    }
  }, [activeApartmentContext, apartments, selectedQrId]);

  // Prepopulate configured nightly rate when apartment changes
  useEffect(() => {
    if (selectedApartment && selectedApartment.nightlyPrice !== null && stay.ratePerNight === '') {
      setStay((prev) => ({ ...prev, ratePerNight: selectedApartment.nightlyPrice ?? '' }));
    }
  }, [selectedApartment, stay.ratePerNight]);

  // Load any saved server-side draft on mount
  useEffect(() => {
    let mounted = true;
    publicApi.getRegistrationDraft().then((res) => {
      if (!mounted || !res.ok || !res.data) {
        setDraftLoaded(true);
        return;
      }
      const d = res.data;
      const p = d.payload as Record<string, Record<string, unknown>>;
      if (d.apartmentQrId && !isLockedFromQr) setSelectedQrId(d.apartmentQrId);
      if (p.stay) setStay((prev) => ({ ...prev, ...p.stay }));
      if (p.guest) setGuest((prev) => ({ ...prev, ...p.guest }));
      if (p.identification) {
        setIdentification((prev) => ({
          ...prev,
          ...(p.identification as Partial<typeof prev>),
        }));
      }
      if (p.purpose) setPurpose((prev) => ({ ...prev, ...(p.purpose as Partial<typeof prev>) }));
      if (p.nextOfKin) setNextOfKin((prev) => ({ ...prev, ...p.nextOfKin }));
      if (d.currentStep >= 1 && d.currentStep <= 5) setStep(d.currentStep);
      setDraftMsg(`Restored saved draft from ${new Date(d.updatedAt).toLocaleString()}.`);
      setDraftLoaded(true);
    });
    return () => {
      mounted = false;
    };
  }, [isLockedFromQr]);

  const handleSaveProgress = async () => {
    setSavingDraft(true);
    setDraftMsg(null);
    setErrorMsg(null);
    try {
      const res = await publicApi.saveRegistrationDraft({
        apartmentQrId: selectedQrId,
        lockedFromQr: isLockedFromQr,
        currentStep: step,
        payload: {
          stay,
          guest,
          identification: {
            ...identification,
            // Do not store raw ID document file in draft payload
          },
          purpose,
          nextOfKin,
        },
      });
      if (res.ok && res.data) {
        setDraftMsg(
          `Progress saved securely on server. Valid until ${new Date(res.data.expiresAt).toLocaleDateString()}. Note: re-attach your ID file when ready to submit.`
        );
      } else {
        setErrorMsg(res.error?.message || 'Unable to save draft progress.');
      }
    } finally {
      setSavingDraft(false);
    }
  };

  const validateStep = (targetStep: number): string | null => {
    if (targetStep === 1) {
      if (!selectedQrId) return 'Please select your apartment.';
      if (!stay.checkInDate || !stay.checkOutDate) {
        return 'Please enter both check-in and check-out dates.';
      }
      if (computeNights(stay.checkInDate, stay.checkOutDate) < 1) {
        return 'Check-out date must be after the check-in date.';
      }
      if (!stay.adults || stay.adults < 1) {
        return 'At least 1 adult is required.';
      }
      return null;
    }
    if (targetStep === 2) {
      if (!guest.surname.trim() || !guest.firstName.trim()) {
        return 'Surname and first name are required.';
      }
      if (!guest.nationality.trim()) return 'Nationality is required.';
      if (isNigerian && !guest.stateOfOrigin.trim()) {
        return 'Please select your State of Origin.';
      }
      if (!PHONE_REGEX.test(guest.phoneNumber.trim())) {
        return 'Please enter a valid primary phone number.';
      }
      if (guest.altPhoneWhatsapp.trim() && !PHONE_REGEX.test(guest.altPhoneWhatsapp.trim())) {
        return 'Alternative phone / WhatsApp format is invalid.';
      }
      if (guest.email.trim() && !EMAIL_REGEX.test(guest.email.trim())) {
        return 'Please enter a valid email address.';
      }
      if (!guest.residentialAddress.trim() || !guest.city.trim() || !guest.country.trim()) {
        return 'Residential address, city/town, and country are required.';
      }
      return null;
    }
    if (targetStep === 3) {
      if (!identification.idType) return 'Please select a type of identification.';
      if (!identification.idNumber.trim()) return 'Identification number is mandatory.';
      if (!identification.nationalityOnId.trim()) return 'Nationality on ID is required.';
      if (!idDocumentDataUrl) {
        return 'Please upload a clear copy or photo of your identification document (JPEG, PNG, WebP, or PDF).';
      }
      if (identification.photoMatchesGuest !== 'Yes' && identification.photoMatchesGuest !== 'No') {
        return 'Please confirm whether the ID photo matches the guest.';
      }
      return null;
    }
    if (targetStep === 4) {
      if (purpose.purposes.length === 0) {
        return 'Please select at least one purpose of visit.';
      }
      return null;
    }
    if (targetStep === 5) {
      if (!nextOfKin.fullName.trim()) return 'Next of kin full name is required.';
      if (!nextOfKin.relationship.trim()) return 'Relationship to guest is required.';
      if (!PHONE_REGEX.test(nextOfKin.phoneNumber.trim())) {
        return 'Please enter a valid next of kin phone number.';
      }
      if (nextOfKin.altPhone.trim() && !PHONE_REGEX.test(nextOfKin.altPhone.trim())) {
        return 'Next of kin alternative phone format is invalid.';
      }
      if (!nextOfKin.contactAddress.trim()) {
        return 'Next of kin contact address is required.';
      }
      return null;
    }
    return null;
  };

  const handleNext = () => {
    const err = validateStep(step);
    if (err) {
      setErrorMsg(err);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setErrorMsg(null);
    setStep((s) => Math.min(s + 1, 6));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleBack = () => {
    setErrorMsg(null);
    setStep((s) => Math.max(s - 1, 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDocumentChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMsg(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      setErrorMsg('ID document must be 8 MB or smaller.');
      return;
    }
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    if (!allowed.includes(file.type)) {
      setErrorMsg('Only JPEG, PNG, WebP images or PDF files are accepted.');
      return;
    }
    try {
      const dataUrl = await fileToDataUrl(file);
      setIdDocumentDataUrl(dataUrl);
      setIdDocumentOriginalName(file.name);
      setIdDocumentSize(file.size);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to read ID document.');
    }
  };

  const togglePurpose = (opt: PurposeOfVisitOption) => {
    setPurpose((prev) => ({
      ...prev,
      purposes: prev.purposes.includes(opt)
        ? prev.purposes.filter((p) => p !== opt)
        : [...prev.purposes, opt],
    }));
  };

  const handleSubmit = async () => {
    setErrorMsg(null);
    for (let s = 1; s <= 5; s++) {
      const err = validateStep(s);
      if (err) {
        setStep(s);
        setErrorMsg(err);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
    }
    if (!declarationAccepted || !privacyConsentAccepted) {
      setErrorMsg(
        'Please confirm both the guest declaration and privacy notice consent to complete registration.'
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await publicApi.submitRegistration({
        qrId: selectedQrId,
        lockedFromQr: isLockedFromQr,
        stayDetails: {
          ...stay,
          apartmentNumber: selectedApartment?.number || '',
          numberOfNights,
          ratePerNight: stay.ratePerNight === '' ? null : Number(stay.ratePerNight),
          currency: selectedApartment?.currency || config?.defaultCurrency || 'NGN',
        },
        guest,
        identification,
        idDocumentDataUrl,
        idDocumentOriginalName,
        purposeOfVisit: purpose,
        nextOfKin,
        declarationAccepted,
        privacyConsentAccepted,
      });

      if (!res.ok || !res.data) {
        setErrorMsg(res.error?.message || 'Registration could not be submitted.');
        return;
      }

      setConfirmation(res.data);
      // Clear sensitive ID file from client memory after successful submit
      setIdDocumentDataUrl('');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    'mt-1.5 min-h-[46px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3.5 text-sm text-[#1D211F] focus:border-[#163026] focus:outline-none';
  const labelClass = 'block text-xs font-medium text-[#163026]';

  // Confirmation Screen
  if (confirmation) {
    return (
      <section className="mx-auto max-w-2xl px-4 py-14 sm:px-6 lg:py-20">
        <div className="border border-[rgba(22,48,38,0.16)] bg-[#F3EFE7] p-8 sm:p-12">
          <div className="flex items-center gap-2.5 text-[#1D5740]">
            <Check className="h-5 w-5" />
            <span className="text-xs font-semibold tracking-wider">Registration Submitted</span>
          </div>

          <h1 className="mt-3 font-display text-4xl font-medium text-[#163026]">
            Thank you, {confirmation.guestFullName}
          </h1>

          <p className="mt-3 text-sm leading-relaxed text-[#5C605D]">
            Your guest registration record for{' '}
            <strong className="font-medium text-[#163026]">
              {config?.tenantName || 'WESTVIEW LUXURY APARTMENTS'}
            </strong>{' '}
            has been securely received and logged for reception review.
          </p>

          <dl className="mt-8 grid grid-cols-1 gap-4 border-y border-[rgba(22,48,38,0.12)] py-6 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-[#5C605D]">Registration Reference</dt>
              <dd className="mt-1 font-mono font-medium text-[#163026] tabular-nums">
                {confirmation.registrationRef}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#5C605D]">Registration ID</dt>
              <dd className="mt-1 font-mono text-[#163026] tabular-nums">
                {confirmation.registrationId}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#5C605D]">Apartment</dt>
              <dd className="mt-1 font-medium text-[#163026]">
                Apartment {confirmation.apartmentNumber} · {confirmation.apartmentQrId}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#5C605D]">Stay Dates</dt>
              <dd className="mt-1 text-[#163026] tabular-nums">
                {confirmation.checkInDate} to {confirmation.checkOutDate} ({confirmation.numberOfNights}{' '}
                {confirmation.numberOfNights === 1 ? 'night' : 'nights'})
              </dd>
            </div>
          </dl>

          <p className="mt-5 text-xs leading-relaxed text-[#5C605D]">
            Your identification document has been stored in restricted reception storage and is not publicly accessible. Submitting this form records guest and stay information only and does not process payment.
          </p>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              onClick={() =>
                onNavigate(`/apartments/${encodeURIComponent(confirmation.apartmentQrId)}`)
              }
              className="inline-flex min-h-[46px] items-center justify-center gap-2 bg-[#163026] px-6 text-sm font-medium text-[#FAF8F4] hover:bg-[#214436]"
            >
              <span>Return to Apartment</span>
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() =>
                onNavigate(`/menu/FOOD?apt=${encodeURIComponent(confirmation.apartmentQrId)}`)
              }
              className="inline-flex min-h-[46px] items-center justify-center border border-[rgba(22,48,38,0.24)] px-6 text-sm font-medium text-[#163026] hover:bg-[#FAF8F4]"
            >
              Browse Food &amp; Drinks
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:px-8 lg:py-14">
      {/* Header */}
      <div className="border-b border-[rgba(22,48,38,0.12)] pb-6">
        <p className="text-xs font-medium tracking-wider text-[#9A7D43]">
          {config?.brandName || 'WESTVIEW'}
          <span className="mx-2 text-[#D9CEB8]" aria-hidden="true">
            ·
          </span>
          Guest Reservation &amp; Registration Form
        </p>
        <h1 className="mt-2 font-display text-3xl font-medium tracking-tight text-[#163026] sm:text-4xl">
          Digital Guest Registration
        </h1>
        <p className="mt-2 text-xs leading-relaxed text-[#5C605D]">
          {config?.tenantName || 'WESTVIEW LUXURY APARTMENTS'} ·{' '}
          {config?.city || 'Sapele, Delta State, Nigeria'}. This form records guest and stay information for reception; it does not process online bookings or payments.
        </p>
      </div>

      {/* Progress Indicator */}
      <div className="mt-6">
        <div className="flex items-center justify-between text-xs text-[#5C605D]">
          <span className="font-medium text-[#163026]">
            Step {step} of {STEP_LABELS.length}
          </span>
          <span>{STEP_LABELS[step - 1]}</span>
        </div>
        <div className="mt-2 h-1.5 w-full bg-[#E8DFCE]">
          <div
            className="h-full bg-[#163026] transition-all duration-300"
            style={{ width: `${(step / STEP_LABELS.length) * 100}%` }}
          />
        </div>
        <div className="mt-3 hidden grid-cols-6 gap-2 text-[11px] sm:grid">
          {STEP_LABELS.map((lbl, idx) => {
            const num = idx + 1;
            const active = num === step;
            const done = num < step;
            return (
              <button
                key={lbl}
                type="button"
                onClick={() => {
                  if (num <= step) {
                    setErrorMsg(null);
                    setStep(num);
                  }
                }}
                className={`text-left transition-colors ${
                  active
                    ? 'font-semibold text-[#163026]'
                    : done
                      ? 'text-[#1D5740] hover:underline'
                      : 'text-[#5C605D]/60'
                }`}
              >
                {num}. {lbl}
              </button>
            );
          })}
        </div>
      </div>

      {/* Messages */}
      {errorMsg && (
        <div
          role="alert"
          className="mt-6 border border-[#8E2C28]/30 bg-[#F9F1F0] px-4 py-3 text-sm text-[#8E2C28]"
        >
          {errorMsg}
        </div>
      )}
      {draftMsg && draftLoaded && (
        <div className="mt-6 border border-[#1D5740]/25 bg-[#EDF5F1] px-4 py-3 text-xs text-[#1D5740]">
          {draftMsg}
        </div>
      )}

      {/* Form Card */}
      <div className="mt-6 border border-[rgba(22,48,38,0.14)] bg-[#F3EFE7]/50 p-5 sm:p-8">
        {/* SECTION 1: RESERVATION & STAY DETAILS */}
        {step === 1 && (
          <div className="space-y-5">
            <h2 className="font-display text-2xl font-medium text-[#163026]">
              Section 1: Reservation &amp; Stay Details
            </h2>

            {isLockedFromQr && selectedApartment && (
              <div className="flex items-start gap-2.5 border border-[#163026]/20 bg-[#FAF8F4] px-4 py-3 text-xs text-[#163026]">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#9A7D43]" />
                <p>
                  Prepopulated and locked to{' '}
                  <strong>
                    {selectedApartment.name} (Apartment {selectedApartment.number})
                  </strong>{' '}
                  from your scanned QR code. Only reception staff can reassign an apartment.
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="reg-res-num" className={labelClass}>
                  Reservation Number (if assigned)
                </label>
                <input
                  id="reg-res-num"
                  type="text"
                  value={stay.reservationNumber}
                  onChange={(e) => setStay({ ...stay, reservationNumber: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="reg-res-date" className={labelClass}>
                  Date of Reservation
                </label>
                <input
                  id="reg-res-date"
                  type="date"
                  value={stay.reservationDate}
                  onChange={(e) => setStay({ ...stay, reservationDate: e.target.value })}
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="reg-apt" className={labelClass}>
                  Apartment Number *
                </label>
                <select
                  id="reg-apt"
                  required
                  disabled={isLockedFromQr}
                  value={selectedQrId}
                  onChange={(e) => {
                    const nextQr = e.target.value;
                    setSelectedQrId(nextQr);
                    const nextApt = apartments.find((a) => a.qrId === nextQr);
                    if (nextApt) {
                      setStay((prev) => ({
                        ...prev,
                        ratePerNight: nextApt.nightlyPrice ?? '',
                      }));
                    }
                  }}
                  className={`${inputClass} disabled:bg-[#EAE2D3] disabled:text-[#5C605D]`}
                >
                  <option value="">Select apartment...</option>
                  {apartments.map((apt) => (
                    <option key={apt.qrId} value={apt.qrId}>
                      Apartment {apt.number} — {apt.name} ({apt.qrId})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="reg-rate" className={labelClass}>
                  Rate per Night (NGN)
                </label>
                <input
                  id="reg-rate"
                  type="number"
                  min={0}
                  inputMode="numeric"
                  placeholder="Configured or reception rate"
                  value={stay.ratePerNight}
                  onChange={(e) => setStay({ ...stay, ratePerNight: e.target.value })}
                  className={`${inputClass} tabular-nums`}
                />
              </div>

              <div>
                <label htmlFor="reg-checkin" className={labelClass}>
                  Check-in Date *
                </label>
                <input
                  id="reg-checkin"
                  type="date"
                  required
                  value={stay.checkInDate}
                  onChange={(e) => setStay({ ...stay, checkInDate: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="reg-checkin-time" className={labelClass}>
                  Check-in Time
                </label>
                <input
                  id="reg-checkin-time"
                  type="time"
                  value={stay.checkInTime}
                  onChange={(e) => setStay({ ...stay, checkInTime: e.target.value })}
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="reg-checkout" className={labelClass}>
                  Check-out Date *
                </label>
                <input
                  id="reg-checkout"
                  type="date"
                  required
                  min={stay.checkInDate || undefined}
                  value={stay.checkOutDate}
                  onChange={(e) => setStay({ ...stay, checkOutDate: e.target.value })}
                  className={inputClass}
                />
              </div>

              <div>
                <label className={labelClass}>Number of Nights</label>
                <div className="mt-1.5 flex min-h-[46px] items-center border border-[rgba(22,48,38,0.12)] bg-[#FAF8F4] px-3.5 text-sm font-medium text-[#163026] tabular-nums">
                  {numberOfNights > 0
                    ? `${numberOfNights} ${numberOfNights === 1 ? 'night' : 'nights'}`
                    : 'Select check-in & check-out dates'}
                </div>
              </div>

              <div>
                <label htmlFor="reg-adults" className={labelClass}>
                  Number of Adults *
                </label>
                <input
                  id="reg-adults"
                  type="number"
                  min={1}
                  max={20}
                  required
                  value={stay.adults}
                  onChange={(e) => setStay({ ...stay, adults: Number(e.target.value) })}
                  className={`${inputClass} tabular-nums`}
                />
              </div>
              <div>
                <label htmlFor="reg-children" className={labelClass}>
                  Number of Children
                </label>
                <input
                  id="reg-children"
                  type="number"
                  min={0}
                  max={20}
                  value={stay.children}
                  onChange={(e) => setStay({ ...stay, children: Number(e.target.value) })}
                  className={`${inputClass} tabular-nums`}
                />
              </div>
            </div>
          </div>
        )}

        {/* SECTION 2: GUEST PERSONAL INFORMATION */}
        {step === 2 && (
          <div className="space-y-5">
            <h2 className="font-display text-2xl font-medium text-[#163026]">
              Section 2: Guest Personal Information
            </h2>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="g-title" className={labelClass}>
                  Title
                </label>
                <select
                  id="g-title"
                  value={guest.title}
                  onChange={(e) => setGuest({ ...guest, title: e.target.value })}
                  className={inputClass}
                >
                  {['Mr', 'Mrs', 'Ms', 'Miss', 'Dr', 'Chief', 'Engr', 'Prof', 'Other'].map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="g-gender" className={labelClass}>
                  Gender
                </label>
                <select
                  id="g-gender"
                  value={guest.gender}
                  onChange={(e) => setGuest({ ...guest, gender: e.target.value })}
                  className={inputClass}
                >
                  <option value="">Select...</option>
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Prefer not to say">Prefer not to say</option>
                </select>
              </div>

              <div>
                <label htmlFor="g-surname" className={labelClass}>
                  Surname / Family Name *
                </label>
                <input
                  id="g-surname"
                  type="text"
                  required
                  value={guest.surname}
                  onChange={(e) => setGuest({ ...guest, surname: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="g-first" className={labelClass}>
                  First Name *
                </label>
                <input
                  id="g-first"
                  type="text"
                  required
                  value={guest.firstName}
                  onChange={(e) => setGuest({ ...guest, firstName: e.target.value })}
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="g-other" className={labelClass}>
                  Other Names
                </label>
                <input
                  id="g-other"
                  type="text"
                  value={guest.otherNames}
                  onChange={(e) => setGuest({ ...guest, otherNames: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="g-dob" className={labelClass}>
                  Date of Birth
                </label>
                <input
                  id="g-dob"
                  type="date"
                  value={guest.dateOfBirth}
                  onChange={(e) => setGuest({ ...guest, dateOfBirth: e.target.value })}
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="g-marital" className={labelClass}>
                  Marital Status
                </label>
                <select
                  id="g-marital"
                  value={guest.maritalStatus}
                  onChange={(e) => setGuest({ ...guest, maritalStatus: e.target.value })}
                  className={inputClass}
                >
                  <option value="">Select...</option>
                  <option value="Single">Single</option>
                  <option value="Married">Married</option>
                  <option value="Divorced">Divorced</option>
                  <option value="Widowed">Widowed</option>
                </select>
              </div>
              <div>
                <label htmlFor="g-occ" className={labelClass}>
                  Occupation / Profession
                </label>
                <input
                  id="g-occ"
                  type="text"
                  value={guest.occupation}
                  onChange={(e) => setGuest({ ...guest, occupation: e.target.value })}
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="g-nat" className={labelClass}>
                  Nationality *
                </label>
                <input
                  id="g-nat"
                  type="text"
                  required
                  value={guest.nationality}
                  onChange={(e) => {
                    const nextNat = e.target.value;
                    setGuest({ ...guest, nationality: nextNat });
                    setIdentification((prev) => ({ ...prev, nationalityOnId: nextNat }));
                  }}
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="g-soo" className={labelClass}>
                  State of Origin {isNigerian ? '*' : '(Nigerian guests)'}
                </label>
                {isNigerian ? (
                  <select
                    id="g-soo"
                    required
                    value={guest.stateOfOrigin}
                    onChange={(e) => setGuest({ ...guest, stateOfOrigin: e.target.value })}
                    className={inputClass}
                  >
                    <option value="">Select state...</option>
                    {NIGERIAN_STATES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id="g-soo"
                    type="text"
                    placeholder="Not applicable"
                    value={guest.stateOfOrigin}
                    onChange={(e) => setGuest({ ...guest, stateOfOrigin: e.target.value })}
                    className={inputClass}
                  />
                )}
              </div>

              <div>
                <label htmlFor="g-phone" className={labelClass}>
                  Phone Number *
                </label>
                <input
                  id="g-phone"
                  type="tel"
                  required
                  placeholder="+234 ..."
                  value={guest.phoneNumber}
                  onChange={(e) => setGuest({ ...guest, phoneNumber: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="g-alt-phone" className={labelClass}>
                  Alternative Phone / WhatsApp
                </label>
                <input
                  id="g-alt-phone"
                  type="tel"
                  placeholder="+234 ..."
                  value={guest.altPhoneWhatsapp}
                  onChange={(e) => setGuest({ ...guest, altPhoneWhatsapp: e.target.value })}
                  className={inputClass}
                />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="g-email" className={labelClass}>
                  Email Address
                </label>
                <input
                  id="g-email"
                  type="email"
                  value={guest.email}
                  onChange={(e) => setGuest({ ...guest, email: e.target.value })}
                  className={inputClass}
                />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="g-addr" className={labelClass}>
                  Residential / Home Address *
                </label>
                <input
                  id="g-addr"
                  type="text"
                  required
                  value={guest.residentialAddress}
                  onChange={(e) => setGuest({ ...guest, residentialAddress: e.target.value })}
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="g-city" className={labelClass}>
                  City / Town *
                </label>
                <input
                  id="g-city"
                  type="text"
                  required
                  value={guest.city}
                  onChange={(e) => setGuest({ ...guest, city: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="g-state" className={labelClass}>
                  State / Province
                </label>
                <input
                  id="g-state"
                  type="text"
                  value={guest.stateProvince}
                  onChange={(e) => setGuest({ ...guest, stateProvince: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="g-country" className={labelClass}>
                  Country *
                </label>
                <input
                  id="g-country"
                  type="text"
                  required
                  value={guest.country}
                  onChange={(e) => setGuest({ ...guest, country: e.target.value })}
                  className={inputClass}
                />
              </div>
            </div>
          </div>
        )}

        {/* SECTION 3: IDENTIFICATION (MANDATORY) */}
        {step === 3 && (
          <div className="space-y-5">
            <div>
              <h2 className="font-display text-2xl font-medium text-[#163026]">
                Section 3: Identification (Mandatory)
              </h2>
              <p className="mt-1 text-xs text-[#5C605D]">
                Identification documents are encrypted in transit and stored in restricted reception-only storage.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="id-type" className={labelClass}>
                  Type of ID *
                </label>
                <select
                  id="id-type"
                  required
                  value={identification.idType}
                  onChange={(e) =>
                    setIdentification({ ...identification, idType: e.target.value as IdDocumentType })
                  }
                  className={inputClass}
                >
                  {ID_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="id-number" className={labelClass}>
                  ID Number *
                </label>
                <input
                  id="id-number"
                  type="text"
                  required
                  value={identification.idNumber}
                  onChange={(e) =>
                    setIdentification({ ...identification, idNumber: e.target.value })
                  }
                  className={`${inputClass} font-mono`}
                />
              </div>

              <div>
                <label htmlFor="id-issued" className={labelClass}>
                  Date Issued
                </label>
                <input
                  id="id-issued"
                  type="date"
                  value={identification.dateIssued}
                  onChange={(e) =>
                    setIdentification({ ...identification, dateIssued: e.target.value })
                  }
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="id-expiry" className={labelClass}>
                  Expiry Date
                </label>
                <input
                  id="id-expiry"
                  type="date"
                  value={identification.expiryDate}
                  onChange={(e) =>
                    setIdentification({ ...identification, expiryDate: e.target.value })
                  }
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="id-nat" className={labelClass}>
                  Nationality on ID *
                </label>
                <input
                  id="id-nat"
                  type="text"
                  required
                  value={identification.nationalityOnId}
                  onChange={(e) =>
                    setIdentification({ ...identification, nationalityOnId: e.target.value })
                  }
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass}>Photo matches guest? *</label>
                <div className="mt-1.5 flex gap-3">
                  {(['Yes', 'No'] as const).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() =>
                        setIdentification({ ...identification, photoMatchesGuest: opt })
                      }
                      className={`min-h-[46px] flex-1 border text-sm font-medium transition-colors ${
                        identification.photoMatchesGuest === opt
                          ? 'border-[#163026] bg-[#163026] text-[#FAF8F4]'
                          : 'border-[rgba(22,48,38,0.2)] bg-white text-[#163026]'
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="id-visa" className={labelClass}>
                  Visa / Permit Number (where applicable for foreign guests)
                </label>
                <input
                  id="id-visa"
                  type="text"
                  value={identification.visaPermitNumber}
                  onChange={(e) =>
                    setIdentification({ ...identification, visaPermitNumber: e.target.value })
                  }
                  className={`${inputClass} font-mono`}
                />
              </div>

              <div className="sm:col-span-2">
                <label className={labelClass}>ID Document Upload * (JPEG, PNG, WebP, or PDF · max 8 MB)</label>
                <label className="mt-1.5 flex min-h-[110px] cursor-pointer flex-col items-center justify-center border border-dashed border-[rgba(22,48,38,0.3)] bg-white p-5 text-center transition-colors hover:border-[#163026]">
                  {idDocumentOriginalName ? (
                    <div className="flex items-center gap-2 text-sm text-[#1D5740]">
                      <FileText className="h-5 w-5" />
                      <span className="font-medium">{idDocumentOriginalName}</span>
                      <span className="text-xs text-[#5C605D] tabular-nums">
                        ({Math.round(idDocumentSize / 1024)} KB)
                      </span>
                    </div>
                  ) : (
                    <>
                      <Upload className="h-6 w-6 text-[#9A7D43]" />
                      <span className="mt-2 text-sm font-medium text-[#163026]">
                        Tap to capture or choose ID document
                      </span>
                      <span className="mt-1 text-xs text-[#5C605D]">
                        Stored privately for authorized reception verification only
                      </span>
                    </>
                  )}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    onChange={handleDocumentChange}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>
          </div>
        )}

        {/* SECTION 4: PURPOSE OF VISIT */}
        {step === 4 && (
          <div className="space-y-5">
            <h2 className="font-display text-2xl font-medium text-[#163026]">
              Section 4: Purpose of Visit
            </h2>
            <p className="text-xs text-[#5C605D]">Select all that apply. *</p>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {PURPOSE_OPTIONS.map((opt) => {
                const checked = purpose.purposes.includes(opt);
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => togglePurpose(opt)}
                    className={`min-h-[46px] border px-3 py-2 text-xs font-medium transition-colors ${
                      checked
                        ? 'border-[#163026] bg-[#163026] text-[#FAF8F4]'
                        : 'border-[rgba(22,48,38,0.2)] bg-white text-[#163026] hover:bg-[#FAF8F4]'
                    }`}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>

            {purpose.purposes.includes('Other') && (
              <div>
                <label htmlFor="p-other" className={labelClass}>
                  Please specify other purpose
                </label>
                <input
                  id="p-other"
                  type="text"
                  value={purpose.otherPurposeDetail}
                  onChange={(e) => setPurpose({ ...purpose, otherPurposeDetail: e.target.value })}
                  className={inputClass}
                />
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 pt-2 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="p-company" className={labelClass}>
                  Company / Employer Name
                </label>
                <input
                  id="p-company"
                  type="text"
                  value={purpose.companyName}
                  onChange={(e) => setPurpose({ ...purpose, companyName: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="p-comp-addr" className={labelClass}>
                  Company Address
                </label>
                <textarea
                  id="p-comp-addr"
                  rows={2}
                  value={purpose.companyAddress}
                  onChange={(e) => setPurpose({ ...purpose, companyAddress: e.target.value })}
                  className="mt-1.5 w-full border border-[rgba(22,48,38,0.2)] bg-white p-3 text-sm text-[#1D211F] focus:border-[#163026] focus:outline-none"
                />
              </div>
            </div>
          </div>
        )}

        {/* SECTION 5: NEXT OF KIN / EMERGENCY CONTACT */}
        {step === 5 && (
          <div className="space-y-5">
            <h2 className="font-display text-2xl font-medium text-[#163026]">
              Section 5: Next of Kin / Emergency Contact
            </h2>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="k-name" className={labelClass}>
                  Full Name *
                </label>
                <input
                  id="k-name"
                  type="text"
                  required
                  value={nextOfKin.fullName}
                  onChange={(e) => setNextOfKin({ ...nextOfKin, fullName: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="k-rel" className={labelClass}>
                  Relationship *
                </label>
                <input
                  id="k-rel"
                  type="text"
                  required
                  placeholder="e.g. Spouse, Sibling, Parent"
                  value={nextOfKin.relationship}
                  onChange={(e) => setNextOfKin({ ...nextOfKin, relationship: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="k-phone" className={labelClass}>
                  Phone Number *
                </label>
                <input
                  id="k-phone"
                  type="tel"
                  required
                  value={nextOfKin.phoneNumber}
                  onChange={(e) => setNextOfKin({ ...nextOfKin, phoneNumber: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="k-alt" className={labelClass}>
                  Alternative Phone
                </label>
                <input
                  id="k-alt"
                  type="tel"
                  value={nextOfKin.altPhone}
                  onChange={(e) => setNextOfKin({ ...nextOfKin, altPhone: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="k-addr" className={labelClass}>
                  Home / Contact Address *
                </label>
                <textarea
                  id="k-addr"
                  rows={2}
                  required
                  value={nextOfKin.contactAddress}
                  onChange={(e) => setNextOfKin({ ...nextOfKin, contactAddress: e.target.value })}
                  className="mt-1.5 w-full border border-[rgba(22,48,38,0.2)] bg-white p-3 text-sm text-[#1D211F] focus:border-[#163026] focus:outline-none"
                />
              </div>
            </div>
          </div>
        )}

        {/* STEP 6: REVIEW, DECLARATION & PRIVACY CONSENT */}
        {step === 6 && (
          <div className="space-y-6">
            <h2 className="font-display text-2xl font-medium text-[#163026]">
              Review &amp; Guest Declaration
            </h2>

            <div className="space-y-4 divide-y divide-[rgba(22,48,38,0.1)] text-sm">
              <div className="pb-4">
                <p className="text-xs font-semibold text-[#9A7D43]">1. Stay Details</p>
                <p className="mt-1 font-medium text-[#163026]">
                  Apartment {selectedApartment?.number || '—'} · {selectedApartment?.name || selectedQrId}
                </p>
                <p className="text-[#5C605D] tabular-nums">
                  {stay.checkInDate} ({stay.checkInTime}) to {stay.checkOutDate} · {numberOfNights}{' '}
                  nights · {stay.adults} adult(s), {stay.children} child(ren)
                </p>
                {stay.ratePerNight !== '' && (
                  <p className="text-[#5C605D] tabular-nums">
                    Rate per night: {formatNgnPrice(Number(stay.ratePerNight), selectedApartment?.currency)}
                  </p>
                )}
              </div>

              <div className="py-4">
                <p className="text-xs font-semibold text-[#9A7D43]">2. Guest Information</p>
                <p className="mt-1 font-medium text-[#163026]">
                  {guest.title} {guest.firstName} {guest.otherNames} {guest.surname}
                </p>
                <p className="text-[#5C605D]">
                  {guest.nationality}
                  {guest.stateOfOrigin ? ` · ${guest.stateOfOrigin}` : ''} · {guest.phoneNumber}
                </p>
                <p className="text-[#5C605D]">
                  {guest.residentialAddress}, {guest.city}, {guest.country}
                </p>
              </div>

              <div className="py-4">
                <p className="text-xs font-semibold text-[#9A7D43]">3. Identification</p>
                <p className="mt-1 font-medium text-[#163026]">
                  {identification.idType} · {identification.idNumber}
                </p>
                <p className="text-[#5C605D]">
                  Document attached: {idDocumentOriginalName || 'Missing'} · Photo matches guest:{' '}
                  {identification.photoMatchesGuest || '—'}
                </p>
              </div>

              <div className="py-4">
                <p className="text-xs font-semibold text-[#9A7D43]">4. Purpose of Visit</p>
                <p className="mt-1 text-[#163026]">{purpose.purposes.join(', ')}</p>
                {purpose.companyName && (
                  <p className="text-[#5C605D]">{purpose.companyName}</p>
                )}
              </div>

              <div className="pt-4">
                <p className="text-xs font-semibold text-[#9A7D43]">5. Next of Kin</p>
                <p className="mt-1 font-medium text-[#163026]">
                  {nextOfKin.fullName} ({nextOfKin.relationship})
                </p>
                <p className="text-[#5C605D]">
                  {nextOfKin.phoneNumber} · {nextOfKin.contactAddress}
                </p>
              </div>
            </div>

            {/* Privacy Notice & Explicit Consent */}
            <div className="space-y-4 border border-[rgba(22,48,38,0.16)] bg-[#FAF8F4] p-5 text-xs leading-relaxed text-[#5C605D]">
              <p className="font-semibold text-[#163026]">Guest Privacy Notice</p>
              <p>
                {config?.tenantName || 'WESTVIEW LUXURY APARTMENTS'} collects this guest registration information and identification copy strictly for hospitality reception verification, guest safety, and statutory record-keeping. Identification documents are stored privately with role-restricted access and retained for up to{' '}
                <span className="tabular-nums">{config?.dataRetentionDays || 365}</span> days unless required longer by applicable Nigerian law.
              </p>

              <label className="flex items-start gap-3 pt-1 text-[#163026]">
                <input
                  type="checkbox"
                  checked={declarationAccepted}
                  onChange={(e) => setDeclarationAccepted(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#163026]"
                />
                <span>
                  I declare that all information provided in this Guest Registration Form is true, accurate, and complete to the best of my knowledge.
                </span>
              </label>

              <label className="flex items-start gap-3 text-[#163026]">
                <input
                  type="checkbox"
                  checked={privacyConsentAccepted}
                  onChange={(e) => setPrivacyConsentAccepted(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#163026]"
                />
                <span>
                  I consent to {config?.brandName || 'WESTVIEW'} storing and processing my personal information and identification document strictly for reception and compliance purposes as described above.
                </span>
              </label>
            </div>
          </div>
        )}

        {/* Navigation Buttons */}
        <div className="mt-8 flex flex-col gap-3 border-t border-[rgba(22,48,38,0.12)] pt-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            {step > 1 && (
              <button
                type="button"
                onClick={handleBack}
                className="inline-flex min-h-[46px] items-center justify-center gap-1.5 border border-[rgba(22,48,38,0.24)] px-5 text-sm font-medium text-[#163026] hover:bg-white"
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
            )}
            {step < 6 && (
              <button
                type="button"
                disabled={savingDraft}
                onClick={() => void handleSaveProgress()}
                className="inline-flex min-h-[46px] items-center justify-center gap-1.5 border border-[rgba(22,48,38,0.16)] bg-[#FAF8F4] px-4 text-xs font-medium text-[#5C605D] hover:text-[#163026]"
              >
                <Save className="h-3.5 w-3.5" />
                {savingDraft ? 'Saving...' : 'Save Progress'}
              </button>
            )}
          </div>

          {step < 6 ? (
            <button
              type="button"
              onClick={handleNext}
              className="inline-flex min-h-[46px] items-center justify-center gap-2 bg-[#163026] px-6 text-sm font-medium text-[#FAF8F4] hover:bg-[#214436]"
            >
              <span>{step === 5 ? 'Review Registration' : 'Continue'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleSubmit()}
              className="inline-flex min-h-[46px] items-center justify-center gap-2 bg-[#163026] px-7 text-sm font-medium text-[#FAF8F4] hover:bg-[#214436] disabled:opacity-60"
            >
              <span>{submitting ? 'Submitting...' : 'Submit Registration'}</span>
              <Check className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </section>
  );
};
