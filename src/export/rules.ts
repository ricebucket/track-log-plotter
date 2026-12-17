// What a track's file may hold, where it follows from the track rather than from the format.
import type { LoadedTrack } from '../model/types';
import { isCombined } from '../combine/combine';

/**
 * Per fix, whether a track's speed there goes into a file (1), or null where every speed does. A log's own speeds
 * always do. A combined track's speed is an average of its sources' speeds, and at a second where a source in that
 * average has no recorded speed, the average holds one the app worked out from that source's positions: nothing the
 * app works out goes into a file (the user's rule), so that point is written without a speed. A source that isn't in
 * the average there (in a gap, or left out) changes nothing.
 */
export function speedsToWrite(track: LoadedTrack): Uint8Array | null {
  return isCombined(track) ? track.combo.speedRecorded : null;
}

/**
 * Whether a log gave times of day without dates. It is read from January 1, 1970, and so its file is dated: the
 * file's description says the dates aren't the log's.
 */
export function withoutDates(track: LoadedTrack): boolean {
  return track.notes.some((n) => n.kind === 'noDate');
}
