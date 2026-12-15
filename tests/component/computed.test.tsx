// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/preact';
import { HintLayer, hint } from '../../src/ui/Computed';
import { explain } from '../../src/ui/computedText';
import { measureHint } from '../../src/ui/TrackRow';
import { App } from '../../src/ui/App';
import * as S from '../../src/state/store';
import { parseText } from '../../src/parse/index';
import { load } from '../helpers/fixtures';
import { idOf } from '../helpers/letters';

const NoMap = () => <div data-testid="map" />;
const computedButtons = (root: HTMLElement = document.body) =>
  within(root).queryAllByRole('button', { name: /^Computed by the app:/ });

/** A GPX track with elevation but no speed, heading north through Central Park. */
function noSpeedTrack() {
  const start = Date.UTC(2026, 5, 14, 13, 0, 0);
  const pts = Array.from({ length: 300 }, (_, i) =>
    `<trkpt lat="${(40.775 + (i * 4) / 111_195).toFixed(7)}" lon="-73.9690000"><ele>${(10 + i * 0.1).toFixed(1)}</ele><time>${new Date(start + i * 1000).toISOString()}</time></trkpt>`);
  const r = parseText(`<?xml version="1.0"?><gpx version="1.1" creator="Test"><trk><trkseg>${pts.join('')}</trkseg></trk></gpx>`, 'no-speed.gpx');
  if (!r.ok) throw new Error(r.error);
  return r.track;
}

beforeEach(() => {
  S.resetForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
  hint.value = null;
});

describe('computed values', () => {
  it("doesn't say the acceleration's steps come from the shown tracks: they are fixed", () => {
    // Its legend carried the sentence about steps chosen from the shown tracks, which change as tracks are shown or
    // hidden. Acceleration's steps never do.
    S.addLoaded([load('central-park-loop-motion.csv')]);
    const item = S.items.value[0];
    expect(measureHint(item, 'accel', S.scaleFor(item.track, 'accel'))).toBe(explain.accel());
    // Elevation's steps do come from the shown tracks.
    expect(measureHint(item, 'ele', S.scaleFor(item.track, 'ele'))).toBe(explain.steps());
  });

  it('explains the computed stats on the track row', () => {
    S.addLoaded([load('central-park-loop.nmea')]);
    render(<App Map={NoMap} />);
    const stats = document.querySelector('.stats') as HTMLElement;
    // Each stat's calculator: see layout.test.tsx. Here, what they say.
    const saying = (text: string) => computedButtons(stats).find((b) => b.getAttribute('aria-label')!.includes(text));
    expect(saying(explain.distance())).toBeTruthy();
    const moving = saying(explain.moving())!;
    fireEvent.mouseEnter(moving);
    expect(screen.getByRole('tooltip').textContent).toContain(explain.moving());
    fireEvent.mouseLeave(moving);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('pins an explanation on tap and closes it on a press elsewhere', () => {
    S.addLoaded([load('central-park-loop.nmea')]);
    render(<App Map={NoMap} />);
    const btn = computedButtons(document.querySelector('.stats') as HTMLElement)[0];
    fireEvent.click(btn);
    expect(screen.getByRole('tooltip')).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('marks every computed row on the properties page, and only those', () => {
    S.addLoaded([load('central-park-loop.nmea')]);
    render(<App Map={NoMap} />);
    fireEvent.click(screen.getByRole('button', { name: /^Properties/ }));
    const kv = document.querySelector('.kv') as HTMLElement;
    const labels = [...kv.querySelectorAll('dt')].map((dt) => ({ name: dt.firstChild?.textContent, computed: !!dt.querySelector('.computed-btn') }));
    expect(labels.find((l) => l.name === 'Date')!.computed).toBe(false);
    expect(labels.find((l) => l.name === 'Time')!.computed).toBe(false);
    for (const name of ['Duration', 'Moving time', 'Distance', 'Avg speed', 'Top recorded speed', 'Climb', 'Elevation', 'Fixes', 'Median HDOP', 'Median satellites', 'Corrected fixes']) {
      expect(labels.find((l) => l.name === name), name).toMatchObject({ computed: true });
    }
    expect(computedButtons(kv).some((b) => b.getAttribute('aria-label')!.includes(explain.climb()))).toBe(true);
  });

  it("calls the top speed recorded only where it is the log's own, and both speeds say where they come from", () => {
    // A logger standing still: its positions jumped, so the average (distance over moving time, from positions) came
    // out above the top speed (the highest the log records), and nothing said the two come from different places.
    S.addLoaded([load('stanford-drive-car.nmea'), load('stanford-drive-phone.gpx'), noSpeedTrack()]);
    const [car, phone, noSpeed] = S.items.value.map((x) => x.id);
    render(<App Map={NoMap} />);
    act(() => { S.startSelect(); S.toggleTick(car); S.toggleTick(phone); S.combineTicked(); });
    const combined = S.items.value.find((x) => x.track.format === 'combined')!.id;
    /** The properties page's rows: each label, with what its calculator says. */
    const rows = (id: string) => {
      act(() => S.openDetails(id));
      return new Map([...document.querySelectorAll('.kv dt')].map((dt) => [dt.firstChild?.textContent, dt.querySelector('.computed-btn')?.getAttribute('aria-label') ?? '']));
    };
    const recorded = rows(car);
    expect([...recorded.keys()]).toContain(S.t('stat.maxSpeedRecorded'));
    expect([...recorded.keys()]).not.toContain(S.t('stat.maxSpeed'));
    expect(recorded.get(S.t('stat.maxSpeedRecorded'))).toContain(S.t('computed.maxSpeedRecorded'));
    expect(recorded.get(S.t('stat.avgSpeed'))).toContain(S.t('computed.avgSpeedRecorded'));
    // Speeds worked out from positions, as the average is, or blended from a combined track's logs: no "recorded".
    for (const id of [noSpeed, combined]) {
      const r = rows(id);
      expect([...r.keys()], id).not.toContain(S.t('stat.maxSpeedRecorded'));
      expect([...r.keys()], id).toContain(S.t('stat.maxSpeed'));
      expect(r.get(S.t('stat.maxSpeed')), id).toContain(id === combined ? S.t('computed.combinedSpeed') : explain.speedDerived());
      expect(r.get(S.t('stat.avgSpeed')), id).not.toContain(S.t('computed.avgSpeedRecorded'));
    }
    // The track card's average says so too.
    act(() => { S.page.value = { kind: 'tracks' }; S.select(car); });
    const card = document.querySelector('.track-inline .stats') as HTMLElement;
    expect(computedButtons(card).some((b) => b.getAttribute('aria-label')!.includes(S.t('computed.avgSpeedRecorded')))).toBe(true);
  });

  it('says when speed is worked out from positions', () => {
    S.addLoaded([noSpeedTrack()]);
    render(<App Map={NoMap} />);
    const legend = document.querySelector('.legend') as HTMLElement;
    const why = computedButtons(legend).map((b) => b.getAttribute('aria-label')).join(' ');
    expect(why).toContain(explain.speedDerived());
    expect(why).toContain(explain.shares());
    fireEvent.click(screen.getByRole('button', { name: /^Color/ }));
    const pane = screen.getByRole('dialog', { name: 'Color, halo and timeline' });
    const rows = [...pane.querySelectorAll('tbody tr')] as HTMLElement[];
    expect(within(rows[0]).getByText('Computed')).toBeTruthy(); // speed
    expect(within(rows[2]).getByText('Computed')).toBeTruthy(); // grade
    expect(within(rows[1]).queryByText('Computed')).toBeNull(); // elevation is in the file
  });

  it('explains grade wherever it is shown', () => {
    S.addLoaded([load('central-park-loop.nmea')]);
    S.setMeasure(idOf('A'), 'color', 'grade');
    render(<App Map={NoMap} />);
    const legendWhy = computedButtons(document.querySelector('.legend') as HTMLElement)[0];
    expect(legendWhy.getAttribute('aria-label')).toContain(explain.grade());
    const lane = document.querySelector('.lane-label') as HTMLElement;
    expect(computedButtons(lane)).toHaveLength(1);
  });

  it('quotes the units in use', () => {
    S.addLoaded([load('central-park-loop.nmea')]);
    S.units.value = 'imperial';
    render(<App Map={NoMap} />);
    const moving = computedButtons(document.querySelector('.stats') as HTMLElement)[1];
    expect(moving.getAttribute('aria-label')).toContain('0.9 mph');
  });
});

describe('where an explanation opens', () => {
  it('keeps it inside the window, on the side of its button with room for it all', () => {
    // It opened above its button whenever the button was over 140 px down, however tall it was: a long one high on a
    // short window (a phone on its side) ran off the top. happy-dom lays nothing out: the explanation is given a height.
    let tall = 300;
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('hint') ? tall : 0;
    });
    render(<HintLayer />);
    const top = () => parseFloat(screen.getByRole('tooltip').style.top);
    const at = (y: number) => act(() => { hint.value = { id: y, text: 'Why', x: 200, y, bottom: y + 18, pinned: true }; });
    // Room above: above the button, as before.
    at(500);
    expect(top() + tall).toBeLessThanOrEqual(500);
    expect(top()).toBeGreaterThanOrEqual(0);
    // Too little room above, enough below: below it.
    at(200);
    expect(top()).toBeGreaterThanOrEqual(200 + 18);
    expect(top() + tall).toBeLessThanOrEqual(window.innerHeight);
    // Room on neither side: from near the top of the window, as much of it in the window as can be.
    tall = 500;
    at(300);
    expect(top()).toBeGreaterThanOrEqual(0);
    expect(top() + tall).toBeLessThanOrEqual(window.innerHeight);
    expect(screen.getByRole('tooltip').style.visibility).toBe('visible');
  });
});
