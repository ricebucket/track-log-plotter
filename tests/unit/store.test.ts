import { beforeEach, describe, expect, it } from 'vitest';
import * as S from '../../src/state/store';
import { LOAD_LIMIT } from '../../src/state/logic';
import { fixture, load } from '../helpers/fixtures';
import { idOf } from '../helpers/letters';

beforeEach(() => S.resetForTests());

describe('store', () => {
  it('removes every track at once and starts the letters over', () => {
    S.addLoaded([load('central-park-loop.nmea'), load('roosevelt-island-run.gpx')]);
    S.select(idOf('B'));
    S.cursorT.value = S.items.value[0].track.cols.t[10];
    S.clearAll();
    expect(S.items.value).toEqual([]);
    expect(S.selected.value).toBeNull();
    expect(S.cursorT.value).toBeNull();
    S.addLoaded([load('roosevelt-island-run.gpx')]);
    expect(S.items.value.map((x) => x.letter)).toEqual(['A']);
  });

  it('selects each newly added track, the first of several added together, even from a properties page', () => {
    S.addLoaded([load('central-park-loop.nmea')]);
    expect(S.selected.value!.letter).toBe('A');
    S.openDetails(idOf('A'));
    S.picker.value = { id: idOf('A') };
    S.addLoaded([load('roosevelt-island-run.gpx')]);
    expect(S.selected.value!.letter).toBe('B');
    // Back in the track list, with B's row to scroll into view and A's settings sheet closed.
    expect(S.page.value).toEqual({ kind: 'tracks' });
    expect(S.reveal.value).toBe(idOf('B'));
    expect(S.picker.value).toBeNull();
    S.addLoaded([load('central-park-loop-vendor.gpx'), load('central-park-loop-motion.csv')]);
    expect(S.selected.value!.letter).toBe('C');
    // Up to the load limit.
    S.addLoaded(Array.from({ length: LOAD_LIMIT - S.items.value.length }, () => load('roosevelt-island-run.gpx')));
    expect([S.items.value.length, S.selected.value!.letter]).toEqual([LOAD_LIMIT, 'E']);
    // A file turned away at the load limit adds nothing, so the selection stays.
    S.addLoaded([load('central-park-loop.nmea')]);
    expect([S.skippedCount.value, S.selected.value!.letter]).toEqual([1, 'E']);
  });

  it('moves the motion readings with the track when its file time zone changes', () => {
    S.addLoaded([load('central-park-loop-motion.csv')]);
    const before = S.items.value[0].track;
    S.setClock(idOf('A'), 'Asia/Tokyo');
    const after = S.items.value[0].track;
    const delta = after.cols.t[0] - before.cols.t[0];
    expect(delta).toBe(-9 * 3600_000);
    expect(after.motion!.t[0] - before.motion!.t[0]).toBe(delta);
    expect(after.motion!.t[3599] - before.motion!.t[3599]).toBe(delta);
  });

  it('moves the cursor with a file\'s time zone only while that track is the timeline\'s own', () => {
    // The cursor's time belongs to the shown tracks. It was moved with the selected track even while that one was
    // hidden, which put it hours away from every track on the timeline.
    S.addLoaded([load('central-park-loop.nmea'), load('roosevelt-island-run.csv')]);
    S.toggleVisible(idOf('B'));
    S.select(idOf('B'));
    const at = S.items.value[0].track.cols.t[10];
    S.cursorT.value = at;
    S.setClock(idOf('B'), 'Asia/Tokyo');
    expect(S.cursorT.value).toBe(at);
    // Shown and selected, its clock is the timeline's: the cursor stays on its fix.
    S.toggleVisible(idOf('B'));
    const fix = S.items.value[1].track.cols.t[10];
    S.cursorT.value = fix;
    S.setClock(idOf('B'), 'utc');
    expect(S.cursorT.value).toBe(S.items.value[1].track.cols.t[10]);
    expect(S.cursorT.value).not.toBe(fix);
  });

  it('says three tracks are showing only while they are', () => {
    // The row's notice stayed after one of the three was removed.
    S.addLoaded([load('central-park-loop.nmea'), load('roosevelt-island-run.gpx'), load('lower-manhattan-walk.gpx'), load('hudson-overnight.gpx')]);
    S.toggleVisible(idOf('D'));
    expect([S.items.value[3].vis, S.limitNotice.value]).toEqual([false, idOf('D')]);
    S.remove(idOf('A'));
    expect(S.limitNotice.value).toBeNull();
  });

  it('owes the map a fit for a track added shown, not for one added hidden', () => {
    // A fourth file, added hidden, made the map fit the three already shown again: the view moved for nothing new.
    S.addLoaded([load('central-park-loop.nmea'), load('roosevelt-island-run.gpx'), load('lower-manhattan-walk.gpx')]);
    expect(S.fitOwed.value).toBe(true);
    S.fitOwed.value = false;
    S.addLoaded([load('hudson-overnight.gpx')]);
    expect([S.items.value[3].vis, S.fitOwed.value]).toEqual([false, false]);
  });

  it('counts the files turned away at the limit over loads that overlap, starts over with a new load, and forgets them once there is room', async () => {
    // Each load overwrote the count, and the notice stayed after tracks were removed.
    const text = fixture('roosevelt-island-run.gpx');
    const file = (k: number) => new File([text], `run-${k}.gpx`);
    S.addLoaded(Array.from({ length: LOAD_LIMIT }, () => load('roosevelt-island-run.gpx')));
    await Promise.all([S.openFiles([file(1), file(2)]), S.openFiles([file(3)])]);
    expect(S.skippedCount.value).toBe(3);
    await S.openFiles([file(4)]);
    expect(S.skippedCount.value).toBe(1);
    S.remove(idOf('A'));
    expect(S.skippedCount.value).toBe(0);
  });

  it('forgets what moving a track last said when every track is removed', () => {
    S.addLoaded([load('central-park-loop.nmea'), load('roosevelt-island-run.gpx')]);
    S.moveTrack(idOf('B'), 0);
    expect(S.reorderNote.value).not.toBe('');
    S.clearAll();
    expect(S.reorderNote.value).toBe('');
  });

  it('closes the fix card by removing the cursor', () => {
    S.addLoaded([load('central-park-loop.nmea')]);
    S.cursorT.value = S.items.value[0].track.cols.t[10];
    S.clearCursor();
    expect(S.cursorT.value).toBeNull();
  });

  it('takes speed and elevation steps from the shown tracks only', () => {
    const ride = load('central-park-loop.nmea');
    const run = load('roosevelt-island-run.gpx');
    S.addLoaded([run, ride]);
    const both = S.scales.value.speed.edges.join();
    S.toggleVisible(idOf('B')); // hide the ride
    const runOnly = S.scales.value.speed;
    expect(runOnly.edges.join()).not.toBe(both);
    expect(runOnly.log).toBe(false); // a run alone stays below running pace
    S.toggleVisible(idOf('B'));
    expect(S.scales.value.speed.edges.join()).toBe(both);
  });

  it('uses the selected track for steps when nothing is shown', () => {
    S.addLoaded([load('roosevelt-island-run.gpx')]);
    S.toggleVisible(idOf('A'));
    expect(S.visible.value).toHaveLength(0);
    expect(S.scales.value.speed.edges[0]).toBeGreaterThan(1);
  });

  it('lines tracks recorded together up by clock and others at their start', () => {
    const a = load('central-park-loop.nmea');
    const b = load('central-park-loop-vendor.gpx');
    const c = load('roosevelt-island-run.gpx');
    S.addLoaded([a, b, c]);
    // The offsets themselves: logic.test.ts ("alignment").
    S.seek(idOf('C'), c.derived.stats.start);
    expect(S.cursorT.value).toBe(a.derived.stats.start);
    expect(S.trackTime(idOf('C'), S.cursorT.value!)).toBe(c.derived.stats.start);
  });

  it('opens the properties page and remembers preferences', () => {
    S.addLoaded([load('central-park-loop.nmea')]);
    S.openDetails(idOf('A'));
    expect(S.page.value).toEqual({ kind: 'details', id: idOf('A') });
    S.remove(idOf('A'));
    expect(S.page.value).toEqual({ kind: 'tracks' });
    expect(S.items.value).toHaveLength(0);
  });
});
