/**
 * Westview Apartments v6.1 — Central Capability & Readiness Model (FE-04, FE-07, FE-08)
 *
 * Enforces the four mandatory capability states — never collapsing disabled features
 * into generic empty states or claiming live availability without backend confirmation.
 *
 * Gate values are read strictly from live backend readiness responses; they are NEVER
 * hardcoded as permanently false or permanently true.
 */
import type { ReadinessResponse, WestviewGateKey } from '../types/westview';

export type CapabilityState =
  | 'SERVICE_UNAVAILABLE'
  | 'FEATURE_DISABLED'
  | 'ENABLED_EMPTY'
  | 'ENABLED_WITH_RECORDS';

export type ApartmentAvailabilityState = CapabilityState | 'INVALID_DATES';

export interface CapabilityDescriptor {
  state: CapabilityState;
  message: string;
  canRetry: boolean;
}

export interface ApartmentAvailabilityDescriptor {
  state: ApartmentAvailabilityState;
  message: string;
  canRetry: boolean;
}

export type WestviewFeatureKey =
  | 'publicCatalogue'
  | 'qrRouting'
  | 'apartmentAvailability'
  | 'bookingCreation'
  | 'inventory'
  | 'staffOperations';

export const FEATURE_REQUIRED_GATES: Record<WestviewFeatureKey, readonly WestviewGateKey[]> = {
  publicCatalogue: ['public_catalogue_enabled'],
  qrRouting: ['qr_routing_enabled', 'any_qr_route_active'],
  apartmentAvailability: [
    'apartment_rates_and_capacity_configured',
    'booking_creation_enabled',
  ],
  bookingCreation: [
    'apartment_rates_and_capacity_configured',
    'booking_creation_enabled',
  ],
  inventory: ['inventory_stock_verified'],
  staffOperations: [],
};

export function isFeatureEnabled(
  feature: WestviewFeatureKey,
  readiness: ReadinessResponse | null | undefined
): boolean | null {
  if (!readiness || !readiness.gates) return null;
  const required = FEATURE_REQUIRED_GATES[feature];
  if (required.length === 0) return true;
  for (const gate of required) {
    const val = readiness.gates[gate];
    if (val === false) return false;
    if (val !== true) return null;
  }
  return true;
}

export interface ResolveCapabilityInput {
  serviceResponding: boolean;
  featureEnabled: boolean | null;
  recordCount: number;
  emptyMessage?: string;
  disabledMessage?: string;
}

/**
 * Resolves the exact 4 mandatory states (never collapses disabled into empty):
 *   A. SERVICE_UNAVAILABLE  -> "Service temporarily unavailable. Please try again."
 *   B. FEATURE_DISABLED     -> "This feature is not yet enabled."
 *   C. ENABLED_EMPTY        -> Genuine empty state
 *   D. ENABLED_WITH_RECORDS -> Show records and permitted actions
 */
export function resolveCapabilityState(input: ResolveCapabilityInput): CapabilityDescriptor {
  if (!input.serviceResponding || input.featureEnabled === null) {
    return {
      state: 'SERVICE_UNAVAILABLE',
      message: 'Service temporarily unavailable. Please try again.',
      canRetry: true,
    };
  }
  if (!input.featureEnabled) {
    return {
      state: 'FEATURE_DISABLED',
      message: input.disabledMessage || 'This feature is not yet enabled.',
      canRetry: false,
    };
  }
  if (input.recordCount <= 0) {
    return {
      state: 'ENABLED_EMPTY',
      message: input.emptyMessage || 'No records were returned for this query.',
      canRetry: true,
    };
  }
  return {
    state: 'ENABLED_WITH_RECORDS',
    message: '',
    canRetry: false,
  };
}

export interface ResolveAvailabilityInput {
  serviceResponding: boolean;
  readiness: ReadinessResponse | null | undefined;
  checkInDate: string;
  checkOutDate: string;
  roomCount: number;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Exact Section 6 Apartment Availability decision logic:
 * 1. Service responding? No -> SERVICE_UNAVAILABLE
 * 2. Booking configuration approved & enabled? No -> FEATURE_DISABLED
 * 3. Requested date range valid? No -> INVALID_DATES
 * 4. Enabled & succeeded: >0 rooms -> ENABLED_WITH_RECORDS; 0 rooms -> ENABLED_EMPTY
 */
export function resolveApartmentAvailabilityState(
  input: ResolveAvailabilityInput
): ApartmentAvailabilityDescriptor {
  if (!input.serviceResponding) {
    return {
      state: 'SERVICE_UNAVAILABLE',
      message: 'Service temporarily unavailable. Please try again.',
      canRetry: true,
    };
  }

  const enabled = isFeatureEnabled('apartmentAvailability', input.readiness);
  if (enabled === null) {
    return {
      state: 'SERVICE_UNAVAILABLE',
      message: 'Service temporarily unavailable. Please try again.',
      canRetry: true,
    };
  }
  if (!enabled) {
    return {
      state: 'FEATURE_DISABLED',
      message: 'Booking availability is not yet configured. This feature is not yet enabled.',
      canRetry: false,
    };
  }

  const ci = input.checkInDate.trim();
  const co = input.checkOutDate.trim();
  if (
    !ISO_DATE_RE.test(ci) ||
    !ISO_DATE_RE.test(co) ||
    Date.parse(`${co}T00:00:00Z`) <= Date.parse(`${ci}T00:00:00Z`)
  ) {
    return {
      state: 'INVALID_DATES',
      message: 'Please select a valid check-in date and a later check-out date.',
      canRetry: false,
    };
  }

  if (input.roomCount <= 0) {
    return {
      state: 'ENABLED_EMPTY',
      message: 'No apartments are available for the selected dates.',
      canRetry: true,
    };
  }

  return {
    state: 'ENABLED_WITH_RECORDS',
    message: '',
    canRetry: false,
  };
}
