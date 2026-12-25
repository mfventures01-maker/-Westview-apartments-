import { Menu, X } from 'lucide-react';
import React, { useState } from 'react';

interface HeaderProps {
  currentPath: string;
  activeApartmentContext: { qrId: string; name: string } | null;
  onNavigate: (path: string) => void;
}

/**
 * Top Bar Contract:
 * Exactly 3 zones separated by gap-8:
 *   1. Single-line brand wordmark ("Westview")
 *   2. 5 concise single-line nav links (Home, Apartments, Food, Drinks, Contact)
 *   3. 1 primary action ("Admin")
 */
export const Header: React.FC<HeaderProps> = ({
  currentPath,
  activeApartmentContext,
  onNavigate,
}) => {
  const [mobileOpen, setMobileOpen] = useState(false);

  const aptQuery = activeApartmentContext
    ? `?apt=${encodeURIComponent(activeApartmentContext.qrId)}`
    : '';

  const navItems = [
    { label: 'Home', path: '/' },
    { label: 'Apartments', path: '/apartments' },
    { label: 'Food', path: `/menu/FOOD${aptQuery}`, match: '/menu/FOOD' },
    { label: 'Drinks', path: `/menu/DRINKS${aptQuery}`, match: '/menu/DRINKS' },
    { label: 'Register', path: `/register${aptQuery}`, match: '/register' },
  ];

  const isActive = (item: { path: string; match?: string }) => {
    const cleanCurrent = currentPath.split('?')[0];
    const target = (item.match || item.path).split('?')[0];
    if (target === '/') return cleanCurrent === '/';
    return cleanCurrent === target || cleanCurrent.startsWith(`${target}/`);
  };

  const handleLinkClick = (e: React.MouseEvent, target: string) => {
    e.preventDefault();
    setMobileOpen(false);
    onNavigate(target);
  };

  return (
    <header className="sticky top-0 z-40 border-b border-[rgba(22,48,38,0.12)] bg-[#FAF8F4]/95 pt-[env(safe-area-inset-top)] backdrop-blur-sm">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] sm:px-6 lg:px-8">
        {/* Zone 1: Single-line brand wordmark */}
        <a
          href="/"
          onClick={(e) => handleLinkClick(e, '/')}
          className="font-display text-2xl font-medium tracking-wider text-[#163026] whitespace-nowrap shrink-0"
        >
          WESTVIEW
        </a>

        {/* Zone 2: 5 concise single-line nav links */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 text-sm font-medium text-[#5C605D]"
        >
          {navItems.map((item) => {
            const active = isActive(item);
            return (
              <a
                key={item.label}
                href={item.path}
                onClick={(e) => handleLinkClick(e, item.path)}
                className={`relative py-1 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'text-[#163026] after:absolute after:bottom-0 after:left-0 after:right-0 after:h-px after:bg-[#163026]'
                    : 'hover:text-[#163026]'
                }`}
              >
                {item.label}
              </a>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action + mobile drawer trigger */}
        <div className="flex items-center gap-3 shrink-0">
          <a
            href="/admin"
            onClick={(e) => handleLinkClick(e, '/admin')}
            className="hidden md:inline-flex items-center justify-center border border-[#163026] bg-[#163026] px-4 py-2 text-xs font-medium tracking-wide text-[#FAF8F4] transition-colors hover:bg-[#214436] whitespace-nowrap shrink-0"
          >
            Admin
          </a>

          <button
            type="button"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen((prev) => !prev)}
            className="inline-flex h-11 w-11 items-center justify-center border border-[rgba(22,48,38,0.16)] text-[#163026] md:hidden"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <nav
          aria-label="Mobile navigation"
          className="border-t border-[rgba(22,48,38,0.12)] bg-[#FAF8F4] px-4 pb-5 pt-3 md:hidden"
        >
          <div className="flex flex-col">
            {navItems.map((item) => {
              const active = isActive(item);
              return (
                <a
                  key={item.label}
                  href={item.path}
                  onClick={(e) => handleLinkClick(e, item.path)}
                  className={`flex min-h-[44px] items-center border-b border-[rgba(22,48,38,0.08)] text-sm font-medium ${
                    active ? 'text-[#163026]' : 'text-[#5C605D]'
                  }`}
                >
                  {item.label}
                </a>
              );
            })}
            <a
              href="/admin"
              onClick={(e) => handleLinkClick(e, '/admin')}
              className="mt-4 flex min-h-[44px] items-center justify-center bg-[#163026] px-4 py-2.5 text-sm font-medium text-[#FAF8F4]"
            >
              Staff Admin
            </a>
          </div>
        </nav>
      )}
    </header>
  );
};
