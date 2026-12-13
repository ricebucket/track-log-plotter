// A log's fixes stay in the file's order, even fixes earlier than the one before them (the user's rule: raw data is
// kept as it is). The map draws them in that order; anything that goes by time (the timeline, the cursor, the fix
// card, combining) sees them through timeView, in time order.
import type { Columns, Derived, LoadedTrack } from '../model/types';
import { gapThreshold } from '../derive/derive';
import { nearestIndex } from '../derive/geo';

const views = new WeakMap<LoadedTrack, LoadedTrack>();

/**
 * A track as the timeline sees it: every per-fix column in time order, and its
 * gaps worked out in that order. A track whose times already run in order (or
 * that has none) is itself.
 */
export function timeView<T extends LoadedTrack>(track: T): T {
  const order = track.derived?.order;
  if (!order) return track;
  const hit = views.get(track);
  if (hit) return hit as T;
  const n = order.length;
  const perm = <A extends ArrayLike<number>>(a: A): A => {
    if (!ArrayBuffer.isView(a) || a.length !== n) return a;
    const b = new (a.constructor as new (len: number) => A & { [k: number]: number })(n);
    for (let k = 0; k < n; k++) b[k] = a[order[k]];
    return b;
  };
  const cols = { n } as Columns;
  for (const [k, v] of Object.entries(track.cols)) if (k !== 'n') (cols as unknown as Record<string, unknown>)[k] = perm(v as Float64Array);
  const d = track.derived;
  // A step across repeats dropped when the file was read isn't a gap, here as in the file's order (see derive): the
  // mark goes with its fix.
  const bridged = track.bridged ? perm(track.bridged) : undefined;
  const gap = new Uint8Array(n), gapS = gapThreshold(d.stats.intervalS);
  for (let k = 1; k < n; k++) if (cols.seg[k] || ((cols.t[k] - cols.t[k - 1]) / 1000 > gapS && !(bridged && bridged[k]))) gap[k] = 1;
  const derived: Derived = { ...d, dist: perm(d.dist), kmh: perm(d.kmh), grade: perm(d.grade), gap, accuracy: perm(d.accuracy), order: null };
  const view = { ...track, cols, derived, ...(bridged ? { bridged } : {}), ...(track.eleBreak ? { eleBreak: perm(track.eleBreak) } : {}) };
  views.set(track, view);
  return view as T;
}

/** Whether a moment (the track's own clock) falls within its times, give or take `slackMs`; never for a log without times. */
export function withinTimes(track: LoadedTrack, t: number, slackMs: number): boolean {
  const st = track.derived.stats;
  return track.cols.n > 0 && !track.timeless && t >= st.start - slackMs && t <= st.end + slackMs;
}

/** The index, in the file's order, of the fix nearest a moment (the track's own clock); -1 for a log without times. */
export function nearestFix(track: LoadedTrack, t: number): number {
  if (track.timeless || track.cols.n === 0) return -1;
  const order = track.derived?.order;
  if (!order) return nearestIndex(track.cols.t, t);
  return order[nearestIndex(timeView(track).cols.t, t)];
}
