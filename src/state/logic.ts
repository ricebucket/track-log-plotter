import type { ColorKey, HaloKey, LoadedTrack, MeasureKey } from '../model/types';
import { MEASURES } from '../model/types';
import { hasMeasure } from '../color/scale';
// The nearest time in a sorted list lives with the other number helpers; it is still found here.
export { nearestIndex } from '../derive/geo';

export const LOAD_LIMIT = 10;
export const SHOW_LIMIT = 3;
export const LETTERS = 'ABCDEFGHIJ';

export interface TrackItem {
  /**
   * What the app knows the track by, given to no other track, even once this one has left the list: whatever refers to a
   * track (the selection, a notice, a picked point, a combined track's sources) holds this, and finds nothing once the
   * track has gone.
   */
  id: string;
  /**
   * The letter the track shows, on its badge and in its labels: the first one free as it was added, so a track added
   * after this one has gone may show it too. Only ever shown, never used to find a track.
   */
  letter: string;
  track: LoadedTrack;
  vis: boolean;
  color: ColorKey;
  halo: HaloKey;
  /** Color range (0 blue, 1 orange, 2 teal) used while several tracks are shown. */
  fam: number;
  /** A combined track only: whether each of its logs is drawn (thin lines, dots at the cursor, a timeline lane). */
  logs?: boolean[];
  /** A combined track only: its sources' ids, in its sources' order. */
  sources?: string[];
  /** A name the user gave the track; its file's own name stays in track.file. */
  customName?: string;
}

/** What the app calls a track: the name the user gave it, else its file's name. */
export function trackName(x: TrackItem): string {
  return x.customName ?? x.track.file;
}

/**
 * Names a track. Spaces at either end don't count; a blank name, or the
 * file's own name, takes it back to its file's name. A track whose name
 * doesn't change stays the same object.
 */
export function setName(items: TrackItem[], id: string, name: string): TrackItem[] {
  const v = name.trim();
  return items.map((x) => {
    if (x.id !== id) return x;
    const custom = v && v !== x.track.file ? v : undefined;
    if (custom === x.customName) return x;
    const next = { ...x };
    if (custom === undefined) delete next.customName;
    else next.customName = custom;
    return next;
  });
}

// Tracks never change after loading, so a number per track identifies its data.
const uids = new WeakMap<LoadedTrack, number>();
let nextUid = 1;
export function trackUid(t: LoadedTrack): number {
  let id = uids.get(t);
  if (!id) { id = nextUid++; uids.set(t, id); }
  return id;
}

const measureSets = new WeakMap<LoadedTrack, ReadonlySet<MeasureKey>>();

/** Measures a track has values for. Tracks don't change after loading, so this is worked out once. */
export function measuresOf(track: LoadedTrack): ReadonlySet<MeasureKey> {
  let m = measureSets.get(track);
  if (!m) { m = new Set(MEASURES.filter((k) => hasMeasure(track, k))); measureSets.set(track, m); }
  return m;
}

/**
 * New tracks start with HDOP for the halo; without HDOP, the logger's horizontal accuracy, then the satellites used;
 * a track with motion data but no fix quality shows acceleration in the halo instead. The color is the first measure
 * down the list that the track has and the halo hasn't taken: speed for most, elevation for a log without times that
 * has heights, one color for a track with nothing else.
 */
export function defaultsFor(track: LoadedTrack): { color: ColorKey; halo: HaloKey } {
  const m = measuresOf(track);
  const halo: HaloKey = m.has('hdop') ? 'hdop' : m.has('hacc') ? 'hacc' : m.has('sats') ? 'sats' : m.has('accel') ? 'accel' : 'off';
  return { color: MEASURES.find((k) => k !== halo && m.has(k)) ?? 'none', halo };
}

let nextTrackId = 1;
/** A new track's id: never given before in this visit. */
function newTrackId(): string {
  return `t${nextTrackId++}`;
}

/** The first letter no track in the list shows. */
function freeLetter(items: readonly TrackItem[]): string {
  return [...LETTERS].find((l) => !items.some((t) => t.letter === l))!;
}

/** The first color range no other shown track uses, preferring the track's own. */
function freeFamily(items: TrackItem[], self: TrackItem): number {
  const used = new Set(items.filter((t) => t.vis && t.id !== self.id).map((t) => t.fam));
  if (!used.has(self.fam)) return self.fam;
  for (let k = 0; k < 3; k++) if (!used.has(k)) return k;
  return self.fam;
}

export interface AddResult { items: TrackItem[]; added: string[]; skipped: number }

/** Adds loaded tracks up to the load limit; the first three shown tracks become visible. */
export function addTracks(items: TrackItem[], loaded: LoadedTrack[]): AddResult {
  const out = [...items];
  const added: string[] = [];
  let skipped = 0;
  for (const track of loaded) {
    if (out.length >= LOAD_LIMIT) { skipped++; continue; }
    const vis = out.filter((t) => t.vis).length < SHOW_LIMIT;
    const item: TrackItem = { id: newTrackId(), letter: freeLetter(out), track, vis, ...defaultsFor(track), fam: 0 };
    item.fam = vis ? freeFamily(out, item) : LETTERS.indexOf(item.letter) % 3;
    out.push(item);
    added.push(item.id);
  }
  return { items: out, added, skipped };
}

export interface VisResult { items: TrackItem[]; limited: boolean }

/** Shows or hides a track. Showing a fourth is refused; shown tracks never change color range. */
export function setVisible(items: TrackItem[], id: string, vis: boolean): VisResult {
  const t = items.find((x) => x.id === id);
  if (!t || t.vis === vis) return { items, limited: false };
  if (vis && items.filter((x) => x.vis).length >= SHOW_LIMIT) return { items, limited: true };
  const next = items.map((x) => (x.id === id ? { ...x, vis, fam: vis ? freeFamily(items, x) : x.fam } : x));
  return { items: next, limited: false };
}

export function removeTrack(items: TrackItem[], id: string): TrackItem[] {
  return items.filter((x) => x.id !== id);
}

/** Removes several tracks at once. */
export function removeTracks(items: TrackItem[], ids: readonly string[]): TrackItem[] {
  return items.filter((x) => !ids.includes(x.id));
}

export type CombinedResult = { items: TrackItem[]; id: string } | { items: TrackItem[]; id: null };

/**
 * Adds a combined track right after the last of its logs in the list, with
 * every log's lines on. Its logs are hidden (the combined track draws them
 * itself) and it is shown, unless three other tracks already show: then it is
 * added hidden (the list says why). Nothing is added when the list is full.
 */
export function addCombined(items: TrackItem[], track: LoadedTrack, sourceIds: readonly string[]): CombinedResult {
  if (items.length >= LOAD_LIMIT) return { items, id: null };
  let out = items.map((x) => (sourceIds.includes(x.id) ? { ...x, vis: false } : x));
  const vis = out.filter((t) => t.vis).length < SHOW_LIMIT;
  const n = 'combo' in track ? (track as { combo: { sources: unknown[] } }).combo.sources.length : 0;
  const item: TrackItem = { id: newTrackId(), letter: freeLetter(out), track, vis, ...defaultsFor(track), fam: 0, logs: Array.from({ length: n }, () => true), sources: [...sourceIds] };
  item.fam = vis ? freeFamily(out, item) : LETTERS.indexOf(item.letter) % 3;
  const at = Math.max(-1, ...sourceIds.map((s) => out.findIndex((x) => x.id === s))) + 1;
  out = [...out.slice(0, at), item, ...out.slice(at)];
  return { items: out, id: item.id };
}

/** Swaps a combined track's own copy of itself for a new version (new trust shares), keeping its settings. */
export function replaceTrack(items: TrackItem[], id: string, track: LoadedTrack): TrackItem[] {
  return items.map((x) => (x.id === id ? { ...x, track } : x));
}

/** Turns one log of a combined track on or off. */
export function setLogShown(items: TrackItem[], id: string, k: number, on: boolean): TrackItem[] {
  return items.map((x) => (x.id === id && x.logs ? { ...x, logs: x.logs.map((v, j) => (j === k ? on : v)) } : x));
}

export function setColor(items: TrackItem[], id: string, color: ColorKey): TrackItem[] {
  return items.map((x) => (x.id === id ? { ...x, color } : x));
}

export function setHalo(items: TrackItem[], id: string, halo: HaloKey): TrackItem[] {
  return items.map((x) => (x.id === id ? { ...x, halo } : x));
}

/** Copies one track's color and halo measures to every track that has them. */
export function applyToAll(items: TrackItem[], fromId: string): TrackItem[] {
  const src = items.find((x) => x.id === fromId);
  if (!src) return items;
  return items.map((x) => {
    if (x.id === fromId) return x;
    const m = measuresOf(x.track);
    const color = src.color === 'none' || m.has(src.color) ? src.color : x.color;
    const halo = src.halo === 'off' || m.has(src.halo) ? src.halo : x.halo;
    return { ...x, color, halo };
  });
}

/**
 * Lines tracks up on one timeline. Tracks recorded at the same time as the
 * reference share its clock; a track recorded at another time is moved so its
 * start lines up with the reference's start. Returns ms to add to each track's
 * times to place them on the timeline.
 */
export function alignOffsets(visible: TrackItem[], refId: string): Record<string, number> {
  const out: Record<string, number> = {};
  const ref = visible.find((x) => x.id === refId) ?? visible[0];
  if (!ref) return out;
  const r0 = ref.track.derived.stats.start, r1 = ref.track.derived.stats.end;
  for (const x of visible) {
    const s = x.track.derived.stats;
    const overlaps = s.start < r1 && s.end > r0;
    out[x.id] = x.id === ref.id || overlaps ? 0 : r0 - s.start;
  }
  return out;
}

/** Time range covered by the visible tracks on the timeline. */
export function axisRange(visible: TrackItem[], offsets: Record<string, number>): [number, number] {
  let a = Infinity, b = -Infinity;
  for (const x of visible) {
    const o = offsets[x.id] ?? 0;
    a = Math.min(a, x.track.derived.stats.start + o);
    b = Math.max(b, x.track.derived.stats.end + o);
  }
  return Number.isFinite(a) ? [a, Math.max(b, a + 1000)] : [0, 1000];
}

