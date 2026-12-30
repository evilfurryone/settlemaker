import { artworkBiome, ARTWORK_MANIFEST } from '../assets/artwork.js';
import { harbourSolidRings } from '../scene/harbours.js';
import type { GardenFeature, FenceFeature, ScenePoint, VegetationInstance } from '../scene/scene.js';
import { pointInPolygon } from '../geom/point-in-polygon.js';
import { Point } from '../types/point.js';
import { SeededRandom } from '../utils/random.js';
import { inAnyWater } from '../village/geometry.js';
import type { Layout } from './layouts.js';

/** How far a garden may reach past the ends of its own back wall. */
const SIDE_M = 3;
/** Least useful garden. */
const MIN_AREA_M2 = 9, MIN_WIDTH_M = 2.2, MIN_CONTACT_M = 1.5;
const GATE_M = 1.1;
/** Fences closer than this are one fence. */
const THIN_M = 0.35;
/** Room to walk between a garden and somebody else's wall. */
const PASSAGE_M = 0.5;

type Ring = ScenePoint[];
interface Line { nx: number; ny: number; d: number } // keeps n.p <= d
interface Base { a: ScenePoint; b: ScenePoint; out: ScenePoint }
interface House { id: string; ring: Ring; front: ScenePoint; path: ScenePoint[] }
interface Claim { house: House; base: Base; region: Ring; ring: Ring }

const sub = (a: ScenePoint, b: ScenePoint): ScenePoint => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: ScenePoint, b: ScenePoint): number => a.x * b.x + a.y * b.y;
const far = (a: ScenePoint, b: ScenePoint): number => Math.hypot(a.x - b.x, a.y - b.y);
const mix = (a: ScenePoint, b: ScenePoint, t: number): ScenePoint => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const middle = (r: Ring): ScenePoint => ({ x: r.reduce((s, p) => s + p.x, 0) / r.length, y: r.reduce((s, p) => s + p.y, 0) / r.length });
const sidesOf = (r: Ring): Array<[ScenePoint, ScenePoint]> => r.map((p, i) => [p, r[(i + 1) % r.length]]);
const area = (r: Ring): number => Math.abs(sidesOf(r).reduce((s, [a, b]) => s + a.x * b.y - b.x * a.y, 0)) / 2;
const toSegment = (p: ScenePoint, a: ScenePoint, b: ScenePoint): number => {
  const d = sub(b, a), t = Math.max(0, Math.min(1, dot(sub(p, a), d) / (dot(d, d) || 1)));
  return far(p, mix(a, b, t));
};
const toRing = (p: ScenePoint, r: Ring): number => pointInPolygon(new Point(p.x, p.y), r) ? 0
  : Math.min(...sidesOf(r).map(([a, b]) => toSegment(p, a, b)));

/** The lines through a convex ring's sides, normals pointing outward. */
function outward(r: Ring): Line[] {
  const c = middle(r);
  return sidesOf(r).flatMap(([a, b]) => {
    const l = far(a, b);
    if (l < 1e-6) return [];
    let nx = (b.y - a.y) / l, ny = (a.x - b.x) / l, d = nx * a.x + ny * a.y;
    if (nx * c.x + ny * c.y > d) { nx = -nx; ny = -ny; d = -d; }
    return [{ nx, ny, d }];
  });
}
const reach = (r: Ring, l: Line): [number, number] => {
  const all = r.map(p => p.x * l.nx + p.y * l.ny);
  return [Math.min(...all), Math.max(...all)];
};
/** Clear distance between convex rings along the best of their own axes, and the line halfway. */
function parting(a: Ring, b: Ring): { gap: number; line: Line } {
  let best = { gap: -Infinity, line: { nx: 1, ny: 0, d: 0 } };
  for (const l of [...outward(a), ...outward(b)]) {
    const top = reach(a, l)[1], low = reach(b, l)[0];
    if (low - top > best.gap) best = { gap: low - top, line: { ...l, d: (low + top) / 2 } };
    const low2 = reach(a, l)[0], top2 = reach(b, l)[1];
    if (low2 - top2 > best.gap) best = { gap: low2 - top2, line: { nx: -l.nx, ny: -l.ny, d: -(low2 + top2) / 2 } };
  }
  return best;
}
const meets = (a: Ring, b: Ring): boolean => parting(a, b).gap < -1e-6;
const flip = (l: Line): Line => ({ nx: -l.nx, ny: -l.ny, d: -l.d });
function clip(r: Ring, l: Line): Ring {
  const out: Ring = [];
  for (const [a, b] of sidesOf(r)) {
    const da = a.x * l.nx + a.y * l.ny - l.d, db = b.x * l.nx + b.y * l.ny - l.d;
    if (da <= 1e-9) out.push(a);
    if ((da < -1e-9 && db > 1e-9) || (da > 1e-9 && db < -1e-9)) out.push(mix(a, b, da / (da - db)));
  }
  return out.filter((p, i) => far(p, out[(i + 1) % out.length]) > 1e-6);
}
/** Least width of a convex ring. */
const narrowest = (r: Ring): number => Math.min(...outward(r).map(l => { const [a, b] = reach(r, l); return b - a; }));
/** Metres of the house wall the garden still lies against. */
function contact(r: Ring, { a, b, out }: Base): number {
  const l = far(a, b), t = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
  const on = r.filter(p => Math.abs(dot(sub(p, a), out)) < 1e-4).map(p => Math.max(0, Math.min(l, dot(sub(p, a), t))));
  return on.length < 2 ? 0 : Math.max(...on) - Math.min(...on);
}
/** Cut a convex garden clear of a convex obstacle, keeping as much ground as possible beside the house. */
function avoid(r: Ring, obstacle: Ring, base: Base): Ring {
  if (r.length < 3 || !meets(r, obstacle)) return r;
  let best: Ring = [];
  for (const l of outward(obstacle)) {
    const rest = clip(r, flip(l));
    if (rest.length > 2 && contact(rest, base) >= MIN_CONTACT_M && area(rest) > (best.length ? area(best) : 0)) best = rest;
  }
  return best;
}
/** A road piece as a rectangle, a little longer than itself so that bends leave no gap. */
function corridor(a: ScenePoint, b: ScenePoint, half: number): Ring {
  const l = far(a, b), u = { x: (b.x - a.x) / l, y: (b.y - a.y) / l }, v = { x: -u.y, y: u.x };
  return [[-half, -half], [l + half, -half], [l + half, half], [-half, half]]
    .map(([s, t]) => ({ x: a.x + u.x * s + v.x * t, y: a.y + u.y * s + v.y * t }));
}
/** A rectangle grown by a margin on every side. */
function grown(r: Ring, m: number): Ring {
  const c = middle(r), u = sub(r[1], r[0]), v = sub(r[2], r[1]), lu = Math.hypot(u.x, u.y), lv = Math.hypot(v.x, v.y);
  return r.map(p => {
    const q = sub(p, c), s = Math.sign(dot(q, u)) * m / lu, t = Math.sign(dot(q, v)) * m / lv;
    return { x: p.x + u.x * s + v.x * t, y: p.y + u.y * s + v.y * t };
  });
}

const useful = (r: Ring, base: Base): boolean =>
  r.length > 2 && area(r) >= MIN_AREA_M2 && narrowest(r) >= MIN_WIDTH_M && contact(r, base) >= MIN_CONTACT_M;

/** The ground behind the house, and beside it. */
function regions(h: House, depthM: number): Array<{ base: Base; region: Ring }> {
  const c = middle(h.ring);
  const walls = sidesOf(h.ring).map(([a, b]) => {
    const m = mix(a, b, 0.5), l = far(m, c);
    return { a, b, out: { x: (m.x - c.x) / l, y: (m.y - c.y) / l } };
  });
  const ahead = sub(h.front, c), ranked = [...walls].sort((p, q) => dot(q.out, ahead) - dot(p.out, ahead));
  const front = ranked[0];
  return walls.filter(w => w !== front).map(base => {
    const { a, b, out } = base, behind = dot(out, front.out) < -0.5, l = far(a, b), t = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
    // A side garden begins a metre behind the front of the house.
    const before = behind ? SIDE_M : dot(t, front.out) < 0 ? -1 : 2, after = behind ? SIDE_M : dot(t, front.out) < 0 ? 2 : -1;
    const deep = behind ? depthM : Math.min(depthM, 9);
    return { base, region: [[-before, 0], [l + after, 0], [l + after, deep], [-before, deep]]
      .map(([s, d]) => ({ x: a.x + t.x * s + out.x * d, y: a.y + t.y * s + out.y * d })) };
  });
}

/** Parts of the segment a-b, as shares of its length, that no other line covers. */
function uncovered(a: ScenePoint, b: ScenePoint, others: Array<[ScenePoint, ScenePoint]>): Array<[number, number]> {
  const l = far(a, b), u = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
  let free: Array<[number, number]> = [[0, 1]];
  for (const [p, q] of others.filter(o => toSegment(mix(a, b, 0.5), ...o) < l / 2 + 1)) {
    const w = sub(q, p), m = Math.hypot(w.x, w.y);
    if (m < 1e-6 || Math.abs(u.x * w.y - u.y * w.x) / m > 0.35) continue;
    // Nearly the same line counts too: nobody fences a strip too thin to use.
    const n = Math.ceil(l / 0.05), hidden = Array.from({ length: n + 1 }, (_, i) => i / n).filter(s => toSegment(mix(a, b, s), p, q) < THIN_M);
    if (!hidden.length) continue;
    const from = hidden[0], to = hidden.at(-1)!;
    free = free.flatMap(([x, y]): Array<[number, number]> => [[x, Math.min(y, from)], [Math.max(x, to), y]]).filter(([x, y]) => (y - x) * l > 0.05);
  }
  return free;
}

/** Household gardens on the ground the layout left free. Houses and roads
 * have their final places by now and are never moved. */
export function planGardens(layout: Layout, seed: number): void {
  const wish = layout.site.plots?.gardens, L = layout.scene.layers;
  if (!wish) return;
  const rng = new SeededRandom(seed ^ 0x6a7d);
  const roadGap = Math.max(0.4, layout.site.plots?.roadGapM ?? 0);
  const living = new Set(layout.buildings.filter(b => b.capacity > 0).map(b => b.id));
  const paths = new Map(L.roads.filter(r => r.access && r.id).map(r => [r.id!.replace(/^access:/, ''), r.path]));
  const houses: House[] = L.buildings.flatMap(b => {
    const path = b.id ? paths.get(b.id) : undefined;
    return b.id && path && path.length > 1 && !b.plot && living.has(b.id) && b.ring.length === 4
      ? [{ id: b.id, ring: b.ring, front: path[1], path }] : [];
  });
  const fixed: Array<{ ring: Ring; owner?: string }> = [
    ...L.buildings.filter(b => b.ring.length === 4).map(b => ({ owner: b.id, ring: grown(b.plot ?? b.ring, PASSAGE_M) })),
    ...L.roads.flatMap(r => r.path.slice(1).flatMap((p, i) => far(p, r.path[i]) < 1e-3 ? []
      : [{ ring: corridor(r.path[i], p, (r.width ?? 3) / 2 + (r.access ? 0.3 : roadGap)) }])),
    ...L.greens.flatMap(g => {
      // Greens need not be convex: their triangles from the middle are.
      const c = middle(g.ring);
      return sidesOf(g.ring).map(([a, b]) => ({ ring: [c, a, b] }));
    }),
    ...[...L.piers.map(p => p.ring), ...harbourSolidRings(L.harbours)].map(ring => ({ ring })),
    ...L.walls.flatMap(w => w.polylines.flatMap(l => l.slice(1).map((p, i) => ({ ring: corridor(l[i], p, 2.5) })))),
  ];
  const near = (r: Ring, o: Ring): number => far(middle(r), middle(o));
  const wet = (r: Ring): boolean => layout.site.water.length > 0 && sidesOf(r).some(([a, b]) => {
    const n = Math.ceil(far(a, b));
    return Array.from({ length: n + 1 }, (_, i) => mix(a, b, i / Math.max(1, n))).some(p => inAnyWater(new Point(p.x, p.y), layout.site.water));
  });
  let claims: Claim[] = houses.flatMap(house => {
    const best = regions(house, wish.depthM).map(({ base, region }) => {
      let ring = region;
      for (const o of fixed.filter(f => f.owner !== house.id && near(house.ring, f.ring) < 60 && meets(region, f.ring)).sort((p, q) => near(house.ring, p.ring) - near(house.ring, q.ring)))
        ring = avoid(ring, o.ring, base);
      return { house, base, region: ring, ring };
    }).filter(c => useful(c.ring, c.base) && !wet(c.ring)).sort((p, q) => area(q.ring) - area(p.ring))[0];
    // Some people keep nothing but grass and a bench.
    return best && rng.float() < (wish.share ?? 0.9) ? [best] : [];
  });
  // Two gardens that meet both end on one line between the two houses, so
  // that a single fence serves both. A garden cut too small is given up and
  // its neighbours are measured again without it.
  for (;;) {
    for (const c of claims) c.ring = c.region;
    for (const [i, p] of claims.entries()) for (const q of claims.slice(i + 1)) if (meets(p.region, q.region)) {
      const { line } = parting(p.house.ring, q.house.ring);
      p.ring = clip(p.ring, line);
      q.ring = clip(q.ring, flip(line));
    }
    const small = claims.filter(c => !useful(c.ring, c.base)).sort((p, q) => area(p.ring) - area(q.ring))[0];
    if (!small) break;
    claims = claims.filter(c => c !== small);
  }

  const gardens: GardenFeature[] = [], fences: FenceFeature[] = [], drawn: Array<[ScenePoint, ScenePoint]> = [];
  for (const { house, base, ring } of claims) {
    const id = `garden:${house.id}`, size = area(ring), dice = rng.float(), material = rng.float();
    const use = size < 40 || dice < 0.45 ? 'kitchen' : dice < 0.8 ? 'orchard' : 'animals';
    const garden: GardenFeature = { id, buildingId: house.id, ring, use, fenced: false, beds: [] };
    const l = far(base.a, base.b), t = { x: (base.b.x - base.a.x) / l, y: (base.b.y - base.a.y) / l };
    const place = (s: number, d: number): ScenePoint => ({ x: base.a.x + t.x * s + base.out.x * d, y: base.a.y + t.y * s + base.out.y * d });
    const box = (s: number, d: number, w: number, h: number): Ring => [place(s, d), place(s + w, d), place(s + w, d + h), place(s, d + h)];
    const edge = (p: ScenePoint): number => pointInPolygon(new Point(p.x, p.y), ring) ? Math.min(...sidesOf(ring).map(([a, b]) => toSegment(p, a, b))) : -1;
    const tilled = use === 'kitchen' ? 9 : use === 'orchard' ? 3.4 : 0;
    const bedLength = 2.4 + rng.float() * 1.6;
    let shell = ring;
    for (const o of outward(ring)) shell = clip(shell, { ...o, d: o.d - 0.55 });
    for (let d = 1.1; d < tilled; d += 1.65) for (let s = -SIDE_M; s < l + SIDE_M; s += bedLength + 0.55) {
      let bed = box(s, d, bedLength, 1.1);
      if (shell.length > 2) for (const o of outward(shell)) bed = clip(bed, o);
      if (shell.length > 2 && bed.length > 2 && area(bed) > 1 && narrowest(bed) > 0.6) garden.beds.push(bed);
    }
    if (use === 'animals') {
      const hut = Array.from({ length: 60 }, (_, i) => box((i % 10) * l / 9 - 1, 2 + Math.floor(i / 10) * 1.5, 2, 1.6))
        .filter(h => h.every(p => edge(p) > 0.4)).at(-1);
      if (hut) garden.shed = hut;
    }
    garden.trees = [];
    if (use !== 'kitchen' || size > 45) for (let d = tilled ? Math.min(tilled, 9) + 1.2 : 2.5; d < 40; d += 4.3) for (let s = -SIDE_M + 1.2; s < l + SIDE_M; s += 4.3) {
      const p = place(s + (rng.float() - 0.5) * 0.9, d + (rng.float() - 0.5) * 0.9);
      if (edge(p) < 1.1 || (garden.shed && toRing(p, garden.shed) < 1.5) || garden.beds.some(b => toRing(p, b) < 0.5)) continue;
      if (use === 'animals' && garden.trees.length > 1) break;
      garden.trees.push(p);
    }
    // Beds and animals need a fence; many an orchard stands open.
    garden.fenced = use !== 'orchard' || dice < 0.65;
    gardens.push(garden);
    if (!garden.fenced) continue;
    const style = material < 0.4 ? 'poles' : material < 0.75 || use === 'animals' ? 'woven' : 'hedge';
    const pieces = sidesOf(ring).flatMap(([a, b]) => far(a, b) < 0.05 ? [] : uncovered(a, b, [...drawn, ...sidesOf(house.ring)])
      .map(([x, y]): [ScenePoint, ScenePoint] => [mix(a, b, x), mix(a, b, y)]));
    // The gate opens on common ground, as near to the front door as it can.
    const spots = pieces.flatMap((piece, i) => {
      const m = far(...piece), n = Math.floor((m - GATE_M - 0.3) / 0.5);
      return Array.from({ length: Math.max(0, n + 1) }, (_, k) => ({ i, at: (0.15 + GATE_M / 2 + k * 0.5) / m }));
    }).map(s => ({ ...s, p: mix(...pieces[s.i], s.at) })).filter(({ p }) =>
      claims.every(c => c.house === house || toRing(p, c.ring) > 0.7) && L.buildings.every(b => toRing(p, b.ring) > 0.45));
    const gate = spots.sort((p, q) => far(p.p, house.front) - far(q.p, house.front))[0];
    if (!gate) { garden.fenced = false; continue; }
    const [a, b] = pieces[gate.i], half = GATE_M / 2 / far(a, b), g1 = mix(a, b, gate.at - half), g2 = mix(a, b, gate.at + half);
    garden.gate = [g1, g2];
    const posts = pieces.flatMap((p, i): Array<[ScenePoint, ScenePoint]> => i === gate.i ? [[a, g1], [g2, b]] : [p]);
    drawn.push(...pieces);
    const lines: Ring[] = [];
    for (const [p, q] of posts) {
      if (far(p, q) < 0.05) continue;
      const last = lines.at(-1);
      if (last && far(last.at(-1)!, p) < 1e-3) last.push(q); else lines.push([p, q]);
    }
    if (lines.length > 1 && far(lines.at(-1)!.at(-1)!, lines[0][0]) < 1e-3) lines[0].unshift(...lines.pop()!.slice(0, -1));
    lines.forEach((path, i) => fences.push({ id: `fence:${house.id}:${i}`, gardenId: id, style, path }));
  }
  L.gardens = gardens;
  L.fences = fences;
}

/** Regional plants: a shade tree, fruit trees and a bush. */
const PLANTS: Record<string, { shade: string[]; fruit: string[]; bush: string[] }> = {
  temperate: { shade: ['oak', 'beech'], fruit: ['apple'], bush: ['hawthorn', 'bramble'] },
  desert: { shade: ['acacia', 'date-palm'], fruit: ['olive', 'date-palm'], bush: ['sage-scrub', 'saltbush'] },
  tundra: { shade: ['treeline-spruce'], fruit: ['dwarf-willow'], bush: ['dwarf-birch', 'prostrate-juniper'] },
  tropical: { shade: ['fig', 'rainforest-canopy'], fruit: ['banana', 'coconut-palm'], bush: ['understory-shrub', 'flowering-ginger'] },
  coastal: { shade: ['windswept-pine'], fruit: ['sheltered-apple'], bush: ['sea-buckthorn', 'tamarisk'] },
};

/** Plant the gardens, then the odd corners between houses. Runs after the
 * countryside is dressed, so its own plants stay as they are. */
export function plantGardens(layout: Layout, seed: number): void {
  const { scene, site, green } = layout, L = scene.layers;
  if (!L.gardens) return;
  const rng = new SeededRandom(seed ^ 0x71ee), biome = artworkBiome(site.biome), plants = PLANTS[biome] ?? PLANTS.temperate;
  const make = (role: 'shade' | 'fruit' | 'bush', at: ScenePoint, gardenId?: string): VegetationInstance => {
    const pool = plants[role], kind = `sm-flora-${pool[rng.int(0, pool.length)]}-${'abc'[rng.int(0, 3)]}--${biome}`;
    const wide = ARTWORK_MANIFEST[kind]?.footprint?.[0] ?? 4;
    const most = role === 'fruit' ? 4.4 : role === 'shade' ? 11 : 3;
    return { at, kind, role, scale: Math.min(most, wide) * (0.85 + rng.float() * 0.3), rotationDeg: 0, ...(gardenId ? { gardenId } : {}) };
  };
  for (const g of L.gardens) for (const p of g.trees ?? []) L.vegetation.push(make('fruit', p, g.id));

  const homes = L.buildings.filter(b => !b.id?.startsWith('building:rural:'));
  const pieces = L.roads.flatMap(r => r.path.slice(1).map((p, i) => ({ a: r.path[i], b: p, half: (r.width ?? 3) / 2 })));
  /** Metres of free ground around a point; crowns may hang over ways and gardens a little. */
  const room = (p: ScenePoint, square = false): number => {
    if (inAnyWater(new Point(p.x, p.y), site.water)) return 0;
    let free = Math.min(...homes.map(b => toRing(p, b.plot ?? b.ring)));
    for (const s of pieces) free = Math.min(free, (toSegment(p, s.a, s.b) - s.half) * 1.7);
    for (const g of L.gardens!) free = Math.min(free, toRing(p, g.ring) * 1.7);
    for (const f of L.fields) free = Math.min(free, toRing(p, f.ring));
    if (!square) for (const g of L.greens) free = Math.min(free, toRing(p, g.ring));
    for (const v of L.vegetation) free = Math.min(free, far(p, v.at) - v.scale / 2);
    return free;
  };
  // The old tree by the green: the roomiest spot on or beside it.
  const spots = Array.from({ length: 144 }, (_, i) => {
    const a = i * Math.PI / 18, d = green.diameter / 2 * (0.6 + 0.2 * Math.floor(i / 36));
    const p = { x: green.centre.x + Math.cos(a) * d, y: green.centre.y + Math.sin(a) * d };
    return { p, free: room(p, true) };
  }).sort((p, q) => q.free - p.free);
  if (spots[0] && spots[0].free > 1.5) {
    const old = make('shade', spots[0].p);
    L.vegetation.push({ ...old, scale: Math.min(old.scale, Math.max(5, spots[0].free * 2)) });
  }
  const wanted = Math.round(homes.length * (site.plots?.gardens?.plantsPerHouse ?? 0.7));
  for (let tries = 0, planted = 0; tries < Math.max(homes.length, wanted) * 40 && planted < wanted; tries++) {
    const home = middle(homes[rng.int(0, homes.length)].ring), a = rng.float() * Math.PI * 2, d = 4 + rng.float() * 14;
    const p = { x: home.x + Math.cos(a) * d, y: home.y + Math.sin(a) * d }, dice = rng.float();
    const plant = make(dice < 0.12 ? 'shade' : dice < 0.5 ? 'fruit' : 'bush', p);
    if (room(p) < Math.max(0.9, plant.scale / 2)) continue;
    L.vegetation.push(plant);
    planted++;
  }
}
