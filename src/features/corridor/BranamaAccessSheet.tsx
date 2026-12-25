import { ArrowRight, X } from 'lucide-react';
import React from 'react';
import type { CorridorDoorSlot, CorridorZoneId } from './types';

interface BranamaAccessSheetProps {
  open: boolean;
  doors: CorridorDoorSlot[];
  activeApartmentContext: { qrId: string; name: string } | null;
  onClose: () => void;
  onJumpToZone: (zone: CorridorZoneId) => void;
  onNavigate: (path: string) => void;
}

/**
 * Persistent Branama AI guest concierge access point (UI shell only).
 * - Makes zero LLM API calls and presents zero fabricated responses.
 * - Provides direct, touch-friendly hospitality navigation to the five
 *   residences, Food & Drinks menus, guest registration, and contact page.
 */
export const BranamaAccessSheet: React.FC<BranamaAccessSheetProps> = ({
  open,
  doors,
  activeApartmentContext,
  onClose,
  onJumpToZone,
  onNavigate,
}) => {
  if (!open) return null;

  const aptQuery = activeApartmentContext
    ? `?apt=${encodeURIComponent(activeApartmentContext.qrId)}`
    : '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-end bg-[#0F221B]/45 sm:items-center sm:justify-end sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="branama-sheet-title"
      onClick={onClose}
    >
      <div
        className="max-h-[90dvh] w-full max-w-md overflow-y-auto overscroll-contain border border-[rgba(22,48,38,0.18)] bg-[#FAF8F4] pb-[max(1rem,env(safe-area-inset-bottom))] text-[#1D211F] shadow-xl sm:max-h-[88dvh] sm:pb-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-[rgba(22,48,38,0.12)] bg-[#FAF8F4] px-5 py-4 sm:px-6 sm:py-5">
          <div>
            <p className="text-xs font-medium tracking-wider text-[#9A7D43]">
              Guest Access Point
            </p>
            <h2
              id="branama-sheet-title"
              className="mt-1 font-display text-2xl font-medium text-[#163026]"
            >
              Branama AI
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Branama AI access panel"
            className="inline-flex h-11 w-11 items-center justify-center border border-[rgba(22,48,38,0.16)] text-[#163026] hover:bg-[#F3EFE7]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-6 p-5 sm:p-6">
          <p className="text-sm leading-relaxed text-[#5C605D]">
            Conversational concierge integration for Westview Luxury Apartments is reserved at this access point for a future release. Use the direct shortcuts below to move through the property.
          </p>

          <div>
            <p className="mb-2.5 text-xs font-medium text-[#9A7D43]">
              Corridor Destinations
            </p>
            <div className="grid grid-cols-3 gap-2">
              {([
                { id: 'foyer', label: 'Foyer' },
                { id: 'gallery', label: 'Gallery' },
                { id: 'residences', label: 'Doors' },
              ] as const).map((z) => (
                <button
                  key={z.id}
                  type="button"
                  onClick={() => {
                    onJumpToZone(z.id);
                    onClose();
                  }}
                  className="min-h-[44px] border border-[rgba(22,48,38,0.18)] bg-[#F3EFE7] px-3 text-xs font-medium text-[#163026] hover:border-[#163026]"
                >
                  {z.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="mb-2.5 text-xs font-medium text-[#9A7D43]">
              Hospitality Services
            </p>
            <div className="divide-y divide-[rgba(22,48,38,0.1)] border border-[rgba(22,48,38,0.14)]">
              {[
                { label: 'Food Menu', path: `/menu/FOOD${aptQuery}` },
                { label: 'Drinks Menu', path: `/menu/DRINKS${aptQuery}` },
                { label: 'Guest Registration', path: `/register${aptQuery}` },
                { label: 'Contact Westview', path: '/contact' },
              ].map((link) => (
                <button
                  key={link.path}
                  type="button"
                  onClick={() => {
                    onClose();
                    onNavigate(link.path);
                  }}
                  className="flex min-h-[46px] w-full items-center justify-between px-4 text-left text-sm font-medium text-[#163026] hover:bg-[#F3EFE7]"
                >
                  <span>{link.label}</span>
                  <ArrowRight className="h-4 w-4 text-[#9A7D43]" />
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="mb-2.5 text-xs font-medium text-[#9A7D43]">
              Five Residences
            </p>
            <div className="divide-y divide-[rgba(22,48,38,0.1)] border border-[rgba(22,48,38,0.14)]">
              {doors.map((door) => (
                <button
                  key={door.id}
                  type="button"
                  onClick={() => {
                    onClose();
                    onNavigate(door.routePath);
                  }}
                  className="flex min-h-[46px] w-full items-center justify-between px-4 text-left hover:bg-[#F3EFE7]"
                >
                  <span className="text-sm font-medium text-[#163026]">
                    {door.title}
                  </span>
                  <span className="font-mono text-xs text-[#5C605D] tabular-nums">
                    {door.qrId}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
