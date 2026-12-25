/**
 * Westview Apartments v6.1 Authoritative TypeScript Contracts
 *
 * Derived strictly from:
 * - Supplied Westview v6.1 Backend Contract (5 GET + 18 POST actions)
 * - Westview_v6_1_Regression_Tests_v2_3964aa1b.gs
 * - WESTVIEW_V6_1_LIFECYCLE_E2E execution logs
 *
 * NOTE: Code.gs v6.1 source file itself was not attached in this turn.
 * Optional fields not evidenced in the regression file or E2E logs are typed
 * conservatively with index/optional safety so real /exec payloads pass intact.
 */

// ============================================================
// AUTHORITATIVE ACTION REGISTRIES (5 GET + 18 POST = 23 ACTIONS)
// ============================================================

export const WESTVIEW_GET_ACTIONS = [
  'health',
  'readiness',
  'qr.resolve',
  'menu.catalogue',
  'booking.availability',
] as const;

export const WESTVIEW_POST_ACTIONS = [
  'booking.create',
  'booking.confirm',
  'occupancy.check_in',
  'occupancy.check_out',
  'booking.list',
  'occupancy.list',
  'housekeeping.list',
  'housekeeping.complete',
  'inventory.list',
  'inventory.dashboard',
  'inventory.move',
  'inventory.movement.list',
  'admin.menu.category.list',
  'admin.menu.category.save',
  'admin.menu.item.list',
  'admin.menu.item.save',
  'admin.qr.route.list',
  'admin.qr.route.save',
] as const;

export type WestviewGetAction = (typeof WESTVIEW_GET_ACTIONS)[number];
export type WestviewPostAction = (typeof WESTVIEW_POST_ACTIONS)[number];
export type WestviewAction = WestviewGetAction | WestviewPostAction;

// ============================================================
// PRODUCTION GATES (EXACTLY 6 GATES — ALL DISABLED BY DEFAULT)
// ============================================================

export const WESTVIEW_PRODUCTION_GATES = [
  'public_catalogue_enabled',
  'qr_routing_enabled',
  'apartment_rates_and_capacity_configured',
  'any_qr_route_active',
  'inventory_stock_verified',
  'booking_creation_enabled',
] as const;

export type WestviewGateKey = (typeof WESTVIEW_PRODUCTION_GATES)[number];

export type WestviewGatesMap = Record<WestviewGateKey, boolean>;

// ============================================================
// SHARED ENUMS & RESPONSE ENVELOPE
// ============================================================

export const ALLOWED_MOVEMENT_TYPES = [
  'RECEIPT',
  'ISSUE',
  'ADJUSTMENT',
  'WASTAGE',
  'TRANSFER_IN',
  'TRANSFER_OUT',
] as const;

export type MovementType = (typeof ALLOWED_MOVEMENT_TYPES)[number];

export type BookingStatus =
  | 'PENDING'
  | 'CONFIRMED'
  | 'CHECKED_IN'
  | 'COMPLETED'
  | 'CANCELLED';

export type PaymentStatus =
  | 'UNPAID'
  | 'PENDING'
  | 'VERIFIED'
  | 'FAILED'
  | 'REFUNDED';

export type HousekeepingTaskStatus = 'OPEN' | 'IN_PROGRESS' | 'COMPLETED';

export type WestviewRole = 'super_admin' | 'menu_manager' | 'front_desk';

export interface WestviewBffError {
  code: string;
  message: string;
  upstreamStatus?: number;
  details?: Record<string, unknown>;
}

export type UpstreamDiagnosticState =
  | 'NOT_CONFIGURED'
  | 'CONFIGURED_NOT_TESTED'
  | 'CONNECTED'
  | 'UPSTREAM_ERROR';

export interface UpstreamDiagnostics {
  state: UpstreamDiagnosticState;
  execUrlConfigured: boolean;
  execUrlValid: boolean;
  apiKeyConfigured: boolean;
  lastUpstreamStatus: number | null;
  lastCheckedAt: string | null;
}

export interface WestviewBffMeta {
  action: WestviewAction | 'api.v6.notFound';
  method: 'GET' | 'POST';
  timestamp: string;
  configured: boolean;
  upstreamSource: 'google_apps_script_exec' | 'unconfigured';
  requestId: string;
  diagnostics?: UpstreamDiagnostics;
}

export interface WestviewBffResponse<T> {
  ok: boolean;
  data: T | null;
  error: WestviewBffError | null;
  meta: WestviewBffMeta;
}

// ============================================================
// GET ACTION CONTRACTS
// ============================================================

export interface HealthResponse {
  ok?: boolean;
  status?: string;
  version?: string;
  timestamp?: string;
  [key: string]: unknown;
}

export interface ReadinessResponse {
  ok?: boolean;
  ready?: boolean;
  gates?: Partial<WestviewGatesMap>;
  checked_sheets?: string[] | number;
  issues?: unknown[];
  enabled_gates?: WestviewGateKey[];
  [key: string]: unknown;
}

export interface QrResolveQuery {
  token: string;
}

export interface QrResolveResponse {
  qr_id?: string;
  route_id?: string;
  room_id?: string;
  apartment_name?: string;
  status?: string;
  canonical_path?: string;
  [key: string]: unknown;
}

export interface MenuCatalogueQuery {
  department?: string;
  category?: string;
  search?: string;
}

export interface MenuCatalogueResponse {
  categories?: MenuCategoryRecord[];
  items?: MenuItemRecord[];
  [key: string]: unknown;
}

export interface BookingAvailabilityQuery {
  check_in_date: string;
  check_out_date: string;
  room_id?: string;
  adults?: number;
  children?: number;
}

export interface BookingAvailabilityRoom {
  room_id: string;
  room_name?: string;
  available?: boolean;
  nightly_rate?: number | null;
  currency?: string;
  max_occupancy?: number | null;
  [key: string]: unknown;
}

export interface BookingAvailabilityResponse {
  check_in_date?: string;
  check_out_date?: string;
  booking_creation_enabled?: boolean;
  rooms?: BookingAvailabilityRoom[];
  [key: string]: unknown;
}

// ============================================================
// BOOKING & OCCUPANCY CONTRACTS
// ============================================================

export interface BookingRecord {
  booking_id: string;
  idempotency_key?: string;
  room_id?: string;
  guest_name?: string;
  guest_phone?: string;
  guest_email?: string;
  check_in_date?: string;
  check_out_date?: string;
  adults?: number;
  children?: number;
  status: BookingStatus;
  payment_status: PaymentStatus;
  payment_reference?: string;
  total_amount?: number | null;
  currency?: string;
  created_at?: string;
  confirmed_at?: string;
  checked_in_at?: string;
  checked_out_at?: string;
  [key: string]: unknown;
}

export interface BookingCreateRequest {
  idempotency_key: string;
  room_id?: string;
  guest_name: string;
  guest_phone?: string;
  guest_email?: string;
  check_in_date: string;
  check_out_date: string;
  adults: number;
  children?: number;
  notes?: string;
}

export interface BookingCreateResponse {
  booking_id: string;
  room_id?: string;
  status: BookingStatus;
  payment_status: PaymentStatus;
  replay?: boolean;
  [key: string]: unknown;
}

export interface BookingConfirmRequest {
  booking_id: string;
  payment_reference?: string;
  verified_by?: string;
}

export interface BookingConfirmResponse {
  booking_id: string;
  booking_status: BookingStatus;
  payment_status: PaymentStatus;
  [key: string]: unknown;
}

export interface BookingListRequest {
  status?: BookingStatus | string;
  room_id?: string;
  from_date?: string;
  to_date?: string;
}

export interface OccupancyRecord {
  occupancy_id?: string;
  booking_id: string;
  room_id: string;
  guest_name?: string;
  status?: BookingStatus | string;
  checked_in_at?: string;
  checked_out_at?: string;
  [key: string]: unknown;
}

export interface OccupancyCheckInRequest {
  booking_id: string;
  room_id?: string;
  notes?: string;
}

export interface OccupancyCheckInResponse {
  booking_id: string;
  booking_status: BookingStatus;
  checked_in_at: string;
  room_id?: string;
  [key: string]: unknown;
}

export interface OccupancyCheckOutRequest {
  booking_id: string;
  notes?: string;
}

export interface OccupancyCheckOutResponse {
  booking_id: string;
  booking_status: BookingStatus;
  housekeeping_task_id?: string;
  task_status?: HousekeepingTaskStatus;
  checked_out_at?: string;
  [key: string]: unknown;
}

export interface OccupancyListRequest {
  room_id?: string;
  active_only?: boolean;
}

// ============================================================
// HOUSEKEEPING CONTRACTS
// ============================================================

export interface HousekeepingTask {
  housekeeping_task_id: string;
  booking_id?: string;
  room_id?: string;
  task_status: HousekeepingTaskStatus;
  priority?: string;
  notes?: string;
  created_at?: string;
  completed_at?: string;
  completed_by?: string;
  [key: string]: unknown;
}

export interface HousekeepingListRequest {
  task_status?: HousekeepingTaskStatus | string;
  room_id?: string;
}

export interface HousekeepingCompleteRequest {
  housekeeping_task_id: string;
  notes?: string;
}

export interface HousekeepingCompleteResponse {
  housekeeping_task_id: string;
  task_status: HousekeepingTaskStatus;
  completed_at?: string;
  [key: string]: unknown;
}

// ============================================================
// INVENTORY & STOCK MOVEMENT CONTRACTS
// ============================================================

export interface InventoryItem {
  inventory_item_id: string;
  sku?: string;
  name?: string;
  category?: string;
  unit?: string;
  current_stock: number;
  reorder_level?: number | null;
  active?: boolean;
  updated_at?: string;
  [key: string]: unknown;
}

export interface InventoryListRequest {
  category?: string;
  active_only?: boolean;
}

export interface InventoryDashboardResponse {
  total_items?: number;
  low_stock_count?: number;
  out_of_stock_count?: number;
  inventory_stock_verified?: boolean;
  recent_movements?: StockMovementRecord[];
  [key: string]: unknown;
}

export interface StockMovementRecord {
  movement_id: string;
  inventory_item_id: string;
  movement_type: MovementType;
  quantity_delta: number;
  persisted_delta?: number;
  current_stock?: number;
  reason: string;
  idempotency_key: string;
  reference?: string;
  created_at?: string;
  actor?: string;
  [key: string]: unknown;
}

export interface InventoryMoveRequest {
  inventory_item_id: string;
  movement_type: MovementType;
  quantity_delta: number;
  reason: string;
  idempotency_key: string;
  reference?: string;
}

export interface InventoryMoveResponse {
  movement_id: string;
  inventory_item_id: string;
  movement_type?: MovementType;
  persisted_delta: number;
  current_stock: number;
  replay?: boolean;
  idempotency_key?: string;
  [key: string]: unknown;
}

export interface InventoryMovementListRequest {
  inventory_item_id?: string;
  movement_type?: MovementType | string;
  limit?: number;
}

export interface InventoryMovementListResponse {
  movements: StockMovementRecord[];
  [key: string]: unknown;
}

// ============================================================
// MENU & CATEGORY ADMIN CONTRACTS
// ============================================================

export interface MenuCategoryRecord {
  category_id: string;
  department?: string;
  name: string;
  slug?: string;
  description?: string;
  display_order?: number;
  active?: boolean;
  publication_status?: string;
  [key: string]: unknown;
}

export interface MenuCategorySaveRequest {
  category_id?: string;
  department?: string;
  name: string;
  slug?: string;
  description?: string;
  display_order?: number;
  active?: boolean;
  publication_status?: string;
}

export interface MenuItemRecord {
  item_id: string;
  category_id?: string;
  department?: string;
  name: string;
  sku?: string;
  description?: string;
  price?: number | null;
  currency?: string;
  image_url?: string;
  available?: boolean;
  publication_status?: string;
  display_order?: number;
  [key: string]: unknown;
}

export interface MenuItemSaveRequest {
  item_id?: string;
  category_id?: string;
  department?: string;
  name: string;
  sku?: string;
  description?: string;
  price?: number | null;
  currency?: string;
  image_url?: string;
  available?: boolean;
  publication_status?: string;
  display_order?: number;
}

// ============================================================
// QR ROUTE ADMIN CONTRACTS
// ============================================================

export interface QrRouteRecord {
  qr_id: string;
  route_id?: string;
  room_id?: string;
  apartment_name?: string;
  token?: string;
  status: 'ACTIVE' | 'REVOKED' | 'INACTIVE' | string;
  destination_path?: string;
  scan_count?: number;
  updated_at?: string;
  [key: string]: unknown;
}

export interface QrRouteSaveRequest {
  qr_id: string;
  room_id?: string;
  apartment_name?: string;
  status?: 'ACTIVE' | 'REVOKED' | 'INACTIVE';
  destination_path?: string;
  rotate_token?: boolean;
}
