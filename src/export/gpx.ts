// A log as a GPX 1.1 file: its fixes as a track, in the file's order, and its button presses as waypoints. Speed,
// course and heart rate go in Garmin's TrackPointExtension v2, the extension most apps read. Only what the log
// holds is written: nothing worked out by the app (speeds from positions, grades) and nothing for values it lacks.
// See docs/EXPORT.md.
import type { LoadedTrack } from '../model/types';
import { dec, esc, isoUtc } from './format';
import { speedsToWrite } from './rules';

/** Fixes per piece of text: between pieces the page gets a moment, and the progress moves on. */
export const PIECE = 4096;

const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n'
  + '<gpx version="1.1" creator="Track Log Plotter" xmlns="http://www.topografix.com/GPX/1/1"'
  + ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v2"'
  + ' xsi:schemaLocation="http://www.topografix.com/GPX/1/1 https://www.topografix.com/GPX/1/1/gpx.xsd'
  + ' http://www.garmin.com/xmlschemas/TrackPointExtension/v2 https://www8.garmin.com/xmlschemas/TrackPointExtensionv2.xsd">\n';

/**
 * A longitude as GPX 1.1 allows it (from −180 up to, not including, 180): 180° is written as −180°, the same meridian.
 * Decided on the text written, so one a hair under 180° that rounds to it in the decimals kept goes the same way.
 */
const lonText = (lon: number) => { const s = dec(lon, 8); return s === '180' ? '-180' : s; };

/**
 * The GPX text of a track, piece by piece, each with how far it has come (0 to 1). `name` is the name the file
 * gives the track: the name shown in the app. `desc`: what the file says of itself, if anything (that the log gave no
 * dates, see withoutDates).
 */
export function* gpxText(track: LoadedTrack, name: string, desc = ''): Generator<[string, number]> {
  const c = track.cols, n = c.n;
  const title = esc(name);
  const speeds = speedsToWrite(track);
  let head = `${HEAD}<metadata><name>${title}</name>${desc ? `<desc>${esc(desc)}</desc>` : ''}</metadata>\n`;
  // Button presses, before the track as GPX orders them; one the file gave no name is named by its number, as on the map.
  for (const f of track.flags) {
    head += `<wpt lat="${dec(f.lat, 8)}" lon="${lonText(f.lon)}">${Number.isFinite(f.t) ? `<time>${isoUtc(f.t)}</time>` : ''}<name>${esc(f.name ?? `#${f.n}`)}</name></wpt>\n`;
  }
  head += `<trk><name>${title}</name>${track.creator ? `<src>${esc(track.creator)}</src>` : ''}\n<trkseg>\n`;
  yield [head, 0];

  const { t, lat, lon, ele, geoid, fixq, sats, hdop, vdop, pdop, hr, speed, course, seg } = c;
  // A piece is gathered as a list of fixes and joined once: text added to a bit at a time is slower to encode.
  let buf: string[] = [];
  for (let i = 0; i < n; i++) {
    // A new segment where the log starts one.
    if (i > 0 && seg[i]) buf.push('</trkseg>\n<trkseg>\n');
    // In GPX's order: ele, time, geoidheight, fix, sat, hdop, vdop, pdop, extensions.
    let p = `<trkpt lat="${dec(lat[i], 8)}" lon="${lonText(lon[i])}">`;
    // Each value only where the log has one (a finite number: x − x is 0).
    const e = ele[i]; if (e - e === 0) p += `<ele>${dec(e, 3)}</ele>`;
    const ti = t[i]; if (ti === ti) p += `<time>${isoUtc(ti)}</time>`;
    const g = geoid[i]; if (g - g === 0) p += `<geoidheight>${dec(g, 3)}</geoidheight>`;
    // GPX names a corrected fix (dgps); a plain fix it would name 2d or 3d, which the logs don't say.
    if (fixq[i] === 2) p += '<fix>dgps</fix>';
    const s = sats[i]; if (s >= 0 && s < Infinity) p += `<sat>${Math.round(s)}</sat>`;
    const h = hdop[i]; if (h - h === 0) p += `<hdop>${dec(h, 3)}</hdop>`;
    const v = vdop[i]; if (v - v === 0) p += `<vdop>${dec(v, 3)}</vdop>`;
    const pd = pdop[i]; if (pd - pd === 0) p += `<pdop>${dec(pd, 3)}</pdop>`;
    // TrackPointExtension v2 in its order (hr, speed, course), each where its types allow it: a heart rate is a
    // whole number from 1 to 255. A course of 360 (as written, to two decimals) is the same direction as 0, and
    // goes in as 0 (the user's choice: the extension takes 360 as well); one below 0 or over 360 has no place.
    const hv = Math.round(hr[i]), sp = speed[i], co = course[i], cr = Math.round(co * 100);
    const hasHr = hv >= 1 && hv <= 255, hasSp = sp - sp === 0 && (!speeds || speeds[i] === 1), hasCo = co >= 0 && cr <= 36000;
    if (hasHr || hasSp || hasCo) {
      p += '<extensions><gpxtpx:TrackPointExtension>';
      if (hasHr) p += `<gpxtpx:hr>${hv}</gpxtpx:hr>`;
      if (hasSp) p += `<gpxtpx:speed>${dec(sp, 3)}</gpxtpx:speed>`;
      if (hasCo) p += `<gpxtpx:course>${cr === 36000 ? '0' : dec(co, 2)}</gpxtpx:course>`;
      p += '</gpxtpx:TrackPointExtension></extensions>';
    }
    buf.push(`${p}</trkpt>\n`);
    if ((i + 1) % PIECE === 0) { yield [buf.join(''), (i + 1) / n]; buf = []; }
  }
  buf.push('</trkseg>\n</trk>\n</gpx>\n');
  yield [buf.join(''), 1];
}
