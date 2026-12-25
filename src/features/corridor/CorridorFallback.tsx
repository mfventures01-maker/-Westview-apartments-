import { ArrowRight, Sparkles } from 'lucide-react';
import React from 'react';
import { MediaFrame } from '../../components/MediaFrame';
import type { CorridorDoorSlot, CorridorMenuFrameSlot } from './types';

interface CorridorFallbackProps {
  reasonLabel?: string;
  menuFrames: CorridorMenuFrameSlot[];
  doors: CorridorDoorSlot[];
  onSelectFrame: (frame: CorridorMenuFrameSlot) => void;
  onSelectDoor: (door: CorridorDoorSlot) => void;
  onOpenBranama: () => void;
}

/**
 * Polished Luxury Light static architectural fallback rendered when:
 * - WebGL is unavailable or fails to initialize,
 * - A WebGL context loss occurs, or
 * - The guest switches to Accessible 2D Gallery mode.
 */
export const CorridorFallback: React.FC<CorridorFallbackProps> = ({
  reasonLabel,
  menuFrames,
  doors,
  onSelectFrame,
  onSelectDoor,
  onOpenBranama,
}) => {
  return (
    <div className="min-h-[calc(100dvh-4rem-env(safe-area-inset-top))] bg-[#FAF8F4] pb-[max(5rem,calc(env(safe-area-inset-bottom)+5rem))] text-[#1D211F]">
      <div className="mx-auto max-w-6xl py-10 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] sm:px-6 lg:px-8 lg:py-16">
        <div className="flex flex-col gap-5 border-b border-[rgba(22,48,38,0.12)] pb-8 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-2">
            <p className="text-xs font-medium tracking-wider text-[#9A7D43]">
              Westview Luxury Apartments
              <span className="mx-2 text-[#D9CEB8]" aria-hidden="true">
                ·
              </span>
              Sapele, Delta State, Nigeria
            </p>
            <h1 className="font-display text-[clamp(2.25rem,4.5vw,3.5rem)] font-medium leading-[1.08] text-[#163026]">
              Corridor Gallery &amp; Five Residences
            </h1>
            {reasonLabel && (
              <p className="text-xs text-[#5C605D]">{reasonLabel}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onOpenBranama}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 border border-[#163026] bg-[#163026] px-5 text-xs font-medium text-[#FAF8F4] transition-colors hover:bg-[#214436] whitespace-nowrap shrink-0"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Branama AI</span>
          </button>
        </div>

        {/* Zone 1: Menu Gallery */}
        <section className="pt-12">
          <div className="mb-6 flex items-baseline justify-between gap-4">
            <div>
              <p className="text-xs font-medium tracking-wider text-[#9A7D43]">
                01. Dining &amp; Drinks Gallery
              </p>
              <h2 className="mt-1 font-display text-3xl font-medium text-[#163026]">
                Mounted Menu Frames
              </h2>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {menuFrames.map((frame) => (
              <button
                key={frame.id}
                type="button"
                onClick={() => onSelectFrame(frame)}
                className="group flex flex-col border border-[rgba(22,48,38,0.14)] bg-[#F3EFE7] text-left transition-colors hover:border-[#163026]"
              >
                <MediaFrame
                  src={frame.imageUrl}
                  alt={frame.altText}
                  aspectClass="aspect-[4/3]"
                  fallbackLabel={frame.heading}
                  fallbackSublabel={frame.sublabel}
                  tone={frame.departmentCode === 'DRINKS' ? 'forest' : 'light'}
                />
                <div className="flex flex-1 flex-col justify-between p-5">
                  <div>
                    <p className="text-xs text-[#5C605D]">
                      {frame.departmentCode}
                      <span className="mx-1.5" aria-hidden="true">
                        ·
                      </span>
                      {frame.sublabel}
                    </p>
                    <h3 className="mt-1.5 font-display text-2xl font-medium text-[#163026]">
                      {frame.heading}
                    </h3>
                  </div>
                  <div className="mt-4 flex items-center justify-between text-xs font-medium text-[#163026]">
                    <span className="tabular-nums">
                      {frame.priceLabel || 'Open Catalogue'}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* Spatial Separation Divider */}
        <div className="my-14 flex items-center gap-4 border-y border-[rgba(22,48,38,0.14)] py-4">
          <span className="font-display text-lg text-[#163026]">Private Wing</span>
          <span className="text-xs text-[#5C605D]">
            Five residences separated from the Dining Gallery
          </span>
        </div>

        {/* Zone 2: Five Apartment Entrances */}
        <section>
          <div className="mb-6">
            <p className="text-xs font-medium tracking-wider text-[#9A7D43]">
              02. Residence Entrances
            </p>
            <h2 className="mt-1 font-display text-3xl font-medium text-[#163026]">
              Five Architectural Doors
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-5">
            {doors.map((door) => (
              <button
                key={door.id}
                type="button"
                onClick={() => onSelectDoor(door)}
                className="group flex min-h-[210px] flex-col justify-between border border-[#163026]/20 bg-[#163026] p-5 text-left text-[#FAF8F4] transition-colors hover:bg-[#214436]"
              >
                <div>
                  <p className="font-mono text-xs text-[#B89D63] tabular-nums">
                    {door.qrId}
                  </p>
                  <p className="mt-3 font-display text-4xl font-medium text-[#E8DFCE]">
                    {door.numberLabel}
                  </p>
                  <h3 className="mt-2 font-display text-xl font-medium text-[#FAF8F4]">
                    {door.title}
                  </h3>
                  <p className="mt-1 text-xs text-[#E8DFCE]/75">
                    {door.categoryLabel}
                  </p>
                </div>
                <span className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-[#E8DFCE] group-hover:underline">
                  <span>View Residence</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
