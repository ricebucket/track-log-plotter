import type { Columns, Format, LoadedTrack, Note, ParsedTrack, ParseResult } from '../model/types';
import { derive, gapSummary } from '../derive/derive';
import { parseGpx } from './gpx';
import { parseNmea } from './nmea';
import { parseFusion } from './fusion';

/** Largest file the app will read (bytes). */
export const MAX_BYTES = 300 * 1024 * 1024;

const NMEA_LINE = /^\s*\$(GP|GN|GL|GA|GB|BD|GQ|GI)[A-Z]{3},/m;
// Columbus Fusion logs (and an older CSV layout, which the same reader takes): a
// "# Format=" line, or a header that starts with tag,date,time (optionally
// after INDEX) and the position.
const CSV_HEADER = /^\s*(?:index\s*,\s*)?tag\s*,\s*date\s*,\s*time\s*,\s*lat/im;
const CSV_FORMAT = /^\s*#\s*format\s*=/im;

/** Decides the format from the content, falling back to the file extension. */
export function detectFormat(text: string, file: string): Format | null {
  const head = text.slice(0, 4096);
  if (/<gpx[\s>]/.test(head)) return 'gpx';
  if (NMEA_LINE.test(head)) return 'nmea';
  const plain = head.includes('\0') ? head.replace(/\0/g, '') : head;
  if (CSV_HEADER.test(plain) || (CSV_FORMAT.test(plain) && /\blat/i.test(plain))) return 'fusion';
  const ext = file.toLowerCase().split('.').pop() ?? '';
  if (ext === 'gpx' && head.includes('<')) return 'gpx';
  if (['nmea', 'nma', 'log', 'txt'].includes(ext) && head.includes('$')) return 'nmea';
  return null;
}

/**
 * A file's text. A file that starts with a UTF-16 byte-order mark (FF FE or
 * FE FF, as Windows tools may save a log) is decoded as UTF-16. One that
 * starts with an XML declaration naming another encoding, as a GPX file may
 * (<?xml version="1.0" encoding="ISO-8859-1"?>), is decoded as that encoding.
 * Every other file is decoded as UTF-8, as is one whose declared encoding the
 * browser doesn't know: NMEA and CSV logs always are.
 */
export async function readText(file: Blob): Promise<string> {
  const head = new Uint8Array(await file.slice(0, 200).arrayBuffer());
  const utf16 = head[0] === 0xff && head[1] === 0xfe ? 'utf-16le' : head[0] === 0xfe && head[1] === 0xff ? 'utf-16be' : null;
  if (utf16) return new TextDecoder(utf16).decode(await file.arrayBuffer());
  const label = declaredEncoding(head);
  if (label) {
    let decoder: TextDecoder | null = null;
    try { decoder = new TextDecoder(label); } catch (e) { if (!(e instanceof RangeError)) throw e; }
    // UTF-8 reads as any other file; so does UTF-16 without its byte-order mark, which a declaration readable as ASCII can't be in.
    if (decoder && decoder.encoding !== 'utf-8' && !decoder.encoding.startsWith('utf-16')) return decoder.decode(await file.arrayBuffer());
  }
  return file.text();
}

/**
 * The encoding named by an XML declaration at the start of a file's first
 * bytes, or null: without one, or after UTF-8's byte-order mark, which says
 * UTF-8 whatever the declaration says.
 */
function declaredEncoding(head: Uint8Array): string | null {
  if (head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) return null;
  const m = /^[ \t\r\n]*<\?xml[ \t\r\n][^>]*?\bencoding[ \t\r\n]*=[ \t\r\n]*(["'])([A-Za-z][\w.-]*)\1/.exec(String.fromCharCode(...head));
  return m ? m[2] : null;
}

export function parseText(text: string, file: string, sizeBytes = text.length): ParseResult {
  if (sizeBytes > MAX_BYTES) return { ok: false, file, error: 'tooBig' };
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (!src.trim()) return { ok: false, file, error: 'empty' };
  const format = detectFormat(src, file);
  if (!format) return { ok: false, file, error: 'unknownFormat' };
  const parsed = format === 'gpx' ? parseGpx(src) : format === 'fusion' ? parseFusion(src) : parseNmea(src);
  if (parsed.cols.n === 0) return { ok: false, file, error: 'empty' };
  checkPlaceholders(parsed);
  const derived = derive(parsed);
  if (derived.hdopRelative) parsed.notes.push({ kind: 'hdopRelative' });
  // A log without times has no speed but its file's: none can be worked out without them. Nor is there one to
  // tell of where every point has the same time.
  if (!derived.speedFromFile && !parsed.timeless && derived.has.speed) parsed.notes.push(speedNote(parsed.cols));
  const g = gapSummary(parsed.cols, derived.gap);
  if (g.count) parsed.notes.push({ kind: 'gaps', count: g.count, longestS: g.longestS });
  const track: LoadedTrack = { ...parsed, file, sizeBytes, derived };
  return { ok: true, track };
}

/**
 * Why speed is worked out from positions and times for a track (derive()
 * does that for one with speed at fewer than half its fixes): its file gives
 * none, or gives it at only some fixes, in whole percent (at least 1).
 */
function speedNote(c: Columns): Note {
  const sp = c.speed, n = c.n;
  let withSpeed = 0;
  for (let i = 0; i < n; i++) if (sp[i] - sp[i] === 0) withSpeed++; // finite, as derive() counts them
  return withSpeed ? { kind: 'speedPartial', percent: Math.max(1, Math.floor((withSpeed * 100) / n)) } : { kind: 'speedDerived' };
}

/**
 * Values some loggers write when they have none: an elevation that is 0 at
 * every fix (the user's rule: such a log has no heights, however short), and
 * fixes that report 0 satellites (often repeating the previous position). The
 * first is dropped, with a note (and a message); the second is kept, since it
 * says something about the logger, and noted.
 */
export function checkPlaceholders(p: ParsedTrack) {
  const c = p.cols, n = c.n, ele = c.ele, sats = c.sats, lat = c.lat, lon = c.lon;
  let withEle = 0, nonZero = 0;
  for (let i = 0; i < n; i++) { const e = ele[i]; if (e - e === 0) { withEle++; if (e !== 0) nonZero++; } } // e - e === 0: finite
  if (withEle > 0 && nonZero === 0) {
    c.ele.fill(NaN);
    p.fields = p.fields.filter((f) => f !== 'ele');
    p.notes.push({ kind: 'eleZero' });
  }
  let zero = 0, stale = 0;
  for (let i = 0; i < n; i++) {
    if (sats[i] !== 0) continue;
    zero++;
    if (i > 0 && lat[i] === lat[i - 1] && lon[i] === lon[i - 1]) stale++;
  }
  if (zero) p.notes.push({ kind: 'zeroSats', count: zero, stale });
}

/** Typed-array buffers in a result, so the worker can transfer instead of copy. */
export function transferables(r: ParseResult): ArrayBuffer[] {
  if (!r.ok) return [];
  const out = new Set<ArrayBuffer>();
  const add = (o: object) => {
    for (const v of Object.values(o)) if (ArrayBuffer.isView(v)) out.add(v.buffer as ArrayBuffer);
  };
  add(r.track.cols);
  add(r.track.derived);
  if (r.track.motion) add(r.track.motion);
  if (r.track.bridged) out.add(r.track.bridged.buffer as ArrayBuffer);
  return [...out];
}
