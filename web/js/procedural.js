// Procedural textures. Everything is made from numbers at start-up: no image files are loaded.
// Each recipe returns {size, albedo, normal, orm} as RGBA byte arrays:
//   albedo : base colour (sRGB)
//   normal : tangent-space normal map
//   orm    : G = roughness, B = metalness, R = ambient occlusion (the glTF "ORM" packing,
//            so one texture serves as roughnessMap and metalnessMap)
// The textures are small (256 x 256) and tile without a visible seam, so they are cheap even on an integrated GPU.
// This file uses no browser functions, so it can be tested with Node.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const smooth = (t) => t * t * (3 - 2 * t);
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const byte = (x) => Math.round(clamp01(x) * 255);

// Value noise on a grid of cellsX x cellsY random values. The grid wraps, so the result tiles.
export function noiseGrid(cellsX, cellsY, rng) {
  const g = new Float32Array(cellsX * cellsY);
  for (let i = 0; i < g.length; i++) g[i] = rng();
  return { g, cellsX, cellsY };
}

export function sampleGrid(grid, u, v) {
  const { g, cellsX, cellsY } = grid;
  const x = u * cellsX;
  const y = v * cellsY;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smooth(x - x0);
  const fy = smooth(y - y0);
  const ix0 = ((x0 % cellsX) + cellsX) % cellsX;
  const iy0 = ((y0 % cellsY) + cellsY) % cellsY;
  const ix1 = (ix0 + 1) % cellsX;
  const iy1 = (iy0 + 1) % cellsY;
  const a = g[iy0 * cellsX + ix0];
  const b = g[iy0 * cellsX + ix1];
  const c = g[iy1 * cellsX + ix0];
  const d = g[iy1 * cellsX + ix1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

// Fractal noise (several noise layers added), values 0..1, size x size, tileable.
export function fbm(size, { cellsX = 4, cellsY = cellsX, octaves = 4, seed = 1, persistence = 0.5 } = {}) {
  const rng = mulberry32(seed);
  const out = new Float32Array(size * size);
  let amp = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const grid = noiseGrid(cellsX << o, cellsY << o, rng);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) out[y * size + x] += amp * sampleGrid(grid, x / size, y / size);
    }
    total += amp;
    amp *= persistence;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

// Height field -> tangent-space normal map (RGBA). Sampling wraps around the edges, so the map tiles.
export function normalFromHeight(height, size, strength) {
  const out = new Uint8ClampedArray(size * size * 4);
  const at = (x, y) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      out[i] = byte((-dx / len) * 0.5 + 0.5);
      out[i + 1] = byte((dy / len) * 0.5 + 0.5);     // +Y up in the image = +Y in the normal map (OpenGL convention)
      out[i + 2] = byte((1 / len) * 0.5 + 0.5);
      out[i + 3] = 255;
    }
  }
  return out;
}

function blank(size) {
  return {
    size,
    albedo: new Uint8ClampedArray(size * size * 4),
    normal: null,
    orm: new Uint8ClampedArray(size * size * 4),
  };
}

function put(img, i, rgb, ao, rough, metal) {
  img.albedo[i] = byte(rgb[0]); img.albedo[i + 1] = byte(rgb[1]); img.albedo[i + 2] = byte(rgb[2]); img.albedo[i + 3] = 255;
  img.orm[i] = byte(ao); img.orm[i + 1] = byte(rough); img.orm[i + 2] = byte(metal); img.orm[i + 3] = 255;
}

// scratches: random short lines (wrapping), returned as a 0..1 mask
function scratches(size, count, seed) {
  const rng = mulberry32(seed);
  const mask = new Float32Array(size * size);
  for (let n = 0; n < count; n++) {
    let x = rng() * size;
    let y = rng() * size;
    const angle = rng() * Math.PI;
    const length = 8 + rng() * 40;
    const strength = 0.3 + rng() * 0.7;
    for (let s = 0; s < length; s++) {
      const px = Math.floor(x + Math.cos(angle) * s + size) % size;
      const py = Math.floor(y + Math.sin(angle) * s + size) % size;
      mask[py * size + px] = Math.max(mask[py * size + px], strength);
    }
  }
  return mask;
}

// Painted steel with orange-peel texture and scuffs where the paint is worn through to metal
export function paintedMetal(size = 256, seed = 7, color = [0.93, 0.36, 0.06]) {
  const img = blank(size);
  const peel = fbm(size, { cellsX: 32, octaves: 2, seed });
  const mottle = fbm(size, { cellsX: 4, octaves: 3, seed: seed + 1 });
  const scuff = scratches(size, 70, seed + 2);
  const height = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    height[i] = peel[i] * 0.35 - scuff[i] * 0.5;
    const k = 0.9 + mottle[i] * 0.16;
    const worn = scuff[i];
    const rgb = [color[0] * k * (1 - worn) + 0.62 * worn, color[1] * k * (1 - worn) + 0.62 * worn, color[2] * k * (1 - worn) + 0.65 * worn];
    put(img, i * 4, rgb, 0.85 + mottle[i] * 0.15, 0.36 + peel[i] * 0.12 + worn * 0.25, 0.08 + worn * 0.85);
  }
  img.normal = normalFromHeight(height, size, 3.0);
  return img;
}

// Brushed metal: fine streaks in one direction
export function brushedMetal(size = 256, seed = 11, color = [0.32, 0.34, 0.38]) {
  const img = blank(size);
  const streak = fbm(size, { cellsX: 2, cellsY: 128, octaves: 2, seed });
  const grain = fbm(size, { cellsX: 64, cellsY: 64, octaves: 1, seed: seed + 3 });
  const height = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    height[i] = streak[i] * 0.5 + grain[i] * 0.1;
    const k = 0.85 + streak[i] * 0.3;
    put(img, i * 4, [color[0] * k, color[1] * k, color[2] * k], 0.9, 0.28 + streak[i] * 0.3, 0.95);
  }
  img.normal = normalFromHeight(height, size, 2.0);
  return img;
}

// Rubber conveyor belt: a chevron tread that repeats along u
export function rubberTread(size = 256, ridges = 4) {
  const img = blank(size);
  const grain = fbm(size, { cellsX: 48, octaves: 2, seed: 5 });
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const phase = u * ridges + Math.abs(v - 0.5) * ridges * 1.4;
      const f = phase - Math.floor(phase);
      const tri = 1 - Math.abs(f * 2 - 1);               // 0 in the groove, 1 on the ridge
      const ridge = clamp01((tri - 0.25) * 2.2);
      const i = y * size + x;
      height[i] = ridge * 0.9 + grain[i] * 0.08;
      const k = 0.55 + ridge * 0.5 + grain[i] * 0.2;
      put(img, i * 4, [0.15 * k, 0.16 * k, 0.18 * k], 0.55 + ridge * 0.45, 0.72 + ridge * 0.2, 0.0);
    }
  }
  img.normal = normalFromHeight(height, size, 4.5);
  return img;
}

// Cardboard with corrugation lines
export function cardboard(size = 256, seed = 3) {
  const img = blank(size);
  const fibre = fbm(size, { cellsX: 16, cellsY: 16, octaves: 3, seed });
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const wave = Math.sin((y / size) * Math.PI * 2 * 12) * 0.5 + 0.5;
      height[i] = wave * 0.5 + fibre[i] * 0.25;
      const k = 0.82 + fibre[i] * 0.3 - wave * 0.06;
      put(img, i * 4, [0.62 * k, 0.43 * k, 0.24 * k], 0.8 + wave * 0.2, 0.8 + fibre[i] * 0.16, 0.0);
    }
  }
  img.normal = normalFromHeight(height, size, 2.2);
  return img;
}

// Polished concrete floor: dark, with glossy and rough patches (so the reflection is uneven, like a real floor)
export function concrete(size = 256, seed = 9) {
  const img = blank(size);
  const blotch = fbm(size, { cellsX: 4, octaves: 4, seed });
  const fine = fbm(size, { cellsX: 48, octaves: 2, seed: seed + 1 });
  const height = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    height[i] = fine[i] * 0.12 + blotch[i] * 0.5;           // mostly large, gentle undulations: polished, not rippled
    const k = 0.8 + blotch[i] * 0.45;
    put(img, i * 4, [0.13 * k, 0.145 * k, 0.185 * k], 0.85 + fine[i] * 0.15, 0.26 + blotch[i] * 0.2 + fine[i] * 0.04, 0.05);
  }
  img.normal = normalFromHeight(height, size, 0.5);
  return img;
}

// Yellow and black warning stripes
export function hazard(size = 256, stripes = 4) {
  const img = blank(size);
  const grain = fbm(size, { cellsX: 24, octaves: 2, seed: 17 });
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = ((x + y) / size) * stripes;
      const yellow = p - Math.floor(p) < 0.5;
      const i = y * size + x;
      const k = 0.88 + grain[i] * 0.2;
      height[i] = grain[i] * 0.3;
      put(img, i * 4, yellow ? [0.95 * k, 0.68 * k, 0.04 * k] : [0.035 * k, 0.035 * k, 0.04 * k], 0.9, 0.5 + grain[i] * 0.2, 0.0);
    }
  }
  img.normal = normalFromHeight(height, size, 1.5);
  return img;
}

// all recipes, by name, for the scene
export const RECIPES = { paintedMetal, brushedMetal, rubberTread, cardboard, concrete, hazard };
