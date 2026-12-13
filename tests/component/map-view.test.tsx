// @vitest-environment happy-dom
// The map's wiring, against a stand-in for MapLibre (WebGL can't run here). The
// stand-in keeps the layers in drawing order and answers feature queries as
// MapLibre does, topmost first, from what each test says is drawn under the
// pointer; it hands events to layer listeners as MapLibre does too.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/preact';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { StyleSpecification } from 'maplibre-gl';
import { MapView, STYLE_WAIT_MS } from '../../src/map/MapView';
import { BASEMAPS, PLAIN, ZH_LABEL, basemapFailed, plainStyle } from '../../src/map/basemaps';
import { MapTools } from '../../src/ui/MapTools';
import * as S from '../../src/state/store';
import { CLICK_WAIT_MS, tipXY } from '../../src/map/bridge';
import { NARROW } from '../../src/ui/hooks';
import { parseText } from '../../src/parse/index';
import type { LoadedTrack } from '../../src/model/types';
import { load, ROOT } from '../helpers/fixtures';
import { idOf, idsOf, letterOf } from '../helpers/letters';

type Feature = { properties: Record<string, unknown> };
type Layer = { id: string; type: string; source?: string; minzoom?: number; layout: Record<string, unknown> };
type Listener = { type: string; layers: string[] | null; fn: (e: Record<string, unknown>) => void; inside: boolean };

const { FakeMap } = vi.hoisted(() => {
  class MapStandIn {
    static current: MapStandIn | null = null;
    layers: Layer[] = [];
    /** Everything sent to each source, in order. */
    data: Record<string, unknown[]> = {};
    /** Styles set after the first. */
    styles: unknown[] = [];
    listeners: Listener[] = [];
    images = new Set<string>();
    global: Record<string, unknown> = {};
    /** What each layer draws under the pointer, topmost first: set by each test. */
    under: Record<string, Feature[]> = {};
    queries = 0;
    canvas = { style: { cursor: '' }, attrs: {} as Record<string, string>, setAttribute(k: string, v: string) { this.attrs[k] = v; } };
    /** What the map was made with. */
    options: Record<string, unknown>;
    /** What isStyleLoaded() says: true once a style has loaded, until the next is set (a test may say otherwise). */
    loaded = false;
    constructor(options: Record<string, unknown>) { this.options = options; MapStandIn.current = this; }
    /** The basemap's style has loaded, with these layers of its own. */
    loadStyle(base: { id: string; type: string; layout?: Record<string, unknown> }[]) {
      this.layers = base.map((l) => ({ ...l, layout: { ...l.layout } }));
      this.data = {};
      this.loaded = true;
      this.fire('style.load');
    }
    getStyle() { return { layers: this.layers.map(({ id, type }) => ({ id, type })) }; }
    setStyle(style: unknown) { this.styles.push(style); this.loaded = false; }
    isStyleLoaded() { return this.loaded; }
    addLayer(l: Omit<Layer, 'layout'> & { layout?: Record<string, unknown> }) { this.layers.push({ id: l.id, type: l.type, source: l.source, minzoom: l.minzoom, layout: { ...l.layout } }); }
    getLayer(id: string) { return this.layers.find((l) => l.id === id); }
    addSource(id: string) { this.data[id] = []; }
    getSource(id: string) { const d = this.data[id]; return d ? { setData: (v: unknown) => { d.push(v); } } : undefined; }
    getLayoutProperty(id: string, k: string) { return this.getLayer(id)?.layout[k]; }
    setLayoutProperty(id: string, k: string, v: unknown) { const l = this.getLayer(id); if (l) l.layout[k] = v; }
    setPaintProperty() {}
    setGlobalStateProperty(k: string, v: unknown) { this.global[k] = v; }
    hasImage(id: string) { return this.images.has(id); }
    addImage(id: string) { this.images.add(id); }
    getZoom() { return 15; }
    getCenter() { return { lat: 40.7812, lng: -73.9665 }; }
    touchZoomRotate = { disableRotation() {} };
    keyboard = { disableRotation() {} };
    padding = { top: 0, right: 0, bottom: 0, left: 0 };
    getPadding() { return this.padding; }
    setPadding(p: { top: number; right: number; bottom: number; left: number }) { this.padding = p; }
    project() { return { x: 300, y: 300 }; }
    getCanvas() { return this.canvas; }
    /** Every fit asked of the map. */
    fits: unknown[][] = [];
    fitBounds(...a: unknown[]) { this.fits.push(a); }
    zoomIn() {}
    zoomOut() {}
    resize() {}
    remove() {}
    on(type: string, a: unknown, b?: unknown) {
      const layers = typeof a === 'function' ? null : Array.isArray(a) ? (a as string[]) : [a as string];
      this.listeners.push({ type, layers, fn: (typeof a === 'function' ? a : b) as Listener['fn'], inside: false });
      return this;
    }
    once(type: string, fn: Listener['fn']) {
      const l: Listener = { type, layers: null, inside: false, fn: (e) => { this.listeners.splice(this.listeners.indexOf(l), 1); fn(e); } };
      this.listeners.push(l);
      return this;
    }
    /** As MapLibre: the features of the layers asked for, the last drawn layer's first. */
    queryRenderedFeatures(_at: unknown, opts: { layers: string[] }) {
      this.queries++;
      const out: Feature[] = [];
      for (let k = this.layers.length - 1; k >= 0; k--) if (opts.layers.includes(this.layers[k].id)) out.push(...(this.under[this.layers[k].id] ?? []));
      return out;
    }
    /** An event, handed to layer listeners as MapLibre does: each queries its layers, hover ones on every move. */
    fire(type: string, e: Record<string, unknown> = {}) {
      // Over a copy: a once listener takes itself out as it runs.
      for (const l of this.listeners.slice()) {
        if (!l.layers) { if (l.type === type) l.fn(e); continue; }
        const hover = l.type === 'mouseenter' || l.type === 'mouseleave';
        if (hover ? type !== 'mousemove' : l.type !== type) continue;
        const live = l.layers.filter((id) => this.getLayer(id));
        const features = live.length ? this.queryRenderedFeatures(e.point, { layers: live }) : [];
        if (l.type === 'mouseenter') { if (features.length && !l.inside) l.fn({ ...e, features }); l.inside = features.length > 0; }
        else if (l.type === 'mouseleave') { if (!features.length && l.inside) l.fn(e); l.inside = features.length > 0; }
        else if (features.length) l.fn({ ...e, features });
      }
    }
  }
  return { FakeMap: MapStandIn };
});

vi.mock('maplibre-gl', () => ({ setWorkerUrl: () => {}, Map: FakeMap }));
vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}));

/** The basemap's own layers: a fill, labels with names, and labels without. */
const BASE = [
  { id: 'water', type: 'fill' },
  { id: 'road_shield', type: 'symbol', layout: { 'text-field': '{ref}' } },
  { id: 'housenumber', type: 'symbol', layout: { 'text-field': ['to-string', ['get', 'housenumber']] } },
  { id: 'place_city', type: 'symbol', layout: { 'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']] } },
  { id: 'water_name', type: 'symbol', layout: { 'text-field': '{name:latin}\n{name:nonlatin}' } },
  { id: 'poi', type: 'symbol', layout: { 'icon-image': 'dot' } },
];

/** Runs the animation frames asked for: happy-dom runs them on setImmediate, so one tick does. */
const frame = () => act(() => new Promise<void>((r) => setImmediate(r)));
/** Past the wait in which a second click off the tracks would make a double-click. */
const clickWait = () => act(() => new Promise<void>((r) => setTimeout(r, CLICK_WAIT_MS + 40)));
/** A feature of the track that shows this letter. */
const f = (letter: string): Feature => ({ properties: { id: idOf(letter) } });
const at = (tr: LoadedTrack, i: number) => ({ point: { x: 300, y: 300 }, lngLat: { lat: tr.cols.lat[i], lng: tr.cols.lon[i] } });

/** Shows the map, and loads its style. */
async function mount(): Promise<InstanceType<typeof FakeMap>> {
  render(<MapView />);
  await vi.waitFor(() => expect(FakeMap.current).not.toBeNull());
  const map = FakeMap.current!;
  act(() => map.loadStyle(BASE));
  return map;
}

/** A walk north through Central Park, a fix a second, `eastM` metres to the east of the path; no fix in the seconds `lost` spans. */
function walk(file: string, eastM = 0, seconds = 300, lost: [number, number] = [0, 0]): LoadedTrack {
  const t0 = Date.UTC(2026, 5, 14, 13, 0, 0);
  const pts = Array.from({ length: seconds }, (_, i) => i).filter((i) => i < lost[0] || i >= lost[1]).map((i) =>
    `<trkpt lat="${(40.775 + (i * 1.5) / 111_195).toFixed(7)}" lon="${(-73.969 + eastM / 84_300).toFixed(7)}"><ele>20</ele><time>${new Date(t0 + i * 1000).toISOString()}</time><hdop>1.2</hdop><sat>8</sat></trkpt>`);
  const r = parseText(`<?xml version="1.0"?><gpx version="1.1" creator="Test"><trk><trkseg>${pts.join('')}</trkseg></trk></gpx>`, file);
  if (!r.ok) throw new Error(r.error);
  return r.track;
}

beforeEach(() => {
  S.resetForTests();
  tipXY.value = null;
  FakeMap.current = null;
  // The heading arrow is drawn on a canvas, which happy-dom doesn't have.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => new Proxy({}, {
    get: (_, k) => (k === 'getImageData' ? (_x: number, _y: number, w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }) : () => {}),
    set: () => true,
  })) as never);
});
afterEach(() => vi.restoreAllMocks());

describe('picking a track on the map', () => {
  // Both tracks pass under the pointer. In the layers all tracks share, B is drawn after A, so on top
  // of it; the selected track, A, is drawn once more above them all, in layers of its own.
  const overlap = () => ({ 'tlp-casing': [f('B'), f('A')], 'tlp-line': [f('B'), f('A')], 'tlp-casing-sel': [f('A')], 'tlp-line-sel': [f('A')] });

  it('picks the selected track where tracks overlap, as it is drawn on top', async () => {
    S.addLoaded([load('central-park-loop.nmea'), load('central-park-loop-vendor.gpx')]);
    S.select(idOf('A'));
    const map = await mount();
    const a = S.items.value[0].track;
    map.under = overlap();
    act(() => map.fire('click', at(a, 300)));
    expect(S.selected.value!.letter).toBe('A');
    expect(S.cursorT.value).toBe(a.cols.t[300]);
  });

  it('starts a drag along the selected track where tracks overlap', async () => {
    S.addLoaded([load('central-park-loop.nmea'), load('central-park-loop-vendor.gpx')]);
    S.select(idOf('A'));
    const map = await mount();
    const a = S.items.value[0].track;
    map.under = overlap();
    act(() => map.fire('mousedown', { ...at(a, 500), originalEvent: { button: 0 }, preventDefault: () => {} }));
    expect(S.scrubbing.value).toBe(true);
    expect(S.selected.value!.letter).toBe('A');
    // The cursor follows on the next frame.
    await frame();
    expect(S.cursorT.value).toBe(a.cols.t[500]);
    act(() => { window.dispatchEvent(new MouseEvent('mouseup')); });
    expect(S.scrubbing.value).toBe(false);
  });

  it('keeps the pointer cursor going from a line onto a dot, with one query per hover listener', async () => {
    S.addLoaded([load('central-park-loop.nmea')]);
    const map = await mount();
    const move = () => act(() => map.fire('mousemove', { point: { x: 10, y: 10 } }));
    map.under = { 'tlp-line': [f('A')] };
    move();
    expect(map.canvas.style.cursor).toBe('pointer');
    map.under = { 'tlp-line': [f('A')], 'tlp-mark': [f('A')] };
    move();
    map.under = { 'tlp-mark': [f('A')] };
    const q = map.queries;
    move();
    expect(map.canvas.style.cursor).toBe('pointer');
    expect(map.queries - q).toBe(2);
    map.under = {};
    move();
    expect(map.canvas.style.cursor).toBe('');
  });
});

describe('map labels and style', () => {
  it('labels places in Chinese on a vector basemap, leaving road numbers and house numbers as they are', async () => {
    S.lang.value = 'zh';
    const map = await mount();
    const tf = (id: string) => map.getLayoutProperty(id, 'text-field');
    expect(tf('place_city')).toEqual(ZH_LABEL);
    expect(tf('water_name')).toEqual(ZH_LABEL);
    expect(tf('road_shield')).toBe('{ref}');
    expect(tf('housenumber')).toEqual(['to-string', ['get', 'housenumber']]);
    expect(tf('poi')).toBeUndefined();
  });

  it('reloads the style for a new language on a vector basemap only: raster tiles have their labels drawn in', async () => {
    S.basemap.value = 'osm';
    const map = await mount();
    act(() => { S.lang.value = 'zh'; });
    expect(map.styles).toHaveLength(0);
    act(() => { S.basemap.value = 'light'; });
    expect(map.styles).toHaveLength(1);
    act(() => { S.lang.value = 'en'; });
    expect(map.styles).toHaveLength(2);
  });
});

describe('cursor dots on the map', () => {
  it("sends the logs' dots only while a combined track shows a log, and otherwise clears them once", async () => {
    // Two loggers carried together (not the same recording twice: one stopped a second sooner).
    S.addLoaded([walk('a.gpx'), walk('b.gpx', 6, 299)]);
    const map = await mount();
    const c = S.items.value[0].track.cols;
    const sends = (id: string) => map.data[id].length;
    expect(sends('tlp-log-cursors')).toBe(1);
    const dots = sends('tlp-cursors');
    for (let k = 1; k <= 5; k++) act(() => { S.cursorT.value = c.t[100 + k]; });
    expect(sends('tlp-cursors')).toBe(dots + 5);
    expect(sends('tlp-log-cursors')).toBe(1);
    // Combined, with both logs shown: their dots follow the cursor.
    act(() => { S.ticked.value = idsOf('A', 'B'); S.combineTicked(); });
    expect(S.visible.value.map((x) => x.letter)).toEqual(['C']);
    const logs = sends('tlp-log-cursors');
    for (let k = 1; k <= 5; k++) act(() => { S.cursorT.value = c.t[150 + k]; });
    expect(sends('tlp-log-cursors')).toBe(logs + 5);
    // Both logs hidden: cleared once more, then left alone.
    act(() => { S.toggleLog(idOf('C'), 0); S.toggleLog(idOf('C'), 1); });
    const off = sends('tlp-log-cursors');
    expect(map.data['tlp-log-cursors'][off - 1]).toEqual({ type: 'FeatureCollection', features: [] });
    for (let k = 1; k <= 5; k++) act(() => { S.cursorT.value = c.t[200 + k]; });
    expect(sends('tlp-log-cursors')).toBe(off);
  });
});

describe('fitting the tracks and naming the map', () => {
  it('fits files read before the map had loaded, and one read while a new basemap loads, once a style is up', async () => {
    // MapLibre loads after the first render: a file read before then counted as fitted, and the map stayed where it was.
    S.addLoaded([load('central-park-loop.nmea')]);
    S.addLoaded([load('roosevelt-island-run.gpx')]);
    const map = await mount();
    await frame();
    await frame();
    // One fit for both, and nothing more owed.
    expect(map.fits).toHaveLength(1);
    expect(S.fitOwed.value).toBe(false);
    act(() => { S.basemap.value = 'dark'; });
    act(() => S.addLoaded([load('lower-manhattan-walk.gpx')]));
    await frame();
    await frame();
    expect(map.fits).toHaveLength(1);
    act(() => map.loadStyle(BASE));
    await frame();
    await frame();
    expect(map.fits).toHaveLength(2);
  });

  it("names the map for screen readers in the app's language, and again when it changes", async () => {
    const map = await mount();
    expect((map.options.locale as Record<string, string>)['Map.Title']).toBe('Map');
    act(() => { S.lang.value = 'zh'; });
    expect(map.canvas.attrs['aria-label']).toBe('地图');
    act(() => { S.lang.value = 'en'; });
    expect(map.canvas.attrs['aria-label']).toBe('Map');
  });
});

describe('the heading arrows', () => {
  it("run along a gap's dotted line too, drawn as on the track, while both arrows and gaps show", async () => {
    // A walk north that loses its fix for a minute on the way.
    S.addLoaded([walk('gap.gpx', 0, 300, [100, 160])]);
    const arrowsWere = S.showArrows.value, gapsWere = S.showGaps.value;
    try {
      act(() => { S.showArrows.value = true; S.showGaps.value = true; });
      const map = await mount();
      const layer = (id: string) => map.layers.find((l) => l.id === id);
      const onGaps = layer('tlp-gap-arrows'), onTracks = layer('tlp-arrows');
      expect(onGaps).toMatchObject({ type: 'symbol', source: 'tlp-gaps' });
      expect(onTracks).toMatchObject({ type: 'symbol', source: 'tlp-paths' });
      expect(onGaps!.minzoom).toBe(onTracks!.minzoom);
      expect(onGaps!.layout).toEqual(onTracks!.layout);
      expect(onGaps!.layout['symbol-placement']).toBe('line');
      // Below the track's arrows: MapLibre places the topmost layer's symbols first, so the track's win a place both want.
      expect(map.layers.indexOf(onGaps!)).toBeLessThan(map.layers.indexOf(onTracks!));
      // What they follow: the gap's line, from the fix before it to the one after, so they point the way the walk went.
      const c = S.items.value[0].track.cols;
      const gaps = () => (map.data['tlp-gaps'].at(-1) as { features: { geometry: { coordinates: number[][] } }[] }).features;
      expect(gaps().map((g) => g.geometry.coordinates)).toEqual([[[c.lon[99], c.lat[99]], [c.lon[100], c.lat[100]]]]);
      expect(c.lat[100]).toBeGreaterThan(c.lat[99]);
      // With the arrows off, none on the tracks or the gaps; gaps off, the arrows have no line there to follow.
      const visibility = () => [onGaps!.layout.visibility, onTracks!.layout.visibility];
      expect(visibility()).toEqual(['visible', 'visible']);
      act(() => { S.showArrows.value = false; });
      expect(visibility()).toEqual(['none', 'none']);
      act(() => { S.showArrows.value = true; S.showGaps.value = false; });
      expect(visibility()).toEqual(['visible', 'visible']);
      expect(gaps()).toEqual([]);
      // A new basemap brings the layers back as they were.
      act(() => { S.showArrows.value = false; S.basemap.value = 'dark'; });
      act(() => map.loadStyle(BASE));
      expect([layer('tlp-gap-arrows')!.layout.visibility, layer('tlp-arrows')!.layout.visibility]).toEqual(['none', 'none']);
    } finally {
      act(() => { S.showArrows.value = arrowsWere; S.showGaps.value = gapsWere; });
    }
  });
});

describe("the fix card's place on the map", () => {
  it('is not worked out on a phone, which has no fix card, and is once the window is wider than a phone', async () => {
    let phone = true;
    const widened: (() => void)[] = [];
    vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({
      get matches() { return q === NARROW && phone; }, media: q, onchange: null,
      addEventListener: (_: string, fn: () => void) => { if (q === NARROW) widened.push(fn); },
      removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    }) as unknown as MediaQueryList);
    S.addLoaded([walk('a.gpx')]);
    const map = await mount();
    const project = vi.spyOn(map, 'project');
    // The cursor moves (playback, the timeline) and the map moves: no place to work out.
    act(() => { S.cursorT.value = S.items.value[0].track.cols.t[100]; });
    act(() => map.fire('move'));
    expect(project).not.toHaveBeenCalled();
    expect(tipXY.value).toBeNull();
    // A phone turned on its side, or a window widened: the card goes to its fix at once.
    phone = false;
    act(() => { for (const fn of widened) fn(); });
    expect(project).toHaveBeenCalledTimes(1);
    expect(tipXY.value).toEqual({ x: 300, y: 300 });
  });
});

describe("when the basemap's style can't load", () => {
  /** The error MapLibre fires when the style can't be fetched: it names no source. */
  const fetchFailed = () => ({ error: new Error('Failed to fetch') });
  const notice = () => screen.queryByRole('status');
  /** How many times the map logged an error. */
  const warned = () => vi.mocked(console.warn).mock.calls.filter((c) => c[0] === 'Map:').length;
  const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

  beforeEach(() => {
    basemapFailed.value = false;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  /** Shows the map and its buttons, its style still on its way. */
  async function show(): Promise<InstanceType<typeof FakeMap>> {
    render(<><MapView /><MapTools /></>);
    await vi.waitFor(() => expect(FakeMap.current).not.toBeNull());
    return FakeMap.current!;
  }

  it('draws the tracks on a plain background, with a notice, when the style request fails', async () => {
    S.addLoaded([load('central-park-loop.nmea')]);
    const map = await show();
    act(() => map.fire('error', fetchFailed()));
    expect(map.styles).toEqual([plainStyle(false)]);
    // A single background layer, and nothing fetched from anywhere.
    const plain = map.styles[0] as StyleSpecification;
    expect(plain.version).toBe(8);
    expect(plain.layers).toEqual([{ id: 'plain', type: 'background', paint: { 'background-color': PLAIN.light } }]);
    expect(plain.sources).toEqual({});
    expect(plain).not.toHaveProperty('glyphs');
    expect(plain).not.toHaveProperty('sprite');
    expect(notice()?.textContent).toContain('basemap');
    // Its style.load comes, and the tracks are drawn.
    act(() => map.loadStyle([]));
    expect(map.getLayer('tlp-line')).toBeDefined();
    expect(map.data['tlp-runs']).toHaveLength(1);
    // The error is logged once, however often it comes, and the plain background is set only once.
    act(() => map.fire('error', fetchFailed()));
    expect(warned()).toBe(1);
    expect(map.styles).toHaveLength(1);
  });

  it('keeps going on a tile error, and once the style has loaded only logs an error', async () => {
    const map = await show();
    // A tile that failed names its source: no news, and no reason to give up on the style.
    act(() => map.fire('error', { error: new Error('Tile not found'), sourceId: 'openmaptiles', tile: {} }));
    expect(map.styles).toHaveLength(0);
    expect(notice()).toBeNull();
    expect(warned()).toBe(0);
    // The style has loaded, though MapLibre may not say so yet (its sprite still loading, say).
    act(() => map.loadStyle(BASE));
    map.loaded = false;
    act(() => map.fire('error', { error: new Error('Could not load sprite') }));
    expect(warned()).toBe(1);
    expect(map.styles).toHaveLength(0);
    expect(notice()).toBeNull();
  });

  it('gives a style from a server a few seconds, and waits for none once one has loaded or for a basemap drawn from tiles', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const map = await show();
      advance(STYLE_WAIT_MS - 200);
      expect(map.styles).toHaveLength(0);
      advance(200);
      expect(map.styles).toEqual([plainStyle(false)]);
      expect(notice()?.textContent).toContain('basemap');
      act(() => map.loadStyle([]));
      // OpenStreetMap's style is part of the app, with no request to wait for.
      act(() => { S.basemap.value = 'osm'; });
      expect(map.styles).toEqual([plainStyle(false), BASEMAPS.osm.style]);
      advance(2 * STYLE_WAIT_MS);
      expect(map.styles).toHaveLength(2);
      // Light again, its style in time this once: nothing more happens.
      act(() => { S.basemap.value = 'light'; });
      expect(map.styles).toEqual([plainStyle(false), BASEMAPS.osm.style, BASEMAPS.light.style]);
      act(() => map.loadStyle(BASE));
      advance(2 * STYLE_WAIT_MS);
      expect(map.styles).toHaveLength(3);
      expect(notice()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the notice like the app's other notices, where they stand, and puts them below it", async () => {
    const map = await show();
    act(() => map.fire('error', fetchFailed()));
    const box = notice()!;
    expect(box.classList.contains('toast')).toBe(true);
    expect(box.parentElement!.classList.contains('map-notices')).toBe(true);
    // Placed by the notices' own rules (on a computer, in a window too narrow beside the map buttons, and on a phone):
    // every rule that places the notices names the map's notice beside them.
    const css = readFileSync(join(ROOT, 'src', 'styles.css'), 'utf8');
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].split(',').map((s) => s.trim()), body: m[2] }));
    const placing = rules.filter((r) => r.sel.some((s) => /(^|\s)\.toasts$/.test(s) && !/~\s*\.toasts$/.test(s)) && /\b(position|top|left):/.test(r.body));
    expect(placing.length).toBeGreaterThan(0);
    for (const r of placing) expect(r.sel.some((s) => /(^|\s)\.map-notices$/.test(s)), r.sel.join(', ')).toBe(true);
    // Below Fit too, when the buttons' column has it.
    expect(css).toMatch(/\.has-fit[^{]*~ \.map-notices[^{]*\{[^}]*--tools-h/);
    // The other notices go below it.
    expect(css).toMatch(/\.map-notices ~ \.toasts\s*\{[^}]*top:/);
  });

  it('draws a dark plain background for the dark basemap', async () => {
    S.basemap.value = 'dark';
    const map = await show();
    act(() => map.fire('error', fetchFailed()));
    expect(map.styles).toEqual([plainStyle(true)]);
    expect((map.styles[0] as StyleSpecification).layers).toEqual([{ id: 'plain', type: 'background', paint: { 'background-color': PLAIN.dark } }]);
  });

  it('lets the notice be dismissed, and keeps it out of the way while the Options menu is open', async () => {
    const map = await show();
    act(() => map.fire('error', fetchFailed()));
    act(() => map.loadStyle([]));
    act(() => { S.basemapOpen.value = true; });
    expect(notice()).toBeNull();
    act(() => { S.basemapOpen.value = false; });
    expect(notice()?.textContent).toContain('basemap');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(notice()).toBeNull();
    // The plain background stays.
    expect(map.styles).toHaveLength(1);
  });

  it('keeps the plain background through a new language, and clears the notice when another basemap is picked, which loads as before', async () => {
    S.addLoaded([load('central-park-loop.nmea')]);
    const map = await show();
    act(() => map.fire('error', fetchFailed()));
    act(() => map.loadStyle([]));
    // A plain background has no labels to put in Chinese: it stays, and the notice reads in Chinese.
    act(() => { S.lang.value = 'zh'; });
    expect(map.styles).toHaveLength(1);
    expect(notice()?.textContent).toContain('底图无法载入');
    act(() => { S.basemap.value = 'osm'; });
    expect(notice()).toBeNull();
    expect(map.styles).toEqual([plainStyle(false), BASEMAPS.osm.style]);
    act(() => map.loadStyle(BASE));
    expect(map.getLayer('tlp-line')).toBeDefined();
    expect(map.data['tlp-runs']).toHaveLength(1);
  });
});

describe('raw data on the map', () => {
  /** A walk north whose fixes have these times (seconds), fix k at file position k; no time where null. */
  function timedAt(file: string, ...s: (number | null)[]): LoadedTrack {
    const t0 = Date.UTC(2026, 5, 14, 13, 0, 0);
    const pts = s.map((x, k) => `<trkpt lat="${(40.775 + (k * 1.5) / 111_195).toFixed(7)}" lon="-73.9690000">${x === null ? '' : `<time>${new Date(t0 + x * 1000).toISOString()}</time>`}</trkpt>`);
    const r = parseText(`<?xml version="1.0"?><gpx version="1.1" creator="Test"><trk><trkseg>${pts.join('')}</trkseg></trk></gpx>`, file);
    if (!r.ok) throw new Error(r.error);
    return r.track;
  }
  const under = () => ({ 'tlp-casing': [f('A')], 'tlp-line': [f('A')], 'tlp-casing-sel': [f('A')], 'tlp-line-sel': [f('A')] });

  /** The cursor dots last sent to the map: each one's track (its letter) and fix. */
  const dots = (map: InstanceType<typeof FakeMap>) =>
    (map.data['tlp-cursors'].at(-1) as { features: { properties: { id: string; i: number } }[] }).features.map((x) => [letterOf(x.properties.id), x.properties.i]);

  it('opens the fix card at the point of a log without times nearest a click, in place of the cursor, and moves it along the line as the pointer drags', async () => {
    S.addLoaded([walk('a.gpx', 0, 60), timedAt('route.gpx', null, null, null, null)]);
    S.select(idOf('A'));
    const map = await mount();
    act(() => { S.cursorT.value = S.items.value[0].track.cols.t[30]; });
    map.under = { 'tlp-casing': [f('B')], 'tlp-line': [f('B')] };
    const b = S.items.value[1].track;
    const project = vi.spyOn(map, 'project');
    act(() => map.fire('click', at(b, 2)));
    expect(S.selected.value!.letter).toBe('B');
    // No moment for the cursor (it would be NaN): the card goes by the point, whose dot is the only one on the map.
    expect([S.cursorT.value, S.pickedPoint.value]).toEqual([null, { id: idOf('B'), i: 2 }]);
    expect(project).toHaveBeenLastCalledWith([b.cols.lon[2], b.cols.lat[2]]);
    expect(tipXY.value).toEqual({ x: 300, y: 300 });
    expect(dots(map)).toEqual([['B', 2]]);
    // Pressed on the line and dragged: the map holds still, and the card's point follows the pointer.
    let held = false;
    act(() => map.fire('mousedown', { ...at(b, 1), originalEvent: { button: 0 }, preventDefault: () => { held = true; } }));
    expect([S.scrubbing.value, held]).toEqual([true, true]);
    await frame();
    expect(S.pickedPoint.value).toEqual({ id: idOf('B'), i: 1 });
    act(() => map.fire('mousemove', { ...at(b, 3), originalEvent: { buttons: 1 } }));
    await frame();
    expect(S.pickedPoint.value).toEqual({ id: idOf('B'), i: 3 });
    expect(dots(map)).toEqual([['B', 3]]);
    act(() => { window.dispatchEvent(new MouseEvent('mouseup')); });
    expect(S.scrubbing.value).toBe(false);
    // A release that never arrives (another window took it): the drag ends at the first move with no button held,
    // or when the window loses the focus. It went on following the pointer with nothing held.
    act(() => map.fire('mousedown', { ...at(b, 1), originalEvent: { button: 0 }, preventDefault: () => {} }));
    await frame();
    act(() => map.fire('mousemove', { ...at(b, 3), originalEvent: { buttons: 0 } }));
    await frame();
    expect([S.scrubbing.value, S.pickedPoint.value]).toEqual([false, { id: idOf('B'), i: 1 }]);
    act(() => map.fire('mousedown', { ...at(b, 2), originalEvent: { button: 0 }, preventDefault: () => {} }));
    act(() => { window.dispatchEvent(new Event('blur')); });
    expect(S.scrubbing.value).toBe(false);
    // A click off the tracks closes the card, after the wait in which a second click would make it a double-click.
    map.under = {};
    act(() => map.fire('click', { point: { x: 10, y: 10 } }));
    expect(S.pickedPoint.value).not.toBeNull();
    await clickWait();
    expect([S.pickedPoint.value, tipXY.value]).toEqual([null, null]);
    expect(dots(map)).toEqual([]);
  });

  it('leaves the fix card alone on a double-click off the tracks, which zooms the map, and on any click there while it plays', async () => {
    // A double-click to zoom in is two clicks: the first one closed the card. And during playback a click off the
    // tracks removed the cursor, so playback started again from the beginning.
    S.addLoaded([load('central-park-loop.nmea')]);
    const map = await mount();
    const moment = S.items.value[0].track.cols.t[300];
    const off = { point: { x: 10, y: 10 } };
    map.under = {};
    act(() => { S.cursorT.value = moment; });
    act(() => { map.fire('click', off); map.fire('click', off); });
    await clickWait();
    expect(S.cursorT.value).toBe(moment);
    // One click closes it, as before.
    act(() => map.fire('click', off));
    await clickWait();
    expect(S.cursorT.value).toBeNull();
    // Playing: nothing, however long after.
    act(() => { S.cursorT.value = moment; S.playing.value = true; });
    act(() => map.fire('click', off));
    await clickWait();
    expect([S.cursorT.value, S.playing.value]).toEqual([moment, true]);
  });

  it("gives the timeline's moment back the card: a click on a timed track, after a point of a log without times", async () => {
    S.addLoaded([walk('a.gpx', 0, 60), timedAt('route.gpx', null, null, null, null)]);
    const map = await mount();
    const [a, b] = S.items.value.map((x) => x.track);
    map.under = { 'tlp-casing': [f('B')], 'tlp-line': [f('B')] };
    act(() => map.fire('click', at(b, 2)));
    expect(S.pickedPoint.value).toEqual({ id: idOf('B'), i: 2 });
    map.under = { 'tlp-casing': [f('A')], 'tlp-line': [f('A')] };
    act(() => map.fire('click', at(a, 40)));
    expect([S.selected.value!.letter, S.cursorT.value, S.pickedPoint.value]).toEqual(['A', a.cols.t[40], null]);
    expect(dots(map)).toEqual([['A', 40]]);
  });

  it('on a phone, which has no fix card, only selects a log without times when it is clicked, and the map pans as it is dragged', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({
      matches: q === NARROW, media: q, onchange: null, addEventListener: () => {}, removeEventListener: () => {},
      addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    }) as unknown as MediaQueryList);
    S.addLoaded([walk('a.gpx', 0, 60), timedAt('route.gpx', null, null, null, null)]);
    S.select(idOf('A'));
    const map = await mount();
    map.under = { 'tlp-casing': [f('B')], 'tlp-line': [f('B')] };
    const b = S.items.value[1].track;
    act(() => map.fire('click', at(b, 2)));
    expect([S.selected.value!.letter, S.cursorT.value, S.pickedPoint.value]).toEqual(['B', null, null]);
    let held = false;
    act(() => map.fire('mousedown', { ...at(b, 1), originalEvent: { button: 0 }, preventDefault: () => { held = true; } }));
    expect([S.scrubbing.value, held]).toEqual([false, false]);
  });

  it('puts the fix card at the fix nearest the cursor in time, where fixes are out of order in the file', async () => {
    // The fix at file position 10 is the latest (30 s); the rest run 0–29 s. A search of the file's times as if in
    // order put the card at the last fix (29 s).
    const s = [...Array.from({ length: 10 }, (_, k) => k), 30, ...Array.from({ length: 20 }, (_, k) => 10 + k)];
    S.addLoaded([timedAt('a.gpx', ...s)]);
    const map = await mount();
    map.under = under();
    const project = vi.spyOn(map, 'project');
    const a = S.items.value[0].track;
    act(() => { S.cursorT.value = a.cols.t[10]; });
    expect(project).toHaveBeenLastCalledWith([a.cols.lon[10], a.cols.lat[10]]);
  });
});

describe('the order tracks are drawn in', () => {
  /** The letters of the tracks in a source's last data, in the order the map draws them (the last on top). */
  const drawn = (map: InstanceType<typeof FakeMap>, id: string) =>
    [...new Set((map.data[id].at(-1) as { features: { properties: { id: string } }[] }).features.map((x) => letterOf(x.properties.id)))];

  it('puts the top row of the list on top: the tracks go to the map from the bottom row up', async () => {
    S.addLoaded([walk('a.gpx'), walk('b.gpx', 30), walk('c.gpx', 60)]);
    const map = await mount();
    for (const id of ['tlp-runs', 'tlp-paths']) expect(drawn(map, id), id).toEqual(['C', 'B', 'A']);
    // Moved to the top, a track is drawn last.
    act(() => S.moveTrack(idOf('C'), 0));
    for (const id of ['tlp-runs', 'tlp-paths']) expect(drawn(map, id), id).toEqual(['B', 'A', 'C']);
  });
});
