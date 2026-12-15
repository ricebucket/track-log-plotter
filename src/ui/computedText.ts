// Explanations for values the app computes, quoting the same constants the
// computations use.
import type { LoadedTrack, MeasureKey } from '../model/types';
import { locale, sentences, t, units } from '../state/store';
import { CLIMB_HYSTERESIS, ELE_SMOOTH_S, GRADE_HALF_WINDOW, MOVING_KMH } from '../derive/derive';
import { fmtEle, fmtNum, fmtSpeed } from '../format';
import { RUNNING_KMH } from '../color/scale';
import { unitOf } from './labels';

/** Why a track's speed is worked out from its positions: its file gives none, or speed at too few of its fixes (its note says how many). */
function speedDerived(track?: LoadedTrack): string {
  for (const n of track?.notes ?? []) if (n.kind === 'speedPartial') return t('computed.speedPartial', { n: n.percent });
  return t('computed.speedDerived');
}

/**
 * Whether a track's speeds are the ones its log records, the logger's own, while its average speed is worked out
 * from positions: a log with times whose file gives speed. Not a combined track: its speed is a blend of its logs'.
 */
export function speedRecorded(track: LoadedTrack): boolean {
  return track.derived.speedFromFile && track.format !== 'combined' && !track.timeless;
}

const eleText = (m: number) => `${fmtEle(m, units.value, locale.value)} ${unitOf('ele')}`;

/** A measure's description in the settings sheet; grade's says the distance it's worked out over, in the units in use. */
export function measureLong(key: MeasureKey): string {
  return t(`measure.${key}.long`, key === 'grade' ? { distance: eleText(GRADE_HALF_WINDOW * 2) } : undefined);
}

export const explain = {
  distance: () => t('computed.distance'),
  duration: () => t('computed.duration'),
  moving: () => t('computed.moving', { speed: `${fmtSpeed(MOVING_KMH, units.value, locale.value)} ${unitOf('speed')}` }),
  // Where the log records speed, both say that the average comes from positions and the top speed from the log.
  avgSpeed: (track?: LoadedTrack) => (track && speedRecorded(track) ? t('computed.avgSpeedRecorded') : t('computed.avgSpeed')),
  maxSpeed: (derived: boolean, track?: LoadedTrack) => (derived ? sentences(t('computed.maxSpeed'), speedDerived(track)) : t('computed.maxSpeedRecorded')),
  speedDerived: (track?: LoadedTrack) => speedDerived(track),
  grade: () => t('computed.grade', { distance: eleText(GRADE_HALF_WINDOW * 2), s: ELE_SMOOTH_S * 2 }),
  climb: () => t('computed.climb', { s: ELE_SMOOTH_S * 2, height: eleText(CLIMB_HYSTERESIS) }),
  eleRange: () => t('computed.eleRange'),
  interval: () => t('computed.interval'),
  medianHdop: () => t('computed.medianHdop'),
  medianSats: () => t('computed.medianSats'),
  corrected: () => t('computed.corrected'),
  ellipsoid: () => t('computed.ellipsoid'),
  hdopRelative: () => t('computed.hdopRelative'),
  shares: () => t('computed.shares'),
  sharesPoints: () => t('computed.sharesPoints'),
  accel: () => t('computed.accel'),
  steps: () => t('computed.steps'),
  stepsEven: (s: { edges: number[] }) => t('computed.stepsEven', { top: `${fmtNum(s.edges[0] * (s.edges.length + 1), locale.value, 1, 0)} ${unitOf('speed')}`, running: `${fmtSpeed(RUNNING_KMH, units.value, locale.value, 0)} ${unitOf('speed')}` }),
  stepsLog: (s: { edges: number[] }) => t('computed.stepsLog', { ratio: fmtNum(s.edges[1] / s.edges[0], locale.value, 1, 1), running: `${fmtSpeed(RUNNING_KMH, units.value, locale.value, 0)} ${unitOf('speed')}` }),
};
