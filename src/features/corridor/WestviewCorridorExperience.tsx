import { Canvas } from '@react-three/fiber';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Eye,
  Film,
  Sparkles,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MediaFrame } from '../../components/MediaFrame';
import { formatNgnPrice, publicApi } from '../../services/api';
import type {
  AppConfig,
  MenuCategory,
  MenuDepartment,
  PublicApartmentView,
  PublicMenuItemView,
} from '../../types/hoeos';
import { BranamaAccessSheet } from './BranamaAccessSheet';
import { CorridorFallback } from './CorridorFallback';
import { CorridorScene } from './CorridorScene';
import { buildHyperFramesSlots } from './hyperframesSlots';
import {
  buildDoorSlots,
  buildMenuFrameSlots,
  CORRIDOR_DIMENSIONS,
  CORRIDOR_ZONE_PRESETS,
} from './sceneLayout';
import type {
  CorridorDoorSlot,
  CorridorMenuFrameSlot,
  CorridorSelection,
  CorridorZoneId,
} from './types';

function detectWebGlCapabilities(): { available: boolean; isSoftwareGl: boolean } {
  if (typeof document === 'undefined') return { available: false, isSoftwareGl: true };
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return { available: false, isSoftwareGl: true };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    const isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return { available: true, isSoftwareGl };
  } catch {
    return { available: false, isSoftwareGl: true };
  }
}

interface CanvasErrorBoundaryState {
  hasError: boolean;
}

class CorridorErrorBoundary extends React.Component<
  { fallback: React.ReactNode; children: React.ReactNode },
  CanvasErrorBoundaryState
> {
  state: CanvasErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): CanvasErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(): void {
    // Graceful silent transition to Luxury Light 2D fallback UI
  }

  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

interface WestviewCorridorExperienceProps {
  config: AppConfig | null;
  apartments: PublicApartmentView[];
  departments: MenuDepartment[];
  activeApartmentContext: { qrId: string; name: string } | null;
  onNavigate: (path: string) => void;
}

export const WestviewCorridorExperience: React.FC<WestviewCorridorExperienceProps> = ({
  config,
  apartments,
  departments,
  activeApartmentContext,
  onNavigate,
}) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const targetZRef = useRef<number>(CORRIDOR_DIMENSIONS.cameraMaxZ - 0.6);
  const pointerLookRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const touchLastYRef = useRef<number | null>(null);
  const touchDragDistanceRef = useRef<number>(0);
  const modalHistoryActiveRef = useRef<boolean>(false);

  const [webglInfo] = useState(() => detectWebGlCapabilities());
  const [contextLost, setContextLost] = useState(false);
  const [viewMode, setViewMode] = useState<'3d' | '2d'>('3d');
  const [dockOpen, setDockOpen] = useState(true);
  const [branamaOpen, setBranamaOpen] = useState(false);
  const [introOpen, setIntroOpen] = useState(false);

  const [reducedMotion, setReducedMotion] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  const [progress, setProgress] = useState(0);
  const [activeZone, setActiveZone] = useState<CorridorZoneId>('foyer');
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selection, setSelection] = useState<CorridorSelection | null>(null);

  // Real Engine 02 public menu data (zero fabricated items or prices)
  const [foodItems, setFoodItems] = useState<PublicMenuItemView[]>([]);
  const [foodCategories, setFoodCategories] = useState<MenuCategory[]>([]);
  const [drinksItems, setDrinksItems] = useState<PublicMenuItemView[]>([]);
  const [drinksCategories, setDrinksCategories] = useState<MenuCategory[]>([]);

  useEffect(() => {
    let cancelled = false;
    async function loadGalleryCatalogues() {
      try {
        const [foodRes, drinksRes] = await Promise.all([
          publicApi.getCatalogue('FOOD'),
          publicApi.getCatalogue('DRINKS'),
        ]);
        if (cancelled) return;
        if (foodRes.ok && foodRes.data) {
          setFoodItems(foodRes.data.items.filter((i) => i.isAvailable));
          setFoodCategories(foodRes.data.categories);
        }
        if (drinksRes.ok && drinksRes.data) {
          setDrinksItems(drinksRes.data.items.filter((i) => i.isAvailable));
          setDrinksCategories(drinksRes.data.categories);
        }
      } catch {
        // Gallery gracefully renders procedural architectural department plates
      }
    }
    void loadGalleryCatalogues();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  const anyModalOpen = Boolean(selection || branamaOpen || introOpen);

  // Lock background page scroll while any preview drawer or modal is open (iOS/Android safety)
  useEffect(() => {
    if (!anyModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [anyModalOpen]);

  // Android hardware/gesture back button closes open corridor modals instead of leaving '/'
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (anyModalOpen && !modalHistoryActiveRef.current) {
      window.history.pushState(
        { ...(window.history.state || {}), westviewCorridorModal: true },
        '',
        window.location.href
      );
      modalHistoryActiveRef.current = true;
    } else if (!anyModalOpen && modalHistoryActiveRef.current) {
      modalHistoryActiveRef.current = false;
      if (window.history.state?.westviewCorridorModal) {
        window.history.back();
      }
    }
  }, [anyModalOpen]);

  useEffect(() => {
    const onPopState = () => {
      if (modalHistoryActiveRef.current) {
        modalHistoryActiveRef.current = false;
        setSelection(null);
        setBranamaOpen(false);
        setIntroOpen(false);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const menuFrames = useMemo(
    () =>
      buildMenuFrameSlots({
        departments,
        foodItems,
        foodCategories,
        drinksItems,
        drinksCategories,
        activeApartmentQrId: activeApartmentContext?.qrId ?? null,
      }),
    [
      departments,
      foodItems,
      foodCategories,
      drinksItems,
      drinksCategories,
      activeApartmentContext?.qrId,
    ]
  );

  const doors = useMemo(() => buildDoorSlots(apartments), [apartments]);

  const hyperFrames = useMemo(
    () => buildHyperFramesSlots(config?.heroImageUrl || null),
    [config?.heroImageUrl]
  );

  const canRender3D = webglInfo.available && !contextLost && viewMode === '3d';

  const jumpToZ = useCallback((nextZ: number) => {
    const clamped = Math.max(
      CORRIDOR_DIMENSIONS.cameraMinZ,
      Math.min(CORRIDOR_DIMENSIONS.cameraMaxZ, nextZ)
    );
    targetZRef.current = clamped;
  }, []);

  const jumpToZone = useCallback(
    (zone: CorridorZoneId) => {
      const preset = CORRIDOR_ZONE_PRESETS.find((p) => p.id === zone);
      if (preset) jumpToZ(preset.targetZ);
    },
    [jumpToZ]
  );

  const handleProgressChange = useCallback((p: number, zone: CorridorZoneId) => {
    setProgress(p);
    setActiveZone(zone);
  }, []);

  const handleSelectFrame = useCallback(
    (frame: CorridorMenuFrameSlot) => {
      // Ignore accidental tap fired at the end of a vertical corridor swipe
      if (touchDragDistanceRef.current > 10) return;
      setSelection({ kind: 'menu_frame', frame });
      if (canRender3D) {
        jumpToZ(frame.position[2] + 3.4);
      }
    },
    [canRender3D, jumpToZ]
  );

  const handleSelectDoor = useCallback(
    (door: CorridorDoorSlot) => {
      // Ignore accidental tap fired at the end of a vertical corridor swipe
      if (touchDragDistanceRef.current > 10) return;
      setSelection({ kind: 'apartment_door', door });
      if (canRender3D) {
        const approachOffset = door.wall === 'end' ? 4.4 : 3.8;
        jumpToZ(door.position[2] + approachOffset);
      }
    },
    [canRender3D, jumpToZ]
  );

  // Desktop mouse wheel / trackpad & mobile touch gesture rail listeners
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || !canRender3D) return;

    const isFromHud = (target: EventTarget | null): boolean =>
      target instanceof Element && Boolean(target.closest('[data-corridor-hud="true"]'));

    const onWheel = (e: WheelEvent) => {
      if (selection || branamaOpen || introOpen || isFromHud(e.target)) return;
      e.preventDefault();
      targetZRef.current -= e.deltaY * 0.0085;
    };

    const onTouchStart = (e: TouchEvent) => {
      if (isFromHud(e.target)) {
        touchLastYRef.current = null;
        return;
      }
      if (e.touches.length === 1) {
        touchLastYRef.current = e.touches[0].clientY;
        touchDragDistanceRef.current = 0;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (selection || branamaOpen || introOpen || isFromHud(e.target)) return;
      if (e.touches.length === 1 && touchLastYRef.current !== null) {
        const dy = touchLastYRef.current - e.touches[0].clientY;
        touchLastYRef.current = e.touches[0].clientY;
        touchDragDistanceRef.current += Math.abs(dy);
        targetZRef.current -= dy * 0.032;
        if (Math.abs(dy) > 2) e.preventDefault();
      }
    };

    const onTouchEnd = () => {
      touchLastYRef.current = null;
      // Clear drag lock on next tick after any trailing synthetic click fires
      window.setTimeout(() => {
        touchDragDistanceRef.current = 0;
      }, 60);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const rect = el.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
      pointerLookRef.current = { x: nx, y: ny };
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    el.addEventListener('pointermove', onPointerMove, { passive: true });

    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      el.removeEventListener('pointermove', onPointerMove);
    };
  }, [canRender3D, selection, branamaOpen, introOpen]);

  // Keyboard shortcuts: W/S/ArrowUp/ArrowDown move along corridor, H toggles dock, Esc closes overlays
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.key === 'Escape') {
        setSelection(null);
        setBranamaOpen(false);
        setIntroOpen(false);
        return;
      }
      if (e.key.toLowerCase() === 'h') {
        setDockOpen((prev) => !prev);
        return;
      }
      if (!canRender3D) return;
      if (e.key === 'ArrowUp' || e.key.toLowerCase() === 'w') {
        e.preventDefault();
        jumpToZ(targetZRef.current - 2.1);
      } else if (e.key === 'ArrowDown' || e.key.toLowerCase() === 's') {
        e.preventDefault();
        jumpToZ(targetZRef.current + 2.1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canRender3D, jumpToZ]);

  const handleSliderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextProgress = Number(e.target.value);
    const span = CORRIDOR_DIMENSIONS.cameraMaxZ - CORRIDOR_DIMENSIONS.cameraMinZ;
    jumpToZ(CORRIDOR_DIMENSIONS.cameraMaxZ - nextProgress * span);
  };

  const activeZoneLabel =
    CORRIDOR_ZONE_PRESETS.find((z) => z.id === activeZone)?.label || 'Arrival Foyer';

  const selectedId =
    selection?.kind === 'menu_frame'
      ? selection.frame?.id ?? null
      : selection?.door?.id ?? null;

  const hoveredLabel = useMemo(() => {
    if (!hoveredId) return null;
    const f = menuFrames.find((m) => m.id === hoveredId);
    if (f) return `${f.heading} · ${f.departmentCode}`;
    const d = doors.find((dr) => dr.id === hoveredId);
    if (d) return `${d.title} · ${d.qrId}`;
    return null;
  }, [hoveredId, menuFrames, doors]);

  const fallbackNode = (
    <CorridorFallback
      reasonLabel={
        !webglInfo.available
          ? '3D WebGL rendering is unavailable on this browser. Showing the interactive architectural directory.'
          : contextLost
          ? 'The 3D graphics context was paused. Showing the interactive architectural directory.'
          : 'Viewing accessible 2D directory mode.'
      }
      menuFrames={menuFrames}
      doors={doors}
      onSelectFrame={handleSelectFrame}
      onSelectDoor={handleSelectDoor}
      onOpenBranama={() => setBranamaOpen(true)}
    />
  );

  return (
    <div className="relative h-[calc(100dvh-4rem-env(safe-area-inset-top))] min-h-[300px] w-full overflow-hidden bg-[#EFE9DF]">
      {!canRender3D ? (
        <div className="h-full overflow-y-auto overscroll-contain">{fallbackNode}</div>
      ) : (
        <div ref={viewportRef} className="relative h-full w-full touch-none select-none">
          <CorridorErrorBoundary fallback={<div className="h-full overflow-y-auto">{fallbackNode}</div>}>
            <Canvas
              shadows={!webglInfo.isSoftwareGl}
              dpr={webglInfo.isSoftwareGl ? 1 : [1, 2]}
              camera={{ fov: 50, near: 0.1, far: 65, position: [0, 1.66, 2.0] }}
              gl={{
                antialias: !webglInfo.isSoftwareGl,
                powerPreference: 'high-performance',
              }}
              onCreated={({ gl }) => {
                const canvas = gl.domElement;
                const onLost = (e: Event) => {
                  e.preventDefault();
                  setContextLost(true);
                };
                const onRestored = () => {
                  setContextLost(false);
                };
                canvas.addEventListener('webglcontextlost', onLost, false);
                canvas.addEventListener('webglcontextrestored', onRestored, false);
              }}
            >
              <CorridorScene
                menuFrames={menuFrames}
                doors={doors}
                targetZRef={targetZRef}
                pointerLookRef={pointerLookRef}
                reducedMotion={reducedMotion}
                isSoftwareGl={webglInfo.isSoftwareGl}
                selectedId={selectedId}
                hoveredId={hoveredId}
                onHoverChange={setHoveredId}
                onSelectFrame={handleSelectFrame}
                onSelectDoor={handleSelectDoor}
                onProgressChange={handleProgressChange}
              />
            </Canvas>
          </CorridorErrorBoundary>

          {/* Minimal Top-Left Architectural Title & Current Zone Label (Zero Pill Clutter) */}
          <div
            data-corridor-hud="true"
            className="pointer-events-none absolute left-[max(0.75rem,env(safe-area-inset-left))] top-3 z-10 max-w-[calc(100vw-1.5rem)] sm:left-6 sm:top-5"
          >
            <div className="border border-[rgba(22,48,38,0.14)] bg-[#FAF8F4]/92 px-3.5 py-2 sm:px-4 sm:py-2.5">
              <p className="truncate text-[10px] font-medium tracking-wider text-[#9A7D43] sm:text-[11px]">
                {config?.tenantName || 'WESTVIEW LUXURY APARTMENTS'}
                <span className="mx-1.5 text-[#D9CEB8]" aria-hidden="true">
                  ·
                </span>
                <span>{config?.city || 'Sapele, Delta State'}</span>
              </p>
              <h1 className="font-display text-lg font-medium leading-tight text-[#163026] sm:text-2xl">
                {activeZoneLabel}
              </h1>
              {hoveredLabel && (
                <p className="mt-0.5 truncate text-xs text-[#5C605D]">{hoveredLabel}</p>
              )}
            </div>
          </div>

          {/* Subtle Hint when at Entrance & Controls Open */}
          {progress < 0.08 && !selection && (
            <div className="pointer-events-none absolute right-[max(1rem,env(safe-area-inset-right))] top-4 z-10 hidden sm:block sm:right-6 sm:top-5">
              <div className="border border-[rgba(22,48,38,0.14)] bg-[#FAF8F4]/92 px-3.5 py-2 text-xs text-[#5C605D]">
                Scroll or swipe to walk · Click any frame or door
              </div>
            </div>
          )}

          {/* Unified Collapsible Bottom Control Dock (Zero Viewport Occlusion + Safe-Area Insets) */}
          <div
            data-corridor-hud="true"
            className="pointer-events-none absolute bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-1/2 z-20 flex w-[min(920px,calc(100vw-max(1.5rem,env(safe-area-inset-left)+env(safe-area-inset-right))))] -translate-x-1/2 flex-col items-center"
          >
            <button
              type="button"
              onClick={() => setDockOpen((prev) => !prev)}
              aria-expanded={dockOpen}
              className="pointer-events-auto inline-flex min-h-[40px] items-center gap-1.5 border border-b-0 border-[rgba(22,48,38,0.16)] bg-[#FAF8F4]/94 px-4 text-[11px] font-medium text-[#163026] hover:bg-[#F3EFE7] sm:min-h-[34px] sm:px-3.5"
            >
              {dockOpen ? (
                <>
                  <ChevronDown className="h-3.5 w-3.5" />
                  <span>Hide Controls</span>
                </>
              ) : (
                <>
                  <ChevronUp className="h-3.5 w-3.5" />
                  <span>Show Controls</span>
                </>
              )}
            </button>

            {dockOpen && (
              <div className="pointer-events-auto w-full border border-[rgba(22,48,38,0.18)] bg-[#FAF8F4]/95 px-2.5 py-2 sm:px-4 sm:py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 sm:flex-nowrap sm:gap-4">
                  {/* Zone Navigation Buttons */}
                  <div className="flex items-center gap-1">
                    {CORRIDOR_ZONE_PRESETS.map((z) => {
                      const active = activeZone === z.id;
                      return (
                        <button
                          key={z.id}
                          type="button"
                          onClick={() => jumpToZone(z.id)}
                          className={`min-h-[44px] px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 sm:min-h-[38px] sm:px-3 ${
                            active
                              ? 'bg-[#163026] text-[#FAF8F4]'
                              : 'border border-[rgba(22,48,38,0.14)] bg-[#F3EFE7] text-[#163026] hover:border-[#163026]'
                          }`}
                        >
                          {z.id === 'foyer'
                            ? 'Foyer'
                            : z.id === 'gallery'
                            ? 'Gallery'
                            : 'Doors'}
                        </button>
                      );
                    })}
                  </div>

                  {/* Corridor Walk Scrubber */}
                  <div className="order-3 flex w-full items-center gap-2.5 sm:order-none sm:flex-1">
                    <span className="text-[11px] text-[#5C605D] whitespace-nowrap">
                      Entry
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={progress}
                      onChange={handleSliderChange}
                      aria-label="Move through the Westview corridor"
                      className="h-6 w-full cursor-pointer accent-[#163026] sm:h-2"
                    />
                    <span className="text-[11px] text-[#5C605D] whitespace-nowrap">
                      Suites
                    </span>
                  </div>

                  {/* Utility Actions: Intro Media Slot, 2D Switch, Branama AI */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setIntroOpen(true)}
                      aria-label="Open arrival media sequence slot"
                      title="Arrival sequence media slot"
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center border border-[rgba(22,48,38,0.16)] bg-[#F3EFE7] px-2.5 text-xs font-medium text-[#163026] hover:border-[#163026] whitespace-nowrap sm:min-h-[38px] sm:min-w-0"
                    >
                      <Film className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('2d')}
                      aria-label="Switch to 2D directory view"
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 border border-[rgba(22,48,38,0.16)] bg-[#F3EFE7] px-2.5 text-xs font-medium text-[#163026] hover:border-[#163026] whitespace-nowrap sm:min-h-[38px] sm:min-w-0"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">2D View</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setBranamaOpen(true)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 bg-[#163026] px-3 text-xs font-medium text-[#FAF8F4] hover:bg-[#214436] whitespace-nowrap sm:min-h-[38px]"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Branama AI</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Return to 3D button when user voluntarily toggled 2D fallback mode */}
      {!canRender3D && webglInfo.available && !contextLost && (
        <div className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-[max(1rem,env(safe-area-inset-right))] z-30">
          <button
            type="button"
            onClick={() => setViewMode('3d')}
            className="inline-flex min-h-[44px] items-center gap-2 border border-[#163026] bg-[#163026] px-4 text-xs font-medium text-[#FAF8F4] shadow-md hover:bg-[#214436]"
          >
            Return to 3D Corridor
          </button>
        </div>
      )}

      {/* Selection Sheet: Menu Frame OR Apartment Door (Milestone 1 Transition Preview) */}
      {selection && (
        <div
          className="fixed inset-0 z-40 flex items-end justify-center bg-[#0F221B]/35 p-0 sm:items-center sm:p-6"
          role="dialog"
          aria-modal="true"
          onClick={() => setSelection(null)}
        >
          <div
            className="max-h-[90dvh] w-full max-w-lg overflow-y-auto overscroll-contain border border-[rgba(22,48,38,0.18)] bg-[#FAF8F4] pb-[max(0.75rem,env(safe-area-inset-bottom))] text-[#1D211F] shadow-xl sm:pb-0"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-[rgba(22,48,38,0.12)] bg-[#FAF8F4] px-5 py-4 sm:px-6">
              <div>
                <p className="text-xs font-medium tracking-wider text-[#9A7D43]">
                  {selection.kind === 'menu_frame'
                    ? `${selection.frame?.departmentCode} Gallery Frame`
                    : `${selection.door?.qrId} · Residence Entrance`}
                </p>
                <h2 className="mt-1 font-display text-2xl font-medium text-[#163026]">
                  {selection.kind === 'menu_frame'
                    ? selection.frame?.heading
                    : selection.door?.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSelection(null)}
                aria-label="Close preview"
                className="inline-flex h-11 w-11 items-center justify-center border border-[rgba(22,48,38,0.16)] text-[#163026] hover:bg-[#F3EFE7]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {selection.kind === 'menu_frame' && selection.frame && (
              <div className="space-y-4 p-6">
                <MediaFrame
                  src={selection.frame.imageUrl}
                  alt={selection.frame.altText}
                  aspectClass="aspect-[16/9]"
                  fallbackLabel={selection.frame.heading}
                  fallbackSublabel={
                    selection.frame.imageUrl
                      ? selection.frame.sublabel
                      : 'Media slot awaiting approved menu photography'
                  }
                  tone={selection.frame.departmentCode === 'DRINKS' ? 'forest' : 'light'}
                />
                <div className="flex items-baseline justify-between gap-4 text-sm">
                  <span className="text-[#5C605D]">{selection.frame.sublabel}</span>
                  {selection.frame.priceLabel && (
                    <span className="font-medium text-[#163026] tabular-nums">
                      {selection.frame.priceLabel}
                    </span>
                  )}
                </div>
                <div className="flex flex-col gap-2.5 pt-2 sm:flex-row">
                  <button
                    type="button"
                    onClick={() => onNavigate(selection.frame!.routePath)}
                    className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 bg-[#163026] px-5 text-sm font-medium text-[#FAF8F4] hover:bg-[#214436]"
                  >
                    <span>
                      Open {selection.frame.departmentCode === 'FOOD' ? 'Food' : 'Drinks'} Menu
                    </span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelection(null)}
                    className="inline-flex min-h-[46px] items-center justify-center border border-[rgba(22,48,38,0.2)] px-5 text-sm font-medium text-[#163026] hover:bg-[#F3EFE7]"
                  >
                    Continue Walking
                  </button>
                </div>
              </div>
            )}

            {selection.kind === 'apartment_door' && selection.door && (
              <div className="space-y-4 p-6">
                <MediaFrame
                  src={selection.door.apartment?.photos[0]?.url}
                  alt={selection.door.apartment?.photos[0]?.altText || selection.door.title}
                  aspectClass="aspect-[16/9]"
                  fallbackLabel={selection.door.title}
                  fallbackSublabel={`Residence ${selection.door.numberLabel} · ${selection.door.qrId}`}
                  tone="forest"
                />
                <p className="text-sm leading-relaxed text-[#5C605D]">
                  {selection.door.description}
                </p>
                <div className="flex items-center justify-between border-t border-[rgba(22,48,38,0.1)] pt-3 text-xs text-[#5C605D]">
                  <span>{selection.door.categoryLabel}</span>
                  <span className="font-medium text-[#163026] tabular-nums">
                    {formatNgnPrice(
                      selection.door.apartment?.nightlyPrice ?? null,
                      selection.door.apartment?.currency || 'NGN'
                    )}
                  </span>
                </div>
                <p className="text-[11px] text-[#5C605D]">
                  {hyperFrames.walkthrough.label}: awaiting rendered walkthrough media asset.
                </p>
                <div className="flex flex-col gap-2.5 pt-1 sm:flex-row">
                  <button
                    type="button"
                    onClick={() => onNavigate(selection.door!.routePath)}
                    className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 bg-[#163026] px-5 text-sm font-medium text-[#FAF8F4] hover:bg-[#214436]"
                  >
                    <span>Enter Residence Page</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelection(null)}
                    className="inline-flex min-h-[46px] items-center justify-center border border-[rgba(22,48,38,0.2)] px-5 text-sm font-medium text-[#163026] hover:bg-[#F3EFE7]"
                  >
                    Back to Corridor
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* HyperFrames Media-Production Slot Preview (Zero autoplay audio, zero fake videos) */}
      {introOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F221B]/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="hyperframes-slot-title"
          onClick={() => setIntroOpen(false)}
        >
          <div
            className="max-h-[90dvh] w-full max-w-lg overflow-y-auto overscroll-contain border border-[rgba(22,48,38,0.2)] bg-[#FAF8F4] pb-[max(0.75rem,env(safe-area-inset-bottom))] text-[#1D211F] shadow-xl sm:pb-0"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-[rgba(22,48,38,0.12)] bg-[#FAF8F4] px-5 py-4 sm:px-6">
              <div>
                <p className="text-xs font-medium tracking-wider text-[#9A7D43]">
                  HyperFrames Media Layer
                </p>
                <h2
                  id="hyperframes-slot-title"
                  className="mt-1 font-display text-2xl font-medium text-[#163026]"
                >
                  Cinematic Sequence Slots
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIntroOpen(false)}
                aria-label="Close media slots"
                className="inline-flex h-11 w-11 items-center justify-center border border-[rgba(22,48,38,0.16)] text-[#163026] hover:bg-[#F3EFE7]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="divide-y divide-[rgba(22,48,38,0.1)] p-6">
              {Object.values(hyperFrames).map((slot) => (
                <div key={slot.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex items-baseline justify-between gap-3">
                    <h3 className="text-sm font-medium text-[#163026]">{slot.label}</h3>
                    <span className="text-[11px] text-[#5C605D]">
                      {slot.status === 'ready' ? 'Video Ready' : 'Awaiting Asset'}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[#5C605D]">
                    {slot.notes}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Persistent Branama AI Access Point Sheet */}
      <BranamaAccessSheet
        open={branamaOpen}
        doors={doors}
        activeApartmentContext={activeApartmentContext}
        onClose={() => setBranamaOpen(false)}
        onJumpToZone={jumpToZone}
        onNavigate={onNavigate}
      />
    </div>
  );
};
