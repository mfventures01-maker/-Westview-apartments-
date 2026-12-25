import type { MenuDepartment, PublicApartmentView, PublicMenuItemView } from '../../types/hoeos';

export type CorridorZoneId = 'foyer' | 'gallery' | 'residences';

export interface CorridorMenuFrameSlot {
  id: string;
  wall: 'left' | 'right';
  position: [number, number, number];
  rotationY: number;
  width: number;
  height: number;
  departmentCode: 'FOOD' | 'DRINKS';
  slotIndex: number;
  heading: string;
  sublabel: string;
  routePath: string;
  /** Real media URL strictly from Engine 02 API data — null when unconfigured */
  imageUrl: string | null;
  altText: string;
  priceLabel: string | null;
  sourceItem: PublicMenuItemView | null;
  sourceDepartment: MenuDepartment | null;
}

export interface CorridorDoorSlot {
  id: string;
  qrId: string;
  wall: 'left' | 'right' | 'end';
  position: [number, number, number];
  rotationY: number;
  displayOrder: number;
  numberLabel: string;
  title: string;
  categoryLabel: string;
  description: string;
  routePath: string;
  apartment: PublicApartmentView | null;
}

export type HyperFramesSlotKind =
  | 'homepage_intro'
  | 'restaurant_sequence'
  | 'apartment_walkthrough'
  | 'scene_transition';

export interface HyperFramesMediaSlot {
  id: string;
  kind: HyperFramesSlotKind;
  label: string;
  /** Populated only when an actual HyperFrames-rendered video URL is supplied */
  videoUrl: string | null;
  /** Optional static poster URL from approved property media */
  posterUrl: string | null;
  status: 'ready' | 'unconfigured';
  notes: string;
}

export interface CorridorSelection {
  kind: 'menu_frame' | 'apartment_door';
  frame?: CorridorMenuFrameSlot;
  door?: CorridorDoorSlot;
}
