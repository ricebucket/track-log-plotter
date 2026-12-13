// What the interface needs from the map, without loading MapLibre itself
// (component tests run without WebGL).
import { signal } from '@preact/signals';

/**
 * How long a click off the tracks waits before it closes the fix card (ms): a second click within it makes a
 * double-click, which zooms the map and leaves the card alone. A browser only says so at the second click.
 */
export const CLICK_WAIT_MS = 250;

/** Map controls for the buttons beside the map. Filled in once the map exists. */
export const mapApi = {
  zoomIn: () => {},
  zoomOut: () => {},
  /** Fits the shown tracks, or with a range (timeline time) only their fixes inside it. */
  fit: (_range?: [number, number]) => {},
};

/** Screen position of the selected track's cursor fix, for the inspector card. */
export const tipXY = signal<{ x: number; y: number } | null>(null);

/** Set when the browser can't draw the map (no WebGL). */
export const mapFailed = signal(false);
