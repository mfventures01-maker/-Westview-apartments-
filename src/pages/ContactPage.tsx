import { Mail, MapPin, MessageCircle, Phone } from 'lucide-react';
import React from 'react';
import type { AppConfig } from '../types/hoeos';

interface ContactPageProps {
  config: AppConfig | null;
}

export const ContactPage: React.FC<ContactPageProps> = ({ config }) => {
  const whatsappClean = config?.whatsappNumber?.replace(/[^0-9]/g, '') || '';

  return (
    <section className="mx-auto max-w-4xl px-4 py-12 sm:px-6 lg:px-8 lg:py-20">
      <div className="border-b border-[rgba(22,48,38,0.12)] pb-8">
        <p className="text-xs font-medium tracking-wider text-[#9A7D43]">
          Guest Services
        </p>
        <h1 className="mt-2 font-display text-4xl font-medium tracking-tight text-[#163026] sm:text-5xl">
          Contact Reception
        </h1>
        <p className="mt-3 max-w-xl text-sm leading-relaxed text-[#5C605D]">
          Reach Westview Luxury Apartments management for apartment enquiries, reception assistance, or menu questions.
        </p>
      </div>

      <div className="mt-10 grid grid-cols-1 gap-8 md:grid-cols-2">
        <div className="space-y-2 border-b border-[rgba(22,48,38,0.1)] pb-6">
          <div className="flex items-center gap-2 text-xs font-medium text-[#9A7D43]">
            <MapPin className="h-4 w-4" />
            <span>Location</span>
          </div>
          <p className="font-display text-2xl text-[#163026]">
            {config?.city || 'Sapele, Delta State, Nigeria'}
          </p>
          <p className="text-sm text-[#5C605D]">
            {config?.streetAddress || 'Street address awaiting configuration in Staff Admin.'}
          </p>
        </div>

        <div className="space-y-2 border-b border-[rgba(22,48,38,0.1)] pb-6">
          <div className="flex items-center gap-2 text-xs font-medium text-[#9A7D43]">
            <Phone className="h-4 w-4" />
            <span>Telephone</span>
          </div>
          {config?.telephone ? (
            <a
              href={`tel:${config.telephone}`}
              className="block font-display text-2xl text-[#163026] hover:underline tabular-nums"
            >
              {config.telephone}
            </a>
          ) : (
            <p className="text-sm text-[#5C605D]">
              Telephone number awaiting configuration in Staff Admin.
            </p>
          )}
        </div>

        <div className="space-y-2 border-b border-[rgba(22,48,38,0.1)] pb-6">
          <div className="flex items-center gap-2 text-xs font-medium text-[#9A7D43]">
            <MessageCircle className="h-4 w-4" />
            <span>WhatsApp</span>
          </div>
          {whatsappClean ? (
            <a
              href={`https://wa.me/${whatsappClean}`}
              target="_blank"
              rel="noreferrer"
              className="block font-display text-2xl text-[#163026] hover:underline tabular-nums"
            >
              {config?.whatsappNumber}
            </a>
          ) : (
            <p className="text-sm text-[#5C605D]">
              WhatsApp number awaiting configuration in Staff Admin.
            </p>
          )}
        </div>

        <div className="space-y-2 border-b border-[rgba(22,48,38,0.1)] pb-6">
          <div className="flex items-center gap-2 text-xs font-medium text-[#9A7D43]">
            <Mail className="h-4 w-4" />
            <span>Email &amp; Hours</span>
          </div>
          {config?.email ? (
            <a
              href={`mailto:${config.email}`}
              className="block text-base font-medium text-[#163026] hover:underline"
            >
              {config.email}
            </a>
          ) : (
            <p className="text-sm text-[#5C605D]">Email awaiting configuration.</p>
          )}
          <p className="text-sm text-[#5C605D]">
            Hours: {config?.operatingHours || 'Awaiting reception schedule.'}
          </p>
        </div>
      </div>
    </section>
  );
};
