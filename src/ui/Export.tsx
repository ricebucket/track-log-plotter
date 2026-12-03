// Export in the selected track's card: a button opening a menu of the formats the track can be saved as, each with
// the name of the file it saves. A file that takes long to make shows its progress in a notice, with Cancel.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import * as S from '../state/store';
import { t } from '../state/store';
import { trackName, type TrackItem } from '../state/logic';
import { FAMILIES } from '../color/palettes';
import { buildExport, exportKinds, exportName, saveFile, type ExportKind } from '../export/index';
import type { KmlLabels } from '../export/kml';
import { valueText } from './labels';
import { IconChevronDown, IconDownload, IconWarn, IconClose } from './icons';
import { useDismiss } from './hooks';

/** A file that takes longer than this to make shows its progress (ms). */
export const SHOW_PROGRESS_MS = 500;

/** The KMZ's words, in the app's language: each per-fix value's name with its unit (the file's units, SI). */
export function kmlLabels(): KmlLabels {
  const withUnit = (name: string, unit: string) => t('legend.withUnit', { name, unit });
  return {
    fields: {
      speed: withUnit(t('measure.speed'), t('unit.ms')),
      course: withUnit(t('inspect.course'), '°'),
      hdop: 'HDOP',
      vdop: 'VDOP',
      pdop: 'PDOP',
      hacc: withUnit(t('measure.hacc'), t('unit.m')),
      vacc: withUnit(t('measure.vacc'), t('unit.m')),
      sats: t('measure.sats'),
      fix: t('measure.fix'),
      geoid: withUnit(t('field.geoid'), t('unit.m')),
      accel: withUnit(t('measure.accel'), t('unit.g')),
      hr: withUnit(t('measure.hr'), t('unit.bpm')),
      steps: t('measure.steps'),
    },
    fix: (q) => valueText('fix', q),
    presses: t('details.flags'),
  };
}

let running: AbortController | null = null;

/** Makes the track's file and hands it to the browser to save. One file at a time. */
export async function startExport(item: TrackItem, kind: ExportKind): Promise<void> {
  if (running) return;
  const name = trackName(item);
  const file = exportName(item.track, name, kind);
  const stop = new AbortController();
  running = stop;
  const began = performance.now();
  S.exportJob.value = { file, done: 0, shown: false };
  try {
    const blob = await buildExport(item.track, kind, {
      name, color: FAMILIES[item.fam % 3].badge, labels: kmlLabels(), signal: stop.signal,
      onProgress: (done) => { S.exportJob.value = { file, done, shown: performance.now() - began >= SHOW_PROGRESS_MS }; },
    });
    saveFile(blob, file);
    S.exportJob.value = null;
  } catch {
    S.exportJob.value = stop.signal.aborted ? null : { file, done: 0, shown: true, failed: true };
  } finally {
    running = null;
  }
}

export function cancelExport(): void {
  running?.abort();
}

export function ExportButton({ item }: { item: TrackItem }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const id = `tlp-export-${item.id}`;
  return (
    <div class="export">
      <button
        ref={btn} type="button" class="btn-outline" aria-haspopup="menu" aria-expanded={open ? 'true' : 'false'} aria-controls={open ? id : undefined}
        title={t('export.hint')} onClick={() => setOpen(!open)}
      >
        <IconDownload /><span class="btn-label">{t('export.button')}</span><IconChevronDown size={12} />
      </button>
      {open && <ExportMenu item={item} id={id} button={btn} close={(back) => { setOpen(false); if (back) btn.current?.focus(); }} />}
    </div>
  );
}

function ExportMenu({ item, id, button, close }: { item: TrackItem; id: string; button: { current: HTMLButtonElement | null }; close: (back: boolean) => void }) {
  const menu = useRef<HTMLDivElement>(null);
  const [up, setUp] = useState(false);
  // Escape closes it and gives the keyboard back to Export; pressing anywhere else just closes it.
  useDismiss(menu, () => close(true), button);
  useEffect(() => { menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus(); }, []);
  // It hangs from the button's right edge, as wide as the pane leaves room for on its left. Where there's no room
  // under the button (the foot of the list, a phone's sheet), it opens upward.
  useLayoutEffect(() => {
    const el = menu.current, pane = el?.closest('.panel-body')?.getBoundingClientRect(), b = button.current?.getBoundingClientRect();
    if (!el || !pane || !b) return;
    el.style.maxWidth = `${Math.min(300, b.right - pane.left - 8)}px`;
    setUp(el.getBoundingClientRect().bottom > pane.bottom && b.top - el.offsetHeight > pane.top);
  }, []);
  const items = () => [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
  const onKeyDown = (e: KeyboardEvent) => {
    const all = items(), at = all.indexOf(document.activeElement as HTMLElement);
    const to = e.key === 'ArrowDown' ? (at + 1) % all.length : e.key === 'ArrowUp' ? (at - 1 + all.length) % all.length : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : -1;
    if (to >= 0) { e.preventDefault(); all[to]?.focus(); }
    else if (e.key === 'Tab') close(false);
  };
  return (
    <div ref={menu} id={id} class={`export-menu${up ? ' is-up' : ''}`} role="menu" tabIndex={-1} aria-label={t('export.menu')} onKeyDown={onKeyDown}>
      {exportKinds(item.track).map((kind) => (
        <button
          key={kind} type="button" role="menuitem" class="export-item"
          onClick={() => { close(true); void startExport(item, kind); }}
        >
          <span class="export-kind">{t(`export.${kind}`)}</span>
          <span class="export-file">{exportName(item.track, trackName(item), kind)}</span>
        </button>
      ))}
    </div>
  );
}

/** The file being made, once it has taken a while: its progress and Cancel; or that it couldn't be made. */
export function ExportToast() {
  const job = S.exportJob.value;
  if (!job?.shown) return null;
  if (job.failed) {
    return (
      <div class="toast is-error" role="alert">
        <IconWarn size={16} />
        <span>{t('export.failed', { file: job.file })}</span>
        <button type="button" class="icon-btn" aria-label={t('common.dismiss')} title={t('common.dismiss')} onClick={() => { S.exportJob.value = null; }}><IconClose size={14} /></button>
      </div>
    );
  }
  return (
    <div class="toast export-toast" role="status">
      <span class="export-text">
        <span id="tlp-export-label">{t('export.saving', { file: job.file })}</span>
        <span class="progress" role="progressbar" aria-labelledby="tlp-export-label" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(job.done * 100)}>
          <span class="progress-fill" style={{ transform: `scaleX(${job.done})` }} />
        </span>
      </span>
      <button type="button" class="btn-amber" onClick={cancelExport}>{t('export.cancel')}</button>
    </div>
  );
}
