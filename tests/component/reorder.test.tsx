// @vitest-environment happy-dom
// Changing the order of the tracks in select mode: each row's grip drags it up or down the list, or the arrow keys
// move it a place at a time; a screen reader hears where it went. The map draws the top row on top.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/preact';
import { App } from '../../src/ui/App';
import * as S from '../../src/state/store';
import { load } from '../helpers/fixtures';
import { idOf } from '../helpers/letters';

const NoMap = () => <div data-testid="map" />;
/** The list's order, by letter. */
const order = () => S.items.value.map((x) => x.letter);
const grip = (letter: string) => screen.getByRole('button', { name: `Move track ${letter}` });
const rowItem = (letter: string) => document.querySelector(`.track-row[data-letter="${letter}"]`)!.closest('li') as HTMLElement;
const note = () => document.querySelector('.panel [role="status"][aria-live="polite"].sr-only')?.textContent;

/** Three tracks, in select mode. */
function selecting() {
  S.addLoaded([load('central-park-loop.nmea'), load('roosevelt-island-run.gpx'), load('lower-manhattan-walk.gpx')]);
  render(<App Map={NoMap} />);
  fireEvent.click(screen.getByRole('button', { name: 'Select' }));
}

beforeEach(() => S.resetForTests());
afterEach(() => vi.restoreAllMocks());

describe('moving a track in the list', () => {
  it('moves it to a place, within the list, and says where it went', () => {
    S.addLoaded([load('central-park-loop.nmea'), load('roosevelt-island-run.gpx'), load('lower-manhattan-walk.gpx')]);
    S.moveTrack(idOf('C'), 0);
    expect(order()).toEqual(['C', 'A', 'B']);
    expect(S.reorderNote.value).toBe('Track C moved to place 1 of 3.');
    S.moveTrack(idOf('C'), 9);
    expect(order()).toEqual(['A', 'B', 'C']);
    // To its own place, or for a track that isn't there: nothing.
    const before = S.items.value;
    S.moveTrack(idOf('C'), 2);
    S.moveTrack('Z', 0);
    expect(S.items.value).toBe(before);
  });

  it('has the map draw the list from the bottom row up, so the top row is on top', () => {
    S.addLoaded([load('central-park-loop.nmea'), load('roosevelt-island-run.gpx'), load('lower-manhattan-walk.gpx')]);
    expect(S.drawOrder.value.map((x) => x.letter)).toEqual(['C', 'B', 'A']);
    S.moveTrack(idOf('C'), 0);
    expect(S.drawOrder.value.map((x) => x.letter)).toEqual(['B', 'A', 'C']);
    // Hidden tracks aren't drawn.
    S.toggleVisible(idOf('A'));
    expect(S.drawOrder.value.map((x) => x.letter)).toEqual(['B', 'C']);
  });
});

describe('the grip', () => {
  it('shows on each row in select mode only, with more than one track', () => {
    S.addLoaded([load('central-park-loop.nmea')]);
    render(<App Map={NoMap} />);
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    expect(screen.queryByRole('button', { name: 'Move track A' })).toBeNull();
    act(() => S.addLoaded([load('roosevelt-island-run.gpx')]));
    // Its hover text, and help for the keyboard.
    expect(grip('A').getAttribute('title')).toBeTruthy();
    expect(grip('A').getAttribute('aria-describedby')).toBe('tlp-reorder-help');
    expect(document.getElementById('tlp-reorder-help')!.textContent!.trim()).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('button', { name: 'Move track A' })).toBeNull();
  });

  it('moves the track a place with the arrow keys, to either end with Home and End, keeping the keyboard on it', async () => {
    selecting();
    grip('A').focus();
    fireEvent.keyDown(grip('A'), { key: 'ArrowDown' });
    expect(order()).toEqual(['B', 'A', 'C']);
    expect(note()).toBe('Track A moved to place 2 of 3.');
    await vi.waitFor(() => expect(document.activeElement).toBe(grip('A')));
    fireEvent.keyDown(grip('A'), { key: 'End' });
    expect(order()).toEqual(['B', 'C', 'A']);
    fireEvent.keyDown(grip('A'), { key: 'Home' });
    expect(order()).toEqual(['A', 'B', 'C']);
    // Already at the top: nothing moves, and nothing is said again.
    fireEvent.keyDown(grip('A'), { key: 'ArrowUp' });
    expect(order()).toEqual(['A', 'B', 'C']);
    expect(note()).toBe('Track A moved to place 1 of 3.');
  });

  it("doesn't tick the row it's on", () => {
    selecting();
    fireEvent.click(grip('B'));
    expect(S.ticked.value).toEqual([]);
  });

  describe('dragged', () => {
    // Rows 50 px tall with 6 px between them, from 100 px down; the list's pane spans the window.
    beforeEach(() => {
      const real = Element.prototype.getBoundingClientRect;
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        if (this.tagName === 'LI' && this.parentElement?.classList.contains('track-list')) {
          const k = [...this.parentElement.children].indexOf(this), top = 100 + k * 56;
          return { x: 0, y: top, top, left: 0, right: 300, bottom: top + 50, width: 300, height: 50, toJSON: () => ({}) } as DOMRect;
        }
        if (this.classList.contains('panel-body')) return { x: 0, y: 0, top: 0, left: 0, right: 300, bottom: 2000, width: 300, height: 2000, toJSON: () => ({}) } as DOMRect;
        return real.call(this);
      });
    });

    it('moves the row with the pointer, the others making room, and puts it where it is let go', () => {
      selecting();
      fireEvent.pointerDown(grip('A'), { button: 0, pointerId: 1, clientY: 125 });
      expect(rowItem('A').classList.contains('is-dragging')).toBe(true);
      // Down past the middle of B's row (153 px): B moves up a place to make room.
      fireEvent.pointerMove(grip('A'), { pointerId: 1, clientY: 185 });
      expect(rowItem('A').style.transform).toBe('translateY(60px)');
      expect([rowItem('B').style.transform, rowItem('C').style.transform]).toEqual(['translateY(-56px)', '']);
      fireEvent.pointerUp(grip('A'), { pointerId: 1, clientY: 185 });
      expect(order()).toEqual(['B', 'A', 'C']);
      expect(note()).toBe('Track A moved to place 2 of 3.');
      for (const id of ['A', 'B', 'C']) expect(rowItem(id).style.transform).toBe('');
      expect(document.querySelector('.track-list.is-sorting, li.is-dragging')).toBeNull();
    });

    it('goes up as well, past every row it passes', () => {
      selecting();
      fireEvent.pointerDown(grip('C'), { button: 0, pointerId: 1, clientY: 237 });
      fireEvent.pointerMove(grip('C'), { pointerId: 1, clientY: 110 });
      expect([rowItem('A').style.transform, rowItem('B').style.transform]).toEqual(['translateY(56px)', 'translateY(56px)']);
      fireEvent.pointerUp(grip('C'), { pointerId: 1, clientY: 110 });
      expect(order()).toEqual(['C', 'A', 'B']);
    });

    it('is cancelled by Escape, which leaves select mode on and every row back in its place', () => {
      // Escape ended select mode under the drag: the grips went, so the drag never ended, and the rows stayed where it
      // had shifted them, one hidden under another.
      selecting();
      fireEvent.pointerDown(grip('A'), { button: 0, pointerId: 1, clientY: 125 });
      fireEvent.pointerMove(grip('A'), { pointerId: 1, clientY: 185 });
      expect(rowItem('B').style.transform).toBe('translateY(-56px)');
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
      expect([S.selecting.value, order()]).toEqual([true, ['A', 'B', 'C']]);
      for (const id of ['A', 'B', 'C']) expect(rowItem(id).style.transform).toBe('');
      expect(document.querySelector('.track-list.is-sorting, li.is-dragging')).toBeNull();
      // Let go afterwards, the pointer moves nothing; and Escape again, with no drag, ends select mode as before.
      fireEvent.pointerUp(grip('A'), { pointerId: 1, clientY: 185 });
      expect(order()).toEqual(['A', 'B', 'C']);
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(S.selecting.value).toBe(false);
    });

    it('puts every row back when select mode ends under it some other way', () => {
      selecting();
      fireEvent.pointerDown(grip('A'), { button: 0, pointerId: 1, clientY: 125 });
      fireEvent.pointerMove(grip('A'), { pointerId: 1, clientY: 185 });
      act(() => S.endSelect());
      for (const id of ['A', 'B', 'C']) expect(rowItem(id).style.transform).toBe('');
      expect(document.querySelector('.track-list.is-sorting, li.is-dragging')).toBeNull();
      expect(order()).toEqual(['A', 'B', 'C']);
    });

    it('leaves the order as it was when the drag is cancelled, or let go where it began', () => {
      selecting();
      fireEvent.pointerDown(grip('A'), { button: 0, pointerId: 1, clientY: 125 });
      fireEvent.pointerMove(grip('A'), { pointerId: 1, clientY: 250 });
      fireEvent.pointerCancel(grip('A'), { pointerId: 1 });
      expect(order()).toEqual(['A', 'B', 'C']);
      expect(rowItem('B').style.transform).toBe('');
      fireEvent.pointerDown(grip('A'), { button: 0, pointerId: 2, clientY: 125 });
      fireEvent.pointerMove(grip('A'), { pointerId: 2, clientY: 140 });
      fireEvent.pointerUp(grip('A'), { pointerId: 2, clientY: 140 });
      expect(order()).toEqual(['A', 'B', 'C']);
      expect(S.reorderNote.value).toBe('');
    });
  });
});
