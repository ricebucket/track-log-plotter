import { describe, expect, it } from 'vitest';
import { nmeaChecksum, parseNmea } from '../../src/parse/nmea';
import { fixture } from '../helpers/fixtures';

const s = (body: string) => `$${body}*${nmeaChecksum(body)}`;
const rmc = (tod: string, lat = '4046.08572', lon = '07358.87242', date = '140626', mode = 'A', kn = '10.0', cog = '45.0', status = 'A') =>
  s(`GNRMC,${tod},${status},${lat},N,${lon},W,${kn},${cog},${date},,,${mode},V`);
const gga = (tod: string, q = 1, sats = '09', hdop = '0.9', alt = '25.4', geoid = '-32.6', lat = '4046.08572', lon = '07358.87242') =>
  s(`GNGGA,${tod},${lat},N,${lon},W,${q},${sats},${hdop},${alt},M,${geoid},M,,`);

describe('NMEA checksum', () => {
  it('matches a known sentence', () => {
    // The NMEA standard's example GGA (checksum 47), moved to New York City: worked out by hand, every byte XORed.
    expect(nmeaChecksum('GPGGA,123519,4046.113,N,07358.806,W,1,08,0.9,545.4,M,46.9,M,,')).toBe('55');
  });
});

describe('parseNmea', () => {
  it('merges RMC, GGA and GSA from the same second into one fix', () => {
    const text = [rmc('130500.00'), gga('130500.00'), s('GNGSA,A,3,02,05,07,09,,,,,,,,,1.8,0.9,1.5,1'), ''].join('\n');
    const p = parseNmea(text);
    expect(p.cols.n).toBe(1);
    expect(p.cols.lat[0]).toBeCloseTo(40.768095, 5);
    expect(p.cols.lon[0]).toBeCloseTo(-73.981207, 5);
    expect(p.cols.ele[0]).toBeCloseTo(25.4);
    expect(p.cols.geoid[0]).toBeCloseTo(-32.6);
    expect(p.cols.hdop[0]).toBeCloseTo(0.9);
    expect(p.cols.pdop[0]).toBeCloseTo(1.8);
    expect(p.cols.vdop[0]).toBeCloseTo(1.5);
    expect(p.cols.sats[0]).toBe(9);
    expect(p.cols.speed[0]).toBeCloseTo(10 * 1852 / 3600, 4);
    expect(p.cols.course[0]).toBe(45);
    expect(p.cols.t[0]).toBe(Date.UTC(2026, 5, 14, 13, 5, 0));
    expect(p.cols.line[0]).toBe(1);
    expect(p.cols.lineEnd[0]).toBe(3);
    expect(p.fields).toEqual(expect.arrayContaining(['time', 'position', 'ele', 'speed', 'course', 'hdop', 'vdop', 'pdop', 'sats', 'fix', 'geoid']));
    expect(p.problems).toEqual([]);
    expect(p.notes).toContainEqual({ kind: 'speedUnit', unit: 'knots', inferred: false });
  });

  it('reads differential fixes from GGA quality and from the RMC mode', () => {
    const p = parseNmea([rmc('130500.00'), gga('130500.00', 2), rmc('130501.00', undefined, undefined, undefined, 'D'), ''].join('\n'));
    expect([...p.cols.fixq]).toEqual([2, 2]);
  });

  it('skips void fixes and notes them', () => {
    const p = parseNmea([rmc('130500.00', undefined, undefined, undefined, 'N', '', '', 'V'), gga('130500.00', 0), rmc('130501.00'), ''].join('\n'));
    expect(p.cols.n).toBe(1);
    expect(p.notes).toContainEqual({ kind: 'void', count: 1 });
  });

  it('keeps course empty when the logger leaves it out', () => {
    const p = parseNmea([rmc('130500.00', undefined, undefined, undefined, 'A', '0.1', ''), ''].join('\n'));
    expect(Number.isNaN(p.cols.course[0])).toBe(true);
  });

  it('rolls the date over at midnight for sentences without a date', () => {
    const text = [rmc('235959.00', undefined, undefined, '020726'), gga('000000.00'), gga('000001.00'), ''].join('\n');
    const p = parseNmea(text);
    expect(p.cols.n).toBe(3);
    expect(p.cols.t[1] - p.cols.t[0]).toBe(1000);
    expect(new Date(p.cols.t[2]).toISOString()).toBe('2026-07-03T00:00:01.000Z');
    expect(p.notes).toContainEqual({ kind: 'midnight' });
  });

  it('keeps going past midnight in a log with no dates at all', () => {
    // Position sentences only: no RMC, so no date anywhere in the file.
    const text = [gga('235958.00'), gga('235959.00'), gga('000000.00'), gga('000001.00'), ''].join('\n');
    const p = parseNmea(text);
    expect(p.cols.n).toBe(4);
    for (let i = 1; i < p.cols.n; i++) expect(p.cols.t[i] - p.cols.t[i - 1]).toBe(1000);
    expect(p.problems).toEqual([]);
    expect(p.notes).toContainEqual({ kind: 'noDate' });
    expect(p.notes).toContainEqual({ kind: 'midnight' });
  });

  it('dates GGA fixes logged before the first RMC', () => {
    const p = parseNmea([gga('130458.00'), gga('130459.00'), rmc('130500.00'), ''].join('\n'));
    expect(new Date(p.cols.t[0]).toISOString()).toBe('2026-06-14T13:04:58.000Z');
  });

  it('flags a last line that was cut off and keeps everything before it', () => {
    const text = [rmc('130500.00'), gga('130500.00'), rmc('130501.00'), ''].join('\n') + rmc('130502.00').slice(0, 28);
    const p = parseNmea(text);
    expect(p.cols.n).toBe(2);
    expect(p.problems).toContainEqual({ kind: 'truncated', line: 4, chars: 28, kept: 2 });
  });

  it('flags bad checksums, glued sentences and stray bytes', () => {
    const bad = rmc('130501.00').replace(/\*..$/, '*00');
    const text = [rmc('130500.00'), bad, gga('130502.00') + rmc('130502.00'), '\u0000ÿ' + rmc('130503.00'), ''].join('\n');
    const p = parseNmea(text);
    expect(p.problems).toContainEqual({ kind: 'checksum', count: 1, line: 2 });
    expect(p.problems).toContainEqual({ kind: 'glued', count: 1, line: 3 });
    expect(p.problems).toContainEqual({ kind: 'garbage', count: 1, line: 4 });
    expect(p.cols.n).toBe(3);
  });

  it('accepts logs that never write checksums', () => {
    const text = ['$GPRMC,130500.00,A,4046.08572,N,07358.87242,W,1.0,10.0,140626,,,A', '$GPRMC,130501.00,A,4046.08600,N,07358.87200,W,1.0,10.0,140626,,,A', ''].join('\n');
    const p = parseNmea(text);
    expect(p.cols.n).toBe(2);
    expect(p.problems).toEqual([]);
  });

  it('keeps fixes that go back in time and far jumps, in the file\'s order, and notes the first', () => {
    // Both were dropped: the app judged them wrong. Raw data stays as the file has it (the user's rule).
    const near = (k: number) => (4046.08572 + k * 0.001).toFixed(5);
    const lines = [0, 1, 2, 3, 4, 5].map((k) => rmc(`13050${k}.00`, near(k)));
    lines.splice(3, 0, rmc('130501.50', near(1)));
    lines[5] = rmc('130504.00', '4058.00000');
    const p = parseNmea(lines.join('\n') + '\n');
    expect(p.cols.n).toBe(7);
    expect([...p.cols.t].map((t) => (t - p.cols.t[0]) / 1000)).toEqual([0, 1, 2, 1.5, 3, 4, 5]);
    expect(p.notes).toContainEqual({ kind: 'outOfOrder', count: 1, line: 4 });
    expect(p.cols.lat[5]).toBeCloseTo(40 + 58 / 60, 6);
    expect(p.problems).toEqual([]);
  });

  it('notes satellites-in-view sentences as ignored', () => {
    const p = parseNmea([rmc('130500.00'), s('GPGSV,3,1,12,02,45,120,38'), ''].join('\n'));
    expect(p.notes).toContainEqual({ kind: 'ignored', fields: ['satsInView'] });
  });

  it('handles Windows line endings', () => {
    const p = parseNmea([rmc('130500.00'), gga('130500.00'), ''].join('\r\n'));
    expect(p.cols.n).toBe(1);
    expect(p.problems).toEqual([]);
  });

  it('takes the position from the sentence read last, however RMC and GGA write it', () => {
    // A GGA position written exactly as RMC's isn't read again: these say what it has to come to.
    const at = (...lines: string[]) => { const c = parseNmea(lines.join('\n') + '\n').cols; return [c.lat[0], c.lon[0]]; };
    const deg = (d: number, m: number) => d + m / 60;
    const fine = gga('130500.00', 1, '09', '0.9', '25.4', '-32.6', '4046.085724', '07358.872416');
    expect(at(rmc('130500.00'), gga('130500.00'))).toEqual([deg(40, 46.08572), -deg(73, 58.87242)]);
    // GGA with more digits, after RMC or before it.
    expect(at(rmc('130500.00'), fine)).toEqual([deg(40, 46.085724), -deg(73, 58.872416)]);
    expect(at(fine, rmc('130500.00'))).toEqual([deg(40, 46.08572), -deg(73, 58.87242)]);
    // A GGA without a position leaves RMC's. After a second RMC elsewhere, a GGA as the first RMC wrote it moves it back.
    expect(at(rmc('130500.00'), gga('130500.00', 1, '09', '0.9', '25.4', '-32.6', '', ''))).toEqual([deg(40, 46.08572), -deg(73, 58.87242)]);
    expect(at(rmc('130500.00'), rmc('130500.00', '4046.09000'), gga('130500.00'))).toEqual([deg(40, 46.08572), -deg(73, 58.87242)]);
    // An RMC read again without its stray byte: the GGA after it is compared with the cleaned line.
    const stray = rmc('130500.00').replace('A,4046', 'A,40\u000046');
    expect(at(stray, gga('130500.00'))).toEqual([deg(40, 46.08572), -deg(73, 58.87242)]);
    expect(at(stray, gga('130500.00', 1, '09', '0.9', '25.4', '-32.6', '4046.08573'))).toEqual([deg(40, 46.08573), -deg(73, 58.87242)]);
  });

  describe('GNS, the fix of receivers using several satellite systems', () => {
    // NMEA 4.10's layout: mode letters (one per system), satellites, HDOP, altitude, geoid, then the age and station
    // of corrections, and a navigational status (V: "none given", as receivers write it).
    const gns = (tod: string, mode = 'AA', sats = '14', hdop = '0.8', alt = '25.4', lat = '4046.08572', lon = '07358.87242', talker = 'GN') =>
      s(`${talker}GNS,${tod},${lat},N,${lon},W,${mode},${sats},${hdop},${alt},-32.6,,,V`);
    const read = (...lines: string[]) => parseNmea(lines.join('\n') + '\n');

    it('reads elevation, HDOP, satellites, the geoid and the fix type from it, as from GGA', () => {
      const p = read(rmc('130500.00'), gns('130500.00'));
      expect(p.cols.n).toBe(1);
      expect(p.cols.ele[0]).toBeCloseTo(25.4);
      expect(p.cols.geoid[0]).toBeCloseTo(-32.6);
      expect(p.cols.hdop[0]).toBeCloseTo(0.8);
      expect(p.cols.sats[0]).toBe(14);
      expect([...p.cols.fixq]).toEqual([1]);
      expect(p.fields).toEqual(expect.arrayContaining(['ele', 'hdop', 'sats', 'fix', 'geoid']));
      expect(p.problems).toEqual([]);
      // Without RMC or GGA, a log of GNS alone opens, as one of GGA alone does: positions without a date.
      const alone = read(gns('130500.00'), gns('130501.00', 'AA', '14', '0.8', '25.4', '4046.08600'));
      expect(alone.cols.n).toBe(2);
      expect(alone.cols.lat[1]).toBeCloseTo(40 + 46.086 / 60, 7);
      expect(alone.cols.lon[1]).toBeCloseTo(-(73 + 58.87242 / 60), 7);
      expect(alone.notes).toContainEqual({ kind: 'noDate' });
      // Positions without a time: a log without times, kept in the file's order, as for GGA; no fix is no log.
      const timeless = read(gns(''), gns('', 'AA', '14', '0.8', '25.4', '4046.08600'));
      expect([timeless.cols.n, timeless.timeless, timeless.problems]).toEqual([2, true, []]);
      expect(timeless.notes).toContainEqual({ kind: 'noTimes' });
      expect(timeless.fields).not.toContain('time');
      expect(read(gns('', 'NN')).problems).toEqual([{ kind: 'noFixes' }]);
    });

    it('takes the fix type from its mode letters', () => {
      const types = (...modes: string[]) => [...read(...modes.map((m, i) => gns(`1305${String(i).padStart(2, '0')}.00`, m))).cols.fixq];
      // A GPS fix in any system (A); corrected in any (D, P, or RTK: R, F); estimated (E), entered by hand (M) or
      // simulated (S), labelled as the file says.
      expect(types('AA', 'AN', 'NA', 'A', 'DA', 'AD', 'NR', 'FA', 'PN', 'EN', 'E', 'M', 'S')).toEqual([1, 1, 1, 1, 2, 2, 2, 2, 2, 3, 3, 4, 5]);
      // No system with a fix: none, noted as void.
      const none = read(gns('130500.00', 'NN'), gns('130501.00'));
      expect(none.cols.n).toBe(1);
      expect(none.notes).toContainEqual({ kind: 'void', count: 1 });
    });

    it('reads the combined fix, not the ones of each system', () => {
      // After the combined fix (talker GN), receivers may write one for each system, giving only its satellites.
      const perSystem = [s('GPGNS,130500.00,,,,,,08,,,,,,V'), s('GLGNS,130500.00,,,,,,06,,,,,,V')];
      for (const lines of [[gns('130500.00'), ...perSystem], [...perSystem, gns('130500.00')]]) {
        const p = read(...lines);
        expect(p.cols.n).toBe(1);
        expect(p.cols.sats[0]).toBe(14);
        expect(p.notes.find((n) => n.kind === 'void')).toBeUndefined();
      }
      // One system's own fix, with a position, doesn't replace the combined one, written before it or after.
      const gpsOnly = gns('130500.00', 'A', '08', '1.2', '27.0', '4046.08700', '07358.87300', 'GP');
      for (const lines of [[gns('130500.00'), gpsOnly], [gpsOnly, gns('130500.00')]]) {
        const c = read(...lines).cols;
        expect(c.lat[0]).toBe(40 + 46.08572 / 60);
        expect(c.sats[0]).toBe(14);
        expect(c.ele[0]).toBeCloseTo(25.4);
      }
    });

    it('reads GGA, not GNS, where a receiver writes both', () => {
      const both = [gga('130500.00', 1, '09', '0.9', '25.4'), gns('130500.00', 'DA', '14', '0.8', '26.0')];
      for (const lines of [both, both.toReversed()]) {
        const c = read(...lines).cols;
        expect([c.sats[0], c.fixq[0]]).toEqual([9, 1]);
        expect(c.hdop[0]).toBeCloseTo(0.9);
        expect(c.ele[0]).toBeCloseTo(25.4);
      }
    });
  });

  describe('fixtures', () => {
    it('reads the synthetic Central Park log cleanly', () => {
      const p = parseNmea(fixture('central-park-loop.nmea'));
      expect(p.cols.n).toBeGreaterThan(1000);
      expect(p.problems).toEqual([]);
      expect(p.cols.fixq.some((q) => q === 2)).toBe(true);
    });

    it('reports every kind of damage in damaged.nmea', () => {
      const p = parseNmea(fixture('damaged.nmea'));
      const kinds = p.problems.map((x) => x.kind).sort();
      expect(kinds).toEqual(['checksum', 'garbage', 'glued', 'truncated']);
      // Its fix that goes back in time is kept, in the file's order (and so is its far jump).
      expect(p.notes.find((x) => x.kind === 'outOfOrder')).toMatchObject({ count: 1 });
      expect(p.cols.n).toBeGreaterThan(100);
    });

    it('reads a log that crosses midnight UTC', () => {
      const p = parseNmea(fixture('hudson-greenway-evening.log'));
      expect(p.notes).toContainEqual({ kind: 'midnight' });
      for (let i = 1; i < p.cols.n; i++) expect(p.cols.t[i]).toBeGreaterThan(p.cols.t[i - 1]);
    });
  });
});
