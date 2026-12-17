// A log as KML 2.2 with Google's gx extensions, for a KMZ: its fixes as a gx:Track (a time with each position, so
// Google Earth can play it back), each fix's values beside them as gx:SimpleArrayData, its button presses as
// placemarks, the line in the track's badge color. Heights are written above sea level ("absolute"); where a log
// has no height for a stretch, that stretch is a track of its own, drawn on the ground, so no height is made up. A
// log without times becomes a plain line. See docs/EXPORT.md.
import type { Columns, LoadedTrack } from '../model/types';
import { dec, esc, isoUtc } from './format';
import { PIECE } from './gpx';
import { speedsToWrite, withoutDates } from './rules';

/** The per-fix values a KMZ can carry, in the order they're listed. */
export const KML_FIELDS = ['speed', 'course', 'hdop', 'vdop', 'pdop', 'hacc', 'vacc', 'sats', 'fix', 'geoid', 'accel', 'hr', 'steps'] as const;
export type KmlField = (typeof KML_FIELDS)[number];

/** Words the file shows people, in the app's language. */
export interface KmlLabels {
  /** Each field's name, with its unit: "Speed (m/s)". */
  fields: Record<KmlField, string>;
  /** A fix type's name: "GPS", "Corrected"… */
  fix: (q: number) => string;
  /** The folder of button presses. */
  presses: string;
  /** What a file says of a log that gave times of day without dates (GPX files say it too). */
  noDates: string;
}

// Per field: the column it comes from, its KML type, and the decimals written.
const SPEC: Record<KmlField, { col: keyof Columns; type: 'float' | 'int' | 'string'; digits: number }> = {
  speed: { col: 'speed', type: 'float', digits: 3 },
  course: { col: 'course', type: 'float', digits: 2 },
  hdop: { col: 'hdop', type: 'float', digits: 3 },
  vdop: { col: 'vdop', type: 'float', digits: 3 },
  pdop: { col: 'pdop', type: 'float', digits: 3 },
  hacc: { col: 'hacc', type: 'float', digits: 2 },
  vacc: { col: 'vacc', type: 'float', digits: 2 },
  sats: { col: 'sats', type: 'int', digits: 0 },
  fix: { col: 'fixq', type: 'string', digits: 0 },
  geoid: { col: 'geoid', type: 'float', digits: 3 },
  accel: { col: 'accel', type: 'float', digits: 3 },
  hr: { col: 'hr', type: 'float', digits: 1 },
  steps: { col: 'steps', type: 'float', digits: 1 },
};

/** The fields a track has a value for, at any fix. */
export function kmlFields(c: Columns): KmlField[] {
  return KML_FIELDS.filter((k) => {
    const a = c[SPEC[k].col] as ArrayLike<number>;
    for (let i = 0; i < c.n; i++) if (k === 'fix' ? a[i] > 0 : a[i] - a[i] === 0) return true;
    return false;
  });
}

/**
 * The stretches the track is drawn in: a new one where the log starts a segment, and where its heights stop or
 * start. [first, end) fix indices, and whether the stretch has heights.
 */
export function stretches(c: Columns): { from: number; to: number; heights: boolean }[] {
  const out: { from: number; to: number; heights: boolean }[] = [];
  for (let i = 0; i < c.n; i++) {
    const h = c.ele[i] - c.ele[i] === 0;
    const last = out[out.length - 1];
    if (last && !c.seg[i] && last.heights === h) last.to = i + 1;
    else out.push({ from: i, to: i + 1, heights: h });
  }
  return out;
}

/** "#RRGGBB" as KML writes a color: aabbggrr, opaque. */
export function kmlColor(hex: string): string {
  const h = hex.replace('#', '').toLowerCase();
  return `ff${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`;
}

/** The KML text of a track, piece by piece, each with how far it has come (0 to 1). */
export function* kmlText(track: LoadedTrack, name: string, color: string, labels: KmlLabels): Generator<[string, number]> {
  const c = track.cols, n = c.n;
  const timed = !track.timeless;
  // Speed, where a combined track has one to write at any fix (see speedsToWrite).
  const speeds = speedsToWrite(track);
  const fields = timed ? kmlFields(c).filter((k) => k !== 'speed' || !speeds || speeds.includes(1)) : [];
  const parts = stretches(c);
  const title = esc(name);
  let head = '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">\n'
    + `<Document>\n<name>${title}</name>\n<open>1</open>\n${withoutDates(track) ? `<description>${esc(labels.noDates)}</description>\n` : ''}`
    + `<Style id="track"><LineStyle><color>${kmlColor(color)}</color><width>4</width></LineStyle></Style>\n`;
  if (fields.length) {
    head += '<Schema id="perFix" name="perFix">\n';
    for (const k of fields) head += `<gx:SimpleArrayField name="${k}" type="${SPEC[k].type}"><displayName>${esc(labels.fields[k])}</displayName></gx:SimpleArrayField>\n`;
    head += '</Schema>\n';
  }
  // Button presses, after the track (first in Google Earth's list): where they were, and when where the file says.
  let presses = '';
  if (track.flags.length) {
    presses += `<Folder>\n<name>${esc(labels.presses)}</name>\n`;
    for (const f of track.flags) {
      presses += `<Placemark><name>${esc(f.name ?? `#${f.n}`)}</name>${Number.isFinite(f.t) ? `<TimeStamp><when>${isoUtc(f.t)}</when></TimeStamp>` : ''}`
        + `<Point><coordinates>${dec(f.lon, 8)},${dec(f.lat, 8)}</coordinates></Point></Placemark>\n`;
    }
    presses += '</Folder>\n';
  }
  head += `<Placemark>\n<name>${title}</name>\n<styleUrl>#track</styleUrl>\n`;
  const many = parts.length > 1;
  // The pieces' heights are above sea level; with no heights in any piece, all of them lie on the ground, and the
  // whole says so too (it isn't settled which of the two a viewer goes by).
  const whole = parts.some((x) => x.heights) ? 'absolute' : 'clampToGround';
  if (timed) head += many ? `<gx:MultiTrack>\n<altitudeMode>${whole}</altitudeMode>\n<gx:interpolate>0</gx:interpolate>\n` : '';
  else head += many ? '<MultiGeometry>\n' : '';
  yield [head, 0];

  // Each fix is written once for its time, once for its position, and once per field. A piece is gathered as a list
  // of lines and joined once: text added to a bit at a time is several times slower to encode.
  const total = Math.max(1, n * (timed ? 2 + fields.length : 1));
  let done = 0, buf: string[] = [];
  const piece = (): [string, number] => { const text = buf.join(''); buf = []; return [text, done / total]; };
  const { t, lat, lon, ele } = c;
  for (const { from, to, heights } of parts) {
    // A stretch without heights lies on the ground: its height is written as 0 and not used.
    const mode = heights ? 'absolute' : 'clampToGround';
    const z = (i: number) => (heights ? dec(ele[i], 3) : '0');
    if (!timed) {
      if (to - from === 1) {
        buf.push(`<Point><altitudeMode>${mode}</altitudeMode><coordinates>${dec(lon[from], 8)},${dec(lat[from], 8)},${z(from)}</coordinates></Point>\n`);
      } else {
        buf.push(`<LineString>${heights ? '' : '<tessellate>1</tessellate>'}<altitudeMode>${mode}</altitudeMode><coordinates>\n`);
        for (let i = from; i < to; i++) {
          buf.push(`${dec(lon[i], 8)},${dec(lat[i], 8)},${z(i)}\n`);
          if (++done % PIECE === 0) yield piece();
        }
        buf.push('</coordinates></LineString>\n');
      }
      continue;
    }
    buf.push(`<gx:Track>\n<altitudeMode>${mode}</altitudeMode>\n`);
    for (let i = from; i < to; i++) {
      buf.push(`<when>${isoUtc(t[i])}</when>\n`);
      if (++done % PIECE === 0) yield piece();
    }
    for (let i = from; i < to; i++) {
      buf.push(`<gx:coord>${dec(lon[i], 8)} ${dec(lat[i], 8)} ${z(i)}</gx:coord>\n`);
      if (++done % PIECE === 0) yield piece();
    }
    if (fields.length) {
      buf.push('<ExtendedData>\n<SchemaData schemaUrl="#perFix">\n');
      for (const k of fields) {
        const { col, digits } = SPEC[k];
        const a = c[col] as ArrayLike<number>;
        buf.push(`<gx:SimpleArrayData name="${k}">\n`);
        // A value is often the one before it again (satellites, DOPs, the fix type): its text is kept. A fix without
        // the value has an empty one, so each value stays beside its fix.
        let last = NaN, text = '';
        for (let i = from; i < to; i++) {
          // A speed that isn't to be written is no value here: an empty one, beside its fix.
          const v = k === 'speed' && speeds && !speeds[i] ? NaN : a[i];
          if (v !== last) {
            last = v;
            text = k === 'fix' ? (v > 0 ? `<gx:value>${esc(labels.fix(v))}</gx:value>\n` : '<gx:value/>\n')
              : v - v === 0 ? `<gx:value>${k === 'sats' ? Math.round(v) : dec(v, digits)}</gx:value>\n` : '<gx:value/>\n';
          }
          buf.push(text);
          if (++done % PIECE === 0) yield piece();
        }
        buf.push('</gx:SimpleArrayData>\n');
      }
      buf.push('</SchemaData>\n</ExtendedData>\n');
    }
    buf.push('</gx:Track>\n');
  }
  const close = timed ? (many ? '</gx:MultiTrack>\n' : '') : many ? '</MultiGeometry>\n' : '';
  buf.push(`${close}</Placemark>\n${presses}</Document>\n</kml>\n`);
  yield [buf.join(''), 1];
}
