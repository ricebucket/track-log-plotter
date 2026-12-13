// @vitest-environment happy-dom
// The fix card on the map: where it goes near the timeline, that a phone has
// none, and the motion readings it lists for a second with very many of them.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/preact';
import { App } from '../../src/ui/App';
import * as S from '../../src/state/store';
import { tipXY } from '../../src/map/bridge';
import { hint } from '../../src/ui/Computed';
import { NARROW } from '../../src/ui/hooks';
import { parseText } from '../../src/parse/index';
import type { LoadedTrack } from '../../src/model/types';
import { load } from '../helpers/fixtures';
import { idOf } from '../helpers/letters';

const NoMap = () => <div data-testid="map" />;
const card = () => document.querySelector('.tooltip') as HTMLElement;
const box = (top: number, bottom: number) => ({ left: 0, right: 1200, top, bottom, width: 1200, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;

/** The motion log with `count` readings crammed into fix i's second instead of its ten. */
function crowded(count: number, i = 60): LoadedTrack {
  const base = load('central-park-loop-motion.csv');
  const m = base.motion!, c = base.cols;
  const lo = m.t.findIndex((t) => t >= c.t[i]), hi = m.t.findIndex((t) => t >= c.t[i + 1]);
  const t = Float64Array.from({ length: count }, (_, k) => c.t[i] + (k * (c.t[i + 1] - c.t[i])) / count);
  const g = Float32Array.from({ length: count }, (_, k) => 0.5 + ((k * 7919) % count) / count);
  return { ...base, motion: { t: Float64Array.from([...m.t.subarray(0, lo), ...t, ...m.t.subarray(hi)]), g: Float32Array.from([...m.g.subarray(0, lo), ...g, ...m.g.subarray(hi)]) } };
}

beforeEach(() => {
  S.resetForTests();
  tipXY.value = null;
  hint.value = null;
  S.showHaloGraph.value = false;
});
afterEach(() => vi.restoreAllMocks());

describe('fix card position', () => {
  it('moves up to stay clear of the timeline near the bottom of the map, and of the window\'s edge without it', () => {
    // A 300 px card, and the timeline's top 560 px down (happy-dom lays nothing out).
    const real = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return this.classList.contains('timeline') ? box(560, 750) : real.call(this);
    });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('tooltip') ? 300 : 0;
    });
    S.addLoaded([load('central-park-loop.nmea')]);
    S.cursorT.value = S.items.value[0].track.cols.t[100];
    tipXY.value = { x: 400, y: 600 };
    render(<App Map={NoMap} />);
    const top = () => parseFloat(card().style.top);
    // Its bottom above the timeline, though its fix is lower.
    expect(top() + 300).toBeLessThanOrEqual(560);
    expect(top()).toBeGreaterThanOrEqual(0);
    // Higher up the map, a little above its fix as before.
    act(() => { tipXY.value = { x: 400, y: 200 }; });
    expect(top()).toBeLessThan(200);
    expect(top()).toBeGreaterThanOrEqual(0);
    // With the timeline minimized: above the window's bottom edge.
    act(() => { S.timelineMin.value = true; tipXY.value = { x: 400, y: 700 }; });
    expect(document.querySelector('.timeline')).toBeNull();
    expect(top() + 300).toBeLessThanOrEqual(window.innerHeight);
    expect(top()).toBeGreaterThan(560 - 300);
  });
});

describe('the fix card on a phone', () => {
  it("isn't drawn at all, so the map's moves and playback don't redraw it: the timeline's graphs show the values", () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({
      matches: q === NARROW, media: q, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    }) as unknown as MediaQueryList);
    S.addLoaded([load('central-park-loop.nmea')]);
    S.cursorT.value = S.items.value[0].track.cols.t[100];
    tipXY.value = { x: 400, y: 300 };
    render(<App Map={NoMap} />);
    expect(card()).toBeNull();
    expect(document.querySelector('.lane[data-role="color"] .lane-value')!.textContent).toMatch(/km\/h$/);
  });
});

describe('the lanes\' values on a phone', () => {
  it('give each measure its own value: heart rate, steps and the logger\'s accuracies too', () => {
    // Those four fell through to the acceleration, which such a log doesn't have: their lanes read "–" at every fix.
    vi.spyOn(window, 'matchMedia').mockImplementation((q: string) => ({
      matches: q === NARROW, media: q, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    }) as unknown as MediaQueryList);
    const pts = Array.from({ length: 30 }, (_, i) => `<trkpt lat="${(40.78 + i * 0.00002).toFixed(5)}" lon="-73.96500"><time>${new Date(Date.UTC(2026, 5, 14, 13, 5, i)).toISOString()}</time>`
      + `<extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${100 + i}</gpxtpx:hr></gpxtpx:TrackPointExtension><x:steps>${i * 2}</x:steps><x:hacc>${3 + i}</x:hacc><x:vacc>${2 + i}</x:vacc></extensions></trkpt>`);
    const r = parseText(`<?xml version="1.0"?><gpx version="1.1" creator="Test" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v2" xmlns:x="https://example.com/x"><trk><trkseg>${pts.join('')}</trkseg></trk></gpx>`, 'walk.gpx');
    if (!r.ok) throw new Error(r.error);
    S.addLoaded([r.track]);
    S.cursorT.value = r.track.cols.t[10];
    render(<App Map={NoMap} />);
    const seen = (['hr', 'steps', 'hacc', 'vacc'] as const).map((key) => {
      act(() => S.setMeasure(idOf('A'), 'color', key));
      return parseFloat(document.querySelector('.lane[data-role="color"] .lane-value')!.textContent!);
    });
    expect(seen).toEqual([110, 20, 13, 12]);
  });
});

describe('fix card readings', () => {
  it('lists 50 readings of a crowded second and counts the rest, the median and the strongest being of them all', () => {
    const tr = crowded(5000);
    S.addLoaded([tr]);
    S.cursorT.value = tr.cols.t[60];
    tipXY.value = { x: 600, y: 300 };
    render(<App Map={NoMap} />);
    const spans = [...card().querySelectorAll('.tip-readings span')];
    // 50 readings, then the count of the rest (its words: strings.test.tsx).
    expect(spans).toHaveLength(51);
    expect(spans[50].classList.contains('tip-more')).toBe(true);
    const median = card().querySelectorAll('.tip-readings .is-median'), peak = card().querySelectorAll('.tip-readings .is-peak');
    expect([median.length, peak.length]).toEqual([1, 1]);
    expect([spans.indexOf(median[0]), spans.indexOf(peak[0])]).toEqual([25, 49]);
    // 0.5 g to 1.5 g in steps of 0.2 mg: the strongest 1.4998 g, the upper middle 1.0 g.
    expect(peak[0].textContent).toBe('1.50');
    expect(median[0].textContent).toBe('1.00');
    // Hovered, each says what it is, of how many readings.
    const tipText = () => screen.getByRole('tooltip').textContent!;
    fireEvent.mouseEnter(median[0]);
    expect(tipText()).toMatch(/^Median/);
    expect(tipText()).toMatch(/\b5,?000\b/);
    expect(tipText()).toContain('1.00 g');
    fireEvent.mouseLeave(median[0]);
    fireEvent.mouseEnter(peak[0]);
    expect(tipText()).toMatch(/^Strongest/);
    expect(tipText()).toMatch(/\b5,?000\b/);
    expect(tipText()).toContain('1.50 g');
  });

  it('works out readings only for the card\'s own track: the other tracks\' rows show just speed and HDOP', () => {
    const own = load('central-park-loop-motion.csv');
    const base = load('central-park-loop-motion.csv');
    let reads = 0;
    const other: LoadedTrack = { ...base, file: 'second-logger.csv', motion: { get t() { reads++; return base.motion!.t; }, g: base.motion!.g } };
    S.addLoaded([own, other]);
    S.select(idOf('A'));
    S.cursorT.value = own.cols.t[60];
    tipXY.value = { x: 600, y: 300 };
    render(<App Map={NoMap} />);
    expect(card().querySelectorAll('.tip-readings span')).toHaveLength(10);
    expect(card().querySelectorAll('.tip-others > div')).toHaveLength(1);
    expect(card().querySelector('.tip-others')!.textContent).toMatch(/km\/h/);
    expect(reads).toBe(0);
  });
});

describe("other tracks' rows", () => {
  it('say a track has no fix near the moment, rather than showing one minutes away', () => {
    // The second ride starts an hour later: at the first ride's fix, it has none near.
    const ride = load('central-park-loop.nmea'), base = load('central-park-loop-vendor.gpx');
    const later: LoadedTrack = { ...base, file: 'later.gpx', cols: { ...base.cols, t: base.cols.t.map((v) => v + 3_600_000) } };
    S.addLoaded([ride, later]);
    S.select(idOf('A'));
    S.cursorT.value = ride.cols.t[60];
    tipXY.value = { x: 600, y: 300 };
    render(<App Map={NoMap} />);
    expect(card().querySelector('.tip-others')!.textContent).toMatch(/no fix near this time/);
    expect(card().querySelector('.tip-others')!.textContent).not.toMatch(/km\/h/);
  });
});

