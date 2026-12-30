import { describe, expect, it } from 'vitest';
import { generateSettlement } from '../../src/index.js';
import type { AzgaarBurgInput, VillagePlots } from '../../src/input/azgaar-input.js';

type P = [number, number];
const PLOTS: VillagePlots = { gapM: 1, roadGapM: 0.6, minDwellingM: 6, reserve: { inn: { frontageM: 14, depthM: 25 } } };
const burg = (plots: VillagePlots, biome = 'tropical rainforest'): AzgaarBurgInput => ({
  name: 'Market village', population: 400, biome, port: false, citadel: false, walls: false, plaza: true, temple: false,
  shanty: false, capital: false, trade: true,
  roadBearings: [
    { bearing_deg: 294, route_id: 'west', kind: 'town', through: false },
    { bearing_deg: 74, route_id: 'east', kind: 'town', through: false },
    { bearing_deg: 359, route_id: 'north', kind: 'local', through: false },
  ],
  plots,
}) as AzgaarBurgInput;

const nearest = ([x, y]: P, [a, b]: P, [c, d]: P) => {
  const u = c - a, v = d - b, t = Math.max(0, Math.min(1, ((x - a) * u + (y - b) * v) / (u * u + v * v || 1)));
  return Math.hypot(x - a - t * u, y - b - t * v);
};
const sides = (r: P[]) => r.map((p, i): [P, P] => [p, r[(i + 1) % r.length]]);
const steps = (l: P[]) => l.slice(1).map((p, i): [P, P] => [l[i], p]);
const length = ([a, b]: [P, P]) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const inside = ([x, y]: P, r: P[]) => sides(r).filter(([a, b]) => (a[1] > y) !== (b[1] > y)
  && x < a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0])).length % 2 === 1;
/** Points every quarter metre along a segment. */
const along = ([a, b]: [P, P]): P[] => {
  const n = Math.max(1, Math.ceil(length([a, b]) / 0.25));
  return Array.from({ length: n + 1 }, (_, i): P => [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]);
};
/** How far a point lies inside a ring; negative outside. */
const depth = (p: P, r: P[]) => (inside(p, r) ? 1 : -1) * Math.min(...sides(r).map(([a, b]) => nearest(p, a, b)));
/** A grid of points inside a ring, and its outline. */
const cover = (r: P[]): P[] => {
  const xs = r.map(p => p[0]), ys = r.map(p => p[1]), out = sides(r).flatMap(along);
  for (let x = Math.min(...xs); x < Math.max(...xs); x += 0.5) for (let y = Math.min(...ys); y < Math.max(...ys); y += 0.5)
    if (inside([x, y], r)) out.push([x, y]);
  return out;
};
function plan(seed: number, plots: VillagePlots, biome?: string) {
  const { geojson, svg } = generateSettlement(burg(plots, biome), { seed });
  const features = (geojson as any).features as any[];
  const of = (layer: string) => features.filter(f => f.properties.layer === layer);
  const ring = (f: any): P[] => f.geometry.coordinates[0].slice(0, -1);
  return {
    svg, features, of,
    unassigned: (geojson as any).metadata.residents.unassigned as number,
    buildings: of('building').map(f => ({ id: f.properties.building_id as string, ring: ring(f) })),
    plots: of('plot').map(ring),
    greens: of('green').map(ring),
    streets: of('street').map(f => ({ id: f.properties.street_id as string, line: f.geometry.coordinates as P[], width: f.properties.width as number })),
    gardens: of('garden').map(f => ({ ...f.properties, id: f.properties.garden_id as string, ring: ring(f) })),
    beds: of('garden-bed').map(f => ({ garden: f.properties.garden_id as string, ring: ring(f) })),
    fences: of('fence').map(f => ({ garden: f.properties.garden_id as string, style: f.properties.style as string, line: f.geometry.coordinates as P[] })),
    gates: of('garden-gate').map(f => ({ garden: f.properties.garden_id as string, line: f.geometry.coordinates as P[] })),
    trees: of('vegetation').filter(f => f.properties.role).map(f => ({ role: f.properties.role as string, garden: f.properties.garden_id as string | undefined, at: f.geometry.coordinates as P, width: f.properties.width_m as number })),
  };
}

describe('village gardens', () => {
  for (const seed of [11, 12, 13]) describe(`seed ${seed}`, () => {
    const bare = plan(seed, PLOTS), p = plan(seed, { ...PLOTS, gardens: { depthM: 14 } });
    it('leaves every building and street where it was', () => {
      expect(p.buildings).toEqual(bare.buildings);
      expect(p.streets.filter(s => !s.id.startsWith('trunk-town') && !s.id.startsWith('trunk-local')))
        .toEqual(bare.streets.filter(s => !s.id.startsWith('trunk-town') && !s.id.startsWith('trunk-local')));
      expect(p.unassigned).toBe(0);
    });
    it('gives many houses a garden, of more than one use', () => {
      expect(p.gardens.length).toBeGreaterThan(30);
      expect(new Set(p.gardens.map(g => g.building_id)).size).toBe(p.gardens.length);
      expect(new Set(p.gardens.map(g => g.use)).size).toBe(3);
    });
    it('keeps gardens off roads, paths, buildings, reserved plots, the green and each other', () => {
      for (const g of p.gardens) for (const q of cover(g.ring)) {
        for (const b of p.buildings) if (depth(q, b.ring) > 0.01) throw new Error(`${g.id} runs into ${b.id}`);
        for (const r of [...p.plots, ...p.greens]) if (depth(q, r) > 0.01) throw new Error(`${g.id} runs into a plot or the green`);
        for (const s of p.streets) for (const [a, b] of steps(s.line))
          if (nearest(q, a, b) < s.width / 2 + 0.2) throw new Error(`${g.id} runs into ${s.id}`);
        for (const o of p.gardens) if (o !== g && depth(q, o.ring) > 0.01) throw new Error(`${g.id} runs into ${o.id}`);
      }
    });
    it('puts one fence, not two, between neighbours', () => {
      const pieces = p.fences.flatMap((f, i) => steps(f.line).map(s => ({ i, s })));
      for (const { i, s } of pieces) for (const o of pieces) if (o.i > i) {
        const beside = along(s).filter(q => nearest(q, ...o.s) < 0.2).length * 0.25;
        expect(beside, `${p.fences[i].garden} and ${p.fences[o.i].garden}`).toBeLessThan(1);
      }
    });
    it('runs every fence along its garden and never over a way', () => {
      expect(p.fences.length).toBeGreaterThan(20);
      expect(new Set(p.fences.map(f => f.style)).size).toBe(3);
      for (const f of p.fences) {
        const g = p.gardens.find(o => o.id === f.garden)!;
        for (const q of steps(f.line).flatMap(along)) {
          expect(Math.abs(depth(q, g.ring))).toBeLessThan(0.02);
          for (const s of p.streets) for (const [a, b] of steps(s.line)) if (nearest(q, a, b) < s.width / 2 + 0.2) throw new Error(`${f.garden} fences off ${s.id}`);
        }
      }
    });
    it('gives every fenced garden a gate one can walk through, with no fence in it', () => {
      const fenced = p.gardens.filter(g => g.fenced);
      expect(fenced.length).toBeLessThan(p.gardens.length);
      for (const g of fenced) {
        const gates = p.gates.filter(o => o.garden === g.id);
        expect(gates, g.id).toHaveLength(1);
        expect(length(gates[0].line as [P, P])).toBeGreaterThan(0.99);
        const middle: P = [(gates[0].line[0][0] + gates[0].line[1][0]) / 2, (gates[0].line[0][1] + gates[0].line[1][1]) / 2];
        for (const f of p.fences) for (const [a, b] of steps(f.line)) expect(nearest(middle, a, b), g.id).toBeGreaterThan(0.45);
        // Nobody opens a gate into a wall, or into a neighbour's beds.
        for (const o of p.gardens) if (o !== g) expect(depth(middle, o.ring), g.id).toBeLessThan(-0.05);
        for (const b of p.buildings) expect(depth(middle, b.ring), g.id).toBeLessThan(-0.3);
      }
    });
    it('keeps beds and fruit trees inside their gardens', () => {
      expect(p.beds.length).toBeGreaterThan(p.gardens.length);
      for (const b of p.beds) for (const q of b.ring) expect(depth(q, p.gardens.find(g => g.id === b.garden)!.ring)).toBeGreaterThan(0.3);
      for (const t of p.trees) if (t.garden) expect(depth(t.at, p.gardens.find(g => g.id === t.garden)!.ring)).toBeGreaterThan(0.8);
    });
    it('plants the leftover ground, clear of houses and ways', () => {
      const wild = p.trees.filter(t => !t.garden);
      expect(new Set(wild.map(t => t.role))).toEqual(new Set(['shade', 'fruit', 'bush']));
      expect(wild.length).toBeGreaterThan(20);
      for (const t of p.trees) {
        for (const b of p.buildings) expect(depth(t.at, b.ring), b.id).toBeLessThan(-0.4);
        for (const s of p.streets) for (const [a, b] of steps(s.line)) expect(nearest(t.at, a, b) - s.width / 2, s.id).toBeGreaterThan(0.4);
      }
    });
    it('draws them', () => {
      expect(p.svg).toContain('id="gardens"');
      expect(p.svg).toContain('id="fences"');
      expect(bare.svg).not.toContain('id="gardens"');
    });
  });
  it('knows plants for every kind of country', () => {
    for (const biome of ['temperate deciduous forest', 'hot desert', 'tundra', 'tropical rainforest'])
      expect(plan(12, { ...PLOTS, gardens: { depthM: 14 } }, biome).trees.length, biome).toBeGreaterThan(10);
  });
  it('makes shallower gardens when asked', () => {
    const area = (d: number) => plan(12, { ...PLOTS, gardens: { depthM: d } }).gardens.reduce((n, g) => n
      + Math.abs(sides(g.ring).reduce((s, [a, b]) => s + a[0] * b[1] - b[0] * a[1], 0)) / 2, 0);
    expect(area(6)).toBeLessThan(area(14) * 0.8);
  });
  it('can be toned down to a few gardens, or to greenery alone', () => {
    const of = (gardens: VillagePlots['gardens']) => plan(12, { ...PLOTS, gardens });
    const usual = of({ depthM: 14 }), few = of({ depthM: 14, share: 0.3, plantsPerHouse: 0.1 }), none = of({ depthM: 14, share: 0, plantsPerHouse: 1.5 });
    const wild = (p: typeof usual) => p.trees.filter(t => !t.garden).length;
    expect(few.gardens.length).toBeGreaterThan(5);
    expect(few.gardens.length).toBeLessThan(usual.gardens.length * 0.6);
    expect(wild(few)).toBeLessThan(wild(usual) / 2);
    expect(none.gardens).toHaveLength(0);
    expect(none.fences).toHaveLength(0);
    expect(wild(none)).toBeGreaterThan(wild(usual));
    expect(few.buildings).toEqual(usual.buildings);
  });
  it('refuses a depth that makes no sense', () => {
    expect(() => plan(12, { gardens: { depthM: 9, share: 2 } })).toThrow(/share/);
    expect(() => plan(12, { gardens: { depthM: 9, plantsPerHouse: -1 } })).toThrow(/plantsPerHouse/);
    expect(() => plan(12, { gardens: { depthM: 0 } })).toThrow(/plots\.gardens/);
    expect(() => plan(12, { gardens: { depthM: Infinity } })).toThrow(/plots\.gardens/);
  });
});
