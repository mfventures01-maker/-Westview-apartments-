import { formatNgnPrice } from '../../services/api';
import type {
  MenuCategory,
  MenuDepartment,
  PublicApartmentView,
  PublicMenuItemView,
} from '../../types/hoeos';
import type { CorridorDoorSlot, CorridorMenuFrameSlot, CorridorZoneId } from './types';

/**
 * Single Source of Truth for Westview Luxury Corridor Spatial Dimensions (meters)
 *
 * Right-handed coordinate system:
 *  - X: -2.6 (left wall) to +2.6 (right wall), corridor width = 5.2 m
 *  - Y:  0.0 (honed travertine floor) to 3.9 (coffered ceiling)
 *  - Z: +3.5 (arrival foyer behind camera) to -29.2 (terminus wall with Residence 5)
 */
export const CORRIDOR_DIMENSIONS = {
  width: 5.2,
  halfWidth: 2.6,
  height: 3.9,
  startZ: 3.8,
  portalZ: -14.8,
  endZ: -29.2,
  totalLength: 33.0,
  cameraMinZ: -24.2,
  cameraMaxZ: 2.6,
  cameraEyeY: 1.66,
} as const;

export const CORRIDOR_ZONE_PRESETS: Array<{
  id: CorridorZoneId;
  label: string;
  targetZ: number;
  range: [number, number];
}> = [
  { id: 'foyer', label: 'Arrival Foyer', targetZ: 1.8, range: [-2.0, 4.0] },
  { id: 'gallery', label: 'Dining Gallery', targetZ: -6.8, range: [-14.6, -2.0] },
  { id: 'residences', label: 'Five Residences', targetZ: -19.2, range: [-30.0, -14.6] },
];

export function resolveZoneFromZ(z: number): CorridorZoneId {
  if (z > -2.0) return 'foyer';
  if (z > -14.6) return 'gallery';
  return 'residences';
}

export function buildMenuFrameSlots(params: {
  departments: MenuDepartment[];
  foodItems: PublicMenuItemView[];
  foodCategories: MenuCategory[];
  drinksItems: PublicMenuItemView[];
  drinksCategories: MenuCategory[];
  activeApartmentQrId?: string | null;
}): CorridorMenuFrameSlot[] {
  const {
    departments,
    foodItems,
    foodCategories,
    drinksItems,
    drinksCategories,
    activeApartmentQrId,
  } = params;

  const aptQuery = activeApartmentQrId
    ? `?apt=${encodeURIComponent(activeApartmentQrId)}`
    : '';

  const foodDept = departments.find((d) => d.code === 'FOOD') || null;
  const drinksDept = departments.find((d) => d.code === 'DRINKS') || null;

  const wallOffset = CORRIDOR_DIMENSIONS.halfWidth - 0.04;
  const galleryZs = [-4.6, -8.3, -12.0];

  const slots: CorridorMenuFrameSlot[] = [];

  // Left Wall: 3 Food Gallery Frames
  galleryZs.forEach((z, idx) => {
    const item = foodItems[idx] || null;
    const cat = foodCategories[idx] || null;
    const imageUrl = item?.imageUrl?.trim() || cat?.imageUrl?.trim() || null;

    slots.push({
      id: `frame-food-${idx + 1}`,
      wall: 'left',
      position: [-wallOffset, 1.82, z],
      rotationY: Math.PI / 2,
      width: 2.05,
      height: 1.42,
      departmentCode: 'FOOD',
      slotIndex: idx,
      heading: item?.name || cat?.name || foodDept?.name || 'Food Catalogue',
      sublabel: item
        ? item.categoryName || 'Food Menu'
        : cat
        ? 'Food Category'
        : `Food Gallery · Frame ${idx + 1}`,
      routePath: `/menu/FOOD${aptQuery}`,
      imageUrl,
      altText: item?.altText || item?.name || cat?.name || 'Westview Food Catalogue Frame',
      priceLabel: item ? formatNgnPrice(item.price, item.currency) : null,
      sourceItem: item,
      sourceDepartment: foodDept,
    });
  });

  // Right Wall: 3 Drinks Gallery Frames
  galleryZs.forEach((z, idx) => {
    const item = drinksItems[idx] || null;
    const cat = drinksCategories[idx] || null;
    const imageUrl = item?.imageUrl?.trim() || cat?.imageUrl?.trim() || null;

    slots.push({
      id: `frame-drinks-${idx + 1}`,
      wall: 'right',
      position: [wallOffset, 1.82, z],
      rotationY: -Math.PI / 2,
      width: 2.05,
      height: 1.42,
      departmentCode: 'DRINKS',
      slotIndex: idx,
      heading: item?.name || cat?.name || drinksDept?.name || 'Drinks Catalogue',
      sublabel: item
        ? item.categoryName || 'Drinks Menu'
        : cat
        ? 'Drinks Category'
        : `Drinks Gallery · Frame ${idx + 1}`,
      routePath: `/menu/DRINKS${aptQuery}`,
      imageUrl,
      altText: item?.altText || item?.name || cat?.name || 'Westview Drinks Catalogue Frame',
      priceLabel: item ? formatNgnPrice(item.price, item.currency) : null,
      sourceItem: item,
      sourceDepartment: drinksDept,
    });
  });

  return slots;
}

const DOOR_ANCHORS: Array<{
  wall: 'left' | 'right' | 'end';
  position: [number, number, number];
  rotationY: number;
  fallbackQrId: string;
  fallbackNumber: string;
}> = [
  {
    wall: 'left',
    position: [-CORRIDOR_DIMENSIONS.halfWidth + 0.02, 0, -17.8],
    rotationY: Math.PI / 2,
    fallbackQrId: 'WV-QR-001',
    fallbackNumber: '01',
  },
  {
    wall: 'right',
    position: [CORRIDOR_DIMENSIONS.halfWidth - 0.02, 0, -20.2],
    rotationY: -Math.PI / 2,
    fallbackQrId: 'WV-QR-002',
    fallbackNumber: '02',
  },
  {
    wall: 'left',
    position: [-CORRIDOR_DIMENSIONS.halfWidth + 0.02, 0, -22.8],
    rotationY: Math.PI / 2,
    fallbackQrId: 'WV-QR-003',
    fallbackNumber: '03',
  },
  {
    wall: 'right',
    position: [CORRIDOR_DIMENSIONS.halfWidth - 0.02, 0, -25.2],
    rotationY: -Math.PI / 2,
    fallbackQrId: 'WV-QR-004',
    fallbackNumber: '04',
  },
  {
    wall: 'end',
    position: [0, 0, CORRIDOR_DIMENSIONS.endZ + 0.05],
    rotationY: 0,
    fallbackQrId: 'WV-QR-005',
    fallbackNumber: '05',
  },
];

export function buildDoorSlots(apartments: PublicApartmentView[]): CorridorDoorSlot[] {
  const sorted = [...apartments].sort((a, b) => a.displayOrder - b.displayOrder);

  return DOOR_ANCHORS.map((anchor, index) => {
    const matched =
      sorted.find((a) => a.qrId.toUpperCase() === anchor.fallbackQrId) ||
      sorted[index] ||
      null;
    const qrId = matched?.qrId || anchor.fallbackQrId;
    const numberLabel = matched?.number || anchor.fallbackNumber;

    return {
      id: `door-${qrId}`,
      qrId,
      wall: anchor.wall,
      position: anchor.position,
      rotationY: anchor.rotationY,
      displayOrder: matched?.displayOrder ?? index + 1,
      numberLabel,
      title: matched?.name || `Residence ${numberLabel}`,
      categoryLabel: matched?.category || 'Private Residence',
      description:
        matched?.description ||
        'Residence details awaiting configuration. Open the apartment page for the latest verified information.',
      routePath: `/apartments/${encodeURIComponent(qrId)}`,
      apartment: matched,
    };
  });
}
