// @vitest-environment happy-dom
// The start: the window's title in the language in use, and the sample ride,
// whose logs may fail to arrive (offline, or not found on the server).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { effect } from '@preact/signals';
import { act, fireEvent, render, screen } from '@testing-library/preact';
import { App } from '../../src/ui/App';
import * as S from '../../src/state/store';
import { ROOT, fixture } from '../helpers/fixtures';

const SAMPLE_DIR = join(ROOT, 'public', 'sample');

const NoMap = () => <div data-testid="map" />;

/** Serves the sample logs, except the ones named in `missing` (a 404 page) and `offline` (no answer at all). */
function serve({ missing = [] as string[], offline = [] as string[] } = {}) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const name = String(url).split('/').pop()!;
    if (offline.includes(name)) throw new TypeError('Failed to fetch');
    if (missing.includes(name)) return new Response('<!doctype html><title>Not found</title>', { status: 404 });
    return new Response(fixture(name), { status: 200 });
  }));
}

/**
 * Serves the sample logs from public/sample a piece at a time: each one's body holds back until the test lets `bytes`
 * more of it through, or the rest.
 */
function trickle() {
  const logs = new Map<string, { send: (bytes: number) => void; rest: () => void }>();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const name = String(url).split('/').pop()!;
    const data = readFileSync(join(SAMPLE_DIR, name));
    let at = 0;
    let body!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({ start(c) { body = c; } });
    logs.set(name, {
      send: (bytes) => { body.enqueue(new Uint8Array(data.subarray(at, at + bytes))); at += bytes; },
      rest: () => { body.enqueue(new Uint8Array(data.subarray(at))); body.close(); },
    });
    return new Response(stream, { status: 200 });
  }));
  return logs;
}

beforeEach(() => S.resetForTests());
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('the window title', () => {
  it("is the app's name in the language in use", () => {
    render(<App Map={NoMap} />);
    expect(document.title).toBe('Track Log Plotter');
    act(() => { S.lang.value = 'zh'; });
    expect(document.title).toBe('轨迹绘图器');
    act(() => { S.lang.value = 'en'; });
    expect(document.title).toBe('Track Log Plotter');
  });
});

describe('the sample ride', () => {
  it('opens both sample logs', async () => {
    serve();
    await S.loadSample('/');
    expect(S.items.value.map((x) => x.track.file)).toEqual(S.SAMPLES.map((x) => x.name));
    expect(S.loadErrors.value).toEqual([]);
  });

  it("says a log that wasn't found couldn't be read, rather than reading the error page as a log, and opens the other", async () => {
    serve({ missing: ['roosevelt-island-run.gpx'] });
    render(<App Map={NoMap} />);
    await act(() => S.loadSample('/'));
    expect(S.items.value.map((x) => x.track.file)).toEqual(['central-park-loop.nmea']);
    expect(S.loadErrors.value).toEqual([{ file: 'roosevelt-island-run.gpx', error: 'unreadable' }]);
    expect(screen.getByRole('alert').textContent).toContain('roosevelt-island-run.gpx');
  });

  it("says so when nothing arrives at all, instead of failing silently", async () => {
    serve({ offline: ['central-park-loop.nmea', 'roosevelt-island-run.gpx'] });
    render(<App Map={NoMap} />);
    await act(() => S.loadSample('/'));
    expect(S.items.value).toEqual([]);
    expect(S.loadErrors.value.map((e) => e.error)).toEqual(['unreadable', 'unreadable']);
    expect(screen.getByRole('alert').textContent).toContain('central-park-loop.nmea');
    // And the progress bar goes, giving the drop hint back.
    expect(S.sampleProgress.value).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getByText('Or drop files anywhere on this page')).toBeTruthy();
  });

  it('fills a bar as the sample logs come in: to 90% with their bytes, where it stands while they are read, then goes', async () => {
    const logs = trickle();
    const seen: (number | null)[] = [];
    const stop = effect(() => { seen.push(S.sampleProgress.value); });
    render(<App Map={NoMap} />);
    fireEvent.click(screen.getByRole('button', { name: 'Try the samples' }));
    const bar = () => screen.getByRole('progressbar', { name: 'Loading the samples…' });
    expect(bar().getAttribute('aria-valuenow')).toBe('0');
    await act(async () => { await vi.waitFor(() => expect(logs.size).toBe(2)); });
    const [nmea, gpx] = S.SAMPLES;
    const total = nmea.bytes + gpx.bytes;
    // Half of one log, then all of it.
    const half = Math.floor(nmea.bytes / 2);
    await act(async () => { logs.get(nmea.name)!.send(half); await vi.waitFor(() => expect(S.sampleProgress.value).toBeGreaterThan(0)); });
    expect(S.sampleProgress.value).toBeCloseTo((0.9 * half) / total, 6);
    expect(bar().getAttribute('aria-valuenow')).toBe(String(Math.round((90 * half) / total)));
    await act(async () => { logs.get(nmea.name)!.rest(); await vi.waitFor(() => expect(S.sampleProgress.value).toBeCloseTo((0.9 * nmea.bytes) / total, 6)); });
    // The other: both logs in, the bar stands at 90% while they're read, and goes once they're open.
    await act(async () => { logs.get(gpx.name)!.rest(); await vi.waitFor(() => expect(S.items.value).toHaveLength(2)); });
    stop();
    expect(seen.at(-2)).toBeCloseTo(0.9, 6);
    expect(seen.at(-1)).toBeNull();
    const shown = seen.slice(1, -1) as number[];
    expect(shown[0]).toBe(0);
    expect(shown.every((v, k) => k === 0 || v > shown[k - 1])).toBe(true);
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it("knows each sample log's size, so the bar fills all the way: a server may send them compressed, and give that size", () => {
    expect(S.SAMPLES.map((x) => x.name).sort()).toEqual(readdirSync(SAMPLE_DIR).sort());
    for (const { name, bytes } of S.SAMPLES) expect(bytes, name).toBe(statSync(join(SAMPLE_DIR, name)).size);
  });

  it("leaves the samples out once files of the user's own are opened while the samples are still coming", async () => {
    // A file dropped while the samples came in: when they landed, they took the selection and the map, and cleared the
    // file's notices.
    const logs = trickle();
    render(<App Map={NoMap} />);
    fireEvent.click(screen.getByRole('button', { name: 'Try the samples' }));
    await act(async () => { await vi.waitFor(() => expect(logs.size).toBe(2)); });
    await act(() => S.openFiles([new File([fixture('lower-manhattan-walk.gpx')], 'lower-manhattan-walk.gpx'), new File(['just some notes'], 'notes.txt')]));
    expect(S.items.value.map((x) => x.track.file)).toEqual(['lower-manhattan-walk.gpx']);
    // The map has fitted the walk.
    S.fitOwed.value = false;
    const errors = S.loadErrors.value;
    expect(errors.map((e) => e.file)).toEqual(['notes.txt']);
    await act(async () => {
      for (const l of logs.values()) l.rest();
      await vi.waitFor(() => expect(S.sampleProgress.value).toBeNull());
    });
    expect(S.items.value.map((x) => x.track.file)).toEqual(['lower-manhattan-walk.gpx']);
    expect(S.selected.value?.track.file).toBe('lower-manhattan-walk.gpx');
    expect(S.fitOwed.value).toBe(false);
    expect(S.loadErrors.value).toEqual(errors);
  });

  it("leaves the samples out once files of the user's own are opened while the samples are being read", async () => {
    // They had arrived before the user's file was opened, so the check made then let them through: read after it, they
    // took its selection and the map.
    serve();
    const held: (() => void)[] = [];
    const text = Blob.prototype.text;
    vi.spyOn(Blob.prototype, 'text').mockImplementation(function (this: Blob) {
      const read = () => text.call(this);
      return this instanceof File && S.SAMPLES.some((x) => x.name === this.name) ? new Promise((done) => { held.push(() => done(read())); }) : read();
    });
    const samples = S.loadSample('/');
    await vi.waitFor(() => expect(held).toHaveLength(2));
    await S.openFiles([new File([fixture('lower-manhattan-walk.gpx')], 'lower-manhattan-walk.gpx')]);
    // The map has fitted the walk.
    S.fitOwed.value = false;
    for (const go of held) go();
    await samples;
    expect(S.items.value.map((x) => x.track.file)).toEqual(['lower-manhattan-walk.gpx']);
    expect(S.selected.value?.track.file).toBe('lower-manhattan-walk.gpx');
    expect(S.fitOwed.value).toBe(false);
  });

  it('keeps the notices of files opened while others are still being read, and replaces those of a load before', async () => {
    serve();
    await Promise.all([S.openFiles([new File(['one'], 'one.txt')]), S.openFiles([new File(['two'], 'two.txt')])]);
    expect(S.loadErrors.value.map((e) => e.file).sort()).toEqual(['one.txt', 'two.txt']);
    await S.openFiles([new File(['three'], 'three.txt')]);
    expect(S.loadErrors.value.map((e) => e.file)).toEqual(['three.txt']);
  });

  it('holds the buttons from the first click, so a second click opens nothing twice', async () => {
    serve();
    render(<App Map={NoMap} />);
    const sample = screen.getByRole('button', { name: 'Try the samples' }) as HTMLButtonElement;
    fireEvent.click(sample);
    expect(sample.disabled).toBe(true);
    expect(screen.getByRole('progressbar', { name: 'Loading the samples…' })).toBeTruthy();
    await act(async () => { await vi.waitFor(() => expect(S.items.value).toHaveLength(2)); });
  });
});
