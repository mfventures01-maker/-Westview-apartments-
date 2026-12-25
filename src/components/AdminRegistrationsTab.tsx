import { Download, Search, X } from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { formatNgnPrice, staffApi } from '../services/api';
import type {
  GuestRegistrationAdminView,
  QrManifestAdminView,
  RegistrationStatus,
} from '../types/hoeos';

interface AdminRegistrationsTabProps {
  manifest: QrManifestAdminView[];
  onFlash: (type: 'ok' | 'err', text: string) => void;
}

const STATUS_OPTIONS: RegistrationStatus[] = [
  'submitted',
  'under_review',
  'verified',
  'checked_in',
  'checked_out',
  'flagged',
  'archived',
];

export const AdminRegistrationsTab: React.FC<AdminRegistrationsTabProps> = ({
  manifest,
  onFlash,
}) => {
  const [rows, setRows] = useState<GuestRegistrationAdminView[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterQrId, setFilterQrId] = useState('all');
  const [filterCheckIn, setFilterCheckIn] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');
  const [selected, setSelected] = useState<GuestRegistrationAdminView | null>(null);

  // Status update / Correction states
  const [nextStatus, setNextStatus] = useState<RegistrationStatus>('under_review');
  const [statusReason, setStatusReason] = useState('');
  const [correctionQrId, setCorrectionQrId] = useState('');
  const [correctionResNum, setCorrectionResNum] = useState('');
  const [correctionCheckIn, setCorrectionCheckIn] = useState('');
  const [correctionCheckOut, setCorrectionCheckOut] = useState('');
  const [correctionRate, setCorrectionRate] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');

  const loadRows = useCallback(async () => {
    setLoading(true);
    const res = await staffApi.getRegistrations({
      q: search,
      qrId: filterQrId,
      checkInDate: filterCheckIn,
      status: filterStatus,
    });
    if (res.ok && res.data) {
      setRows(res.data);
    } else {
      onFlash('err', res.error?.message || 'Unable to load guest registrations.');
    }
    setLoading(false);
  }, [search, filterQrId, filterCheckIn, filterStatus, onFlash]);

  useEffect(() => {
    const t = window.setTimeout(() => void loadRows(), search ? 180 : 0);
    return () => window.clearTimeout(t);
  }, [loadRows, search]);

  const openDetail = (row: GuestRegistrationAdminView) => {
    setSelected(row);
    setNextStatus(row.status);
    setStatusReason('');
    setCorrectionQrId(row.qrId);
    setCorrectionResNum(row.stayDetails.reservationNumber);
    setCorrectionCheckIn(row.stayDetails.checkInDate);
    setCorrectionCheckOut(row.stayDetails.checkOutDate);
    setCorrectionRate(row.stayDetails.ratePerNight === null ? '' : String(row.stayDetails.ratePerNight));
    setCorrectionReason('');
  };

  return (
    <div className="mt-8 space-y-6">
      <div>
        <h2 className="font-display text-2xl font-medium text-[#163026]">
          Guest Registrations
        </h2>
        <p className="text-xs text-[#5C605D]">
          Sensitive personal records and ID documents are access-controlled and audited.
        </p>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 gap-3 border border-[rgba(22,48,38,0.12)] bg-[#F3EFE7]/60 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5C605D]" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Name, ref, or phone..."
            className="min-h-[40px] w-full border border-[rgba(22,48,38,0.2)] bg-white pl-9 pr-3 text-xs"
          />
        </div>

        <select
          value={filterQrId}
          onChange={(e) => setFilterQrId(e.target.value)}
          className="min-h-[40px] border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs"
        >
          <option value="all">All Apartments</option>
          {manifest.map((m) => (
            <option key={m.qrId} value={m.qrId}>
              {m.qrId} · {m.apartment?.name || 'Apartment'}
            </option>
          ))}
        </select>

        <input
          type="date"
          value={filterCheckIn}
          onChange={(e) => setFilterCheckIn(e.target.value)}
          aria-label="Filter by check-in date"
          className="min-h-[40px] border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs"
        />

        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          className="min-h-[40px] border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs capitalize"
        >
          <option value="all">All Statuses</option>
          {STATUS_OPTIONS.map((st) => (
            <option key={st} value={st}>
              {st.replace('_', ' ')}
            </option>
          ))}
        </select>
      </div>

      {/* Table */}
      {loading ? (
        <p className="py-10 text-center text-sm text-[#5C605D]">Loading registrations...</p>
      ) : rows.length === 0 ? (
        <div className="border border-[rgba(22,48,38,0.12)] bg-[#F3EFE7] p-10 text-center">
          <p className="font-display text-2xl text-[#163026]">No guest registrations found</p>
          <p className="mt-2 text-xs text-[#5C605D]">
            Submissions from the Digital Guest Registration Form will appear here.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto border border-[rgba(22,48,38,0.12)]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[rgba(22,48,38,0.12)] bg-[#F3EFE7] text-[#163026]">
              <tr>
                <th className="px-4 py-3 font-medium">Reference</th>
                <th className="px-4 py-3 font-medium">Guest</th>
                <th className="px-4 py-3 font-medium">Apartment</th>
                <th className="px-4 py-3 font-medium">Check-in</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[rgba(22,48,38,0.08)]">
              {rows.map((r) => (
                <tr key={r.registrationId}>
                  <td className="whitespace-nowrap px-4 py-3 font-mono text-[#163026] tabular-nums">
                    {r.registrationRef}
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-medium text-[#163026]">
                      {r.guest.firstName} {r.guest.surname}
                    </p>
                    <p className="text-[11px] text-[#5C605D]">{r.guest.phoneNumber}</p>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-[#5C605D]">
                    Apt {r.stayDetails.apartmentNumber} · {r.qrId}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums text-[#5C605D]">
                    {r.stayDetails.checkInDate} ({r.stayDetails.numberOfNights}n)
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 capitalize font-medium text-[#163026]">
                    {r.status.replace('_', ' ')}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => openDetail(r)}
                      className="border border-[rgba(22,48,38,0.2)] px-3 py-1.5 text-xs font-medium text-[#163026] hover:bg-[#F3EFE7]"
                    >
                      Inspect
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Detailed Modal */}
      {selected && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F221B]/60 p-4 backdrop-blur-xs"
          onClick={() => setSelected(null)}
        >
          <div
            className="max-h-[92vh] w-full max-w-3xl overflow-y-auto bg-[#FAF8F4] p-6 sm:p-8 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-[rgba(22,48,38,0.12)] pb-4">
              <div>
                <p className="font-mono text-xs text-[#9A7D43]">{selected.registrationRef}</p>
                <h3 className="mt-1 font-display text-3xl text-[#163026]">
                  {selected.guest.title} {selected.guest.firstName} {selected.guest.otherNames}{' '}
                  {selected.guest.surname}
                </h3>
                <p className="mt-1 text-xs text-[#5C605D]">
                  Retention until: {new Date(selected.retentionUntil).toLocaleDateString()} · Consent:{' '}
                  {selected.consentVersion}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close registration details"
                onClick={() => setSelected(null)}
                className="inline-flex h-10 w-10 items-center justify-center border border-[rgba(22,48,38,0.16)] text-[#163026]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-6 grid grid-cols-1 gap-6 text-xs md:grid-cols-2">
              <div className="space-y-1.5 border-b border-[rgba(22,48,38,0.1)] pb-4">
                <h4 className="font-semibold text-[#163026]">1. Stay Details</h4>
                <p>Apartment: Apt {selected.stayDetails.apartmentNumber} ({selected.qrId})</p>
                <p>QR Locked on Submit: {selected.lockedFromQr ? 'Yes' : 'No'}</p>
                <p>Reservation #: {selected.stayDetails.reservationNumber || '—'}</p>
                <p>Check-in: {selected.stayDetails.checkInDate} at {selected.stayDetails.checkInTime}</p>
                <p>Check-out: {selected.stayDetails.checkOutDate} ({selected.stayDetails.numberOfNights} nights)</p>
                <p>Guests: {selected.stayDetails.adults} adult(s), {selected.stayDetails.children} child(ren)</p>
                <p>Rate/Night: {formatNgnPrice(selected.stayDetails.ratePerNight, selected.stayDetails.currency)}</p>
              </div>

              <div className="space-y-1.5 border-b border-[rgba(22,48,38,0.1)] pb-4">
                <h4 className="font-semibold text-[#163026]">2. Personal Information</h4>
                <p>Gender: {selected.guest.gender || '—'} · DOB: {selected.guest.dateOfBirth || '—'}</p>
                <p>Marital Status: {selected.guest.maritalStatus || '—'}</p>
                <p>Nationality: {selected.guest.nationality} ({selected.guest.stateOfOrigin || 'N/A'})</p>
                <p>Occupation: {selected.guest.occupation || '—'}</p>
                <p>Phone: {selected.guest.phoneNumber}</p>
                <p>Alt / WhatsApp: {selected.guest.altPhoneWhatsapp || '—'}</p>
                <p>Email: {selected.guest.email || '—'}</p>
                <p>Address: {selected.guest.residentialAddress}, {selected.guest.city}, {selected.guest.stateProvince}, {selected.guest.country}</p>
              </div>

              <div className="space-y-1.5 border-b border-[rgba(22,48,38,0.1)] pb-4">
                <h4 className="font-semibold text-[#163026]">3. Identification</h4>
                <p>Type: {selected.identification.idType}</p>
                <p className="font-mono">Number: {selected.identification.idNumber}</p>
                <p>Issued: {selected.identification.dateIssued || '—'} · Expires: {selected.identification.expiryDate || '—'}</p>
                <p>Nationality on ID: {selected.identification.nationalityOnId}</p>
                <p>Photo matches guest: {selected.identification.photoMatchesGuest}</p>
                <p>Visa / Permit #: {selected.identification.visaPermitNumber || '—'}</p>
                {selected.identification.hasDocument && (
                  <a
                    href={`/api/v1/staff/registrations/${encodeURIComponent(selected.registrationId)}/id-document`}
                    className="mt-2 inline-flex min-h-[38px] items-center gap-1.5 bg-[#163026] px-4 text-xs font-medium text-[#FAF8F4] hover:bg-[#214436]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download Private ID Document ({selected.identification.documentOriginalName})
                  </a>
                )}
              </div>

              <div className="space-y-3 border-b border-[rgba(22,48,38,0.1)] pb-4">
                <div className="space-y-1">
                  <h4 className="font-semibold text-[#163026]">4. Purpose of Visit</h4>
                  <p>{selected.purposeOfVisit.purposes.join(', ')}</p>
                  {selected.purposeOfVisit.otherPurposeDetail && (
                    <p>Other: {selected.purposeOfVisit.otherPurposeDetail}</p>
                  )}
                  <p>Company: {selected.purposeOfVisit.companyName || '—'}</p>
                  <p>Company Address: {selected.purposeOfVisit.companyAddress || '—'}</p>
                </div>
                <div className="space-y-1 pt-2">
                  <h4 className="font-semibold text-[#163026]">5. Next of Kin</h4>
                  <p>{selected.nextOfKin.fullName} ({selected.nextOfKin.relationship})</p>
                  <p>Phone: {selected.nextOfKin.phoneNumber} / {selected.nextOfKin.altPhone || '—'}</p>
                  <p>Address: {selected.nextOfKin.contactAddress}</p>
                </div>
              </div>
            </div>

            {/* Status Update */}
            <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2">
              <form
                className="space-y-3 border border-[rgba(22,48,38,0.12)] bg-[#F3EFE7]/60 p-4"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const res = await staffApi.updateRegistrationStatus(
                    selected.registrationId,
                    nextStatus,
                    statusReason
                  );
                  if (res.ok && res.data) {
                    setSelected(res.data);
                    setStatusReason('');
                    onFlash('ok', 'Registration status updated.');
                    await loadRows();
                  } else {
                    onFlash('err', res.error?.message || 'Status update failed.');
                  }
                }}
              >
                <h4 className="text-xs font-semibold text-[#163026]">Update Status</h4>
                <select
                  value={nextStatus}
                  onChange={(e) => setNextStatus(e.target.value as RegistrationStatus)}
                  className="min-h-[38px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-2.5 text-xs capitalize"
                >
                  {STATUS_OPTIONS.map((st) => (
                    <option key={st} value={st}>
                      {st.replace('_', ' ')}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Optional note for audit trail"
                  value={statusReason}
                  onChange={(e) => setStatusReason(e.target.value)}
                  className="min-h-[38px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-2.5 text-xs"
                />
                <button
                  type="submit"
                  className="min-h-[38px] bg-[#163026] px-4 text-xs font-medium text-[#FAF8F4]"
                >
                  Update Status
                </button>
              </form>

              {/* Administrative Correction / Apartment Reassignment */}
              <form
                className="space-y-2.5 border border-[rgba(22,48,38,0.12)] bg-[#F3EFE7]/60 p-4"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const res = await staffApi.correctRegistration(selected.registrationId, {
                    qrId: correctionQrId,
                    reservationNumber: correctionResNum,
                    checkInDate: correctionCheckIn,
                    checkOutDate: correctionCheckOut,
                    ratePerNight: correctionRate === '' ? null : Number(correctionRate),
                    reason: correctionReason,
                  });
                  if (res.ok && res.data) {
                    setSelected(res.data);
                    setCorrectionReason('');
                    onFlash('ok', 'Correction recorded with audit history.');
                    await loadRows();
                  } else {
                    onFlash('err', res.error?.message || 'Correction failed.');
                  }
                }}
              >
                <h4 className="text-xs font-semibold text-[#163026]">
                  Reception Correction / Reassign Suite
                </h4>
                <select
                  value={correctionQrId}
                  onChange={(e) => setCorrectionQrId(e.target.value)}
                  className="min-h-[36px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-2.5 text-xs"
                >
                  {manifest.map((m) => (
                    <option key={m.qrId} value={m.qrId}>
                      {m.qrId} · {m.apartment?.name || 'Apartment'}
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="date"
                    value={correctionCheckIn}
                    onChange={(e) => setCorrectionCheckIn(e.target.value)}
                    className="min-h-[36px] border border-[rgba(22,48,38,0.2)] bg-white px-2 text-xs"
                  />
                  <input
                    type="date"
                    value={correctionCheckOut}
                    onChange={(e) => setCorrectionCheckOut(e.target.value)}
                    className="min-h-[36px] border border-[rgba(22,48,38,0.2)] bg-white px-2 text-xs"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="Reservation #"
                    value={correctionResNum}
                    onChange={(e) => setCorrectionResNum(e.target.value)}
                    className="min-h-[36px] border border-[rgba(22,48,38,0.2)] bg-white px-2 text-xs"
                  />
                  <input
                    type="number"
                    min={0}
                    placeholder="Rate (NGN)"
                    value={correctionRate}
                    onChange={(e) => setCorrectionRate(e.target.value)}
                    className="min-h-[36px] border border-[rgba(22,48,38,0.2)] bg-white px-2 text-xs tabular-nums"
                  />
                </div>
                <input
                  type="text"
                  required
                  placeholder="Required reason for correction *"
                  value={correctionReason}
                  onChange={(e) => setCorrectionReason(e.target.value)}
                  className="min-h-[36px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-2.5 text-xs"
                />
                <button
                  type="submit"
                  className="min-h-[38px] border border-[#163026] bg-[#FAF8F4] px-4 text-xs font-medium text-[#163026]"
                >
                  Record Correction
                </button>
              </form>
            </div>

            {/* Correction History */}
            {selected.correctionHistory.length > 0 && (
              <div className="mt-6 border-t border-[rgba(22,48,38,0.12)] pt-5">
                <h4 className="text-xs font-semibold text-[#163026]">Correction &amp; Status History</h4>
                <ul className="mt-3 space-y-2 text-xs text-[#5C605D]">
                  {selected.correctionHistory.map((h) => (
                    <li key={h.correctionId} className="border-b border-[rgba(22,48,38,0.08)] pb-2">
                      <span className="font-mono text-[#9A7D43]">{h.field}</span>:{' '}
                      {h.previousValue || '(empty)'} → <strong className="text-[#163026]">{h.newValue}</strong> ·{' '}
                      {h.reason} ({h.actorEmail}, {new Date(h.timestamp).toLocaleString()})
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
