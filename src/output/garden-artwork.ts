import { artworkBiome } from '../assets/artwork.js';
import { biomes } from '../assets/landscape-art.js';
import type { FenceFeature, GardenFeature, ScenePoint } from '../scene/scene.js';

const n = (v: number): string => String(Number(v.toFixed(2)));
const d = (pts: ScenePoint[], close = false): string => pts.map((p, i) => `${i ? 'L' : 'M'}${n(p.x)},${n(p.y)}`).join('') + (close ? 'Z' : '');
const paint = (biome: string | undefined): ((key: string) => string) => {
  const b = artworkBiome(biome) as keyof typeof biomes;
  return key => `var(--sm-landscape-${b}-${key}, ${biomes[b][key as keyof typeof biomes[typeof b]]})`;
};
// Climate palettes turn soil into field colours; dug earth and old wood stay brown everywhere.
const EARTH = 'var(--sm-garden-earth, #86664a)', WOOD = 'var(--sm-garden-wood, #5f452f)', RODS = 'var(--sm-garden-rods, #b08f63)', THATCH = 'var(--sm-garden-shed, #a8875a)';
const at = (a: ScenePoint, b: ScenePoint, t: number): ScenePoint => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** Garden ground, beds with their rows, and sheds. */
export function gardenArtwork(gardens: GardenFeature[], biome?: string, plain = false): string {
  const c = paint(biome), out: string[] = [];
  for (const g of gardens) {
    out.push(`<path data-garden="${g.use}" d="${d(g.ring, true)}" fill="${c(g.use === 'animals' ? 'dry' : 'light')}" fill-opacity="${g.use === 'animals' ? 0.75 : 0.6}"/>`);
    if (plain) continue;
    g.beds.forEach((bed, k) => {
      out.push(`<path d="${d(bed, true)}" fill="${EARTH}" stroke="none" stroke-linejoin="round"/>`);
      // The first side runs along the bed; clipped beds keep shorter rows.
      if (bed.length !== 4) return;
      const [p, q, r, s] = bed, long = Math.hypot(q.x - p.x, q.y - p.y), plants = Math.max(1, Math.round(long / 0.5));
      for (const row of [0.28, 0.72]) for (let i = 0; i < plants; i++) {
        const t = (i + 0.5) / plants, m = at(at(p, q, t), at(s, r, t), row);
        out.push(`<circle cx="${n(m.x)}" cy="${n(m.y)}" r="${k % 3 === 1 ? 0.15 : 0.2}" fill="${c(k % 3 === 2 ? 'light' : 'leaf')}"/>`);
      }
    });
    if (g.shed) out.push(`<path d="${d(g.shed, true)}" fill="${THATCH}" stroke="var(--sm-ink, #33262e)" stroke-width=".14" stroke-linejoin="round"/><path d="${d([at(g.shed[0], g.shed[3], 0.5), at(g.shed[1], g.shed[2], 0.5)])}" fill="none" stroke="var(--sm-ink, #33262e)" stroke-width=".1"/>`);
  }
  return out.join('');
}

/** Fences and hedges at their real places; every gate stands open. */
export function fenceArtwork(fences: FenceFeature[], gardens: GardenFeature[], biome?: string): string {
  const c = paint(biome), out: string[] = [];
  for (const f of fences) {
    const path = d(f.path), line = (width: number, colour: string, extra = ''): void => {
      out.push(`<path data-fence="${f.style}" d="${path}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linejoin="round" ${extra}/>`);
    };
    if (f.style === 'hedge') { line(0.8, c('dark'), 'stroke-linecap="round"'); line(0.45, c('leaf'), 'stroke-linecap="round" stroke-dasharray=".3 .55"'); continue; }
    if (f.style === 'woven') { line(0.32, WOOD); line(0.16, RODS, 'stroke-dasharray=".35 .2"'); continue; }
    line(0.14, WOOD);
    for (let i = 1; i < f.path.length; i++) {
      const a = f.path[i - 1], b = f.path[i], posts = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / 1.8));
      for (let k = i === 1 ? 0 : 1; k <= posts; k++) { const p = at(a, b, k / posts); out.push(`<circle cx="${n(p.x)}" cy="${n(p.y)}" r=".17" fill="${WOOD}"/>`); }
    }
  }
  for (const g of gardens) if (g.gate) {
    const [a, b] = g.gate, u = { x: b.x - a.x, y: b.y - a.y };
    const mid = g.ring.reduce((s, p) => ({ x: s.x + p.x / g.ring.length, y: s.y + p.y / g.ring.length }), { x: 0, y: 0 });
    // The leaf swings inward, two thirds open.
    const inward = -u.y * (mid.x - a.x) + u.x * (mid.y - a.y) > 0 ? 1 : -1;
    const leaf = { x: a.x + u.x * 0.45 - u.y * 0.85 * inward, y: a.y + u.y * 0.45 + u.x * 0.85 * inward };
    out.push(`<path data-gate="1" d="${d([a, leaf])}" fill="none" stroke="${WOOD}" stroke-width=".14"/>`);
    for (const p of [a, b]) out.push(`<circle cx="${n(p.x)}" cy="${n(p.y)}" r=".2" fill="${WOOD}"/>`);
  }
  return out.join('');
}
