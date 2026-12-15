import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { initialLang, LANGS, LOCALE, MESSAGES, placeholders, translate, type Lang } from '../../src/i18n/i18n';
import { MEASURES, type FieldKey, type Note, type ParseResult, type Problem, type SpeedUnit } from '../../src/model/types';
import { BASEMAP_IDS } from '../../src/map/basemaps';
import type { Units } from '../../src/format';
import type { ExportKind } from '../../src/export/index';
import type { scaleBar } from '../../src/ui/scaleBar';
import { ROOT } from '../helpers/fixtures';
import * as S from '../../src/state/store';
import { labeled, noteText, problemBody, problemTitle } from '../../src/ui/labels';
import { searchZones } from '../../src/time/zones';

const en = MESSAGES.en;

/** Every value of a string union, checked by the compiler: one missing, or one too many, doesn't compile. */
const every = <K extends string>(values: Record<K, true>) => Object.keys(values) as K[];

/**
 * Every key the code builds at run time (`measure.${key}`, `problem.${kind}.title`…), each listed in full
 * from the values it's built from, so a key nothing builds counts as unused.
 */
function builtKeys(): Set<string> {
  const problems = every<Problem['kind']>({ truncated: true, checksum: true, glued: true, garbage: true, noSentence: true, badRows: true, unclosed: true, badXml: true, noFixes: true });
  const notes = every<Note['kind']>({
    speedUnit: true, speedDerived: true, speedPartial: true, hdopRelative: true, ignored: true, void: true, badPosition: true, nullIsland: true,
    timeless: true, noTimes: true, outOfOrder: true, sameTime: true, noZone: true,
    noDate: true, midnight: true, gaps: true, eleZero: true, zeroSats: true, route: true, motion: true, repeatsDropped: true,
  });
  const fields = every<FieldKey>({ time: true, position: true, ele: true, speed: true, course: true, hdop: true, vdop: true, pdop: true, sats: true, fix: true, geoid: true, accel: true, hr: true, steps: true, hacc: true, vacc: true, flags: true });
  // The extension fields a file can have that the app doesn't use, named in the "Not used" note (gpx.ts, nmea.ts).
  const unused = ['satsInView', 'cadence', 'temperature', 'power', 'depth', 'distance'];
  const speedUnits = every<SpeedUnit>({ ms: true, kmh: true, knots: true, mph: true });
  const scaleUnits = every<ReturnType<typeof scaleBar>['unit']>({ m: true, km: true, ft: true, mi: true });
  const errors = every<Extract<ParseResult, { ok: false }>['error']>({ unknownFormat: true, empty: true, tooBig: true, unreadable: true });
  const units = every<Units>({ metric: true, imperial: true });
  const exports = every<ExportKind>({ gpx: true, kmz: true });
  return new Set([
    ...[...MEASURES, 'none'].map((k) => `measure.${k}`), ...MEASURES.map((k) => `measure.${k}.long`),
    ...[...MEASURES, 'hdopRelative'].map((k) => `halo.hint.${k}`),
    ...BASEMAP_IDS.map((k) => `basemap.${k}`),
    ...problems.flatMap((k) => [`problem.${k}.title`, `problem.${k}.body`]),
    ...notes.map((k) => `note.${k}`),
    ...[...fields, ...unused].map((k) => `field.${k}`),
    ...[...speedUnits, ...scaleUnits].map((k) => `unit.${k}`),
    ...errors.map((k) => `toast.error.${k}`),
    ...units.map((k) => `settings.${k}`),
    // One message for each kind of points left out as a log is read (Toasts.tsx).
    ...S.DROP_KINDS.map((k) => `drop.${k}`),
    // The formats in the Export menu (Export.tsx).
    ...exports.map((k) => `export.${k}`),
  ]);
}

function files(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.(ts|tsx)$/.test(n)) out.push(p);
  }
  return out;
}

describe('translations', () => {
  it('defines each key once in each file (a second one would quietly replace the first)', () => {
    for (const lang of LANGS) {
      const f = `${LOCALE[lang]}.json`;
      const keys = [...readFileSync(join(ROOT, 'src', 'i18n', f), 'utf8').matchAll(/^\s*"([^"]+)"\s*:/gm)].map((m) => m[1]);
      expect(keys.filter((k, i) => keys.indexOf(k) !== i), f).toEqual([]);
    }
  });

  it('has every key in every language', () => {
    for (const lang of LANGS) expect(Object.keys(MESSAGES[lang]).sort(), lang).toEqual(Object.keys(en).sort());
  });

  it('uses the same placeholders in every language', () => {
    for (const lang of LANGS) for (const k of Object.keys(en)) expect(placeholders(MESSAGES[lang][k]), `${lang}: ${k}`).toEqual(placeholders(en[k]));
  });

  it('gives each message the values it has places for, wherever the code names a message and its values outright', () => {
    // The demo video's script went on handing { id } to messages whose place had been renamed {letter}: it looked for
    // buttons named "Hide track {letter}", and the recording stopped there. Nothing compared a call with its message.
    const call = /\bt\(\s*'([\w.]+)'\s*,\s*\{([^{}]*)\}\s*\)/g;
    let checked = 0;
    for (const f of [...files(join(ROOT, 'src')), ...files(join(ROOT, 'tests', 'video'))]) {
      for (const [, key, body] of readFileSync(f, 'utf8').matchAll(call)) {
        // A value spread in from elsewhere can't be read here.
        if (!(key in en) || body.includes('...')) continue;
        const given = body.split(',').map((part) => part.trim().split(/[:\s]/)[0]);
        expect(placeholders(en[key]).filter((name) => !given.includes(name)), `${f.slice(ROOT.length + 1)}: t('${key}', {${body}})`).toEqual([]);
        checked++;
      }
    }
    // Enough of them to know the search still finds the calls.
    expect(checked).toBeGreaterThan(40);
  });

  it('picks plural forms', () => {
    expect(translate('en', 'track.problems', { n: 1 })).toBe('1 problem');
    expect(translate('en', 'track.problems', { n: 3 })).toBe('3 problems');
    expect(translate('zh', 'track.problems', { n: 3 })).toBe('3 个问题');
  });

  it('describes reading problems in words that fit every format', () => {
    // A Columbus Fusion log can end mid-line too, and its lines have no checksums.
    const cut = { line: 9, chars: 12, kept: 8 };
    const english = translate('en', 'problem.truncated.body', cut), zh = translate('zh', 'problem.truncated.body', cut);
    for (const part of ['Line 9 ', '12 characters', '8 fixes']) expect(english).toContain(part);
    expect(english).not.toMatch(/sentence|checksum/i);
    for (const part of ['第 9 行', '12 个字符', '8 个定位点']) expect(zh).toContain(part);
    expect(zh).not.toMatch(/语句|校验/);
    expect(translate('en', 'problem.badRows.title', { n: 1 })).toMatch(/^1 row\b/);
    expect(translate('en', 'problem.badRows.title', { n: 4 })).toMatch(/^4 rows\b/);
    expect(translate('zh', 'problem.badRows.title', { n: 4 })).toMatch(/^4 行/);
    expect(translate('zh', 'problem.badRows.body', { line: 3 })).toContain('第 3 行');
    expect(translate('en', 'note.timeless', { n: 1 })).toMatch(/^1 point\b/);
    expect(translate('zh', 'note.timeless', { n: 3 })).toContain('3 个');
  });

  it('counts the fixes with 0 satellites and the ones that repeat a position, each with its own plural', () => {
    const note = (lang: 'en' | 'zh', count: number, stale: number) => { S.lang.value = lang; return noteText({ kind: 'zeroSats', count, stale }); };
    expect(note('en', 1, 0)).toMatch(/^1 fix reports\b(?!.*repeat)/);
    expect(note('en', 5, 0)).toMatch(/^5 fixes report\b(?!.*repeat)/);
    expect(note('en', 5, 1)).toMatch(/^5 fixes report\b.*\b1 of them repeats\b/);
    expect(note('en', 5, 3)).toMatch(/\b3 of them repeat\b/);
    expect(note('en', 1, 1)).toMatch(/^1 fix reports\b.*\band repeats\b/);
    expect(note('en', 5, 5)).toMatch(/\ball of them repeat\b/);
    expect(note('zh', 5, 1)).toMatch(/5 个.*其中 1 个/);
    expect(note('zh', 5, 5)).toMatch(/^(?!.*其中).*5 个/);
    S.lang.value = 'en';
  });

  it('words a reading problem for one and for several', () => {
    const body = (lang: Lang, kind: 'checksum' | 'badRows', count: number) => { S.lang.value = lang; return problemBody({ kind, count, line: 7 }); };
    expect(body('en', 'checksum', 1)).toMatch(/^At line 7\b.*\bIt was skipped\b/);
    expect(body('en', 'checksum', 3)).toMatch(/^Starting at line 7\b.*\bThey were skipped\b/);
    // Kept fixes say where the first one is, for one and for several.
    const note = (lang: Lang, count: number) => { S.lang.value = lang; return noteText({ kind: 'outOfOrder', count, line: 7 }); };
    expect(note('en', 1)).toMatch(/^At line 7, 1 fix is\b.*\bIt's kept\b/);
    expect(note('en', 3)).toMatch(/^Starting at line 7, 3 fixes are\b.*\bThey're kept\b/);
    // Chinese has one form, worded to fit any count.
    expect(body('zh', 'checksum', 1)).toContain('第 7 行');
    expect(note('zh', 3)).toMatch(/第 7 行.*3 个/);
    S.lang.value = 'en';
  });

  it('groups large counts in notes and problems, and still picks the plural form by the count', () => {
    const note = (lang: Lang, n: Note) => { S.lang.value = lang; return noteText(n); };
    const title = (lang: Lang, p: Problem) => { S.lang.value = lang; return problemTitle(p); };
    expect(note('en', { kind: 'badPosition', count: 1 })).toMatch(/^1 point was\b/);
    expect(note('en', { kind: 'badPosition', count: 12_345 })).toMatch(/^12,345 points were\b/);
    expect(note('zh', { kind: 'badPosition', count: 12_345 })).toContain('12,345');
    expect(note('en', { kind: 'zeroSats', count: 2000, stale: 1 })).toMatch(/^2,000 fixes\b.*\b1 of them repeats\b/);
    expect(note('en', { kind: 'zeroSats', count: 2000, stale: 1500 })).toMatch(/\b1,500 of them repeat\b/);
    expect(note('en', { kind: 'repeatsDropped', count: 1200, long: 1 })).toMatch(/^1,200 fixes\b.*\b1 stretch\b/);
    expect(title('en', { kind: 'checksum', count: 1, line: 7 })).toMatch(/^1 sentence\b.*\bits checksum$/);
    expect(title('en', { kind: 'checksum', count: 1500, line: 7 })).toMatch(/^1,500 sentences\b.*\btheir checksums$/);
    expect(title('zh', { kind: 'checksum', count: 1500, line: 7 })).toMatch(/^1,500 /);
    // Line numbers stay as an editor shows them.
    S.lang.value = 'en';
    const body = problemBody({ kind: 'truncated', line: 12_001, chars: 12, kept: 12_000 });
    expect(body).toContain('Line 12001 ');
    expect(body).toContain('12,000 fixes');
  });

  it('says how long the longest gap lasts, as the Duration row writes a time', () => {
    const note = (lang: Lang, count: number, longestS: number) => { S.lang.value = lang; return noteText({ kind: 'gaps', count, longestS }); };
    expect(note('en', 1, 45)).toMatch(/^1 gap\b(?!.*longest).*\b0:00:45\b/);
    expect(note('en', 2, 43_210.4)).toMatch(/^2 gaps\b.*\blongest\b.*\b12:00:10\b/);
    expect(note('en', 1500, 600)).toMatch(/^1,500 gaps\b.*\b0:10:00\b/);
    expect(note('zh', 2, 43_210.4)).toMatch(/最长.*12:00:10/);
    // One gap: how long it lasts, not "the longest", in Chinese too.
    expect(note('zh', 1, 45)).toMatch(/^(?!.*最长).*\b0:00:45\b/);
    S.lang.value = 'en';
  });

  it("says whether a speed unit is the file's own, the one its numbers match, a guess, or picked", () => {
    const text = (lang: 'en' | 'zh', n: Note) => { S.lang.value = lang; return noteText(n); };
    const unit = (u: SpeedUnit, inferred: boolean, more: { unsure?: true; chosen?: true } = {}): Note => ({ kind: 'speedUnit', unit: u, inferred, ...more });
    // Four different sentences, each naming the unit it's about.
    const english = [unit('knots', false), unit('kmh', true), unit('ms', true, { unsure: true }), unit('kmh', true, { chosen: true })].map((n) => text('en', n));
    expect(new Set(english).size).toBe(4);
    english.forEach((s, i) => expect(s).toContain(['knots', 'km/h', 'm/s', 'km/h'][i]));
    const zh = [unit('knots', false), unit('kmh', true), unit('ms', true, { unsure: true }), unit('knots', true, { chosen: true })].map((n) => text('zh', n));
    expect(new Set(zh).size).toBe(4);
    zh.forEach((s, i) => expect(s).toContain(['节', 'km/h', 'm/s', '节'][i]));
    // The guess names the properties page's section by its heading.
    for (const lang of ['en', 'zh'] as const) expect(text(lang, unit('ms', true, { unsure: true }))).toContain(`“${translate(lang, 'details.speedUnit')}”`);
    S.lang.value = 'en';
  });

  it('never lists the file types the app reads: not on the start card, the drop overlay or the unknown-file notice', () => {
    // A file's own format still shows on its badge, and the Google hints name the files Google takes.
    for (const lang of LANGS) {
      const keys = Object.keys(MESSAGES[lang]).filter((k) => k.startsWith('empty.') || k === 'drop.overlay' || k === 'toast.error.unknownFormat');
      expect(keys.length, lang).toBeGreaterThan(5);
      for (const k of keys) expect(`${k}: ${JSON.stringify(MESSAGES[lang][k])}`).not.toMatch(/GPX|NMEA|Fusion|CSV/);
    }
    // Nor do the READMEs (they had "Supports GPX…, NMEA and Columbus Fusion (CSV)" and named them in four more places).
    for (const f of ['README.md', 'README.zh-CN.md']) expect(readFileSync(join(ROOT, f), 'utf8'), f).not.toMatch(/GPX|NMEA|Fusion|CSV/);
  });

  it("titles each README with the app's name in its own language, and leaves the English name out of the Chinese docs", () => {
    // The Chinese README's title and the development guide's first line read 轨迹绘图器（Track Log Plotter） before.
    const doc = (f: string) => readFileSync(join(ROOT, f), 'utf8');
    expect(['README.md', 'README.zh-CN.md'].map((f) => doc(f).split('\n')[0])).toEqual([`# ${translate('en', 'app.name')}`, `# ${translate('zh', 'app.name')}`]);
    for (const f of ['README.zh-CN.md', 'DEVELOPMENT.zh-CN.md']) expect(doc(f), f).not.toContain(translate('en', 'app.name'));
  });

  it('says "this device" rather than "this computer", which reads oddly on a phone (Chinese has 本机)', () => {
    expect(JSON.stringify(MESSAGES.en)).not.toMatch(/computer/i);
    // The page's description, which search results and link previews show, too.
    expect(readFileSync(join(ROOT, 'index.html'), 'utf8')).not.toMatch(/computer/i);
    for (const k of ['empty.privacy', 'clock.thisDevice']) expect(translate('en', k), k).toMatch(/this device/i);
    expect(translate('zh', 'clock.thisDevice')).toContain('本机');
  });

  it('calls Fit 全览 in Chinese, not 缩放 (zoom), and the button that centers the picked fix "Go to the fix"', () => {
    // 缩放 sat beside 重置缩放 (Reset zoom) and the map's 放大 and 缩小; nothing else in the app says cursor (光标).
    for (const k of ['map.fit', 'map.fitShort', 'map.fitZoomed']) expect(translate('zh', k), k).toMatch(/^(?!.*缩放).*全览/);
    expect([translate('en', 'timeline.toPoint'), translate('zh', 'timeline.toPoint')]).toEqual(['Go to the fix', '转到定位点']);
    expect(JSON.stringify(MESSAGES.en)).not.toMatch(/cursor/i);
    expect(JSON.stringify(MESSAGES.zh)).not.toMatch(/光标/);
  });

  it('joins a label and its text with each language\'s own colon', () => {
    S.lang.value = 'zh';
    expect(labeled('距离', '相邻定位点之间')).toBe('距离：相邻定位点之间');
    S.lang.value = 'en';
    expect(labeled('Distance', 'between fixes')).toBe('Distance: between fixes');
  });

  it('says in Chinese that the time zones are searched by their English names, as the search works', () => {
    expect(translate('zh', 'zone.search')).toContain('英文');
    expect(searchZones('上海', 0)).toEqual([]);
    expect(searchZones('shanghai', 0).map((z) => z.id)).toContain('Asia/Shanghai');
  });

  it('falls back to English, then to the key', () => {
    expect(translate('zh', 'no.such.key')).toBe('no.such.key');
  });

  it('chooses the first language from the address, the saved choice, then the browser', () => {
    expect(initialLang('?lang=zh-CN', 'en', ['en-US'])).toBe('zh');
    expect(initialLang('', 'zh', ['en-US'])).toBe('zh');
    expect(initialLang('', null, ['zh-TW', 'en'])).toBe('zh');
    expect(initialLang('', null, ['fr-FR', 'en-GB'])).toBe('en');
    expect(initialLang('', null, ['fr-FR'])).toBe('en');
  });

  it('every key used in the code exists, and every message is used', () => {
    const src = files(join(ROOT, 'src')).map((f) => readFileSync(f, 'utf8')).join('\n');
    const used = new Set([...src.matchAll(/\bt\(\s*'([\w.]+)'/g)].map((m) => m[1]));
    // Messages read in a given language rather than the current one: translate(lang, 'key').
    for (const m of src.matchAll(/\btranslate\(\s*[\w!.]+\s*,\s*'([\w.]+)'/g)) used.add(m[1]);
    // One of two keys: t(cond ? 'a' : 'b').
    for (const m of src.matchAll(/\bt\(\s*[\w.!]+\s*\?\s*'([\w.]+)'\s*:\s*'([\w.]+)'/g)) used.add(m[1]).add(m[2]);
    for (const k of used) expect(en[k], `missing message ${k}`).toBeDefined();
    // Keys built at run time, listed in full; each prefix the code builds keys from has keys listed there.
    const built = builtKeys();
    for (const k of built) expect(en[k], `missing message ${k}`).toBeDefined();
    const prefixes = new Set([...src.matchAll(/\bt\(\s*`([\w.]+)\$\{/g)].map((m) => m[1]));
    expect(prefixes.size).toBeGreaterThan(0);
    for (const p of prefixes) expect([...built].some((k) => k.startsWith(p)), `no built keys for ${p}`).toBe(true);
    expect(Object.keys(en).filter((k) => !used.has(k) && !built.has(k))).toEqual([]);
  });

  it('keeps interface text out of the components', () => {
    // Text between tags in JSX must come from the message files. Allowed: the
    // format names, the language names and symbols.
    const allowed = new Set(['GPX', 'NMEA', 'Columbus Fusion', 'EN', '中文', 'UTC', 'HDOP', 'VDOP', 'PDOP', '#', '×', '✓', '–', '9']);
    const bad: string[] = [];
    let scanned = 0;
    for (const f of files(join(ROOT, 'src', 'ui'))) {
      if (!f.endsWith('.tsx')) continue;
      const text = readFileSync(f, 'utf8');
      scanned++;
      // The lookbehind skips the ">" of arrow functions (=>).
      for (const m of text.matchAll(/(?<![-=])>\s*([^<>{}\n]*[A-Za-z一-鿿][^<>{}\n]*?)\s*</g)) {
        const s = m[1].trim();
        if (!s || allowed.has(s) || /^[)\],;:=&|?!.\s]/.test(s) || /=>|&&|\|\||\?\s|\bconst\b|\breturn\b/.test(s)) continue;
        bad.push(`${f}: "${s}"`);
      }
    }
    expect(scanned).toBeGreaterThan(5);
    expect(bad).toEqual([]);
  });
});
