// Exporting a track as a file made in the browser: a GPX track, or a KMZ for Google Earth. The file is made a piece
// at a time, with a moment for the page between pieces, so a long log can show its progress and be cancelled.
import type { LoadedTrack } from '../model/types';
import { gpxText } from './gpx';
import { kmlText, type KmlLabels } from './kml';
import { OneFileZip } from './zip';
import { withoutDates } from './rules';

export type ExportKind = 'gpx' | 'kmz';

/** The formats a track can be exported as: a GPX log only as KMZ (it is a GPX file already). */
export function exportKinds(track: LoadedTrack): ExportKind[] {
  return track.format === 'gpx' ? ['kmz'] : ['gpx', 'kmz'];
}

/** A file name without its last extension: "20261129.nmea" → "20261129". */
function stem(file: string): string {
  const dot = file.lastIndexOf('.');
  return dot > 0 ? file.slice(0, dot) : file;
}

/** A name every system takes for a file: no characters Windows refuses, no dots or spaces at the end. */
function fileSafe(name: string): string {
  // eslint-disable-next-line no-control-regex
  const s = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '');
  return s || 'track';
}

/**
 * The exported file's name: a log keeps its file's name, "abc converted.gpx" (renamed or not); a combined track,
 * which has no file, takes its name, "A+B Combined Track.kmz".
 */
export function exportName(track: LoadedTrack, shownName: string, kind: ExportKind): string {
  return `${fileSafe(track.format === 'combined' ? shownName : `${stem(track.file)} converted`)}.${kind}`;
}

export interface ExportOptions {
  /** The name the file gives the track: the name shown in the app. */
  name: string;
  /** The track's badge color, "#RRGGBB", for the KMZ's line. */
  color: string;
  labels: KmlLabels;
  /** How far the file has come, 0 to 1, called between pieces. */
  onProgress?: (done: number) => void;
  signal?: AbortSignal;
  /** The time the KMZ's file inside is dated (now). */
  now?: Date;
  /** Compress the KMZ (deflate) where the browser can; off, it is stored as it is. */
  compress?: boolean;
}

/** How long the file is made for before the page gets a moment (ms). */
const SLICE_MS = 40;

export const MIME: Record<ExportKind, string> = { gpx: 'application/gpx+xml', kmz: 'application/vnd.google-earth.kmz' };

/** Makes the file. Cancelled through `signal`, it stops with an AbortError. */
export async function buildExport(track: LoadedTrack, kind: ExportKind, o: ExportOptions): Promise<Blob> {
  const pieces = kind === 'gpx' ? gpxText(track, o.name, withoutDates(track) ? o.labels.noDates : '') : kmlText(track, o.name, o.color, o.labels);
  let last = performance.now();
  const breathe = async (done: number) => {
    if (performance.now() - last < SLICE_MS) return;
    o.onProgress?.(done);
    await new Promise((r) => setTimeout(r, 0));
    if (o.signal?.aborted) throw new DOMException('The export was cancelled.', 'AbortError');
    last = performance.now();
  };
  if (o.signal?.aborted) throw new DOMException('The export was cancelled.', 'AbortError');
  const enc = new TextEncoder();
  if (kind === 'gpx') {
    // Encoded a piece at a time: a file made from bytes is made several times quicker than from text.
    const parts: Uint8Array<ArrayBuffer>[] = [];
    for (const [text, done] of pieces) { parts.push(enc.encode(text)); await breathe(done); }
    o.onProgress?.(1);
    return new Blob(parts, { type: MIME.gpx });
  }
  // A KMZ: the KML compressed into a ZIP as it is made, as doc.kml (the name Google Earth looks for first).
  const zip = new OneFileZip('doc.kml', o.now, o.compress ?? true);
  for (const [text, done] of pieces) { await zip.add(enc.encode(text)); await breathe(done); }
  o.onProgress?.(1);
  return zip.finish(MIME.kmz);
}

/** Hands a file to the browser to save, as a download. */
export function saveFile(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  // Long enough for any browser to have started the download.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
