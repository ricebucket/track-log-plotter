// Raw data kept as the file gives it (the user's rule): fixes earlier than the one before them stay in the file's
// order, with the timeline, the cursor and combining seeing them in time order; a log without times opens, in the
// file's order, for the map only; and each kind of point left out is told once, in one message.
import { beforeEach, describe, expect, it } from 'vitest';
import { parseText } from '../../src/parse/index';
import { derive } from '../../src/derive/derive';
import { nearestFix, timeView, withinTimes } from '../../src/state/timeview';
import { fixAt, fixOf, hasFixNear } from '../../src/state/inspect';
import { snapTime, stepFix } from '../../src/ui/timelineMath';
import { checkCombine } from '../../src/combine/combine';
import { buildScale, timeShares } from '../../src/color/scale';
import * as S from '../../src/state/store';
import type { LoadedTrack } from '../../src/model/types';
import { load } from '../helpers/fixtures';
import { idOf } from '../helpers/letters';

const T0 = Date.UTC(2026, 5, 14, 13, 5, 0);
const iso = (s: number) => new Date(T0 + s * 1000).toISOString().replace('.000Z', 'Z');
/** Point k of a walk north from Central Park, s seconds after the start; no time when s is null. */
const pt = (k: number, s: number | null, extra = '') =>
  `<trkpt lat="${(40.78 + k * 0.0001).toFixed(4)}" lon="-73.9650">${s === null ? '' : `<time>${iso(s)}</time>`}${extra}</trkpt>`;
const gpx = (body: string, before = '') => `<?xml version="1.0"?><gpx version="1.1" creator="Test">${before}<trk><trkseg>${body}</trkseg></trk></gpx>`;
/** A walk whose points have these times (seconds), point k at file position k. */
const timed = (...s: (number | null)[]) => gpx(s.map((x, k) => pt(k, x)).join(''));

function opened(text: string, file = 'log.gpx'): LoadedTrack {
  const r = parseText(text, file);
  if (!r.ok) throw new Error(`${file}: ${r.error}`);
  return r.track;
}

beforeEach(() => S.resetForTests());

describe('fixes earlier than the one before them', () => {
  // Point 3 is a second earlier than point 2: the file's order is kept; the time order is 0, 1, 3, 2, 4, 5.
  const tr = () => opened(timed(0, 1, 3, 2, 4, 5));

  it('stay where the file has them, and the reader counts them from the line of the first', () => {
    const t = tr();
    expect(Array.from(t.cols.t, (v) => (v - T0) / 1000)).toEqual([0, 1, 3, 2, 4, 5]);
    expect(Array.from(t.derived.order!)).toEqual([0, 1, 3, 2, 4, 5]);
    expect(t.notes).toContainEqual(expect.objectContaining({ kind: 'outOfOrder', count: 1 }));
    // The start, end and duration are the earliest and latest times, not the first and last fixes'.
    expect([t.derived.stats.start, t.derived.stats.end, t.derived.stats.durationS]).toEqual([T0, T0 + 5000, 5]);
    // A log in order has no time order of its own to keep.
    expect(opened(timed(0, 1, 2, 3)).derived.order).toBeNull();
  });

  it('give speeds over each fix\'s neighbours in the file where time moves forward across them, and none where it goes back', () => {
    // The points are 0.0001° (11.1 m) apart in the file's order: fix 1 spans 2 steps in 3 s (from 0 s to 3 s), fix 2
    // spans 2 steps in 1 s (from 1 s to 2 s), and so on.
    const step = 0.0001 * 111_195;
    expect(Array.from(tr().derived.kmh, (v) => Math.round(v))).toEqual([1, 2 / 3, 2, 2, 2 / 3, 1].map((k) => Math.round(k * step * 3.6)));
    // Fix 2 of 0, 3, 1, 2 s: from fix 1 (3 s) to fix 3 (2 s) goes back in time, so it has no speed.
    const back = opened(timed(0, 3, 1, 2));
    expect(Array.from(back.derived.kmh, (v) => Number.isNaN(v))).toEqual([false, false, true, false]);
  });

  it('are seen in time order through the time view, which keeps the file\'s order for a log that has it', () => {
    const t = tr();
    const v = timeView(t);
    expect(Array.from(v.cols.t, (x) => (x - T0) / 1000)).toEqual([0, 1, 2, 3, 4, 5]);
    // Each column moves with its time: the fix at 2 s is the file's fourth point.
    expect(v.cols.lat[2]).toBe(t.cols.lat[3]);
    expect(v.cols.line[2]).toBe(t.cols.line[3]);
    expect(v.derived.order).toBeNull();
    // Worked out once per track.
    expect(timeView(t)).toBe(v);
    const inOrder = opened(timed(0, 1, 2));
    expect(timeView(inOrder)).toBe(inOrder);
  });

  it('get their gaps worked out in time order: none where the file only goes back in time', () => {
    // A fix 60 s on, then the fixes in between: in time order there is one gap, before the last fix.
    const t = opened(timed(0, 1, 2, 60, 3, 4, 5));
    const v = timeView(t);
    expect(Array.from(v.cols.t, (x) => (x - T0) / 1000)).toEqual([0, 1, 2, 3, 4, 5, 60]);
    expect(Array.from(v.derived.gap)).toEqual([0, 0, 0, 0, 0, 0, 1]);
  });

  it('are found by time at their place in the file, for the cursor and the fix card', () => {
    const t = tr();
    expect(nearestFix(t, T0 + 2000)).toBe(3);
    expect(nearestFix(t, T0 + 3000)).toBe(2);
    expect(nearestFix(t, T0 + 2400)).toBe(3);
    const f = fixAt(t, T0 + 2000)!;
    expect([f.i, f.t, f.lat]).toEqual([3, T0 + 2000, t.cols.lat[3]]);
    expect(hasFixNear(t, T0 + 2000)).toBe(true);
    expect(withinTimes(t, T0 + 5000, 0)).toBe(true);
    expect(withinTimes(t, T0 + 6000, 0)).toBe(false);
  });

  it('are stepped through and snapped to in time order on the timeline', () => {
    const t = tr();
    const lanes = [{ id: 'A', track: t }];
    expect(stepFix(T0 + 1000, 1, lanes, { A: 0 })).toBe(T0 + 2000);
    expect(stepFix(T0 + 2000, 1, lanes, { A: 0 })).toBe(T0 + 3000);
    expect(stepFix(T0 + 3000, -1, lanes, { A: 0 })).toBe(T0 + 2000);
    expect(snapTime(T0 + 2100, lanes, { A: 0 })).toBe(T0 + 2000);
  });

  it('count the legend\'s shares of time in time order', () => {
    // HDOP 1, 1, 6, 3, 12, 12 at 0, 1, 3, 2, 4, 5 s: in time order the seconds have HDOP 1, 3, 6, 12 and 12. Counted in
    // the file's order, the step back in time took a second off HDOP 3's share.
    const hd = [1, 1, 6, 3, 12, 12];
    const t = opened(gpx([0, 1, 3, 2, 4, 5].map((x, k) => pt(k, x, `<hdop>${hd[k]}</hdop>`)).join('')));
    expect(timeShares(t, buildScale('hdop', [t]))).toEqual([0.2, 0.2, 0.2, 0.4]);
  });

  it('let the fix card list the motion readings up to the next fix, or 2 s, when the next fix in the file is earlier', () => {
    // The motion log with fix 61 moved half a second before fix 60: the readings window of fix 60 was empty.
    const base = load('central-park-loop-motion.csv');
    const t = Float64Array.from(base.cols.t);
    t[61] = t[60] - 500;
    const parsed = { ...base, cols: { ...base.cols, t } };
    const tr2: LoadedTrack = { ...parsed, derived: derive(parsed) };
    const f = fixAt(tr2, t[60])!;
    expect(f.i).toBe(60);
    expect(f.readings.length).toBeGreaterThan(0);
  });
});

describe('a log without times', () => {
  const tr = () => opened(timed(null, null, null, null));

  it('opens in the file\'s order, with no start, end or time order, and no speeds worked out', () => {
    const t = tr();
    expect([t.cols.n, t.timeless, t.derived.order]).toEqual([4, true, null]);
    expect(Array.from(t.cols.lat, (v) => v.toFixed(4))).toEqual(['40.7800', '40.7801', '40.7802', '40.7803']);
    expect(t.derived.stats.start).toBeNaN();
    expect(t.derived.stats.end).toBeNaN();
    expect(t.fields).not.toContain('speed');
    expect(t.fields).not.toContain('time');
    expect(t.derived.stats.distanceM).toBeGreaterThan(30);
  });

  it('has no fix for the cursor and no place on the timeline', () => {
    const t = tr();
    expect(nearestFix(t, T0)).toBe(-1);
    expect(withinTimes(t, T0, 1e12)).toBe(false);
    expect(fixAt(t, T0)).toBeNull();
    expect(hasFixNear(t, T0)).toBe(false);
    expect(timeView(t)).toBe(t);
    const lanes = [{ id: 'A', track: t }];
    expect(stepFix(T0, 1, lanes, { A: 0 })).toBeNull();
  });

  it('keeps the pieces of its file apart: no line from one track, segment or route to the next', () => {
    // Only the points with times were told where a new piece starts: a planned file of three pieces was one line,
    // with a straight stroke (and its length) from the end of each piece to the start of the next.
    const piece = (k: number) => [0, 1].map((j) => `<trkpt lat="${(40.7 + k * 0.03 + j * 0.0001).toFixed(4)}" lon="-73.9650"/>`).join('');
    const t = opened(`<?xml version="1.0"?><gpx version="1.1" creator="Test"><trk><trkseg>${piece(0)}</trkseg><trkseg>${piece(1)}</trkseg></trk><trk><trkseg>${piece(2)}</trkseg></trk></gpx>`);
    expect([t.timeless, Array.from(t.cols.seg), Array.from(t.derived.gap)]).toEqual([true, [0, 0, 1, 0, 1, 0], [0, 0, 1, 0, 1, 0]]);
    expect(t.derived.stats.distanceM).toBeLessThan(100);
    // Routes too.
    const r = opened(`<?xml version="1.0"?><gpx version="1.1" creator="Test"><rte>${piece(0).replaceAll('trkpt', 'rtept')}</rte><rte>${piece(1).replaceAll('trkpt', 'rtept')}</rte></gpx>`);
    expect([r.timeless, Array.from(r.cols.seg)]).toEqual([true, [0, 0, 1, 0]]);
    expect(r.derived.stats.distanceM).toBeLessThan(100);
  });

  it('has no time zone to pick when its times can\'t be read', () => {
    // Times in a form the reader doesn't take, and without a zone, gave the log a time zone to pick though it had no
    // times. Its zone list then failed on the missing time, and took the panel with it.
    const t = opened(gpx(pt(0, null, '<time>14/06/2026 13:05:00</time>') + pt(1, null, '<time>14/06/2026 13:05:01</time>')));
    expect([t.timeless, t.clock, t.notes.some((n) => n.kind === 'noZone')]).toEqual([true, undefined, false]);
    // A time the reader does take, without a zone, still gives one.
    const zoneless = opened(gpx(pt(0, null, '<time>2026-06-14T13:05:00</time>') + pt(1, null, '<time>2026-06-14T13:05:01</time>')));
    expect([zoneless.timeless, zoneless.clock]).toEqual([undefined, 'utc']);
  });

  it('can\'t be combined: it has no time to share', () => {
    expect(checkCombine([tr(), opened(timed(0, 1, 2, 3))])).toEqual({ ok: false, reason: 'timeless' });
  });

  it('keeps its button presses, without times', () => {
    const t = opened(gpx(pt(0, null) + pt(1, null), '<wpt lat="40.7801" lon="-73.9650"><name>Bench</name></wpt>'));
    expect(t.flags).toHaveLength(1);
    expect(t.flags[0].t).toBeNaN();
    expect(t.flags[0].name).toBe('Bench');
    // A point's press is the one logged at its very position: with no times, there's no moment to match.
    expect([fixOf(t, 0).flag, fixOf(t, 1).flag]).toEqual([null, 1]);
  });

  it('has a fix card for a point picked on the map, which a moment on the timeline, another track, or the card closed, takes away', () => {
    S.addLoaded([opened(timed(0, 1, 2, 3), 'walk.gpx'), tr()]);
    const [a, b] = S.items.value;
    S.seek(idOf('A'), a.track.cols.t[1]);
    S.select(idOf('B'));
    S.pickPoint(idOf('B'), 2);
    // One card at a time: the cursor's moment goes.
    expect([S.cursorT.value, S.pickedFix.value]).toEqual([null, { item: b, i: 2 }]);
    // Hidden, the log has no card; shown again, it's back.
    S.toggleVisible(idOf('B'));
    expect(S.pickedFix.value).toBeNull();
    S.toggleVisible(idOf('B'));
    expect(S.pickedFix.value?.i).toBe(2);
    // A moment set on the timeline (here, by a click on a timed track) takes its place.
    S.seek(idOf('A'), a.track.cols.t[2]);
    expect(S.pickedPoint.value).toBeNull();
    // As does another track selected (clicked, or its properties opened), the card closed, or the log removed: the
    // point doesn't come back with the log's selection.
    S.pickPoint(idOf('B'), 1);
    S.select(idOf('A'));
    expect(S.pickedPoint.value).toBeNull();
    S.select(idOf('B'));
    S.pickPoint(idOf('B'), 1);
    S.openDetails(idOf('A'));
    S.select(idOf('B'));
    expect(S.pickedFix.value).toBeNull();
    S.pickPoint(idOf('B'), 1);
    S.clearCursor();
    expect(S.pickedPoint.value).toBeNull();
    S.pickPoint(idOf('B'), 1);
    S.remove(idOf('B'));
    expect(S.pickedPoint.value).toBeNull();
  });
});

describe('heights of 0 throughout', () => {
  it('are taken as no heights, however few the fixes', () => {
    const t = opened(gpx([0, 1, 2].map((k) => pt(k, k, '<ele>0</ele>')).join('')));
    expect(t.notes).toContainEqual({ kind: 'eleZero' });
    expect(t.fields).not.toContain('ele');
    expect(Array.from(t.cols.ele).every((v) => Number.isNaN(v))).toBe(true);
  });
});

describe('the messages for points left out', () => {
  const voidPt = (k: number) => pt(k, k, '<fix>none</fix>');
  const offEarth = (k: number) => `<trkpt lat="95.5" lon="-73.9650"><time>${iso(k)}</time></trkpt>`;

  it('say what each log lost, by kind', () => {
    const t = opened(gpx([0, 1].map((k) => pt(k, k)).join('') + voidPt(2) + offEarth(3) + pt(4, null) + pt(5, 5)));
    expect(Object.fromEntries(S.dropsOf(t))).toEqual({ void: 1, badPosition: 1, timeless: 1 });
    // Heights taken as none have no count; held repeats are told as held.
    const zero = opened(gpx([0, 1, 2].map((k) => pt(k, k, '<ele>0</ele>')).join('')));
    expect(S.dropsOf(zero)).toEqual([['eleZero', null]]);
  });

  it('come one per kind across the files opened together, in a fixed order, each naming its files', () => {
    const a = opened(gpx(pt(0, 0) + voidPt(1) + offEarth(2) + pt(3, 3)), 'a.gpx');
    const b = opened(gpx(pt(0, 0) + voidPt(1) + voidPt(2) + pt(3, 3)), 'b.gpx');
    S.addLoaded([a, b]);
    expect(S.dropNotices.value).toEqual([
      { kind: 'void', files: [{ id: idOf('A'), n: 1 }, { id: idOf('B'), n: 2 }] },
      { kind: 'badPosition', files: [{ id: idOf('A'), n: 1 }] },
    ]);
  });

  it('let go of a track that is removed, and go when none of their tracks is left', () => {
    const a = opened(gpx(pt(0, 0) + voidPt(1) + offEarth(2) + pt(3, 3)), 'a.gpx');
    const b = opened(gpx(pt(0, 0) + voidPt(1) + pt(2, 2)), 'b.gpx');
    S.addLoaded([a, b]);
    S.remove(idOf('A'));
    expect(S.dropNotices.value).toEqual([{ kind: 'void', files: [{ id: idOf('B'), n: 1 }] }]);
    S.remove(idOf('B'));
    expect(S.dropNotices.value).toEqual([]);
  });

  it('say nothing for a log that lost nothing', () => {
    S.addLoaded([opened(timed(0, 1, 3, 2, 4))]);
    expect(S.dropNotices.value).toEqual([]);
  });
});
