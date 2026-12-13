// @vitest-environment happy-dom
// Heart rate, the step count and the logger's estimated accuracies in the interface: offered in the color and halo
// picker beside their kin, listed on the fix card, and ticked among the properties' fields.
import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/preact';
import { App } from '../../src/ui/App';
import * as S from '../../src/state/store';
import { tipXY } from '../../src/map/bridge';
import { parseText } from '../../src/parse/index';
import type { LoadedTrack } from '../../src/model/types';
import { load } from '../helpers/fixtures';
import { idOf } from '../helpers/letters';

const NoMap = () => <div data-testid="map" />;
const T0 = Date.UTC(2026, 5, 14, 13, 5, 0);

/** A walk north from Central Park with HDOP, heart rate 90–129, a running step count, and accuracies in meters. */
function walk(): LoadedTrack {
  const pts = Array.from({ length: 40 }, (_, i) => `<trkpt lat="${(40.78 + i * 0.00001).toFixed(5)}" lon="-73.96500"><ele>20</ele><time>${new Date(T0 + i * 1000).toISOString()}</time><hdop>1.2</hdop>`
    + `<extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${90 + i}</gpxtpx:hr></gpxtpx:TrackPointExtension><x:steps>${i * 2}</x:steps><x:hacc>${3 + i}</x:hacc><x:vacc>${1.5 + i / 2}</x:vacc></extensions></trkpt>`);
  const r = parseText(`<?xml version="1.0"?><gpx version="1.1" creator="Test" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v2" xmlns:x="https://example.com/x"><trk><trkseg>${pts.join('')}</trkseg></trk></gpx>`, 'walk.gpx');
  if (!r.ok) throw new Error(r.error);
  return r.track;
}

beforeEach(() => {
  S.resetForTests();
  tipXY.value = null;
});

describe('heart rate, steps and the estimated accuracies', () => {
  it('are offered for the color and the halo, the accuracies beside HDOP, heart rate and steps last', () => {
    S.addLoaded([walk()]);
    render(<App Map={NoMap} />);
    act(() => { S.picker.value = { id: idOf('A') }; });
    const names = [...document.querySelectorAll('.settings-sheet .opt-name')].map((x) => x.textContent);
    const hdop = names.indexOf('HDOP');
    expect(hdop).toBeGreaterThanOrEqual(0);
    expect(names.slice(hdop + 1, hdop + 3)).toEqual(['Horizontal accuracy (m)', 'Vertical accuracy (m)']);
    expect(names.slice(-3)).toEqual(['Heart rate (bpm)', 'Step count', 'None']);
    act(() => { (screen.getByRole('radio', { name: 'Heart rate as the line color' }) as HTMLInputElement).click(); });
    expect(S.items.value[0].color).toBe('hr');
    act(() => { (screen.getByRole('radio', { name: 'Horizontal accuracy as the halo' }) as HTMLInputElement).click(); });
    expect(S.items.value[0].halo).toBe('hacc');
  });

  it('are listed on the fix card with their units', () => {
    S.addLoaded([walk()]);
    act(() => { S.cursorT.value = T0 + 5000; tipXY.value = { x: 400, y: 300 }; });
    render(<App Map={NoMap} />);
    const rows = Object.fromEntries([...document.querySelectorAll('.tooltip .tip-rows > div')].map((d) => [d.querySelector('dt')!.textContent, d.querySelector('dd')!.textContent]));
    expect(rows).toMatchObject({ 'Horizontal accuracy': '8 m', 'Vertical accuracy': '4 m', 'Heart rate': '95 bpm', 'Step count': '10' });
  });

  it('are ticked among the fields in the properties, and left unticked for a log without them', () => {
    S.addLoaded([walk(), load('central-park-loop.nmea')]);
    render(<App Map={NoMap} />);
    const chips = () => Object.fromEntries([...document.querySelectorAll('.chips .chip')].map((c) => [c.textContent!.replace(/^[✓–]|(not )?in this file$/g, ''), c.classList.contains('is-on')]));
    act(() => S.openDetails(idOf('A')));
    expect(chips()).toMatchObject({ 'Heart rate': true, 'Step count': true, 'Horizontal accuracy': true, 'Vertical accuracy': true });
    act(() => S.openDetails(idOf('B')));
    expect(chips()).toMatchObject({ 'Heart rate': false, 'Step count': false, 'Horizontal accuracy': false, 'Vertical accuracy': false });
  });
});
