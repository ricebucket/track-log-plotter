import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { detectFormat, MAX_BYTES, parseText, transferables } from '../../src/parse/index';
import { nmeaChecksum, parseNmea } from '../../src/parse/nmea';
import { noteText } from '../../src/ui/labels';
import { explain } from '../../src/ui/computedText';
import { translate } from '../../src/i18n/i18n';
import { fixture, fixtureNames } from '../helpers/fixtures';

describe('loading files', () => {
  it('detects the format from the content first', () => {
    expect(detectFormat('<?xml?><gpx version="1.1">', 'track.txt')).toBe('gpx');
    expect(detectFormat('$GPRMC,1', 'track.gpx')).toBe('nmea');
    expect(detectFormat('$GNGGA,1', 'x.LOG')).toBe('nmea');
    expect(detectFormat('hello', 'x.csv')).toBeNull();
  });

  it('loads every fixture', () => {
    for (const name of fixtureNames()) {
      const r = parseText(fixture(name), name);
      expect(r.ok, name).toBe(true);
    }
  });

  it('refuses empty, unknown and oversized files', () => {
    expect(parseText('', 'a.gpx')).toEqual({ ok: false, file: 'a.gpx', error: 'empty' });
    expect(parseText('just words', 'a.csv')).toEqual({ ok: false, file: 'a.csv', error: 'unknownFormat' });
    expect(parseText('$GPGSV,1,1,00', 'a.nmea')).toEqual({ ok: false, file: 'a.nmea', error: 'empty' });
    expect(parseText('x', 'big.gpx', MAX_BYTES + 1)).toEqual({ ok: false, file: 'big.gpx', error: 'tooBig' });
  });

  it('opens an NMEA log with positions but no times, in the file\'s order, without a timeline', () => {
    const sentence = (body: string) => `$${body}*${nmeaChecksum(body)}`;
    // GLL as NMEA before version 2 writes it: a position, without a time. It was refused; raw data is kept.
    const gll = (lat: string) => sentence(`GPGLL,${lat},N,07358.87242,W`);
    const r = parseText([gll('4046.08572'), gll('4046.08600'), ''].join('\n'), 'old.nmea');
    expect(r.ok && [r.track.cols.n, r.track.timeless, r.track.notes.some((n) => n.kind === 'noDate')]).toEqual([2, true, false]);
    // Times without positions, and positions a sentence calls void, are no fixes.
    const gga = sentence('GPGGA,130500.00,,,,,0,00,99.99,,,,,,');
    const voidRmc = sentence('GPRMC,,V,4046.08572,N,07358.87242,W,,,140626,,,N');
    expect(parseText([gga, voidRmc, ''].join('\n'), 'void.nmea')).toEqual({ ok: false, file: 'void.nmea', error: 'empty' });
  });

  it('accepts a UTF-8 byte-order mark', () => {
    const r = parseText('﻿' + fixture('roosevelt-island-run.gpx'), 'bom.gpx');
    expect(r.ok).toBe(true);
  });

  it('notes derived speed, relative HDOP and gaps', () => {
    const run = parseText(fixture('central-park-loop-vendor.gpx'), 'b.gpx');
    expect(run.ok && run.track.notes.map((n) => n.kind)).toEqual(expect.arrayContaining(['hdopRelative', 'speedUnit']));
    const cut = parseText(fixture('central-park-loop-truncated.nmea'), 'a.nmea');
    expect(cut.ok && cut.track.problems).toEqual([expect.objectContaining({ kind: 'truncated', chars: 28 })]);
  });

  it('says how much speed a file gives when speed is worked out from positions anyway, and when it gives none', () => {
    const speedNotes = (text: string, name: string) => {
      const r = parseText(text, name);
      if (!r.ok) throw new Error(r.error);
      return r.track.notes.filter((n) => n.kind === 'speedDerived' || n.kind === 'speedPartial');
    };
    const sentence = (body: string) => `$${body}*${nmeaChecksum(body)}`;
    // A walk in Central Park, 30 s: GGA each second, and RMC (which carries speed) every third second.
    const lines: string[] = [];
    for (let i = 0; i < 30; i++) {
      const hms = `1305${String(i).padStart(2, '0')}.00`, lat = `4046.${String(8572 + i * 30).padStart(5, '0')}`;
      if (i % 3 === 0) lines.push(sentence(`GPRMC,${hms},A,${lat},N,07358.87242,W,1.1,0.0,140626,,,A`));
      lines.push(sentence(`GPGGA,${hms},${lat},N,07358.87242,W,1,09,0.9,25.4,M,-32.6,M,,`));
    }
    expect(speedNotes(lines.join('\n') + '\n', 'walk.nmea')).toEqual([{ kind: 'speedPartial', percent: 33 }]);
    // GPX with speed at 4 of each 10 points.
    const pts = Array.from({ length: 50 }, (_, i) =>
      `<trkpt lat="${(40.78 + i * 0.00001).toFixed(5)}" lon="-73.965"><time>2026-06-14T13:05:${String(i).padStart(2, '0')}Z</time>${i % 10 < 4 ? '<speed>1.1</speed>' : ''}</trkpt>`);
    const gpx = `<?xml version="1.0"?><gpx version="1.0" creator="Test"><trk><trkseg>${pts.join('')}</trkseg></trk></gpx>`;
    expect(speedNotes(gpx, 'walk.gpx')).toEqual([{ kind: 'speedPartial', percent: 40 }]);
    // No speed at all: the note as before. Speed at half the fixes or more: speed from the file, and no note.
    expect(speedNotes(lines.filter((l) => l.includes('GGA')).join('\n') + '\n', 'walk.nmea')).toEqual([{ kind: 'speedDerived' }]);
    expect(speedNotes(gpx.replace(/<\/time><\/trkpt>/g, '</time><speed>1.1</speed></trkpt>'), 'walk.gpx')).toEqual([]);
    expect(noteText({ kind: 'speedPartial', percent: 33 })).toBe('The file gives speed at only 33% of fixes, so speed is worked out from positions and times.');
    expect(translate('zh', 'note.speedPartial', { n: 33 })).toBe('文件只在 33% 的定位点上给出速度，因此速度根据位置和时间计算。');
    // The calculator's explanation beside speed says the same: "This file has no speed" was wrong for these.
    const partial = parseText(gpx, 'walk.gpx'), none = parseText(lines.filter((l) => l.includes('GGA')).join('\n') + '\n', 'walk.nmea');
    if (!partial.ok || !none.ok) throw new Error('not read');
    expect(explain.speedDerived(partial.track)).toBe('This file gives speed at only 40% of its fixes, so speed is worked out from the distance and time between neighboring fixes.');
    expect(explain.speedDerived(none.track)).toBe('This file has no speed, so speed is worked out from the distance and time between neighboring fixes.');
    expect(explain.maxSpeed(true, partial.track)).toContain('only 40% of its fixes');
  });

  it('lists the typed-array buffers to transfer', () => {
    const r = parseText(fixture('roosevelt-island-run.gpx'), 'c.gpx');
    expect(transferables(r).length).toBeGreaterThan(10);
    expect(transferables({ ok: false, file: 'x', error: 'empty' })).toEqual([]);
  });
});

describe('NMEA round trip (property)', () => {
  const coord = (v: number, deg: number) => {
    const a = Math.abs(v), d = Math.floor(a);
    return String(d).padStart(deg, '0') + ((a - d) * 60).toFixed(5).padStart(8, '0');
  };
  it('reads back any position inside New York City', () => {
    fc.assert(fc.property(
      fc.double({ min: 40.5, max: 40.9, noNaN: true }),
      fc.double({ min: -74.2, max: -73.7, noNaN: true }),
      fc.integer({ min: 0, max: 86_399 }),
      (lat, lon, tod) => {
        const hh = String(Math.floor(tod / 3600)).padStart(2, '0');
        const mm = String(Math.floor((tod % 3600) / 60)).padStart(2, '0');
        const ss = String(tod % 60).padStart(2, '0');
        const body = `GNRMC,${hh}${mm}${ss}.00,A,${coord(lat, 2)},N,${coord(lon, 3)},W,1.0,,140626,,,A,V`;
        const p = parseNmea(`$${body}*${nmeaChecksum(body)}\n`);
        expect(p.cols.n).toBe(1);
        expect(p.cols.lat[0]).toBeCloseTo(lat, 6);
        expect(p.cols.lon[0]).toBeCloseTo(lon, 6);
        expect(p.cols.t[0]).toBe(Date.UTC(2026, 5, 14) + tod * 1000);
      },
    ));
  });

  it('never throws on arbitrary lines', () => {
    fc.assert(fc.property(fc.array(fc.string()), (lines) => {
      const p = parseNmea(lines.map((l) => '$GN' + l).join('\n'));
      expect(p.cols.n).toBeGreaterThanOrEqual(0);
    }));
  });
});
