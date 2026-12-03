// Phones with a notch. The page runs under the notch, the rounded corners and the
// home indicator (viewport-fit=cover), so the controls keep clear of them: each
// edge they keep is what it was, or the safe-area inset where that is more (the
// insets are 0 on a computer and on a phone without a notch, so nothing moves
// there). A browser test can't give the page insets, so this reads the style sheet.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const css = readFileSync(join(ROOT, 'src', 'styles.css'), 'utf8');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
/** A media query's block. */
const block = (query: string) => css.match(new RegExp(`\\n@media ${query.replace(/[()]/g, '\\$&')} \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? '';
const phone = block('(max-width: 720px)');
const mid = block('(min-width: 721px) and (max-width: 1180px)');
/** The declarations of the rule for exactly `selector`: top level, or with `indent` inside a media block. */
function rule(sheet: string, selector: string, indent = ''): string {
  const text = `\n${sheet}`;
  const at = text.indexOf(`\n${indent}${selector} {`);
  return at < 0 ? '' : text.slice(text.indexOf('{', at) + 1, text.indexOf('}', at));
}
const top = (selector: string) => rule(css, selector);
const onPhone = (selector: string) => rule(phone, selector, '  ');

/** A declaration of `prop` whose value uses `value` (a variable, say): `right: calc(var(--edge-r) + 10px)`. */
const uses = (prop: string, value: string) => new RegExp(`(^|[;{\\s])${prop}:[^;]*${value.replace(/[()|]/g, '\\$&')}`);
/** An edge kept at least some pixels in, or the safe-area inset where that is more. */
const edge = (side: string) => new RegExp(`--edge-${side[0]}: max\\(\\d+px, env\\(safe-area-inset-${side}\\)\\)`);

describe('the safe areas of a phone with a notch', () => {
  it('keeps the controls in from the edges on a computer, or clear of the notch, the corners and the home indicator, the map edge to edge under them', () => {
    // The page runs under the notch, and so does the map.
    expect(html).toMatch(/<meta name="viewport" content="[^"]*viewport-fit=cover/);
    const map = top('.map, .map.maplibregl-map');
    expect(map).toContain('inset: 0');
    expect(map).not.toContain('env(');
    const root = top(':root');
    for (const side of ['left', 'right', 'bottom']) expect(root, side).toMatch(edge(side));
    // Everything placed beside the panel moves with it.
    expect(root).toMatch(/--pane-left: calc\(var\(--edge-l\) \+ var\(--panel-w\)/);
    expect(top('.app.panel-min')).toMatch(uses('--pane-left', 'var(--edge-l)'));
    // The panel and the timeline, at the left and right edges in landscape, and above the home indicator.
    expect(top('.panel')).toMatch(uses('left', 'var(--edge-l)'));
    expect(top('.panel')).toMatch(uses('bottom', 'var(--edge-b)'));
    expect(top('.timeline')).toMatch(uses('right', 'var(--edge-r)'));
    expect(top('.timeline')).toMatch(uses('bottom', 'var(--edge-b)'));
    expect(top('.panel-pill')).toMatch(uses('left', 'var(--edge-l)'));
    expect(top('.timeline-pill')).toMatch(uses('bottom', 'var(--edge-b)'));
    expect(top('.map-tools')).toMatch(uses('right', 'var(--edge-r)'));
    expect(top('.map-footer')).toMatch(uses('right', 'var(--edge-r)'));
    expect(top('.map-footer')).toMatch(uses('bottom', 'var(--edge-b)'));
    expect(top('.brand-pill')).toMatch(uses('left', 'var(--edge-l)'));
  });

  it('keeps the notices clear of the notch, wherever they stand', () => {
    // Beside the map buttons: as far from the right edge as the buttons, which move in with it.
    expect(top('.map-notices, .toasts')).toMatch(uses('right', 'var(--edge-r)'));
    // Below the buttons, across the map: the notices themselves keep clear of the right edge.
    expect(rule(mid, '.app:not(.panel-min) .map-notices, .app:not(.panel-min) .toasts', '  ')).toMatch(uses('padding-right', 'var(--edge-r)'));
    expect(onPhone('.map-notices, .toasts')).toMatch(uses('left', 'var(--edge-l)'));
    expect(onPhone('.map-notices, .toasts')).toMatch(uses('right', 'var(--edge-r)'));
  });

  it("keeps a phone's bottom sheets and the buttons near the bottom above the home indicator", () => {
    for (const side of ['left', 'right', 'bottom']) expect(onPhone(':root'), side).toMatch(edge(side));
    // The sheet itself still runs to the bottom edge.
    expect(onPhone('.panel')).toMatch(/(^|[;\s])bottom: 0;/);
    for (const sheet of ['.panel', '.sheet-foot', '.zone-picker, .zone-picker.clock']) expect(onPhone(sheet), sheet).toMatch(uses('padding-bottom', 'env(safe-area-inset-bottom)'));
    // Below the window, beneath the bottom bar of an iPhone's browsers, the map and the sheets' color run on (see
    // phone.spec.ts); elsewhere they stop at the window. Either way the page keeps the window's size.
    expect(onPhone(':root')).toMatch(/--bleed: 0(px)?;/);
    expect(phone).toMatch(/@supports \(-webkit-touch-callout: none\) \{\s*:root \{\s*--bleed: [1-9]\d*px;?\s*\}\s*\}/);
    expect(onPhone('.app')).toContain('contain: layout');
    expect(onPhone('.map, .map.maplibregl-map')).toMatch(uses('bottom', 'var(--bleed)'));
    for (const sheet of ['.panel', '.settings-sheet', '.zone-picker, .zone-picker.clock']) expect(onPhone(sheet), sheet).toMatch(uses('box-shadow', 'var(--bleed)'));
    for (const pill of ['.panel-pill', '.timeline-pill', '.panel-min .timeline']) expect(onPhone(pill), pill).toMatch(uses('bottom', 'var(--edge-b)'));
    // No control is left the phone's edge distance from an edge regardless of the insets.
    const gap = onPhone(':root').match(/--edge-l: max\((\d+)px/)?.[1];
    expect(gap).toBeDefined();
    expect(phone).not.toMatch(new RegExp(`\\b(left|right|bottom): ${gap}px`));
  });
});
