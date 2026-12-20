/* moto-lean — endless procedural terrain.
 *
 * Pure function of x: smooth base (sum of sines) whose amplitude grows with
 * distance, plus deterministic crafted features (hills, ramps, tabletops,
 * whoops, climbs, dips) placed at scheduled intervals. Every feature is
 * windowed with a raised cosine so it is C1-continuous with the base — the
 * terrain is always rideable at 100 km/h with leaning only.
 */

function hash(x: number): number {
  return Math.abs(((Math.sin(x * 127.1331 + 311.717) * 43758.5453) % 1) + 1) % 1;
}

interface Feature {
  x: number;        // centre
  type: string;
  h: number;        // height scale
  w: number;        // half-width
}

export class Terrain {
  private features: Feature[] = [];
  private nextX = 300; // first feature centre
  private generatedTo = 0; // features generated up to this x

  height(x: number): number {
    const diff = 1 + Math.min(Math.max(x, 0) / 2200, 1.7);

    let h = 7.0; // base ground level
    h += 6.0 * Math.sin(x * 0.0070 + 0.6) * diff;
    h += 2.6 * Math.sin(x * 0.0300 + 2.4) * diff;
    h += 1.1 * Math.sin(x * 0.0900 + 4.1) * diff;
    h += 0.45 * Math.sin(x * 0.42); // micro texture

    this.ensureFeatures(x + 700);
    for (const f of this.features) {
      const half = f.w;
      if (x < f.x - half - 40 || x > f.x + half + 40) continue;
      h += featureDelta(x - f.x, f);
    }
    return h;
  }

  slope(x: number): number {
    const eps = 0.04;
    return (this.height(x + eps) - this.height(x - eps)) / (2 * eps);
  }

  private ensureFeatures(limit: number): void {
    while (this.nextX < limit && this.nextX < this.generatedTo + 200000) {
      const x = this.nextX;
      const diff = 1 + Math.min(x / 2200, 1.7);
      const r = hash(x * 991);
      let type: string;
      let h: number;
      let w: number;
      if (r < 0.16) { type = 'ramp';    h = 5.2 + 3.0 * diff * hash(x); w = 26 + 14 * hash(x * 13); }
      else if (r < 0.30) { type = 'tabletop'; h = 4.6 + 2.4 * diff * hash(x); w = 30 + 12 * hash(x * 17); }
      else if (r < 0.42) { type = 'whoops'; h = 1.4 + 1.0 * diff * hash(x); w = 24 + 10 * hash(x * 19); }
      else if (r < 0.52) { type = 'climb'; h = 7.0 + 4.0 * diff * hash(x); w = 46 + 16 * hash(x * 23); }
      else if (r < 0.62) { type = 'dip'; h = -(4.0 + 3.0 * diff * hash(x)); w = 34 + 12 * hash(x * 29); }
      else { type = 'hill'; h = 3.4 + 4.0 * diff * hash(x); w = 30 + 16 * hash(x * 31); }
      this.features.push({ x, type, h, w });
      const gap = 300 + 520 * hash(x * 53 + 7);
      this.nextX += gap;
    }
    this.generatedTo = limit;
  }
}

// raised-cosine window, C1 at edges (-1 and 1 map to 0 with zero slope)
function window(s: number): number {
  if (s <= -1 || s >= 1) return 0;
  const c = 0.5 + 0.5 * Math.cos(Math.PI * s);
  return c * c;
}

// piecewise linear height through knots, sampled at local s in [-1, 1]
function knots(s: number, ks: [number, number][]): number {
  for (let i = 1; i < ks.length; i++) {
    const [s0, h0] = ks[i - 1];
    const [s1, h1] = ks[i];
    if (s >= s0 && s <= s1) {
      const t = (s - s0) / (s1 - s0);
      return h0 + (h1 - h0) * t;
    }
  }
  const [s0, h0] = ks[0];
  const [, h1] = ks[ks.length - 1];
  if (s < s0) return h0;
  return h1;
}

function featureDelta(s: number, f: Feature): number {
  const base = window(s);
  if (base === 0) return 0;
  let h = 0;
  switch (f.type) {
    case 'hill':
      h = f.h * base;
      break;
    case 'ramp': {
      // takeoff face up, then downslope landing below takeoff level
      const H = f.h, L = f.h * 0.75;
      const rel = knots(s, [
        [-1, 0], [-0.3, H], [0.35, -L], [1, 0],
      ]);
      h = rel * base;
      break;
    }
    case 'tabletop': {
      const H = f.h;
      const rel = knots(s, [
        [-1, 0], [-0.45, H], [0.45, H], [1, 0],
      ]);
      h = rel * base;
      break;
    }
    case 'whoops': {
      let sum = 0;
      for (const c of [-0.78, -0.42, 0, 0.42, 0.78]) {
        sum += window((s - c) / 0.34);
      }
      h = f.h * Math.min(sum, 1) * base;
      break;
    }
    case 'climb': {
      // long ascent then descent
      let rel = 0;
      if (s <= -0.3) rel = (s + 1) / 0.7;
      else rel = 1 - (s + 0.3) / 1.3;
      h = f.h * rel * base;
      break;
    }
    case 'dip': {
      h = f.h * base; // f.h is negative
      break;
    }
  }
  return h * 0.92;
}
