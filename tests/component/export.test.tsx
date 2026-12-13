// @vitest-environment happy-dom
// Export in the selected track's card: a menu of the formats the track can be saved as, each with its file's name;
// the file handed to the browser to save; and, for a file that takes a while, a notice with its progress and Cancel.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/preact';
import { App } from '../../src/ui/App';
import * as S from '../../src/state/store';
import { cancelExport, startExport } from '../../src/ui/Export';
import { PIECE } from '../../src/export/gpx';
import type { LoadedTrack } from '../../src/model/types';
import { load } from '../helpers/fixtures';
import { loop } from '../helpers/walks';
import { idOf } from '../helpers/letters';

const NoMap = () => <div data-testid="map" />;
const exportBtn = () => screen.getByRole('button', { name: 'Export' });
const menu = () => screen.queryByRole('menu', { name: 'Export as' });
const saved: { name: string; blob: Blob }[] = [];

beforeEach(() => {
  S.resetForTests();
  saved.length = 0;
  // The file the browser is handed: its name, and the file itself.
  const blobs = new Map<string, Blob>();
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { const url = `blob:${blobs.size}`; blobs.set(url, b as Blob); return url; });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { saved.push({ name: this.download, blob: blobs.get(this.getAttribute('href')!)! }); });
});
afterEach(() => vi.restoreAllMocks());

describe('the Export menu', () => {
  it('offers GPX and KMZ for a log that isn\'t GPX, each with the file it saves', () => {
    S.addLoaded([load('central-park-loop.nmea')]);
    render(<App Map={NoMap} />);
    expect(exportBtn().getAttribute('aria-haspopup')).toBe('menu');
    fireEvent.click(exportBtn());
    expect(exportBtn().getAttribute('aria-expanded')).toBe('true');
    const items = within(menu()!).getAllByRole('menuitem').map((x) => x.textContent!);
    expect(items).toEqual(expect.arrayContaining([expect.stringContaining('central-park-loop converted.gpx'), expect.stringContaining('central-park-loop converted.kmz')]));
  });

  it('offers only KMZ for a GPX log, and names a renamed log\'s file after its file', () => {
    S.addLoaded([load('roosevelt-island-run.gpx')]);
    render(<App Map={NoMap} />);
    act(() => S.renameTrack(idOf('A'), 'Island run'));
    fireEvent.click(exportBtn());
    const items = within(menu()!).getAllByRole('menuitem').map((x) => x.textContent!);
    expect(items).toContainEqual(expect.stringContaining('roosevelt-island-run converted.kmz'));
    expect(items.filter((x) => x.endsWith('.gpx'))).toEqual([]);
  });

  it('takes the keyboard: the first format in focus, the arrows between them, Escape back to Export', async () => {
    S.addLoaded([load('central-park-loop.nmea')]);
    render(<App Map={NoMap} />);
    exportBtn().focus();
    fireEvent.click(exportBtn());
    const [gpx, kmz] = within(menu()!).getAllByRole('menuitem');
    await vi.waitFor(() => expect(document.activeElement).toBe(gpx));
    fireEvent.keyDown(gpx, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(kmz);
    fireEvent.keyDown(kmz, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(gpx);
    fireEvent.keyDown(gpx, { key: 'Escape' });
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(exportBtn());
  });

  it('hands the file to the browser to save, under its name, and closes', async () => {
    S.addLoaded([load('central-park-loop.nmea')]);
    render(<App Map={NoMap} />);
    fireEvent.click(exportBtn());
    fireEvent.click(within(menu()!).getAllByRole('menuitem')[0]);
    expect(menu()).toBeNull();
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0].name).toBe('central-park-loop converted.gpx');
    expect(saved[0].blob.type).toBe('application/gpx+xml');
    expect((await saved[0].blob.text()).startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1"')).toBe(true);
    // A quick file shows no notice.
    expect(S.exportJob.value).toBeNull();
    expect(document.querySelector('.export-toast')).toBeNull();
  });
});

describe('a file that takes a while', () => {
  /** A loop long enough for the file to be made in several pieces. */
  const long = (): LoadedTrack => loop(3 * PIECE);
  const item = (track: LoadedTrack) => { S.addLoaded([track]); return S.items.value[0]; };

  it('shows its progress once it has taken half a second, then goes once the file is saved', async () => {
    const one = item(long());
    render(<App Map={NoMap} />);
    // Each look at the clock is 120 ms on.
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 120));
    const seen: (typeof S.exportJob.value)[] = [];
    const stop = S.exportJob.subscribe((j) => seen.push(j));
    await act(() => startExport(one, 'gpx'));
    stop();
    const shown = seen.filter((j) => j?.shown);
    expect(seen.find((j) => j && !j.shown)).toBeTruthy();
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.every((j) => j!.done > 0 && j!.done <= 1)).toBe(true);
    expect(saved.map((s) => s.name)).toEqual(['loop-1 converted.gpx']);
    expect(S.exportJob.value).toBeNull();
  });

  it('draws the notice with its progress, and Cancel stops the file being made', async () => {
    const one = item(long());
    render(<App Map={NoMap} />);
    act(() => { S.exportJob.value = { file: 'loop converted.kmz', done: 0.4, shown: true }; });
    const toast = document.querySelector('.export-toast') as HTMLElement;
    expect(toast.getAttribute('role')).toBe('status');
    expect(toast.textContent).toContain('loop converted.kmz');
    expect(within(toast).getByRole('progressbar').getAttribute('aria-valuenow')).toBe('40');
    act(() => { S.exportJob.value = null; });
    // Cancelled while it's being made: nothing is saved and the notice goes.
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 120));
    const making = startExport(one, 'kmz');
    cancelExport();
    await act(() => making);
    expect(saved).toEqual([]);
    expect(S.exportJob.value).toBeNull();
  });

  it('makes a second file asked for while the first is being made, once that one is done', async () => {
    // The second was dropped without a word: its menu closed, and nothing was saved.
    const one = item(long());
    render(<App Map={NoMap} />);
    await act(async () => { await Promise.all([startExport(one, 'gpx'), startExport(one, 'kmz')]); });
    expect(saved.map((s) => s.name)).toEqual(['loop-1 converted.gpx', 'loop-1 converted.kmz']);
    expect(S.exportJob.value).toBeNull();
  });

  it('saves nothing when Cancel comes just as the file is finished', async () => {
    // The file was only stopped between its pieces: cancelled during the last one, its notice went and the file was
    // saved all the same.
    const one = item(long());
    render(<App Map={NoMap} />);
    const stop = S.exportJob.subscribe((j) => { if (j?.done === 1) cancelExport(); });
    await act(() => startExport(one, 'gpx'));
    stop();
    expect(saved).toEqual([]);
    expect(S.exportJob.value).toBeNull();
  });

  it('says so when the file couldn\'t be made', async () => {
    const one = item(load('central-park-loop.nmea'));
    render(<App Map={NoMap} />);
    // A track whose positions can't be read stands for any failure while the file is made.
    const broken = { ...one, track: { ...one.track, cols: { ...one.track.cols, lat: undefined as unknown as Float64Array } } };
    // The notice can't say why: the reason goes to the console, for whoever looks into it (it was thrown away).
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    await act(() => startExport(broken, 'gpx'));
    expect(logged).toHaveBeenCalled();
    const toast = screen.getByRole('alert');
    expect(toast.textContent).toContain('central-park-loop converted.gpx');
    fireEvent.click(within(toast).getByRole('button', { name: 'Dismiss' }));
    expect(S.exportJob.value).toBeNull();
    expect(saved).toEqual([]);
  });
});
