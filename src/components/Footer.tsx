import React from 'react';
import type { AppConfig } from '../types/hoeos';

interface FooterProps {
  config: AppConfig | null;
  onNavigate: (path: string) => void;
}

export const Footer: React.FC<FooterProps> = ({ config, onNavigate }) => {
  const handleNav = (e: React.MouseEvent, path: string) => {
    e.preventDefault();
    onNavigate(path);
  };

  return (
    <footer className="border-t border-[rgba(22,48,38,0.12)] bg-[#F3EFE7] text-[#1D211F]">
      <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-12">
          <div className="md:col-span-5 space-y-2.5">
            <p className="font-display text-2xl font-medium tracking-wide text-[#163026]">
              {config?.tenantName || 'WESTVIEW LUXURY APARTMENTS'}
            </p>
            <p className="text-xs font-medium tracking-wide text-[#9A7D43]">
              {config?.businessCategory || 'Luxury Apartments and Hospitality'}
            </p>
            <p className="max-w-sm text-sm leading-relaxed text-[#5C605D]">
              {config?.city || 'Sapele, Delta State, Nigeria'}
            </p>
            {config?.streetAddress && (
              <p className="max-w-sm text-sm leading-relaxed text-[#5C605D]">
                {config.streetAddress}
              </p>
            )}
            {config?.registrationNumber && (
              <p className="text-xs text-[#5C605D]">
                Reg. No: <span className="font-mono">{config.registrationNumber}</span>
              </p>
            )}
          </div>

          <div className="md:col-span-3 space-y-3">
            <h3 className="font-sans text-xs font-semibold tracking-wider text-[#163026]">
              Explore
            </h3>
            <ul className="space-y-2.5 text-sm text-[#5C605D]">
              <li>
                <a href="/" onClick={(e) => handleNav(e, '/')} className="hover:text-[#163026]">
                  Home
                </a>
              </li>
              <li>
                <a
                  href="/apartments"
                  onClick={(e) => handleNav(e, '/apartments')}
                  className="hover:text-[#163026]"
                >
                  Apartments
                </a>
              </li>
              <li>
                <a
                  href="/register"
                  onClick={(e) => handleNav(e, '/register')}
                  className="hover:text-[#163026]"
                >
                  Guest Registration
                </a>
              </li>
              <li>
                <a
                  href="/menu/FOOD"
                  onClick={(e) => handleNav(e, '/menu/FOOD')}
                  className="hover:text-[#163026]"
                >
                  Food Menu
                </a>
              </li>
              <li>
                <a
                  href="/menu/DRINKS"
                  onClick={(e) => handleNav(e, '/menu/DRINKS')}
                  className="hover:text-[#163026]"
                >
                  Drinks Menu
                </a>
              </li>
              <li>
                <a
                  href="/contact"
                  onClick={(e) => handleNav(e, '/contact')}
                  className="hover:text-[#163026]"
                >
                  Contact Reception
                </a>
              </li>
            </ul>
          </div>

          <div className="md:col-span-4 space-y-3">
            <h3 className="font-sans text-xs font-semibold tracking-wider text-[#163026]">
              Reception & Hours
            </h3>
            <div className="space-y-2 text-sm text-[#5C605D]">
              <p>
                Telephone:{' '}
                {config?.telephone ? (
                  <a
                    href={`tel:${config.telephone}`}
                    className="text-[#163026] underline-offset-4 hover:underline tabular-nums"
                  >
                    {config.telephone}
                  </a>
                ) : (
                  <span className="text-[#5C605D]">Not yet configured</span>
                )}
              </p>
              <p>
                WhatsApp:{' '}
                {config?.whatsappNumber ? (
                  <a
                    href={`https://wa.me/${config.whatsappNumber.replace(/[^0-9]/g, '')}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#163026] underline-offset-4 hover:underline tabular-nums"
                  >
                    {config.whatsappNumber}
                  </a>
                ) : (
                  <span className="text-[#5C605D]">Not yet configured</span>
                )}
              </p>
              <p>
                Hours:{' '}
                <span>{config?.operatingHours || 'Awaiting reception schedule'}</span>
              </p>
              {(config?.instagramUrl || config?.facebookUrl || config?.xUrl) && (
                <div className="flex flex-wrap items-center gap-4 pt-2 text-xs text-[#163026]">
                  {config.instagramUrl && (
                    <a href={config.instagramUrl} target="_blank" rel="noreferrer" className="hover:underline">
                      Instagram
                    </a>
                  )}
                  {config.facebookUrl && (
                    <a href={config.facebookUrl} target="_blank" rel="noreferrer" className="hover:underline">
                      Facebook
                    </a>
                  )}
                  {config.xUrl && (
                    <a href={config.xUrl} target="_blank" rel="noreferrer" className="hover:underline">
                      X
                    </a>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="mt-12 flex flex-col gap-2 border-t border-[rgba(22,48,38,0.1)] pt-6 text-xs text-[#5C605D] sm:flex-row sm:items-center sm:justify-between">
          <p>
            © {new Date().getFullYear()} {config?.tenantName || 'Westview Luxury Apartments'}. All rights reserved.
          </p>
          <p>
            <a href="/admin" onClick={(e) => handleNav(e, '/admin')} className="hover:text-[#163026]">
              Staff Administration
            </a>
          </p>
        </div>
      </div>
    </footer>
  );
};
