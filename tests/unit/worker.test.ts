// The parsing worker, run here behind a stand-in for its own global: it takes its files one at a time.
import { afterEach, describe, expect, it, vi } from 'vitest';

const T0 = Date.UTC(2026, 5, 14, 13, 5, 0);
const GPX = `<?xml version="1.0"?><gpx version="1.1" creator="Test"><trk><trkseg>${Array.from({ length: 20 }, (_, i) =>
  `<trkpt lat="${(40.78 + i * 0.0001).toFixed(4)}" lon="-73.9650"><time>${new Date(T0 + i * 1000).toISOString()}</time></trkpt>`).join('')}</trkseg></trk></gpx>`;

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

describe('the parsing worker', () => {
  it('asks for a file\'s text only once the file before it has been sent back', async () => {
    // Its handler started reading every file it was sent at once, so the whole text of each file waiting sat in
    // memory together: ten large logs dropped at once could end the worker, and come back "couldn't be read".
    const log: string[] = [];
    const listeners: ((e: { data: unknown }) => void)[] = [];
    vi.stubGlobal('self', {
      addEventListener: (_type: string, fn: (e: { data: unknown }) => void) => { listeners.push(fn); },
      postMessage: (m: { id?: number; res?: { ok: boolean } }) => { if (m.id) log.push(`${m.id} sent back ${m.res?.ok ? 'read' : 'unread'}`); },
    });
    await import('../../src/parse/worker');
    expect(listeners).toHaveLength(1);
    for (const id of [1, 2, 3]) {
      const file = new File([GPX], `walk-${id}.gpx`);
      const text = file.text.bind(file);
      file.text = () => { log.push(`${id} text asked for`); return text(); };
      listeners[0]({ data: { id, file } });
    }
    await vi.waitFor(() => expect(log.filter((l) => l.includes('sent back'))).toHaveLength(3));
    expect(log).toEqual(['1 text asked for', '1 sent back read', '2 text asked for', '2 sent back read', '3 text asked for', '3 sent back read']);
  });
});
