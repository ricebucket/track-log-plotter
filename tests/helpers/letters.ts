// Tests name tracks by their letters, as the user sees them on the badges. The app knows each track by an id that no
// other track gets (see TrackItem), so a test turns a letter into the id of the track that shows it now, and an id back
// into its letter to check what it holds.
import * as S from '../../src/state/store';
import type { TrackItem } from '../../src/state/logic';

/** The id of the track that shows `letter` now: in the app's list, unless another list is given. */
export function idOf(letter: string, list: readonly TrackItem[] = S.items.value): string {
  const x = list.find((it) => it.letter === letter);
  if (!x) throw new Error(`No track shows ${letter}`);
  return x.id;
}

/** The ids of the tracks that show these letters now, in the app's list. */
export function idsOf(...letters: string[]): string[] {
  return letters.map((l) => idOf(l));
}

/** The letter the track with this id shows, or null once it has gone (or for no id). */
export function letterOf(id: string | null | undefined, list: readonly TrackItem[] = S.items.value): string | null {
  return list.find((it) => it.id === id)?.letter ?? null;
}

/** The letters the tracks with these ids show, null for any that has gone. */
export function lettersOf(ids: readonly (string | null | undefined)[], list: readonly TrackItem[] = S.items.value): (string | null)[] {
  return ids.map((id) => letterOf(id, list));
}
