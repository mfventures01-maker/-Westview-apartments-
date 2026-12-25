import { RefreshCw, ShieldAlert } from 'lucide-react';
import React from 'react';
import type { CapabilityState } from '../services/westviewCapabilities';

interface CapabilityStatePanelProps {
  variant:
    | 'LOADING'
    | CapabilityState
    | 'INVALID_DATES'
    | 'UNAUTHORIZED'
    | 'FORBIDDEN'
    | 'VALIDATION_ERROR'
    | 'SERVER_ERROR';
  title?: string;
  message?: string;
  requestId?: string | null;
  onRetry?: () => void;
  retryLabel?: string;
  onAction?: () => void;
  actionLabel?: string;
}

const DEFAULT_TITLES: Record<CapabilityStatePanelProps['variant'], string> = {
  LOADING: 'Loading',
  SERVICE_UNAVAILABLE: 'Service Unavailable',
  FEATURE_DISABLED: 'Feature Not Enabled',
  ENABLED_EMPTY: 'No Records Found',
  ENABLED_WITH_RECORDS: 'Ready',
  INVALID_DATES: 'Check Your Dates',
  UNAUTHORIZED: 'Session Expired',
  FORBIDDEN: 'Permission Denied',
  VALIDATION_ERROR: 'Invalid Request',
  SERVER_ERROR: 'Unexpected Error',
};

const DEFAULT_MESSAGES: Record<CapabilityStatePanelProps['variant'], string> = {
  LOADING: 'Retrieving current information from the server...',
  SERVICE_UNAVAILABLE: 'Service temporarily unavailable. Please try again.',
  FEATURE_DISABLED: 'This feature is not yet enabled.',
  ENABLED_EMPTY: 'No records matched your query.',
  ENABLED_WITH_RECORDS: '',
  INVALID_DATES: 'Please correct your check-in and check-out dates.',
  UNAUTHORIZED: 'Your staff session has expired. Please sign in again.',
  FORBIDDEN: 'Your account role does not have permission to access this operation.',
  VALIDATION_ERROR: 'Please review the entered fields and try again.',
  SERVER_ERROR: 'An unexpected server error occurred. Please try again later.',
};

export const CapabilityStatePanel: React.FC<CapabilityStatePanelProps> = ({
  variant,
  title,
  message,
  requestId,
  onRetry,
  retryLabel = 'Try Again',
  onAction,
  actionLabel,
}) => {
  const isError =
    variant === 'SERVICE_UNAVAILABLE' ||
    variant === 'UNAUTHORIZED' ||
    variant === 'FORBIDDEN' ||
    variant === 'VALIDATION_ERROR' ||
    variant === 'SERVER_ERROR';
  const isWarning = variant === 'FEATURE_DISABLED' || variant === 'INVALID_DATES';

  const containerStyle = isError
    ? 'border-[#8E2C28]/30 bg-[#F9F1F0] text-[#5C2320]'
    : isWarning
      ? 'border-[#9A7D43]/40 bg-[#FBF6EC] text-[#5C4820]'
      : 'border-[rgba(22,48,38,0.14)] bg-[#F3EFE7]/50 text-[#5C605D]';

  return (
    <div
      role={isError ? 'alert' : 'status'}
      className={`border px-4 py-5 sm:px-5 ${containerStyle}`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          {(isError || isWarning) && (
            <ShieldAlert
              className={`mt-0.5 h-4 w-4 shrink-0 ${isError ? 'text-[#8E2C28]' : 'text-[#9A7D43]'}`}
            />
          )}
          <div className="space-y-1">
            <p className="text-sm font-medium text-[#163026]">
              {title || DEFAULT_TITLES[variant]}
            </p>
            <p className="text-xs leading-relaxed">
              {message || DEFAULT_MESSAGES[variant]}
            </p>
            {requestId && (
              <p className="pt-1 font-mono text-[11px] text-[#5C605D]">
                Reference ID: {requestId}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex min-h-[44px] items-center gap-2 border border-[#163026] bg-[#FAF8F4] px-4 text-xs font-medium text-[#163026] hover:bg-[#F3EFE7]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {retryLabel}
            </button>
          )}
          {onAction && actionLabel && (
            <button
              type="button"
              onClick={onAction}
              className="inline-flex min-h-[44px] items-center bg-[#163026] px-4 text-xs font-medium text-[#FAF8F4] hover:bg-[#1E3F32]"
            >
              {actionLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
