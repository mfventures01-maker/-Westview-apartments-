import { ArrowRight } from 'lucide-react';
import React from 'react';
import { MediaFrame } from '../components/MediaFrame';
import { formatNgnPrice } from '../services/api';
import type { PublicApartmentView } from '../types/hoeos';

interface ApartmentsPageProps {
  apartments: PublicApartmentView[];
  onNavigate: (path: string) => void;
}

export const ApartmentsPage: React.FC<ApartmentsPageProps> = ({
  apartments,
  onNavigate,
}) => {
  return (
    <section className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
      <div className="border-b border-[rgba(22,48,38,0.12)] pb-8">
        <p className="text-xs font-medium tracking-wider text-[#9A7D43]">
          Westview Residences
        </p>
        <h1 className="mt-2 font-display text-4xl font-medium tracking-tight text-[#163026] sm:text-5xl">
          Apartments
        </h1>
        <p className="mt-3 max-w-xl text-sm leading-relaxed text-[#5C605D]">
          Five independently configured apartment destinations, each mapped to a dedicated in-suite QR code.
        </p>
      </div>

      {apartments.length === 0 ? (
        <div className="mt-12 border border-[rgba(22,48,38,0.12)] bg-[#F3EFE7] p-10 text-center">
          <p className="font-display text-2xl text-[#163026]">No active apartments available</p>
          <p className="mt-2 text-sm text-[#5C605D]">
            Please check back shortly or contact Westview reception.
          </p>
        </div>
      ) : (
        <div className="mt-10 space-y-12">
          {apartments.map((apt) => (
            <article
              key={apt.qrId}
              className="grid grid-cols-1 gap-8 border-b border-[rgba(22,48,38,0.12)] pb-12 lg:grid-cols-12 lg:items-center"
            >
              <div className="lg:col-span-5">
                <button
                  type="button"
                  onClick={() => onNavigate(`/apartments/${encodeURIComponent(apt.qrId)}`)}
                  className="block w-full text-left"
                >
                  <MediaFrame
                    src={apt.photos[0]?.url}
                    alt={apt.photos[0]?.altText || apt.name}
                    aspectClass="aspect-[4/3]"
                    fallbackLabel={apt.name}
                    fallbackSublabel={`Residence ${apt.number}`}
                  />
                </button>
              </div>

              <div className="space-y-4 lg:col-span-7 lg:pl-4">
                <p className="text-xs text-[#5C605D]">
                  <span className="font-mono tabular-nums">{apt.qrId}</span>
                  <span className="mx-2" aria-hidden="true">
                    ·
                  </span>
                  <span>{apt.category || 'Private Residence'}</span>
                  {apt.bedrooms !== null && (
                    <>
                      <span className="mx-2" aria-hidden="true">
                        ·
                      </span>
                      <span className="tabular-nums">
                        {apt.bedrooms} {apt.bedrooms === 1 ? 'Bedroom' : 'Bedrooms'}
                      </span>
                    </>
                  )}
                  {apt.maxOccupancy !== null && (
                    <>
                      <span className="mx-2" aria-hidden="true">
                        ·
                      </span>
                      <span className="tabular-nums">Up to {apt.maxOccupancy} guests</span>
                    </>
                  )}
                </p>

                <h2 className="font-display text-3xl font-medium text-[#163026]">
                  {apt.name}
                </h2>

                <p className="max-w-xl text-sm leading-relaxed text-[#5C605D]">
                  {apt.description ||
                    'Full suite description, photographs, amenities, and nightly rate are managed through Westview Staff Administration.'}
                </p>

                <div className="flex flex-wrap items-center gap-6 pt-2">
                  <span className="text-sm font-medium text-[#163026] tabular-nums">
                    {formatNgnPrice(apt.nightlyPrice, apt.currency)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate(`/apartments/${encodeURIComponent(apt.qrId)}`)}
                    className="inline-flex min-h-[44px] items-center gap-2 bg-[#163026] px-5 py-2.5 text-sm font-medium text-[#FAF8F4] hover:bg-[#214436]"
                  >
                    <span>Explore Suite</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
};
