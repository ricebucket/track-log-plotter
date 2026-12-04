// @vitest-environment happy-dom
// Escape closes what is open on top first and keeps the key: a menu, a list
// or an explanation closes, and select mode stays on until the next Escape.
import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/preact';
import { App } from '../../src/ui/App';
import * as S from '../../src/state/store';
import { hint } from '../../src/ui/Computed';
import { load } from '../helpers/fixtures';
import { idOf, lettersOf } from '../helpers/letters';

const NoMap = () => <div data-testid="map" />;
const rowBox = (letter: string) => screen.getByRole('checkbox', { name: new RegExp(`^Select track ${letter}:`) });
const escape = (el: Element | Document = document.activeElement ?? document.body) => fireEvent.keyDown(el, { key: 'Escape' });

beforeEach(() => {
  S.resetForTests();
  hint.value = null;
});

function twoTracks() {
  S.addLoaded([load('central-park-loop.nmea'), load('roosevelt-island-run.gpx')]);
  render(<App Map={NoMap} />);
}

describe('Escape in select mode', () => {
  it('closes the time zone list opened after select mode began, and keeps select mode', () => {
    twoTracks();
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    fireEvent.click(rowBox('A'));
    act(() => { S.zoneOpen.value = true; });
    escape(screen.getByRole('searchbox'));
    expect(S.zoneOpen.value).toBe(false);
    expect([S.selecting.value, lettersOf(S.ticked.value)]).toEqual([true, ['A']]);
    escape();
    expect(S.selecting.value).toBe(false);
  });

  it('closes the Options menu opened after select mode began, and keeps select mode', () => {
    twoTracks();
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    act(() => { S.basemapOpen.value = true; });
    escape();
    expect([S.basemapOpen.value, S.selecting.value]).toEqual([false, true]);
  });

  it('closes a list open before select mode began (Select pressed from the keyboard), and keeps select mode', () => {
    twoTracks();
    act(() => { S.zoneOpen.value = true; });
    // A click with no pointer press first, as Enter on the button gives: the list stays open.
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    fireEvent.click(rowBox('B'));
    expect(S.zoneOpen.value).toBe(true);
    escape(screen.getByRole('searchbox'));
    expect(S.zoneOpen.value).toBe(false);
    expect([S.selecting.value, lettersOf(S.ticked.value)]).toEqual([true, ['B']]);
  });

  it('ends select mode when nothing is open on top', () => {
    twoTracks();
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    escape(document);
    expect(S.selecting.value).toBe(false);
  });
});

describe('Escape and the explanations', () => {
  it("closes a calculator's explanation shown on hover, and one pinned by a click", () => {
    S.addLoaded([load('central-park-loop.nmea')]);
    render(<App Map={NoMap} />);
    const calc = screen.getAllByRole('button', { name: /^Computed by the app:/ })[0];
    fireEvent.mouseEnter(calc);
    expect(screen.getByRole('tooltip')).toBeTruthy();
    escape(document);
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.click(calc);
    expect(hint.value?.pinned).toBe(true);
    escape(calc);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('closes the explanation of an "On the map" switch shown on focus', () => {
    S.addLoaded([load('central-park-loop.nmea')]);
    render(<App Map={NoMap} />);
    const gaps = screen.getByRole('button', { name: 'Gaps' });
    fireEvent.focus(gaps);
    expect(screen.getByRole('tooltip').textContent).toContain('dotted line');
    escape(gaps);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('closes an explanation over a menu first, and the menu with the next Escape', () => {
    // The My Maps how-to shows while its menu item has the focus: one Escape closed it and the whole menu at once.
    S.addLoaded([load('central-park-loop.nmea')]);
    render(<App Map={NoMap} />);
    const button = screen.getByRole('button', { name: 'Open in Google Maps' });
    fireEvent.click(button);
    const myMaps = screen.getByRole('link', { name: /Google My Maps/ });
    myMaps.focus();
    fireEvent.focus(myMaps);
    expect(screen.getByRole('tooltip').textContent).toContain('My Maps');
    escape(myMaps);
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(screen.getByRole('link', { name: /Google My Maps/ })).toBe(myMaps);
    expect(document.activeElement).toBe(myMaps);
    escape(myMaps);
    expect(screen.queryByRole('link', { name: /Google My Maps/ })).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('closes the newest of two open popovers first', () => {
    // Opened from the keyboard, a track's color sheet and the Options menu can both be open: one Escape closed both.
    S.addLoaded([load('central-park-loop.nmea')]);
    render(<App Map={NoMap} />);
    fireEvent.click(screen.getByRole('button', { name: /^Color/ }));
    expect(screen.getByRole('dialog', { name: 'Color, halo and timeline' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Options/ }));
    expect(screen.getByRole('dialog', { name: 'Options' })).toBeTruthy();
    escape();
    expect(screen.queryByRole('dialog', { name: 'Options' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Color, halo and timeline' })).toBeTruthy();
    escape();
    expect(screen.queryByRole('dialog', { name: 'Color, halo and timeline' })).toBeNull();
  });

  it('keeps select mode while an Escape closes an explanation', () => {
    S.addLoaded([load('central-park-loop.nmea')]);
    render(<App Map={NoMap} />);
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    // A calculator in the timeline's lane label (grade), still there in select mode.
    act(() => { S.setMeasure(idOf('A'), 'color', 'grade'); });
    fireEvent.mouseEnter(document.querySelector('.lane-label .computed-btn')!);
    expect(screen.getByRole('tooltip')).toBeTruthy();
    escape(document);
    expect([!!hint.value, S.selecting.value]).toEqual([false, true]);
    escape(document);
    expect(S.selecting.value).toBe(false);
  });
});
