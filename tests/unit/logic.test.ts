import { describe, expect, it } from 'vitest';
import { addCombined, addTracks, alignOffsets, applyToAll, axisRange, LOAD_LIMIT, nearestIndex, removeTrack, removeTracks, replaceTrack, setColor, setHalo, setLogShown, setName, setVisible, SHOW_LIMIT, trackName, type TrackItem } from '../../src/state/logic';
import { combineTracks } from '../../src/combine/combine';
import { load } from '../helpers/fixtures';

const ride = load('central-park-loop.nmea');
const other = load('central-park-loop-vendor.gpx');
const run = load('roosevelt-island-run.gpx');

/** The letters of the shown tracks. */
const vis = (items: TrackItem[]) => items.filter((t) => t.vis).map((t) => t.letter);
/** The track that shows this letter. */
const at = (items: TrackItem[], letter: string) => items.find((t) => t.letter === letter)!;
/** Its id. */
const id = (items: TrackItem[], letter: string) => at(items, letter).id;

describe('track list', () => {
  it('letters tracks and shows the first three', () => {
    const r = addTracks([], [ride, other, run, ride]);
    expect(r.items.map((t) => t.letter)).toEqual(['A', 'B', 'C', 'D']);
    expect(r.added).toEqual(r.items.map((t) => t.id));
    expect(vis(r.items)).toEqual(['A', 'B', 'C']);
    expect(r.items.map((t) => t.fam).slice(0, 3)).toEqual([0, 1, 2]);
  });

  it('gives each track an id no other track gets, even once it has gone, and shows the first letter free', () => {
    // A new track showing a removed track's letter: whatever still held the removed track's id (a notice, the picked
    // point) went on to the new track, which had the same id.
    const first = addTracks([], [ride, other]).items;
    const again = addTracks(removeTrack(first, id(first, 'A')), [run]).items;
    expect(again.map((t) => t.letter)).toEqual(['B', 'A']);
    expect(id(again, 'A')).not.toBe(id(first, 'A'));
    expect(new Set([...first, ...again].map((t) => t.id)).size).toBe(3);
  });

  it('stops at ten loaded tracks', () => {
    const r = addTracks([], Array.from({ length: LOAD_LIMIT + 2 }, () => ride));
    expect(r.items).toHaveLength(LOAD_LIMIT);
    expect(r.skipped).toBe(2);
  });

  it('refuses a fourth shown track and keeps the others as they are', () => {
    const { items } = addTracks([], [ride, other, run, ride]);
    const r = setVisible(items, id(items, 'D'), true);
    expect(r.limited).toBe(true);
    expect(vis(r.items)).toHaveLength(SHOW_LIMIT);
  });

  it('keeps a hidden track\'s settings and reuses a free color range', () => {
    let { items } = addTracks([], [ride, other, run, ride]);
    const [, B, , D] = items.map((t) => t.id);
    items = setColor(items, B, 'ele');
    items = setVisible(items, B, false).items;
    items = setVisible(items, D, true).items;
    expect(at(items, 'D').fam).toBe(1);
    expect(at(items, 'A').fam).toBe(0);
    items = setVisible(items, D, false).items;
    items = setVisible(items, B, true).items;
    expect(at(items, 'B').color).toBe('ele');
  });

  it('starts with speed and HDOP, or satellites when there is no HDOP', () => {
    const { items } = addTracks([], [ride]);
    expect(items[0]).toMatchObject({ color: 'speed', halo: 'hdop' });
  });

  it('copies color and halo to every track that has those measures', () => {
    let { items } = addTracks([], [ride, other, run]);
    const A = id(items, 'A');
    items = setHalo(setColor(items, A, 'sats'), A, 'fix');
    items = applyToAll(items, A);
    // B has no satellites or fix type, so it keeps its own settings.
    expect(at(items, 'B')).toMatchObject({ color: 'speed', halo: 'hdop' });
    expect(at(items, 'A')).toMatchObject({ color: 'sats', halo: 'fix' });
  });

  it('removes tracks', () => {
    const { items } = addTracks([], [ride, other]);
    expect(removeTrack(items, id(items, 'A')).map((t) => t.letter)).toEqual(['B']);
  });
});

describe('alignment', () => {
  it('lines up tracks recorded together by clock, and others by their start', () => {
    const { items } = addTracks([], [ride, other, run]);
    const [A, B, C] = items.map((t) => t.id);
    const off = alignOffsets(items, A);
    expect(off[A]).toBe(0);
    expect(off[B]).toBe(0);
    expect(off[C]).toBe(ride.derived.stats.start - run.derived.stats.start);
    const [t0, t1] = axisRange(items, off);
    expect(t0).toBe(ride.derived.stats.start);
    expect(t1).toBeGreaterThanOrEqual(ride.derived.stats.end);
  });

  it('finds the nearest fix by time', () => {
    const t = new Float64Array([0, 1000, 2000, 5000]);
    expect(nearestIndex(t, -5)).toBe(0);
    expect(nearestIndex(t, 1400)).toBe(1);
    expect(nearestIndex(t, 1600)).toBe(2);
    expect(nearestIndex(t, 9000)).toBe(3);
    expect(nearestIndex(new Float64Array(0), 1)).toBe(-1);
  });
});

describe('combined tracks in the list', () => {
  const car = load('stanford-drive-car.nmea'), phone = load('stanford-drive-phone.gpx'), park = load('central-park-loop.nmea');
  const r = combineTracks([car, phone]);
  if (!r.ok) throw new Error(r.reason);
  const combo = r.track;

  it('goes right after the last of its logs, shown, with its logs hidden and every log line on', () => {
    const items = addTracks([], [car, park, phone]).items; // A car, B the park, C phone
    const c = addCombined(items, combo, [id(items, 'A'), id(items, 'C')]);
    expect(id(c.items, 'D')).toBe(c.id);
    expect(c.items.map((x) => x.letter)).toEqual(['A', 'B', 'C', 'D']);
    expect(c.items.map((x) => x.vis)).toEqual([false, true, false, true]);
    expect(c.items[3].logs).toEqual([true, true]);
    expect(c.items[3].sources).toEqual([id(items, 'A'), id(items, 'C')]);
    const three = addTracks([], [phone, car, park]).items;
    const d = addCombined(three, combo, [id(three, 'B'), id(three, 'A')]);
    expect(d.items.map((x) => x.letter)).toEqual(['A', 'B', 'D', 'C']);
  });

  it('is refused when the list is full', () => {
    const full = addTracks([], Array.from({ length: LOAD_LIMIT }, () => park)).items;
    expect(addCombined(full, combo, [full[0].id, full[1].id])).toEqual({ items: full, id: null });
  });

  it('turns single log lines on and off, and removes several tracks at once', () => {
    const two = addTracks([], [car, phone]).items;
    const c = addCombined(two, combo, two.map((x) => x.id));
    const off = setLogShown(c.items, c.id!, 1, false);
    expect(at(off, 'C').logs).toEqual([true, false]);
    expect(setLogShown(off, id(two, 'A'), 0, false)).toEqual(off); // a log's own track has no log lines
    expect(removeTracks(c.items, [id(two, 'A'), c.id!]).map((x) => x.letter)).toEqual(['B']);
  });
});

describe('naming a track', () => {
  const list = () => addTracks([], [ride, other]).items;

  it("goes by its file's name until the user names it", () => {
    const items = list();
    expect(items.map(trackName)).toEqual(['central-park-loop.nmea', 'central-park-loop-vendor.gpx']);
    const named = setName(items, items[1].id, 'Reservoir loop');
    expect(named.map(trackName)).toEqual(['central-park-loop.nmea', 'Reservoir loop']);
    // The file's own name is kept, and the other track is the same object.
    expect(named[1].track.file).toBe('central-park-loop-vendor.gpx');
    expect(named[0]).toBe(items[0]);
  });

  it("drops spaces at either end; a blank name, or the file's own, takes the file's name back", () => {
    const items = list();
    const named = setName(items, items[0].id, '  Reservoir loop  ');
    expect(named[0].customName).toBe('Reservoir loop');
    for (const back of ['', '   ', 'central-park-loop.nmea', ' central-park-loop.nmea ']) {
      const r = setName(named, items[0].id, back);
      expect(trackName(r[0])).toBe('central-park-loop.nmea');
      expect('customName' in r[0]).toBe(false);
    }
  });

  it('leaves a track whose name stays the same as it was', () => {
    const first = list();
    const named = setName(first, first[0].id, 'Reservoir loop');
    expect(setName(named, first[0].id, 'Reservoir loop ')[0]).toBe(named[0]);
    const items = list();
    expect(setName(items, items[0].id, 'central-park-loop.nmea')[0]).toBe(items[0]);
  });

  it('keeps its name when its track is worked out again (a combined track after a trust change)', () => {
    const items = list();
    const named = setName(items, items[0].id, 'Reservoir loop');
    expect(trackName(replaceTrack(named, items[0].id, run)[0])).toBe('Reservoir loop');
  });
});
