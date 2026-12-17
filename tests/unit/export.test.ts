// Exporting a track: GPX 1.1 with Garmin's TrackPointExtension v2, and KMZ (KML 2.2 with gx:Track) in a ZIP. The
// GPX files are read back by the app's own reader; the KMZ files are unzipped and checked part by part.
import { describe, expect, it } from 'vitest';
import { crc32 as nodeCrc32, inflateRawSync } from 'node:zlib';
import { parseText } from '../../src/parse/index';
import { nmeaChecksum } from '../../src/parse/nmea';
import { dec, esc, isoUtc } from '../../src/export/format';
import { gpxText } from '../../src/export/gpx';
import { kmlColor, kmlFields, stretches, type KmlLabels } from '../../src/export/kml';
import { buildExport, exportKinds, exportName } from '../../src/export/index';
import { crc32 } from '../../src/export/zip';
import { combineTracks, Use, type ComboTrack } from '../../src/combine/combine';
import { derive } from '../../src/derive/derive';
import type { LoadedTrack } from '../../src/model/types';
import { load } from '../helpers/fixtures';
import { walk } from '../helpers/walks';

const LABELS: KmlLabels = {
  fields: { speed: 'Speed (m/s)', course: 'Course (°)', hdop: 'HDOP', vdop: 'VDOP', pdop: 'PDOP', hacc: 'Horizontal accuracy (m)', vacc: 'Vertical accuracy (m)', sats: 'Satellites used', fix: 'Fix type', geoid: 'Geoid separation (m)', accel: 'Acceleration (g)', hr: 'Heart rate (bpm)', steps: 'Steps' },
  fix: (q) => ['', 'GPS', 'Corrected', 'Estimated', 'Entered by hand', 'Simulated'][q],
  presses: 'Button presses',
  noDates: 'This log gave times of day without dates.',
};
const OPTS = { name: 'Morning walk', color: '#5f25df', labels: LABELS, now: new Date(2026, 5, 14, 13, 5, 0) };

function opened(text: string, file: string): LoadedTrack {
  const r = parseText(text, file);
  if (!r.ok) throw new Error(`${file}: ${r.error}`);
  return r.track;
}
const gpxOf = (tr: LoadedTrack, name = 'Morning walk') => [...gpxText(tr, name)].map(([s]) => s).join('');
const T0 = Date.UTC(2026, 5, 14, 13, 5, 0);
const iso = (s: number) => new Date(T0 + s * 1000).toISOString();
const gpx = (body: string, before = '') => `<?xml version="1.0"?><gpx version="1.1" creator="Test" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v2">${before}<trk><trkseg>${body}</trkseg></trk></gpx>`;
const pt = (k: number, s: number | null, extra = '') => `<trkpt lat="${(40.78 + k * 0.0001).toFixed(4)}" lon="-73.9650">${extra.startsWith('<ele>') ? extra : ''}${s === null ? '' : `<time>${iso(s)}</time>`}${extra.startsWith('<ele>') ? '' : extra}</trkpt>`;

/** The one file in a KMZ, checked as a ZIP holds it: its name, its CRC and its sizes. */
async function unzip(blob: Blob): Promise<{ name: string; method: number; text: string }> {
  const b = new Uint8Array(await blob.arrayBuffer()), v = new DataView(b.buffer);
  expect(v.getUint32(0, true)).toBe(0x04034b50);
  const method = v.getUint16(8, true), crc = v.getUint32(14, true), packed = v.getUint32(18, true), size = v.getUint32(22, true);
  const nameLen = v.getUint16(26, true);
  const name = new TextDecoder().decode(b.subarray(30, 30 + nameLen));
  const data = b.subarray(30 + nameLen, 30 + nameLen + packed);
  const raw = method === 8 ? new Uint8Array(inflateRawSync(data)) : data;
  expect(raw.length).toBe(size);
  expect(crc32(raw)).toBe(crc);
  expect(nodeCrc32(raw)).toBe(crc);
  // The directory at the end: one entry, pointing at the header at the start.
  const end = b.length - 22;
  expect(v.getUint32(end, true)).toBe(0x06054b50);
  expect(v.getUint16(end + 10, true)).toBe(1);
  const cd = v.getUint32(end + 16, true);
  expect(cd).toBe(30 + nameLen + packed);
  expect(v.getUint32(cd, true)).toBe(0x02014b50);
  expect([v.getUint32(cd + 16, true), v.getUint32(cd + 20, true), v.getUint32(cd + 24, true), v.getUint32(cd + 42, true)]).toEqual([crc, packed, size, 0]);
  return { name, method, text: new TextDecoder().decode(raw) };
}
const kmlOf = async (tr: LoadedTrack, o: Partial<typeof OPTS> = {}) => (await unzip(await buildExport(tr, 'kmz', { ...OPTS, ...o }))).text;
const all = (text: string, re: RegExp) => [...text.matchAll(re)].map((m) => m[1]);
/** Two walks recorded together, combined. */
function combine(tracks: LoadedTrack[], name: string): LoadedTrack {
  const r = combineTracks(tracks, { name });
  if (!r.ok) throw new Error(r.reason);
  return r.track;
}

describe('the text of numbers and times', () => {
  it('writes numbers as short as they can be without changing them', () => {
    expect([dec(40.7680950000001, 8), dec(-73.98, 8), dec(Math.fround(25.4), 3), dec(Math.fround(0.9), 3), dec(9, 3), dec(-0, 3)]).toEqual(['40.768095', '-73.98', '25.4', '0.9', '9', '0']);
    // Tiny values without an exponent, which XML numbers don't allow.
    expect([dec(5e-8, 8), dec(-0.00000012, 8), dec(4e-9, 8)]).toEqual(['0.00000005', '-0.00000012', '0']);
  });

  it('writes times in UTC, with milliseconds only where they are', () => {
    expect([isoUtc(T0), isoUtc(T0 + 250), isoUtc(T0 + 5), isoUtc(T0 + 86_400_000 + 1000)]).toEqual(['2026-06-14T13:05:00Z', '2026-06-14T13:05:00.250Z', '2026-06-14T13:05:00.005Z', '2026-06-15T13:05:01Z']);
    expect(isoUtc(Date.UTC(1969, 11, 31, 23, 59, 59))).toBe('1969-12-31T23:59:59Z');
  });

  it('escapes text for XML, leaving out characters XML can\'t hold', () => {
    expect(esc('A & B <"walk"> it\'s\u0001')).toBe('A &amp; B &lt;&quot;walk&quot;&gt; it&apos;s');
  });
});

describe('the CRC-32 of a ZIP', () => {
  it('agrees with zlib\'s, for any length, and carried on over pieces', () => {
    const bytes = Uint8Array.from({ length: 1000 }, (_, i) => (i * 7919 + (i >> 3)) & 0xff);
    for (const len of [0, 1, 7, 8, 9, 15, 16, 17, 999, 1000]) expect(crc32(bytes.subarray(0, len)), String(len)).toBe(nodeCrc32(bytes.subarray(0, len)));
    expect(crc32(bytes.subarray(13), crc32(bytes.subarray(0, 13)))).toBe(nodeCrc32(bytes));
  });
});

describe('the formats and names', () => {
  it('offers GPX and KMZ, but a GPX log only KMZ', () => {
    expect(exportKinds(load('central-park-loop.nmea'))).toEqual(['gpx', 'kmz']);
    expect(exportKinds(load('roosevelt-island-run.csv'))).toEqual(['gpx', 'kmz']);
    expect(exportKinds(load('roosevelt-island-run.gpx'))).toEqual(['kmz']);
  });

  it('names the file after the log\'s file, renamed or not; a combined track after its name', () => {
    const tr = load('central-park-loop.nmea');
    expect(exportName(tr, 'Morning loop', 'gpx')).toBe('central-park-loop converted.gpx');
    expect(exportName(tr, 'Morning loop', 'kmz')).toBe('central-park-loop converted.kmz');
    expect(exportName({ ...tr, file: 'log' }, '', 'gpx')).toBe('log converted.gpx');
    const both = combine([walk(), walk({ offsetM: 3, seed: 7 })], 'A+B Combined Track');
    expect(exportName(both, 'A+B Combined Track', 'kmz')).toBe('A+B Combined Track.kmz');
    // Characters a file name can't have.
    expect(exportName(both, 'Run: 6/14 <fast>?', 'gpx')).toBe('Run_ 6_14 _fast__.gpx');
  });
});

describe('a GPX file', () => {
  it('reads back as the log: every fix in the file\'s order, with its time, height, DOPs, satellites and speed', () => {
    const tr = load('central-park-loop.nmea');
    const text = gpxOf(tr);
    const back = opened(text, 'back.gpx');
    expect(back.cols.n).toBe(tr.cols.n);
    for (const [k, tol] of [['lat', 1e-8], ['lon', 1e-8], ['ele', 1e-3], ['hdop', 1e-3], ['vdop', 1e-3], ['pdop', 1e-3], ['sats', 0], ['geoid', 1e-3], ['speed', 1e-3], ['course', 1e-2]] as const) {
      let worst = 0, lost = 0;
      for (let i = 0; i < tr.cols.n; i++) {
        const a = tr.cols[k][i], b = back.cols[k][i];
        if (Number.isNaN(a) !== Number.isNaN(b)) lost++;
        else if (!Number.isNaN(a)) worst = Math.max(worst, Math.abs(a - b));
      }
      expect([worst <= tol, lost], k).toEqual([true, 0]);
    }
    expect(Array.from(back.cols.t)).toEqual(Array.from(tr.cols.t));
    expect(Array.from(back.cols.fixq, (q) => q === 2)).toEqual(Array.from(tr.cols.fixq, (q) => q === 2));
  });

  it('writes GPX 1.1 with Garmin\'s extension, its elements in the order the schema gives', () => {
    const text = gpxOf(load('central-park-loop.nmea'));
    const root = text.match(/^<\?xml version="1\.0" encoding="UTF-8"\?>\s*(<gpx [^>]*>)/)?.[1] ?? '';
    for (const attr of ['version="1.1"', 'creator="Track Log Plotter"', 'xmlns="http://www.topografix.com/GPX/1/1"']) expect(root).toContain(attr);
    expect(text).toContain('xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v2"');
    expect(text).toContain('<metadata><name>Morning walk</name></metadata>');
    const order = ['ele', 'time', 'geoidheight', 'fix', 'sat', 'hdop', 'vdop', 'pdop', 'extensions'];
    for (const p of all(text, /<trkpt [^>]*>(.*?)<\/trkpt>/g)) {
      const tags = all(p, /<(\w+)>/g).filter((x) => order.includes(x));
      expect(tags).toEqual(order.filter((x) => tags.includes(x)));
      const ext = all(p, /<gpxtpx:(\w+)>/g).filter((x) => x !== 'TrackPointExtension');
      expect(ext).toEqual(['hr', 'speed', 'course'].filter((x) => ext.includes(x)));
    }
  });

  it('keeps heart rate, the button presses with their names, the segments, and the logger\'s name', () => {
    const tr = load('lower-manhattan-walk.gpx');
    const text = gpxOf({ ...tr, format: 'nmea', creator: 'Logger & Co' }, 'Walk <1>');
    expect(text).toContain('<trk><name>Walk &lt;1&gt;</name><src>Logger &amp; Co</src>');
    const back = opened(text, 'back.gpx');
    expect(Array.from(back.cols.hr)).toEqual(Array.from(tr.cols.hr));
    expect(back.flags.map((f) => [f.n, f.name, f.t])).toEqual(tr.flags.map((f) => [f.n, f.name ?? `#${f.n}`, f.t]));
    // Two segments in, two out.
    const segs = opened(gpx(pt(0, 0) + pt(1, 1)).replace('</trkseg>', '</trkseg><trkseg>' + pt(2, 2) + pt(3, 3)), 'two.gpx');
    expect((gpxOf(segs).match(/<trkseg>/g) ?? []).length).toBe(2);
  });

  it('writes only what the log holds: no times for a log without them, and no values GPX can\'t hold', () => {
    const timeless = opened(gpx([0, 1, 2].map((k) => pt(k, null)).join('')), 'route.gpx');
    const text = gpxOf(timeless);
    expect(text).not.toContain('<time>');
    expect(opened(text, 'back.gpx').cols.n).toBe(3);
    // A heart rate over 255 or of 0 (the extension takes 1 to 255), a course over 360 and an estimated position's
    // type: none has a GPX value. A longitude of 180 is written as −180, the same meridian; so is one that only
    // rounds to 180 in the decimals written.
    const tr = load('central-park-loop.nmea');
    const courses = [361, 360, 359.996, 359.99, -1, 0];
    const c = { ...tr.cols, hr: Float32Array.from(tr.cols.hr, (_, i) => (i === 0 ? 300 : i === 1 ? 72 : i === 2 ? 0 : i === 3 ? 0.4 : NaN)), course: Float32Array.from(tr.cols.course, (v, i) => courses[i] ?? v), fixq: Int8Array.from(tr.cols.fixq, (q, i) => (i === 0 ? 3 : q)), lon: Float64Array.from(tr.cols.lon, (v, i) => (i === 0 ? 180 : i === 1 ? 180 - 4e-9 : v)) };
    const odd = gpxOf({ ...tr, cols: c });
    const pts = odd.match(/<trkpt [^>]*>.*?<\/trkpt>/g)!;
    // (Read from the text: the privacy scan would take a longitude written out here for a place.)
    expect([pts[0], pts[1]].map((p) => p.match(/ lon="([^"]+)"/)![1])).toEqual([String(-180), String(-180)]);
    expect(pts[0]).not.toMatch(/<gpxtpx:hr>|<gpxtpx:course>|<fix>/);
    expect(pts[1]).toContain('<gpxtpx:hr>72</gpxtpx:hr>');
    expect(pts[2] + pts[3]).not.toContain('<gpxtpx:hr>');
    // A course of 360 is the same direction as 0, and goes in as 0 (the user's choice), as does one that is 360 to
    // two decimals. One below 0, or over 360, has no place in the extension.
    const course = (p: string) => p.match(/<gpxtpx:course>([^<]*)</)?.[1] ?? null;
    expect(pts.slice(0, 6).map(course)).toEqual([null, '0', '0', '359.99', null, '0']);
  });
});

describe('a KMZ file', () => {
  it('is a ZIP with doc.kml in it, compressed, its CRC and sizes right', async () => {
    const z = await unzip(await buildExport(load('central-park-loop.nmea'), 'kmz', OPTS));
    expect([z.name, z.method]).toEqual(['doc.kml', 8]);
    const root = z.text.match(/^<\?xml version="1\.0" encoding="UTF-8"\?>\s*(<kml [^>]*>)/)?.[1] ?? '';
    expect(root).toContain('xmlns="http://www.opengis.net/kml/2.2"');
    expect(root).toContain('xmlns:gx="http://www.google.com/kml/ext/2.2"');
    // Stored as it is where it can't be compressed.
    const stored = await unzip(await buildExport(load('central-park-loop.nmea'), 'kmz', { ...OPTS, compress: false }));
    expect([stored.method, stored.text]).toEqual([0, z.text]);
  });

  it('says the pieces lie on the ground, for the whole track too, when none of them has heights', async () => {
    // A log in segments and without heights: each piece was drawn on the ground, under a heading that said the
    // track's heights are above sea level.
    const segs = opened(gpx(pt(0, 0) + pt(1, 1)).replace('</trkseg>', '</trkseg><trkseg>' + pt(2, 2) + pt(3, 3)), 'two.gpx');
    const text = await kmlOf(segs);
    expect(text).toContain('<gx:MultiTrack>');
    expect(all(text, /<altitudeMode>([^<]+)<\/altitudeMode>/g)).toEqual(['clampToGround', 'clampToGround', 'clampToGround']);
  });

  it('holds the track as a gx:Track, a time and a position for each fix, in the track\'s badge color', async () => {
    const tr = load('central-park-loop.nmea');
    const text = await kmlOf(tr);
    expect(kmlColor('#5f25df')).toBe('ffdf255f');
    expect(text).toMatch(/<Style id="track">\s*<LineStyle>\s*<color>ffdf255f<\/color>/);
    expect(text).not.toContain('gx:MultiTrack');
    const whens = all(text, /<when>([^<]+)<\/when>/g), coords = all(text, /<gx:coord>([^<]+)<\/gx:coord>/g);
    expect([whens.length, coords.length]).toEqual([tr.cols.n, tr.cols.n]);
    expect(whens[0]).toBe(isoUtc(tr.cols.t[0]));
    expect(coords[0]).toBe(`${dec(tr.cols.lon[0], 8)} ${dec(tr.cols.lat[0], 8)} ${dec(tr.cols.ele[0], 3)}`);
    expect(text).toContain('<altitudeMode>absolute</altitudeMode>');
  });

  it('carries each value the log has beside its fix, named in the app\'s words, and none it hasn\'t', async () => {
    const tr = load('central-park-loop.nmea');
    const text = await kmlOf(tr);
    const fields = all(text, /<gx:SimpleArrayField name="(\w+)"/g);
    expect(fields).toEqual(kmlFields(tr.cols));
    expect(fields).toEqual(expect.arrayContaining(['speed', 'hdop', 'sats', 'fix']));
    expect(fields).not.toContain('hr');
    expect(text).toContain('<gx:SimpleArrayField name="hdop" type="float"><displayName>HDOP</displayName></gx:SimpleArrayField>');
    for (const k of fields) {
      const block = text.match(new RegExp(`<gx:SimpleArrayData name="${k}">([\\s\\S]*?)</gx:SimpleArrayData>`))![1];
      expect((block.match(/<gx:value/g) ?? []).length, k).toBe(tr.cols.n);
    }
    const fix = text.match(/<gx:SimpleArrayData name="fix">([\s\S]*?)<\/gx:SimpleArrayData>/)![1];
    expect(fix).toContain('<gx:value>GPS</gx:value>');
    // Heart rate, steps and the logger's accuracies from a log that has them.
    const hr = await kmlOf(load('lower-manhattan-walk.gpx'));
    expect(all(hr, /<gx:SimpleArrayField name="(\w+)"/g)).toContain('hr');
  });

  it('splits the track where heights stop and start, the stretch without them on the ground', async () => {
    const e = (k: number) => (k >= 2 && k < 4 ? '' : `<ele>${10 + k}</ele>`);
    const tr = opened(gpx([0, 1, 2, 3, 4, 5].map((k) => pt(k, k, e(k))).join('')), 'gap.gpx');
    expect(stretches(tr.cols)).toEqual([{ from: 0, to: 2, heights: true }, { from: 2, to: 4, heights: false }, { from: 4, to: 6, heights: true }]);
    const text = await kmlOf(tr);
    expect(text).toMatch(/<gx:MultiTrack>\s*<altitudeMode>absolute<\/altitudeMode>\s*<gx:interpolate>0<\/gx:interpolate>/);
    const tracks = all(text, /<gx:Track>([\s\S]*?)<\/gx:Track>/g);
    expect(tracks.map((x) => x.match(/<altitudeMode>(\w+)/)![1])).toEqual(['absolute', 'clampToGround', 'absolute']);
    expect(all(tracks[1], /<gx:coord>([^<]+)</g)).toEqual(['-73.965 40.7802 0', '-73.965 40.7803 0']);
    // And where the log starts a segment.
    expect(stretches(opened(gpx(pt(0, 0) + pt(1, 1)).replace('</trkseg>', '</trkseg><trkseg>' + pt(2, 2)), 'two.gpx').cols).length).toBe(2);
  });

  it('draws a log without times as a plain line, and puts the button presses in a folder', async () => {
    const wpts = `<wpt lat="40.7801" lon="-73.9650"><name>Bench &amp; tree</name></wpt><wpt lat="40.7802" lon="-73.9650"><time>${iso(1)}</time></wpt>`;
    const route = opened(gpx([0, 1, 2].map((k) => pt(k, null, `<ele>${k}</ele>`)).join(''), wpts), 'route.gpx');
    const text = await kmlOf(route);
    // No times but the press's own.
    expect(text).not.toMatch(/gx:Track|<Schema/);
    expect(all(text, /<when>([^<]+)</g)).toEqual([isoUtc(T0 + 1000)]);
    const line = text.match(/<LineString>\s*<altitudeMode>absolute<\/altitudeMode>\s*<coordinates>([^<]*)<\/coordinates>\s*<\/LineString>/)?.[1] ?? '';
    expect(line.trim().split(/\s+/)).toEqual(['-73.965,40.78,0', '-73.965,40.7801,1', '-73.965,40.7802,2']);
    // The presses in a folder of their own: each one's name, its time where it has one, and its position.
    const folder = text.match(/<Folder>\s*<name>Button presses<\/name>([\s\S]*?)<\/Folder>/)?.[1] ?? '';
    const press = (p: string) => [p.match(/<name>([^<]*)</)?.[1], p.match(/<TimeStamp>\s*<when>([^<]*)</)?.[1] ?? null, p.match(/<Point>\s*<coordinates>([^<]*)</)?.[1]];
    expect(all(folder, /<Placemark>([\s\S]*?)<\/Placemark>/g).map(press)).toEqual([
      ['Bench &amp; tree', null, '-73.965,40.7801'],
      ['#2', isoUtc(T0 + 1000), '-73.965,40.7802'],
    ]);
    // After the track, which comes first in Google Earth's list.
    expect(text.indexOf('<Folder>')).toBeGreaterThan(text.indexOf('</LineString>'));
  });

  it('exports a combined track under its name, with the speeds its logs gave', async () => {
    const both = combine([walk(), walk({ offsetM: 3, seed: 7 })], 'A+B Combined Track');
    const text = await kmlOf(both, { name: 'A+B Combined Track' });
    expect(text).toContain('<name>A+B Combined Track</name>');
    expect(all(text, /<gx:SimpleArrayField name="(\w+)"/g)).toEqual(['speed']);
    const back = opened(gpxOf(both, 'A+B Combined Track'), 'back.gpx');
    expect(back.cols.n).toBe(both.cols.n);
    expect(back.fields).toContain('speed');
  });

  it('writes a combined track\'s speed only at the points where every source in the average records one', async () => {
    // Where a source records none, the average holds the speed the app worked out from that source's positions, and
    // nothing the app works out goes into a file (the user's rule). The rule was first kept log by log, a log counting
    // as recording speed when half its fixes had one: at its other fixes, worked-out speeds still reached the file.
    /** Whether each point of the track's GPX has a speed. */
    const speeds = (tr: LoadedTrack) => gpxOf(tr, 'A+B Combined Track').match(/<trkpt [^>]*>.*?<\/trkpt>/g)!.map((pt1) => pt1.includes('<gpxtpx:speed>'));
    const usedAt = (c: ReturnType<typeof combine>, k: number) => (i: number) => (c as ComboTrack).combo.use[k][i] === Use.Used;

    // One source records speed all along; the other at all its fixes but those from 100 s to 150 s.
    const whole = walk({ offsetM: 3, seed: 7 });
    const blanked = { ...whole, cols: { ...whole.cols, speed: Float32Array.from(whole.cols.speed, (v, i) => (i >= 100 && i < 150 ? NaN : v)) } };
    const partial: LoadedTrack = { ...blanked, derived: derive(blanked) };
    expect(partial.derived.speedFromFile).toBe(true);
    const mixed = combine([walk(), partial], 'A+B Combined Track');
    const has = speeds(mixed);
    expect(has).toHaveLength(mixed.cols.n);
    // No speed where the second source is in the average with a speed worked out for it; one everywhere else.
    // No speed where the second source is in the average with a speed worked out for it; one everywhere else. (The
    // clocks are lined up to a fraction of a second, so at each end of the stretch a second lies between a fix with
    // a recorded speed and one without: not recorded.)
    const inside = Array.from({ length: 46 }, (_, k) => 102 + k);
    expect(inside.map((i) => has[i])).toEqual(inside.map((i) => !usedAt(mixed, 1)(i)));
    expect([has.slice(0, 98).every(Boolean), inside.filter((i) => has[i]).length < 10, has.slice(152).every(Boolean)]).toEqual([true, true, true]);
    // The app goes on showing a speed there. The KMZ leaves those values empty, each still beside its fix.
    expect(mixed.cols.speed.slice(100, 150).every((v) => v === v)).toBe(true);
    const kml = await kmlOf(mixed, { name: 'A+B Combined Track' });
    const values = kml.slice(kml.indexOf('<gx:SimpleArrayData name="speed">')).split('</gx:SimpleArrayData>')[0].match(/<gx:value(\/>|>[^<]*<\/gx:value>)/g)!;
    expect(values.map((v) => v !== '<gx:value/>')).toEqual(has);

    // A source that records no speed keeps it out wherever it is in the average: here, everywhere but in its own
    // gap, where the other source's recorded speed is all the average holds.
    const gapped = combine([walk(), walk({ offsetM: 3, seed: 7, speed: false, gap: [200, 250] })], 'A+B Combined Track');
    const inGap = speeds(gapped);
    expect(inGap).toEqual(inGap.map((_, i) => !usedAt(gapped, 1)(i)));
    expect([inGap.slice(5, 190).some(Boolean), inGap.slice(210, 240).every(Boolean)]).toEqual([false, true]);
    // With no speed to write anywhere, the KMZ lists no speed at all.
    const none = await kmlOf(combine([walk({ speed: false }), walk({ offsetM: 3, seed: 7, speed: false })], 'A+B Combined Track'));
    expect(all(none, /<gx:SimpleArrayField name="(\w+)"/g)).not.toContain('speed');

    // A logger with a fix every 5 s, each with its speed: between two of them its speed runs from one recorded speed
    // to the next, and counts as recorded.
    expect(speeds(combine([walk(), walk({ offsetM: 3, seed: 7, step: 5 })], 'A+B Combined Track')).every(Boolean)).toBe(true);
    // A log's own file keeps every speed it records.
    expect(speeds(partial).filter(Boolean)).toHaveLength(partial.cols.n - 50);
  });

  it('says in the file that a log gave no dates, where its times are only times of day', async () => {
    // Such a log is read from January 1, 1970. Its file was dated so with nothing to say that the date is made up.
    const sentence = (body: string) => `$${body}*${nmeaChecksum(body)}`;
    const undated = opened([0, 1, 2].map((k) => sentence(`GPGGA,13050${k}.00,4046.8${k}00,N,07357.9900,W,1,08,1.0,25.0,M,-34.0,M,,`)).join('\n') + '\n', 'no-dates.nmea');
    expect(undated.notes.some((n) => n.kind === 'noDate')).toBe(true);
    const gpxFile = new TextDecoder().decode(await (await buildExport(undated, 'gpx', OPTS)).arrayBuffer());
    expect(gpxFile).toContain(`<metadata><name>Morning walk</name><desc>${LABELS.noDates}</desc></metadata>`);
    expect(await kmlOf(undated)).toContain(`<description>${LABELS.noDates}</description>`);
    // A log with dates says nothing of the kind.
    const dated = load('central-park-loop.nmea');
    expect(new TextDecoder().decode(await (await buildExport(dated, 'gpx', OPTS)).arrayBuffer())).not.toContain('<desc>');
    expect(await kmlOf(dated)).not.toContain('<description>');
  });
});

describe('making the file', () => {
  it('tells how far it has come, ending at 1, and stops when cancelled', async () => {
    const tr = load('central-park-loop.nmea');
    const seen: number[] = [];
    await buildExport(tr, 'gpx', { ...OPTS, onProgress: (p) => seen.push(p) });
    expect(seen.at(-1)).toBe(1);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    const stop = new AbortController();
    stop.abort();
    await expect(buildExport(tr, 'kmz', { ...OPTS, signal: stop.signal })).rejects.toThrow(/cancelled/);
  });
});
