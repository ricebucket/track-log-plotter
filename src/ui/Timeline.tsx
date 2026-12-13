// The timeline: one lane per shown track, a shared cursor, and the readout.
// Lanes are drawn straight onto a canvas. A chart library such as uPlot isn't
// used because nearly everything here is custom drawing (colored step bands,
// gaps, button presses, lanes of different heights). Zooming (a drag across
// the lanes, the scroll wheel) and panning are worked out in timelineMath.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Fragment } from 'preact';
import type { MeasureKey } from '../model/types';
import type { TrackItem } from '../state/logic';
import type { FixInfo } from '../state/inspect';
import * as S from '../state/store';
import { t } from '../state/store';
import { axisRange } from '../state/logic';
import { fixAt, hasFixNear } from '../state/inspect';
import { LEFT_OUT, LOG_COLORS, palette, UNKNOWN } from '../color/palettes';
import { isCombined } from '../combine/combine';
import { SourceBadge } from './Combined';
import { differentDays, fmtClock, fmtMoment, fmtShortDate, isMidnight, offsetLabel, offsetMinutes, zoneCity } from '../time/zones';
import { centerView, columns, graphRange, logColumns, MIN_ZOOM_MS, panView, playStep, skipGap, snapInto, snapTime, stepFix, tickStep, ticks, wheelZoom } from './timelineMath';
import { labeled, measureName, valueText } from './labels';
import { Badge } from './Badge';
import { IconChevronDown, IconClock, IconFit, IconPause, IconPlay, IconTarget, IconTimeline, IconZoomOut, IconZoomReset } from './icons';
import { mapApi } from '../map/bridge';
import { focusWhenShown, NARROW, useFocusWhenShown, useMedia } from './hooks';
import { Computed } from './Computed';
import { measureHint } from './TrackRow';
import { explain } from './computedText';
import { MOVING_KMH } from '../derive/derive';

/** Fill of the halo graph. */
const HALO_GRAPH = 'rgba(16, 24, 32, 0.22)';

/** Width of the lane label column plus its gap, on wide and phone-sized screens. */
// Phones leave room in the label for the value at the cursor.
const LABEL_W = { wide: 150, narrow: 100 };

/**
 * The header's room (px, inside the pane's padding) that its full form needs,
 * with a little to spare for a wider font: Play, the time and its zone offset,
 * Fit, the Local, UTC and Other buttons and the minimize button, plus each
 * button that comes and goes. With less room the header turns compact, as on
 * a phone: icon buttons, one zone button, no readout (the fix card on the map
 * has the values). In a window a little wider than a phone's, the panel
 * leaves the timeline about as narrow as on a phone.
 */
const HEAD_ROOM = { full: 560, city: 45, date: 80, reset: 125, toPoint: 120 };
/** Below this much room the compact header closes up as on a phone: smaller gaps and time, no zone offset. */
const TIGHT_ROOM = 420;
/** Below this much room the zone button shows just its clock icon (its name is in its label), as on a 320 px phone. */
const ZONE_NAME_ROOM = 318;
/** Below this much room the gaps close up further (the compact header's buttons need about 284 px with them). */
const TIGHTEST_ROOM = 300;

/** Where a fix keeps each measure's value: listed for every measure, so a new one can't be left to another's. */
const FIX_FIELD: Record<MeasureKey, 'kmh' | 'ele' | 'grade' | 'hdop' | 'hacc' | 'vacc' | 'sats' | 'fixq' | 'accel' | 'hr' | 'steps'> = {
  speed: 'kmh', ele: 'ele', grade: 'grade', hdop: 'hdop', hacc: 'hacc', vacc: 'vacc', sats: 'sats', fix: 'fixq', accel: 'accel', hr: 'hr', steps: 'steps',
};

/** A fix's value of a measure, as text, for a lane label. */
function fixValue(key: MeasureKey, f: FixInfo): string {
  const v = f[FIX_FIELD[key]];
  return Number.isFinite(v) && !(key === 'fix' && v <= 0) ? valueText(key, v) : '–';
}

/**
 * The screen's pixels per CSS pixel, kept up to date: it changes with the
 * browser's zoom, or when the window moves to another screen. The lanes are
 * drawn for it, so they redraw when it changes rather than turn blurry.
 */
function useDpr(): number {
  const [dpr, setDpr] = useState(() => (typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1));
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    // A query for the current ratio stops matching when it changes; then a new one watches the new ratio.
    const m = matchMedia(`(resolution: ${dpr}dppx)`);
    const update = () => setDpr(window.devicePixelRatio || 1);
    m.addEventListener?.('change', update);
    return () => m.removeEventListener?.('change', update);
  }, [dpr]);
  return dpr;
}

/**
 * One track's lane. `fromStart` is set when the lane is lined up at its start
 * rather than by clock: tracks from different days all start at the same point,
 * the selected one included.
 */
function Lane({ item, t0, t1, tall, fromStart, narrow, labelW, cursor, dpr, halo = false }: { item: TrackItem; t0: number; t1: number; tall: boolean; fromStart: boolean; narrow: boolean; labelW: number; cursor: number; dpr: number; halo?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    setW(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The halo graph (below the selected track's lane) draws the halo measure in
  // a neutral gray: the halo has no colors of its own, and map colors would mislead.
  const key = (halo ? item.halo : item.color === 'none' ? 'speed' : item.color) as MeasureKey;
  const scale = S.scaleFor(item.track, key);
  const colors = halo ? [HALO_GRAPH] : palette(item.fam, item.color, S.dark.value, S.single.value);
  const plain = halo || item.color === 'none';
  const offset = S.offsets.value[item.id] ?? 0;
  // A short lane with a note gets room for its second line.
  const h = halo ? (narrow ? 30 : 46) : tall ? (narrow ? 40 : 66) : narrow ? 12 : fromStart ? 30 : 18;
  const logY = scale.log && !plain ? true : halo && scale.log;

  useEffect(() => {
    const el = canvas.current;
    const g = el?.getContext?.('2d');
    if (!el || !g || w === 0) return;
    el.width = Math.round(w * dpr);
    el.height = Math.round(h * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const cols = columns(item.track, key, plain && !halo ? null : scale, t0, t1, w, offset);
    const unknown = S.dark.value ? UNKNOWN.dark : UNKNOWN.light;
    const colorOf = (step: number) => (plain ? colors[0] : step >= 0 ? colors[Math.min(step, colors.length - 1)] : unknown);
    let lo = Infinity, hi = -Infinity;
    for (const c of cols) if (c && !c.gap && Number.isFinite(c.max)) { lo = Math.min(lo, c.min); hi = Math.max(hi, c.max); }
    if (tall || halo) {
      // The selected track: one graph. Its height is the value and its fill is
      // the color the map gives that value, so there is no second strip to explain.
      const top = 4, bottom = h - 1;
      // Most graphs stand on zero; acceleration and elevation span just the values in view.
      const [base, peak] = graphRange(key, lo, hi);
      // When the color steps are on a log scale, so is the graph: values below
      // walking pace sit on the axis.
      const yOf = logY && hi > MOVING_KMH
        ? (v: number) => bottom - (Math.log(Math.max(v, MOVING_KMH) / MOVING_KMH) / Math.log(hi / MOVING_KMH)) * (bottom - top)
        : (v: number) => bottom - ((v - base) / Math.max(1e-9, peak - base)) * (bottom - top);
      for (let x = 0; x < cols.length; x++) {
        const c = cols[x];
        if (!c) continue;
        if (c.gap) { g.fillStyle = 'rgba(16,24,32,0.10)'; g.fillRect(x, 0, 1, h); continue; }
        if (!Number.isFinite(c.max) || !Number.isFinite(lo)) { g.fillStyle = unknown; g.fillRect(x, bottom - 4, 1.4, 4); continue; }
        const y = yOf(c.max);
        g.fillStyle = colorOf(c.step);
        g.fillRect(x, y, 1.4, bottom - y);
      }
      g.strokeStyle = 'rgba(16,24,32,0.7)';
      g.lineWidth = 1.2;
      g.beginPath();
      let open = false;
      for (let x = 0; x < cols.length; x++) {
        const c = cols[x];
        if (!c || c.gap || !Number.isFinite(c.max) || !Number.isFinite(lo)) { open = false; continue; }
        const y = yOf(c.max);
        if (!open) { g.moveTo(x, y); open = true; } else g.lineTo(x, y);
      }
      g.stroke();
    } else {
      // Other shown tracks: a strip of the map colors.
      for (let x = 0; x < cols.length; x++) {
        const c = cols[x];
        if (!c) continue;
        if (c.gap) { g.fillStyle = 'rgba(16,24,32,0.10)'; g.fillRect(x, 0, 1, h); continue; }
        g.fillStyle = Number.isFinite(c.max) ? colorOf(c.step) : unknown;
        const sh = Math.min(12, h - 6);
        g.fillRect(x, (h - sh) / 2, 1.4, sh);
      }
    }
    g.fillStyle = '#101820';
    for (const f of item.track.flags) {
      const x = ((f.t + offset - t0) / Math.max(1, t1 - t0)) * w;
      if (x >= 0 && x <= w) g.fillRect(Math.round(x) - 0.75, 0, 1.6, h);
    }
  }, [w, h, item, t0, t1, offset, scale, logY, colors.join(), S.dark.value, S.single.value, dpr]);

  const shifted = fromStart;
  // On a phone the header has no readout: the graphs show their value at the cursor instead ("–" in a gap).
  const laneValue = narrow && (tall || halo);
  const atT = S.trackTime(item.id, cursor);
  const at = laneValue && hasFixNear(item.track, atT) ? fixAt(item.track, atT) : null;
  return (
    <div class={`lane${halo ? ' halo-lane' : ''}`} data-track={item.id} data-letter={item.letter} data-role={halo ? 'halo' : 'color'} style={{ height: `${h}px` }}>
      <div class="lane-label" style={{ width: `${labelW - 10}px` }}>
        {halo ? <span class="badge-space" aria-hidden="true" /> : <Badge item={item} size="small" />}
        <span class="lane-text">
          <span class="lane-measure">{measureName(key)}{(key === 'grade' || key === 'accel' || (key === 'speed' && !item.track.derived.speedFromFile) || (key === 'hdop' && scale.relative)) && <Computed text={measureHint(item, key, scale)!} />}</span>
          {/* Each note on its own line, so a narrow label column never cuts one off. */}
          {laneValue && <span class="lane-value">{at ? fixValue(key, at) : '–'}</span>}
          {!narrow && halo && <span class="lane-note">{t('timeline.haloNote')}</span>}
          {!narrow && shifted && !halo && <span class="lane-note">{t('timeline.fromStart', { date: fmtShortDate(item.track.derived.stats.start, S.zone.value, S.locale.value) })}</span>}
          {!narrow && (tall || halo) && logY && <span class="lane-note">{t('timeline.logScale')}</span>}
        </span>
      </div>
      <canvas ref={canvas} class="lane-canvas" style={{ height: `${h}px` }} aria-hidden="true" />
    </div>
  );
}

/**
 * A thin lane for one log of a combined track, under the track's own lane: a
 * strip in the log's color where it has a fix, and a thin red line through
 * the middle where it was left out for a large error.
 */
function LogLane({ item, k, t0, t1, narrow, labelW, dpr }: { item: TrackItem; k: number; t0: number; t1: number; narrow: boolean; labelW: number; dpr: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    setW(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const h = narrow ? 9 : 12;
  const offset = S.offsets.value[item.id] ?? 0;
  const tr = item.track;
  const name = String(k + 1);
  useEffect(() => {
    const el = canvas.current;
    const g = el?.getContext?.('2d');
    if (!el || !g || w === 0 || !isCombined(tr)) return;
    el.width = Math.round(w * dpr);
    el.height = Math.round(h * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    // Which pixel columns have the log, and which have it left out.
    const W = Math.max(1, Math.round(w));
    const { has, out } = logColumns(tr, k, t0, t1, W, offset);
    g.fillStyle = LOG_COLORS[k];
    g.globalAlpha = 0.55;
    const sh = Math.max(3, h - 6);
    for (let x = 0; x < W; x++) if (has[x]) g.fillRect(x, (h - sh) / 2, 1.2, sh);
    g.globalAlpha = 1;
    g.fillStyle = LEFT_OUT;
    for (let x = 0; x < W; x++) if (out[x]) g.fillRect(x, h / 2 - 0.9, 1.2, 1.8);
  }, [w, h, tr, k, t0, t1, offset, dpr]);
  return (
    <div class="lane log-lane" data-track={item.id} data-letter={item.letter} data-log={name} style={{ height: `${h}px` }}>
      <div class="lane-label" style={{ width: `${labelW - 10}px` }}>
        <span class="badge-space" aria-hidden="true" />
        {isCombined(tr) && <SourceBadge k={k} />}
        {!narrow && <span class="lane-note">{t('timeline.logLane', { k: name })}</span>}
      </div>
      <canvas ref={canvas} class="lane-canvas" style={{ height: `${h}px` }} aria-hidden="true" />
    </div>
  );
}

/** On a phone: one button that names the zone in use and opens the list (Local and UTC at the top). */
function ZoneButton({ iconOnly }: { iconOnly: boolean }) {
  const z = S.zone.value;
  const name = z === 'local' ? t('zone.local') : z === 'utc' ? 'UTC' : zoneCity(z);
  return (
    <button
      type="button" class="zone-btn" data-zone-trigger aria-haspopup="dialog" aria-expanded={S.zoneOpen.value ? 'true' : 'false'}
      aria-label={labeled(t('zone.label'), name)} title={labeled(t('zone.label'), name)} onClick={() => { S.zoneOpen.value = !S.zoneOpen.value; }}
    >
      <IconClock size={14} />{!iconOnly && <span class="zone-btn-name">{name}</span>}<IconChevronDown size={11} />
    </button>
  );
}

function ZoneButtons({ at }: { at: number }) {
  const z = S.zone.value;
  const custom = z !== 'local' && z !== 'utc';
  // The third button keeps the last zone picked from the list, even while
  // Local or UTC is on; pressing it opens the list again.
  const named = custom ? z : S.lastZone.value;
  return (
    <div class="seg small" role="group" aria-label={t('zone.label')}>
      <button type="button" aria-pressed={z === 'local' ? 'true' : 'false'} title={t('zone.localHint', { offset: offsetLabel(at, 'local') })} onClick={() => { S.zone.value = 'local'; }}>{t('zone.local')}</button>
      <button type="button" aria-pressed={z === 'utc' ? 'true' : 'false'} onClick={() => { S.zone.value = 'utc'; }}>UTC</button>
      <button type="button" data-zone-trigger aria-pressed={custom ? 'true' : 'false'} aria-haspopup="dialog" aria-expanded={S.zoneOpen.value ? 'true' : 'false'} onClick={() => { S.zoneOpen.value = !S.zoneOpen.value; }}>
        {named ? zoneCity(named) : t('zone.other')}<IconChevronDown size={11} />
      </button>
    </div>
  );
}

export function Timeline() {
  // The pane is as tall as its lanes need (a combined track's sources add some): what sits above it, the
  // map's scale and credits and the time zone list, follows its height.
  const pane = useRef<HTMLElement>(null);
  const hideBtn = useRef<HTMLButtonElement>(null);
  useFocusWhenShown('timeline-hide', hideBtn);
  // The header's own width, which the panel beside the pane narrows: 0 until it is measured.
  const head = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  // The room at which the full header last didn't fit after all (a wider font than the estimates allow for):
  // compact at that room or less, until what the header holds changes.
  const [overflowAt, setOverflowAt] = useState(0);
  // The room at which the compact header last didn't fit: it then drops the date and the track's badge (the ticks
  // still show the date), at that room or less, until what the header holds changes.
  const [shortAt, setShortAt] = useState(0);
  useLayoutEffect(() => {
    const el = head.current;
    if (!el) return;
    setRoom(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setRoom(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = pane.current, app = el?.closest('.app') as HTMLElement | null;
    if (!el || !app) return;
    const set = () => app.style.setProperty('--tl-h', `${Math.round(el.getBoundingClientRect().height)}px`);
    set();
    if (typeof ResizeObserver === 'undefined') return () => app.style.removeProperty('--tl-h');
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => { ro.disconnect(); app.style.removeProperty('--tl-h'); };
  }, []);
  const vis = S.timedVisible.value;
  // Every track hidden: no time to show.
  const none = vis.length === 0;
  const sel = S.selected.value;
  const offsets = S.offsets.value;
  const [full0, full1] = axisRange(vis, offsets);
  // Zoomed in: the part of the timeline picked by dragging across it.
  const view = S.timelineView.value;
  const zoomed = !!view && view[0] >= full0 && view[1] <= full1 && view[1] - view[0] < full1 - full0;
  const [t0, t1] = zoomed ? view : [full0, full1];
  // Other tracks or a new alignment: show the whole timeline again.
  useEffect(() => { S.timelineView.value = null; }, [full0, full1]);
  // The track the others line up to (the selected one when it's shown), and
  // whether any track is lined up at its start rather than by clock.
  const refId = vis.find((x) => x.id === sel?.id)?.id ?? vis[0]?.id;
  const anyShifted = vis.some((x) => (offsets[x.id] ?? 0) !== 0);
  const lanesRef = useRef<HTMLDivElement>(null);
  // Whether it plays is the store's to keep (the map and the fix card go by it); it stops when this pane goes.
  const playing = S.playing.value;
  const setPlaying = (on: boolean) => { S.playing.value = on; };
  useEffect(() => () => { S.playing.value = false; }, []);
  const cursor = S.cursorT.value ?? t0;
  // Zoomed in, with the point picked on the map outside the zoomed part: a button brings it back into view.
  const ct = S.cursorT.value;
  const away = zoomed && ct !== null && (ct < t0 || ct > t1);
  const toPoint = () => { if (view && ct !== null) S.timelineView.value = centerView(view, [full0, full1], ct); };
  const raw = (cursor - t0) / Math.max(1, t1 - t0);
  const frac = Math.min(1, Math.max(0, raw));
  const loc = S.locale.value;
  const z = S.zone.value;
  const [tickW, setTickW] = useState(800);
  const narrow = useMedia(NARROW);
  const LW = narrow ? LABEL_W.narrow : LABEL_W.wide;
  const dpr = useDpr();

  useEffect(() => {
    const el = lanesRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setTickW(Math.max(100, el.clientWidth - LW)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [LW]);

  // Every track hidden: nothing to play, and the button (disabled then) says Play again.
  useEffect(() => { if (none) setPlaying(false); }, [none]);
  useEffect(() => {
    if (!playing || none) return;
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      // At most a tenth of a second a frame: a hidden tab gets no frames, and on
      // its return playback goes on from where it was instead of leaping ahead.
      const dt = Math.max(0, Math.min(now - last, 100));
      last = now;
      // Holds still while the cursor is dragged along a track; skips times
      // when no shown track has data, and loops at the end of the shown range.
      if (!S.scrubbing.peek()) {
        const next = playStep(S.cursorT.value ?? t0, dt, t0, t1);
        S.cursorT.value = skipGap(next, S.timedVisible.peek(), S.offsets.peek(), t0, t1);
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, none, t0, t1]);

  // Pointer events can come faster than frames: apply at most one per frame.
  // The cursor snaps to the nearest fix of any shown track, so it never rests
  // where nothing was recorded, but it can sit in one logger's gap when
  // another logger kept going.
  const pendingT = useRef<number | null>(null);
  const frame = useRef(0);
  // The scroll wheel can fire faster than frames too, and each new view redraws every lane: the
  // view changes at most once a frame, each event zooming or panning on from where the last left it.
  const wheel = useRef<{ base: [number, number] | null; next: [number, number] | null } | null>(null);
  const wheelFrame = useRef(0);
  useEffect(() => () => { cancelAnimationFrame(frame.current); cancelAnimationFrame(wheelFrame.current); }, []);
  const viewSoon = (next: [number, number] | null) => {
    if (wheel.current) { wheel.current.next = next; return; }
    wheel.current = { base: S.timelineView.peek(), next };
    wheelFrame.current = requestAnimationFrame(() => {
      const w = wheel.current;
      wheel.current = null;
      wheelFrame.current = 0;
      // Left alone if something else (a reset, a drag) changed the view meanwhile.
      if (w && S.timelineView.peek() === w.base) S.timelineView.value = w.next;
    });
  };
  // The keyboard steps from fix to fix of any shown track (gaps skipped), a minute with Page Up and Down,
  // and to either end with Home and End; the slider's own steps of one interval would stall at gaps.
  const onScrubKey = (e: KeyboardEvent) => {
    const shown = S.timedVisible.peek(), offs = S.offsets.peek();
    let to: number | null = null;
    switch (e.key) {
      case 'ArrowRight': case 'ArrowUp': to = stepFix(cursor, 1, shown, offs); break;
      case 'ArrowLeft': case 'ArrowDown': to = stepFix(cursor, -1, shown, offs); break;
      case 'PageUp': to = stepFix(cursor + 60_000 - 1, 1, shown, offs); break;
      case 'PageDown': to = stepFix(cursor - 60_000 + 1, -1, shown, offs); break;
      case 'Home': to = t0; break;
      case 'End': to = t1; break;
      default: return;
    }
    e.preventDefault();
    if (to !== null) moveCursor(Math.min(t1, Math.max(t0, to)));
  };
  /**
   * A new value of the slider other than from its keys (handled above): a screen reader's swipe
   * (VoiceOver, TalkBack) moves it a step, which near a gap would snap straight back to the fix it
   * left, so a step goes on to the next fix that way instead, as an arrow key does. The slider keeps
   * its value on its steps, so one step can come to up to a step and a half from the cursor.
   */
  const onScrubInput = (value: number) => {
    const d = value - cursor;
    if (d !== 0 && Math.abs(d) <= step * 1.5) {
      const to = stepFix(cursor, d > 0 ? 1 : -1, S.timedVisible.peek(), S.offsets.peek());
      if (to !== null) { moveCursor(Math.min(t1, Math.max(t0, to))); return; }
    }
    moveCursor(value);
  };
  const moveCursor = (time: number, lane?: string | null) => {
    const shown = S.timedVisible.peek();
    const on = lane ? shown.find((x) => x.id === lane) : undefined;
    if (lane !== undefined) S.laneTrack.value = on ? on.id : null;
    pendingT.current = snapTime(time, on ? [on] : shown, S.offsets.peek());
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (pendingT.current !== null) S.cursorT.value = pendingT.current;
    });
  };
  /** Timeline time under a pointer, or null left of the lanes; clamped to the shown range when `clamp`. */
  const timeAt = (clientX: number, clamp = false) => {
    const el = lanesRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    let f = (clientX - r.left - LW) / Math.max(1, r.width - LW);
    if (clamp) f = Math.min(1, Math.max(0, f));
    return f < 0 || f > 1 ? null : t0 + f * (t1 - t0);
  };
  /** The track whose lane is under (or nearest to) the pointer. */
  const laneAt = (clientY: number): string | null => {
    let best: string | null = null, bd = Infinity;
    lanesRef.current?.querySelectorAll<HTMLElement>('.lane').forEach((el) => {
      const r = el.getBoundingClientRect();
      const d = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0;
      if (d < bd) { bd = d; best = el.dataset.track ?? null; }
    });
    return best;
  };
  /**
   * A press on a lane moves the cursor there; on a collapsed lane it also makes its track the selected
   * one. Tracks from different days line up at the selected one's start, so selecting another moves
   * them all along the timeline: the time pressed is taken in the lane's own clock, and put back on
   * the timeline as lined up after the selection.
   */
  const press = (time: number, lane: string | null) => {
    if (!lane || lane === S.selected.peek()?.id) { moveCursor(time, lane); return; }
    const own = time - (S.offsets.peek()[lane] ?? 0);
    S.select(lane);
    moveCursor(own + (S.offsets.peek()[lane] ?? 0), lane);
  };
  // A mouse drag across the lanes picks a range to zoom into; a click moves
  // the cursor. Touch keeps dragging the cursor along. With every track hidden
  // the lanes have no times on them: they take no input.
  const drag = useRef<{ x0: number; moved: boolean } | null>(null);
  const [band, setBand] = useState<[number, number] | null>(null);
  const onDown = (e: PointerEvent) => {
    if (none) return;
    if (e.pointerType === 'mouse') {
      if (e.button !== 0 || timeAt(e.clientX) === null) return;
      drag.current = { x0: e.clientX, moved: false };
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
      return;
    }
    const time = timeAt(e.clientX);
    if (time === null) return;
    press(time, laneAt(e.clientY));
  };
  const onMove = (e: PointerEvent) => {
    if (none) return;
    const d = drag.current;
    if (d) {
      if (Math.abs(e.clientX - d.x0) > 4) d.moved = true;
      const r = lanesRef.current?.getBoundingClientRect();
      if (d.moved && r) {
        const lo = r.left + LW, hi = r.right;
        const a = Math.min(hi, Math.max(lo, Math.min(d.x0, e.clientX))), b = Math.min(hi, Math.max(lo, Math.max(d.x0, e.clientX)));
        setBand([a - r.left, b - r.left]);
      }
      return;
    }
    // A mouse button held with no drag begun here: a drag that began elsewhere (on the map, say) is passing over.
    if (e.pointerType === 'mouse' && e.buttons) return;
    if (e.pointerType !== 'mouse' && !(e.buttons & 1)) return;
    // During playback, hovering leaves the cursor alone; a click still moves it.
    if (playing && e.pointerType === 'mouse') return;
    const time = timeAt(e.clientX);
    if (time !== null) moveCursor(time, laneAt(e.clientY));
  };
  // The scroll wheel zooms around the time under the pointer; a sideways
  // scroll (or Shift with the wheel) moves a zoomed view along. Over the lane
  // labels the page scrolls as usual.
  const onWheel = (e: WheelEvent) => {
    const el = lanesRef.current;
    if (!el || none) return;
    const r = el.getBoundingClientRect();
    const at = (e.clientX - r.left - LW) / Math.max(1, r.width - LW);
    if (at < 0 || at > 1) return;
    e.preventDefault();
    const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.height : 1;
    const dx = e.deltaX * k, dy = e.deltaY * k;
    const full: [number, number] = [full0, full1];
    const cur = wheel.current ? wheel.current.next : S.timelineView.peek();
    const shown = cur && cur[0] >= full0 && cur[1] <= full1 ? cur : full;
    if (Math.abs(dx) > Math.abs(dy) || e.shiftKey) {
      if (shown !== full) viewSoon(panView(shown, full, (Math.abs(dx) > Math.abs(dy) ? dx : dy) / Math.max(1, r.width - LW)));
    } else {
      viewSoon(wheelZoom(shown, full, at, dy));
    }
  };
  const onUp = (e: PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    setBand(null);
    if (!d || none) return;
    if (!d.moved) {
      const time = timeAt(e.clientX);
      if (time === null) return;
      press(time, laneAt(e.clientY));
      return;
    }
    const a = timeAt(Math.min(d.x0, e.clientX), true)!, b = timeAt(Math.max(d.x0, e.clientX), true)!;
    if (b - a < MIN_ZOOM_MS) return;
    S.timelineView.value = [a, b];
    // The cursor followed the pointer to where the drag began, snapped to a fix that can lie just outside
    // the part picked: bring it onto the nearest fix inside, so "Show the cursor" isn't offered for it.
    const was = S.cursorT.peek();
    if (was !== null && (was < a || was > b)) {
      pendingT.current = null;
      S.cursorT.value = snapInto(was, S.timedVisible.peek(), S.offsets.peek(), a, b);
    }
  };

  // The readout shows the track that has a fix at the cursor: the selected one, or another inside its gap.
  const cur = S.cursorItem.value;
  const selFix = cur && cur.vis ? fixAt(cur.track, S.trackTime(cur.id, cursor)) : null;
  const readout = selFix
    ? [valueText('speed', selFix.kmh), Number.isFinite(selFix.ele) ? valueText('ele', selFix.ele) : null, Number.isFinite(selFix.hdop) ? `HDOP ${valueText('hdop', selFix.hdop)}` : null, Number.isFinite(selFix.sats) ? valueText('sats', selFix.sats) : null].filter(Boolean).join(' · ')
    : '';
  const step = sel ? sel.track.derived.stats.intervalS * 1000 : 1000;
  // Tracks that run past midnight or over several days: the readout shows the
  // date, and a tick at midnight shows the new date instead of 12:00 AM.
  const multiDay = differentDays(t0, t1, z);
  // The compact header on a phone, or when the full one wouldn't fit: chosen by the header's room, not the window's width.
  const cityShown = (z !== 'local' && z !== 'utc') || !!S.lastZone.value;
  const fullNeeds = HEAD_ROOM.full + (cityShown ? HEAD_ROOM.city : 0) + (multiDay ? HEAD_ROOM.date : 0) + (zoomed ? HEAD_ROOM.reset : 0) + (away ? HEAD_ROOM.toPoint : 0);
  const measured = room > 0;
  const compact = narrow || (measured && (room < fullNeeds || room <= overflowAt));
  useLayoutEffect(() => {
    const el = head.current;
    if (el && !compact && measured && el.scrollWidth > el.clientWidth + 1) setOverflowAt(room);
  });
  useEffect(() => setOverflowAt(0), [cityShown, multiDay, zoomed, away, loc]);
  const short = compact && measured && room <= shortAt;
  useLayoutEffect(() => {
    const el = head.current;
    if (el && compact && !short && measured && el.scrollWidth > el.clientWidth + 1) setShortAt(room);
  });
  useEffect(() => setShortAt(0), [compact, cityShown, multiDay, zoomed, away, loc]);
  const tight = measured && room < TIGHT_ROOM;
  // The moment the readout shows, and its zone's offset then: a track lined up at its start shows its own date, maybe in
  // another season. Worked out in full once: the short header shows its clock time alone, and the slider always says it
  // all, its date too where the view spans days (a screen reader hears neither the ticks nor the header).
  const shownT = selFix ? selFix.t : cursor;
  const moment = fmtMoment(shownT, z, loc, multiDay);
  // Each tick on a round time of the zone's clock at its own time, so a daylight-saving change in
  // view keeps them round. Worked out when the view changes, not on every move of the cursor.
  const tickMarks = useMemo(() => {
    // Zoomed in to ticks less than a minute apart: they show seconds.
    const seconds = tickStep(t1 - t0, tickW) < 60_000;
    return ticks(t0, t1, tickW, z === 'utc' ? 0 : (tk: number) => offsetMinutes(tk, z)).map((tk) => {
      const date = isMidnight(tk, z);
      return { t: tk, date, text: date ? fmtShortDate(tk, z, loc) : fmtClock(tk, z, loc, seconds) };
    });
  }, [t0, t1, tickW, z, loc]);

  return (
    <section class="timeline" ref={pane} aria-label={t('timeline.label')}>
      <div class={`tl-head${tight ? ' is-tight' : ''}${tight && room < TIGHTEST_ROOM ? ' is-tightest' : ''}${short ? ' is-short' : ''}`} ref={head}>
        <button type="button" class="round-btn" disabled={none} aria-label={playing ? t('timeline.pause') : t('timeline.play')} title={playing ? t('timeline.pause') : t('timeline.play')} onClick={() => setPlaying(!playing)}>
          {playing ? <IconPause /> : <IconPlay />}
        </button>
        {!none && cur && !short && <Badge item={cur} size="small" />}
        {/* Read out as it changes, but not during playback, when it changes all the time. */}
        {none ? <span class="muted tl-none" role="status">{t('timeline.noTrack')}</span> : (
          <>
            <span class="tl-time mono" aria-live={playing ? 'off' : 'polite'}>{short ? moment.clock : moment.full}</span>
            <span class="muted small tl-offset">{offsetLabel(shownT, z)}</span>
          </>
        )}
        {!compact && <span class="tl-divider" />}
        {!compact && <span class="tl-values mono">{readout}</span>}
        {!compact && selFix && cur && !cur.track.derived.speedFromFile && <Computed text={explain.speedDerived(cur.track)} />}
        <span class="grow" />
        {compact ? (
          // Compact, on a phone or in a narrow pane: one row of icons, and one time zone button.
          <>
            {away && (
              <button type="button" class="icon-btn outline" aria-label={t('timeline.toPoint')} title={t('timeline.toPointHint')} onClick={toPoint}>
                <IconTarget size={15} />
              </button>
            )}
            {/* Reset zoom comes and goes; Fit, always there, keeps its place on the right. */}
            {zoomed && (
              <button type="button" class="icon-btn outline" aria-label={t('timeline.resetZoom')} title={t('timeline.resetZoomHint')} onClick={() => { S.timelineView.value = null; }}>
                <IconZoomReset size={15} />
              </button>
            )}
            <button type="button" class="icon-btn outline" aria-label={zoomed ? t('map.fitZoomed') : t('map.fit')} title={zoomed ? t('map.fitZoomed') : t('map.fit')} onClick={() => mapApi.fit(zoomed ? [t0, t1] : undefined)}>
              <IconFit size={15} />
            </button>
            <ZoneButton iconOnly={multiDay || short || (measured && room < ZONE_NAME_ROOM)} />
          </>
        ) : (
          <>
            {away && (
              <button type="button" class="btn-outline small" title={t('timeline.toPointHint')} onClick={toPoint}>
                <IconTarget size={14} />{t('timeline.toPoint')}
              </button>
            )}
            {zoomed && (
              <button type="button" class="btn-outline small" title={t('timeline.resetZoomHint')} onClick={() => { S.timelineView.value = null; }}>
                <IconZoomOut size={14} />{t('timeline.resetZoom')}
              </button>
            )}
            <button
              type="button" class="btn-outline small" aria-label={zoomed ? t('map.fitZoomed') : t('map.fit')} title={zoomed ? t('map.fitZoomed') : t('map.fit')}
              onClick={() => mapApi.fit(zoomed ? [t0, t1] : undefined)}
            >
              <IconFit size={14} />{t('map.fitShort')}
            </button>
            <ZoneButtons at={cursor} />
          </>
        )}
        <button
          type="button" ref={hideBtn} class="icon-btn outline" aria-expanded="true" aria-label={t('timeline.hide')} title={t('timeline.hide')}
          onClick={() => { focusWhenShown('timeline-show'); S.timelineMin.value = true; S.zoneOpen.value = false; }}
        >
          <IconChevronDown size={16} />
        </button>
      </div>
      <div
        class="tl-lanes" ref={lanesRef} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onWheel={onWheel}
        onPointerCancel={() => { drag.current = null; setBand(null); }} onDblClick={() => { S.timelineView.value = null; }}
      >
        {/* The lanes in a list of their own, which scrolls on a phone: the cursor and the band, beside it, stay over
            the lanes in view. */}
        <div class="tl-lane-list">
        {vis.map((it) => {
          const tall = it.id === sel?.id || vis.length === 1;
          const fromStart = (offsets[it.id] ?? 0) !== 0 || (it.id === refId && anyShifted);
          return (
            <Fragment key={it.id}>
              <Lane cursor={cursor} item={it} t0={t0} t1={t1} tall={tall} narrow={narrow} labelW={LW} fromStart={fromStart} dpr={dpr} />
              {tall && S.showHaloGraph.value && it.halo !== 'off' && (
                <Lane cursor={cursor} item={it} t0={t0} t1={t1} tall={false} narrow={narrow} labelW={LW} fromStart={fromStart} dpr={dpr} halo />
              )}
              {/* The selected combined track's logs, each with its eye on: a thin lane apiece. */}
              {tall && it.logs?.map((on, k) => on && <LogLane key={`log-${k}`} item={it} k={k} t0={t0} t1={t1} narrow={narrow} labelW={LW} dpr={dpr} />)}
            </Fragment>
          );
        })}
        </div>
        {raw >= 0 && raw <= 1 && <div class="tl-cursor" style={{ left: `calc(${LW}px + (100% - ${LW}px) * ${frac})` }} />}
        {band && <div class="tl-band" style={{ left: `${band[0]}px`, width: `${band[1] - band[0]}px` }} aria-hidden="true" />}
        {!none && (
          <input
            class="sr-only" type="range" aria-label={t('timeline.scrub')} aria-valuetext={moment.full} min={t0} max={t1} step={step} value={cursor}
            onInput={(e) => onScrubInput(Number((e.currentTarget as HTMLInputElement).value))}
            onKeyDown={onScrubKey}
          />
        )}
      </div>
      <div class="tl-ticks" style={{ marginLeft: `${LW}px` }} aria-hidden="true">
        {!none && tickMarks.map((tk) => {
          const f = (tk.t - t0) / Math.max(1, t1 - t0);
          // A label is centred on its tick. Too near the right end for half of it (about 7 px a character), it ends
          // at its tick instead: centred there it ran out of the pane, and on a phone off the screen.
          const atEnd = (1 - f) * tickW < tk.text.length * 3.5;
          return <span key={tk.t} class={`${tk.date ? 'tick-date' : ''}${atEnd ? ' tick-end' : ''}` || undefined} style={{ left: `${f * 100}%` }}>{tk.text}</span>;
        })}
      </div>
    </section>
  );
}

/** The minimized timeline: just a button that brings it back. */
export function TimelineButton() {
  // Minimize took the focus away with it: it goes to this button, which takes its place, and back the same way.
  const btn = useRef<HTMLButtonElement>(null);
  useFocusWhenShown('timeline-show', btn);
  return (
    <button
      type="button" ref={btn} class="pane-pill timeline-pill" aria-expanded="false" aria-label={t('timeline.show')} title={t('timeline.show')}
      onClick={() => { focusWhenShown('timeline-hide'); S.timelineMin.value = false; }}
    >
      <IconTimeline />
    </button>
  );
}
