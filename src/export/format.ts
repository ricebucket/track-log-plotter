// Text for the exported files: numbers as short as they can be written without changing them, UTC times, and XML
// escapes. Called once or more per fix, so each is a few arithmetic steps, not a general formatter.

const POW = [1, 10, 100, 1000, 1e4, 1e5, 1e6, 1e7, 1e8];
const ZEROS = ['', '0', '00', '000', '0000', '00000', '000000', '0000000'];

/**
 * A number with at most `digits` decimals, trailing zeros left off: 40.768095, 25.4, 9. The columns hold heights,
 * DOPs and speeds in 32 bits (about 7 significant digits), so rounding to the decimals a file can carry writes the
 * file's own digits back (25.4, not 25.399999618530273). Written from whole numbers (the rounded value's whole part
 * and its decimals), which is several times quicker than writing out a fraction; never with an exponent, which XML
 * numbers don't allow.
 */
export function dec(v: number, digits: number): string {
  const p = POW[digits];
  // Rounded the same way either side of zero: half away from it.
  const r = Math.round((v < 0 ? -v : v) * p);
  if (r === 0) return '0';
  const sign = v < 0 ? '-' : '';
  const whole = Math.floor(r / p);
  let frac = r - whole * p;
  if (frac === 0) return sign + whole;
  // The decimals without their trailing zeros, with the leading zeros they need.
  let k = digits;
  while (frac % 10 === 0) { frac /= 10; k--; }
  const f = String(frac);
  return `${sign}${whole}.${ZEROS[k - f.length]}${f}`;
}

const DAY_MS = 86_400_000;
let dayStart = NaN, dayText = '';
const two = (n: number) => (n < 10 ? `0${n}` : String(n));

/**
 * A moment in UTC as ISO 8601, as GPX and KML write times: 2026-06-14T13:05:00Z, with milliseconds only when it
 * has them (2026-06-14T13:05:00.250Z). The date is worked out once per day of fixes.
 */
export function isoUtc(t: number): string {
  const ms = Math.round(t);
  if (!(ms >= dayStart && ms < dayStart + DAY_MS)) {
    dayStart = Math.floor(ms / DAY_MS) * DAY_MS;
    dayText = new Date(dayStart).toISOString().slice(0, 11);
  }
  let r = ms - dayStart;
  const h = Math.floor(r / 3_600_000); r -= h * 3_600_000;
  const m = Math.floor(r / 60_000); r -= m * 60_000;
  const s = Math.floor(r / 1000); r -= s * 1000;
  return `${dayText}${two(h)}:${two(m)}:${two(s)}${r ? `.${r < 10 ? '00' : r < 100 ? '0' : ''}${r}` : ''}Z`;
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

/** Text for XML, in an element or an attribute; characters XML 1.0 can't hold at all are left out. */
export function esc(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '').replace(/[&<>"']/g, (c) => ESC[c]);
}
