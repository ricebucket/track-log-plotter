import { batch, computed, effect, signal } from '@preact/signals';
import type { ColorKey, HaloKey, LoadedTrack, MeasureKey, Note, ParseResult, SpeedUnit } from '../model/types';
import { initialLang, LOCALE, translate, type Lang, type Params } from '../i18n/i18n';
import { addCombined, addTracks, alignOffsets, applyToAll, LOAD_LIMIT, removeTrack, removeTracks, replaceTrack, setColor, setHalo, setLogShown, setName, setVisible, SHOW_LIMIT, trackName, trackUid, type TrackItem } from './logic';
import { checkCombine, combineTracks, isCombined, MAX_LOGS, recombine, type ComboTrack } from '../combine/combine';
import { buildScale, type Scale } from '../color/scale';
import { eleFactor, speedFactor, type Units } from '../format';
import { clockShift, isValidZone, type ZoneSel } from '../time/zones';
import type { BasemapId } from '../map/basemaps';
import { BASEMAP_IDS, isDarkBasemap } from '../map/basemaps';
import { parseFile } from '../parse/client';
import { rereadSpeeds } from '../parse/units';
import { derive } from '../derive/derive';
import { hasFixNear } from './inspect';

// ---------- preferences (remembered in this browser) ----------

const KEY = 'tlp.prefs.v1';
interface Prefs { lang?: Lang; basemap?: BasemapId; dim?: number; zone?: ZoneSel; lastZone?: ZoneSel; units?: Units; panelMin?: boolean; timelineMin?: boolean; arrows?: boolean; fixes?: boolean; gaps?: boolean; haloGraph?: boolean }

/**
 * The saved preferences, each value still to be checked: an older version of
 * the app, or a hand edit, may have left anything there (even `null`).
 */
function readPrefs(): { [K in keyof Prefs]?: unknown } {
  try {
    const p: unknown = JSON.parse(localStorage.getItem(KEY) || '{}');
    return p !== null && typeof p === 'object' && !Array.isArray(p) ? p : {};
  } catch { return {}; }
}
const saved = readPrefs();
/**
 * A phone either way up (on its side it is short, though it may be wider than the phone layout): the list and the
 * timeline both start minimized, so the map has the screen, whatever was open on an earlier visit. Neither is
 * remembered there, nor overwrites what a larger window remembers.
 */
const phone = typeof matchMedia === 'function' && matchMedia('(max-width: 720px), (max-height: 480px)').matches;
/** A saved switch, or its default when what's saved isn't true or false (the text "false" is truthy). */
const flag = (v: unknown, otherwise: boolean): boolean => (typeof v === 'boolean' ? v : otherwise);
/** A saved switch as it was, or nothing. */
const kept = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);
const isZone = (z: unknown): z is ZoneSel => typeof z === 'string' && isValidZone(z);

export const lang = signal<Lang>(initialLang(
  typeof location === 'undefined' ? '' : location.search,
  typeof saved.lang === 'string' ? saved.lang : null,
  typeof navigator === 'undefined' ? [] : navigator.languages ?? [navigator.language],
));
export const locale = computed(() => LOCALE[lang.value]);
/** Translate; reading it inside a component re-renders that component when the language changes. */
export const t = (key: string, params?: Params) => translate(lang.value, key, params);
/** Sentences run together as the language writes them: after a space in English, straight on after 。 in Chinese. */
export const sentences = (...parts: string[]) => parts.join(t('sentence.sep'));

export const basemap = signal<BasemapId>(BASEMAP_IDS.includes(saved.basemap as BasemapId) ? saved.basemap as BasemapId : 'light');
export const dim = signal(typeof saved.dim === 'number' ? Math.min(0.7, Math.max(0, saved.dim)) : 0);
// The list's own "UTC", saved before it was taken as the UTC choice, is that choice.
export const zone = signal<ZoneSel>(saved.zone === 'UTC' ? 'utc' : isZone(saved.zone) ? saved.zone : 'local');
const isNamedZone = (z: unknown): z is ZoneSel => isZone(z) && z !== 'local' && z !== 'utc' && z !== 'UTC';
/** The last zone picked from the list (not Local or UTC): its button keeps showing it. */
export const lastZone = signal<ZoneSel | null>(isNamedZone(saved.zone) ? saved.zone : isNamedZone(saved.lastZone) ? saved.lastZone : null);
effect(() => { const z = zone.value; if (isNamedZone(z)) lastZone.value = z; });
export const units = signal<Units>(saved.units === 'imperial' ? 'imperial' : 'metric');
export const panelMin = signal(phone || flag(saved.panelMin, false));
export const timelineMin = signal(phone || flag(saved.timelineMin, false));
export const showArrows = signal(flag(saved.arrows, true));
export const showFixes = signal(flag(saved.fixes, false));
export const showGaps = signal(flag(saved.gaps, true));
/** The selected track's halo measure as a second graph on the timeline. */
export const showHaloGraph = signal(flag(saved.haloGraph, false));

effect(() => {
  const p: Prefs = {
    lang: lang.value, basemap: basemap.value, dim: dim.value, zone: zone.value, lastZone: lastZone.value ?? undefined, units: units.value,
    panelMin: phone ? kept(saved.panelMin) : panelMin.value, timelineMin: phone ? kept(saved.timelineMin) : timelineMin.value, arrows: showArrows.value, fixes: showFixes.value, gaps: showGaps.value, haloGraph: showHaloGraph.value,
  };
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* private mode: nothing to remember */ }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = LOCALE[p.lang!];
    // The window's title (its tab, the task bar) is the app's name in the language in use.
    document.title = translate(p.lang!, 'app.name');
  }
});

// ---------- tracks ----------

export const items = signal<TrackItem[]>([]);
export const selectedId = signal<string | null>(null);
export const visible = computed(() => items.value.filter((x) => x.vis));
/** The shown tracks with times: a log without times is drawn on the map, but has no place on the timeline. */
export const timedVisible = computed(() => visible.value.filter((x) => !x.track.timeless));
/** The shown tracks in the order the map draws them: from the bottom row up, so the top row is drawn on top. */
export const drawOrder = computed(() => visible.value.toReversed());
export const single = computed(() => visible.value.length === 1);
export const selected = computed(() => items.value.find((x) => x.id === selectedId.value) ?? items.value[0] ?? null);
/**
 * The selected track's letter. It changes only when another track gets selected, not when the
 * selected one changes (a new trust share, a new name): what reads only this doesn't redraw then.
 */
export const selectedLetter = computed(() => selected.value?.id ?? null);
export const dark = computed(() => isDarkBasemap(basemap.value));

/** Offsets that line the visible tracks up on the timeline (see alignOffsets). */
export const offsets = computed(() => alignOffsets(timedVisible.value, selected.value?.id ?? ''));

/**
 * Scales per measure, in the chosen units. Speed and elevation steps come from
 * the shown tracks (or the selected one when none is shown), so they change
 * when tracks are shown or hidden.
 */
let lastScales: { key: string; value: Record<MeasureKey, Scale> } | null = null;
export const scales = computed(() => {
  const shown = visible.value.length ? visible.value : selected.value ? [selected.value] : [];
  const all = shown.map((x) => x.track);
  // Changing a color or halo makes new track items, but the same shown tracks
  // give the same steps: keep the previous scales instead of re-sorting.
  const key = `${all.map(trackUid).join(',')}|${units.value}`;
  if (lastScales?.key === key) return lastScales.value;
  const sf = speedFactor(units.value), ef = eleFactor(units.value);
  const value = {
    speed: buildScale('speed', all, sf),
    ele: buildScale('ele', all, ef),
    grade: buildScale('grade', all),
    hdop: buildScale('hdop', all),
    hacc: buildScale('hacc', all, ef),
    vacc: buildScale('vacc', all, ef),
    sats: buildScale('sats', all),
    accel: buildScale('accel', all),
    fix: buildScale('fix', all),
    hr: buildScale('hr', all),
    steps: buildScale('steps', all),
  } satisfies Record<MeasureKey, Scale>;
  lastScales = { key, value };
  return value;
});

const relativeScales = new WeakMap<LoadedTrack, Scale>();

/** The scale a track uses for a measure; non-standard HDOP gets the track's own quartiles. */
export function scaleFor(track: LoadedTrack, key: MeasureKey): Scale {
  if (key === 'hdop' && track.derived.hdopRelative) {
    // Built once per track, so lanes and legends see the same object on every render.
    let s = relativeScales.get(track);
    if (!s) { s = buildScale('hdop', [track], 1, track); relativeScales.set(track, s); }
    return s;
  }
  return scales.value[key];
}

// ---------- timeline cursor ----------

/** Cursor time on the timeline axis (ms), or null before the user points anywhere. */
export const cursorT = signal<number | null>(null);
/** True while the cursor is being dragged along a track on the map; playback holds still meanwhile. */
export const scrubbing = signal(false);
/** Time of the cursor in a track's own clock. */
export function trackTime(id: string, axisT: number): number {
  return axisT - (offsets.value[id] ?? 0);
}

/**
 * The track whose values the cursor shows (fix card, timeline readout): the
 * selected one where it has a fix near the cursor, otherwise the shown track
 * with the nearest fix. So inside one logger's gap, another's values show.
 */
export const cursorItem = computed<TrackItem | null>(() => {
  const sel = selected.value;
  const ct = cursorT.value;
  if (ct === null) return sel;
  const lane = laneTrack.value ? visible.value.find((x) => x.id === laneTrack.value) : undefined;
  if (lane && hasFixNear(lane.track, trackTime(lane.id, ct))) return lane;
  if (sel?.vis && hasFixNear(sel.track, trackTime(sel.id, ct))) return sel;
  return visible.value.find((it) => hasFixNear(it.track, trackTime(it.id, ct))) ?? sel;
});

/**
 * A point picked on the map in a log without times, by its place in the file. Such a log has no moment for the
 * cursor, so its fix card goes by the point clicked instead. A moment set on the timeline, another track selected,
 * or the card closed, takes it away: one fix card at a time.
 */
export const pickedPoint = signal<{ id: string; i: number } | null>(null);

/** The picked point's track and fix, while that track is the selected one and shown. */
export const pickedFix = computed<{ item: TrackItem; i: number } | null>(() => {
  const p = pickedPoint.value, sel = selected.value;
  return p && sel?.vis && sel.id === p.id && p.i < sel.track.cols.n ? { item: sel, i: p.i } : null;
});

// A moment on the timeline, however it was set (a click, a key, playback), takes the place of a picked point; and
// the point goes with its track's selection, however that moves (another track clicked or opened, the track removed).
effect(() => { if (cursorT.value !== null && pickedPoint.peek()) pickedPoint.value = null; });
effect(() => { const id = selected.value?.id, p = pickedPoint.peek(); if (p && p.id !== id) pickedPoint.value = null; });

/** Opens the fix card at point i (its place in the file) of a log without times, in place of the cursor's moment. */
export function pickPoint(id: string, i: number) {
  batch(() => {
    cursorT.value = null;
    pickedPoint.value = { id, i };
  });
}

// ---------- panels, menus and notices ----------

export type Page = { kind: 'tracks' } | { kind: 'details'; id: string };
export const page = signal<Page>({ kind: 'tracks' });
/** The track whose color, halo and timeline settings sheet is open. */
export const picker = signal<{ id: string } | null>(null);
/** A newly added track whose row the track list scrolls into view once it shows. */
export const reveal = signal<string | null>(null);
export const basemapOpen = signal(false);
export const zoneOpen = signal(false);
/** The track whose timeline lane the pointer last moved the cursor on; its values show at the cursor. */
export const laneTrack = signal<string | null>(null);
/** The part of the timeline shown when zoomed in, or null for all of it. */
export const timelineView = signal<[number, number] | null>(null);
/** The track whose file time zone is being picked (properties page), or null. */
export const clockPicker = signal<string | null>(null);
export const limitNotice = signal<string | null>(null);

export interface LoadNotice { id: string; file: string; problems: number }
export const loadNotice = signal<LoadNotice | null>(null);
export const loadErrors = signal<{ file: string; error: string }[]>([]);

/** What a log can lose as it's read: each kind gets one message, naming the files (the user's rule). */
export const DROP_KINDS = ['timeless', 'void', 'badPosition', 'nullIsland', 'held', 'checksum', 'truncated', 'badRows', 'badXml', 'unclosed', 'eleZero'] as const;
export type DropKind = (typeof DROP_KINDS)[number];
/** One message per kind of points left out: each file and how many (null where a count doesn't apply). */
export interface DropNotice { kind: DropKind; files: { id: string; file: string; n: number | null }[] }
export const dropNotices = signal<DropNotice[]>([]);

/** What a log lost as it was read, by kind (null: a count doesn't apply), from its reader's notes and problems. */
export function dropsOf(track: LoadedTrack): [DropKind, number | null][] {
  const out: [DropKind, number | null][] = [];
  for (const n of track.notes) {
    if (n.kind === 'void' || n.kind === 'badPosition' || n.kind === 'nullIsland' || n.kind === 'timeless') out.push([n.kind, n.count]);
    else if (n.kind === 'repeatsDropped') out.push(['held', n.count]);
    else if (n.kind === 'eleZero') out.push(['eleZero', null]);
  }
  for (const p of track.problems) {
    if (p.kind === 'checksum' || p.kind === 'badRows') out.push([p.kind, p.count]);
    else if (p.kind === 'truncated' || p.kind === 'badXml' || p.kind === 'unclosed') out.push([p.kind, null]);
  }
  return out;
}

/** Problems that lose nothing (bytes taken out, sentences split, lines without a sentence): the load notice tells of these. */
const UNLOSSY = new Set(['glued', 'garbage', 'noSentence']);
export const skippedCount = signal(0);
export const loadingCount = signal(0);
/**
 * How far the sample logs have come while they load, from 0 to 0.9, or null: their bytes take it to 0.9 as they
 * arrive; it stands there while they're read, and goes once they're open.
 */
export const sampleProgress = signal<number | null>(null);

/** Select mode: each track's eye becomes a tick box, and a bar acts on the ticked tracks. */
export const selecting = signal(false);
/** The ticked tracks, in the order they were ticked (with equal trust, the first keeps its clock when combined). */
export const ticked = signal<string[]>([]);
/** What pressing Combine ran into, shown as a notice: a time zone to check, the same recording twice, logs that may not be one trip. */
export type ComboNotice =
  /** ids: the tracks ticked, while each shares time with another as they are: "Combine anyway" combines them.
   * none: they don't (worded so). */
  | { kind: 'zone'; id: string; file: string; ids: string[] | null; none: boolean }
  /** pair: of three tracks ticked, the two that are one recording. */
  | { kind: 'duplicate'; pair: [string, string] | null }
  | { kind: 'apart'; track: ComboTrack; ids: string[] }
  | { kind: 'full' }
  | { kind: 'empty' }
  | { kind: 'tooLong' };
export const comboNotice = signal<ComboNotice | null>(null);

/** Bumped when the map should zoom to the visible tracks. */
export const fitRequest = signal(0);
/** The map's current view, for the Google Maps link. */
export const mapView = signal({ lat: 40.7705, lon: -73.9655, zoom: 13, bearing: 0, pitch: 0 });

// ---------- actions ----------

export function addLoaded(loaded: LoadedTrack[]) {
  if (!loaded.length) return;
  const r = addTracks(items.value, loaded);
  batch(() => {
    items.value = r.items;
    if (r.added.length) {
      // A newly added track becomes the selected one (the first, when several
      // come at once), shown open in the track list, even from a properties page.
      select(r.added[0]);
      reveal.value = r.added[0];
      if (page.value.kind === 'details') page.value = { kind: 'tracks' };
      const added = r.added.map((id) => r.items.find((x) => x.id === id)!);
      // Points left out, one message per kind across the files; problems that lose nothing, the load notice.
      const unlossy = (x: TrackItem) => x.track.problems.filter((p) => UNLOSSY.has(p.kind)).length;
      const withProblems = added.find((x) => unlossy(x) > 0);
      loadNotice.value = withProblems ? { id: withProblems.id, file: withProblems.track.file, problems: unlossy(withProblems) } : null;
      const drops = dropNotices.value.map((d) => ({ ...d, files: [...d.files] }));
      for (const x of added) {
        for (const [kind, n] of dropsOf(x.track)) {
          let d = drops.find((y) => y.kind === kind);
          if (!d) drops.push(d = { kind, files: [] });
          d.files.push({ id: x.id, file: x.track.file, n });
        }
      }
      dropNotices.value = drops.sort((a, b) => DROP_KINDS.indexOf(a.kind) - DROP_KINDS.indexOf(b.kind));
      fitRequest.value++;
      cursorT.value = null;
    }
    skippedCount.value = r.skipped;
  });
}

/** Bumped each time the user opens files of their own: the sample logs, if still on their way, are then left out. */
let ownOpens = 0;

export async function openFiles(files: File[]) {
  if (!files.length) return;
  ownOpens++;
  await readFiles(files);
}

async function readFiles(files: File[]) {
  // A new load replaces the last one's errors and messages; loads that overlap keep each other's.
  if (!loadingCount.value) { loadErrors.value = []; dropNotices.value = []; }
  loadingCount.value += files.length;
  let results: ParseResult[] = [];
  try {
    // Files are read in parallel by a pool of workers; results keep their order.
    results = await Promise.all(files.map((f) => parseFile(f)));
  } finally {
    loadingCount.value -= files.length;
  }
  const ok = results.flatMap((r) => (r.ok ? [r.track] : []));
  const errors = results.flatMap((r) => (r.ok ? [] : [{ file: r.file, error: r.error }]));
  if (errors.length) loadErrors.value = [...loadErrors.value, ...errors];
  addLoaded(ok);
}

/**
 * The sample logs (in public/sample), with their sizes: the progress bar counts their bytes against these, as a server
 * that sends them compressed gives the compressed size. A test keeps them in step with the files.
 */
export const SAMPLES = [
  { name: 'central-park-loop.nmea', bytes: 349189 },
  { name: 'roosevelt-island-run.gpx', bytes: 129678 },
];

/** A response's body, read piece by piece, telling `came` the size of each piece as it arrives. */
async function readBody(res: Response, came: (bytes: number) => void): Promise<BlobPart[]> {
  const reader = res.body?.getReader();
  if (!reader) {
    const whole = await res.blob();
    came(whole.size);
    return [whole];
  }
  const parts: BlobPart[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return parts;
    parts.push(value);
    came(value.byteLength);
  }
}

/**
 * Opens the sample logs. One that can't be fetched (offline, or not found)
 * gets the usual "couldn't be read" notice, rather than a page of HTML read
 * as a log, or nothing at all.
 */
export async function loadSample(base = import.meta.env.BASE_URL) {
  // The start screen holds its buttons from the first click, and shows a bar filling as the logs come in.
  const opens = ownOpens;
  loadingCount.value += SAMPLES.length;
  const total = SAMPLES.reduce((n, x) => n + x.bytes, 0);
  let arrived = 0;
  sampleProgress.value = 0;
  try {
    let got: (File | null)[];
    try {
      got = await Promise.all(SAMPLES.map(async ({ name }) => {
        try {
          const res = await fetch(`${base}sample/${name}`);
          if (!res.ok) return null;
          const parts = await readBody(res, (bytes) => { arrived += bytes; sampleProgress.value = 0.9 * Math.min(1, arrived / total); });
          return new File(parts, name);
        } catch {
          return null;
        }
      }));
    } finally {
      loadingCount.value -= SAMPLES.length;
    }
    // Files of the user's own, dropped meanwhile, have taken the start screen's place: the samples would only crowd them.
    if (ownOpens !== opens) return;
    const files = got.filter((f): f is File => f !== null);
    const failed = SAMPLES.filter((_, k) => !got[k]).map(({ name }) => ({ file: name, error: 'unreadable' as const }));
    if (files.length) await readFiles(files);
    if (failed.length) loadErrors.value = files.length ? [...failed, ...loadErrors.value] : failed;
  } finally {
    sampleProgress.value = null;
  }
}

export function toggleVisible(id: string) {
  const it = items.value.find((x) => x.id === id);
  if (!it) return;
  const r = setVisible(items.value, id, !it.vis);
  batch(() => {
    items.value = r.items;
    limitNotice.value = r.limited ? id : null;
  });
}

export function select(id: string) {
  batch(() => {
    selectedId.value = id;
    laneTrack.value = null;
    hiddenTogether = [];
    limitNotice.value = null;
    picker.value = null;
  });
}

/** Names a track (see setName); the list is left alone when its name stays the same. */
export function renameTrack(id: string, name: string) {
  const now = items.value, next = setName(now, id, name);
  if (next.some((x, i) => x !== now[i])) items.value = next;
}

/** What a notice should call a track: its name now (it may have been renamed since), else the file the notice named. */
export function nameFor(id: string, file: string): string {
  const x = items.value.find((it) => it.id === id);
  return x && x.track.file === file ? trackName(x) : file;
}

export function setMeasure(id: string, which: 'color' | 'halo', key: ColorKey | HaloKey) {
  items.value = which === 'color' ? setColor(items.value, id, key as ColorKey) : setHalo(items.value, id, key as HaloKey);
}

/** Swaps a track's color and halo measures; "one color" and "off" turn into each other. */
export function swapMeasures(id: string) {
  const it = items.value.find((x) => x.id === id);
  if (!it) return;
  const color: ColorKey = it.halo === 'off' ? 'none' : it.halo;
  const halo: HaloKey = it.color === 'none' ? 'off' : it.color;
  items.value = items.value.map((x) => (x.id === id ? { ...x, color, halo } : x));
}

/** The tracks hidden together by "Hide all", to bring back by "Show all". */
let hiddenTogether: string[] = [];

/** Hides every track, or shows again the ones hidden together (else the first few). */
export function toggleAllVisible() {
  const all = items.value;
  const shown = all.filter((x) => x.vis);
  if (shown.length) {
    hiddenTogether = shown.map((x) => x.id);
    items.value = all.map((x) => (x.vis ? { ...x, vis: false } : x));
  } else {
    const back = hiddenTogether.filter((id) => all.some((x) => x.id === id));
    let next = all;
    for (const id of (back.length ? back : all.map((x) => x.id)).slice(0, SHOW_LIMIT)) next = setVisible(next, id, true).items;
    items.value = next;
  }
  limitNotice.value = null;
}

export function applyAll(id: string) {
  items.value = applyToAll(items.value, id);
}

/**
 * Drops the notices about tracks that are gone: their buttons would open nothing, and their letters would name
 * another track given the same letter later.
 */
function forgetNotices(gone: readonly string[]) {
  if (loadNotice.value && gone.includes(loadNotice.value.id)) loadNotice.value = null;
  if (dropNotices.value.some((d) => d.files.some((f) => gone.includes(f.id)))) {
    dropNotices.value = dropNotices.value.map((d) => ({ ...d, files: d.files.filter((f) => !gone.includes(f.id)) })).filter((d) => d.files.length);
  }
  const c = comboNotice.value, isGone = (id: string) => gone.includes(id);
  if ((c?.kind === 'zone' && (isGone(c.id) || c.ids?.some(isGone))) || (c?.kind === 'duplicate' && c.pair?.some(isGone)) || (c?.kind === 'apart' && c.ids.some(isGone))) {
    comboNotice.value = null;
  }
}

/** A file being exported: its name and how far it has come (0 to 1); shown once it has taken a while, or failed. */
export interface ExportJob { file: string; done: number; shown: boolean; failed?: boolean }
export const exportJob = signal<ExportJob | null>(null);

/** What moving a track last said, for a screen reader: "Track B moved to place 1 of 3." */
export const reorderNote = signal('');

/** Moves a track to place `to` in the list (0 is the top row, which the map draws on top of the others). */
export function moveTrack(id: string, to: number) {
  const list = items.value;
  const from = list.findIndex((x) => x.id === id);
  const k = Math.max(0, Math.min(list.length - 1, to));
  if (from < 0 || k === from) return;
  const next = list.slice();
  next.splice(k, 0, ...next.splice(from, 1));
  batch(() => {
    items.value = next;
    reorderNote.value = t('reorder.moved', { id, place: k + 1, n: next.length });
  });
}

export function remove(id: string) {
  batch(() => {
    items.value = removeTrack(items.value, id);
    ticked.value = ticked.value.filter((x) => x !== id);
    if (selectedId.value === id) selectedId.value = items.value[0]?.id ?? null;
    if (page.value.kind === 'details' && page.value.id === id) page.value = { kind: 'tracks' };
    forgetNotices([id]);
  });
}

// ---------- select mode: remove or combine several tracks ----------

export function startSelect() {
  batch(() => {
    selecting.value = true;
    ticked.value = [];
    picker.value = null;
    comboNotice.value = null;
  });
}

export function endSelect() {
  batch(() => {
    selecting.value = false;
    ticked.value = [];
    reorderNote.value = '';
    const c = comboNotice.value;
    if (c?.kind === 'apart') comboNotice.value = null;
    // Still worth checking, but nothing is ticked to combine anyway.
    else if (c?.kind === 'zone' && c.ids) comboNotice.value = { ...c, ids: null };
  });
}

export function toggleTick(id: string) {
  setTicks(ticked.value.includes(id) ? ticked.value.filter((x) => x !== id) : [...ticked.value, id]);
}

/** Ticks every track, or none when all are ticked already. */
export function tickAll() {
  setTicks(ticked.value.length === items.value.length ? [] : items.value.map((x) => x.id));
}

function setTicks(ids: string[]) {
  batch(() => {
    ticked.value = ids;
    // What Combine ran into was about the tracks ticked before: the time zone is still worth checking.
    const c = comboNotice.value;
    if (c?.kind === 'apart') comboNotice.value = null;
    else if (c?.kind === 'zone' && c.ids) comboNotice.value = { ...c, ids: null };
  });
}

/** Removes the ticked tracks (the list empties back to the start screen) and leaves select mode. */
export function removeTicked() {
  const ids = ticked.value;
  if (!ids.length) return;
  if (ids.length === items.value.length) { clearAll(); return; }
  batch(() => {
    items.value = removeTracks(items.value, ids);
    if (selectedId.value && ids.includes(selectedId.value)) selectedId.value = items.value[0]?.id ?? null;
    if (page.value.kind === 'details' && ids.includes(page.value.id)) page.value = { kind: 'tracks' };
    forgetNotices(ids);
    endSelect();
  });
}

/**
 * Why Combine can't act on the ticked tracks, from the checks that need no
 * pass through the fixes, or null when it can be pressed.
 */
export function combineBlock(ids: readonly string[]): 'few' | 'many' | 'combined' | 'timeless' | 'noOverlap' | null {
  if (ids.length < 2) return 'few';
  if (ids.length > MAX_LOGS) return 'many';
  const tracks = ids.map((id) => items.value.find((x) => x.id === id)?.track).filter((x): x is LoadedTrack => !!x);
  if (tracks.some(isCombined)) return 'combined';
  if (tracks.some((x) => x.timeless)) return 'timeless';
  const c = checkCombine(tracks);
  return !c.ok && c.reason === 'noOverlap' ? 'noOverlap' : null;
}

/** The name of a new combined track, from its sources' letters in the order ticked: "B+C Combined Track", then "B+C Combined Track 2". */
function combinedName(ids: readonly string[]): string {
  const taken = new Set(items.value.flatMap((x) => [x.track.file, trackName(x)]));
  const p = { ids: ids.join('+') };
  const base = t('combine.name', p);
  if (!taken.has(base)) return base;
  for (let k = 2; ; k++) { const name = t('combine.nameN', { ...p, n: k }); if (!taken.has(name)) return name; }
}

/**
 * Combines the ticked logs into a new track. The instant checks first: a log
 * whose time zone may be wrong, or the same recording twice, stops it with a
 * notice. Logs far apart for most of their shared time may not be one trip:
 * that asks before the combined track is added. Returns the combined track's
 * letter once it is added, else null.
 */
export function combineTicked(): string | null {
  return combineIds(ticked.value, false);
}

/** "Combine anyway" on the time zone notice: combines the tracks it was about, their clocks as they are. Returns the letter, else null. */
export function confirmZone(): string | null {
  const n = comboNotice.value;
  return n?.kind === 'zone' && n.ids ? combineIds(n.ids, true) : null;
}

function combineIds(ids: string[], zoneChecked: boolean): string | null {
  const its = ids.map((id) => items.value.find((x) => x.id === id)).filter((x): x is TrackItem => !!x);
  if (its.length !== ids.length) { comboNotice.value = null; return null; }
  const c = checkCombine(its.map((x) => x.track), zoneChecked);
  // Of three tracks, the two that are one recording.
  const pair = (a: number, b: number): [string, string] | null => (its.length > 2 ? [its[a].id, its[b].id] : null);
  if (!c.ok) {
    if (c.reason === 'zone') comboNotice.value = { kind: 'zone', id: its[c.log].id, file: its[c.log].track.file, ids: c.overlap ? [...ids] : null, none: !c.overlap };
    else if (c.reason === 'duplicate') comboNotice.value = { kind: 'duplicate', pair: pair(c.a, c.b) };
    return null;
  }
  if (items.value.length >= LOAD_LIMIT) { comboNotice.value = { kind: 'full' }; return null; }
  const r = combineTracks(its.map((x) => x.track), { name: combinedName(its.map((x) => x.id)) });
  if (!r.ok) { comboNotice.value = r.reason === 'duplicate' ? { kind: 'duplicate', pair: pair(r.a, r.b) } : { kind: r.reason === 'tooLong' ? 'tooLong' : 'empty' }; return null; }
  if (r.apart) { comboNotice.value = { kind: 'apart', track: r.track, ids }; return null; }
  return addCombo(r.track, ids);
}

/** "Combine anyway": adds the combined track held back by the "not the same trip?" question. Returns its letter, else null. */
export function confirmApart(): string | null {
  const n = comboNotice.value;
  return n?.kind === 'apart' ? addCombo(n.track, n.ids) : null;
}

function addCombo(track: ComboTrack, ids: string[]): string | null {
  const r = addCombined(items.value, track, ids);
  if (!r.id) { comboNotice.value = { kind: 'full' }; return null; }
  const id = r.id;
  batch(() => {
    items.value = r.items;
    selecting.value = false;
    ticked.value = [];
    comboNotice.value = null;
    // Like a newly loaded track: selected, open in the list, and in view. Added hidden because three other
    // tracks already show, its row says so, as when its eye is pressed.
    select(id);
    if (!r.items.find((x) => x.id === id)?.vis) limitNotice.value = id;
    reveal.value = id;
    fitRequest.value++;
    cursorT.value = null;
  });
  return id;
}

/** Whether trust shares (in any scale, as recombine takes them) are the ones a combined track has already. */
function sameTrust(track: ComboTrack, trust: readonly number[]): boolean {
  const src = track.combo.sources;
  if (trust.length !== src.length) return false;
  const sum = trust.reduce((s, v) => s + (v > 0 ? v : 0), 0);
  return sum > 0 && src.every((s, k) => Math.abs(s.trust - Math.max(0, trust[k]) / sum) < 1e-9);
}

function trustNow(id: string, trust: number[]) {
  const it = items.value.find((x) => x.id === id);
  if (!it || !isCombined(it.track)) return;
  // The same shares again (an arrow key at the end of the line, Home at the center): nothing to work out.
  if (sameTrust(it.track, trust)) return;
  items.value = replaceTrack(items.value, id, recombine(it.track, trust));
}

let trustFrame = 0;
let trustNext: { id: string; trust: number[] } | null = null;

/** New trust shares for a combined track, at once (a drag's frame still waiting is dropped). */
export function applyTrust(id: string, trust: number[]) {
  trustNext = null;
  trustNow(id, trust);
}

/** New trust shares while the handle is dragged: worked out once per animation frame, however fast it moves. */
export function setTrust(id: string, trust: number[]) {
  trustNext = { id, trust };
  if (trustFrame) return;
  const run = () => { trustFrame = 0; const job = trustNext; trustNext = null; if (job) trustNow(job.id, job.trust); };
  if (typeof requestAnimationFrame === 'function') trustFrame = requestAnimationFrame(run);
  else run();
}

/** Shows or hides one log of a combined track. */
export function toggleLog(id: string, k: number) {
  const it = items.value.find((x) => x.id === id);
  if (!it?.logs) return;
  items.value = setLogShown(items.value, id, k, !it.logs[k]);
}

export function openDetails(id: string) {
  batch(() => {
    selectedId.value = id;
    page.value = { kind: 'details', id };
    panelMin.value = false;
    picker.value = null;
    loadNotice.value = null;
  });
}

/**
 * Reads a track's zoneless times in another time zone. The clock readings stay
 * the same, so the whole track moves by the difference between the zones.
 */
export function setClock(id: string, z: ZoneSel) {
  const it = items.value.find((x) => x.id === id);
  const tr = it?.track;
  if (!it || !tr?.clock || tr.clock === z) return;
  const delta = clockShift(tr.cols.t[0], tr.clock, z);
  const track: LoadedTrack = {
    ...tr,
    clock: z,
    cols: { ...tr.cols, t: tr.cols.t.map((v) => v + delta) },
    flags: tr.flags.map((f) => ({ ...f, t: f.t + delta })),
    ...(tr.motion ? { motion: { ...tr.motion, t: tr.motion.t.map((v) => v + delta) } } : {}),
    derived: { ...tr.derived, stats: { ...tr.derived.stats, start: tr.derived.stats.start + delta, end: tr.derived.stats.end + delta } },
  };
  batch(() => {
    items.value = items.value.map((x) => (x.id === id ? { ...x, track } : x));
    if (cursorT.value !== null && selectedId.value === id) cursorT.value += delta;
  });
}

/** A track's note on a speed unit its file doesn't give (worked out from the positions, or picked since), if it has one. */
export function inferredUnit(track: LoadedTrack): Extract<Note, { kind: 'speedUnit' }> | undefined {
  for (const n of track.notes) if (n.kind === 'speedUnit' && n.inferred) return n;
  return undefined;
}

/**
 * Reads the speeds of a file that doesn't say their unit in another unit:
 * each speed is read again from the file's number, and everything worked out
 * from them (the stats, the colors and their steps) follows. The note then
 * says the user picked the unit. The track keeps its name and settings; a
 * combined track made from it keeps its own copy.
 */
export function setSpeedUnit(id: string, unit: SpeedUnit) {
  const it = items.value.find((x) => x.id === id);
  const note = it && inferredUnit(it.track);
  if (!it || !note || (note.unit === unit && note.chosen)) return;
  const tr = it.track;
  const notes = tr.notes.map((n): Note => (n === note ? { kind: 'speedUnit', unit, inferred: true, chosen: true } : n));
  let track: LoadedTrack = { ...tr, notes };
  // Picking the unit already in use only says it's no longer a guess: the speeds stay as they are.
  if (note.unit !== unit) {
    const parsed = { ...track, cols: { ...tr.cols, speed: rereadSpeeds(tr.cols.speed, note.unit, unit) } };
    track = { ...parsed, derived: derive(parsed) };
  }
  items.value = replaceTrack(items.value, id, track);
}

/** Removes the cursor, or the picked point, which closes the fix card on the map. */
export function clearCursor() {
  batch(() => {
    cursorT.value = null;
    pickedPoint.value = null;
  });
}

/** Removes every loaded track, back to the start screen. */
export function clearAll() {
  batch(() => {
    items.value = [];
    selectedId.value = null;
    page.value = { kind: 'tracks' };
    picker.value = null;
    zoneOpen.value = false;
    clockPicker.value = null;
    timelineView.value = null;
    laneTrack.value = null;
    hiddenTogether = [];
    limitNotice.value = null;
    loadNotice.value = null;
    loadErrors.value = [];
    dropNotices.value = [];
    skippedCount.value = 0;
    cursorT.value = null;
    pickedPoint.value = null;
    selecting.value = false;
    ticked.value = [];
    comboNotice.value = null;
  });
}

/** Moves the cursor to a moment in a track's own clock. */
export function seek(id: string, trackT: number) {
  cursorT.value = trackT + (offsets.value[id] ?? 0);
}

/** For tests: back to a clean slate. */
export function resetForTests() {
  batch(() => {
    items.value = [];
    selectedId.value = null;
    page.value = { kind: 'tracks' };
    picker.value = null;
    reveal.value = null;
    basemapOpen.value = false;
    zoneOpen.value = false;
    clockPicker.value = null;
    timelineView.value = null;
    laneTrack.value = null;
    limitNotice.value = null;
    loadNotice.value = null;
    loadErrors.value = [];
    dropNotices.value = [];
    sampleProgress.value = null;
    skippedCount.value = 0;
    cursorT.value = null;
    pickedPoint.value = null;
    selecting.value = false;
    ticked.value = [];
    comboNotice.value = null;
    reorderNote.value = '';
    exportJob.value = null;
    panelMin.value = false;
    timelineMin.value = false;
    lang.value = 'en';
    zone.value = 'local';
    lastZone.value = null;
    units.value = 'metric';
    basemap.value = 'light';
  });
}
