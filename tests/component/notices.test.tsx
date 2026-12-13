// @vitest-environment happy-dom
// Notices about a track that has since gone: they are worked out from the tracks in the list, so Combine's time zone
// notice and the load notice leave with their tracks, and a properties page whose track is gone still has its way back.
import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/preact';
import { App } from '../../src/ui/App';
import * as S from '../../src/state/store';
import { load } from '../helpers/fixtures';
import { idOf } from '../helpers/letters';

const NoMap = () => <div data-testid="map" />;
const bar = () => screen.getByRole('toolbar', { name: 'Act on the selected tracks' });
const rowBox = (letter: string) => screen.getByRole('checkbox', { name: new RegExp(`^Select track ${letter}:`) });
const zoneToast = () => document.querySelector('.toast[data-combo="zone"]') as HTMLElement | null;

/** The car's log and a logger's log with no time zone, ticked and combined: the time zone notice about B. */
function zoneNotice(...more: string[]) {
  S.addLoaded([load('stanford-drive-car.nmea'), load('stanford-drive-logger.csv'), ...more.map(load)]);
  render(<App Map={NoMap} />);
  fireEvent.click(screen.getByRole('button', { name: 'Select' }));
  fireEvent.click(rowBox('A'));
  fireEvent.click(rowBox('B'));
  fireEvent.click(within(bar()).getByRole('button', { name: 'Combine' }));
  // The logs share no time as they are: nothing to combine anyway, and the notice says they share none.
  expect(S.comboNotice.value).toMatchObject({ kind: 'zone', id: idOf('B'), ids: null, none: true });
  expect(zoneToast()!.textContent).toContain('stanford-drive-logger.csv');
}

beforeEach(() => S.resetForTests());

describe("Combine's time zone notice", () => {
  it('goes when its track is removed in select mode', () => {
    zoneNotice('central-park-loop.nmea');
    fireEvent.click(rowBox('A'));
    fireEvent.click(within(bar()).getByRole('button', { name: 'Remove' }));
    fireEvent.click(within(bar()).getByRole('button', { name: 'Remove 1?' }));
    expect(S.items.value.map((x) => x.letter)).toEqual(['A', 'C']);
    expect(S.comboNotice.value).toBeNull();
    expect(zoneToast()).toBeNull();
  });

  it('goes when its track is removed from its card, and stays when another track is', () => {
    zoneNotice('central-park-loop.nmea');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    act(() => S.remove(idOf('C')));
    expect(zoneToast()).not.toBeNull();
    act(() => S.remove(idOf('B')));
    expect(zoneToast()).toBeNull();
    // A new file given the letter B isn't the track the notice was about.
    act(() => S.addLoaded([load('roosevelt-island-run.gpx')]));
    expect(S.items.value.find((x) => x.letter === 'B')?.track.file).toBe('roosevelt-island-run.gpx');
    expect(zoneToast()).toBeNull();
  });

  it('shows only while the track it names is in the list, by its name now, and opens its properties', () => {
    S.addLoaded([load('stanford-drive-car.nmea'), load('roosevelt-island-run.gpx')]);
    render(<App Map={NoMap} />);
    // About a track that has gone (as a notice left behind would be): nothing shows.
    act(() => { S.comboAsk.value = { kind: 'zone', id: 'gone', clock: undefined, ids: null, none: true }; });
    expect(zoneToast()).toBeNull();
    act(() => { S.comboAsk.value = { kind: 'zone', id: idOf('B'), clock: undefined, ids: null, none: true }; });
    act(() => S.renameTrack(idOf('B'), 'Lighthouse run'));
    expect(zoneToast()!.textContent).toContain('Lighthouse run');
    fireEvent.click(within(zoneToast()!).getByRole('button', { name: 'Show properties' }));
    expect(S.page.value).toEqual({ kind: 'details', id: idOf('B') });
  });
});

describe('the load notice', () => {
  const toast = () => document.querySelector('.toast[data-load]') as HTMLElement | null;

  it('gives no count of its own, and the properties page it opens lists each kind of problem', () => {
    // It counted only the problems that lose nothing ("2 problems"), beside a badge that counted all four.
    const damaged = load('damaged.nmea');
    S.addLoaded([damaged]);
    render(<App Map={NoMap} />);
    expect(toast()!.textContent).toContain('damaged.nmea');
    expect(toast()!.textContent!.replace('damaged.nmea', '')).not.toMatch(/\d/);
    fireEvent.click(within(toast()!).getByRole('button', { name: 'Show properties' }));
    const titles = [...document.querySelectorAll('.problem-card strong')].map((x) => x.textContent);
    expect(titles).toHaveLength(damaged.problems.length);
    expect(new Set(titles).size).toBe(new Set(damaged.problems.map((x) => x.kind)).size);
  });

  it("names the load's first file with problems while it is in the list, and stays dismissed for the files it was about", () => {
    const damaged = load('damaged.nmea');
    S.addLoaded([damaged, load('central-park-loop.nmea'), { ...damaged, file: 'damaged-copy.nmea' }]);
    render(<App Map={NoMap} />);
    expect(toast()!.textContent).toContain('damaged.nmea');
    // Removed, the track takes the notice with it: the next file of the load with problems is named instead.
    act(() => S.remove(idOf('A')));
    expect(toast()!.textContent).toContain('damaged-copy.nmea');
    fireEvent.click(within(toast()!).getByRole('button', { name: 'Dismiss' }));
    expect(toast()).toBeNull();
    // A file added to the list since, showing the letter A: the notice was about the tracks that came with the load.
    act(() => S.addLoaded([load('roosevelt-island-run.gpx')]));
    expect(toast()).toBeNull();
  });
});

describe('a properties page whose track is gone', () => {
  it('keeps its Back button, which goes back to the list', () => {
    S.addLoaded([load('central-park-loop.nmea')]);
    render(<App Map={NoMap} />);
    act(() => { S.page.value = { kind: 'details', id: 'Q' }; });
    const back = screen.getByRole('button', { name: 'Back' });
    fireEvent.click(back);
    expect(S.page.value).toEqual({ kind: 'tracks' });
    expect(screen.getByRole('heading', { name: 'Tracks' })).toBeTruthy();
  });
});
