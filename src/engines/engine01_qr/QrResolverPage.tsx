import { AlertCircle, ArrowRight } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { publicApi } from '../../services/api';
import type { QrResolutionResult } from '../../types/hoeos';
import { ApartmentDetailPage } from './ApartmentDetailPage';

interface QrResolverPageProps {
  rawToken: string;
  onResolved: (context: { qrId: string; name: string }) => void;
  onNavigate: (path: string) => void;
}

/**
 * Engine 01: /q/{token} Public QR Resolver
 * - Never relies on hardcoded frontend token maps.
 * - Always resolves via backend Engine 01 endpoint (cache bypassed).
 * - Never silently redirects invalid, malformed, lowercase, or revoked QR tokens.
 */
export const QrResolverPage: React.FC<QrResolverPageProps> = ({
  rawToken,
  onResolved,
  onNavigate,
}) => {
  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState<QrResolutionResult | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setResult(null);
    setErrorCode(null);
    setErrorMessage(null);

    publicApi
      .resolveQrToken(rawToken)
      .then((res) => {
        if (!active) return;
        if (res.ok && res.data) {
          setResult(res.data);
          onResolved({
            qrId: res.data.apartment.qrId,
            name: res.data.apartment.name,
          });
        } else {
          setErrorCode(res.error?.code || 'NOT_FOUND');
          setErrorMessage(
            res.error?.message ||
              'This QR code could not be matched to an active apartment destination.'
          );
        }
      })
      .catch(() => {
        if (!active) return;
        setErrorCode('NETWORK_ERROR');
        setErrorMessage('Unable to reach the QR resolution service. Please try again.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [rawToken, onResolved]);

  if (loading) {
    return (
      <div className="mx-auto flex min-h-[60vh] max-w-2xl flex-col items-center justify-center px-4 py-20 text-center">
        <p className="font-display text-3xl text-[#163026]">Locating your residence</p>
        <p className="mt-3 text-sm text-[#5C605D]">
          Verifying your apartment QR destination with Westview reception.
        </p>
      </div>
    );
  }

  if (result) {
    return (
      <ApartmentDetailPage
        apartment={result.apartment}
        isFromQrScan={true}
        onNavigate={onNavigate}
      />
    );
  }

  return (
    <section className="mx-auto max-w-2xl px-4 py-20 sm:px-6 lg:py-28">
      <div className="border border-[rgba(22,48,38,0.16)] bg-[#F3EFE7] p-8 sm:p-12">
        <div className="flex items-center gap-3 text-[#8E2C28]">
          <AlertCircle className="h-5 w-5 shrink-0" />
          <span className="font-mono text-xs font-medium tracking-wider">
            {errorCode || 'QR_INVALID'}
          </span>
        </div>

        <h1 className="mt-4 font-display text-3xl font-medium text-[#163026] sm:text-4xl">
          Apartment QR Code Not Recognized
        </h1>

        <p className="mt-4 text-sm leading-relaxed text-[#5C605D]">{errorMessage}</p>

        <p className="mt-3 text-xs text-[#5C605D]">
          For your security, invalid or revoked QR codes are never redirected to another apartment.
        </p>

        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <button
            type="button"
            onClick={() => onNavigate('/apartments')}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 bg-[#163026] px-6 py-2.5 text-sm font-medium text-[#FAF8F4] hover:bg-[#214436]"
          >
            <span>Explore Apartments</span>
            <ArrowRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/contact')}
            className="inline-flex min-h-[44px] items-center justify-center border border-[rgba(22,48,38,0.24)] px-6 py-2.5 text-sm font-medium text-[#163026] hover:bg-[#FAF8F4]"
          >
            Contact Reception
          </button>
        </div>
      </div>
    </section>
  );
};
