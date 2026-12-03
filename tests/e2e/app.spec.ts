// End-to-end tests against the built site in Chromium. Every request to
// another host (tiles, styles, fonts) is answered locally, so no test touches
// a real server.
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { expectExportFits, exportFit, mapSettled, open, openAs, pillSides, stubNetwork, textLines, wideFont } from './helpers';
import { bigFusionLog } from '../helpers/big-logs';

test.beforeEach(async ({ page }) => {
  await stubNetwork(page);
  await page.goto('./');
});

test('opens files and flags the damaged one', async ({ page }) => {
  await expect(page.getByRole('heading', { name: 'Plot your GPS track logs' })).toBeVisible();
  await open(page, 'central-park-loop-truncated.nmea', 'central-park-loop-vendor.gpx');
  await expect(page.getByText('central-park-loop-truncated.nmea', { exact: true })).toBeVisible();
  await expect(page.getByText('2 of 3 shown · 2 loaded')).toBeVisible();
  await expect(page.getByText('1 problem', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Show properties' }).click();
  await expect(page.getByText('Last line cut off')).toBeVisible();
});

test('centers the title in its pill on the start screen', async ({ page }) => {
  const [left, right] = await pillSides(page);
  expect(left).toBeGreaterThanOrEqual(14);
  expect(Math.abs(left - right)).toBeLessThanOrEqual(1);
});

test('selects a newly added track and scrolls the list to its card', async ({ page }) => {
  await open(page, 'central-park-loop.nmea', 'central-park-loop-vendor.gpx', 'roosevelt-island-run.gpx', 'hudson-greenway-evening.log', 'hudson-overnight.gpx');
  await expect(page.getByText('3 of 3 shown · 5 loaded')).toBeVisible();
  // Of several added together, the first is selected.
  await expect(page.locator('.track-row.is-selected')).toHaveAttribute('data-track', 'A');
  await open(page, 'lower-manhattan-walk.gpx');
  const row = page.locator('.track-row[data-track="F"]');
  await expect(row).toHaveClass(/is-selected/);
  await expect(page.locator('.track-row.is-selected')).toHaveCount(1);
  // Its open card is in view, not below the fold of the track list.
  const list = (await page.locator('.panel-body').boundingBox())!;
  const card = (await row.boundingBox())!;
  expect(card.height).toBeLessThan(list.height);
  expect(card.y).toBeGreaterThanOrEqual(list.y - 1);
  expect(card.y + card.height).toBeLessThanOrEqual(list.y + list.height + 1);
});

test('loads the sample ride and draws the tracks', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|pbf|glyph/i.test(m.text())) errors.push(m.text()); });
  await page.getByRole('button', { name: 'Try the samples' }).click();
  await expect(page.getByText('2 of 3 shown · 2 loaded')).toBeVisible();
  await expect(page.locator('.maplibregl-canvas')).toBeVisible();
  // The map fills the window (MapLibre's own stylesheet must not shrink it).
  const size = page.viewportSize()!;
  expect(await page.locator('.maplibregl-canvas').evaluate((c) => [c.clientWidth, c.clientHeight])).toEqual([size.width, size.height]);
  // The map reports how many track lines it drew once it settles.
  await mapSettled(page);
  // The selected track is drawn again on top, picked by MapLibre global state.
  await expect(page.locator('.map')).toHaveAttribute('data-sel-lines', /^[1-9]\d*$/);
  await page.locator('.track-row[data-track="B"] .track-main').click();
  await page.getByRole('button', { name: 'Fit the tracks' }).click();
  await expect(page.locator('.map')).toHaveAttribute('data-sel-lines', /^[1-9]\d*$/);
  expect(errors).toEqual([]);
});

test('fills a bar as the samples come in, in place of the drop hint, on a slow connection', async ({ page }) => {
  // About 50 KB a second, and the samples sent compressed, as most servers send them.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 20, downloadThroughput: 50_000, uploadThroughput: 50_000 });
  // Each step the bar takes, as the page shows it.
  await page.evaluate(() => {
    const steps: number[] = [];
    (window as unknown as { steps: number[] }).steps = steps;
    new MutationObserver(() => {
      const bar = document.querySelector('[role=progressbar]');
      const at = bar ? Number(bar.getAttribute('aria-valuenow')) : null;
      if (at !== null && steps.at(-1) !== at) steps.push(at);
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-valuenow'] });
  });
  await page.getByRole('button', { name: 'Try the samples' }).click();
  const bar = page.getByRole('progressbar', { name: 'Loading the samples…' });
  await expect(bar).toBeVisible();
  await expect(page.getByText('Or drop files anywhere on this page')).toHaveCount(0);
  await expect(page.getByText('2 of 3 shown · 2 loaded')).toBeVisible();
  await expect(bar).toHaveCount(0);
  // From empty, a step at a time as the bytes come in, to 90%; reading the logs is the rest.
  const steps = await page.evaluate(() => (window as unknown as { steps: number[] }).steps);
  expect(steps[0]).toBe(0);
  expect(steps.at(-1)).toBe(90);
  expect(steps.filter((at) => at > 0 && at < 90).length).toBeGreaterThanOrEqual(3);
  expect(steps.every((at, k) => k === 0 || at > steps[k - 1])).toBe(true);
});

test('shows Fit on the map only while the timeline is minimized', async ({ page }) => {
  await open(page, 'central-park-loop.nmea');
  const fit = page.getByRole('button', { name: 'Fit the tracks' });
  await expect(fit).toHaveCount(1);
  await expect(page.locator('.timeline').getByRole('button', { name: 'Fit the tracks' })).toBeVisible();
  await page.getByRole('button', { name: 'Minimize the timeline' }).click();
  await expect(page.locator('.map-tools').getByRole('button', { name: 'Fit the tracks' })).toBeVisible();
  await expect(fit).toHaveCount(1);
});

test('minimizes and restores both panes', async ({ page }) => {
  await open(page, 'central-park-loop.nmea');
  // On a desktop the panel is at the side: its arrow points left to hide it.
  await expect(page.getByRole('button', { name: 'Minimize the panel' }).locator('path')).toHaveAttribute('d', 'M7 3.5v11M12.4 7.2L10.6 9l1.8 1.8');
  await page.getByRole('button', { name: 'Minimize the panel' }).click();
  await expect(page.getByText('Track Log Plotter')).toHaveCount(0);
  await page.getByRole('button', { name: 'Minimize the timeline' }).click();
  await expect(page.getByRole('region', { name: 'Timeline' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show the panel' }).click();
  await page.getByRole('button', { name: 'Show the timeline' }).click();
  await expect(page.getByRole('heading', { name: 'Track Log Plotter' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Timeline' })).toBeVisible();
});

test('switches to Chinese from the Options menu and remembers it', async ({ page }) => {
  await page.getByRole('button', { name: /Options/ }).click();
  await page.getByRole('button', { name: '中文' }).click();
  await expect(page.getByText('轨迹绘图器')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: '把 GPS 轨迹记录画在地图上' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
});

test('explains each measure and recolors the track', async ({ page }) => {
  await open(page, 'central-park-loop.nmea');
  await page.getByRole('button', { name: /^Color/ }).click();
  const pane = page.getByRole('dialog', { name: 'Color, halo and timeline' });
  await expect(pane.getByText(/How many satellites the logger used/)).toBeVisible();
  await pane.getByRole('radio', { name: 'Elevation as the line color' }).check();
  await expect(page.getByRole('button', { name: /^Color Elevation \(m\)/ })).toBeVisible();
  await pane.getByRole('button', { name: 'Done' }).click();
  await expect(pane).toHaveCount(0);
});

test('sizes the settings sheet to its contents, and never past the window', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  // Four measures: a short sheet in a tall window.
  await open(page, 'central-park-loop-vendor.gpx');
  await page.getByRole('button', { name: /^Color/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Color, halo and timeline' });
  const table = (await sheet.locator('table').boundingBox())!;
  const foot = (await sheet.locator('.sheet-foot').boundingBox())!;
  // No empty space between the last row and the footer.
  expect(foot.y - (table.y + table.height)).toBeLessThanOrEqual(12);
  // What None does to the color and to the halo, on separate lines.
  const color = (await sheet.getByText('Color: the whole track in one color from its range.').boundingBox())!;
  const halo = (await sheet.getByText('Halo: no halo.').boundingBox())!;
  expect(halo.y).toBeGreaterThanOrEqual(color.y + color.height - 1);
  // In a short window it stops 16 px from the bottom and scrolls, with Done still in view.
  await page.setViewportSize({ width: 1280, height: 560 });
  const box = (await sheet.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(560 - 16 + 1);
  expect(await sheet.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await expect(sheet.getByRole('button', { name: 'Done' })).toBeInViewport();
});

test('keeps the big badge on the properties page as round as the small ones', async ({ page }) => {
  await open(page, 'central-park-loop-motion.csv');
  const small = (await page.locator('.track-row[data-track="A"] .badge').boundingBox())!;
  expect(Math.round(small.width)).toBe(Math.round(small.height));
  await page.locator('.track-row.is-selected').getByRole('button', { name: /^Properties/ }).click();
  const big = (await page.locator('.details-title .badge').boundingBox())!;
  expect([Math.round(big.width), Math.round(big.height)]).toEqual([26, 26]);
});

test('keeps Properties and Remove? on one line while asking to remove', async ({ page }) => {
  // A Columbus Fusion log has the longest label: "Properties & time zone".
  await open(page, 'central-park-loop-motion.csv');
  const card = page.locator('.track-row.is-selected');
  const props = card.getByRole('button', { name: /^Properties/ });
  await card.getByRole('button', { name: 'Remove this track' }).click();
  const ask = card.getByRole('button', { name: 'Remove?' });
  await expect(ask).toBeVisible();
  expect(await textLines(props)).toBe(1);
  expect(await textLines(ask)).toBe(1);
  const p = (await props.boundingBox())!;
  const a = (await ask.boundingBox())!;
  const c = (await card.boundingBox())!;
  expect(Math.abs(p.y - a.y)).toBeLessThanOrEqual(1);
  expect(a.x + a.width).toBeLessThanOrEqual(c.x + c.width);
});

test('keeps Properties and Remove? on one line inside the card in a wide fallback font', async ({ page }) => {
  // The CI runner's fallback font is wider than this one's: the label gives way, Remove? never leaves the card.
  await wideFont(page);
  await open(page, 'central-park-loop-motion.csv');
  const card = page.locator('.track-row.is-selected');
  const props = card.getByRole('button', { name: /^Properties/ });
  await card.getByRole('button', { name: 'Remove this track' }).click();
  const ask = card.getByRole('button', { name: 'Remove?' });
  await expect(ask).toBeVisible();
  expect(await textLines(props)).toBe(1);
  expect(await textLines(ask)).toBe(1);
  const p = (await props.boundingBox())!;
  const a = (await ask.boundingBox())!;
  const c = (await card.boundingBox())!;
  expect(Math.abs(p.y - a.y)).toBeLessThanOrEqual(1);
  expect(p.x + p.width).toBeLessThanOrEqual(a.x);
  expect(a.x + a.width).toBeLessThanOrEqual(c.x + c.width);
  // The whole label is still its name, and shows on hover once it's cut off.
  await expect(props).toHaveAccessibleName('Properties & time zone');
  await props.hover();
  await expect(page.locator('.tip-bubble')).toHaveText('Properties & time zone');
});

test("shows a track's name in full on hover, with its file's line from the properties page, cut off or not", async ({ page }) => {
  const long = 'central-park-loop-with-a-very-long-file-name-from-the-logger-2026-10-17.gpx';
  await openAs(page, 'central-park-loop-garmin.gpx', long);
  await openAs(page, 'central-park-loop-vendor.gpx', 'short.gpx');
  const longName = page.locator('.track-row .track-name', { hasText: long });
  const shortName = page.locator('.track-row .track-name', { hasText: 'short.gpx' });
  // Both loaded (and the list settled) before pointing at a name.
  await expect(page.locator('.track-row')).toHaveCount(2);
  await expect(page.locator('.track-row[data-track="B"]')).toHaveClass(/is-selected/);
  // The app's own bubble (its short pause is pinned in tests/component/tips.test.tsx), a line each.
  const tip = page.locator('.tip-bubble');
  await longName.hover();
  await expect(tip).toBeVisible();
  expect((await tip.innerText()).split('\n')).toEqual([long, expect.stringMatching(/^GPX · \d+ KB · /)]);
  await page.mouse.move(5, 5);
  await expect(tip).toHaveCount(0);
  // A name that fits has its bubble too.
  await shortName.hover();
  await expect(tip).toBeVisible();
  expect((await tip.innerText()).split('\n')).toEqual(['short.gpx', expect.stringMatching(/^GPX · \d+ KB · /)]);
});

test('keeps a hover bubble over its button by the edges of the window', async ({ page }) => {
  await open(page, 'central-park-loop.nmea');
  await mapSettled(page);
  await page.getByRole('button', { name: 'Minimize the panel' }).click();
  const vw = page.viewportSize()!.width;
  const tip = page.locator('.tip-bubble');
  // The map's buttons and the timeline's minimize button by the right edge, the panel's button by the left.
  for (const name of ['Zoom in', 'Zoom out', 'Minimize the timeline', 'Show the panel']) {
    const b = (await page.getByRole('button', { name, exact: true }).boundingBox())!;
    const x = b.x + b.width / 2;
    await page.mouse.move(x, b.y + b.height / 2);
    await expect(tip).toHaveText(name);
    const t = (await tip.boundingBox())!;
    // Across the button's middle, and inside the window.
    expect(t.x, name).toBeLessThanOrEqual(x + 2);
    expect(t.x + t.width, name).toBeGreaterThanOrEqual(x - 2);
    expect(t.x, name).toBeGreaterThanOrEqual(0);
    expect(t.x + t.width, name).toBeLessThanOrEqual(vw);
  }
});

test('renames a track in place: a text box right where its name was, and the new name wherever the track is named', async ({ page }) => {
  await open(page, 'central-park-loop.nmea', 'central-park-loop-vendor.gpx');
  const row = page.locator('.track-row[data-track="B"]');
  await row.locator('.track-main').click();
  await expect(row).toHaveClass(/is-selected/);
  const name = row.locator('.track-name');
  const before = (await name.boundingBox())!, rowBefore = (await row.boundingBox())!;
  await name.click();
  const box = row.getByRole('textbox', { name: 'Name of track B' });
  await expect(box).toBeFocused();
  // Over the name exactly, its text where the name's was: nothing in the row moves.
  const at = (await box.boundingBox())!;
  for (const k of ['x', 'y', 'height'] as const) expect(Math.abs(at[k] - before[k])).toBeLessThanOrEqual(1);
  expect(Math.abs((await row.boundingBox())!.height - rowBefore.height)).toBeLessThanOrEqual(0.5);
  expect(await box.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([0, 'central-park-loop-vendor.gpx'.length]);
  const serious = (await new AxeBuilder({ page }).exclude('.map').analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(serious.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  // Typing replaces the name, all of it selected; Enter keeps it.
  await page.keyboard.type('Reservoir loop');
  await page.keyboard.press('Enter');
  await expect(name).toHaveText('Reservoir loop');
  await expect(row.locator('.track-main')).toBeFocused();
  // Both names and the file's line on hover, though the name fits.
  await name.hover();
  const tip = page.locator('.tip-bubble');
  await expect(tip).toBeVisible();
  expect((await tip.innerText()).split('\n')).toEqual(['Reservoir loop', 'File name: central-park-loop-vendor.gpx', expect.stringMatching(/^GPX · \d+ KB · /)]);
  // The properties page: the new name, and the file's.
  await row.getByRole('button', { name: 'Properties' }).click();
  await expect(page.locator('.details-name .track-name')).toHaveText('Reservoir loop');
  await expect(page.locator('.details-orig')).toHaveText('File name: central-park-loop-vendor.gpx');
});

test("colors the select bar's Remove button red, and solid red when it asks", async ({ page }) => {
  await open(page, 'central-park-loop.nmea', 'central-park-loop-vendor.gpx');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('checkbox', { name: /^Select track A:/ }).click();
  const remove = page.getByRole('toolbar', { name: 'Act on the selected tracks' }).getByRole('button', { name: 'Remove' });
  const rgb = (prop: 'color' | 'backgroundColor') => remove.evaluate((el, p) => getComputedStyle(el)[p].match(/[\d.]+/g)!.slice(0, 3).map(Number), prop);
  const [r, g, b] = await rgb('color');
  expect(r).toBeGreaterThan(220);
  expect(Math.max(g, b)).toBeLessThan(r - 60);
  await remove.click();
  await expect(remove).toHaveText('Remove 1?');
  const [br, bg, bb] = await rgb('backgroundColor');
  expect(br).toBeGreaterThan(150);
  expect(Math.max(bg, bb)).toBeLessThan(80);
  expect(await rgb('color')).toEqual([255, 255, 255]);
});

test('exports a log from its card as GPX and as KMZ, each saved under its name', async ({ page }) => {
  await open(page, 'central-park-loop.nmea');
  await mapSettled(page);
  const menu = page.getByRole('menu', { name: 'Export as' });
  await page.getByRole('button', { name: 'Export' }).click();
  await expect(menu.getByRole('menuitem')).toHaveText(['GPX trackcentral-park-loop converted.gpx', 'KMZ for Google Earthcentral-park-loop converted.kmz']);
  // Inside the panel, which would cut off what lies past its edge.
  const pane = (await page.locator('.panel-body').boundingBox())!, box = (await menu.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(pane.x);
  expect(box.x + box.width).toBeLessThanOrEqual(pane.x + pane.width);
  const [gpx] = await Promise.all([page.waitForEvent('download'), menu.getByRole('menuitem', { name: /^GPX track/ }).click()]);
  expect(gpx.suggestedFilename()).toBe('central-park-loop converted.gpx');
  const text = readFileSync((await gpx.path())!, 'utf8');
  expect(text).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>\n<gpx version="1\.1" creator="Track Log Plotter"/);
  expect((text.match(/<trkpt /g) ?? []).length).toBeGreaterThan(100);
  // The KMZ: a ZIP whose one file, doc.kml, the browser compressed.
  await page.getByRole('button', { name: 'Export' }).click();
  const [kmz] = await Promise.all([page.waitForEvent('download'), menu.getByRole('menuitem', { name: /^KMZ/ }).click()]);
  expect(kmz.suggestedFilename()).toBe('central-park-loop converted.kmz');
  const zip = readFileSync((await kmz.path())!);
  expect(zip.readUInt32LE(0)).toBe(0x04034b50);
  expect([zip.readUInt16LE(8), zip.subarray(30, 30 + zip.readUInt16LE(26)).toString()]).toEqual([8, 'doc.kml']);
  const raw = inflateRawSync(zip.subarray(30 + zip.readUInt16LE(26), 30 + zip.readUInt16LE(26) + zip.readUInt32LE(18)));
  expect(raw.length).toBe(zip.readUInt32LE(22));
  const kml = raw.toString();
  expect((kml.match(/<when>/g) ?? []).length).toBe((text.match(/<trkpt /g) ?? []).length);
  // No notice for a file this quick.
  await expect(page.locator('.export-toast')).toHaveCount(0);
});

test("keeps Properties, Export and Remove on one row of the card, in the CI runners' wide fallback font", async ({ page }) => {
  await wideFont(page);
  // A log whose times have no zone: its Properties button reads "Properties & time zone", the longest label.
  await open(page, 'roosevelt-island-run.csv');
  const row = page.locator('.track-row.is-selected .card-actions');
  const [p, e, r] = await Promise.all(['.btn-outline >> nth=0', '.export .btn-outline', '.danger'].map(async (q) => (await row.locator(q).boundingBox())!));
  const card = (await page.locator('.track-row.is-selected').boundingBox())!;
  // On one line, in order, apart, and inside the card; a label that doesn't fit is cut, its full text on hover.
  for (const b of [e, r]) expect(Math.abs(b.y + b.height / 2 - (p.y + p.height / 2))).toBeLessThan(2);
  expect(p.x + p.width).toBeLessThanOrEqual(e.x);
  expect(e.x + e.width).toBeLessThanOrEqual(r.x);
  expect(p.x).toBeGreaterThanOrEqual(card.x);
  expect(r.x + r.width).toBeLessThanOrEqual(card.x + card.width);
  await expect(row.getByRole('button', { name: 'Properties & time zone' })).toBeVisible();
});

test("shows Export's label only where it fits: beside \"Properties & time zone\" it's just its icon, until there's room", async ({ page }) => {
  // The labels used to share out what room there was, both cut off: "Properties & t…" and "E…".
  await open(page, 'roosevelt-island-run.csv');
  const row = page.locator('.track-row.is-selected .card-actions');
  await expect(row.getByRole('button', { name: 'Properties & time zone' })).toBeVisible();
  expect((await expectExportFits(row)).icon).toBe(true);
  // As its icon it's still Export, to a screen reader too, and opens the same menu.
  const exp = row.getByRole('button', { name: 'Export' });
  await exp.click();
  await expect(page.getByRole('menu').getByRole('menuitem', { name: /^GPX/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(exp).toBeFocused();
  // A wider panel has room for the label, which comes back (the row's new width is reported with the next frame);
  // and goes again with the room.
  const wide = await page.addStyleTag({ content: ':root { --panel-w: 600px !important; }' });
  await expect.poll(async () => (await exportFit(row)).icon).toBe(false);
  await expectExportFits(row);
  expect((await exp.locator('.btn-label').boundingBox())!.width).toBeGreaterThan(20);
  await wide.evaluate((s) => (s as Element).remove());
  await expect.poll(async () => (await exportFit(row)).icon).toBe(true);
  await expectExportFits(row);
  // In Chinese the labels are shorter: checked again.
  await page.getByRole('button', { name: /Options/ }).click();
  await page.getByRole('button', { name: '中文' }).click();
  await expect(row.getByRole('button', { name: '属性与时区' })).toBeVisible();
  await expectExportFits(row);
});

test('keeps "Properties & time zone" while Remove? asks, cut off, with its full text on hover', async ({ page }) => {
  // Even beside Export's icon, Remove? leaves it too little room (in the web font, 97 px of the 134 it needs). The
  // label stays, cut off, for the 4 seconds Remove? asks, rather than give way to the page icon alone.
  await open(page, 'roosevelt-island-run.csv');
  const row = page.locator('.track-row.is-selected .card-actions');
  await row.getByRole('button', { name: 'Remove this track' }).click();
  await expect(row.getByRole('button', { name: 'Remove?' })).toBeVisible();
  expect(await expectExportFits(row)).toEqual({ icon: true, propsCut: true });
  const props = row.getByRole('button', { name: 'Properties & time zone' });
  expect((await props.locator('.btn-label').boundingBox())!.width).toBeGreaterThan(40);
  await props.hover();
  await expect(page.locator('.tip-bubble')).toHaveText('Properties & time zone');
  // Pointing at it doesn't stop Remove? asking.
  await expect(row.getByRole('button', { name: 'Remove?' })).toBeVisible();
});

test("gives Export's label up while Remove? asks, and takes it back after", async ({ page }) => {
  // A log whose times have a zone: plain "Properties". Asking, the row used to read "Prop…", "E…" and "Remove?".
  await open(page, 'roosevelt-island-run.gpx');
  const row = page.locator('.track-row.is-selected .card-actions');
  await expect(row.getByRole('button', { name: 'Properties', exact: true })).toBeVisible();
  const before = await expectExportFits(row);
  await row.getByRole('button', { name: 'Remove this track' }).click();
  await expect(row.getByRole('button', { name: 'Remove?' })).toBeVisible();
  expect(await expectExportFits(row)).toEqual({ icon: true, propsCut: false });
  // Moving on stops it asking.
  await page.keyboard.press('Tab');
  await expect(row.getByRole('button', { name: 'Remove this track' })).toBeVisible();
  expect(await expectExportFits(row)).toEqual(before);
});

test('moves a track up or down the list by dragging its grip in select mode', async ({ page }) => {
  await open(page, 'central-park-loop.nmea', 'roosevelt-island-run.gpx', 'lower-manhattan-walk.gpx');
  await mapSettled(page);
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  const order = () => page.locator('.track-row').evaluateAll((rows) => rows.map((r) => (r as HTMLElement).dataset.track));
  expect(await order()).toEqual(['A', 'B', 'C']);
  // A's grip, pressed and dragged down past the middle of C's row.
  const g = (await page.getByRole('button', { name: 'Move track A' }).boundingBox())!;
  const c = (await page.locator('.track-row[data-track="C"]').boundingBox())!;
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(g.x + g.width / 2, c.y + c.height * 0.8, { steps: 12 });
  // On the way, the row follows the pointer above the others.
  await expect(page.locator('.track-list > li.is-dragging')).toHaveCount(1);
  await page.mouse.up();
  await expect.poll(order).toEqual(['B', 'C', 'A']);
  // Nothing was ticked, and the keyboard moves it back up.
  await expect(page.getByRole('toolbar', { name: 'Act on the selected tracks' }).getByText('0 selected')).toBeVisible();
  await page.getByRole('button', { name: 'Move track A' }).press('Home');
  await expect.poll(order).toEqual(['A', 'B', 'C']);
  await expect(page.getByRole('button', { name: 'Move track A' })).toBeFocused();
});

test('combines two logs from select mode: the new track, its logs on the map and the timeline, and its trust', async ({ page }) => {
  await open(page, 'stanford-drive-car.nmea', 'stanford-drive-phone.gpx');
  await mapSettled(page);
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('checkbox', { name: /^Select track A:/ }).click();
  await page.getByRole('checkbox', { name: /^Select track B:/ }).click();
  const bar = page.getByRole('toolbar', { name: 'Act on the selected tracks' });
  await expect(bar.getByText('2 selected')).toBeVisible();
  // Combine and Remove sit at the bar's two ends.
  const c = (await bar.getByRole('button', { name: 'Combine' }).boundingBox())!;
  const r = (await bar.getByRole('button', { name: 'Remove' }).boundingBox())!;
  const b = (await bar.boundingBox())!;
  expect(c.x - b.x).toBeLessThan(12);
  expect(b.x + b.width - (r.x + r.width)).toBeLessThan(12);
  await bar.getByRole('button', { name: 'Combine' }).click();

  const row = page.locator('.track-row[data-track="C"]');
  await expect(row.locator('.track-name')).toHaveText('A+B Combined Track');
  await expect(row).toHaveClass(/is-selected/);
  await expect(row.getByRole('region', { name: 'Sources' }).getByRole('listitem')).toHaveCount(2);
  // On the map: the combined track, and its two logs as thin lines, the phone's jump in red.
  const map = page.locator('.map');
  await expect(map).toHaveAttribute('data-log-lines', /^[1-9]\d*$/, { timeout: 20_000 });
  await expect(map).toHaveAttribute('data-log-out', /^[1-9]\d*$/);
  // On the timeline: a thin lane for each log under the combined track's lane.
  await expect(page.locator('.lane.log-lane')).toHaveCount(2);
  await row.getByRole('button', { name: 'Hide source 2' }).click();
  await expect(page.locator('.lane.log-lane')).toHaveCount(1);
  await row.getByRole('button', { name: 'Show source 2' }).click();

  // Trust: open the line and drag the handle most of the way to log 2.
  await expect(row.locator('.trust-val')).toHaveText('equal');
  await row.getByRole('button', { name: 'Adjust' }).click();
  const shape = row.locator('.trust-shape');
  const box = (await shape.boundingBox())!;
  const handle = (await row.getByRole('slider', { name: 'Trust in each source' }).boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(row.locator('.trust-val')).toHaveText(/^1 at \d+%, 2 at \d+%$/);
  const [one, two] = (await row.locator('.trust-val').textContent())!.match(/\d+/g)!.map(Number);
  expect(two).toBeGreaterThan(one);
  // Clicking the center mark makes them equal again.
  await row.getByRole('button', { name: 'Make them equal' }).click();
  await expect(row.locator('.trust-val')).toHaveText('equal');
});

test("grows the timeline pane to hold a combined track's source lanes, and keeps the map footer above it", async ({ page }) => {
  await open(page, 'stanford-drive-car.nmea', 'stanford-drive-phone.gpx', 'stanford-drive-logger.gpx');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  for (const id of ['A', 'B', 'C']) await page.getByRole('checkbox', { name: new RegExp(`^Select track ${id}:`) }).click();
  await page.getByRole('button', { name: 'Combine' }).click();
  await expect(page.locator('.lane.log-lane')).toHaveCount(3);
  // Two of its sources shown beside it as tracks of their own: two more lanes.
  await page.getByRole('button', { name: 'Show track A' }).click();
  await page.getByRole('button', { name: 'Show track B' }).click();
  await expect(page.locator('.tl-lane-list > .lane:not(.log-lane)')).toHaveCount(3);
  const pane = (await page.locator('.timeline').boundingBox())!;
  const lanes = page.locator('.tl-lanes .lane');
  for (let k = 0; k < await lanes.count(); k++) {
    const b = (await lanes.nth(k).boundingBox())!;
    expect(b.y + b.height).toBeLessThanOrEqual(pane.y + pane.height);
  }
  const ticks = (await page.locator('.tl-ticks').boundingBox())!;
  expect(ticks.y + ticks.height).toBeLessThanOrEqual(pane.y + pane.height);
  // The footer follows the pane's height once it is passed on (at the next frame): read it once that's done.
  await expect.poll(async () => {
    const footer = (await page.locator('.map-footer').boundingBox())!, now = (await page.locator('.timeline').boundingBox())!;
    return footer.y + footer.height - now.y;
  }).toBeLessThanOrEqual(0);
});

test('draws a dot for each track too small to see, a combined track\'s diamond included', async ({ page }) => {
  // New York and Stanford shown together: fitting both makes each a speck, so each gets a dot.
  await open(page, 'central-park-loop.nmea', 'stanford-drive-car.nmea', 'stanford-drive-phone.gpx');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('checkbox', { name: /^Select track B:/ }).click();
  await page.getByRole('checkbox', { name: /^Select track C:/ }).click();
  await page.getByRole('button', { name: 'Combine' }).click();
  await expect(page.locator('.track-row[data-track="D"]')).toBeVisible();
  await page.getByRole('button', { name: 'Fit the tracks' }).click();
  await expect(page.locator('.map')).toHaveAttribute('data-marks', '2', { timeout: 20_000 });
});

test('leaves select mode on Escape, and refuses to combine a combined track again', async ({ page }) => {
  await open(page, 'stanford-drive-car.nmea', 'stanford-drive-phone.gpx');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('toolbar', { name: 'Act on the selected tracks' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('checkbox', { name: /^Select track A:/ }).click();
  await page.getByRole('checkbox', { name: /^Select track B:/ }).click();
  await page.getByRole('button', { name: 'Combine' }).click();
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('checkbox', { name: /^Select track A:/ }).click();
  await page.getByRole('checkbox', { name: /^Select track C:/ }).click();
  await expect(page.getByText("A combined track can't be combined again.")).toBeVisible();
  await expect(page.getByRole('button', { name: 'Combine' })).toHaveAttribute('aria-disabled', 'true');
});

test('closes the Options menu and the color pane on a second press', async ({ page }) => {
  await open(page, 'central-park-loop.nmea');
  const options = page.getByRole('button', { name: /Options/ });
  await options.click();
  await expect(page.getByRole('dialog', { name: 'Options' })).toBeVisible();
  await options.click();
  await expect(page.getByRole('dialog', { name: 'Options' })).toHaveCount(0);
  const color = page.getByRole('button', { name: /^Color Speed \(km\/h\)/ });
  await color.click();
  await expect(page.getByRole('dialog', { name: 'Color, halo and timeline' })).toBeVisible();
  await color.click();
  await expect(page.getByRole('dialog', { name: 'Color, halo and timeline' })).toHaveCount(0);
});

test('closes the fix card with its button and with a click on an empty spot', async ({ page }) => {
  await open(page, 'central-park-loop.nmea');
  await mapSettled(page);
  const lanes = (await page.locator('.tl-lanes').boundingBox())!;
  const hover = () => page.mouse.move(lanes.x + 150 + (lanes.width - 150) * 0.5, lanes.y + 20);
  await hover();
  const card = page.locator('.tooltip');
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Close' }).click();
  await expect(card).toHaveCount(0);
  await hover();
  await expect(card).toBeVisible();
  // Just right of the panel, near the top: empty map.
  const panel = (await page.locator('.panel').boundingBox())!;
  await page.mouse.click(panel.x + panel.width + 40, panel.y + 60);
  await expect(card).toHaveCount(0);
});

test("keeps the timeline's Fit label on one line in Chinese at every width: the readout gives way instead", async ({ page }) => {
  // "全览" may break between its two characters, where "Fit" can't break at all. The walk's readout is long.
  await page.evaluate(() => localStorage.setItem('tlp.prefs.v1', JSON.stringify({ lang: 'zh' })));
  await page.reload();
  await open(page, 'lower-manhattan-walk.gpx');
  await mapSettled(page);
  const fit = page.locator('.tl-head .btn-outline', { hasText: '全览' });
  let seen = 0;
  for (const width of [1440, 1280, 1120, 1024, 960, 900, 860, 820, 780, 740]) {
    await page.setViewportSize({ width, height: 1000 });
    const lanes = (await page.locator('.tl-lanes').boundingBox())!;
    await page.mouse.move(lanes.x + lanes.width * 0.6, lanes.y + 20);
    // Narrow enough, the header shows icons only, without the label.
    if (!(await fit.count())) continue;
    seen++;
    const lines = await fit.evaluate((b) => {
      const text = [...b.childNodes].find((n) => n.nodeType === Node.TEXT_NODE)!;
      const r = document.createRange();
      r.selectNodeContents(text);
      return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size;
    });
    expect(lines, `${width} px wide`).toBe(1);
    // And the header still fits its pane.
    expect(await page.locator('.tl-head').evaluate((h) => h.scrollWidth - h.clientWidth), `${width} px wide`).toBeLessThanOrEqual(1);
  }
  expect(seen).toBeGreaterThan(3);
});

test('opens the Options menu above the fix card', async ({ page }) => {
  await open(page, 'central-park-loop.nmea');
  await mapSettled(page);
  const lanes = (await page.locator('.tl-lanes').boundingBox())!;
  await page.mouse.move(lanes.x + 150 + (lanes.width - 150) * 0.5, lanes.y + 20);
  const card = page.locator('.tooltip');
  await expect(card).toBeVisible();
  await page.locator('.bm-button').click();
  await expect(page.locator('.options-menu')).toBeVisible();
  await expect(card).toBeVisible();
  // Wherever the cursor puts the card, the menu covers it. Here the card is moved over the menu by hand, and made
  // to take the pointer (it lets it through), so a point inside both answers with whichever of them is on top.
  const onTop = await page.evaluate(() => {
    const c = document.querySelector<HTMLElement>('.tooltip')!, m = document.querySelector('.options-menu')!.getBoundingClientRect();
    Object.assign(c.style, { left: `${m.left + 20}px`, top: `${m.top + 20}px`, pointerEvents: 'auto' });
    return document.elementFromPoint(m.left + 60, m.top + 60)?.closest('.options-menu, .tooltip')?.classList.contains('options-menu') ?? false;
  });
  expect(onTop).toBe(true);
});

test('shows the compass only while the map is turned', async ({ page }) => {
  await open(page, 'central-park-loop.nmea');
  await mapSettled(page);
  const compass = page.getByRole('button', { name: 'Turn the map north up' });
  await expect(compass).toHaveCount(0);
  // Right-drag turns the map.
  const vp = page.viewportSize()!;
  await page.mouse.move(vp.width * 0.7, vp.height * 0.35);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(vp.width * 0.7 + 160, vp.height * 0.35 + 40, { steps: 12 });
  await page.mouse.up({ button: 'right' });
  await expect(compass).toBeVisible();
  await compass.click();
  await expect(compass).toHaveCount(0, { timeout: 5_000 });
});

/** Where the fix card's fix is on screen, and the time it shows. */
async function cardFix(page: import('@playwright/test').Page) {
  const card = page.locator('.tooltip');
  await expect(card).toBeVisible();
  return { x: Number(await card.getAttribute('data-x')), y: Number(await card.getAttribute('data-y')), time: await card.locator('.tip-time').textContent() };
}

test('dragging along a track moves the cursor and the fix card with it', async ({ page }) => {
  await open(page, 'central-park-loop.nmea');
  // Positions are measured on screen, so the fit's animation must be over.
  await mapSettled(page);
  const lanes = (await page.locator('.tl-lanes').boundingBox())!;
  const at = (f: number) => page.mouse.move(lanes.x + 150 + (lanes.width - 150) * f, lanes.y + 20);
  await at(0.3);
  const a = await cardFix(page);
  await at(0.36);
  const b = await cardFix(page);
  expect(b.time).not.toBe(a.time);
  // Press on the track at the first fix and drag to the second.
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 5 });
  await page.mouse.move(b.x, b.y, { steps: 5 });
  // At this zoom a pixel covers a few seconds of riding: the nearest fix may be a neighbor.
  const secs = (s: string) => { const m = /(\d+):(\d+):(\d+)\s*([AP]M)/.exec(s.replace(/\s/g, ' '))!; return ((Number(m[1]) % 12) + (m[4] === 'PM' ? 12 : 0)) * 3600 + Number(m[2]) * 60 + Number(m[3]); };
  await expect.poll(async () => Math.abs(secs((await page.locator('.tooltip .tip-time').textContent())!) - secs(b.time!))).toBeLessThanOrEqual(5);
  await expect.poll(async () => Math.abs(secs((await page.locator('.tooltip .tip-time').textContent())!) - secs(a.time!))).toBeGreaterThan(30);
  await page.mouse.up();
  // The map didn't pan: the fix is still where it was on screen.
  const after = await cardFix(page);
  expect(Math.abs(after.x - b.x) + Math.abs(after.y - b.y)).toBeLessThan(3);
});

test('a click on a log without times opens the fix card at the nearest point, and dragging along the line moves it', async ({ page }) => {
  // A straight walk north-east, with a height at each point and no times: it opens without a timeline.
  const pts = Array.from({ length: 101 }, (_, k) => `<trkpt lat="${(40.7 + k / 10_000).toFixed(4)}" lon="${(-74.01 + k / 10_000).toFixed(4)}"><ele>${k}</ele></trkpt>`);
  const text = `<?xml version="1.0"?>\n<gpx version="1.1" creator="Test"><trk><trkseg>\n${pts.join('\n')}\n</trkseg></trk></gpx>\n`;
  await page.locator('#tlp-file-input').setInputFiles({ name: 'route.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(text) });
  await mapSettled(page);
  await expect(page.getByRole('region', { name: 'Timeline' })).toHaveCount(0);
  // The fit puts the walk's ends at the fitted box's corners: point k is k% of the way from the bottom left to the top right.
  const [x0, y0, x1, y1] = (await page.locator('.map').getAttribute('data-fit-box'))!.split(' ').map(Number);
  const point = (k: number) => ({ x: x0 + ((x1 - x0) * k) / 100, y: y1 + ((y0 - y1) * k) / 100 });
  const card = page.locator('.tooltip');
  const shown = async () => Number(/Fix (\d+)/.exec((await card.locator('.tip-source').textContent())!)![1]) - 1;
  await page.mouse.click(point(30).x, point(30).y);
  await expect(card).toBeVisible();
  await expect(card.locator('.tip-time')).toHaveCount(0);
  expect(Math.abs((await shown()) - 30)).toBeLessThanOrEqual(1);
  // Pressed on the line and dragged along it: the card's point follows the pointer, and the map doesn't pan.
  await page.mouse.move(point(30).x, point(30).y);
  await page.mouse.down();
  await page.mouse.move(point(50).x, point(50).y, { steps: 6 });
  await page.mouse.move(point(70).x, point(70).y, { steps: 6 });
  await expect.poll(async () => Math.abs((await shown()) - 70)).toBeLessThanOrEqual(1);
  await page.mouse.up();
  const at = point(await shown());
  expect(Math.abs(Number(await card.getAttribute('data-x')) - at.x) + Math.abs(Number(await card.getAttribute('data-y')) - at.y)).toBeLessThan(4);
  await card.getByRole('button', { name: 'Close' }).click();
  await expect(card).toHaveCount(0);
});

test('during playback, hovering the timeline leaves the cursor alone but a press moves it', async ({ page }) => {
  await open(page, 'central-park-loop.nmea');
  const lanes = (await page.locator('.tl-lanes').boundingBox())!;
  const x = (f: number) => lanes.x + 150 + (lanes.width - 150) * f;
  const frac = async () => {
    const box = (await page.locator('.tl-cursor').boundingBox())!;
    return (box.x - lanes.x - 150) / (lanes.width - 150);
  };
  await page.mouse.click(x(0.05), lanes.y + 20);
  await page.getByRole('button', { name: 'Play' }).click();
  await page.mouse.move(x(0.9), lanes.y + 20);
  await page.waitForTimeout(300);
  expect(await frac()).toBeLessThan(0.5);
  await page.mouse.click(x(0.8), lanes.y + 20);
  await expect.poll(frac).toBeGreaterThan(0.75);
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.mouse.move(x(0.2), lanes.y + 20);
  await expect.poll(frac).toBeLessThan(0.3);
});

test('zoomed far out, a dot stands in for the track and zooms back to it', async ({ page }) => {
  await open(page, 'central-park-loop.nmea');
  const map = page.locator('.map');
  await expect(map).toHaveAttribute('data-lines', /^[1-9]\d*$/, { timeout: 20_000 });
  await expect(map).toHaveAttribute('data-marks', '0');
  for (let i = 0; i < 10 && (await map.getAttribute('data-marks')) === '0'; i++) {
    await page.getByRole('button', { name: 'Zoom out' }).click();
    await page.waitForTimeout(450);
  }
  await expect(map).toHaveAttribute('data-marks', '1');
  const [x, y] = (await map.getAttribute('data-mark-at'))!.split(',').map(Number);
  await page.mouse.click(x, y);
  await expect(map).toHaveAttribute('data-marks', '0');
  await expect(map).toHaveAttribute('data-lines', /^[1-9]\d*$/);
});

test('shows dates on the timeline for a log over two days', async ({ page }) => {
  await open(page, 'hudson-overnight.gpx');
  await page.getByRole('button', { name: 'UTC' }).click();
  await expect(page.locator('.tl-ticks .tick-date')).toHaveText(['Jul 12']);
  const lanes = (await page.locator('.tl-lanes').boundingBox())!;
  await page.mouse.move(lanes.x + 150 + (lanes.width - 150) * 0.9, lanes.y + 20);
  await expect(page.locator('.tl-time')).toContainText('Jul 12,');
});

test('opens a Columbus Fusion log with motion data and shows its acceleration', async ({ page }) => {
  await open(page, 'central-park-loop-motion.csv');
  await expect(page.getByText(/· Columbus Fusion$/)).toBeVisible();
  await mapSettled(page);
  await page.getByRole('button', { name: /^Color/ }).click();
  await page.getByRole('dialog', { name: 'Color, halo and timeline' }).getByRole('radio', { name: 'Acceleration as the line color' }).check();
  await expect(page.getByRole('button', { name: /^Color Acceleration \(g\)/ })).toBeVisible();
  await page.getByRole('dialog', { name: 'Color, halo and timeline' }).getByRole('button', { name: 'Done' }).click();
});

test('snaps the cursor to a fix when hovering a gap', async ({ page }) => {
  await open(page, 'hudson-overnight.gpx');
  const lanes = (await page.locator('.tl-lanes').boundingBox())!;
  // The middle of the timeline is the night's gap.
  await page.mouse.move(lanes.x + 150 + (lanes.width - 150) * 0.5, lanes.y + 20);
  await expect(page.locator('.tl-values')).toContainText('km/h');
});

test('leaves the map to the pointer below the Options button and beside the zoom buttons', async ({ page }) => {
  // The map buttons' box was as wide as the Options button: a dead patch over the map, where neither a click nor
  // the wheel reached it.
  await open(page, 'central-park-loop.nmea');
  await mapSettled(page);
  const options = (await page.locator('.bm-button').boundingBox())!, zoom = (await page.locator('.zoom-stack').boundingBox())!;
  const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.className, [options.x + 20, zoom.y + 20]);
  expect(hit).toContain('maplibregl-canvas');
});

test("opens a file's own time zone list in a short window with its zones in view", async ({ page }) => {
  // A phone on its side gets the desktop layout. The list took the timeline's height off its own, though it opens from
  // the top beside the panel: at 844 x 340 it had no room left for a single zone.
  await page.setViewportSize({ width: 844, height: 340 });
  await open(page, 'central-park-loop-motion.csv');
  await page.locator('.track-row[data-track="A"]').getByRole('button', { name: /^Properties/ }).click();
  await page.locator('[data-clock-trigger]').click();
  // Two zones at least, whole, inside the list and the window.
  const inView = await page.locator('.zone-picker.clock').evaluate((sheet) => {
    const list = sheet.querySelector('.zone-list')!.getBoundingClientRect();
    return [...sheet.querySelectorAll('.zone-list button')].filter((b) => { const r = b.getBoundingClientRect(); return r.top >= list.top && r.bottom <= Math.min(list.bottom, innerHeight); }).length;
  });
  expect(inView).toBeGreaterThanOrEqual(2);
  const sheet = (await page.locator('.zone-picker.clock').boundingBox())!;
  expect(sheet.y + sheet.height).toBeLessThanOrEqual(340);
});

test("leaves the timeline's header to the timeline in a short window, and opens its time zone list from the top", async ({ page }) => {
  // A phone on its side gets the desktop layout. The zoom buttons reached down over the timeline's header (a press on
  // Minimize zoomed out), and the time zone list, opening above the timeline, had no room for a single zone.
  await page.setViewportSize({ width: 844, height: 340 });
  await open(page, 'central-park-loop.nmea');
  await mapSettled(page);
  // What a press in the middle of each of the header's buttons reaches: the button itself.
  const covered = await page.locator('.tl-head button').evaluateAll((buttons) => buttons.filter((b) => {
    const r = b.getBoundingClientRect(), at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return !(at && b.contains(at));
  }).map((b) => b.getAttribute('aria-label') ?? b.textContent));
  expect(covered).toEqual([]);
  await expect(page.locator('.zoom-btn')).toHaveCount(2);
  for (const zoom of await page.locator('.zoom-btn').all()) await expect(zoom).toBeHidden();
  await page.locator('.timeline [data-zone-trigger]').click();
  // Four zones at least, whole, inside the list and the window.
  const picker = page.locator('.zone-picker:not(.clock)');
  const inView = await picker.evaluate((sheet) => {
    const list = sheet.querySelector('.zone-list')!.getBoundingClientRect();
    return [...sheet.querySelectorAll('.zone-list button')].filter((b) => { const r = b.getBoundingClientRect(); return r.top >= list.top && r.bottom <= Math.min(list.bottom, innerHeight); }).length;
  });
  expect(inView).toBeGreaterThanOrEqual(4);
  const box = (await picker.boundingBox())!;
  expect([box.y >= 0, box.y + box.height <= 340]).toEqual([true, true]);
  // In a taller window the zoom buttons are back, and the list opens above the timeline as before.
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 844, height: 700 });
  await expect(page.locator('.zoom-btn').first()).toBeVisible();
  await page.locator('.timeline [data-zone-trigger]').click();
  const tall = (await picker.boundingBox())!, timeline = (await page.locator('.timeline').boundingBox())!;
  expect(tall.y + tall.height).toBeLessThanOrEqual(timeline.y);
});

/** A walk north through Central Park at 1.5 m/s, a fix a second, that has no fix for five minutes on the way. */
function gapWalk(): string {
  const t0 = Date.UTC(2026, 5, 14, 9, 0, 0);
  const pts: string[] = [];
  for (let i = 0; i < 600; i++) {
    if (i >= 150 && i < 450) continue;
    pts.push(`<trkpt lat="${(40.7712 + (i * 1.5) / 110_540).toFixed(7)}" lon="-73.9742000"><time>${new Date(t0 + i * 1000).toISOString()}</time></trkpt>`);
  }
  return `<?xml version="1.0"?><gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>${pts.join('')}</trkseg></trk></gpx>`;
}

test("draws direction arrows along a gap's dotted line too, while both show", async ({ page }, info) => {
  const file = info.outputPath('gap-walk.gpx');
  writeFileSync(file, gapWalk());
  await page.locator('#tlp-file-input').setInputFiles(file);
  await mapSettled(page);
  const map = page.locator('.map');
  // How many arrows the map placed on the track, and on the gap's 450 m line.
  const placed = async () => [Number(await map.getAttribute('data-arrows')), Number(await map.getAttribute('data-gap-arrows'))];
  await expect.poll(async () => (await placed()).map((k) => k > 0)).toEqual([true, true]);
  const arrows = page.getByRole('button', { name: 'Direction arrows' });
  await arrows.click();
  await expect.poll(placed).toEqual([0, 0]);
  await arrows.click();
  await expect.poll(async () => (await placed()).map((k) => k > 0)).toEqual([true, true]);
  // With the gaps hidden, the arrows stay on the track.
  await page.getByRole('button', { name: 'Gaps', exact: true }).click();
  await expect.poll(async () => (await placed()).map((k) => k > 0)).toEqual([true, false]);
});

test('zooms into a dragged range and back out with Reset zoom', async ({ page }) => {
  await open(page, 'central-park-loop.nmea');
  const lanes = (await page.locator('.tl-lanes').boundingBox())!;
  const x = (f: number) => lanes.x + 150 + (lanes.width - 150) * f;
  const first = await page.locator('.tl-ticks span').first().textContent();
  await page.mouse.move(x(0.4), lanes.y + 20);
  await page.mouse.down();
  await page.mouse.move(x(0.5), lanes.y + 20, { steps: 4 });
  await page.mouse.move(x(0.6), lanes.y + 20, { steps: 4 });
  await page.mouse.up();
  const reset = page.getByRole('button', { name: 'Reset zoom' });
  await expect(reset).toBeVisible();
  // Reset zoom comes and goes to the left of Fit, which keeps its place.
  const fitBox = (await page.locator('.timeline').getByRole('button', { name: /^Fit/ }).boundingBox())!;
  expect((await reset.boundingBox())!.x).toBeLessThan(fitBox.x);
  await expect(page.locator('.tl-ticks span').first()).not.toHaveText(first!);
  await reset.click();
  await expect(reset).toHaveCount(0);
  await expect(page.locator('.tl-ticks span').first()).toHaveText(first!);
});

test('zooms the timeline with the scroll wheel', async ({ page }) => {
  await open(page, 'central-park-loop.nmea');
  const lanes = (await page.locator('.tl-lanes').boundingBox())!;
  const first = await page.locator('.tl-ticks span').first().textContent();
  await page.mouse.move(lanes.x + 150 + (lanes.width - 150) * 0.5, lanes.y + 20);
  await page.mouse.wheel(0, -600);
  const reset = page.getByRole('button', { name: 'Reset zoom' });
  await expect(reset).toBeVisible();
  await expect(page.locator('.tl-ticks span').first()).not.toHaveText(first!);
  await page.mouse.wheel(0, 3000);
  await expect(reset).toHaveCount(0);
  await expect(page.locator('.tl-ticks span').first()).toHaveText(first!);
});

test('opens a 10-hour log with motion data and draws its acceleration without stalling', async ({ page }, info) => {
  test.setTimeout(120_000);
  // 36,000 fixes and 360,000 readings: the browser side of the performance test.
  const file = info.outputPath('ten-hours.CSV');
  writeFileSync(file, bigFusionLog(10));
  const t0 = Date.now();
  await page.locator('#tlp-file-input').setInputFiles(file);
  await expect(page.locator('.map')).toHaveAttribute('data-lines', /^[1-9]\d*$/, { timeout: 60_000 });
  const loadMs = Date.now() - t0;
  await page.getByRole('button', { name: /^Color/ }).click();
  await page.getByRole('dialog', { name: 'Color, halo and timeline' }).getByRole('radio', { name: 'Acceleration as the line color' }).check();
  await expect(page.getByRole('button', { name: /^Color Acceleration \(g\)/ })).toBeVisible();
  await page.getByRole('dialog', { name: 'Color, halo and timeline' }).getByRole('button', { name: 'Done' }).click();
  // Zoom in on the timeline and back out: each step redraws from every reading.
  const lanes = (await page.locator('.tl-lanes').boundingBox())!;
  await page.mouse.move(lanes.x + 150 + (lanes.width - 150) * 0.5, lanes.y + 20);
  const t1 = Date.now();
  for (let k = 0; k < 8; k++) await page.mouse.wheel(0, -400);
  await expect(page.getByRole('button', { name: 'Reset zoom' })).toBeVisible();
  await page.getByRole('button', { name: 'Reset zoom' }).click();
  const zoomMs = Date.now() - t1;
  console.log(`ten-hour motion log: drawn ${loadMs} ms after opening; zooming ${zoomMs} ms`);
  // About 2 s and 0.4 s on a laptop with software WebGL; the time limits leave room for slow CI machines.
  expect(loadMs).toBeLessThan(15_000);
  expect(zoomMs).toBeLessThan(5_000);
});

test('hovering a lane snaps to that track, and clicking a collapsed lane selects it', async ({ page }) => {
  // Two loggers carried together: lined up by clock, so both lanes cover the same time.
  await open(page, 'central-park-loop.nmea', 'central-park-loop-vendor.gpx');
  await expect(page.locator('.track-row[data-track="A"]')).toHaveClass(/is-selected/);
  const laneB = (await page.locator('.lane[data-track="B"]').boundingBox())!;
  const x = laneB.x + 150 + (laneB.width - 150) * 0.3;
  await page.mouse.move(x, laneB.y + laneB.height / 2);
  // The readout follows the lane under the pointer.
  await expect(page.locator('.tl-head .badge')).toHaveText('B');
  await page.mouse.click(x, laneB.y + laneB.height / 2);
  await expect(page.locator('.track-row[data-track="B"]')).toHaveClass(/is-selected/);
  await expect.poll(async () => (await page.locator('.lane[data-track="B"]').boundingBox())!.height).toBeGreaterThan(40);
});

test('fits the zoomed part of the timeline on the map', async ({ page }) => {
  await open(page, 'central-park-loop.nmea');
  await mapSettled(page);
  // The map's zoom, read from the Google Maps link (in the menu of its button).
  const zoomOf = async () => {
    const menu = page.getByRole('button', { name: 'Open in Google Maps' });
    if ((await menu.getAttribute('aria-expanded')) !== 'true') await menu.click();
    const href = await page.getByRole('link', { name: /This map view/ }).getAttribute('href');
    await page.keyboard.press('Escape');
    return Number(/zoom=([\d.]+)/.exec(href!)![1]);
  };
  const fit = page.getByRole('button', { name: 'Fit the tracks' });
  await fit.click();
  await expect.poll(zoomOf).toBeGreaterThan(10);
  const whole = await zoomOf();
  // Zoom the timeline into a tenth of the ride: Fit now fits just that part, closer in.
  const lanes = (await page.locator('.tl-lanes').boundingBox())!;
  const xAt = (f: number) => lanes.x + 150 + (lanes.width - 150) * f;
  await page.mouse.move(xAt(0.2), lanes.y + 20);
  await page.mouse.down();
  await page.mouse.move(xAt(0.3), lanes.y + 20, { steps: 5 });
  await page.mouse.up();
  await page.getByRole('button', { name: 'Fit the zoomed part of the timeline on the map' }).click();
  await expect.poll(zoomOf).toBeGreaterThan(whole + 0.5);
});

test('shows at most three tracks', async ({ page }) => {
  await open(page, 'central-park-loop.nmea', 'central-park-loop-vendor.gpx', 'roosevelt-island-run.gpx', 'hudson-greenway-evening.log');
  await expect(page.getByText('3 of 3 shown · 4 loaded')).toBeVisible();
  await page.getByRole('button', { name: 'Show track D' }).click();
  await expect(page.getByText('Three tracks are showing. Hide one to show this one.')).toBeVisible();
});

test('moving over the timeline moves the cursor', async ({ page }) => {
  await open(page, 'central-park-loop.nmea');
  const lanes = page.locator('.tl-lanes');
  const box = (await lanes.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2);
  const first = await page.locator('.tl-time').textContent();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2);
  await expect(page.locator('.tl-time')).not.toHaveText(first!);
});

test('has no serious accessibility problems', async ({ page }) => {
  await open(page, 'central-park-loop.nmea', 'central-park-loop-vendor.gpx');
  await expect(page.getByText('2 of 3 shown · 2 loaded')).toBeVisible();
  const results = await new AxeBuilder({ page }).exclude('.map').analyze();
  const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(serious.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
});

test('has no serious accessibility problems in select mode, or on a combined track with its trust shape open', async ({ page }) => {
  await open(page, 'stanford-drive-car.nmea', 'stanford-drive-phone.gpx', 'stanford-drive-logger.gpx');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('checkbox', { name: /^Select track A:/ }).click();
  const serious = async () => (await new AxeBuilder({ page }).exclude('.map').analyze()).violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`);
  expect(await serious()).toEqual([]);
  await page.getByRole('checkbox', { name: /^Select track B:/ }).click();
  await page.getByRole('checkbox', { name: /^Select track C:/ }).click();
  await page.getByRole('button', { name: 'Combine' }).click();
  await page.locator('.track-row[data-track="D"]').getByRole('button', { name: 'Adjust' }).click();
  await expect(page.getByRole('slider', { name: 'Trust in each source' })).toBeVisible();
  expect(await serious()).toEqual([]);
});

test("draws the tracks on a plain background, with a notice, when the basemap can't load", async ({ page }) => {
  // The basemap's style can't be fetched (its server is down or blocked).
  await page.route('**/styles/**', (route) => route.abort());
  await page.reload();
  // A damaged file: its own notice (its cut-off last line was left out) goes below the map's.
  await open(page, 'central-park-loop-truncated.nmea');
  const notice = page.getByRole('status').filter({ hasText: "The basemap couldn't load" });
  await expect(notice).toBeVisible();
  await mapSettled(page);
  const toast = page.getByRole('status').filter({ hasText: 'A cut-off last line was left out' });
  await expect(toast).toBeVisible();
  const above = (await notice.boundingBox())!;
  expect((await toast.boundingBox())!.y).toBeGreaterThanOrEqual(above.y + above.height);
  // Another basemap: the notice goes, and the tracks stay on the map.
  await page.getByRole('button', { name: /Options/ }).click();
  await page.getByRole('button', { name: /^OpenStreetMap/ }).click();
  await page.getByRole('dialog', { name: 'Options' }).getByRole('button', { name: 'Close' }).click();
  await expect(notice).toHaveCount(0);
  await expect(page.locator('.map')).toHaveAttribute('data-lines', /^[1-9]\d*$/);
});
