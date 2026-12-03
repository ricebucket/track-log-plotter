import type { Columns, FixQuality } from '../model/types';
import { haversine } from '../derive/geo';

/**
 * Fixes at exactly 0, 0 are dropped unless another fix of the track comes this
 * close to that point (m): far from it, 0, 0 is what some loggers write without
 * a fix. The user's rule.
 */
export const NULL_ISLAND_NEAR_M = 100_000;

export interface FixInput {
  t: number;
  lat: number;
  lon: number;
  ele?: number;
  speed?: number;
  course?: number;
  hdop?: number;
  vdop?: number;
  pdop?: number;
  sats?: number;
  fixq?: FixQuality;
  geoid?: number;
  accel?: number;
  /** Heart rate (beats per minute), steps (as the file counts them), and horizontal and vertical accuracy (m). */
  hr?: number;
  steps?: number;
  hacc?: number;
  vacc?: number;
  line: number;
  lineEnd?: number;
  seg?: boolean;
}

export interface CleanCounts {
  /** Fixes left out for their position: not a number, or off the Earth. */
  badPosition: number;
  /** Fixes left out at exactly 0, 0, far from the rest of the track (see NULL_ISLAND_NEAR_M). */
  nullIsland: number;
  /** Kept fixes earlier than the fix before them, and the first one's line. */
  outOfOrder: number;
  outOfOrderLine: number;
  /** Kept fixes at the same time as the fix before them. */
  sameTime: number;
}

type F32Key = 'ele' | 'speed' | 'course' | 'hdop' | 'vdop' | 'pdop' | 'sats' | 'geoid' | 'accel' | 'hr' | 'steps' | 'hacc' | 'vacc';

/** A value for a measurement column: NaN for anything missing or not finite. */
const val = (v: number | undefined): number => (Number.isFinite(v) ? (v as number) : NaN);

/** A copy of a typed array with room for `cap` values. */
export function grown<T extends Float64Array | Float32Array | Int32Array | Int8Array | Uint8Array>(a: T, cap: number): T {
  const b = new (a.constructor as new (n: number) => T)(cap);
  b.set(a);
  return b;
}

/** A position on the Earth (NaN fails both comparisons). 0, 0 is one: see NULL_ISLAND_NEAR_M. */
export function isPosition(lat: number, lon: number): boolean {
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}

/**
 * Collects fixes into growable typed arrays, in the file's order: fixes that
 * go back in time, or repeat the time before, are kept (and counted). Every
 * column is its own field, written directly: no per-fix lookups. A builder for
 * a log without times (`timeless`) takes fixes whose time is NaN.
 */
export class ColumnBuilder {
  constructor(private readonly timeless = false) {}
  private cap = 1024;
  n = 0;
  t = new Float64Array(this.cap);
  lat = new Float64Array(this.cap);
  lon = new Float64Array(this.cap);
  ele = new Float32Array(this.cap);
  speed = new Float32Array(this.cap);
  course = new Float32Array(this.cap);
  hdop = new Float32Array(this.cap);
  vdop = new Float32Array(this.cap);
  pdop = new Float32Array(this.cap);
  sats = new Float32Array(this.cap);
  geoid = new Float32Array(this.cap);
  /** Public so a reader can fill it in once each fix's readings are known. */
  accel = new Float32Array(this.cap);
  hr = new Float32Array(this.cap);
  steps = new Float32Array(this.cap);
  hacc = new Float32Array(this.cap);
  vacc = new Float32Array(this.cap);
  fixq = new Int8Array(this.cap);
  line = new Int32Array(this.cap);
  lineEnd = new Int32Array(this.cap);
  seg = new Uint8Array(this.cap);
  counts: CleanCounts = { badPosition: 0, nullIsland: 0, outOfOrder: 0, outOfOrderLine: 0, sameTime: 0 };
  private pendingSeg = false;

  private grow() {
    const cap = this.cap * 2;
    this.t = grown(this.t, cap); this.lat = grown(this.lat, cap); this.lon = grown(this.lon, cap);
    this.ele = grown(this.ele, cap); this.speed = grown(this.speed, cap); this.course = grown(this.course, cap);
    this.hdop = grown(this.hdop, cap); this.vdop = grown(this.vdop, cap); this.pdop = grown(this.pdop, cap);
    this.sats = grown(this.sats, cap); this.geoid = grown(this.geoid, cap); this.accel = grown(this.accel, cap);
    this.hr = grown(this.hr, cap); this.steps = grown(this.steps, cap); this.hacc = grown(this.hacc, cap); this.vacc = grown(this.vacc, cap);
    this.fixq = grown(this.fixq, cap); this.line = grown(this.line, cap); this.lineEnd = grown(this.lineEnd, cap);
    this.seg = grown(this.seg, cap);
    this.cap = cap;
  }

  /** The next fix starts a new segment (no line drawn from the previous fix). */
  breakSegment() { if (this.n > 0) this.pendingSeg = true; }

  push(f: FixInput): boolean {
    if (!this.timeless && !Number.isFinite(f.t)) return false;
    if (!isPosition(f.lat, f.lon)) { this.counts.badPosition++; return false; }
    const n = this.n;
    if (n > 0 && !this.timeless) {
      const lastT = this.t[n - 1];
      if (f.t < lastT) {
        if (this.counts.outOfOrder === 0) this.counts.outOfOrderLine = f.line;
        this.counts.outOfOrder++;
      } else if (f.t === lastT) this.counts.sameTime++;
    }
    if (n === this.cap) this.grow();
    this.t[n] = f.t;
    this.lat[n] = f.lat;
    this.lon[n] = f.lon;
    this.ele[n] = val(f.ele); this.speed[n] = val(f.speed); this.course[n] = val(f.course);
    this.hdop[n] = val(f.hdop); this.vdop[n] = val(f.vdop); this.pdop[n] = val(f.pdop);
    this.sats[n] = val(f.sats); this.geoid[n] = val(f.geoid); this.accel[n] = val(f.accel);
    this.hr[n] = val(f.hr); this.steps[n] = val(f.steps); this.hacc[n] = val(f.hacc); this.vacc[n] = val(f.vacc);
    this.fixq[n] = f.fixq ?? 0;
    this.line[n] = f.line;
    this.lineEnd[n] = f.lineEnd ?? f.line;
    this.seg[n] = f.seg || this.pendingSeg ? 1 : 0;
    this.pendingSeg = false;
    this.n = n + 1;
    return true;
  }

  /**
   * Builds the columns. Fixes at exactly 0, 0 are dropped when no other fix
   * comes within NULL_ISLAND_NEAR_M of that point (counted in nullIsland).
   */
  build(): Columns {
    const n = this.n;
    const keep = new Uint8Array(n).fill(1);
    let atNull = 0, near = false;
    for (let i = 0; i < n; i++) {
      const la = this.lat[i], lo = this.lon[i];
      if (la === 0 && lo === 0) atNull++;
      else if (!near && Math.abs(la) < 1 && Math.abs(lo) < 1 && haversine(la, lo, 0, 0) <= NULL_ISLAND_NEAR_M) near = true;
    }
    if (atNull && !near) {
      for (let i = 0; i < n; i++) if (this.lat[i] === 0 && this.lon[i] === 0) keep[i] = 0;
      this.counts.nullIsland = atNull;
    }
    let m = 0;
    for (let i = 0; i < n; i++) m += keep[i];
    if (m === n) {
      // Nothing dropped (the usual case): straight copies.
      const out: Columns = {
        n, t: this.t.slice(0, n), lat: this.lat.slice(0, n), lon: this.lon.slice(0, n),
        ele: this.ele.slice(0, n), speed: this.speed.slice(0, n), course: this.course.slice(0, n),
        hdop: this.hdop.slice(0, n), vdop: this.vdop.slice(0, n), pdop: this.pdop.slice(0, n),
        sats: this.sats.slice(0, n), fixq: this.fixq.slice(0, n), geoid: this.geoid.slice(0, n), accel: this.accel.slice(0, n),
        hr: this.hr.slice(0, n), steps: this.steps.slice(0, n), hacc: this.hacc.slice(0, n), vacc: this.vacc.slice(0, n),
        line: this.line.slice(0, n), lineEnd: this.lineEnd.slice(0, n), seg: this.seg.slice(0, n),
      };
      if (n) out.seg[0] = 0;
      return out;
    }
    const out: Columns = {
      n: m,
      t: new Float64Array(m), lat: new Float64Array(m), lon: new Float64Array(m),
      ele: new Float32Array(m), speed: new Float32Array(m), course: new Float32Array(m),
      hdop: new Float32Array(m), vdop: new Float32Array(m), pdop: new Float32Array(m),
      sats: new Float32Array(m), fixq: new Int8Array(m), geoid: new Float32Array(m), accel: new Float32Array(m),
      hr: new Float32Array(m), steps: new Float32Array(m), hacc: new Float32Array(m), vacc: new Float32Array(m),
      line: new Int32Array(m), lineEnd: new Int32Array(m), seg: new Uint8Array(m),
    };
    let j = 0;
    let carrySeg = 0;
    for (let i = 0; i < n; i++) {
      if (!keep[i]) { carrySeg |= this.seg[i]; continue; }
      out.t[j] = this.t[i];
      out.lat[j] = this.lat[i];
      out.lon[j] = this.lon[i];
      out.ele[j] = this.ele[i]; out.speed[j] = this.speed[i]; out.course[j] = this.course[i];
      out.hdop[j] = this.hdop[i]; out.vdop[j] = this.vdop[i]; out.pdop[j] = this.pdop[i];
      out.sats[j] = this.sats[i]; out.geoid[j] = this.geoid[i]; out.accel[j] = this.accel[i];
      out.hr[j] = this.hr[i]; out.steps[j] = this.steps[i]; out.hacc[j] = this.hacc[i]; out.vacc[j] = this.vacc[i];
      out.fixq[j] = this.fixq[i];
      out.line[j] = this.line[i];
      out.lineEnd[j] = this.lineEnd[i];
      out.seg[j] = (this.seg[i] | carrySeg) && j > 0 ? 1 : 0;
      carrySeg = 0;
      j++;
    }
    return out;
  }
}

/** Which columns hold at least one value. */
export function present(cols: Columns, k: F32Key): boolean {
  const a = cols[k];
  for (let i = 0; i < a.length; i++) if (!Number.isNaN(a[i])) return true;
  return false;
}

/** The fixes with keep[i] set, in order: every column cut down alike (k = how many are kept). */
export function keepFixes(c: Columns, keep: Uint8Array, k: number): Columns {
  const out: Record<string, unknown> = { n: k };
  for (const [name, a] of Object.entries(c)) {
    if (name === 'n') continue;
    const src = a as Float64Array;
    const dst = new (src.constructor as Float64ArrayConstructor)(k);
    for (let i = 0, j = 0; i < c.n; i++) if (keep[i]) dst[j++] = src[i];
    out[name] = dst;
  }
  return out as unknown as Columns;
}
