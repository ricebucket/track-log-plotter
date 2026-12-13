// What a track's file may hold, where it follows from the track rather than from the format.
import type { LoadedTrack } from '../model/types';
import { isCombined } from '../combine/combine';

/**
 * Whether a track's file holds its speeds. A log's own speeds always go in. A combined track's speed is an average
 * of its sources' speeds, and where a source's file records none, the speed worked out from that source's positions
 * is what goes into the average: so it is written only when every source's file records speed (the user's choice:
 * nothing the app works out goes into a file).
 */
export function holdsSpeed(track: LoadedTrack): boolean {
  return !isCombined(track) || track.combo.sources.every((s) => s.track.derived.speedFromFile);
}

/**
 * Whether a log gave times of day without dates. It is read from January 1, 1970, and so its file is dated: the
 * file's description says the dates aren't the log's.
 */
export function withoutDates(track: LoadedTrack): boolean {
  return track.notes.some((n) => n.kind === 'noDate');
}
