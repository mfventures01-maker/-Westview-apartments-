import * as THREE from 'three';

/**
 * 100% Procedural PBR Texture & Signage Generator (Zero External Files / Zero 404s)
 *
 * - Albedo/color maps use THREE.SRGBColorSpace.
 * - Roughness and bump data maps remain in linear space (NoColorSpace).
 * - Textures are capped cleanly (512–1024px) for smooth mobile WebGL memory usage.
 */

function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  {
    isColor,
    repeatX = 1,
    repeatY = 1,
    anisotropy = 4,
  }: { isColor: boolean; repeatX?: number; repeatY?: number; anisotropy?: number }
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

export interface CorridorTextureSet {
  travertineColor: THREE.CanvasTexture;
  travertineRoughness: THREE.CanvasTexture;
  travertineBump: THREE.CanvasTexture;
  plasterColor: THREE.CanvasTexture;
  plasterBump: THREE.CanvasTexture;
  walnutColor: THREE.CanvasTexture;
  walnutRoughness: THREE.CanvasTexture;
  oakFlutedColor: THREE.CanvasTexture;
  oakFlutedBump: THREE.CanvasTexture;
  runnerColor: THREE.CanvasTexture;
  runnerBump: THREE.CanvasTexture;
  brassRoughness: THREE.CanvasTexture;
  dispose: () => void;
}

export function createCorridorTextureSet(maxAnisotropy = 4): CorridorTextureSet {
  const aniso = Math.min(Math.max(1, maxAnisotropy), 8);

  // 1. Honed Cream Travertine Floor Tiles (Color + Roughness + Bump)
  const travColorCanvas = document.createElement('canvas');
  travColorCanvas.width = 512;
  travColorCanvas.height = 512;
  const tc = travColorCanvas.getContext('2d')!;

  const travRoughCanvas = document.createElement('canvas');
  travRoughCanvas.width = 512;
  travRoughCanvas.height = 512;
  const tr = travRoughCanvas.getContext('2d')!;

  const travBumpCanvas = document.createElement('canvas');
  travBumpCanvas.width = 512;
  travBumpCanvas.height = 512;
  const tb = travBumpCanvas.getContext('2d')!;

  const randTrav = seededRandom(101);
  tc.fillStyle = '#EFE9DD';
  tc.fillRect(0, 0, 512, 512);
  tr.fillStyle = '#4B4B4B'; // subtle honed sheen (~0.29 roughness base)
  tr.fillRect(0, 0, 512, 512);
  tb.fillStyle = '#808080';
  tb.fillRect(0, 0, 512, 512);

  // Subtle tile variation (2x2 large-format slabs)
  const tileSize = 256;
  for (let gx = 0; gx < 2; gx++) {
    for (let gy = 0; gy < 2; gy++) {
      const shade = Math.floor(randTrav() * 10 - 5);
      const r = 236 + shade;
      const g = 230 + shade;
      const b = 217 + shade;
      tc.fillStyle = `rgb(${r},${g},${b})`;
      tc.fillRect(gx * tileSize, gy * tileSize, tileSize, tileSize);

      // Soft stone veins
      for (let v = 0; v < 24; v++) {
        const y = gy * tileSize + randTrav() * tileSize;
        const x0 = gx * tileSize;
        tc.strokeStyle =
          randTrav() > 0.45
            ? `rgba(182, 169, 146, ${0.08 + randTrav() * 0.14})`
            : `rgba(255, 252, 245, ${0.1 + randTrav() * 0.14})`;
        tc.lineWidth = 1 + randTrav() * 4;
        tc.beginPath();
        tc.moveTo(x0, y);
        const cp1y = y + (randTrav() - 0.5) * 28;
        const cp2y = y + (randTrav() - 0.5) * 28;
        tc.bezierCurveTo(
          x0 + tileSize * 0.33,
          cp1y,
          x0 + tileSize * 0.66,
          cp2y,
          x0 + tileSize,
          y + (randTrav() - 0.5) * 14
        );
        tc.stroke();

        tr.strokeStyle = `rgba(${105 + Math.floor(randTrav() * 35)}, ${105 + Math.floor(randTrav() * 35)}, ${105 + Math.floor(randTrav() * 35)}, 0.18)`;
        tr.lineWidth = tc.lineWidth;
        tr.beginPath();
        tr.moveTo(x0, y);
        tr.bezierCurveTo(
          x0 + tileSize * 0.33,
          cp1y,
          x0 + tileSize * 0.66,
          cp2y,
          x0 + tileSize,
          y + (randTrav() - 0.5) * 14
        );
        tr.stroke();
      }
    }
  }

  // Fine grout joints
  tc.strokeStyle = 'rgba(164, 152, 134, 0.42)';
  tc.lineWidth = 3;
  tr.strokeStyle = '#C8C8C8';
  tr.lineWidth = 4;
  tb.strokeStyle = '#202020';
  tb.lineWidth = 4;
  for (let p = 0; p <= 512; p += 256) {
    for (const ctx of [tc, tr, tb]) {
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(512, p);
      ctx.stroke();
    }
  }

  const travertineColor = finalizeTexture(travColorCanvas, {
    isColor: true,
    repeatX: 2.5,
    repeatY: 16,
    anisotropy: aniso,
  });
  const travertineRoughness = finalizeTexture(travRoughCanvas, {
    isColor: false,
    repeatX: 2.5,
    repeatY: 16,
    anisotropy: aniso,
  });
  const travertineBump = finalizeTexture(travBumpCanvas, {
    isColor: false,
    repeatX: 2.5,
    repeatY: 16,
    anisotropy: aniso,
  });

  // 2. Warm Venetian Limestone Plaster (Walls)
  const plasterColorCanvas = document.createElement('canvas');
  plasterColorCanvas.width = 512;
  plasterColorCanvas.height = 512;
  const pc = plasterColorCanvas.getContext('2d')!;
  const plasterBumpCanvas = document.createElement('canvas');
  plasterBumpCanvas.width = 512;
  plasterBumpCanvas.height = 512;
  const pb = plasterBumpCanvas.getContext('2d')!;

  const randPlaster = seededRandom(202);
  pc.fillStyle = '#F2ECE1';
  pc.fillRect(0, 0, 512, 512);
  pb.fillStyle = '#808080';
  pb.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 180; i++) {
    const x = randPlaster() * 512;
    const y = randPlaster() * 512;
    const rad = 28 + randPlaster() * 88;
    const grad = pc.createRadialGradient(x, y, 2, x, y, rad);
    const warm = randPlaster() > 0.5;
    grad.addColorStop(
      0,
      warm ? 'rgba(232, 223, 206, 0.22)' : 'rgba(255, 253, 249, 0.18)'
    );
    grad.addColorStop(1, 'rgba(242, 236, 225, 0)');
    pc.fillStyle = grad;
    pc.fillRect(x - rad, y - rad, rad * 2, rad * 2);

    const bVal = 112 + Math.floor(randPlaster() * 32);
    pb.fillStyle = `rgba(${bVal},${bVal},${bVal},0.12)`;
    pb.beginPath();
    pb.arc(x, y, rad * 0.45, 0, Math.PI * 2);
    pb.fill();
  }

  const plasterColor = finalizeTexture(plasterColorCanvas, {
    isColor: true,
    repeatX: 6,
    repeatY: 1.5,
    anisotropy: aniso,
  });
  const plasterBump = finalizeTexture(plasterBumpCanvas, {
    isColor: false,
    repeatX: 6,
    repeatY: 1.5,
    anisotropy: aniso,
  });

  // 3. Rich Smoked Walnut Wood (Doors & Frames)
  const walnutColorCanvas = document.createElement('canvas');
  walnutColorCanvas.width = 512;
  walnutColorCanvas.height = 512;
  const wc = walnutColorCanvas.getContext('2d')!;
  const walnutRoughCanvas = document.createElement('canvas');
  walnutRoughCanvas.width = 512;
  walnutRoughCanvas.height = 512;
  const wr = walnutRoughCanvas.getContext('2d')!;

  const randWalnut = seededRandom(303);
  wc.fillStyle = '#4A3426';
  wc.fillRect(0, 0, 512, 512);
  wr.fillStyle = '#8F8F8F';
  wr.fillRect(0, 0, 512, 512);

  for (let x = 0; x < 512; x += 2) {
    const wave = Math.sin(x * 0.045) * 14 + Math.cos(x * 0.13) * 5;
    const tone = Math.floor(randWalnut() * 24 - 12);
    wc.fillStyle = `rgba(${86 + tone}, ${60 + Math.floor(tone * 0.7)}, ${43 + Math.floor(tone * 0.5)}, 0.42)`;
    wc.beginPath();
    wc.moveTo(x, 0);
    wc.bezierCurveTo(x + wave * 0.35, 170, x - wave * 0.28, 340, x + 2, 512);
    wc.lineTo(x + 4, 512);
    wc.bezierCurveTo(x - wave * 0.28 + 2, 340, x + wave * 0.35 + 2, 170, x + 2, 0);
    wc.closePath();
    wc.fill();

    const rv = 115 + Math.floor(randWalnut() * 60);
    wr.fillStyle = `rgba(${rv},${rv},${rv},0.25)`;
    wr.fillRect(x, 0, 2, 512);
  }

  const walnutColor = finalizeTexture(walnutColorCanvas, {
    isColor: true,
    repeatX: 1,
    repeatY: 1,
    anisotropy: aniso,
  });
  const walnutRoughness = finalizeTexture(walnutRoughCanvas, {
    isColor: false,
    repeatX: 1,
    repeatY: 1,
    anisotropy: aniso,
  });

  // 4. Fluted Warm Oak Wainscoting (Lower Wall Panels)
  const oakCanvas = document.createElement('canvas');
  oakCanvas.width = 512;
  oakCanvas.height = 512;
  const oc = oakCanvas.getContext('2d')!;
  const oakBumpCanvas = document.createElement('canvas');
  oakBumpCanvas.width = 512;
  oakBumpCanvas.height = 512;
  const ob = oakBumpCanvas.getContext('2d')!;

  oc.fillStyle = '#C9B396';
  oc.fillRect(0, 0, 512, 512);
  const slatCount = 16;
  const slatW = 512 / slatCount;
  const randOak = seededRandom(404);
  for (let i = 0; i < slatCount; i++) {
    const x = i * slatW;
    const grad = oc.createLinearGradient(x, 0, x + slatW, 0);
    const v = Math.floor(randOak() * 14 - 7);
    grad.addColorStop(0, `rgb(${155 + v},${132 + v},${106 + v})`);
    grad.addColorStop(0.22, `rgb(${208 + v},${184 + v},${151 + v})`);
    grad.addColorStop(0.55, `rgb(${198 + v},${174 + v},${142 + v})`);
    grad.addColorStop(0.88, `rgb(${170 + v},${147 + v},${119 + v})`);
    grad.addColorStop(1, `rgb(${120 + v},${101 + v},${80 + v})`);
    oc.fillStyle = grad;
    oc.fillRect(x, 0, slatW, 512);

    const bGrad = ob.createLinearGradient(x, 0, x + slatW, 0);
    bGrad.addColorStop(0, '#222222');
    bGrad.addColorStop(0.18, '#EAEAEA');
    bGrad.addColorStop(0.82, '#D8D8D8');
    bGrad.addColorStop(1, '#1E1E1E');
    ob.fillStyle = bGrad;
    ob.fillRect(x, 0, slatW, 512);
  }

  const oakFlutedColor = finalizeTexture(oakCanvas, {
    isColor: true,
    repeatX: 12,
    repeatY: 1,
    anisotropy: aniso,
  });
  const oakFlutedBump = finalizeTexture(oakBumpCanvas, {
    isColor: false,
    repeatX: 12,
    repeatY: 1,
    anisotropy: aniso,
  });

  // 5. Woven Luxury Runner Carpet (Residences Zone)
  const runnerCanvas = document.createElement('canvas');
  runnerCanvas.width = 512;
  runnerCanvas.height = 512;
  const rc = runnerCanvas.getContext('2d')!;
  const runnerBumpCanvas = document.createElement('canvas');
  runnerBumpCanvas.width = 256;
  runnerBumpCanvas.height = 256;
  const rb = runnerBumpCanvas.getContext('2d')!;

  rc.fillStyle = '#E6DEC9';
  rc.fillRect(0, 0, 512, 512);
  // Deep forest green borders
  rc.fillStyle = '#163026';
  rc.fillRect(0, 0, 54, 512);
  rc.fillRect(458, 0, 54, 512);
  // Champagne gold pinstripes
  rc.fillStyle = '#9A7D43';
  rc.fillRect(62, 0, 9, 512);
  rc.fillRect(441, 0, 9, 512);

  // Subtle woven herringbone texture
  const randRun = seededRandom(505);
  for (let y = 0; y < 512; y += 6) {
    for (let x = 78; x < 434; x += 6) {
      const a = 0.03 + randRun() * 0.05;
      rc.fillStyle = randRun() > 0.5 ? `rgba(22, 48, 38, ${a})` : `rgba(255, 250, 240, ${a * 1.4})`;
      rc.fillRect(x, y, 4, 3);
    }
  }
  rb.fillStyle = '#808080';
  rb.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 4) {
    for (let x = 0; x < 256; x += 4) {
      const v = 100 + Math.floor(randRun() * 55);
      rb.fillStyle = `rgb(${v},${v},${v})`;
      rb.fillRect(x, y, 3, 2);
    }
  }

  const runnerColor = finalizeTexture(runnerCanvas, {
    isColor: true,
    repeatX: 1,
    repeatY: 7,
    anisotropy: aniso,
  });
  const runnerBump = finalizeTexture(runnerBumpCanvas, {
    isColor: false,
    repeatX: 4,
    repeatY: 28,
    anisotropy: aniso,
  });

  // 6. Brushed Antique Brass Roughness Streak Map
  const brassCanvas = document.createElement('canvas');
  brassCanvas.width = 256;
  brassCanvas.height = 256;
  const bc = brassCanvas.getContext('2d')!;
  const randBrass = seededRandom(606);
  bc.fillStyle = '#505050';
  bc.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y++) {
    const g = 55 + Math.floor(randBrass() * 65);
    bc.fillStyle = `rgba(${g},${g},${g},0.45)`;
    bc.fillRect(0, y, 256, 1);
  }
  const brassRoughness = finalizeTexture(brassCanvas, {
    isColor: false,
    repeatX: 1,
    repeatY: 1,
    anisotropy: aniso,
  });

  return {
    travertineColor,
    travertineRoughness,
    travertineBump,
    plasterColor,
    plasterBump,
    walnutColor,
    walnutRoughness,
    oakFlutedColor,
    oakFlutedBump,
    runnerColor,
    runnerBump,
    brassRoughness,
    dispose: () => {
      travertineColor.dispose();
      travertineRoughness.dispose();
      travertineBump.dispose();
      plasterColor.dispose();
      plasterBump.dispose();
      walnutColor.dispose();
      walnutRoughness.dispose();
      oakFlutedColor.dispose();
      oakFlutedBump.dispose();
      runnerColor.dispose();
      runnerBump.dispose();
      brassRoughness.dispose();
    },
  };
}

/**
 * Generates an editorial linen-and-brass architectural gallery artwork texture
 * when a menu frame does not yet have a configured photograph URL from Engine 02.
 */
export function createGalleryCardTexture(opts: {
  departmentCode: 'FOOD' | 'DRINKS';
  heading: string;
  sublabel: string;
  priceLabel: string | null;
  slotIndex: number;
  maxAnisotropy?: number;
}): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 540;
  const ctx = canvas.getContext('2d')!;

  const isDrinks = opts.departmentCode === 'DRINKS';

  // Background tone matching Westview Luxury Light palette
  ctx.fillStyle = isDrinks ? '#163026' : '#F6F1E7';
  ctx.fillRect(0, 0, 768, 540);

  // Subtle architectural grid
  ctx.strokeStyle = isDrinks ? 'rgba(232, 223, 206, 0.08)' : 'rgba(22, 48, 38, 0.06)';
  ctx.lineWidth = 1;
  for (let x = 48; x < 768; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 540);
    ctx.stroke();
  }
  for (let y = 48; y < 540; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(768, y);
    ctx.stroke();
  }

  // Hairline inner gallery border
  ctx.strokeStyle = isDrinks ? 'rgba(184, 157, 99, 0.55)' : 'rgba(154, 125, 67, 0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, 696, 468);

  // Editorial corner motif lines
  ctx.strokeStyle = isDrinks ? '#B89D63' : '#9A7D43';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(48, 48, 672, 444);

  // Department kicker
  ctx.fillStyle = isDrinks ? '#B89D63' : '#9A7D43';
  ctx.font = '600 19px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.textAlign = 'center';
  const indexStr = String(opts.slotIndex + 1).padStart(2, '0');
  ctx.fillText(
    `${isDrinks ? 'DRINKS' : 'FOOD'}  ·  PLATE ${indexStr}`,
    384,
    132
  );

  // Horizontal rule
  ctx.strokeStyle = isDrinks ? 'rgba(184, 157, 99, 0.45)' : 'rgba(22, 48, 38, 0.18)';
  ctx.beginPath();
  ctx.moveTo(314, 158);
  ctx.lineTo(454, 158);
  ctx.stroke();

  // Main display title (wrapped cleanly to max 2 lines)
  ctx.fillStyle = isDrinks ? '#FAF8F4' : '#163026';
  ctx.font = '500 54px "Cormorant Garamond", Georgia, serif';
  const words = opts.heading.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > 560 && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  const clampedLines = lines.slice(0, 2);
  const startY = clampedLines.length === 2 ? 248 : 272;
  clampedLines.forEach((l, i) => ctx.fillText(l, 384, startY + i * 64));

  // Sublabel
  ctx.fillStyle = isDrinks ? 'rgba(232, 223, 206, 0.85)' : '#5C605D';
  ctx.font = '400 22px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText(opts.sublabel.slice(0, 44), 384, 382);

  // Price or honest media-slot caption (never invents prices!)
  ctx.fillStyle = isDrinks ? '#D9CEB8' : '#163026';
  ctx.font = '500 21px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText(
    opts.priceLabel ? `${opts.priceLabel}  ·  Tap to Browse` : 'Open Catalogue  ·  Media Slot Ready',
    384,
    438
  );

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(Math.max(1, opts.maxAnisotropy ?? 4), 8);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates an illuminated brushed-brass architectural residence plaque texture
 * displaying the verified apartment number and QR ID.
 */
export function createDoorPlaqueTexture(
  numberLabel: string,
  qrId: string,
  maxAnisotropy = 4
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#12261E';
  ctx.fillRect(0, 0, 512, 256);

  ctx.strokeStyle = '#B89D63';
  ctx.lineWidth = 6;
  ctx.strokeRect(14, 14, 484, 228);

  ctx.fillStyle = '#E8DFCE';
  ctx.font = '600 96px "Cormorant Garamond", Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText(numberLabel.slice(0, 8), 256, 134);

  ctx.fillStyle = '#B89D63';
  ctx.font = '500 26px "JetBrains Mono", monospace';
  ctx.fillText(qrId.slice(0, 14), 256, 198);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(Math.max(1, maxAnisotropy), 8);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates the architectural portal signage above the threshold separating the
 * Dining Gallery from the Five Private Residences.
 */
export function createZoneSignTexture(
  topText: string,
  bottomText: string,
  maxAnisotropy = 4
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 192;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#163026';
  ctx.fillRect(0, 0, 1024, 192);

  ctx.strokeStyle = 'rgba(184, 157, 99, 0.65)';
  ctx.lineWidth = 3;
  ctx.strokeRect(16, 16, 992, 160);

  ctx.fillStyle = '#B89D63';
  ctx.font = '500 24px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(topText, 512, 74);

  ctx.fillStyle = '#FAF8F4';
  ctx.font = '500 54px "Cormorant Garamond", Georgia, serif';
  ctx.fillText(bottomText, 512, 138);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(Math.max(1, maxAnisotropy), 8);
  tex.needsUpdate = true;
  return tex;
}
