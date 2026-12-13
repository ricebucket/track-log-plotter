// Changing the order of the tracks, in select mode: each row's grip drags it up or down the list (with a mouse or a
// finger), or the arrow keys move it a place at a time. The top row is drawn on top on the map.
import { useEffect, useRef } from 'preact/hooks';
import * as S from '../state/store';
import { t } from '../state/store';
import type { TrackItem } from '../state/logic';
import { IconGrip } from './icons';
import { focusAfterRender } from './hooks';

/** The id of the text that says how to move a track with the keyboard. */
export const REORDER_HELP = 'tlp-reorder-help';

const gripOf = (id: string) => document.querySelector<HTMLElement>(`.track-row[data-track="${id}"] .grip`);

interface Drag {
  pointer: number;
  y0: number;
  from: number;
  to: number;
  rows: HTMLElement[];
  /** Each row's top and height when the drag began, and the space from one row to the next. */
  tops: number[];
  heights: number[];
  slot: number;
  scroller: HTMLElement | null;
  scroll0: number;
}

/** Near the top or bottom of the list's scrolling pane while dragging, the pane scrolls by this much per move (px). */
const EDGE_PX = 40;
const SCROLL_STEP = 12;

export function DragHandle({ item }: { item: TrackItem }) {
  const drag = useRef<Drag | null>(null);
  /** While a drag is under way: the listener that lets Escape cancel it. */
  const onEscape = useRef<((e: KeyboardEvent) => void) | null>(null);
  const place = () => S.items.peek().findIndex((x) => x.id === item.id);
  const moveTo = (to: number) => {
    S.moveTrack(item.id, to);
    // The row has moved in the page: the keyboard goes along with its grip.
    focusAfterRender(() => gripOf(item.id));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const i = place(), n = S.items.peek().length;
    const to = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : null;
    if (to === null) return;
    e.preventDefault();
    if (to >= 0 && to < n && to !== i) moveTo(to);
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || drag.current) return;
    const grip = e.currentTarget as HTMLElement;
    const row = grip.closest('li');
    const list = row?.parentElement;
    if (!row || !list) return;
    e.preventDefault();
    grip.setPointerCapture?.(e.pointerId);
    const rows = [...list.children] as HTMLElement[];
    const boxes = rows.map((r) => r.getBoundingClientRect());
    const from = rows.indexOf(row);
    // The space a row takes, the gap below it included.
    const gap = boxes.length > 1 ? Math.max(0, boxes[1].top - boxes[0].bottom) : 0;
    const scroller = list.closest<HTMLElement>('.panel-body');
    drag.current = {
      pointer: e.pointerId, y0: e.clientY, from, to: from, rows,
      tops: boxes.map((b) => b.top), heights: boxes.map((b) => b.height), slot: boxes[from].height + gap,
      scroller, scroll0: scroller?.scrollTop ?? 0,
    };
    row.classList.add('is-dragging');
    list.classList.add('is-sorting');
    // Escape cancels the drag, and only that: taken before the list sees the key, which would end select mode.
    onEscape.current = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      end(false);
    };
    document.addEventListener('keydown', onEscape.current, true);
  };

  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    // Near an edge of the pane, it scrolls, so a track can go to a place out of view.
    const pane = d.scroller?.getBoundingClientRect();
    if (d.scroller && pane) {
      if (e.clientY < pane.top + EDGE_PX) d.scroller.scrollTop -= SCROLL_STEP;
      else if (e.clientY > pane.bottom - EDGE_PX) d.scroller.scrollTop += SCROLL_STEP;
    }
    const dy = e.clientY - d.y0 + ((d.scroller?.scrollTop ?? 0) - d.scroll0);
    // The dragged row goes past each row whose middle its own middle has passed.
    const mid = d.tops[d.from] + d.heights[d.from] / 2 + dy;
    let to = 0;
    for (let k = 0; k < d.rows.length; k++) if (k !== d.from && mid > d.tops[k] + d.heights[k] / 2) to++;
    d.to = to;
    // The others make room: the rows it has passed move a place the other way.
    d.rows.forEach((r, k) => {
      const shift = k === d.from ? dy : d.from < to && k > d.from && k <= to ? -d.slot : to < d.from && k >= to && k < d.from ? d.slot : 0;
      r.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  };

  const end = (commit: boolean) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (onEscape.current) document.removeEventListener('keydown', onEscape.current, true);
    onEscape.current = null;
    for (const r of d.rows) r.style.transform = '';
    d.rows[d.from].classList.remove('is-dragging');
    d.rows[d.from].parentElement?.classList.remove('is-sorting');
    if (commit && d.to !== d.from) moveTo(d.to);
  };
  // The grip can go while it is being dragged (select mode ended some other way): the rows are put back then too.
  useEffect(() => () => end(false), []);

  return (
    <button
      type="button" class="icon-btn grip" aria-label={t('reorder.grip', { letter: item.letter })} aria-describedby={REORDER_HELP} title={t('reorder.hint')}
      onKeyDown={onKeyDown} onPointerDown={onPointerDown} onPointerMove={onPointerMove}
      onPointerUp={() => end(true)} onPointerCancel={() => end(false)} onLostPointerCapture={() => end(false)}
    >
      <IconGrip />
    </button>
  );
}

/** What a screen reader hears: how to move a track, and where the last one moved went. */
export function ReorderNote() {
  return (
    <>
      <p class="sr-only" id={REORDER_HELP}>{t('reorder.help')}</p>
      <p class="sr-only" role="status" aria-live="polite">{S.reorderNote.value}</p>
    </>
  );
}
