import * as S from '../state/store';
import { t } from '../state/store';
import { mapFailed } from '../map/bridge';
import { APART_M } from '../combine/combine';
import { IconClose, IconWarn } from './icons';
import { metresText } from './labels';
import { fmtNum } from '../format';
import { focusAfterRender, rowButton } from './hooks';
import { ExportToast } from './Export';

/** Notices after loading: damaged files, files that couldn't be read, the load limit. */
export function Toasts() {
  const n = S.loadNotice.value;
  const errs = S.loadErrors.value;
  const skipped = S.skippedCount.value;
  const c = S.comboNotice.value;
  return (
    <div class="toasts">
      {mapFailed.value && <div class="toast is-error" role="alert"><IconWarn size={16} /><span>{t('toast.noMap')}</span></div>}
      <ExportToast />
      {n && (
        <div class="toast" role="status" data-load>
          <IconWarn size={16} />
          {/* No count here: the track's properties, a press away, list each problem by kind. */}
          <span>{t('toast.problems', { file: S.nameOf(n.id) })}</span>
          <button type="button" class="btn-amber" onClick={() => S.openDetails(n.id)}>{t('toast.showDetails')}</button>
          <button type="button" class="icon-btn" aria-label={t('common.dismiss')} title={t('common.dismiss')} onClick={S.dismissLoadNotice}><IconClose size={14} /></button>
        </div>
      )}
      {S.dropNotices.value.map((d) => <DropToast key={d.kind} notice={d} />)}
      {errs.length > 0 && (
        <div class="toast is-error" role="alert">
          <IconWarn size={16} />
          <span>{S.sentences(...errs.map((e) => t(`toast.error.${e.error}`, { file: e.file })))}</span>
          <button type="button" class="icon-btn" aria-label={t('common.dismiss')} title={t('common.dismiss')} onClick={() => { S.loadErrors.value = []; }}><IconClose size={14} /></button>
        </div>
      )}
      {c && <ComboToast notice={c} />}
      {skipped > 0 && (
        <div class="toast" role="status">
          <IconWarn size={16} />
          <span>{t('toast.skipped', { n: skipped })}</span>
          <button type="button" class="icon-btn" aria-label={t('common.dismiss')} title={t('common.dismiss')} onClick={() => { S.skippedCount.value = 0; }}><IconClose size={14} /></button>
        </div>
      )}
    </div>
  );
}

/**
 * Points left out as logs were read, one message per kind (the user's rule): each file and how many. Points without
 * a time among timed ones is an error; the others, notices.
 */
function DropToast({ notice: d }: { notice: S.DropNotice }) {
  const error = d.kind === 'timeless';
  const list = d.files.map((f) => {
    const file = S.nameOf(f.id);
    return f.n === null ? file : t('drop.inFile', { n: fmtNum(f.n, S.locale.value, 0, 0), file });
  }).join(t('list.sep'));
  const dismiss = () => S.dismissDrop(d.kind);
  return (
    <div class={`toast${error ? ' is-error' : ''}`} role={error ? 'alert' : 'status'} data-drop={d.kind}>
      <IconWarn size={16} />
      <span>{t(`drop.${d.kind}`, { list })}</span>
      {d.files.length === 1 && <button type="button" class="btn-amber" onClick={() => S.openDetails(d.files[0].id)}>{t('toast.showDetails')}</button>}
      <button type="button" class="icon-btn" aria-label={t('common.dismiss')} title={t('common.dismiss')} onClick={dismiss}><IconClose size={14} /></button>
    </div>
  );
}

/** What pressing Combine ran into: a time zone to check, the same recording twice, logs that may not be one trip. */
function ComboToast({ notice: n }: { notice: S.ComboNotice }) {
  const dismiss = S.dismissCombo;
  const text = n.kind === 'zone' ? t(n.none ? 'combine.zoneNone' : 'combine.zone', { file: S.nameOf(n.id) })
    : n.kind === 'duplicate' ? (n.pair ? t('combine.duplicateOf', { a: S.letterOf(n.pair[0]), b: S.letterOf(n.pair[1]) }) : t('combine.duplicate'))
    : n.kind === 'apart' ? t('combine.apart', { distance: metresText(APART_M) })
    : n.kind === 'full' ? t('combine.full')
    : n.kind === 'tooLong' ? t('combine.tooLong')
    : t('combine.empty');
  // The notice shows only while the tracks it is about are in the list: its button opens the one it names.
  const showZone = () => {
    if (n.kind !== 'zone') return;
    dismiss();
    S.endSelect();
    S.openDetails(n.id);
  };
  const combineAnyway = () => {
    // The notice goes as the track is added: the keyboard moves on to its row.
    const id = n.kind === 'zone' ? S.confirmZone() : S.confirmApart();
    if (id) focusAfterRender(() => rowButton(id));
  };
  return (
    <div class="toast" role="status" data-combo={n.kind}>
      <IconWarn size={16} />
      <span>{text}</span>
      {n.kind === 'zone' && <button type="button" class="btn-amber" onClick={showZone}>{t('toast.showDetails')}</button>}
      {(n.kind === 'apart' || (n.kind === 'zone' && n.ids)) && <button type="button" class="btn-amber" onClick={combineAnyway}>{t('combine.anyway')}</button>}
      <button type="button" class="icon-btn" aria-label={t('common.dismiss')} title={t('common.dismiss')} onClick={dismiss}><IconClose size={14} /></button>
    </div>
  );
}
