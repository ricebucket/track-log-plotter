import * as S from '../state/store';
import { t } from '../state/store';
import { openFilePicker } from './Panel';
import { IconFolder, IconLock, IconUpload } from './icons';
import { useFocusAfterRender } from './hooks';

/** Before any track is open. */
export function EmptyState() {
  const loading = S.loadingCount.value > 0;
  const progress = S.sampleProgress.value;
  // The last track removed from the list: the keyboard goes on to the Open button here.
  useFocusAfterRender();
  return (
    <>
      <div class="brand-pill">
        <span class="app-title">{t('app.name')}</span>
      </div>
      <div class="empty-wrap">
        <main class="empty-card" aria-labelledby="empty-h">
          <div class="empty-text">
            <h1 id="empty-h">{t('empty.title')}</h1>
            <p>{t('empty.desc')}</p>
          </div>
          <div class="empty-actions">
            <button type="button" class="btn-dark big" onClick={openFilePicker} disabled={loading}><IconFolder />{t('empty.open')}</button>
            <button type="button" class="btn-outline big" onClick={() => { void S.loadSample(); }} disabled={loading}>{t('empty.sample')}</button>
          </div>
          {progress === null ? (
            <div class="drop-hint"><IconUpload /><span>{loading ? t('empty.loading') : t('empty.drop')}</span></div>
          ) : (
            // The samples come over the network, which can take a while on a first visit: a bar fills as they come in.
            <div class="drop-hint sample-progress">
              <span id="sample-progress-label">{t('empty.sampleLoading')}</span>
              <div class="progress" role="progressbar" aria-labelledby="sample-progress-label" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
                <div class="progress-fill" style={{ transform: `scaleX(${progress})` }} />
              </div>
            </div>
          )}
          <div class="privacy"><IconLock /><span>{t('empty.privacy')}</span></div>
        </main>
      </div>
    </>
  );
}
