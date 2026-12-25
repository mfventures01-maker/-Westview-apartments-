import React, { useState } from 'react';

interface MediaFrameProps {
  src?: string | null;
  alt: string;
  aspectClass?: string;
  fallbackLabel: string;
  fallbackSublabel?: string;
  tone?: 'light' | 'forest';
  className?: string;
}

/**
 * Resilient hospitality media container.
 * - Uses ONLY URLs supplied by backend data (owner-approved photographs).
 * - Zero stock imagery, zero generated imagery, zero broken-image icons.
 * - Renders an intentional architectural editorial frame when media is unconfigured or unavailable.
 */
export const MediaFrame: React.FC<MediaFrameProps> = ({
  src,
  alt,
  aspectClass = 'aspect-[4/3]',
  fallbackLabel,
  fallbackSublabel,
  tone = 'light',
  className = '',
}) => {
  const [failed, setFailed] = useState(false);
  const cleanSrc = typeof src === 'string' ? src.trim() : '';
  const showImage = cleanSrc.length > 0 && !failed;

  return (
    <div
      className={`relative overflow-hidden ${aspectClass} ${
        tone === 'forest' ? 'westview-forest-frame' : 'westview-architectural-frame'
      } ${className}`}
    >
      {showImage ? (
        <img
          src={cleanSrc}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition-transform duration-500 ease-out"
        />
      ) : (
        <div
          className={`flex h-full w-full flex-col justify-between p-5 sm:p-6 ${
            tone === 'forest' ? 'text-[#FAF8F4]' : 'text-[#163026]'
          }`}
          role="img"
          aria-label={alt}
        >
          <div className="flex items-center justify-between">
            <span
              className={`h-px w-8 ${
                tone === 'forest' ? 'bg-[#B89D63]/60' : 'bg-[#163026]/25'
              }`}
              aria-hidden="true"
            />
            <span
              className={`font-mono text-[11px] tracking-wider tabular-nums ${
                tone === 'forest' ? 'text-[#E8DFCE]/70' : 'text-[#5C605D]'
              }`}
            >
              WV
            </span>
          </div>

          <div className="space-y-1.5">
            <p className="font-display text-2xl sm:text-[1.75rem] leading-tight tracking-tight">
              {fallbackLabel}
            </p>
            {fallbackSublabel && (
              <p
                className={`text-xs leading-relaxed ${
                  tone === 'forest' ? 'text-[#E8DFCE]/80' : 'text-[#5C605D]'
                }`}
              >
                {fallbackSublabel}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
