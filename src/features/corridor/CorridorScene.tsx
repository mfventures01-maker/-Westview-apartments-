import { useFrame, useThree } from '@react-three/fiber';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CORRIDOR_DIMENSIONS, resolveZoneFromZ } from './sceneLayout';
import {
  createCorridorTextureSet,
  createDoorPlaqueTexture,
  createGalleryCardTexture,
  createZoneSignTexture,
  type CorridorTextureSet,
} from './textures';
import type { CorridorDoorSlot, CorridorMenuFrameSlot, CorridorZoneId } from './types';

// Pre-allocated math helpers to keep zero GC allocations inside useFrame
const _lookTarget = new THREE.Vector3();

/**
 * Procedural PMREM studio environment so high-metalness brushed brass
 * reflects warm architectural light naturally without external HDR downloads.
 */
const StudioEnvironment: React.FC = () => {
  const { gl, scene } = useThree();

  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();

    return () => {
      scene.environment = null;
      envTarget.dispose();
    };
  }, [gl, scene]);

  return null;
};

/**
 * Smooth exponential damping camera rail controller along the corridor Z axis.
 * - Supports mouse wheel, trackpad scroll, touch swipe/drag, keyboard W/S/Arrows,
 *   and external zone jump commands via targetZRef.
 * - Respects prefers-reduced-motion.
 */
const CorridorCameraRig: React.FC<{
  targetZRef: React.MutableRefObject<number>;
  pointerLookRef: React.MutableRefObject<{ x: number; y: number }>;
  reducedMotion: boolean;
  onProgressChange: (progress: number, zone: CorridorZoneId) => void;
}> = ({ targetZRef, pointerLookRef, reducedMotion, onProgressChange }) => {
  const { camera, size } = useThree();
  const currentZRef = useRef(targetZRef.current);
  const currentYawRef = useRef(0);
  const currentPitchRef = useRef(0);
  const lastReportRef = useRef<{ p: number; z: CorridorZoneId }>({
    p: -1,
    z: 'foyer',
  });

  // Widen vertical FOV gently on narrow portrait phones so left/right gallery walls
  // and flanking apartment doors stay clearly framed instead of collapsing into a tunnel.
  useEffect(() => {
    if (camera instanceof THREE.PerspectiveCamera) {
      const aspect = size.width / Math.max(1, size.height);
      const responsiveFov =
        aspect >= 1.25
          ? 50
          : THREE.MathUtils.clamp(50 + (1.25 - aspect) * 28, 50, 72);
      if (Math.abs(camera.fov - responsiveFov) > 0.25) {
        camera.fov = responsiveFov;
        camera.updateProjectionMatrix();
      }
    }
  }, [camera, size.width, size.height]);

  useEffect(() => {
    camera.position.set(0, CORRIDOR_DIMENSIONS.cameraEyeY, currentZRef.current);
    camera.lookAt(0, CORRIDOR_DIMENSIONS.cameraEyeY - 0.05, currentZRef.current - 10);
  }, [camera]);

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const targetZ = THREE.MathUtils.clamp(
      targetZRef.current,
      CORRIDOR_DIMENSIONS.cameraMinZ,
      CORRIDOR_DIMENSIONS.cameraMaxZ
    );
    targetZRef.current = targetZ;

    if (reducedMotion) {
      currentZRef.current = targetZ;
      currentYawRef.current = 0;
      currentPitchRef.current = 0;
    } else {
      currentZRef.current = THREE.MathUtils.damp(currentZRef.current, targetZ, 5.2, dt);
      const desiredYaw = -pointerLookRef.current.x * 0.24;
      const desiredPitch = -pointerLookRef.current.y * 0.06;
      currentYawRef.current = THREE.MathUtils.damp(currentYawRef.current, desiredYaw, 4.0, dt);
      currentPitchRef.current = THREE.MathUtils.damp(
        currentPitchRef.current,
        desiredPitch,
        4.0,
        dt
      );
    }

    const breath = reducedMotion ? 0 : Math.sin(state.clock.elapsedTime * 0.7) * 0.008;
    const zPos = currentZRef.current;
    camera.position.set(0, CORRIDOR_DIMENSIONS.cameraEyeY + breath, zPos);

    _lookTarget.set(
      Math.sin(currentYawRef.current) * 8.5,
      CORRIDOR_DIMENSIONS.cameraEyeY - 0.04 + Math.sin(currentPitchRef.current) * 5.0,
      zPos - Math.cos(currentYawRef.current) * 8.5
    );
    camera.lookAt(_lookTarget);

    const span = CORRIDOR_DIMENSIONS.cameraMaxZ - CORRIDOR_DIMENSIONS.cameraMinZ;
    const progress = THREE.MathUtils.clamp(
      (CORRIDOR_DIMENSIONS.cameraMaxZ - zPos) / span,
      0,
      1
    );
    const zone = resolveZoneFromZ(zPos);
    if (
      Math.abs(progress - lastReportRef.current.p) > 0.004 ||
      zone !== lastReportRef.current.z
    ) {
      lastReportRef.current = { p: progress, z: zone };
      onProgressChange(progress, zone);
    }
  });

  return null;
};

/**
 * Physical wall-mounted gallery frame displaying real Engine 02 photography when
 * available, or a linen-and-brass architectural gallery plate fallback otherwise.
 */
const MenuGalleryFrame: React.FC<{
  slot: CorridorMenuFrameSlot;
  textures: CorridorTextureSet;
  maxAnisotropy: number;
  isSelected: boolean;
  isHovered: boolean;
  onHoverChange: (id: string | null) => void;
  onSelect: (slot: CorridorMenuFrameSlot) => void;
}> = ({
  slot,
  textures,
  maxAnisotropy,
  isSelected,
  isHovered,
  onHoverChange,
  onSelect,
}) => {
  const frameRef = useRef<THREE.Group>(null);
  const [loadedPhoto, setLoadedPhoto] = useState<THREE.Texture | null>(null);

  const fallbackTexture = useMemo(
    () =>
      createGalleryCardTexture({
        departmentCode: slot.departmentCode,
        heading: slot.heading,
        sublabel: slot.sublabel,
        priceLabel: slot.priceLabel,
        slotIndex: slot.slotIndex,
        maxAnisotropy,
      }),
    [slot.departmentCode, slot.heading, slot.sublabel, slot.priceLabel, slot.slotIndex, maxAnisotropy]
  );

  useEffect(() => {
    return () => {
      fallbackTexture.dispose();
    };
  }, [fallbackTexture]);

  useEffect(() => {
    if (!slot.imageUrl) {
      setLoadedPhoto(null);
      return;
    }
    let cancelled = false;
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    loader.load(
      slot.imageUrl,
      (tex) => {
        if (cancelled) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = Math.min(maxAnisotropy, 8);
        tex.needsUpdate = true;
        setLoadedPhoto(tex);
      },
      undefined,
      () => {
        if (!cancelled) setLoadedPhoto(null);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [slot.imageUrl, maxAnisotropy]);

  useEffect(() => {
    return () => {
      loadedPhoto?.dispose();
    };
  }, [loadedPhoto]);

  useFrame((_, rawDelta) => {
    if (!frameRef.current) return;
    const dt = Math.min(rawDelta, 0.05);
    const targetZ = isSelected ? 0.08 : isHovered ? 0.045 : 0;
    frameRef.current.position.z = THREE.MathUtils.damp(
      frameRef.current.position.z,
      targetZ,
      10,
      dt
    );
  });

  const w = slot.width;
  const h = slot.height;
  const border = 0.085;
  const artW = w - 0.24;
  const artH = h - 0.24;
  const active = isHovered || isSelected;
  const artworkTex = loadedPhoto || fallbackTexture;

  return (
    <group position={slot.position} rotation={[0, slot.rotationY, 0]}>
      <group ref={frameRef}>
        {/* Outer brushed brass bevel frame rails (4-part composite) */}
        <mesh position={[0, h / 2 - border / 2, 0.045]} castShadow>
          <boxGeometry args={[w, border, 0.08]} />
          <meshPhysicalMaterial
            color={active ? '#C9AE71' : '#A98C4E'}
            metalness={0.88}
            roughness={0.28}
            roughnessMap={textures.brassRoughness}
          />
        </mesh>
        <mesh position={[0, -h / 2 + border / 2, 0.045]} castShadow>
          <boxGeometry args={[w, border, 0.08]} />
          <meshPhysicalMaterial
            color={active ? '#C9AE71' : '#A98C4E'}
            metalness={0.88}
            roughness={0.28}
            roughnessMap={textures.brassRoughness}
          />
        </mesh>
        <mesh position={[-w / 2 + border / 2, 0, 0.045]} castShadow>
          <boxGeometry args={[border, h - border * 2, 0.08]} />
          <meshPhysicalMaterial
            color={active ? '#C9AE71' : '#A98C4E'}
            metalness={0.88}
            roughness={0.28}
            roughnessMap={textures.brassRoughness}
          />
        </mesh>
        <mesh position={[w / 2 - border / 2, 0, 0.045]} castShadow>
          <boxGeometry args={[border, h - border * 2, 0.08]} />
          <meshPhysicalMaterial
            color={active ? '#C9AE71' : '#A98C4E'}
            metalness={0.88}
            roughness={0.28}
            roughnessMap={textures.brassRoughness}
          />
        </mesh>

        {/* Backing walnut panel */}
        <mesh position={[0, 0, 0.02]}>
          <boxGeometry args={[w - border, h - border, 0.035]} />
          <meshStandardMaterial
            map={textures.walnutColor}
            roughnessMap={textures.walnutRoughness}
            roughness={0.62}
            metalness={0.04}
          />
        </mesh>

        {/* Linen gallery matte */}
        <mesh position={[0, 0, 0.041]}>
          <planeGeometry args={[w - border * 2, h - border * 2]} />
          <meshStandardMaterial color="#FAF7F1" roughness={0.92} metalness={0} />
        </mesh>

        {/* Artwork / Menu photograph surface */}
        <mesh position={[0, 0, 0.045]}>
          <planeGeometry args={[artW, artH]} />
          <meshStandardMaterial
            map={artworkTex}
            roughness={0.55}
            metalness={0.02}
            emissive={active ? '#2E2514' : '#000000'}
            emissiveIntensity={active ? 0.16 : 0}
          />
        </mesh>

        {/* Subtle museum glass glazing */}
        <mesh position={[0, 0, 0.062]} renderOrder={2}>
          <planeGeometry args={[artW + 0.02, artH + 0.02]} />
          <meshStandardMaterial
            color="#FFFFFF"
            transparent
            opacity={0.08}
            roughness={0.08}
            metalness={0.2}
            depthWrite={false}
          />
        </mesh>

        {/* Brass museum picture light mounted above frame */}
        <group position={[0, h / 2 + 0.14, 0.16]}>
          <mesh position={[0, 0, -0.09]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.016, 0.016, 0.18, 12]} />
            <meshStandardMaterial color="#A98C4E" metalness={0.9} roughness={0.26} />
          </mesh>
          <mesh rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.028, 0.028, 0.68, 16]} />
            <meshStandardMaterial color="#B5985A" metalness={0.9} roughness={0.24} />
          </mesh>
          <mesh position={[0, -0.022, 0]}>
            <boxGeometry args={[0.62, 0.01, 0.032]} />
            <meshStandardMaterial
              color="#FFF6DF"
              emissive="#FFDF9E"
              emissiveIntensity={active ? 2.1 : 1.45}
              roughness={0.2}
            />
          </mesh>
        </group>

        {/* Interactive wall placard beneath frame */}
        <mesh position={[0, -h / 2 - 0.14, 0.025]}>
          <boxGeometry args={[0.48, 0.08, 0.02]} />
          <meshStandardMaterial
            color={slot.departmentCode === 'DRINKS' ? '#163026' : '#E8DFCE'}
            roughness={0.5}
            metalness={0.18}
          />
        </mesh>

        {/* Invisible simplified hit proxy for fast raycasting & touch selection */}
        <mesh
          position={[0, 0, 0.08]}
          onPointerOver={(e) => {
            if (e.pointerType === 'touch') return;
            e.stopPropagation();
            onHoverChange(slot.id);
          }}
          onPointerOut={(e) => {
            if (e.pointerType === 'touch') return;
            onHoverChange(null);
          }}
          onClick={(e) => {
            e.stopPropagation();
            onSelect(slot);
          }}
        >
          <boxGeometry args={[w + 0.16, h + 0.2, 0.18]} />
          <meshBasicMaterial visible={false} />
        </mesh>
      </group>
    </group>
  );
};

/**
 * Composite 10+ part architectural apartment entrance door with hinged walnut leaf,
 * brushed brass hardware, transom fanlight, illuminated residence plaque, and sconces.
 */
const ApartmentEntranceDoor: React.FC<{
  door: CorridorDoorSlot;
  textures: CorridorTextureSet;
  maxAnisotropy: number;
  isHovered: boolean;
  isSelected: boolean;
  reducedMotion: boolean;
  onHoverChange: (id: string | null) => void;
  onSelect: (door: CorridorDoorSlot) => void;
}> = ({
  door,
  textures,
  maxAnisotropy,
  isHovered,
  isSelected,
  reducedMotion,
  onHoverChange,
  onSelect,
}) => {
  const leafPivotRef = useRef<THREE.Group>(null);
  const plaqueTex = useMemo(
    () => createDoorPlaqueTexture(door.numberLabel, door.qrId, maxAnisotropy),
    [door.numberLabel, door.qrId, maxAnisotropy]
  );

  useEffect(() => {
    return () => {
      plaqueTex.dispose();
    };
  }, [plaqueTex]);

  useFrame((_, rawDelta) => {
    if (!leafPivotRef.current) return;
    const dt = Math.min(rawDelta, 0.05);
    // Hinged door swings slightly open inward on hover, wider on selection
    const targetAngle = isSelected ? 0.52 : isHovered ? 0.08 : 0;
    if (reducedMotion) {
      leafPivotRef.current.rotation.y = targetAngle;
    } else {
      leafPivotRef.current.rotation.y = THREE.MathUtils.damp(
        leafPivotRef.current.rotation.y,
        targetAngle,
        5.5,
        dt
      );
    }
  });

  const isEndDoor = door.wall === 'end';
  const doorW = isEndDoor ? 1.48 : 1.18;
  const doorH = isEndDoor ? 2.58 : 2.38;
  const casingW = 0.14;
  const transomH = 0.42;
  const active = isHovered || isSelected;

  return (
    <group position={door.position} rotation={[0, door.rotationY, 0]}>
      {/* Warm golden interior reveal backing visible as door leaf swings open */}
      <mesh position={[0, doorH / 2, 0.005]}>
        <planeGeometry args={[doorW, doorH]} />
        <meshStandardMaterial
          color="#FFF1CE"
          emissive="#F4C772"
          emissiveIntensity={active ? 1.35 : 0.42}
          roughness={0.85}
        />
      </mesh>

      {/* Marble threshold plinth seated flush at y = 0 */}
      <mesh position={[0, 0.015, 0.16]} receiveShadow>
        <boxGeometry args={[doorW + casingW * 2 + 0.16, 0.03, 0.34]} />
        <meshStandardMaterial color="#D9CEB8" roughness={0.28} metalness={0.05} />
      </mesh>

      {/* Brass threshold strip inlay */}
      <mesh position={[0, 0.032, 0.24]}>
        <boxGeometry args={[doorW + 0.08, 0.006, 0.04]} />
        <meshStandardMaterial color="#B5985A" metalness={0.92} roughness={0.24} />
      </mesh>

      {/* Outer deep forest-green architectural architrave casing (left, right, head) */}
      <mesh position={[-(doorW / 2 + casingW / 2), (doorH + transomH) / 2, 0.08]} castShadow>
        <boxGeometry args={[casingW, doorH + transomH + 0.14, 0.16]} />
        <meshStandardMaterial color="#163026" roughness={0.42} metalness={0.08} />
      </mesh>
      <mesh position={[doorW / 2 + casingW / 2, (doorH + transomH) / 2, 0.08]} castShadow>
        <boxGeometry args={[casingW, doorH + transomH + 0.14, 0.16]} />
        <meshStandardMaterial color="#163026" roughness={0.42} metalness={0.08} />
      </mesh>
      <mesh position={[0, doorH + transomH + 0.08, 0.095]} castShadow>
        <boxGeometry args={[doorW + casingW * 2 + 0.12, 0.18, 0.19]} />
        <meshStandardMaterial color="#163026" roughness={0.42} metalness={0.08} />
      </mesh>

      {/* Brushed brass shadow-gap reveal trim */}
      <mesh position={[0, doorH + 0.02, 0.09]}>
        <boxGeometry args={[doorW + 0.06, 0.045, 0.12]} />
        <meshStandardMaterial
          color="#B5985A"
          metalness={0.92}
          roughness={0.22}
          roughnessMap={textures.brassRoughness}
        />
      </mesh>

      {/* Illuminated frosted glass transom fanlight above door */}
      <mesh position={[0, doorH + transomH / 2 + 0.02, 0.05]}>
        <planeGeometry args={[doorW - 0.04, transomH - 0.08]} />
        <meshStandardMaterial
          color="#F7ECD6"
          emissive="#E8C782"
          emissiveIntensity={active ? 0.9 : 0.42}
          roughness={0.25}
          metalness={0.08}
        />
      </mesh>
      {/* Brass transom mullion bar */}
      <mesh position={[0, doorH + transomH / 2 + 0.02, 0.068]}>
        <boxGeometry args={[0.028, transomH - 0.06, 0.03]} />
        <meshStandardMaterial color="#A98C4E" metalness={0.9} roughness={0.24} />
      </mesh>

      {/* Hinged walnut solid-core door leaf pivoted at left jamb */}
      <group ref={leafPivotRef} position={[-doorW / 2, 0.03, 0.06]}>
        {/* Main door leaf */}
        <mesh position={[doorW / 2, (doorH - 0.03) / 2, 0]} castShadow receiveShadow>
          <boxGeometry args={[doorW - 0.015, doorH - 0.03, 0.065]} />
          <meshStandardMaterial
            map={textures.walnutColor}
            roughnessMap={textures.walnutRoughness}
            roughness={0.56}
            metalness={0.05}
          />
        </mesh>

        {/* Upper raised architectural panel moulding */}
        <mesh position={[doorW / 2, doorH * 0.65, 0.038]}>
          <boxGeometry args={[doorW - 0.26, doorH * 0.36, 0.018]} />
          <meshStandardMaterial
            color="#3D2B1F"
            roughness={0.48}
            metalness={0.04}
          />
        </mesh>
        <mesh position={[doorW / 2, doorH * 0.65, 0.048]}>
          <boxGeometry args={[doorW - 0.36, doorH * 0.31, 0.012]} />
          <meshStandardMaterial
            color="#A98C4E"
            metalness={0.86}
            roughness={0.3}
          />
        </mesh>
        <mesh position={[doorW / 2, doorH * 0.65, 0.055]}>
          <boxGeometry args={[doorW - 0.39, doorH * 0.295, 0.008]} />
          <meshStandardMaterial
            map={textures.walnutColor}
            roughness={0.55}
            metalness={0.04}
          />
        </mesh>

        {/* Lower raised architectural panel */}
        <mesh position={[doorW / 2, doorH * 0.24, 0.038]}>
          <boxGeometry args={[doorW - 0.26, doorH * 0.27, 0.018]} />
          <meshStandardMaterial color="#3D2B1F" roughness={0.48} metalness={0.04} />
        </mesh>

        {/* Brushed brass lever handle, sculpted backplate & keyhole escutcheon */}
        <group position={[doorW - 0.16, 1.04, 0.048]}>
          <mesh>
            <boxGeometry args={[0.055, 0.22, 0.014]} />
            <meshStandardMaterial
              color={active ? '#D4B97B' : '#B5985A'}
              metalness={0.95}
              roughness={0.2}
            />
          </mesh>
          <mesh position={[-0.06, 0.04, 0.042]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.013, 0.013, 0.14, 12]} />
            <meshStandardMaterial color="#C8AC6D" metalness={0.95} roughness={0.18} />
          </mesh>
          <mesh position={[0, -0.05, 0.01]}>
            <cylinderGeometry args={[0.012, 0.012, 0.016, 12]} />
            <meshStandardMaterial color="#1A1A1A" roughness={0.5} metalness={0.4} />
          </mesh>
        </group>

        {/* Brass kick plate */}
        <mesh position={[doorW / 2, 0.12, 0.036]}>
          <boxGeometry args={[doorW - 0.06, 0.16, 0.008]} />
          <meshStandardMaterial color="#A98C4E" metalness={0.9} roughness={0.28} />
        </mesh>
      </group>

      {/* Residence number & QR ID architectural wall plaque */}
      <group position={[doorW / 2 + casingW + 0.24, 1.72, 0.045]}>
        <mesh>
          <boxGeometry args={[0.36, 0.2, 0.025]} />
          <meshStandardMaterial color="#B5985A" metalness={0.88} roughness={0.24} />
        </mesh>
        <mesh position={[0, 0, 0.015]}>
          <planeGeometry args={[0.32, 0.16]} />
          <meshStandardMaterial
            map={plaqueTex}
            emissive="#B89D63"
            emissiveIntensity={active ? 0.35 : 0.12}
            roughness={0.35}
          />
        </mesh>
      </group>

      {/* Twin flanking architectural brass cylinder wall sconces */}
      {[-1, 1].map((side) => (
        <group
          key={side}
          position={[side * (doorW / 2 + casingW + 0.24), 2.18, 0.095]}
        >
          <mesh>
            <boxGeometry args={[0.06, 0.18, 0.04]} />
            <meshStandardMaterial color="#A98C4E" metalness={0.9} roughness={0.26} />
          </mesh>
          <mesh position={[0, 0, 0.06]}>
            <cylinderGeometry args={[0.042, 0.042, 0.34, 14]} />
            <meshStandardMaterial color="#B5985A" metalness={0.88} roughness={0.24} />
          </mesh>
          <mesh position={[0, 0.17, 0.06]}>
            <cylinderGeometry args={[0.036, 0.036, 0.03, 12]} />
            <meshStandardMaterial
              color="#FFF4D8"
              emissive="#FFD584"
              emissiveIntensity={active ? 2.4 : 1.7}
            />
          </mesh>
          <mesh position={[0, -0.17, 0.06]}>
            <cylinderGeometry args={[0.036, 0.036, 0.03, 12]} />
            <meshStandardMaterial
              color="#FFF4D8"
              emissive="#FFD584"
              emissiveIntensity={active ? 2.4 : 1.7}
            />
          </mesh>
        </group>
      ))}

      {/* Simplified hit proxy covering door & plaque for effortless click/touch */}
      <mesh
        position={[0, (doorH + transomH) / 2, 0.12]}
        onPointerOver={(e) => {
          if (e.pointerType === 'touch') return;
          e.stopPropagation();
          onHoverChange(door.id);
        }}
        onPointerOut={(e) => {
          if (e.pointerType === 'touch') return;
          onHoverChange(null);
        }}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(door);
        }}
      >
        <boxGeometry args={[doorW + casingW * 2 + 0.36, doorH + transomH, 0.28]} />
        <meshBasicMaterial visible={false} />
      </mesh>
    </group>
  );
};

export interface CorridorSceneProps {
  menuFrames: CorridorMenuFrameSlot[];
  doors: CorridorDoorSlot[];
  targetZRef: React.MutableRefObject<number>;
  pointerLookRef: React.MutableRefObject<{ x: number; y: number }>;
  reducedMotion: boolean;
  isSoftwareGl: boolean;
  selectedId: string | null;
  hoveredId: string | null;
  onHoverChange: (id: string | null) => void;
  onSelectFrame: (frame: CorridorMenuFrameSlot) => void;
  onSelectDoor: (door: CorridorDoorSlot) => void;
  onProgressChange: (progress: number, zone: CorridorZoneId) => void;
}

export const CorridorScene: React.FC<CorridorSceneProps> = ({
  menuFrames,
  doors,
  targetZRef,
  pointerLookRef,
  reducedMotion,
  isSoftwareGl,
  selectedId,
  hoveredId,
  onHoverChange,
  onSelectFrame,
  onSelectDoor,
  onProgressChange,
}) => {
  const { gl } = useThree();
  const maxAnisotropy = useMemo(() => gl.capabilities.getMaxAnisotropy(), [gl]);

  const textures = useMemo(
    () => createCorridorTextureSet(maxAnisotropy),
    [maxAnisotropy]
  );

  const portalSignTex = useMemo(
    () =>
      createZoneSignTexture(
        'PRIVATE WING',
        'Five Residences · WV-QR-001 to 005',
        maxAnisotropy
      ),
    [maxAnisotropy]
  );

  const gallerySignTex = useMemo(
    () =>
      createZoneSignTexture(
        'CULINARY & BEVERAGE GALLERY',
        'Food  ·  Drinks',
        maxAnisotropy
      ),
    [maxAnisotropy]
  );

  useEffect(() => {
    return () => {
      textures.dispose();
      portalSignTex.dispose();
      gallerySignTex.dispose();
    };
  }, [textures, portalSignTex, gallerySignTex]);

  useEffect(() => {
    document.body.style.cursor = hoveredId ? 'pointer' : 'auto';
    return () => {
      document.body.style.cursor = 'auto';
    };
  }, [hoveredId]);

  const { width, halfWidth, height, startZ, endZ, portalZ } = CORRIDOR_DIMENSIONS;
  const fullLen = startZ - endZ;
  const centerZ = (startZ + endZ) / 2;

  // Architectural pilaster positions rhythm along both walls
  const pilasterZs = [1.8, -2.2, -6.5, -10.2, -13.6, -16.2, -19.0, -21.5, -24.0, -26.8];

  // Ceiling coffered beams
  const beamZs = [1.6, -1.8, -5.2, -8.6, -12.0, -14.8, -17.6, -20.4, -23.2, -26.0, -28.0];

  return (
    <>
      <color attach="background" args={['#EFE9DF']} />
      <fog attach="fog" args={['#EFE9DF', 12, 34]} />

      <StudioEnvironment />

      <CorridorCameraRig
        targetZRef={targetZRef}
        pointerLookRef={pointerLookRef}
        reducedMotion={reducedMotion}
        onProgressChange={onProgressChange}
      />

      {/* Balanced warm/cool studio lighting rig (1 shadow caster for smooth performance) */}
      <hemisphereLight args={['#F5F7FA', '#C7B89C', 1.15]} />
      <directionalLight
        position={[3, 8, 6]}
        intensity={1.35}
        color="#FFF2DC"
        castShadow={!isSoftwareGl}
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-bias={-0.0005}
        shadow-normalBias={0.02}
        shadow-camera-left={-6}
        shadow-camera-right={6}
        shadow-camera-top={6}
        shadow-camera-bottom={-32}
        shadow-camera-near={1}
        shadow-camera-far={44}
      />
      {/* Warm architectural pool lights positioned per zone */}
      <pointLight position={[0, 3.3, -1.0]} intensity={8} distance={14} decay={2} color="#FFE9C2" />
      <pointLight position={[0, 3.3, -8.5]} intensity={10} distance={16} decay={2} color="#FFEDCC" />
      <pointLight position={[0, 3.2, -18.5]} intensity={11} distance={15} decay={2} color="#FFE6B8" />
      <pointLight position={[0, 3.2, -25.8]} intensity={12} distance={14} decay={2} color="#FFE9C2" />

      {/* ================================================================= */}
      {/* ARCHITECTURAL SHELL: FLOOR, CEILING, WALLS & WAINSCOTING          */}
      {/* ================================================================= */}

      {/* Honed Travertine Marble Floor */}
      <mesh
        position={[0, 0, centerZ]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <planeGeometry args={[width, fullLen]} />
        <meshStandardMaterial
          map={textures.travertineColor}
          roughnessMap={textures.travertineRoughness}
          bumpMap={textures.travertineBump}
          bumpScale={0.015}
          roughness={0.55}
          metalness={0.06}
        />
      </mesh>

      {/* Arrival Foyer Brass Floor Medallion (offset slightly on Y to prevent Z-fighting) */}
      <group position={[0, 0.008, 0.6]}>
        <mesh rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[1.02, 1.09, 48]} />
          <meshStandardMaterial color="#B5985A" metalness={0.9} roughness={0.26} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[0.98, 48]} />
          <meshStandardMaterial color="#163026" roughness={0.34} metalness={0.08} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.002, 0]}>
          <ringGeometry args={[0.42, 0.46, 36]} />
          <meshStandardMaterial color="#B89D63" metalness={0.9} roughness={0.26} />
        </mesh>
      </group>

      {/* Woven Residence Runner Carpet (Zone 2: Residences Wing, Y >= 0.014) */}
      <mesh
        position={[0, 0.014, -22.2]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <planeGeometry args={[2.35, 12.6]} />
        <meshStandardMaterial
          map={textures.runnerColor}
          bumpMap={textures.runnerBump}
          bumpScale={0.012}
          roughness={0.92}
          metalness={0}
        />
      </mesh>

      {/* Brass Portal Floor Threshold Inlay separating Gallery & Residences */}
      <mesh position={[0, 0.012, portalZ]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[width - 0.1, 0.24]} />
        <meshStandardMaterial color="#B5985A" metalness={0.92} roughness={0.24} />
      </mesh>

      {/* Coffered Plaster Ceiling */}
      <mesh position={[0, height, centerZ]} rotation={[Math.PI / 2, 0, 0]}>
        <planeGeometry args={[width, fullLen]} />
        <meshStandardMaterial color="#F7F3EC" roughness={0.86} metalness={0} />
      </mesh>

      {/* Recessed Linear Warm LED Cove Strips along both ceiling edges */}
      {[-1, 1].map((side) => (
        <group key={`cove-${side}`}>
          <mesh position={[side * (halfWidth - 0.18), height - 0.04, centerZ]}>
            <boxGeometry args={[0.06, 0.03, fullLen - 0.4]} />
            <meshStandardMaterial
              color="#FFF6DF"
              emissive="#FFE1A6"
              emissiveIntensity={1.6}
              roughness={0.2}
            />
          </mesh>
          <mesh position={[side * (halfWidth - 0.22), height - 0.12, centerZ]}>
            <boxGeometry args={[0.38, 0.18, fullLen]} />
            <meshStandardMaterial color="#F0EAE0" roughness={0.78} />
          </mesh>
        </group>
      ))}

      {/* Coffered Ceiling Cross Beams */}
      {beamZs.map((z) => (
        <mesh key={`beam-${z}`} position={[0, height - 0.11, z]}>
          <boxGeometry args={[width - 0.1, 0.2, 0.28]} />
          <meshStandardMaterial color="#ECE4D6" roughness={0.8} />
        </mesh>
      ))}

      {/* Left & Right Venetian Limestone Plaster Walls */}
      {[-1, 1].map((side) => (
        <group key={`wall-${side}`}>
          {/* Full plaster wall */}
          <mesh
            position={[side * halfWidth, height / 2, centerZ]}
            rotation={[0, side === -1 ? Math.PI / 2 : -Math.PI / 2, 0]}
            receiveShadow
          >
            <planeGeometry args={[fullLen, height]} />
            <meshStandardMaterial
              map={textures.plasterColor}
              bumpMap={textures.plasterBump}
              bumpScale={0.01}
              roughness={0.84}
              metalness={0}
            />
          </mesh>

          {/* Fluted Warm Oak Wainscoting (Gallery Zone: z = +3.5 to -14.2) */}
          <mesh
            position={[side * (halfWidth - 0.02), 0.56, -5.4]}
            rotation={[0, side === -1 ? Math.PI / 2 : -Math.PI / 2, 0]}
            receiveShadow
          >
            <planeGeometry args={[17.6, 1.12]} />
            <meshStandardMaterial
              map={textures.oakFlutedColor}
              bumpMap={textures.oakFlutedBump}
              bumpScale={0.03}
              roughness={0.62}
              metalness={0.04}
            />
          </mesh>

          {/* Brass chair-rail cap along wainscoting */}
          <mesh position={[side * (halfWidth - 0.035), 1.13, -5.4]}>
            <boxGeometry args={[0.05, 0.035, 17.6]} />
            <meshStandardMaterial color="#B5985A" metalness={0.9} roughness={0.25} />
          </mesh>

          {/* Deep Forest-Green Lacquered Baseboard along entire corridor */}
          <mesh position={[side * (halfWidth - 0.03), 0.08, centerZ]}>
            <boxGeometry args={[0.06, 0.16, fullLen]} />
            <meshStandardMaterial color="#163026" roughness={0.44} metalness={0.06} />
          </mesh>
        </group>
      ))}

      {/* Back Wall behind Arrival Camera */}
      <mesh position={[0, height / 2, startZ]} rotation={[0, Math.PI, 0]}>
        <planeGeometry args={[width, height]} />
        <meshStandardMaterial color="#ECE5D9" roughness={0.84} />
      </mesh>

      {/* Architectural Pilasters & Brushed Brass Accent Flutes */}
      {pilasterZs.map((z) =>
        [-1, 1].map((side) => (
          <group key={`pilaster-${z}-${side}`} position={[side * (halfWidth - 0.06), 0, z]}>
            <mesh position={[0, height / 2, 0]} castShadow receiveShadow>
              <boxGeometry args={[0.14, height, 0.24]} />
              <meshStandardMaterial color="#E6DDD0" roughness={0.76} />
            </mesh>
            <mesh position={[-side * 0.072, height / 2, 0]}>
              <boxGeometry args={[0.014, height - 0.3, 0.04]} />
              <meshStandardMaterial color="#B5985A" metalness={0.9} roughness={0.25} />
            </mesh>
          </group>
        ))
      )}

      {/* ================================================================= */}
      {/* ZONE SEPARATION: GALLERY ENTRY SIGN & RESIDENCE PORTAL ARCHWAY    */}
      {/* ================================================================= */}

      {/* Overhead subtle header entering the Dining & Drinks Gallery */}
      <group position={[0, 3.22, -2.1]}>
        <mesh>
          <boxGeometry args={[2.55, 0.5, 0.08]} />
          <meshStandardMaterial color="#163026" roughness={0.42} />
        </mesh>
        <mesh position={[0, 0, 0.045]}>
          <planeGeometry args={[2.42, 0.44]} />
          <meshStandardMaterial map={gallerySignTex} roughness={0.45} />
        </mesh>
      </group>

      {/* Dramatic Forest-Green Marble & Brass Portal Arch separating Gallery from Residences */}
      <group position={[0, 0, portalZ]}>
        {/* Left & Right Portal Piers */}
        {[-1, 1].map((side) => (
          <group key={`pier-${side}`} position={[side * 2.15, 0, 0]}>
            <mesh position={[0, height / 2, 0]} castShadow receiveShadow>
              <boxGeometry args={[0.92, height, 0.92]} />
              <meshStandardMaterial color="#163026" roughness={0.36} metalness={0.08} />
            </mesh>
            {/* Brass vertical inlay */}
            <mesh position={[-side * 0.465, height / 2, 0.42]}>
              <boxGeometry args={[0.02, height, 0.04]} />
              <meshStandardMaterial color="#B89D63" metalness={0.92} roughness={0.22} />
            </mesh>
            <mesh position={[-side * 0.465, height / 2, -0.42]}>
              <boxGeometry args={[0.02, height, 0.04]} />
              <meshStandardMaterial color="#B89D63" metalness={0.92} roughness={0.22} />
            </mesh>
          </group>
        ))}

        {/* Overhead Portal Soffit Header */}
        <mesh position={[0, height - 0.52, 0]} castShadow>
          <boxGeometry args={[width, 1.04, 0.96]} />
          <meshStandardMaterial color="#163026" roughness={0.36} metalness={0.08} />
        </mesh>
        {/* Brass Underside Reveal Trim */}
        <mesh position={[0, height - 1.05, 0.48]}>
          <boxGeometry args={[3.45, 0.045, 0.05]} />
          <meshStandardMaterial color="#B89D63" metalness={0.92} roughness={0.22} />
        </mesh>
        {/* Portal Front Signage Plaque */}
        <mesh position={[0, height - 0.54, 0.49]}>
          <planeGeometry args={[2.86, 0.54]} />
          <meshStandardMaterial map={portalSignTex} roughness={0.42} />
        </mesh>
      </group>

      {/* ================================================================= */}
      {/* TERMINUS FEATURE WALL (framing Door 5 at end of corridor)         */}
      {/* ================================================================= */}
      <mesh position={[0, height / 2, endZ]} receiveShadow>
        <planeGeometry args={[width, height]} />
        <meshStandardMaterial color="#E5DCCA" roughness={0.78} />
      </mesh>
      {/* Flanking vertical brushed brass & backlit alabaster louver screens */}
      {[-1, 1].map((side) => (
        <group key={`louvre-${side}`} position={[side * 1.92, 1.95, endZ + 0.09]}>
          <mesh>
            <boxGeometry args={[0.92, 3.3, 0.04]} />
            <meshStandardMaterial
              color="#FFF4DA"
              emissive="#EED7A1"
              emissiveIntensity={0.42}
              roughness={0.4}
            />
          </mesh>
          {[-0.36, -0.18, 0, 0.18, 0.36].map((offset) => (
            <mesh key={offset} position={[offset, 0, 0.04]}>
              <boxGeometry args={[0.045, 3.36, 0.08]} />
              <meshStandardMaterial color="#4A3426" roughness={0.55} />
            </mesh>
          ))}
        </group>
      ))}

      {/* ================================================================= */}
      {/* 6 PHYSICAL WALL-MOUNTED MENU GALLERY FRAMES (FOOD & DRINKS)       */}
      {/* ================================================================= */}
      {menuFrames.map((slot) => (
        <MenuGalleryFrame
          key={slot.id}
          slot={slot}
          textures={textures}
          maxAnisotropy={maxAnisotropy}
          isHovered={hoveredId === slot.id}
          isSelected={selectedId === slot.id}
          onHoverChange={onHoverChange}
          onSelect={onSelectFrame}
        />
      ))}

      {/* ================================================================= */}
      {/* 5 REAL ARCHITECTURAL APARTMENT ENTRANCE DOORS (WV-QR-001..005)    */}
      {/* ================================================================= */}
      {doors.map((door) => (
        <ApartmentEntranceDoor
          key={door.id}
          door={door}
          textures={textures}
          maxAnisotropy={maxAnisotropy}
          isHovered={hoveredId === door.id}
          isSelected={selectedId === door.id}
          reducedMotion={reducedMotion}
          onHoverChange={onHoverChange}
          onSelect={onSelectDoor}
        />
      ))}
    </>
  );
};
