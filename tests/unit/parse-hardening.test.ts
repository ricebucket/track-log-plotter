// Reading files that are odd or hostile without losing them, hanging or
// freezing: the reading workers, the XML scanner and NMEA line breaks. All
// positions are synthetic, in New York City.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { scanXml } from '../../src/parse/xml';
import { parseGpx } from '../../src/parse/gpx';
import { nmeaChecksum, parseNmea } from '../../src/parse/nmea';
import { parseText, readText } from '../../src/parse/index';
import { problemBody, problemTitle } from '../../src/ui/labels';
import { translate } from '../../src/i18n/i18n';
import type { ParseResult } from '../../src/model/types';

const gpxDoc = (body: string) => `<?xml version="1.0"?><gpx version="1.1" creator="Test" xmlns="http://www.topografix.com/GPX/1/1"><trk>${body}</trk></gpx>`;
const trkpt = (i: number) => `<trkpt lat="${(40.78 + i * 0.0001).toFixed(4)}" lon="-73.965"><time>2026-06-14T13:05:0${i}Z</time></trkpt>`;

/** A stand-in for the browser's Worker: it records what it's sent, and a test fires its events. */
class StubWorker {
  static made: StubWorker[] = [];
  posted: unknown[] = [];
  terminated = false;
  private handlers = new Map<string, ((e: unknown) => void)[]>();
  constructor() { StubWorker.made.push(this); }
  addEventListener(type: string, fn: (e: unknown) => void) { this.handlers.set(type, [...(this.handlers.get(type) ?? []), fn]); }
  postMessage(m: unknown) { this.posted.push(m); }
  terminate() { this.terminated = true; }
  fire(type: string, e: unknown = {}) { for (const fn of this.handlers.get(type) ?? []) fn(e); }
}

/** What a promise settles to once the work already queued has run, or 'pending'. */
const settled = <T>(p: Promise<T>) => Promise.race([p, new Promise<'pending'>((r) => setTimeout(() => r('pending'), 20))]);

describe('the reading workers', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

  it('count the files of a worker that fails as unreadable, and read the next file in a fresh worker', async () => {
    StubWorker.made = [];
    vi.stubGlobal('Worker', StubWorker);
    vi.stubGlobal('navigator', { hardwareConcurrency: 2 }); // a pool of one worker
    vi.resetModules();
    const { parseFile } = await import('../../src/parse/client');

    // The worker answers as usual.
    const first = parseFile(new File(['x'], 'first.gpx'));
    const w1 = StubWorker.made[0];
    const answer: ParseResult = { ok: false, file: 'first.gpx', error: 'empty' };
    w1.fire('message', { data: { id: (w1.posted[0] as { id: number }).id, res: answer } });
    expect(await settled(first)).toEqual(answer);

    // It crashes with two files on it: both end, as unreadable, and it is gone.
    const a = parseFile(new File(['x'], 'a.gpx')), b = parseFile(new File(['y'], 'b.nmea'));
    expect(StubWorker.made).toHaveLength(1);
    w1.fire('error');
    expect(await settled(a)).toEqual({ ok: false, file: 'a.gpx', error: 'unreadable' });
    expect(await settled(b)).toEqual({ ok: false, file: 'b.nmea', error: 'unreadable' });
    expect(w1.terminated).toBe(true);

    // The next file goes to a new worker; one whose message can't be read goes the same way.
    const c = parseFile(new File(['z'], 'c.csv'));
    expect(StubWorker.made).toHaveLength(2);
    const w2 = StubWorker.made[1];
    expect(w2.posted.map((m) => (m as { file: File }).file.name)).toEqual(['c.csv']);
    w2.fire('messageerror');
    expect(await settled(c)).toEqual({ ok: false, file: 'c.csv', error: 'unreadable' });
    expect(w2.terminated).toBe(true);
    parseFile(new File(['w'], 'd.gpx'));
    expect(StubWorker.made).toHaveLength(3);
  });

  it('give way to this thread when one fails before its code has loaded: its files, and every file after them, are read here', async () => {
    // As when the worker's code can't load: a page opened before the app was updated, or offline before the first file.
    StubWorker.made = [];
    vi.stubGlobal('Worker', StubWorker);
    vi.stubGlobal('navigator', { hardwareConcurrency: 2 }); // a pool of one worker
    vi.resetModules();
    const { parseFile } = await import('../../src/parse/client');
    const gpx = gpxDoc(`<trkseg>${trkpt(0)}${trkpt(1)}</trkseg>`);
    const a = parseFile(new File([gpx], 'a.gpx')), b = parseFile(new File([NMEA_TEXT], 'b.nmea'));
    expect(StubWorker.made).toHaveLength(1);
    const w = StubWorker.made[0];
    w.fire('error');
    expect(w.terminated).toBe(true);
    const [ra, rb] = await Promise.all([a, b]);
    expect([ra.ok && ra.track.cols.n, rb.ok && rb.track.cols.n]).toEqual([2, 6]);
    // No worker is tried again.
    const c = parseFile(new File([gpx], 'c.gpx'));
    expect(StubWorker.made).toHaveLength(1);
    const rc = await c;
    expect(rc.ok && rc.track.cols.n).toBe(2);
  });

  it('count the file a loaded worker crashes on as unreadable, rather than read it here, where it could freeze the page', async () => {
    // A worker said to have failed "before answering" had its files read again on this thread: one crashing on a file
    // too big for its memory had that file read here, all at once. A worker says when its code has loaded.
    StubWorker.made = [];
    vi.stubGlobal('Worker', StubWorker);
    vi.stubGlobal('navigator', { hardwareConcurrency: 2 }); // a pool of one worker
    vi.resetModules();
    const { parseFile } = await import('../../src/parse/client');
    const big = parseFile(new File(['x'], 'big.nmea'));
    const w = StubWorker.made[0];
    w.fire('message', { data: { ready: true } });
    w.fire('error');
    expect(await settled(big)).toEqual({ ok: false, file: 'big.nmea', error: 'unreadable' });
    // Workers are still used: the next file goes to a new one.
    parseFile(new File(['y'], 'next.gpx'));
    expect(StubWorker.made).toHaveLength(2);
  });

  it('answer "unreadable" when a result can\'t be sent back', async () => {
    const listeners: ((e: { data: unknown }) => Promise<void>)[] = [];
    const posted: [unknown, unknown[]][] = [];
    vi.stubGlobal('self', {
      addEventListener: (_type: string, fn: (e: { data: unknown }) => Promise<void>) => listeners.push(fn),
      // As the browser does when something in the message can't be copied.
      postMessage(m: unknown, transfer: unknown[]) {
        if (transfer.length) throw new DOMException('could not be cloned', 'DataCloneError');
        posted.push([m, transfer]);
      },
    });
    vi.resetModules();
    await import('../../src/parse/worker');
    expect(listeners).toHaveLength(1);
    await listeners[0]({ data: { id: 7, file: new File([gpxDoc(`<trkseg>${trkpt(0)}${trkpt(1)}</trkseg>`)], 'walk.gpx') } });
    expect(posted).toEqual([[{ ready: true }, []], [{ id: 7, res: { ok: false, file: 'walk.gpx', error: 'unreadable' } }, []]]);
  });

  it('read a file saved as UTF-16, either byte order, as the text it holds', async () => {
    const listeners: ((e: { data: unknown }) => Promise<void>)[] = [];
    const posted: { id: number; res: ParseResult }[] = [];
    vi.stubGlobal('self', {
      addEventListener: (_type: string, fn: (e: { data: unknown }) => Promise<void>) => listeners.push(fn),
      postMessage: (m: { id: number; res: ParseResult }) => { if ('res' in m) posted.push(m); },
    });
    vi.resetModules();
    await import('../../src/parse/worker');
    const gpx = gpxDoc(`<trkseg>${trkpt(0)}${trkpt(1)}${trkpt(2)}</trkseg>`);
    await listeners[0]({ data: { id: 1, file: utf16(gpx, 'walk.gpx') } });
    await listeners[0]({ data: { id: 2, file: utf16(NMEA_TEXT, 'walk.nmea', true) } });
    expect(posted.map((m) => (m.res.ok ? m.res.track.cols.n : m.res.error))).toEqual([3, 6]);
    expect(posted.map((m) => m.res.ok && m.res.track.format)).toEqual(['gpx', 'nmea']);
    // The same file in UTF-8 reads the same.
    const plain = parseText(gpx, 'walk.gpx');
    expect(posted[0].res.ok && plain.ok && Array.from(posted[0].res.track.cols.t)).toEqual(plain.ok && Array.from(plain.track.cols.t));
  });

  it('read a UTF-16 file on this thread too, where there are no workers', async () => {
    vi.stubGlobal('Worker', undefined);
    vi.resetModules();
    const { parseFile } = await import('../../src/parse/client');
    const r = await parseFile(utf16(NMEA_TEXT, 'walk.nmea'));
    expect(r.ok && r.track.cols.n).toBe(6);
    const be = await parseFile(utf16(gpxDoc(`<trkseg>${trkpt(0)}${trkpt(1)}</trkseg>`), 'walk.gpx', true));
    expect(be.ok && be.track.cols.n).toBe(2);
  });

  it('count a file the reader fails on as unreadable on this thread too, and read the others', async () => {
    // As a worker does: one file's failure doesn't lose every file opened with it.
    vi.stubGlobal('Worker', undefined);
    vi.doMock('../../src/parse/index', async (importOriginal) => {
      const real = await importOriginal<typeof import('../../src/parse/index')>();
      return { ...real, parseText: (text: string, file: string, size?: number) => { if (file === 'bad.gpx') throw new Error('the reader failed'); return real.parseText(text, file, size); } };
    });
    vi.resetModules();
    try {
      const { parseFile } = await import('../../src/parse/client');
      const gpx = gpxDoc(`<trkseg>${trkpt(0)}${trkpt(1)}</trkseg>`);
      const results = await Promise.all([parseFile(new File([gpx], 'walk.gpx')), parseFile(new File([gpx], 'bad.gpx'))]);
      expect(results[0].ok && results[0].track.cols.n).toBe(2);
      expect(results[1]).toEqual({ ok: false, file: 'bad.gpx', error: 'unreadable' });
    } finally {
      vi.doUnmock('../../src/parse/index');
    }
  });
});

/** A text saved as UTF-16 with its byte-order mark: little-endian (FF FE) or big-endian (FE FF). */
function utf16(text: string, name: string, bigEndian = false): File {
  const bytes = new Uint8Array(2 + text.length * 2);
  bytes[0] = bigEndian ? 0xfe : 0xff;
  bytes[1] = bigEndian ? 0xff : 0xfe;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i), lo = c & 0xff, hi = c >> 8;
    bytes[2 + 2 * i] = bigEndian ? hi : lo;
    bytes[3 + 2 * i] = bigEndian ? lo : hi;
  }
  return new File([bytes], name);
}

describe('the text of a file', () => {
  const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
  /** A GPX walk in Central Park whose XML declaration names `encoding` (none if null), its track named by `name`, bytes in that encoding. */
  const walk = (encoding: string | null, name: number[], before: number[] = []) => {
    const decl = encoding === null ? '<?xml version="1.0"?>' : `<?xml version="1.0" encoding="${encoding}"?>`;
    const head = `${decl}\n<gpx version="1.1" creator="Test" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>`;
    return new File([new Uint8Array([...before, ...ascii(head), ...name, ...ascii(`</name><trkseg>${trkpt(0)}${trkpt(1)}</trkseg></trk></gpx>`)])], 'walk.gpx');
  };
  const nameOf = async (f: File) => {
    const r = parseText(await readText(f), f.name, f.size);
    if (!r.ok) throw new Error(r.error);
    expect(r.track.cols.n).toBe(2);
    return r.track.name;
  };
  // 中央公园 (Central Park) in GB2312.
  const GB = [0xd6, 0xd0, 0xd1, 0xeb, 0xb9, 0xab, 0xd4, 0xb0];

  it('decodes a GPX file in the encoding its XML declaration names', async () => {
    // Each character of "Café Bäckerei" is one byte in ISO-8859-1 (é E9, ä E4), which isn't UTF-8. (windows-1252
    // and gbk are other names for the same two decoders.)
    expect(await nameOf(walk('ISO-8859-1', ascii('Café Bäckerei')))).toBe('Café Bäckerei');
    expect(await nameOf(walk('GB2312', GB))).toBe('中央公园');
  });

  it('decodes as UTF-8 any other file, and one declaring UTF-8, UTF-16 without its mark, or an encoding the browser doesn\'t know', async () => {
    const utf8 = Array.from(new TextEncoder().encode('Café 中央公园'));
    for (const enc of [null, 'UTF-8', 'utf8', 'UTF-16', 'x-no-such-encoding']) expect(await nameOf(walk(enc, utf8)), String(enc)).toBe('Café 中央公园');
    // UTF-8's byte-order mark says UTF-8, whatever the declaration says.
    expect(await nameOf(walk('ISO-8859-1', utf8, [0xef, 0xbb, 0xbf]))).toBe('Café 中央公园');
    // An NMEA log is never decoded as anything else.
    const nmea = `${s('GPTXT,01,01,02,Café')}\r\n${NMEA_TEXT}`;
    expect(await readText(new File([new TextEncoder().encode(nmea)], 'walk.nmea'))).toBe(nmea);
  });
});

/** The scanner's events, as short strings. */
function events(src: string) {
  const out: string[] = [];
  const r = scanXml(src, {
    open: (n, a, line) => out.push(`<${n}${[...a].map(([k, v]) => ` ${k}=${v}`).join('')}@${line}`),
    close: (n) => out.push(`</${n}`),
    text: (t) => out.push(`"${t}"`),
  });
  return { out, r };
}

describe('the XML scanner', () => {
  it('reads the attributes of a tag in one pass, however long a name without a value runs', () => {
    // How quickly with a name of 200,000 characters (trying the name again from each of its characters took about
    // 20 s): tests/unit/performance.test.ts.
    const { out } = events(`<gpx><trkpt ${'a'.repeat(20)}=x b="1"></trkpt></gpx>`);
    expect(out).toEqual(['<gpx@1', '<trkpt b=1@1', '</trkpt', '</gpx']);
  });

  it('reads the usual attributes as before', () => {
    const { out } = events('<trkpt lat="40.7812" lon=\'-73.9665\' gpxtpx:a = "1" b="x &amp; y"c="2" d="say \'hi\'" e=\'"q"\' t="1 > 0"/>');
    expect(out).toEqual(['<trkpt lat=40.7812 lon=-73.9665 a=1 b=x & y c=2 d=say \'hi\' e="q" t=1 > 0@1', '</trkpt']);
    expect(events('<gpx\n  version="1.1"\tcreator="Test"\r\n  xmlns:x="urn:test">').out).toEqual(['<gpx version=1.1 creator=Test x=urn:test@1']);
  });

  it('reads a "<" that can\'t start a tag as text', () => {
    expect(events('<a>x <5 y, 1<2, a <= b, < c</a>').out).toEqual(['<a@1', '"x "', '"<"', '"5 y, 1"', '"<"', '"2, a "', '"<"', '"= b, "', '"<"', '" c"', '</a']);
    // A "<" before a name, "/", "!" or "?" still starts markup, and one at the very end is a cut-off tag.
    expect(events('<a><_b/><:c/><é/></a>').out).toEqual(['<a@1', '<_b@1', '</_b', '<c@1', '</c', '<é@1', '</é', '</a']);
    expect(events('<a>x <').r).toEqual({ complete: false, wellFormed: true, line: 1 });
  });

  it('keeps reading a GPX file past a name with a "<" in it', () => {
    const p = parseGpx(gpxDoc(`<name>Pace <5 min/km</name><trkseg>${trkpt(0)}${trkpt(1)}${trkpt(2)}</trkseg>`));
    expect(p.name).toBe('Pace <5 min/km');
    expect(p.cols.n).toBe(3);
    expect(p.problems).toEqual([]);
  });
});

const s = (body: string) => `$${body}*${nmeaChecksum(body)}`;
const hms = (i: number) => `1305${String(i).padStart(2, '0')}.00`;
const lat = (i: number) => `4046.${String(8572 + i * 30).padStart(5, '0')}`;
const rmc = (i: number) => s(`GNRMC,${hms(i)},A,${lat(i)},N,07358.87242,W,1.0,45.0,140626,,,A,V`);
const gga = (i: number) => s(`GNGGA,${hms(i)},${lat(i)},N,07358.87242,W,1,09,0.9,25.4,M,-32.6,M,,`);
/** Six seconds of RMC and GGA, one sentence a line. */
const SENTENCES = Array.from({ length: 6 }, (_, i) => [rmc(i), gga(i)]).flat();
/** What a reading says about its fixes. */
const fixes = (text: string) => {
  const c = parseNmea(text).cols;
  return [c.t, c.lat, c.lon, c.ele, c.sats, c.hdop, c.speed, c.course].map((a) => Array.from(a));
};
/** The six seconds as a file, with CRLF line breaks. */
const NMEA_TEXT = SENTENCES.join('\r\n') + '\r\n';

describe('NMEA line breaks', () => {
  it('end a line at CR, LF or CRLF, so files with any of them read alike and without problems', () => {
    const lf = parseNmea(SENTENCES.join('\n') + '\n');
    expect(lf.cols.n).toBe(6);
    for (const br of ['\r', '\n\r', '\r\r\n', '\r\n']) {
      const text = SENTENCES.join(br) + br;
      expect(parseNmea(text).problems, JSON.stringify(br)).toEqual([]);
      expect(fixes(text), JSON.stringify(br)).toEqual(fixes(SENTENCES.join('\n') + '\n'));
    }
    // CR alone numbers the lines as LF does; LF CR and CR CR LF end an empty line after each one.
    expect(Array.from(parseNmea(SENTENCES.join('\r') + '\r').cols.line)).toEqual(Array.from(lf.cols.line));
    expect(Array.from(parseNmea(SENTENCES.join('\n\r') + '\n\r').cols.line)).toEqual([1, 5, 9, 13, 17, 21]);
    // A sentence with no checksum and no line break after it is cut off, unless a CR ends it.
    const plain = '$GPRMC,130500.00,A,4046.08572,N,07358.87242,W,1.0,10.0,140626,,,A';
    expect(parseNmea(`${plain}\r${plain.replace('130500', '130501')}\r`).problems).toEqual([]);
  });

  it('read CRLF and LF files as before, line numbers included', () => {
    for (const br of ['\n', '\r\n']) {
      const p = parseNmea(SENTENCES.join(br) + br);
      expect(Array.from(p.cols.line)).toEqual([1, 3, 5, 7, 9, 11]);
      expect(Array.from(p.cols.lineEnd)).toEqual([2, 4, 6, 8, 10, 12]);
      expect(p.lines).toBe(12);
      expect(p.problems).toEqual([]);
      // A cut-off last line counts its own characters, not the line break before it.
      const cut = parseNmea(SENTENCES.slice(0, 4).join(br) + br + SENTENCES[4].slice(0, 30));
      expect(cut.problems).toEqual([{ kind: 'truncated', line: 5, chars: 30, kept: 2 }]);
      expect(cut.cols.n).toBe(2);
    }
  });

  it('take lines indented with spaces or tabs, and say nothing of printable text before a sentence', () => {
    for (const indent of ['  ', '\t', ' \t ']) {
      const text = SENTENCES.map((l) => indent + l).join('\n') + '\n';
      expect(parseNmea(text).problems, JSON.stringify(indent)).toEqual([]);
      expect(fixes(text)).toEqual(fixes(SENTENCES.join('\n') + '\n'));
    }
    // Text before the $ changes no sentence: it was reported as stray bytes, though nothing was taken out.
    const junk = SENTENCES.map((l, i) => (i === 3 ? `x ${l}` : l)).join('\n') + '\n';
    expect(parseNmea(junk).problems).toEqual([]);
    expect(fixes(junk)).toEqual(fixes(SENTENCES.join('\n') + '\n'));
  });

  it('are each looked for once, not again from every line', () => {
    // Blank lines between two sentences: a search for the next CR (or LF) from every line start would read the rest of
    // the file each time. The file has no CR; has one, at its very end; or has no LF. How quickly, with 200,000 of them
    // (8 MB, seconds of work for such a search): tests/unit/performance.test.ts.
    const blank = (br: string) => `${' '.repeat(40)}${br}`.repeat(100);
    for (const text of [rmc(0) + '\n' + blank('\n') + rmc(1) + '\n', rmc(0) + '\n' + blank('\n') + rmc(1) + '\n\r', rmc(0) + '\r' + blank('\r') + rmc(1) + '\r']) {
      const p = parseNmea(text);
      expect(p.cols.n).toBe(2);
      expect(p.problems).toEqual([]);
    }
  });
});

describe('NMEA fixes without a usable position', () => {
  it('leave out a fix off the Earth, and one at 0, 0 far from the track, counting each', () => {
    const zero = s('GNRMC,130500.00,A,0000.00000,N,00000.00000,E,1.0,45.0,140626,,,A,V');
    const north = s('GNRMC,130501.00,A,9530.00000,N,07358.87242,W,1.0,45.0,140626,,,A,V');
    const p = parseNmea([zero, north, rmc(2), ''].join('\n'));
    expect(p.cols.n).toBe(1);
    expect(p.notes.filter((n) => n.kind === 'badPosition' || n.kind === 'nullIsland')).toEqual([{ kind: 'badPosition', count: 1 }, { kind: 'nullIsland', count: 1 }]);
  });
});

describe('NMEA stray bytes', () => {
  const clean = SENTENCES.join('\n') + '\n';
  /** The file with `stray` put into line 7 (the RMC of the fourth second) at `at`. */
  const withStray = (at: number, stray: string) => SENTENCES.map((l, i) => (i === 6 ? l.slice(0, at) + stray + l.slice(at) : l)).join('\n') + '\n';

  it('take a stray byte out wherever it is, and count its line as garbage', () => {
    // A byte that can never be in NMEA, in the sentence's name, a field, the checksum or after it: the line
    // is read without it. Inside a sentence, a tab or another kind of space is one too.
    const line = SENTENCES[6], star = line.lastIndexOf('*');
    for (const at of [1, 9, star - 1, star + 1, star + 2]) {
      for (const stray of ['\u0000', '\u007f', '\u00ff', '\u0085', '\t', '\u00a0', '\u2028', '\ud83d\ude00']) {
        const where = `${JSON.stringify(stray)} at ${at}`;
        expect(parseNmea(withStray(at, stray)).problems, where).toEqual([{ kind: 'garbage', count: 1, line: 7 }]);
        expect(fixes(withStray(at, stray)), where).toEqual(fixes(clean));
      }
    }
    // Before the $, any byte but space; after the checksum, any byte but a plain space, a tab too, as the
    // reader has always read them.
    const outside: [number, string[]][] = [[0, ['\u0000', '\u007f', '\u00ff', '\u0085']], [line.length, ['\u0000', '\u007f', '\u00ff', '\u0085', '\t', '\u00a0']]];
    for (const [at, strays] of outside) {
      for (const stray of strays) {
        const where = `${JSON.stringify(stray)} at ${at}`;
        expect(parseNmea(withStray(at, stray)).problems, where).toEqual([{ kind: 'garbage', count: 1, line: 7 }]);
        expect(fixes(withStray(at, stray)), where).toEqual(fixes(clean));
      }
    }
  });

  it('take a stray byte out of sentences glued together, and read the lines around them as they are', () => {
    for (const glue of ['\u0000', ' \u00ff ', '\t']) {
      const lines = [...SENTENCES.slice(0, 6), SENTENCES[6] + glue + SENTENCES[7], ...SENTENCES.slice(8)];
      const p = parseNmea(lines.join('\n') + '\n');
      expect(p.problems, JSON.stringify(glue)).toEqual([{ kind: 'glued', count: 1, line: 7 }, { kind: 'garbage', count: 1, line: 7 }]);
      expect(fixes(lines.join('\n') + '\n')).toEqual(fixes(clean));
      expect(Array.from(p.cols.line)).toEqual([1, 3, 5, 7, 8, 10]);
    }
  });
});

describe('NMEA lines without a sentence', () => {
  const clean = SENTENCES.join('\n') + '\n';
  /** An AIS message: a sentence that starts with "!", not "$" (here without a payload, so it holds no position). */
  const ais = `!AIVDM,1,1,,A,,0*${nmeaChecksum('AIVDM,1,1,,A,,0')}`;

  it('are told apart from stray bytes, and printable text before a sentence goes unmentioned', () => {
    // A serial capture's time before every sentence, an AIS message and a note (no $ on either), and one stray
    // byte, in the RMC on line 11. Before, all 14 lines counted as lines with stray bytes.
    const stamped = SENTENCES.map((l, i) => `2026-06-14 13:05:${String(i).padStart(2, '0')}.120 ${i === 8 ? l.slice(0, 20) + '\u0000' + l.slice(20) : l}`);
    const text = [...stamped.slice(0, 4), ais, ...stamped.slice(4, 8), 'Logging started', ...stamped.slice(8)].join('\n') + '\n';
    expect(parseNmea(text).problems).toEqual([{ kind: 'garbage', count: 1, line: 11 }, { kind: 'noSentence', count: 2, line: 5 }]);
    expect(fixes(text)).toEqual(fixes(clean));
    // A run of NULs (a file padded out past its end) has no $ either.
    expect(parseNmea(clean + '\u0000'.repeat(64)).problems).toEqual([{ kind: 'noSentence', count: 1, line: 13 }]);
  });

  it('are counted in words that say what happened, in both languages', () => {
    expect(problemTitle({ kind: 'noSentence', count: 1, line: 5 })).toMatch(/^1 line\b/);
    expect(problemTitle({ kind: 'noSentence', count: 2, line: 5 })).toMatch(/^2 lines\b/);
    const zhTitle = translate('zh', 'problem.noSentence.title', { n: 2 });
    expect(zhTitle).toMatch(/^2 /);
    expect(zhTitle).not.toBe(translate('en', 'problem.noSentence.title', { n: 2 }));
    // Each language says where, and what the skipped lines lack, without naming the file type (the app never says
    // which files it reads).
    const en = problemBody({ kind: 'noSentence', count: 2, line: 5 }), zh = translate('zh', 'problem.noSentence.body', { n: 2, line: 5 });
    expect(en).toContain('line 5');
    expect(zh).not.toBe(en);
    for (const body of [en, zh]) {
      expect(body).toContain('5');
      expect(body).toContain('$');
      expect(body).not.toMatch(/NMEA/i);
    }
  });

  it('leave a checksum failure behind printable text told as one: the text no longer hides it', () => {
    const text = SENTENCES.map((l, i) => (i === 6 ? `13:05:03 ${l.replace(/\*..$/, '*00')}` : l)).join('\n') + '\n';
    expect(parseNmea(text).problems).toEqual([{ kind: 'checksum', count: 1, line: 7 }]);
  });
});

describe('NMEA fix quality', () => {
  /** One second: RMC with a mode letter and GGA with a fix quality ('' for none). */
  const second = (i: number, q: number | '', mode: string) => [
    s(`GNRMC,${hms(i)},A,${lat(i)},N,07358.87242,W,1.0,45.0,140626,,,${mode},V`),
    s(`GNGGA,${hms(i)},${lat(i)},N,07358.87242,W,${q},09,0.9,25.4,M,-32.6,M,,`),
  ];
  const quality = (...seconds: string[][]) => Array.from(parseNmea(seconds.flat().join('\n') + '\n').cols.fixq);

  it('labels estimated, hand-entered and simulated positions as the file does, not as GPS fixes', () => {
    // GGA quality 6 (estimated, dead reckoning), 7 (entered by hand) and 8 (simulated): fix types 3, 4 and 5; 1 is a
    // GPS fix. They were of unknown quality (0); the file says what they are.
    expect(quality(second(0, 6, 'A'), second(1, 7, 'A'), second(2, 8, 'A'), second(3, 1, 'A'))).toEqual([3, 4, 5, 1]);
    // The RMC modes E, M and S say the same.
    expect(quality(second(0, '', 'E'), second(1, '', 'M'), second(2, '', 'S'), second(3, '', 'A'))).toEqual([3, 4, 5, 1]);
    // Whichever of the two sentences says so (GGA first).
    expect(quality(second(0, 1, 'E'), second(1, 2, 'S'), second(2, 2, 'D'))).toEqual([3, 5, 2]);
    // They are positions all the same: kept, with their own fix type to color by.
    const p = parseNmea(second(0, 6, 'E').join('\n') + '\n');
    expect(p.cols.n).toBe(1);
    expect(p.fields).toContain('fix');
  });
});
