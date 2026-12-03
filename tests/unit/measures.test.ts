// The measures read from extension fields: heart rate, the step count, and the logger's own estimate of its
// horizontal and vertical accuracy. Each colors or haloes a track like the others, from the file's values.
import { beforeEach, describe, expect, it } from 'vitest';
import { parseText } from '../../src/parse/index';
import { buildScale, stepOf, valueAt } from '../../src/color/scale';
import { palette, SINGLE } from '../../src/color/palettes';
import { defaultsFor, measuresOf } from '../../src/state/logic';
import { fixAt } from '../../src/state/inspect';
import { graphRange } from '../../src/ui/timelineMath';
import { measureTitle, stepLabels, unitOf, valueText } from '../../src/ui/labels';
import * as S from '../../src/state/store';
import type { LoadedTrack } from '../../src/model/types';

const T0 = Date.UTC(2026, 5, 14, 13, 5, 0);
const iso = (s: number) => new Date(T0 + s * 1000).toISOString().replace('.000Z', 'Z');
interface Ext { hr?: number; steps?: number; hacc?: number; vacc?: number; hdop?: number }
/** A walk north from Central Park, one fix a second, each with the extension fields given. */
function walk(ext: (i: number) => Ext, n = 40): LoadedTrack {
  const pts = Array.from({ length: n }, (_, i) => {
    const e = ext(i);
    const tpx = e.hr === undefined ? '' : `<gpxtpx:TrackPointExtension><gpxtpx:hr>${e.hr}</gpxtpx:hr></gpxtpx:TrackPointExtension>`;
    const own = ['steps', 'hacc', 'vacc'].filter((k) => e[k as keyof Ext] !== undefined).map((k) => `<x:${k}>${e[k as keyof Ext]}</x:${k}>`).join('');
    return `<trkpt lat="${(40.78 + i * 0.00001).toFixed(5)}" lon="-73.96500"><ele>20</ele><time>${iso(i)}</time>${e.hdop === undefined ? '' : `<hdop>${e.hdop}</hdop>`}${tpx || own ? `<extensions>${tpx}${own}</extensions>` : ''}</trkpt>`;
  });
  const text = `<?xml version="1.0"?><gpx version="1.1" creator="Test" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v2" xmlns:x="https://example.com/x"><trk><trkseg>${pts.join('')}</trkseg></trk></gpx>`;
  const r = parseText(text, 'walk.gpx');
  if (!r.ok) throw new Error(r.error);
  return r.track;
}
/** Heart rate 90–129, the steps a running total, accuracies 3–42 m and 1.5–21 m. */
const full = () => walk((i) => ({ hr: 90 + i, steps: i * 2, hacc: 3 + i, vacc: 1.5 + i / 2 }));

beforeEach(() => S.resetForTests());

describe('reading them', () => {
  it('reads each as the file gives it, and offers it as a measure', () => {
    const tr = full();
    expect(tr.fields).toEqual(expect.arrayContaining(['hr', 'steps', 'hacc', 'vacc']));
    expect([...measuresOf(tr)]).toEqual(expect.arrayContaining(['hacc', 'vacc', 'hr', 'steps']));
    expect([valueAt(tr, 'hr', 5), valueAt(tr, 'steps', 5), valueAt(tr, 'hacc', 5), valueAt(tr, 'vacc', 5)]).toEqual([95, 10, 8, 4]);
    const f = fixAt(tr, T0 + 5000)!;
    expect([f.hr, f.steps, f.hacc, f.vacc]).toEqual([95, 10, 8, 4]);
  });

  it('keeps heart rates and step counts for the shared color steps, as it does heights', () => {
    const d = full().derived;
    expect([d.hrSpread[0], d.hrSpread[d.hrSpread.length - 1]]).toEqual([90, 129]);
    expect([d.stepsSpread[0], d.stepsSpread[d.stepsSpread.length - 1]]).toEqual([0, 78]);
    // None without the field.
    const none = walk(() => ({}), 5).derived;
    expect([none.hrSpread.length, none.stepsSpread.length, none.has.hr, none.has.hacc]).toEqual([0, 0, false, false]);
  });

  it('puts the logger\'s horizontal accuracy in the halo of a track without HDOP, and HDOP first where it has both', () => {
    expect(defaultsFor(full()).halo).toBe('hacc');
    expect(defaultsFor(walk((i) => ({ hdop: 1.2, hacc: 3 + i }))).halo).toBe('hdop');
  });
});

describe('their steps', () => {
  it('step the accuracies at 5, 10 and 20 m, or 15, 30 and 60 ft', () => {
    const tr = full();
    const m = buildScale('hacc', [tr]);
    expect([m.steps, m.edges]).toEqual([4, [5, 10, 20]]);
    expect([4, 7, 15, 30].map((v) => stepOf(m, v))).toEqual([0, 1, 2, 3]);
    const ft = buildScale('vacc', [tr], 3.28084);
    expect(ft.edges).toEqual([15, 30, 60]);
    // 4 m is 13 ft, 5 m is 16 ft.
    expect([4, 5, 10, 19].map((v) => stepOf(ft, v))).toEqual([0, 1, 2, 3]);
    expect(stepLabels(m)).toEqual(['< 5', '5–10', '10–20', '≥ 20']);
  });

  it('step heart rate and the step count from the shown tracks\' values, in five', () => {
    const tr = full();
    // Four edges rising inside the track's values: its lowest in the first step, its highest in the top one.
    for (const [key, lo, hi] of [['hr', 90, 129], ['steps', 0, 78]] as const) {
      const s = buildScale(key, [tr]);
      expect(s.steps, key).toBe(5);
      expect(s.edges, key).toHaveLength(4);
      for (let k = 1; k < 4; k++) expect(s.edges[k], key).toBeGreaterThan(s.edges[k - 1]);
      expect(s.edges[0], key).toBeGreaterThanOrEqual(lo);
      expect(s.edges[3], key).toBeLessThanOrEqual(hi);
      expect([stepOf(s, lo), stepOf(s, hi)], key).toEqual([0, 4]);
    }
  });

  it('color the accuracies with the quality colors, as HDOP is', () => {
    expect(palette(0, 'hacc', false, true)).toEqual(SINGLE.qual.light4);
    expect(palette(1, 'vacc', true, false)).toEqual(palette(1, 'hdop', true, false));
    expect(palette(0, 'hr', false, true)).toEqual(SINGLE.mag.light5);
  });
});

describe('their words', () => {
  it('give units and values', () => {
    expect([unitOf('hr'), unitOf('steps'), unitOf('hacc'), unitOf('vacc')]).toEqual(['bpm', '', 'm', 'm']);
    expect([valueText('hr', 94), valueText('steps', 1234), valueText('hacc', 15.83), valueText('vacc', 1.12)]).toEqual(['94 bpm', '1,234', '16 m', '1 m']);
    expect([measureTitle('hr'), measureTitle('steps'), measureTitle('hacc')]).toEqual(['Heart rate (bpm)', 'Steps', 'Horizontal accuracy (m)']);
    S.units.value = 'imperial';
    expect([unitOf('hacc'), valueText('hacc', 15.83), measureTitle('vacc')]).toEqual(['ft', '52 ft', 'Vertical accuracy (ft)']);
    S.lang.value = 'zh';
    expect([valueText('hr', 94), measureTitle('hacc')]).toEqual(['94 次/分', '水平精度（英尺）']);
  });

  it('draw a heart rate graph over the values in view, as elevation is, not from zero', () => {
    expect(graphRange('hr', 84, 108)).toEqual([81.6, 108]);
    expect(graphRange('hacc', 4, 117)).toEqual([0, 117]);
    expect(graphRange('steps', 1, 9)).toEqual([0, 9]);
  });
});
