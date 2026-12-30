import { ArrowLeft, ArrowRight, BedDouble, MessageCircle, Phone, Users } from 'lucide-react';
import React, { useState } from 'react';
import { MediaFrame } from '../../components/MediaFrame';
import { formatNgnPrice } from '../../services/api';
import type { PublicApartmentView } from '../../types/hoeos';

interface ApartmentDetailPageProps {
  apartment: PublicApartmentView;
  isFromQrScan?: boolean;
  onNavigate: (path: string) => void;
}

const PHOTO_GROUP_LABELS: Record<string, string> = {
  main: 'Overview',
  bedroom: 'Bedroom',
  living_room: 'Living Room',
  bathroom: 'Bathroom',
  kitchen: 'Kitchen',
  facility: 'Facilities',
};

export const ApartmentDetailPage: React.FC<ApartmentDetailPageProps> = ({
  apartment,
  isFromQrScan = false,
  onNavigate,
}) => {
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const photos = apartment.photos || [];
  const mainPhoto = photos[activePhotoIdx] || photos[0] || null;
  const aptQuery = `?apt=${encodeURIComponent(apartment.qrId)}`;
  const whatsappMessage = [
    "Hello Westview Apartments,",
    "I am contacting you from the QR welcome page for " + apartment.name + " (Apartment " + apartment.number + ", " + apartment.qrId + ").",
    "I would like assistance with my booking and payment.",
    "Please share the confirmed amount and official payment instructions."
  ].join(" ");
  const paymentWhatsAppUrl = `https://wa.me/2347032359085?text=${encodeURIComponent(whatsappMessage)}`;

  return (
    <div className="bg-[#FAF8F4]">
      {/* Breadcrumb / Context Strip */}
      <div className="border-b border-[rgba(22,48,38,0.1)] bg-[#F3EFE7]/70">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs text-[#5C605D] sm:px-6 lg:px-8">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('/apartments')}
              className="inline-flex items-center gap-1.5 font-medium text-[#163026] hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              All Apartments
            </button>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{apartment.qrId}</span>
            {isFromQrScan && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#1D5740] font-medium">Direct QR destination</span>
              </>
            )}
          </div>

          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => onNavigate(`/menu/FOOD${aptQuery}`)}
              className="font-medium text-[#163026] hover:underline"
            >
              Food Menu
            </button>
            <button
              type="button"
              onClick={() => onNavigate(`/menu/DRINKS${aptQuery}`)}
              className="font-medium text-[#163026] hover:underline"
            >
              Drinks Menu
            </button>
          </div>
        </div>
      </div>

      {/* QR welcome: apartment identity is resolved from the verified QR token */}
      {isFromQrScan && (
        <section className="border-b border-[#163026]/10 bg-[#163026] text-[#FAF8F4]">
          <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#D5BD83]">
              Westview digital welcome
            </p>
            <h1 className="mt-2 font-display text-3xl font-medium sm:text-4xl">
              Welcome to {apartment.name}
            </h1>
            <p className="mt-2 text-sm text-[#FAF8F4]/80">
              You are connected to Apartment {apartment.number}. Your QR code has identified this residence.
              Explore your stay, browse food and drinks, or contact our team for booking and payment assistance.
            </p>
            <a
              href={paymentWhatsAppUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-5 inline-flex min-h-[48px] items-center justify-center gap-2 bg-[#D5BD83] px-5 py-3 text-sm font-semibold text-[#163026] transition-colors hover:bg-[#E5D5AE]"
            >
              <MessageCircle className="h-4 w-4" />
              Booking &amp; Payment on WhatsApp
            </a>
          </div>
        </section>
      )}

      {/* Main Split Header */}
      <section className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-start">
          {/* Gallery Column */}
          <div className="lg:col-span-7 space-y-4">
            <MediaFrame
              src={mainPhoto?.url}
              alt={mainPhoto?.altText || `${apartment.name} main view`}
              aspectClass="aspect-[4/3]"
              fallbackLabel={apartment.name}
              fallbackSublabel={
                mainPhoto?.label || 'Owner-approved apartment photographs can be added in Staff Admin.'
              }
              tone="forest"
            />

            {photos.length > 1 && (
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
                {photos.map((photo, idx) => (
                  <button
                    key={photo.id}
                    type="button"
                    onClick={() => setActivePhotoIdx(idx)}
                    className={`group text-left transition-opacity ${
                      idx === activePhotoIdx
                        ? 'ring-2 ring-[#163026] ring-offset-2 ring-offset-[#FAF8F4]'
                        : 'opacity-80 hover:opacity-100'
                    }`}
                  >
                    <MediaFrame
                      src={photo.url}
                      alt={photo.altText}
                      aspectClass="aspect-[4/3]"
                      fallbackLabel={PHOTO_GROUP_LABELS[photo.category] || 'View'}
                    />
                    <p className="mt-1.5 truncate text-[11px] text-[#5C605D]">
                      {photo.label || PHOTO_GROUP_LABELS[photo.category] || 'Photo'}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Identity & Accommodation Summary Column */}
          <div className="lg:col-span-5 space-y-8">
            <div className="space-y-3 border-b border-[rgba(22,48,38,0.12)] pb-6">
              <p className="text-xs font-medium tracking-wide text-[#9A7D43]">
                Apartment {apartment.number}
                <span className="mx-2 text-[#D9CEB8]" aria-hidden="true">
                  ·
                </span>
                {apartment.category || 'Private Residence'}
              </p>
              <h1 className="font-display text-4xl font-medium leading-[1.08] tracking-tight text-[#163026] sm:text-5xl">
                {apartment.name}
              </h1>
              <p className="pt-2 text-sm leading-relaxed text-[#5C605D]">
                {apartment.description ||
                  'Detailed residence description has not yet been published by Westview management. Please contact reception for specific suite enquiries.'}
              </p>
            </div>

            {/* Key Specifications */}
            <dl className="grid grid-cols-2 gap-x-6 gap-y-5 border-b border-[rgba(22,48,38,0.12)] pb-6 text-sm">
              <div>
                <dt className="text-xs text-[#5C605D]">Nightly rate</dt>
                <dd className="mt-1 font-medium text-[#163026] tabular-nums">
                  {formatNgnPrice(apartment.nightlyPrice, apartment.currency)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#5C605D]">Bedrooms</dt>
                <dd className="mt-1 flex items-center gap-1.5 font-medium text-[#163026] tabular-nums">
                  <BedDouble className="h-4 w-4 text-[#9A7D43]" />
                  {apartment.bedrooms !== null ? apartment.bedrooms : 'Awaiting update'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#5C605D]">Maximum occupancy</dt>
                <dd className="mt-1 flex items-center gap-1.5 font-medium text-[#163026] tabular-nums">
                  <Users className="h-4 w-4 text-[#9A7D43]" />
                  {apartment.maxOccupancy !== null
                    ? `${apartment.maxOccupancy} ${apartment.maxOccupancy === 1 ? 'guest' : 'guests'}`
                    : 'Awaiting update'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#5C605D]">Bed configuration</dt>
                <dd className="mt-1 font-medium text-[#163026]">
                  {apartment.bedConfiguration || 'Awaiting update'}
                </dd>
              </div>
            </dl>

            {/* Primary Navigation Actions (No booking/ordering/checkout per scope) */}
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => onNavigate(`/register${aptQuery}`)}
                className="flex min-h-[48px] w-full items-center justify-between bg-[#163026] px-5 py-3 text-sm font-medium text-[#FAF8F4] transition-colors hover:bg-[#214436]"
              >
                <span>Complete Guest Registration</span>
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate(`/menu/FOOD${aptQuery}`)}
                className="flex min-h-[48px] w-full items-center justify-between border border-[#163026] bg-transparent px-5 py-3 text-sm font-medium text-[#163026] transition-colors hover:bg-[#F3EFE7]"
              >
                <span>Browse Food &amp; Drinks Menu</span>
                <ArrowRight className="h-4 w-4" />
              </button>
              <a
                href={paymentWhatsAppUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-[48px] w-full items-center justify-between border border-[#1D7A4B] bg-[#EAF5EE] px-5 py-3 text-sm font-semibold text-[#145C37] transition-colors hover:bg-[#DCEFE2]"
              >
                <span>Booking &amp; Payment Assistance via WhatsApp</span>
                <MessageCircle className="h-4 w-4" />
              </a>
              <button
                type="button"
                onClick={() => onNavigate('/contact')}
                className="flex min-h-[48px] w-full items-center justify-between border border-[rgba(22,48,38,0.24)] bg-transparent px-5 py-3 text-sm font-medium text-[#163026] transition-colors hover:bg-[#F3EFE7]"
              >
                <span>Contact Reception</span>
                <Phone className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Detailed Amenities, Facilities & House Rules */}
        <div className="mt-16 grid grid-cols-1 gap-10 border-t border-[rgba(22,48,38,0.12)] pt-12 md:grid-cols-3">
          <div className="space-y-4">
            <h2 className="font-display text-2xl font-medium text-[#163026]">Amenities</h2>
            {apartment.amenities.length > 0 ? (
              <ul className="space-y-2.5 text-sm text-[#5C605D]">
                {apartment.amenities.map((item) => (
                  <li key={item} className="border-b border-[rgba(22,48,38,0.07)] pb-2">
                    {item}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-[#5C605D]">
                Amenity details will appear here once configured by management.
              </p>
            )}
          </div>

          <div className="space-y-4">
            <h2 className="font-display text-2xl font-medium text-[#163026]">Facilities</h2>
            {apartment.facilities.length > 0 ? (
              <ul className="space-y-2.5 text-sm text-[#5C605D]">
                {apartment.facilities.map((item) => (
                  <li key={item} className="border-b border-[rgba(22,48,38,0.07)] pb-2">
                    {item}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-[#5C605D]">
                Property facility details will appear here once configured by management.
              </p>
            )}
          </div>

          <div className="space-y-4">
            <h2 className="font-display text-2xl font-medium text-[#163026]">House Rules</h2>
            {apartment.houseRules.length > 0 ? (
              <ul className="space-y-2.5 text-sm text-[#5C605D]">
                {apartment.houseRules.map((rule) => (
                  <li key={rule} className="border-b border-[rgba(22,48,38,0.07)] pb-2">
                    {rule}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-[#5C605D]">
                House rules and guest guidelines will appear here once published.
              </p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
