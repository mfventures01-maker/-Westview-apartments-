/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { ApartmentDetailPage } from './engines/engine01_qr/ApartmentDetailPage';
import { QrResolverPage } from './engines/engine01_qr/QrResolverPage';
import { MenuCataloguePage } from './engines/engine02_menu/MenuCataloguePage';
import { AdminPortal } from './pages/AdminPortal';
import { ApartmentsPage } from './pages/ApartmentsPage';
import { ContactPage } from './pages/ContactPage';
import { GuestRegistrationPage } from './pages/GuestRegistrationPage';
import { HomePage } from './pages/HomePage';
import { WestviewV6Dashboard } from './pages/WestviewV6Dashboard';
import { publicApi } from './services/api';
import type { AppConfig, MenuDepartment, PublicApartmentView } from './types/hoeos';

function getCurrentFullPath(): string {
  return `${window.location.pathname}${window.location.search}`;
}

export default function App() {
  const [fullPath, setFullPath] = useState<string>(getCurrentFullPath);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [apartments, setApartments] = useState<PublicApartmentView[]>([]);
  const [departments, setDepartments] = useState<MenuDepartment[]>([]);
  const [activeApartmentContext, setActiveApartmentContext] = useState<{
    qrId: string;
    name: string;
    fromQr?: boolean;
  } | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  const loadPublicData = useCallback(async () => {
    try {
      const [cfgRes, aptRes, deptRes] = await Promise.all([
        publicApi.getConfig(),
        publicApi.getApartments(),
        publicApi.getDepartments(),
      ]);
      if (cfgRes.ok && cfgRes.data) setConfig(cfgRes.data);
      if (aptRes.ok && aptRes.data) setApartments(aptRes.data);
      if (deptRes.ok && deptRes.data) setDepartments(deptRes.data);
      setBootError(null);
    } catch {
      setBootError('Unable to load Westview hospitality data. Please refresh.');
    }
  }, []);

  useEffect(() => {
    void loadPublicData();
  }, [loadPublicData]);

  useEffect(() => {
    const onPopState = () => {
      setFullPath(getCurrentFullPath());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((nextPath: string) => {
    if (nextPath !== getCurrentFullPath()) {
      window.history.pushState({}, '', nextPath);
      setFullPath(nextPath);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  // Extract pathname & query params cleanly
  const [pathname, searchStr] = fullPath.split('?');
  const searchParams = new URLSearchParams(searchStr || '');
  const aptParam = searchParams.get('apt');

  // Sync apartment context if ?apt=WV-QR-XXX is present in URL
  useEffect(() => {
    if (aptParam && apartments.length > 0) {
      const matched = apartments.find(
        (a) => a.qrId.toUpperCase() === aptParam.toUpperCase()
      );
      if (matched) {
        setActiveApartmentContext((prev) => ({
          qrId: matched.qrId,
          name: matched.name,
          fromQr: prev?.qrId === matched.qrId ? prev.fromQr : false,
        }));
      }
    }
  }, [aptParam, apartments]);

  const handleQrResolved = useCallback((ctx: { qrId: string; name: string }) => {
    setActiveApartmentContext({ ...ctx, fromQr: true });
  }, []);

  const renderRoute = () => {
    // Engine 01: /q/{token} exact route (preserve raw token including whitespace/case!)
    if (pathname === '/q' || pathname === '/q/') {
      return (
        <QrResolverPage
          rawToken=""
          onResolved={handleQrResolved}
          onNavigate={navigate}
        />
      );
    }
    if (pathname.startsWith('/q/')) {
      const encodedSegment = pathname.slice(3);
      let decoded = encodedSegment;
      try {
        decoded = decodeURIComponent(encodedSegment);
      } catch {
        decoded = encodedSegment;
      }
      return (
        <QrResolverPage
          rawToken={decoded}
          onResolved={handleQrResolved}
          onNavigate={navigate}
        />
      );
    }

    // Engine 01: /apartments/:qrId
    if (pathname.startsWith('/apartments/')) {
      const qrId = decodeURIComponent(pathname.slice('/apartments/'.length));
      const matched = apartments.find((a) => a.qrId.toUpperCase() === qrId.toUpperCase());
      if (!matched) {
        return (
          <section className="mx-auto max-w-xl px-4 py-20 text-center">
            <h1 className="font-display text-3xl text-[#163026]">Apartment Not Found</h1>
            <p className="mt-3 text-sm text-[#5C605D]">
              We could not locate the requested apartment destination.
            </p>
            <button
              type="button"
              onClick={() => navigate('/apartments')}
              className="mt-6 min-h-[44px] bg-[#163026] px-6 text-sm font-medium text-[#FAF8F4]"
            >
              View All Apartments
            </button>
          </section>
        );
      }
      return <ApartmentDetailPage apartment={matched} onNavigate={navigate} />;
    }

    if (pathname === '/apartments') {
      return <ApartmentsPage apartments={apartments} onNavigate={navigate} />;
    }

    // Westview Digital Guest Registration
    if (pathname === '/register' || pathname === '/register/') {
      return (
        <GuestRegistrationPage
          config={config}
          apartments={apartments}
          activeApartmentContext={activeApartmentContext}
          onNavigate={navigate}
        />
      );
    }

    // Engine 02: /menu and /menu/:departmentCode
    if (pathname === '/menu' || pathname === '/menu/') {
      const defaultDept = departments[0]?.code || 'FOOD';
      return (
        <MenuCataloguePage
          departmentCode={defaultDept}
          departments={departments}
          activeApartmentContext={activeApartmentContext}
          onNavigate={navigate}
        />
      );
    }
    if (pathname.startsWith('/menu/')) {
      const deptCode = decodeURIComponent(pathname.slice('/menu/'.length)).toUpperCase();
      return (
        <MenuCataloguePage
          departmentCode={deptCode}
          departments={departments}
          activeApartmentContext={activeApartmentContext}
          onNavigate={navigate}
        />
      );
    }

    if (pathname === '/contact') {
      return <ContactPage config={config} />;
    }

    if (pathname === '/admin') {
      return (
        <AdminPortal
          onNavigate={navigate}
          onDataChanged={() => void loadPublicData()}
        />
      );
    }

    if (pathname === '/v6-console' || pathname === '/v6-console/') {
      return <WestviewV6Dashboard onNavigate={navigate} />;
    }

    return (
      <HomePage
        config={config}
        apartments={apartments}
        departments={departments}
        activeApartmentContext={activeApartmentContext}
        onNavigate={navigate}
      />
    );
  };

  const isCorridorHome = pathname === '/' || pathname === '';

  return (
    <div className="flex min-h-screen flex-col bg-[#FAF8F4] text-[#1D211F]">
      <Header
        currentPath={fullPath}
        activeApartmentContext={activeApartmentContext}
        onNavigate={navigate}
      />

      {bootError && (
        <div className="border-b border-[#8E2C28]/25 bg-[#F9F1F0] px-4 py-2 text-center text-xs text-[#8E2C28]">
          {bootError}
        </div>
      )}

      <main className="flex-1">{renderRoute()}</main>

      {!isCorridorHome && <Footer config={config} onNavigate={navigate} />}
    </div>
  );
}
