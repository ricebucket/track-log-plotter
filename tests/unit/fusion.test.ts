// Columbus Fusion logs (CSV), GPX routes with times, and files whose times
// have no time zone.
import { describe, expect, it } from 'vitest';
import { detectFormat, parseText, transferables } from '../../src/parse/index';
import { parseFusion } from '../../src/parse/fusion';
import { parseGpx } from '../../src/parse/gpx';
import { clockShift } from '../../src/time/zones';
import { fixAt } from '../../src/state/inspect';
import { problemBody, problemTitle } from '../../src/ui/labels';
import { load } from '../helpers/fixtures';

const HEAD = '# Format=ColumbusFusion; Version=1.0; Type=GNSS\r\ntag,date,time,lat,lon,alt,speed,heading\r\n';

describe('Columbus Fusion logs', () => {
  it('are recognized by their content', () => {
    expect(detectFormat(HEAD, 'track.txt')).toBe('fusion');
    expect(detectFormat('INDEX,TAG,DATE,TIME,LATITUDE N/S,LONGITUDE E/W,HEIGHT\n', 'x.csv')).toBe('fusion');
    expect(detectFormat('name,value\na,1\n', 'x.csv')).toBeNull();
  });

  it('reads a log without motion data, its zoneless times as UTC at first', () => {
    const tr = load('roosevelt-island-run.csv');
    expect(tr.format).toBe('fusion');
    expect(tr.problems).toEqual([]);
    expect(tr.cols.n).toBeGreaterThan(500);
    // Written as 07:40:00 on June 21 (the logger's New York clock), read as UTC
    // until the properties page sets the zone.
    expect(tr.cols.t[0]).toBe(Date.UTC(2026, 5, 21, 7, 40, 0));
    expect(tr.clock).toBe('utc');
    expect(tr.notes).toEqual(expect.arrayContaining([{ kind: 'noZone' }, { kind: 'speedUnit', unit: 'kmh', inferred: false }]));
    expect(tr.fields).not.toContain('accel');
    // A row tagged C is a point the user saved: a button press.
    expect(tr.flags).toHaveLength(1);
    expect(tr.fields).toContain('flags');
  });

  it('stores speed in m/s, from the km/h in the file', () => {
    const p = parseFusion(HEAD + 'T,260614,130500,40.7681,-73.9812,25.0,36.0,90.0\r\n,,130501,40.7682,-73.9811,25.1,36.0,91.0\r\n');
    expect(p.cols.n).toBe(2);
    expect(p.cols.speed[0]).toBeCloseTo(10, 5);
    expect(p.cols.ele[1]).toBeCloseTo(25.1, 3);
    expect(p.cols.course[1]).toBeCloseTo(91, 3);
  });

  it('carries the date over, and moves to the next day past midnight', () => {
    const p = parseFusion(HEAD + 'T,260614,235959,40.7681,-73.9812,25,10,90\r\n,,000000,40.7682,-73.9811,25,10,90\r\n,,000001,40.7683,-73.9810,25,10,90\r\n');
    expect(p.cols.n).toBe(3);
    expect(p.cols.t[1] - p.cols.t[0]).toBe(1000);
    expect(p.cols.t[2]).toBe(Date.UTC(2026, 5, 15, 0, 0, 1));
  });

  it('combines the motion sensor\'s three axes, gravity included', () => {
    const tr = load('central-park-loop-motion.csv');
    expect(tr.problems).toEqual([]);
    expect(tr.fields).toContain('accel');
    expect(tr.notes).toContainEqual({ kind: 'motion', rate: 10 });
    const a = Array.from(tr.cols.accel);
    expect(a.every(Number.isFinite)).toBe(true);
    const sorted = [...a].sort((x, y) => x - y);
    // Riding along: gravity's 1 g plus a little road buzz.
    expect(sorted[sorted.length >> 1]).toBeGreaterThan(0.98);
    expect(sorted[sorted.length >> 1]).toBeLessThan(1.1);
    // The two bumps stand out.
    const big = a.map((v, i) => [v, i]).filter(([v]) => v > 1.6).map(([, i]) => i);
    expect(big).toHaveLength(2);
    expect(tr.derived.stats.maxAccel).toBeGreaterThan(1.6);
  });

  it('keeps every reading, with its time, for the timeline', () => {
    const tr = load('central-park-loop-motion.csv');
    const m = tr.motion!;
    // Ten readings a second for each of the 360 fixes.
    expect(m.t.length).toBe(3600);
    expect(m.g.length).toBe(3600);
    for (let i = 1; i < m.t.length; i++) expect(m.t[i] > m.t[i - 1], `reading ${i} after ${i - 1}`).toBe(true);
    expect(m.t[1] - m.t[0]).toBe(100);
    expect(m.t[0]).toBe(tr.cols.t[0]);
    // The pause in logging is a pause in the readings too.
    expect(Math.max(...Array.from(m.t.slice(1), (t, i) => t - m.t[i]))).toBeGreaterThan(90_000);
    // Each fix's value is the strongest of its own second's readings.
    const c = tr.cols;
    for (const i of [0, 60, 250, 359]) {
      const own = Array.from(m.g).filter((_, j) => m.t[j] >= c.t[i] && m.t[j] < c.t[i] + 1000);
      expect(own).toHaveLength(10);
      expect(Math.max(...own)).toBeCloseTo(c.accel[i], 5);
    }
    // No motion data, no readings.
    expect(load('roosevelt-island-run.csv').motion).toBeUndefined();
  });

  it('gives the fix card every reading of the fix\'s second, lowest first', () => {
    const tr = load('central-park-loop-motion.csv');
    const f = fixAt(tr, tr.cols.t[60])!;
    expect(f.readings).toHaveLength(10);
    for (let k = 1; k < 10; k++) expect(f.readings[k]).toBeGreaterThanOrEqual(f.readings[k - 1]);
    expect(f.readings[9]).toBeCloseTo(tr.cols.accel[60], 5);
    // Before the pause: only that fix's own readings, not the next fix's after the pause.
    expect(fixAt(tr, tr.cols.t[180])!.readings).toHaveLength(10);
    expect(fixAt(load('roosevelt-island-run.csv'), Date.UTC(2026, 5, 21, 7, 40, 0))!.readings).toEqual([]);
  });

  it('hands the readings over from the reading worker without copying', () => {
    const text = '# Format=ColumbusFusion; Version=1.0; Type=GNSS+IMU\r\ntag,date,time,lat,lon,alt,speed,heading,ax,ay,az\r\nT,260614,130500,40.7681,-73.9812,25,10,90,0.00,0.00,1.00\r\n,,130501,40.7682,-73.9811,25,10,90,0.00,0.60,0.80\r\n';
    const r = parseText(text, 'log.CSV');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const buffers = transferables(r);
    expect(buffers).toContain(r.track.motion!.t.buffer);
    expect(buffers).toContain(r.track.motion!.g.buffer);
  });

  it('shows the strongest raw reading of each second', () => {
    const head = '# Format=ColumbusFusion; Version=1.0; Type=GNSS+IMU\r\ntag,date,time,lat,lon,alt,speed,heading,ax,ay,az\r\n';
    const p = parseFusion(head + 'T,260614,130500,40.7681,-73.9812,25,10,90,0.00,0.00,1.00\r\n,,,,,,,,0.30,0.40,1.20\r\n,,130501,40.7682,-73.9811,25,10,90,0.00,0.60,0.80\r\n');
    expect(p.cols.accel[0]).toBeCloseTo(Math.hypot(0.3, 0.4, 1.2), 5);
    expect(p.cols.accel[1]).toBeCloseTo(1, 5);
  });

  it('notices a pause in logging and keeps the readings on each side apart', () => {
    const tr = load('central-park-loop-motion.csv');
    const c = tr.cols;
    const pause = c.t.findIndex((t, i) => i > 0 && t - c.t[i - 1] > 60_000);
    expect(pause).toBe(181);
    expect((c.t[pause] - c.t[pause - 1]) / 1000).toBe(96);
    expect(tr.derived.gap[pause]).toBe(1);
  });

  it('reads the older layout: NUL padding, N/S/E/W letters and other column names', () => {
    const nul = '\0\0\0';
    const text = [
      `INDEX${nul},TAG,DATE${nul},TIME${nul},LATITUDE N/S,LONGITUDE E/W,HEIGHT,SPEED,HEADING,VOX${nul}`,
      `1${nul},T,260614,130500,40.7681N,73.9812W,25,10,90,${nul}`,
      `2${nul},C,260614,130501,40.7682N,73.9811W,26,11,91,${nul}`,
      '',
    ].join('\r\n');
    expect(detectFormat(text, 'old.CSV')).toBe('fusion');
    const p = parseFusion(text);
    expect(p.cols.n).toBe(2);
    expect(p.cols.lat[0]).toBeCloseTo(40.7681, 6);
    expect(p.cols.lon[0]).toBeCloseTo(-73.9812, 6);
    expect(p.cols.ele[1]).toBe(26);
    expect(p.flags).toHaveLength(1);
  });

  it('flags a cut-off last line and broken rows, and keeps the rest', () => {
    const text = HEAD + 'T,260614,130500,40.7681,-73.9812,25,10,90\r\nthis is not a row\r\n,,130501,40.7682,-73.9811,25,10,90\r\n,,130502,40.76';
    const p = parseFusion(text);
    expect(p.cols.n).toBe(2);
    expect(p.problems).toEqual([
      expect.objectContaining({ kind: 'truncated', line: 6 }),
      expect.objectContaining({ kind: 'badRows', count: 1, line: 4 }),
    ]);
  });

  it('calls rows with the wrong number of fields skipped rows, not stray bytes in NMEA', () => {
    // One field too many with something in it, and two too many.
    const p = parseFusion(HEAD + 'T,260614,130500,40.7681,-73.9812,25,10,90,7\r\n,,130501,40.7682,-73.9811,25,10,90,,\r\n,,130502,40.7683,-73.9810,25,10,90\r\n');
    expect(p.cols.n).toBe(1);
    expect(p.problems).toEqual([{ kind: 'badRows', count: 2, line: 3 }]);
    expect(problemTitle(p.problems[0])).toMatch(/^2 rows\b/);
    expect(problemBody(p.problems[0])).toContain('line 3');
    // Rows, not the stray bytes of NMEA.
    expect(problemTitle(p.problems[0]) + problemBody(p.problems[0])).not.toMatch(/byte/i);
  });

  it('reads rows that end in a comma', () => {
    const p = parseFusion(HEAD + 'T,260614,130500,40.7681,-73.9812,25.0,36.0,90.0,\r\n,,130501,40.7682,-73.9811,25.1,36.0,91.0, \r\n');
    expect(p.cols.n).toBe(2);
    expect(p.problems).toEqual([]);
    expect(p.cols.course[1]).toBeCloseTo(91, 3);
    expect(p.flags).toEqual([]);
  });

  it('reads a DOP of 0 as the file gives it, as in GPX and NMEA', () => {
    // It was read as missing: a judgment that 0 is a placeholder (the user's rule: never interpret).
    const head = 'INDEX,TAG,DATE,TIME,LATITUDE N/S,LONGITUDE E/W,HEIGHT,SPEED,HEADING,FIX MODE,VALID,PDOP,HDOP,VDOP';
    const p = parseFusion([head, '1,T,260614,130500,40.7681N,73.9812W,25,10,90,3D,SPS,0.0,0.0,0.0', '2,T,260614,130501,40.7682N,73.9811W,25,10,90,3D,SPS,1.8,0.9,1.5', ''].join('\r\n'));
    expect(p.cols.n).toBe(2);
    for (const k of ['pdop', 'hdop', 'vdop'] as const) expect(p.cols[k][0], k).toBe(0);
    expect([p.cols.pdop[1], p.cols.hdop[1], p.cols.vdop[1]].map((v) => v.toFixed(1))).toEqual(['1.8', '0.9', '1.5']);
  });

  it('reads the older layout\'s VALID and FIX MODE in any case, wherever in the field they say it', () => {
    // [FIX MODE, VALID, fix quality]: corrected (2) where VALID says DGPS, else a fix (1) where FIX MODE says 2D or 3D.
    const cases: [string, string, number][] = [
      ['3D', 'SPS', 1], ['2d', '', 1], [' 3D ', 'SPS', 1], ['NO FIX', 'SPS', 0], ['1D', 'SPS', 0], ['D3', 'SPS', 0], ['23D', 'SPS', 1],
      ['3 D', 'SPS', 0], ['', 'DGPS', 2], ['3D', ' dgps ', 2], ['NO FIX', 'xDgPsx', 2], ['3D', 'DGP', 1], ['3D', 'D G P S', 1],
      // Upper-cased, ß is SS and ſ is S, as the reader has always read them; a full-width 3 is no 3.
      ['3D', 'DGPß', 2], ['3D', 'DGPſ', 2], ['ß', 'SPS', 0], ['３D', 'SPS', 0], ['3ｄ', 'SPS', 0],
    ];
    const head = 'INDEX,TAG,DATE,TIME,LATITUDE N/S,LONGITUDE E/W,HEIGHT,SPEED,HEADING,FIX MODE,VALID';
    const rows = cases.map(([mode, valid], i) => `${i + 1},T,260614,1305${String(i).padStart(2, '0')},40.768${i % 10}N,73.981${i % 10}W,25,10,90,${mode},${valid}`);
    const p = parseFusion([head, ...rows, ''].join('\r\n'));
    expect(Array.from(p.cols.fixq)).toEqual(cases.map(([, , q]) => q));
  });

  it('leaves out a fix at 0, 0 far from the track, one off the Earth, and a time without a position, counting each', () => {
    const p = parseFusion(HEAD + 'T,260614,130500,0,0,25,10,90\r\n,,130501,95.5,-73.9811,25,10,90\r\n,,130502,40.7683,-73.9810,25,10,90\r\n,,130503,,,25,10,90\r\n');
    expect(p.cols.n).toBe(1);
    expect(p.notes.filter((n) => ['void', 'badPosition', 'nullIsland'].includes(n.kind))).toEqual([
      { kind: 'void', count: 1 }, { kind: 'badPosition', count: 1 }, { kind: 'nullIsland', count: 1 }]);
  });

  it('keeps a saved point only where its fix is kept', () => {
    // A row tagged C whose position was left out (off the Earth, or at 0, 0 far from the track) still left a button
    // press there, for the map and the exported files.
    const p = parseFusion(HEAD
      + 'T,260614,130500,40.7681,-73.9812,25.0,3.6,90.0\r\n'
      + 'C,,130501,95.5,-73.9811,25.0,3.6,90.0\r\n'
      + 'C,,130502,0,0,25.0,3.6,90.0\r\n'
      + 'C,,130503,40.7683,-73.9810,25.0,3.6,90.0\r\n');
    expect(p.cols.n).toBe(2);
    expect(p.flags.map((f) => [f.n, f.lat, f.lon])).toEqual([[1, 40.7683, -73.981]]);
  });

  it('counts the readings after a time without a position toward no fix', () => {
    // A fix, a second without a position (and stronger readings), then two more fixes: five readings each.
    const head = '# Format=ColumbusFusion; Version=1.0; Type=GNSS+IMU\r\ntag,date,time,lat,lon,alt,speed,heading,ax,ay,az\r\n';
    const rows: string[] = [];
    for (let i = 0; i < 4; i++) {
      const none = i === 1, z = none ? '3.00' : '1.00';
      rows.push(`${i ? ',' : 'T,260614'},13050${i},${none ? ',' : `40.768${i},-73.9812`},25,10,90,0.00,0.00,${z}`);
      for (let k = 1; k < 5; k++) rows.push(`,,,,,,,,0.00,0.00,${z}`);
    }
    const p = parseFusion(head + rows.join('\r\n') + '\r\n');
    expect(p.cols.n).toBe(3);
    expect(Array.from(p.cols.accel)).toEqual([1, 1, 1]);
    expect(p.notes).toContainEqual({ kind: 'void', count: 1 });
    expect(p.notes).toContainEqual({ kind: 'motion', rate: 5 });
    // Every reading is on the timeline in order, those of the second without a position at that second.
    const m = p.motion!, t0 = Date.UTC(2026, 5, 14, 13, 5, 0);
    expect(Array.from(m.t)).toEqual(Array.from({ length: 20 }, (_, k) => t0 + k * 200));
    expect(Array.from(m.g.slice(5, 10))).toEqual([3, 3, 3, 3, 3]);
  });

  it('leaves the date to the fixes: a time without a position doesn\'t move it on', () => {
    // Past midnight by its time, but it isn't a fix: the fix after it is still on the same day.
    const p = parseFusion(HEAD + 'T,260614,150000,40.7681,-73.9812,25,10,90\r\n,,000000,,,25,10,90\r\n,,150001,40.7682,-73.9811,25,10,90\r\n');
    expect(Array.from(p.cols.t)).toEqual([Date.UTC(2026, 5, 14, 15, 0, 0), Date.UTC(2026, 5, 14, 15, 0, 1)]);
  });

  it('opens a log with positions but no times, in the file\'s order, without a timeline', () => {
    // It was refused as a log without times; raw data is kept (the user's rule).
    const opened = (text: string) => { const r = parseText(text, 'log.CSV'); if (!r.ok) throw new Error(r.error); return r.track; };
    const timeless = opened(HEAD + 'T,,,40.7681,-73.9812,25,10,90\r\n,,,40.7682,-73.9811,25,10,90\r\n');
    expect([timeless.cols.n, timeless.timeless, timeless.clock]).toEqual([2, true, undefined]);
    expect(timeless.notes).toContainEqual({ kind: 'noTimes' });
    // A time that can't be read counts as none; times without positions are no fixes.
    expect(opened(HEAD + 'T,260614,1305,40.7681,-73.9812,25,10,90\r\n').timeless).toBe(true);
    expect(parseText(HEAD + 'T,260614,130500,,,25,10,90\r\n,,130501,,,25,10,90\r\n', 'log.CSV')).toEqual({ ok: false, file: 'log.CSV', error: 'empty' });
  });
});

describe('GPX routes with times', () => {
  const rte = (pts: string) => `<?xml version="1.0"?><gpx version="1.1" creator="converter"><rte><name>Ride</name>${pts}</rte></gpx>`;
  const pt = (i: number) => `<rtept lat="40.77${i}" lon="-73.97${i}"><ele>20</ele><time>2026-06-14T13:05:0${i}Z</time><name>Position ${i}</name></rtept>`;

  it('read as the track when the file has no track points', () => {
    const p = parseGpx(rte([1, 2, 3].map(pt).join('')));
    expect(p.cols.n).toBe(3);
    expect(p.name).toBe('Ride');
    expect(p.notes).toContainEqual({ kind: 'route' });
  });

  it('are left alone when the file has a track', () => {
    const trk = '<trk><trkseg><trkpt lat="40.7681" lon="-73.9812"><time>2026-06-14T13:05:00Z</time></trkpt><trkpt lat="40.7682" lon="-73.9811"><time>2026-06-14T13:05:01Z</time></trkpt></trkseg></trk>';
    const p = parseGpx(rte(pt(1) + pt(2) + pt(3)).replace('</gpx>', trk + '</gpx>'));
    expect(p.cols.n).toBe(2);
    expect(p.notes).not.toContainEqual({ kind: 'route' });
  });

  it('without times open as a log without times', () => {
    // A planned route was refused; it opens, drawn in the file's order (the user's rule).
    const p = parseGpx(rte('<rtept lat="40.7681" lon="-73.9812"/><rtept lat="40.7682" lon="-73.9811"/>'));
    expect([p.cols.n, p.timeless, p.name]).toEqual([2, true, 'Ride']);
  });
});

describe('file time zones', () => {
  it('moves clock readings between zones', () => {
    const t = Date.UTC(2026, 9, 28, 8, 26, 3); // 16:26:03 in UTC+8
    expect(clockShift(t, 'Asia/Shanghai', 'utc')).toBe(8 * 3600_000);
    expect(clockShift(t, 'utc', 'America/New_York')).toBe(4 * 3600_000);
    expect(clockShift(t, 'America/New_York', 'America/New_York')).toBe(0);
  });
});
