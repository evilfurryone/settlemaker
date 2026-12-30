import { describe, expect, it } from 'vitest';
import { generateSettlement } from '../../src/index.js';
import type { AzgaarBurgInput, VillagePlots } from '../../src/input/azgaar-input.js';

type P = [number, number];
const burg = (plots?: VillagePlots): AzgaarBurgInput => ({
  name: 'Market village', population: 400, biome: 'tropical rainforest', koppen: 'Af', temperature: 26,
  port: false, citadel: false, walls: false, plaza: true, temple: false, shanty: false, capital: false, trade: true,
  roadBearings: [
    { bearing_deg: 294, route_id: 'west', kind: 'town', through: false },
    { bearing_deg: 74, route_id: 'east', kind: 'town', through: false },
    { bearing_deg: 359, route_id: 'north', kind: 'local', through: false },
  ],
  ...(plots ? { plots } : {}),
}) as AzgaarBurgInput;
const PLOTS: VillagePlots = { gapM: 1, roadGapM: 0.6, minDwellingM: 6, reserve: { inn: { frontageM: 14, depthM: 25 } } };

const nearest = ([x, y]: P, [a, b]: P, [c, d]: P) => {
  const u = c - a, v = d - b, t = Math.max(0, Math.min(1, ((x - a) * u + (y - b) * v) / (u * u + v * v || 1)));
  return Math.hypot(x - a - t * u, y - b - t * v);
};
const sides = (r: P[]) => r.map((p, i): [P, P] => [p, r[(i + 1) % r.length]]);
const inside = ([x, y]: P, r: P[]) => sides(r).filter(([a, b]) => (a[1] > y) !== (b[1] > y)
  && x < a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0])).length % 2 === 1;
/** Clear distance between two rings, zero when they meet. */
function gap(a: P[], b: P[]) {
  if (a.some(p => inside(p, b)) || b.some(p => inside(p, a))) return 0;
  const turn = (p: P, q: P, r: P) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  for (const [p, q] of sides(a)) for (const [r, s] of sides(b))
    if (turn(p, q, r) * turn(p, q, s) < 0 && turn(r, s, p) * turn(r, s, q) < 0) return 0;
  return Math.min(...a.flatMap(p => sides(b).map(([c, d]) => nearest(p, c, d))),
    ...b.flatMap(p => sides(a).map(([c, d]) => nearest(p, c, d))));
}
function plan(seed: number, plots?: VillagePlots) {
  const { geojson } = generateSettlement(burg(plots), { seed });
  const of = (layer: string) => (geojson as any).features.filter((f: any) => f.properties.layer === layer);
  const ring = (f: any): P[] => f.geometry.coordinates[0].slice(0, -1);
  const glyphs = new Map(of('symbol').map((f: any) => [f.properties.building_id, f.properties.glyph]));
  return {
    unassigned: (geojson as any).metadata.residents.unassigned as number,
    buildings: of('building').map((f: any) => ({ id: f.properties.building_id as string, ring: ring(f), glyph: glyphs.get(f.properties.building_id) as string })),
    plots: of('plot').map((f: any) => ({ building: f.properties.building_id as string, ring: ring(f) })),
    streets: of('street').map((f: any) => ({ id: f.properties.street_id as string, line: f.geometry.coordinates as P[], width: f.properties.width as number })),
    geojson,
  };
}
const lengths = (r: P[]) => [Math.hypot(r[1][0] - r[0][0], r[1][1] - r[0][1]), Math.hypot(r[2][0] - r[1][0], r[2][1] - r[1][1])];

describe('village plots', () => {
  for (const seed of [11, 12, 13]) describe(`seed ${seed}`, () => {
    const p = plan(seed, PLOTS);
    it('still houses everybody', () => expect(p.unassigned).toBe(0));
    it('keeps the asked gap between all buildings', () => {
      for (const [i, a] of p.buildings.entries()) for (const b of p.buildings.slice(i + 1))
        expect(gap(a.ring, b.ring), `${a.id} ${b.id}`).toBeGreaterThan(0.999);
    });
    it('keeps every building and plot that far from the edge of every road', () => {
      for (const s of p.streets) if (!s.id.startsWith('access:')) for (let i = 1; i < s.line.length; i++)
        for (const b of [...p.buildings, ...p.plots.map((q: any) => ({ id: 'the plot', ring: q.ring }))])
          expect(gap([s.line[i - 1], s.line[i]], b.ring) - s.width / 2, `${s.id} ${b.id}`).toBeGreaterThan(0.549);
    });
    it('makes no dwelling smaller than asked, nor all alike', () => {
      const homes = p.buildings.filter((b: any) => b.glyph.startsWith('sm-house'));
      const least = homes.map((b: any) => Math.min(...lengths(b.ring)));
      expect(homes.length).toBeGreaterThan(80);
      expect(Math.min(...least)).toBeGreaterThan(5.999);
      expect(new Set(least.map((m: number) => m.toFixed(2))).size).toBeGreaterThan(20);
    });
    it('reserves the inn plot, with the inn on it and nothing else', () => {
      expect(p.plots).toHaveLength(1);
      const [plot] = p.plots;
      const size = lengths(plot.ring).sort((a, b) => a - b);
      expect(size[0]).toBeCloseTo(14, 5);
      expect(size[1]).toBeCloseTo(25, 5);
      const inn = p.buildings.find((b: any) => b.id === plot.building)!;
      expect(inn.glyph).toMatch(/^sm-inn/);
      const centre: P = [plot.ring.reduce((s: number, q: P) => s + q[0], 0) / 4, plot.ring.reduce((s: number, q: P) => s + q[1], 0) / 4];
      for (const q of inn.ring) expect(inside([q[0] + (centre[0] - q[0]) * 1e-6, q[1] + (centre[1] - q[1]) * 1e-6], plot.ring)).toBe(true);
      for (const b of p.buildings) if (b !== inn) expect(gap(b.ring, plot.ring), b.id).toBeGreaterThan(0.999);
      for (const s of p.streets) if (!s.id.startsWith('access:')) for (let i = 1; i < s.line.length; i++)
        expect(gap([s.line[i - 1], s.line[i]], plot.ring), s.id).toBeGreaterThan(s.width / 2 - 0.051);
    });
  });
  it('changes nothing when omitted or empty', () => {
    const strip = (g: unknown) => JSON.stringify((g as any).features);
    expect(strip(plan(12, {}).geojson)).toBe(strip(plan(12).geojson));
    expect(plan(12).plots).toHaveLength(0);
  });
  it('refuses sizes that make no sense', () => {
    expect(() => plan(12, { gapM: -1 })).toThrow(/plots\.gapM/);
    expect(() => plan(12, { roadGapM: Infinity })).toThrow(/plots\.roadGapM/);
    expect(() => plan(12, { minDwellingM: Number.NaN })).toThrow(/plots\.minDwellingM/);
    expect(() => plan(12, { reserve: { inn: { frontageM: 0, depthM: 20 } } })).toThrow(/plots\.reserve\.inn/);
  });
});
