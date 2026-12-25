import {
  Archive,
  Check,
  Copy,
  Download,
  ExternalLink,
  LogOut,
  Plus,
  RefreshCw,
  Upload,
} from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { AdminRegistrationsTab } from '../components/AdminRegistrationsTab';
import { formatNgnPrice, staffApi, type StaffStatus } from '../services/api';
import type {
  Apartment,
  ApartmentPhoto,
  AppConfig,
  AuditLogEntry,
  CatalogueOverview,
  MenuCategory,
  MenuDepartment,
  MenuItem,
  PublicationState,
  QrManifestAdminView,
  QrScanEvent,
} from '../types/hoeos';

interface AdminPortalProps {
  onNavigate: (path: string) => void;
  onDataChanged: () => void;
}

type AdminTab = 'overview' | 'qr' | 'registrations' | 'items' | 'structure' | 'settings';

const PUB_STATE_LABELS: Record<PublicationState, string> = {
  published_available: 'Published & Available',
  published_unavailable: 'Published (Unavailable)',
  unpublished: 'Unpublished',
  archived: 'Archived',
};

async function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Unable to read selected image file.'));
    reader.readAsDataURL(file);
  });
}

export const AdminPortal: React.FC<AdminPortalProps> = ({
  onNavigate,
  onDataChanged,
}) => {
  const [status, setStatus] = useState<StaffStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Auth form states
  const [authEmail, setAuthEmail] = useState('');
  const [authName, setAuthName] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  // Data states
  const [overview, setOverview] = useState<CatalogueOverview | null>(null);
  const [manifest, setManifest] = useState<QrManifestAdminView[]>([]);
  const [telemetry, setTelemetry] = useState<{
    totalScans: number;
    resolvedScans: number;
    rejectedScans: number;
    recentEvents: QrScanEvent[];
  } | null>(null);
  const [departments, setDepartments] = useState<MenuDepartment[]>([]);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);

  // Active editor states
  const [editingApt, setEditingApt] = useState<Apartment | null>(null);
  const [editingItem, setEditingItem] = useState<Partial<MenuItem> | null>(null);
  const [editingCat, setEditingCat] = useState<Partial<MenuCategory> | null>(null);
  const [newDept, setNewDept] = useState({ code: '', name: '', description: '' });
  const [copiedQrId, setCopiedQrId] = useState<string | null>(null);

  const flash = (type: 'ok' | 'err', text: string) => {
    setFeedback({ type, text });
    window.setTimeout(() => {
      setFeedback((curr) => (curr?.text === text ? null : curr));
    }, 5000);
  };

  const loadAllAdminData = useCallback(async (role?: string) => {
    const [ovRes, cfgRes] = await Promise.all([
      staffApi.getMenuOverview(),
      staffApi.getConfig(),
    ]);
    if (ovRes.ok && ovRes.data) setOverview(ovRes.data);
    if (cfgRes.ok && cfgRes.data) setConfig(cfgRes.data);

    if (role === 'super_admin' || role === 'front_desk') {
      const [manRes, telRes] = await Promise.all([
        staffApi.getQrManifest(),
        staffApi.getQrTelemetry(),
      ]);
      if (manRes.ok && manRes.data) setManifest(manRes.data);
      if (telRes.ok && telRes.data) setTelemetry(telRes.data);
    }

    if (role === 'super_admin' || role === 'menu_manager') {
      const [dRes, cRes, iRes] = await Promise.all([
        staffApi.getDepartments(),
        staffApi.getCategories(),
        staffApi.getItems(),
      ]);
      if (dRes.ok && dRes.data) setDepartments(dRes.data);
      if (cRes.ok && cRes.data) setCategories(cRes.data);
      if (iRes.ok && iRes.data) setItems(iRes.data);
    }

    if (role === 'super_admin') {
      const audRes = await staffApi.getAuditLogs();
      if (audRes.ok && audRes.data) setAuditLogs(audRes.data);
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    setLoading(true);
    const res = await staffApi.getStatus();
    if (res.ok && res.data) {
      setStatus(res.data);
      if (res.data.authenticated && res.data.user) {
        await loadAllAdminData(res.data.user.role);
      }
    }
    setLoading(false);
  }, [loadAllAdminData]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setFeedback(null);
    try {
      const res = status?.needsBootstrap
        ? await staffApi.bootstrap({
            email: authEmail,
            displayName: authName,
            password: authPassword,
          })
        : await staffApi.login({
            email: authEmail,
            password: authPassword,
          });
      if (!res.ok) {
        flash('err', res.error?.message || 'Authentication failed.');
      } else {
        setAuthPassword('');
        await refreshStatus();
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    await staffApi.logout();
    setEditingApt(null);
    setEditingItem(null);
    setEditingCat(null);
    await refreshStatus();
  };

  const handleCopyUrl = async (entry: QrManifestAdminView) => {
    const fullUrl = `${window.location.origin}${entry.publicPath}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedQrId(entry.qrId);
      flash('ok', `Copied QR URL for ${entry.qrId}.`);
      window.setTimeout(() => setCopiedQrId(null), 2000);
    } catch {
      flash('err', 'Clipboard access was denied. Copy the URL shown below manually.');
    }
  };

  const handleUploadPhoto = async (
    file: File,
    onSuccess: (url: string) => void
  ) => {
    try {
      const dataUrl = await fileToDataUrl(file);
      const res = await staffApi.uploadImage(dataUrl);
      if (res.ok && res.data) {
        onSuccess(res.data.url);
        flash('ok', 'Image uploaded securely.');
      } else {
        flash('err', res.error?.message || 'Image upload failed.');
      }
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'Unable to upload image.');
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-20 text-center text-sm text-[#5C605D]">
        Checking staff session...
      </div>
    );
  }

  // Unauthenticated / First-Run Setup Gate
  if (!status?.authenticated || !status.user) {
    const isBootstrap = Boolean(status?.needsBootstrap);
    return (
      <section className="mx-auto max-w-md px-4 py-16 sm:px-6 lg:py-24">
        <div className="border border-[rgba(22,48,38,0.16)] bg-[#F3EFE7] p-8 sm:p-10">
          <p className="text-xs font-medium tracking-wider text-[#9A7D43]">
            Staff Administration
          </p>
          <h1 className="mt-2 font-display text-3xl font-medium text-[#163026]">
            {isBootstrap ? 'First-Run Admin Setup' : 'Sign In to Westview'}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[#5C605D]">
            {isBootstrap
              ? 'No administrator account exists yet. Claim the initial super-admin account to manage apartment QR routes and the food & drinks menu. This setup locks permanently once saved.'
              : status?.envPasscodeActive
                ? 'Sign in with your administrator email and configured server passcode.'
                : 'Sign in with your authorized staff credentials.'}
          </p>

          {feedback && (
            <div
              className={`mt-5 border px-4 py-3 text-xs ${
                feedback.type === 'err'
                  ? 'border-[#8E2C28]/30 bg-[#F9F1F0] text-[#8E2C28]'
                  : 'border-[#1D5740]/30 bg-[#EDF5F1] text-[#1D5740]'
              }`}
            >
              {feedback.text}
            </div>
          )}

          <form onSubmit={handleAuthSubmit} className="mt-6 space-y-4">
            {isBootstrap && (
              <div>
                <label className="block text-xs font-medium text-[#163026]">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={authName}
                  onChange={(e) => setAuthName(e.target.value)}
                  className="mt-1.5 min-h-[44px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3.5 text-sm text-[#1D211F] focus:border-[#163026] focus:outline-none"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-[#163026]">
                Staff Email
              </label>
              <input
                type="email"
                required={!status?.envPasscodeActive}
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="manager@westview.example"
                className="mt-1.5 min-h-[44px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3.5 text-sm text-[#1D211F] focus:border-[#163026] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#163026]">
                {status?.envPasscodeActive ? 'Admin Passcode' : 'Password'}
              </label>
              <input
                type="password"
                required
                minLength={isBootstrap ? 8 : 1}
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                className="mt-1.5 min-h-[44px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3.5 text-sm text-[#1D211F] focus:border-[#163026] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={authBusy}
              className="mt-2 min-h-[46px] w-full bg-[#163026] px-5 py-2.5 text-sm font-medium text-[#FAF8F4] transition-colors hover:bg-[#214436] disabled:opacity-60"
            >
              {authBusy
                ? 'Verifying...'
                : isBootstrap
                  ? 'Create Administrator Account'
                  : 'Sign In'}
            </button>
          </form>
        </div>
      </section>
    );
  }

  const user = status.user;

  return (
    <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8 lg:py-14">
      {/* Header */}
      <div className="flex flex-col gap-4 border-b border-[rgba(22,48,38,0.12)] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium tracking-wider text-[#9A7D43]">
            {user.displayName}
            <span className="mx-2 text-[#D9CEB8]" aria-hidden="true">
              ·
            </span>
            <span>{user.role.replace('_', ' ')}</span>
          </p>
          <h1 className="mt-1 font-display text-3xl font-medium text-[#163026] sm:text-4xl">
            Westview Administration
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start">
          <button
            type="button"
            onClick={() => onNavigate('/v6-console')}
            className="inline-flex min-h-[44px] items-center gap-2 border border-[#163026] bg-[#163026] px-4 py-2 text-xs font-medium text-[#FAF8F4] hover:bg-[#1E3F32]"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Operations Console (v6.1)
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex min-h-[44px] items-center gap-2 border border-[rgba(22,48,38,0.2)] px-4 py-2 text-xs font-medium text-[#163026] hover:bg-[#F3EFE7]"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`mt-5 border px-4 py-3 text-sm ${
            feedback.type === 'err'
              ? 'border-[#8E2C28]/30 bg-[#F9F1F0] text-[#8E2C28]'
              : 'border-[#1D5740]/30 bg-[#EDF5F1] text-[#1D5740]'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Administration sections"
        className="mt-6 flex gap-1 overflow-x-auto border-b border-[rgba(22,48,38,0.12)]"
      >
        {(
          [
            ['overview', 'Overview'],
            ['qr', 'QR & Apartments'],
            ['registrations', 'Guest Registrations'],
            ['items', 'Menu Items'],
            ['structure', 'Departments & Categories'],
            ['settings', 'Settings & Audit'],
          ] as [AdminTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            onClick={() => setActiveTab(id)}
            className={`min-h-[44px] border-b-2 px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === id
                ? 'border-[#163026] text-[#163026]'
                : 'border-transparent text-[#5C605D] hover:text-[#163026]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB: OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="mt-8 space-y-10">
          <div>
            <h2 className="font-display text-2xl font-medium text-[#163026]">
              Catalogue Overview
            </h2>
            <dl className="mt-4 grid grid-cols-2 gap-6 border-y border-[rgba(22,48,38,0.12)] py-6 sm:grid-cols-3 lg:grid-cols-6">
              <div>
                <dt className="text-xs text-[#5C605D]">Departments</dt>
                <dd className="mt-1 font-display text-3xl text-[#163026] tabular-nums">
                  {overview?.totalDepartments ?? 0}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#5C605D]">Categories</dt>
                <dd className="mt-1 font-display text-3xl text-[#163026] tabular-nums">
                  {overview?.totalCategories ?? 0}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#5C605D]">Total Items</dt>
                <dd className="mt-1 font-display text-3xl text-[#163026] tabular-nums">
                  {overview?.totalMenuItems ?? 0}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#5C605D]">Published</dt>
                <dd className="mt-1 font-display text-3xl text-[#1D5740] tabular-nums">
                  {overview?.publishedAvailableItems ?? 0}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#5C605D]">Unavailable</dt>
                <dd className="mt-1 font-display text-3xl text-[#8A5D18] tabular-nums">
                  {overview?.publishedUnavailableItems ?? 0}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#5C605D]">Archived</dt>
                <dd className="mt-1 font-display text-3xl text-[#5C605D] tabular-nums">
                  {overview?.archivedItems ?? 0}
                </dd>
              </div>
            </dl>
          </div>

          <div>
            <h2 className="font-display text-2xl font-medium text-[#163026]">
              QR Routing Telemetry
            </h2>
            <dl className="mt-4 grid grid-cols-1 gap-6 border-y border-[rgba(22,48,38,0.12)] py-6 sm:grid-cols-4">
              <div>
                <dt className="text-xs text-[#5C605D]">Active Destinations</dt>
                <dd className="mt-1 font-display text-3xl text-[#163026] tabular-nums">
                  {manifest.filter((m) => m.status === 'active').length} / 5
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#5C605D]">Total Scan Events</dt>
                <dd className="mt-1 font-display text-3xl text-[#163026] tabular-nums">
                  {telemetry?.totalScans ?? 0}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#5C605D]">Resolved</dt>
                <dd className="mt-1 font-display text-3xl text-[#1D5740] tabular-nums">
                  {telemetry?.resolvedScans ?? 0}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#5C605D]">Rejected / Invalid</dt>
                <dd className="mt-1 font-display text-3xl text-[#8E2C28] tabular-nums">
                  {telemetry?.rejectedScans ?? 0}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      )}

      {/* TAB: ENGINE 01 QR & APARTMENTS */}
      {activeTab === 'qr' && (
        <div className="mt-8 space-y-10">
          <div className="space-y-4">
            {manifest.map((entry) => {
              const apt = entry.apartment;
              return (
                <div
                  key={entry.qrId}
                  className="border border-[rgba(22,48,38,0.14)] bg-[#F3EFE7]/70 p-5 sm:p-6"
                >
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                    <div className="space-y-1.5">
                      <p className="text-xs text-[#5C605D]">
                        <span className="font-mono font-medium text-[#163026] tabular-nums">
                          {entry.qrId}
                        </span>
                        <span className="mx-2" aria-hidden="true">
                          ·
                        </span>
                        <span
                          className={
                            entry.status === 'active'
                              ? 'font-medium text-[#1D5740]'
                              : 'font-medium text-[#8E2C28]'
                          }
                        >
                          {entry.status === 'active' ? 'Active' : 'Revoked'}
                        </span>
                        <span className="mx-2" aria-hidden="true">
                          ·
                        </span>
                        <span className="tabular-nums">{entry.scanCount} scans</span>
                      </p>
                      <h3 className="font-display text-2xl font-medium text-[#163026]">
                        {apt?.name || 'Unmapped Apartment'}
                      </h3>
                      <p className="break-all font-mono text-xs text-[#5C605D]">
                        {window.location.origin}
                        {entry.publicPath}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopyUrl(entry)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 border border-[rgba(22,48,38,0.2)] bg-[#FAF8F4] px-3 text-xs font-medium text-[#163026] hover:bg-white"
                      >
                        {copiedQrId === entry.qrId ? (
                          <Check className="h-3.5 w-3.5 text-[#1D5740]" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        Copy URL
                      </button>

                      <button
                        type="button"
                        onClick={() => onNavigate(entry.publicPath)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 border border-[rgba(22,48,38,0.2)] bg-[#FAF8F4] px-3 text-xs font-medium text-[#163026] hover:bg-white"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Open
                      </button>

                      <a
                        href={`/api/v1/staff/qr/${encodeURIComponent(entry.qrId)}/image?format=png`}
                        download={`${entry.qrId}.png`}
                        className="inline-flex min-h-[38px] items-center gap-1.5 border border-[rgba(22,48,38,0.2)] bg-[#FAF8F4] px-3 text-xs font-medium text-[#163026] hover:bg-white"
                      >
                        <Download className="h-3.5 w-3.5" />
                        PNG
                      </a>

                      <a
                        href={`/api/v1/staff/qr/${encodeURIComponent(entry.qrId)}/image?format=svg`}
                        download={`${entry.qrId}.svg`}
                        className="inline-flex min-h-[38px] items-center gap-1.5 border border-[rgba(22,48,38,0.2)] bg-[#FAF8F4] px-3 text-xs font-medium text-[#163026] hover:bg-white"
                      >
                        <Download className="h-3.5 w-3.5" />
                        SVG
                      </a>

                      {apt && (
                        <button
                          type="button"
                          onClick={() => setEditingApt({ ...apt, photos: [...apt.photos] })}
                          className="min-h-[38px] bg-[#163026] px-3.5 text-xs font-medium text-[#FAF8F4] hover:bg-[#214436]"
                        >
                          Edit Suite
                        </button>
                      )}

                      {user.role === 'super_admin' && (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              const next = entry.status === 'active' ? 'revoked' : 'active';
                              const res = await staffApi.setQrStatus(entry.qrId, next);
                              if (res.ok) {
                                flash('ok', `${entry.qrId} is now ${next}.`);
                                await loadAllAdminData(user.role);
                              } else {
                                flash('err', res.error?.message || 'Status update failed.');
                              }
                            }}
                            className="min-h-[38px] border border-[rgba(22,48,38,0.2)] px-3 text-xs font-medium text-[#163026] hover:bg-white"
                          >
                            {entry.status === 'active' ? 'Revoke' : 'Activate'}
                          </button>

                          <button
                            type="button"
                            onClick={async () => {
                              const res = await staffApi.rotateQrToken(entry.qrId);
                              if (res.ok) {
                                flash('ok', `Rotated token for ${entry.qrId}. Previous QR link is now invalid.`);
                                await loadAllAdminData(user.role);
                              } else {
                                flash('err', res.error?.message || 'Token rotation failed.');
                              }
                            }}
                            className="inline-flex min-h-[38px] items-center gap-1 border border-[rgba(22,48,38,0.2)] px-3 text-xs font-medium text-[#5C605D] hover:bg-white hover:text-[#163026]"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            Rotate
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Apartment Editor Modal */}
          {editingApt && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F221B]/60 p-4 backdrop-blur-xs">
              <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto bg-[#FAF8F4] p-6 sm:p-8 shadow-xl">
                <h2 className="font-display text-3xl font-medium text-[#163026]">
                  Edit {editingApt.name}
                </h2>
                <p className="mt-1 font-mono text-xs text-[#5C605D]">{editingApt.qrId}</p>

                <form
                  className="mt-6 space-y-4"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const res = await staffApi.updateApartment(editingApt.apartmentId, editingApt);
                    if (res.ok) {
                      flash('ok', `Saved ${editingApt.name} (read-back verified).`);
                      setEditingApt(null);
                      await loadAllAdminData(user.role);
                      onDataChanged();
                    } else {
                      flash('err', res.error?.message || 'Failed to save apartment.');
                    }
                  }}
                >
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="text-xs font-medium text-[#163026]">Apartment Name</label>
                      <input
                        type="text"
                        required
                        value={editingApt.name}
                        onChange={(e) => setEditingApt({ ...editingApt, name: e.target.value })}
                        className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-[#163026]">Category</label>
                      <input
                        type="text"
                        value={editingApt.category}
                        onChange={(e) => setEditingApt({ ...editingApt, category: e.target.value })}
                        className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-medium text-[#163026]">Description</label>
                    <textarea
                      rows={3}
                      value={editingApt.description}
                      onChange={(e) => setEditingApt({ ...editingApt, description: e.target.value })}
                      className="mt-1 w-full border border-[rgba(22,48,38,0.2)] bg-white p-3 text-sm"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                    <div>
                      <label className="text-xs font-medium text-[#163026]">Bedrooms</label>
                      <input
                        type="number"
                        min={0}
                        value={editingApt.bedrooms ?? ''}
                        onChange={(e) =>
                          setEditingApt({
                            ...editingApt,
                            bedrooms: e.target.value === '' ? null : Number(e.target.value),
                          })
                        }
                        className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-[#163026]">Max Guests</label>
                      <input
                        type="number"
                        min={1}
                        value={editingApt.maxOccupancy ?? ''}
                        onChange={(e) =>
                          setEditingApt({
                            ...editingApt,
                            maxOccupancy: e.target.value === '' ? null : Number(e.target.value),
                          })
                        }
                        className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm tabular-nums"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="text-xs font-medium text-[#163026]">
                        Nightly Price ({editingApt.currency})
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={editingApt.nightlyPrice ?? ''}
                        onChange={(e) =>
                          setEditingApt({
                            ...editingApt,
                            nightlyPrice: e.target.value === '' ? null : Number(e.target.value),
                          })
                        }
                        className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm tabular-nums"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-medium text-[#163026]">Bed Configuration</label>
                    <input
                      type="text"
                      value={editingApt.bedConfiguration}
                      onChange={(e) =>
                        setEditingApt({ ...editingApt, bedConfiguration: e.target.value })
                      }
                      placeholder="e.g. 1 King bed, 1 Queen bed"
                      className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <label className="text-xs font-medium text-[#163026]">
                        Amenities (one per line)
                      </label>
                      <textarea
                        rows={3}
                        value={editingApt.amenities.join('\n')}
                        onChange={(e) =>
                          setEditingApt({
                            ...editingApt,
                            amenities: e.target.value.split('\n'),
                          })
                        }
                        className="mt-1 w-full border border-[rgba(22,48,38,0.2)] bg-white p-2.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-[#163026]">
                        Facilities (one per line)
                      </label>
                      <textarea
                        rows={3}
                        value={editingApt.facilities.join('\n')}
                        onChange={(e) =>
                          setEditingApt({
                            ...editingApt,
                            facilities: e.target.value.split('\n'),
                          })
                        }
                        className="mt-1 w-full border border-[rgba(22,48,38,0.2)] bg-white p-2.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-[#163026]">
                        House Rules (one per line)
                      </label>
                      <textarea
                        rows={3}
                        value={editingApt.houseRules.join('\n')}
                        onChange={(e) =>
                          setEditingApt({
                            ...editingApt,
                            houseRules: e.target.value.split('\n'),
                          })
                        }
                        className="mt-1 w-full border border-[rgba(22,48,38,0.2)] bg-white p-2.5 text-xs"
                      />
                    </div>
                  </div>

                  {/* Photos Upload / URL */}
                  <div className="space-y-3 border-t border-[rgba(22,48,38,0.12)] pt-4">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-[#163026]">
                        Owner-Approved Photographs
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-1.5 border border-[rgba(22,48,38,0.2)] px-3 py-1.5 text-xs font-medium text-[#163026] hover:bg-[#F3EFE7]">
                        <Upload className="h-3.5 w-3.5" />
                        Upload Image
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="sr-only"
                          onChange={async (e) => {
                            const f = e.target.files?.[0];
                            if (!f) return;
                            await handleUploadPhoto(f, (url) => {
                              const next: ApartmentPhoto = {
                                id: `PHT-${Date.now()}`,
                                url,
                                label: editingApt.photos.length === 0 ? 'Main View' : 'Suite View',
                                category: editingApt.photos.length === 0 ? 'main' : 'living_room',
                                altText: `${editingApt.name} photograph`,
                                displayOrder: editingApt.photos.length + 1,
                              };
                              setEditingApt((prev) =>
                                prev ? { ...prev, photos: [...prev.photos, next] } : prev
                              );
                            });
                          }}
                        />
                      </label>
                    </div>
                    {editingApt.photos.map((p, idx) => (
                      <div key={p.id} className="grid grid-cols-1 gap-2 border border-[rgba(22,48,38,0.1)] p-3 sm:grid-cols-12">
                        <input
                          type="text"
                          value={p.url}
                          onChange={(e) => {
                            const copy = [...editingApt.photos];
                            copy[idx] = { ...p, url: e.target.value };
                            setEditingApt({ ...editingApt, photos: copy });
                          }}
                          placeholder="https://... or /uploads/..."
                          className="sm:col-span-6 min-h-[38px] border border-[rgba(22,48,38,0.2)] bg-white px-2.5 text-xs"
                        />
                        <select
                          value={p.category}
                          onChange={(e) => {
                            const copy = [...editingApt.photos];
                            copy[idx] = {
                              ...p,
                              category: e.target.value as ApartmentPhoto['category'],
                            };
                            setEditingApt({ ...editingApt, photos: copy });
                          }}
                          className="sm:col-span-4 min-h-[38px] border border-[rgba(22,48,38,0.2)] bg-white px-2 text-xs"
                        >
                          <option value="main">Main</option>
                          <option value="bedroom">Bedroom</option>
                          <option value="living_room">Living Room</option>
                          <option value="bathroom">Bathroom</option>
                          <option value="kitchen">Kitchen</option>
                          <option value="facility">Facility</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingApt({
                              ...editingApt,
                              photos: editingApt.photos.filter((_, i) => i !== idx),
                            });
                          }}
                          className="sm:col-span-2 min-h-[38px] border border-[#8E2C28]/30 text-xs text-[#8E2C28]"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>

                  <label className="flex items-center gap-2 text-xs font-medium text-[#163026]">
                    <input
                      type="checkbox"
                      checked={editingApt.active}
                      onChange={(e) => setEditingApt({ ...editingApt, active: e.target.checked })}
                      className="h-4 w-4 accent-[#163026]"
                    />
                    Apartment destination is active
                  </label>

                  <div className="flex justify-end gap-3 pt-4">
                    <button
                      type="button"
                      onClick={() => setEditingApt(null)}
                      className="min-h-[42px] border border-[rgba(22,48,38,0.2)] px-5 text-xs font-medium text-[#163026]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="min-h-[42px] bg-[#163026] px-6 text-xs font-medium text-[#FAF8F4] hover:bg-[#214436]"
                    >
                      Save Suite
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* Scan Telemetry Log */}
          <div>
            <h2 className="font-display text-2xl font-medium text-[#163026]">
              Recent Scan Telemetry
            </h2>
            {!telemetry || telemetry.recentEvents.length === 0 ? (
              <p className="mt-3 text-sm text-[#5C605D]">No QR scan events recorded yet.</p>
            ) : (
              <div className="mt-4 overflow-x-auto border border-[rgba(22,48,38,0.12)]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[rgba(22,48,38,0.12)] bg-[#F3EFE7] text-[#163026]">
                    <tr>
                      <th className="px-4 py-3 font-medium">Time</th>
                      <th className="px-4 py-3 font-medium">QR ID</th>
                      <th className="px-4 py-3 font-medium">Outcome</th>
                      <th className="px-4 py-3 font-medium">Token Attempt</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[rgba(22,48,38,0.08)]">
                    {telemetry.recentEvents.slice(0, 25).map((ev) => (
                      <tr key={ev.eventId}>
                        <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[#5C605D] tabular-nums">
                          {new Date(ev.scannedAt).toLocaleString()}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[#163026]">
                          {ev.qrId || '—'}
                        </td>
                        <td
                          className={`whitespace-nowrap px-4 py-2.5 font-medium ${
                            ev.outcome === 'resolved' ? 'text-[#1D5740]' : 'text-[#8E2C28]'
                          }`}
                        >
                          {ev.outcome}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[#5C605D]">
                          {ev.tokenAttempt || '(empty)'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: GUEST REGISTRATIONS */}
      {activeTab === 'registrations' &&
        (user.role === 'super_admin' || user.role === 'front_desk' ? (
          <AdminRegistrationsTab manifest={manifest} onFlash={flash} />
        ) : (
          <div className="mt-8 border border-[rgba(22,48,38,0.12)] bg-[#F3EFE7] p-8 text-sm text-[#5C605D]">
            Guest registration records are restricted to reception staff and administrators.
          </div>
        ))}

      {/* TAB: ENGINE 02 MENU ITEMS */}
      {activeTab === 'items' && (
        <div className="mt-8 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-2xl font-medium text-[#163026]">Menu Items</h2>
              <p className="text-xs text-[#5C605D]">
                Only published items appear in the public menu catalogue.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                setEditingItem({
                  name: '',
                  sku: '',
                  departmentId: departments[0]?.departmentId || 'DEPT-FOOD',
                  categoryId:
                    categories.find(
                      (c) => c.departmentId === (departments[0]?.departmentId || 'DEPT-FOOD')
                    )?.categoryId || '',
                  description: '',
                  price: 0,
                  currency: config?.defaultCurrency || 'NGN',
                  imageUrl: '',
                  altText: '',
                  publicationState: 'unpublished',
                  displayOrder: items.length + 1,
                })
              }
              className="inline-flex min-h-[42px] items-center gap-2 bg-[#163026] px-5 text-xs font-medium text-[#FAF8F4] hover:bg-[#214436]"
            >
              <Plus className="h-4 w-4" />
              Add Menu Item
            </button>
          </div>

          {items.length === 0 ? (
            <div className="border border-[rgba(22,48,38,0.12)] bg-[#F3EFE7] p-10 text-center">
              <p className="font-display text-2xl text-[#163026]">No menu items added yet</p>
              <p className="mt-2 text-sm text-[#5C605D]">
                Add owner-approved dishes and beverages with verified NGN prices and photography.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto border border-[rgba(22,48,38,0.12)]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[rgba(22,48,38,0.12)] bg-[#F3EFE7] text-[#163026]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Item</th>
                    <th className="px-4 py-3 font-medium">Department</th>
                    <th className="px-4 py-3 font-medium">Price</th>
                    <th className="px-4 py-3 font-medium">State</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[rgba(22,48,38,0.08)]">
                  {items.map((item) => {
                    const dept = departments.find((d) => d.departmentId === item.departmentId);
                    const cat = categories.find((c) => c.categoryId === item.categoryId);
                    return (
                      <tr key={item.itemId}>
                        <td className="px-4 py-3">
                          <p className="font-medium text-[#163026]">{item.name}</p>
                          <p className="text-[11px] text-[#5C605D]">
                            {cat?.name || 'Uncategorized'}
                            {item.sku ? ` · ${item.sku}` : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-[#5C605D]">{dept?.code || item.departmentId}</td>
                        <td className="px-4 py-3 font-medium text-[#163026] tabular-nums">
                          {formatNgnPrice(item.price, item.currency)}
                        </td>
                        <td className="px-4 py-3">{PUB_STATE_LABELS[item.publicationState]}</td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingItem({ ...item })}
                              className="border border-[rgba(22,48,38,0.2)] px-3 py-1.5 text-xs text-[#163026] hover:bg-[#F3EFE7]"
                            >
                              Edit
                            </button>
                            {item.publicationState !== 'archived' && (
                              <button
                                type="button"
                                onClick={async () => {
                                  const res = await staffApi.archiveItem(item.itemId);
                                  if (res.ok) {
                                    flash('ok', `Archived "${item.name}".`);
                                    await loadAllAdminData(user.role);
                                  } else {
                                    flash('err', res.error?.message || 'Archive failed.');
                                  }
                                }}
                                className="inline-flex items-center gap-1 border border-[rgba(22,48,38,0.2)] px-2.5 py-1.5 text-xs text-[#5C605D] hover:text-[#8E2C28]"
                              >
                                <Archive className="h-3 w-3" />
                                Archive
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Menu Item Create / Edit Modal */}
          {editingItem && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F221B]/60 p-4 backdrop-blur-xs">
              <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto bg-[#FAF8F4] p-6 sm:p-8 shadow-xl">
                <h2 className="font-display text-3xl font-medium text-[#163026]">
                  {editingItem.itemId ? 'Edit Menu Item' : 'Add Menu Item'}
                </h2>
                <form
                  className="mt-6 space-y-4"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const res = editingItem.itemId
                      ? await staffApi.updateItem(editingItem.itemId, editingItem)
                      : await staffApi.createItem(editingItem);
                    if (res.ok) {
                      flash('ok', `Menu item saved (read-back verified & cache invalidated).`);
                      setEditingItem(null);
                      await loadAllAdminData(user.role);
                    } else {
                      flash('err', res.error?.message || 'Save failed.');
                    }
                  }}
                >
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label className="text-xs font-medium text-[#163026]">Item Name</label>
                      <input
                        type="text"
                        required
                        value={editingItem.name || ''}
                        onChange={(e) => setEditingItem({ ...editingItem, name: e.target.value })}
                        className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-[#163026]">SKU</label>
                      <input
                        type="text"
                        value={editingItem.sku || ''}
                        onChange={(e) => setEditingItem({ ...editingItem, sku: e.target.value })}
                        className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm font-mono"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="text-xs font-medium text-[#163026]">Department</label>
                      <select
                        value={editingItem.departmentId || ''}
                        onChange={(e) => {
                          const nextDept = e.target.value;
                          const firstCat = categories.find((c) => c.departmentId === nextDept);
                          setEditingItem({
                            ...editingItem,
                            departmentId: nextDept,
                            categoryId: firstCat?.categoryId || '',
                          });
                        }}
                        className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm"
                      >
                        {departments.map((d) => (
                          <option key={d.departmentId} value={d.departmentId}>
                            {d.name} ({d.code})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-xs font-medium text-[#163026]">Category</label>
                      <select
                        required
                        value={editingItem.categoryId || ''}
                        onChange={(e) =>
                          setEditingItem({ ...editingItem, categoryId: e.target.value })
                        }
                        className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm"
                      >
                        <option value="">Select category...</option>
                        {categories
                          .filter(
                            (c) =>
                              c.departmentId === editingItem.departmentId &&
                              c.publicationStatus !== 'archived'
                          )
                          .map((c) => (
                            <option key={c.categoryId} value={c.categoryId}>
                              {c.name}
                            </option>
                          ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-medium text-[#163026]">Description</label>
                    <textarea
                      rows={3}
                      value={editingItem.description || ''}
                      onChange={(e) =>
                        setEditingItem({ ...editingItem, description: e.target.value })
                      }
                      className="mt-1 w-full border border-[rgba(22,48,38,0.2)] bg-white p-3 text-sm"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <label className="text-xs font-medium text-[#163026]">Price (NGN)</label>
                      <input
                        type="number"
                        min={0}
                        required
                        value={editingItem.price ?? 0}
                        onChange={(e) =>
                          setEditingItem({ ...editingItem, price: Number(e.target.value) })
                        }
                        className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm tabular-nums"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="text-xs font-medium text-[#163026]">
                        Publication &amp; Availability
                      </label>
                      <select
                        value={editingItem.publicationState || 'unpublished'}
                        onChange={(e) =>
                          setEditingItem({
                            ...editingItem,
                            publicationState: e.target.value as PublicationState,
                          })
                        }
                        className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm"
                      >
                        <option value="published_available">Published &amp; Available</option>
                        <option value="published_unavailable">Published (Unavailable)</option>
                        <option value="unpublished">Unpublished</option>
                        <option value="archived">Archived</option>
                      </select>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-[#163026]">
                        Product Image URL or Upload
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-1.5 border border-[rgba(22,48,38,0.2)] px-3 py-1 text-xs font-medium text-[#163026] hover:bg-[#F3EFE7]">
                        <Upload className="h-3.5 w-3.5" />
                        Upload
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="sr-only"
                          onChange={async (e) => {
                            const f = e.target.files?.[0];
                            if (!f) return;
                            await handleUploadPhoto(f, (url) =>
                              setEditingItem((prev) => (prev ? { ...prev, imageUrl: url } : prev))
                            );
                          }}
                        />
                      </label>
                    </div>
                    <input
                      type="text"
                      value={editingItem.imageUrl || ''}
                      onChange={(e) =>
                        setEditingItem({ ...editingItem, imageUrl: e.target.value })
                      }
                      placeholder="https://... or /uploads/..."
                      className="min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs"
                    />
                  </div>

                  <div className="flex justify-end gap-3 pt-4">
                    <button
                      type="button"
                      onClick={() => setEditingItem(null)}
                      className="min-h-[42px] border border-[rgba(22,48,38,0.2)] px-5 text-xs font-medium text-[#163026]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="min-h-[42px] bg-[#163026] px-6 text-xs font-medium text-[#FAF8F4] hover:bg-[#214436]"
                    >
                      Save Item
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB: DEPARTMENTS & CATEGORIES */}
      {activeTab === 'structure' && (
        <div className="mt-8 space-y-12">
          {/* Departments */}
          <div className="space-y-4">
            <h2 className="font-display text-2xl font-medium text-[#163026]">Departments</h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {departments.map((d) => (
                <div
                  key={d.departmentId}
                  className="flex items-start justify-between gap-4 border border-[rgba(22,48,38,0.14)] bg-[#F3EFE7]/70 p-5"
                >
                  <div>
                    <p className="font-mono text-xs text-[#9A7D43]">{d.code}</p>
                    <h3 className="font-display text-2xl text-[#163026]">{d.name}</h3>
                    <p className="mt-1 text-xs text-[#5C605D]">{d.description}</p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await staffApi.updateDepartment(d.departmentId, {
                        active: !d.active,
                      });
                      if (res.ok) {
                        flash('ok', `${d.name} ${!d.active ? 'activated' : 'deactivated'}.`);
                        await loadAllAdminData(user.role);
                        onDataChanged();
                      }
                    }}
                    className="min-h-[36px] border border-[rgba(22,48,38,0.2)] bg-[#FAF8F4] px-3 text-xs font-medium text-[#163026] whitespace-nowrap shrink-0"
                  >
                    {d.active ? 'Active' : 'Inactive'}
                  </button>
                </div>
              ))}
            </div>

            <form
              className="mt-4 grid grid-cols-1 gap-3 border border-[rgba(22,48,38,0.12)] p-4 sm:grid-cols-4"
              onSubmit={async (e) => {
                e.preventDefault();
                const res = await staffApi.createDepartment(newDept);
                if (res.ok) {
                  setNewDept({ code: '', name: '', description: '' });
                  flash('ok', 'Department created.');
                  await loadAllAdminData(user.role);
                  onDataChanged();
                } else {
                  flash('err', res.error?.message || 'Failed to create department.');
                }
              }}
            >
              <input
                type="text"
                required
                placeholder="CODE (e.g. WINE)"
                value={newDept.code}
                onChange={(e) => setNewDept({ ...newDept, code: e.target.value.toUpperCase() })}
                className="min-h-[40px] border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs font-mono"
              />
              <input
                type="text"
                required
                placeholder="Display Name"
                value={newDept.name}
                onChange={(e) => setNewDept({ ...newDept, name: e.target.value })}
                className="min-h-[40px] border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs"
              />
              <input
                type="text"
                placeholder="Description"
                value={newDept.description}
                onChange={(e) => setNewDept({ ...newDept, description: e.target.value })}
                className="min-h-[40px] border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs"
              />
              <button
                type="submit"
                className="min-h-[40px] bg-[#163026] px-4 text-xs font-medium text-[#FAF8F4]"
              >
                Add Department
              </button>
            </form>
          </div>

          {/* Categories */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-2xl font-medium text-[#163026]">Categories</h2>
                <p className="text-xs text-[#5C605D]">
                  Suggested starter categories can be renamed, reordered, unpublished, or archived.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setEditingCat({
                    departmentId: departments[0]?.departmentId || 'DEPT-FOOD',
                    name: '',
                    description: '',
                    imageUrl: '',
                    publicationStatus: 'published',
                    displayOrder: categories.length + 1,
                  })
                }
                className="inline-flex min-h-[40px] items-center gap-1.5 bg-[#163026] px-4 text-xs font-medium text-[#FAF8F4]"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Category
              </button>
            </div>

            <div className="overflow-x-auto border border-[rgba(22,48,38,0.12)]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[rgba(22,48,38,0.12)] bg-[#F3EFE7] text-[#163026]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Category</th>
                    <th className="px-4 py-3 font-medium">Dept</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[rgba(22,48,38,0.08)]">
                  {categories.map((cat) => {
                    const dept = departments.find((d) => d.departmentId === cat.departmentId);
                    return (
                      <tr key={cat.categoryId}>
                        <td className="px-4 py-2.5">
                          <span className="font-medium text-[#163026]">{cat.name}</span>
                          {cat.isSuggestedTemplate && (
                            <span className="ml-2 text-[11px] text-[#9A7D43]">Template</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-[#5C605D]">{dept?.code || cat.departmentId}</td>
                        <td className="px-4 py-2.5 capitalize">{cat.publicationStatus}</td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingCat({ ...cat })}
                              className="border border-[rgba(22,48,38,0.2)] px-3 py-1 text-xs text-[#163026]"
                            >
                              Edit
                            </button>
                            {cat.publicationStatus !== 'archived' && (
                              <button
                                type="button"
                                onClick={async () => {
                                  const res = await staffApi.archiveCategory(cat.categoryId);
                                  if (res.ok) {
                                    flash('ok', `Archived "${cat.name}".`);
                                    await loadAllAdminData(user.role);
                                  }
                                }}
                                className="border border-[rgba(22,48,38,0.2)] px-3 py-1 text-xs text-[#5C605D] hover:text-[#8E2C28]"
                              >
                                Archive
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {editingCat && (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F221B]/60 p-4 backdrop-blur-xs">
                <div className="w-full max-w-md bg-[#FAF8F4] p-6 sm:p-8 shadow-xl">
                  <h3 className="font-display text-2xl text-[#163026]">
                    {editingCat.categoryId ? 'Edit Category' : 'Add Category'}
                  </h3>
                  <form
                    className="mt-5 space-y-4"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const res = editingCat.categoryId
                        ? await staffApi.updateCategory(editingCat.categoryId, editingCat)
                        : await staffApi.createCategory(editingCat);
                      if (res.ok) {
                        flash('ok', 'Category saved.');
                        setEditingCat(null);
                        await loadAllAdminData(user.role);
                      } else {
                        flash('err', res.error?.message || 'Failed to save category.');
                      }
                    }}
                  >
                    <div>
                      <label className="text-xs font-medium text-[#163026]">Name</label>
                      <input
                        type="text"
                        required
                        value={editingCat.name || ''}
                        onChange={(e) => setEditingCat({ ...editingCat, name: e.target.value })}
                        className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-[#163026]">Department</label>
                      <select
                        value={editingCat.departmentId || ''}
                        onChange={(e) =>
                          setEditingCat({ ...editingCat, departmentId: e.target.value })
                        }
                        className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm"
                      >
                        {departments.map((d) => (
                          <option key={d.departmentId} value={d.departmentId}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-xs font-medium text-[#163026]">Publication Status</label>
                      <select
                        value={editingCat.publicationStatus || 'published'}
                        onChange={(e) =>
                          setEditingCat({
                            ...editingCat,
                            publicationStatus: e.target.value as MenuCategory['publicationStatus'],
                          })
                        }
                        className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm"
                      >
                        <option value="published">Published</option>
                        <option value="unpublished">Unpublished</option>
                        <option value="archived">Archived</option>
                      </select>
                    </div>
                    <div className="flex justify-end gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => setEditingCat(null)}
                        className="min-h-[40px] border border-[rgba(22,48,38,0.2)] px-4 text-xs"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="min-h-[40px] bg-[#163026] px-5 text-xs font-medium text-[#FAF8F4]"
                      >
                        Save Category
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: SETTINGS & AUDIT LOG */}
      {activeTab === 'settings' && config && (
        <div className="mt-8 space-y-12">
          <form
            className="max-w-3xl space-y-5 border border-[rgba(22,48,38,0.12)] bg-[#F3EFE7]/60 p-6 sm:p-8"
            onSubmit={async (e) => {
              e.preventDefault();
              const res = await staffApi.updateConfig(config);
              if (res.ok && res.data) {
                setConfig(res.data);
                flash('ok', 'Business configuration saved.');
                onDataChanged();
              } else {
                flash('err', res.error?.message || 'Unable to save settings.');
              }
            }}
          >
            <h2 className="font-display text-2xl font-medium text-[#163026]">
              Tenant Hospitality Settings
            </h2>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-[#163026]">Business Name</label>
                <input
                  type="text"
                  value={config.tenantName}
                  onChange={(e) => setConfig({ ...config, tenantName: e.target.value })}
                  className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#163026]">Brand Name</label>
                <input
                  type="text"
                  value={config.brandName || 'WESTVIEW'}
                  onChange={(e) => setConfig({ ...config, brandName: e.target.value })}
                  className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#163026]">City / Region</label>
                <input
                  type="text"
                  value={config.city}
                  onChange={(e) => setConfig({ ...config, city: e.target.value })}
                  className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#163026]">Business Category</label>
                <input
                  type="text"
                  value={config.businessCategory || ''}
                  onChange={(e) => setConfig({ ...config, businessCategory: e.target.value })}
                  className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-[#163026]">Hero Headline</label>
              <input
                type="text"
                value={config.heroHeadline}
                onChange={(e) => setConfig({ ...config, heroHeadline: e.target.value })}
                className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-[#163026]">Hero Supporting Text</label>
              <textarea
                rows={2}
                value={config.heroSubheadline}
                onChange={(e) => setConfig({ ...config, heroSubheadline: e.target.value })}
                className="mt-1 w-full border border-[rgba(22,48,38,0.2)] bg-white p-3 text-sm"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-[#163026]">
                  Hero Image (URL or Upload)
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5 border border-[rgba(22,48,38,0.2)] px-3 py-1 text-xs font-medium text-[#163026] hover:bg-white">
                  <Upload className="h-3.5 w-3.5" />
                  Upload
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      await handleUploadPhoto(f, (url) =>
                        setConfig((prev) => (prev ? { ...prev, heroImageUrl: url } : prev))
                      );
                    }}
                  />
                </label>
              </div>
              <input
                type="text"
                value={config.heroImageUrl}
                onChange={(e) => setConfig({ ...config, heroImageUrl: e.target.value })}
                placeholder="https://... or /uploads/..."
                className="min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-xs"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-[#163026]">Street Address</label>
                <input
                  type="text"
                  value={config.streetAddress}
                  onChange={(e) => setConfig({ ...config, streetAddress: e.target.value })}
                  className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#163026]">Operating Hours</label>
                <input
                  type="text"
                  value={config.operatingHours}
                  onChange={(e) => setConfig({ ...config, operatingHours: e.target.value })}
                  className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#163026]">Telephone</label>
                <input
                  type="text"
                  value={config.telephone}
                  onChange={(e) => setConfig({ ...config, telephone: e.target.value })}
                  className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#163026]">WhatsApp Number</label>
                <input
                  type="text"
                  value={config.whatsappNumber}
                  onChange={(e) => setConfig({ ...config, whatsappNumber: e.target.value })}
                  className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#163026]">Email Address</label>
                <input
                  type="email"
                  value={config.email || ''}
                  onChange={(e) => setConfig({ ...config, email: e.target.value })}
                  className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#163026]">Website URL</label>
                <input
                  type="url"
                  value={config.websiteUrl || ''}
                  onChange={(e) => setConfig({ ...config, websiteUrl: e.target.value })}
                  placeholder="https://..."
                  className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#163026]">Business Registration No.</label>
                <input
                  type="text"
                  value={config.registrationNumber || ''}
                  onChange={(e) => setConfig({ ...config, registrationNumber: e.target.value })}
                  className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm font-mono"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-[#163026]">ID Data Retention (Days)</label>
                <input
                  type="number"
                  min={30}
                  max={3650}
                  value={config.dataRetentionDays ?? 365}
                  onChange={(e) =>
                    setConfig({ ...config, dataRetentionDays: Number(e.target.value) })
                  }
                  className="mt-1 min-h-[42px] w-full border border-[rgba(22,48,38,0.2)] bg-white px-3 text-sm tabular-nums"
                />
              </div>
            </div>

            {user.role === 'super_admin' && (
              <div className="pt-2">
                <button
                  type="submit"
                  className="min-h-[44px] bg-[#163026] px-6 text-xs font-medium text-[#FAF8F4] hover:bg-[#214436]"
                >
                  Save Settings
                </button>
              </div>
            )}
          </form>

          {user.role === 'super_admin' && (
            <div>
              <h2 className="font-display text-2xl font-medium text-[#163026]">Audit Log</h2>
              {auditLogs.length === 0 ? (
                <p className="mt-3 text-sm text-[#5C605D]">No administrative mutations logged yet.</p>
              ) : (
                <div className="mt-4 overflow-x-auto border border-[rgba(22,48,38,0.12)]">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[rgba(22,48,38,0.12)] bg-[#F3EFE7] text-[#163026]">
                      <tr>
                        <th className="px-4 py-3 font-medium">Timestamp</th>
                        <th className="px-4 py-3 font-medium">Actor</th>
                        <th className="px-4 py-3 font-medium">Action</th>
                        <th className="px-4 py-3 font-medium">Summary</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[rgba(22,48,38,0.08)]">
                      {auditLogs.slice(0, 40).map((log) => (
                        <tr key={log.auditId}>
                          <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[#5C605D] tabular-nums">
                            {new Date(log.timestamp).toLocaleString()}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-[#163026]">
                            {log.actorEmail}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[#9A7D43]">
                            {log.action}
                          </td>
                          <td className="px-4 py-2.5 text-[#5C605D]">{log.summary}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
