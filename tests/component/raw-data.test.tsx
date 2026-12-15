// @vitest-environment happy-dom
// Raw data kept, in the interface: a log without times opens for the map only (no timeline, no date, no times in its
// properties, presses without a moment to go to); each kind of point left out is told once; and fix quality's third
// color shows only where a shown log has positions that weren't measured.
import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/preact';
import { App } from '../../src/ui/App';
import * as S from '../../src/state/store';
import { tipXY } from '../../src/map/bridge';
import { parseText } from '../../src/parse/index';
import { explain } from '../../src/ui/computedText';
import { nmeaChecksum } from '../../src/parse/nmea';
import type { LoadedTrack } from '../../src/model/types';
import { idOf } from '../helpers/letters';

const NoMap = () => <div data-testid="map" />;
const T0 = Date.UTC(2026, 5, 14, 13, 5, 0);
const iso = (s: number) => new Date(T0 + s * 1000).toISOString().replace('.000Z', 'Z');
/** Point k of a walk north from Central Park, s seconds after the start; no time when s is null. */
const pt = (k: number, s: number | null, extra = '') =>
  `<trkpt lat="${(40.78 + k * 0.0001).toFixed(4)}" lon="-73.9650">${s === null ? '' : `<time>${iso(s)}</time>`}${extra}</trkpt>`;
const gpx = (body: string, before = '') => `<?xml version="1.0"?><gpx version="1.1" creator="Test">${before}<trk><trkseg>${body}</trkseg></trk></gpx>`;
const voidPt = (k: number) => pt(k, k, '<fix>none</fix>');

function opened(text: string, file: string): LoadedTrack {
  const r = parseText(text, file);
  if (!r.ok) throw new Error(`${file}: ${r.error}`);
  return r.track;
}
/** A planned route: four points and a waypoint, none with a time. */
const route = () => opened(gpx([0, 1, 2, 3].map((k) => pt(k, null)).join(''), '<wpt lat="40.7801" lon="-73.9650"><name>Bench</name></wpt>'), 'route.gpx');
const walk = () => opened(gpx([0, 1, 2, 3, 4, 5].map((k) => pt(k, k)).join('')), 'walk.gpx');

/** The value beside a label in the properties summary, or null without that row. */
const summary = (label: string) => {
  const dt = [...document.querySelectorAll('.kv dt')].find((x) => x.textContent!.startsWith(label));
  return dt ? dt.nextElementSibling!.textContent : null;
};
const drop = (kind: string) => document.querySelector(`.toast[data-drop="${kind}"]`) as HTMLElement | null;
const strip = (letter: string) => document.querySelectorAll(`.track-row[data-letter="${letter}"] .ramp > span`).length;

beforeEach(() => {
  S.resetForTests();
  tipXY.value = null;
});

describe('a log without times', () => {
  it('opens without a timeline, and its row says it has no times where the date would be', () => {
    S.addLoaded([route()]);
    render(<App Map={NoMap} />);
    expect(screen.queryByRole('region', { name: 'Timeline' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show timeline' })).toBeNull();
    expect(document.querySelector('.track-sub')!.textContent).toMatch(/^No times · .* km · GPX$/);
  });

  it('has a fix card for a point picked on the map: its values, press and place in the file, without a time, a speed or other tracks', () => {
    // Heights, satellites and HDOP at each point; the waypoint is logged at point 1.
    const values = (k: number) => `<ele>${20 + k}</ele><sat>${6 + k}</sat><hdop>1.${k}</hdop>`;
    const r = opened(gpx([0, 1, 2, 3].map((k) => pt(k, null, values(k))).join(''), '<wpt lat="40.7801" lon="-73.9650"><name>Bench</name></wpt>'), 'route.gpx');
    S.addLoaded([walk(), r]);
    render(<App Map={NoMap} />);
    act(() => { S.select(idOf('B')); S.pickPoint(idOf('B'), 1); tipXY.value = { x: 400, y: 300 }; });
    const card = document.querySelector('.tooltip') as HTMLElement;
    const row = (label: string) => [...card.querySelectorAll('.tip-rows > div')].find((x) => x.querySelector('dt')!.textContent!.startsWith(label))?.querySelector('dd')!.textContent ?? null;
    expect(card.querySelector('.tip-time')).toBeNull();
    expect(row('Speed')).toBeNull();
    expect([row('Elevation'), row('HDOP'), row('Satellites')]).toEqual(['21 m', '1.1', '7']);
    expect(card.querySelector('.tip-flag')!.textContent).toBe('Button press #1');
    // Points, not fixes: nothing was measured there.
    expect(card.querySelector('.tip-source')!.textContent).toBe('Point 2 · line 1');
    // The walk shows too, but there's no moment to read its values at.
    expect(card.querySelector('.tip-others')).toBeNull();
    // Closed, the card goes.
    fireEvent.click(within(card).getByRole('button', { name: 'Close' }));
    expect(document.querySelector('.tooltip')).toBeNull();
    expect(S.pickedPoint.value).toBeNull();
  });

  it('leaves the timeline to the logs that have times, with no lane of its own', () => {
    S.addLoaded([walk(), route()]);
    render(<App Map={NoMap} />);
    expect(screen.getByRole('region', { name: 'Timeline' })).toBeTruthy();
    expect(document.querySelector('.lane[data-letter="A"]')).not.toBeNull();
    expect(document.querySelector('.lane[data-letter="B"]')).toBeNull();
  });

  it('stays out of what goes by time while a log with times shows beside it: the timeline\'s badge, and the fix card\'s other tracks', () => {
    // Selected, it lent the timeline's header its badge, beside a time and no values; and the card of the log with
    // times listed it as having "no fix near this time", at every moment.
    S.addLoaded([walk(), route()]);
    render(<App Map={NoMap} />);
    expect(S.selected.value?.letter).toBe('A');
    act(() => S.select(idOf('B')));
    expect(document.querySelector('.tl-head .badge')!.textContent).toBe('A');
    act(() => { S.cursorT.value = T0 + 2000; tipXY.value = { x: 400, y: 300 }; });
    expect(document.querySelector('.tl-head .badge')!.textContent).toBe('A');
    const card = document.querySelector('.tooltip') as HTMLElement;
    expect(card.querySelector('.tip-head .badge')!.textContent).toBe('A');
    expect(card.textContent).not.toContain('no fix near this time');
  });

  it('shares out its points under its legend, having no time to share out, and says so', () => {
    // Colored by elevation, each step of its legend read "NaN%".
    const r = opened(gpx([0, 1, 2, 3, 4, 5].map((k) => pt(k, null, `<ele>${20 + k * 10}</ele>`)).join('')), 'route.gpx');
    S.addLoaded([r, walk()]);
    render(<App Map={NoMap} />);
    expect(S.items.value[0].color).toBe('ele');
    const legend = document.querySelector('.track-row[data-letter="A"] .legend') as HTMLElement;
    const shares = [...legend.querySelectorAll('.legend-step')].map((x) => parseFloat(x.querySelector('.muted')!.textContent!));
    expect(shares.length).toBeGreaterThan(1);
    expect(shares.reduce((a, b) => a + b, 0)).toBeGreaterThan(98);
    // Its explanation says they are shares of its points; a log with times keeps shares of time.
    const why = (letter: string) => { act(() => S.select(idOf(letter))); return document.querySelector(`.track-row[data-letter="${letter}"] .legend-why button`)!.getAttribute('aria-label')!; };
    expect(why('A')).toContain(explain.sharesPoints());
    expect(why('B')).toContain(explain.shares());
    expect(why('B')).not.toContain(explain.sharesPoints());
  });

  it('shows no date, times or speeds in its properties, and its presses without a moment to go to', () => {
    S.addLoaded([route()]);
    render(<App Map={NoMap} />);
    act(() => S.openDetails(idOf('A')));
    expect(summary('Date')).toBe('No times');
    expect([summary('Points'), summary('Fixes')]).toEqual(['4', null]);
    expect(summary('Distance')).toMatch(/ km$/);
    for (const gone of ['Time', 'Duration', 'Moving time', 'Avg speed', 'Top speed', 'Top recorded speed']) expect(summary(gone), gone).toBeNull();
    const presses = screen.getByRole('region', { name: 'Button presses' });
    expect(presses.textContent).toBe('Button presses#1Bench');
    expect(within(presses).queryByRole('button')).toBeNull();
  });

  it('keeps the moment of a press that has one, beside a press that has none', () => {
    const wpts = `<wpt lat="40.7801" lon="-73.9650"><time>${iso(2)}</time><name>Gate</name></wpt><wpt lat="40.7802" lon="-73.9650"><name>Bench</name></wpt>`;
    S.addLoaded([opened(gpx([0, 1, 2, 3, 4, 5].map((k) => pt(k, k)).join(''), wpts), 'walk.gpx')]);
    render(<App Map={NoMap} />);
    act(() => S.openDetails(idOf('A')));
    const presses = screen.getByRole('region', { name: 'Button presses' });
    const go = within(presses).getByRole('button');
    expect(go.textContent).toMatch(/^#1.*Gate$/);
    expect(presses.querySelector('.flag-timeless')!.textContent).toBe('#2Bench');
    fireEvent.click(go);
    expect(S.cursorT.value).toBe(T0 + 2000);
  });
});

describe('the messages for points left out', () => {
  it('tell each kind once, naming the file and its count, with a way to its properties', () => {
    S.addLoaded([opened(gpx(pt(0, 0) + voidPt(1) + voidPt(2) + pt(3, 3)), 'a.gpx')]);
    render(<App Map={NoMap} />);
    const d = drop('void')!;
    expect(d.getAttribute('role')).toBe('status');
    expect(d.textContent).toBe('Points with no fix were left out: 2 in a.gpx.Show properties');
    fireEvent.click(within(d).getByRole('button', { name: 'Show properties' }));
    expect(S.page.value).toEqual({ kind: 'details', id: idOf('A') });
    fireEvent.click(within(drop('void')!).getByRole('button', { name: 'Dismiss' }));
    expect(drop('void')).toBeNull();
  });

  it('name every file in one message when several lost points of the same kind, with no one file to show', () => {
    S.addLoaded([opened(gpx(pt(0, 0) + voidPt(1) + pt(2, 2)), 'a.gpx'), opened(gpx(pt(0, 0) + voidPt(1) + voidPt(2) + pt(3, 3)), 'b.gpx')]);
    render(<App Map={NoMap} />);
    expect(document.querySelectorAll('.toast[data-drop]')).toHaveLength(1);
    expect(drop('void')!.textContent).toBe('Points with no fix were left out: 1 in a.gpx, 2 in b.gpx.');
    expect(within(drop('void')!).queryByRole('button', { name: 'Show properties' })).toBeNull();
  });

  it('tell of points without a time among timed ones as an error', () => {
    S.addLoaded([opened(gpx(pt(0, 0) + pt(1, null) + pt(2, 2)), 'a.gpx')]);
    render(<App Map={NoMap} />);
    const d = drop('timeless')!;
    expect(d.getAttribute('role')).toBe('alert');
    expect(d.classList.contains('is-error')).toBe(true);
    expect(d.textContent).toContain('Points without a time were left out of logs whose other points have times: 1 in a.gpx.');
  });

  it('use a renamed track\'s name', () => {
    S.addLoaded([opened(gpx(pt(0, 0) + voidPt(1) + pt(2, 2)), 'a.gpx')]);
    render(<App Map={NoMap} />);
    act(() => S.renameTrack(idOf('A'), 'Morning walk'));
    expect(drop('void')!.textContent).toContain('1 in Morning walk.');
  });
});

describe("fix quality's colors", () => {
  const sent = (body: string) => `$${body}*${nmeaChecksum(body)}`;
  const hms = (i: number) => `1305${String(i).padStart(2, '0')}.00`;
  const lat = (i: number) => `4046.${String(8572 + i * 30).padStart(5, '0')}`;
  /** An NMEA log, one second per GGA fix quality given. */
  const nmea = (file: string, ...q: number[]) => opened(q.flatMap((qi, i) => [
    sent(`GNRMC,${hms(i)},A,${lat(i)},N,07358.87242,W,1.0,45.0,140626,,,A,V`),
    sent(`GNGGA,${hms(i)},${lat(i)},N,07358.87242,W,${qi},09,0.9,25.4,M,-32.6,M,,`),
  ]).join('\n') + '\n', file);

  it('show a third color in the row only when a shown log has positions not measured', () => {
    S.addLoaded([nmea('a.nmea', 1, 2, 1, 2)]);
    render(<App Map={NoMap} />);
    act(() => S.setMeasure(idOf('A'), 'color', 'fix'));
    expect(strip('A')).toBe(2);
    // An estimated position (GGA quality 6) in another log: the scale, shared by the shown logs, has a third step.
    act(() => S.addLoaded([nmea('b.nmea', 1, 6, 2, 1)]));
    act(() => S.setMeasure(idOf('B'), 'color', 'fix'));
    expect([strip('A'), strip('B')]).toEqual([3, 3]);
  });
});
