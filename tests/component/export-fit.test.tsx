// @vitest-environment happy-dom
// The selected card's last row: Properties, Export and Remove. Export shows its label only where it fits whole beside
// the others; elsewhere it's just its icon. happy-dom lays nothing out, so the labels' widths come from a stand-in for
// the browser's layout, with the row's measurements in the web font: 271 px wide, of which the buttons' edges, icons and
// gaps take 159 px with Export's label (126 px as its icon) and Remove? another 48 px; text 6.1 px a letter, 12.5 px a
// Chinese character.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/preact';
import { App } from '../../src/ui/App';
import * as S from '../../src/state/store';
import { load } from '../helpers/fixtures';

const NoMap = () => <div data-testid="map" />;
const row = () => document.querySelector('.track-row.is-selected .card-actions') as HTMLElement;
const isIcon = () => row().hasAttribute('data-export-icon');

let rowW = 271;
let scale = 1; // the font's width, against the web font's
let resized: (() => void)[] = [];
let disconnected = 0;

/** A label's width as its text would take, and as the row gives it room. */
function layout(label: HTMLElement): { need: number; given: number } {
  const card = label.closest('.card-actions');
  const text = (el: Element) => [...(el.textContent ?? '')].reduce((w, c) => w + (c >= '⺀' ? 12.5 : 6.1) * scale, 0);
  if (!card) return { need: 0, given: 0 };
  const icon = card.hasAttribute('data-export-icon'), asking = !!card.querySelector('.is-asking');
  const room = rowW - (icon ? 126 : 159) - (asking ? 48 : 0);
  const need = text(label);
  // As its icon, Export's label is hidden from view, and Properties' has the rest of the room.
  if (icon) return label.closest('.export') ? { need, given: 1 } : { need, given: Math.min(need, room) };
  const all = [...card.querySelectorAll('.btn-label')].reduce((w, l) => w + text(l), 0);
  return { need, given: all <= room ? need : (need * room) / all };
}

beforeEach(() => {
  S.resetForTests();
  rowW = 271;
  scale = 1;
  resized = [];
  disconnected = 0;
  vi.stubGlobal('ResizeObserver', class {
    constructor(private cb: () => void) {}
    observe() { resized.push(() => this.cb()); }
    unobserve() {}
    disconnect() { disconnected++; }
  });
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('btn-label') ? Math.round(layout(this).need) : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('btn-label') ? Math.round(layout(this).given) : 0;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function openLog(name: string) {
  S.addLoaded([load(name)]);
  return render(<App Map={NoMap} />);
}

describe("the selected card's last row", () => {
  it('keeps Export\'s label beside a plain "Properties", where both fit', () => {
    openLog('roosevelt-island-run.gpx');
    expect(screen.getByRole('button', { name: 'Properties' })).toBeTruthy();
    expect(isIcon()).toBe(false);
  });

  it('gives Export\'s label up beside "Properties & time zone", which then fits whole; Export is still Export', () => {
    openLog('roosevelt-island-run.csv');
    const props = screen.getByRole('button', { name: 'Properties & time zone' });
    expect(isIcon()).toBe(true);
    const label = props.querySelector('.btn-label') as HTMLElement;
    expect(label.scrollWidth).toBe(label.clientWidth);
    // Its label, hidden from view, still names it, and it still opens the menu.
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    expect(screen.getByRole('menu', { name: 'Export as' })).toBeTruthy();
  });

  it('gives Export\'s label up while Remove? asks, and takes it back when it stops asking', () => {
    openLog('roosevelt-island-run.gpx');
    fireEvent.click(screen.getByRole('button', { name: 'Remove this track' }));
    expect(screen.getByRole('button', { name: 'Remove?' })).toBeTruthy();
    expect(isIcon()).toBe(true);
    fireEvent.blur(screen.getByRole('button', { name: 'Remove?' }));
    expect(isIcon()).toBe(false);
  });

  it('checks again in another language: in Chinese both labels fit beside 属性与时区, until 移除？ asks', () => {
    openLog('roosevelt-island-run.csv');
    expect(isIcon()).toBe(true);
    act(() => { S.lang.value = 'zh'; });
    expect(screen.getByRole('button', { name: '属性与时区' })).toBeTruthy();
    expect(isIcon()).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '移除这条轨迹' }));
    expect(isIcon()).toBe(true);
  });

  it('checks again when the row is wider or narrower: the label comes back with the room, and goes with it', () => {
    openLog('roosevelt-island-run.csv');
    expect(isIcon()).toBe(true);
    rowW = 471;
    act(() => { for (const f of resized) f(); });
    expect(isIcon()).toBe(false);
    rowW = 271;
    act(() => { for (const f of resized) f(); });
    expect(isIcon()).toBe(true);
  });

  it('checks again when a font arrives: a wider one leaves no room for Export\'s label beside "Properties"', () => {
    const fonts = new EventTarget();
    Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
    try {
      const { unmount } = openLog('roosevelt-island-run.gpx');
      expect(isIcon()).toBe(false);
      scale = 1.3;
      act(() => { fonts.dispatchEvent(new Event('loadingdone')); });
      expect(isIcon()).toBe(true);
      // Gone with the card: it no longer listens, nor watches the row's width.
      const off = vi.spyOn(fonts, 'removeEventListener');
      unmount();
      expect(off).toHaveBeenCalledWith('loadingdone', expect.any(Function));
      expect(disconnected).toBeGreaterThan(0);
    } finally {
      delete (document as unknown as { fonts?: EventTarget }).fonts;
    }
  });

  it('fits the row where the browser has no ResizeObserver', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    openLog('roosevelt-island-run.csv');
    expect(isIcon()).toBe(true);
  });
});
