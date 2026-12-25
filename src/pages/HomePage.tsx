import React from 'react';
import { WestviewCorridorExperience } from '../features/corridor/WestviewCorridorExperience';
import type { AppConfig, MenuDepartment, PublicApartmentView } from '../types/hoeos';

interface HomePageProps {
  config: AppConfig | null;
  apartments: PublicApartmentView[];
  departments: MenuDepartment[];
  activeApartmentContext: { qrId: string; name: string } | null;
  onNavigate: (path: string) => void;
}

/**
 * Westview Luxury Apartments — Immersive 3D Corridor Homepage (Milestone 1)
 * Replaces the conventional flat homepage cards with a full-viewport virtual
 * hospitality gallery featuring six wall-mounted menu frames and five
 * architectural residence doors connected to existing Engine 01 & Engine 02 routes.
 */
export const HomePage: React.FC<HomePageProps> = ({
  config,
  apartments,
  departments,
  activeApartmentContext,
  onNavigate,
}) => {
  return (
    <WestviewCorridorExperience
      config={config}
      apartments={apartments}
      departments={departments}
      activeApartmentContext={activeApartmentContext}
      onNavigate={onNavigate}
    />
  );
};
