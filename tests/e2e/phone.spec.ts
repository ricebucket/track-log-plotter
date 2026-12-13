// The phone layout, in a Pixel 7-sized Chromium (see playwright.config.ts).
import { expect, test, type Page } from '@playwright/test';
import { dragTwoFingers, expectExportFits, exportFit, iPhoneBleed, mapSettled, open, openAs, overlap, pillSides, safariStrip, stubNetwork, swipeUp, textLines, twist, wideFont } from './helpers';

test.beforeEach(async ({ page }) => {
  await stubNetwork(page);
  await page.goto('./');
});

/** On a phone the list's sheet and the timeline start minimized: these open them. */
const showList = (page: Page) => page.getByRole('button', { name: 'Show the panel' }).click();
const showTimeline = (page: Page) => page.getByRole('button', { name: 'Show the timeline' }).click();

test('centers the title in its pill on the start screen', async ({ page }) => {
  const [left, right] = await pillSides(page);
  expect(left).toBeGreaterThanOrEqual(12);
  expect(Math.abs(left - right)).toBeLessThanOrEqual(1);
});

test('keeps the map credits clear of the title and the start card on the start screen, on small phones too', async ({ page }) => {
  // The credits sat at the top left under the title's pill, which hid their start.
  await wideFont(page);
  for (const [width, height] of [[412, 915], [375, 667], [360, 640]]) {
    await page.setViewportSize({ width, height });
    const credits = (await page.locator('.attribution').boundingBox())!;
    expect(credits.width, `${width} px`).toBeGreaterThan(0);
    expect(overlap(credits, (await page.locator('.brand-pill').boundingBox())!), `title, ${width} px`).toBe(0);
    expect(overlap(credits, (await page.locator('.empty-card').boundingBox())!), `start card, ${width} px`).toBe(0);
    expect(overlap(credits, (await page.locator('.bm-button').boundingBox())!), `Options, ${width} px`).toBe(0);
    expect(credits.x + credits.width, `${width} px`).toBeLessThanOrEqual(width);
    expect(credits.y + credits.height, `${width} px`).toBeLessThanOrEqual(height);
  }
});

test('hides the bottom sheet and brings it back', async ({ page }) => {
  // Which icon each button shows (a down arrow, as the timeline's; the sheet's icon pointing up) is compared with
  // the icons themselves in the component tests.
  await page.getByRole('button', { name: 'Try the samples' }).click();
  await showList(page);
  await page.getByRole('button', { name: 'Minimize the panel' }).click();
  await expect(page.locator('.panel')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show the panel' }).click();
  await expect(page.locator('.panel')).toBeVisible();
});

test("gives the sheet's whole height to the list: no title bar, and Minimize at the right of the list's top row", async ({ page }) => {
  // A dark title bar took a row of the sheet, and its icon didn't read as Minimize: at the top right of the list was Add.
  await wideFont(page);
  await page.getByRole('button', { name: 'Try the samples' }).click();
  await showList(page);
  await expect(page.locator('.track-row')).toHaveCount(2);
  await expect(page.locator('.panel-head')).toHaveCount(0);
  const hide = page.getByRole('button', { name: 'Minimize the panel' });
  for (const width of [412, 360, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const b = (await hide.boundingBox())!, add = (await page.locator('#tlp-add').boundingBox())!;
    const panel = (await page.locator('.panel').boundingBox())!, list = (await page.locator('.track-list').boundingBox())!;
    expect(b.x, `${width} px`).toBeGreaterThan(add.x + add.width);
    expect(b.x + b.width, `${width} px`).toBeLessThanOrEqual(panel.x + panel.width);
    expect(b.y + b.height, `${width} px`).toBeLessThanOrEqual(list.y);
    expect(await page.locator('.panel .sec-head').first().evaluate((h) => h.scrollWidth - h.clientWidth), `${width} px`).toBeLessThanOrEqual(1);
  }
  // The same on the Properties page, at the right of Back.
  await page.locator('.track-row[data-letter="A"]').getByRole('button', { name: /^Properties/ }).click();
  await expect(page.locator('.details-top').getByRole('button', { name: 'Minimize the panel' })).toBeInViewport();
});

test("runs the map and the sheet on beneath Safari's bottom address bar, with nothing fixed at the bottom edge", async ({ page }) => {
  // Safari on an iPhone cuts fixed content off at the top of its bottom bar and paints a flat strip below it. The
  // whole app was a fixed layer, so the map stopped above the bar, over a band of the page's gray (or of the sheet's
  // color, once the sheet was fixed too). Now the app is part of the page, and the map runs on past the window.
  const below = (selector: string) => page.locator(selector).evaluate((el) => Math.round(el.getBoundingClientRect().bottom - innerHeight));
  const pageColor = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  // Only an iPhone's browsers have a bar to run on beneath: other phones keep the map to the window.
  expect(await below('.map')).toBe(0);
  await iPhoneBleed(page);
  // The start screen.
  expect(await safariStrip(page, 'bottom')).toEqual({ color: pageColor, from: 'body' });
  expect(await below('.map')).toBe(160);
  // The sheet ends at the bottom of the window; its color goes on below, as a shadow in its own color.
  await page.getByRole('button', { name: 'Try the samples' }).click();
  await showList(page);
  await expect(page.locator('.track-row')).toHaveCount(2);
  expect(await safariStrip(page, 'bottom')).toEqual({ color: pageColor, from: 'body' });
  expect(await below('.panel')).toBe(0);
  const [sheet, shadow] = await page.locator('.panel').evaluate((p) => [getComputedStyle(p).backgroundColor, getComputedStyle(p).boxShadow]);
  // One of its shadows: the sheet's color, 160px down.
  expect(shadow).toMatch(new RegExp(`${sheet.replace(/[()]/g, '\\$&')}[^,]*\\b160px\\b`));
  // In select mode a long list holds the bar of actions at the foot of the sheet (sticky): Safari would paint its strip
  // in the bar's color there, which is the sheet's.
  await page.getByRole('button', { name: 'Select' }).click();
  expect(await page.locator('.select-bar-wrap').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(sheet);
  // The map alone.
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Minimize the panel' }).first().click();
  expect(await safariStrip(page, 'bottom')).toEqual({ color: pageColor, from: 'body' });
});

test("fits the tracks into the part of the map in the window, though the map runs on beneath Safari's bar", async ({ page }) => {
  await iPhoneBleed(page);
  await page.getByRole('button', { name: 'Try the samples' }).click();
  await mapSettled(page);
  const vp = page.viewportSize()!;
  // The fitted box, [left, top, right, bottom] in the window.
  const fitted = async () => (await page.locator('.map').getAttribute('data-fit-box'))!.split(' ').map(Number);
  // Both panes minimized, as a phone starts: inside the window, and about centered in it (MapView's margins move it a
  // little), not 80px lower, at the middle of the map with the part beneath the bar.
  const [left0, top0, right0, bottom0] = await fitted();
  expect(Math.min(left0, top0)).toBeGreaterThanOrEqual(0);
  expect(right0).toBeLessThanOrEqual(vp.width);
  expect(bottom0).toBeLessThanOrEqual(vp.height);
  expect(Math.abs((top0 + bottom0) / 2 - vp.height / 2)).toBeLessThan(30);
  // With the list's sheet open, fitted again: inside the part of the window above the sheet, about centered in it.
  await showList(page);
  await page.getByRole('button', { name: 'Fit the tracks' }).click();
  await mapSettled(page);
  const sheetTop = (await page.locator('.panel').boundingBox())!.y;
  const [x0, y0, x1, y1] = await fitted();
  expect(Math.min(x0, y0)).toBeGreaterThanOrEqual(0);
  expect(x1).toBeLessThanOrEqual(vp.width);
  expect(y1).toBeLessThanOrEqual(sheetTop);
  expect(Math.abs((y0 + y1) / 2 - sheetTop / 2)).toBeLessThan(30);
  expect(Math.abs((x0 + x1) / 2 - vp.width / 2)).toBeLessThan(30);
});

test("keeps the page the window's size, though the map runs on past it: nothing can scroll it", async ({ page }) => {
  // What runs past the window doesn't count toward the page's size, so there's nothing to scroll to: not by a swipe,
  // not by a script, and not when iOS shows a field above the keyboard.
  const scrolled = () => page.evaluate(() => [scrollX, scrollY]);
  await iPhoneBleed(page);
  expect(await page.evaluate(() => [document.documentElement.scrollHeight - innerHeight, document.documentElement.scrollWidth - innerWidth])).toEqual([0, 0]);
  await page.getByRole('heading', { name: 'Plot your GPS track logs' }).hover();
  await page.mouse.wheel(0, 300);
  await page.evaluate(() => scrollTo(0, 120));
  expect(await scrolled()).toEqual([0, 0]);
  await page.getByRole('button', { name: 'Try the samples' }).click();
  await showList(page);
  await expect(page.locator('.track-row')).toHaveCount(2);
  // The part of the map beneath the bar, and a field in the time zone list.
  await page.locator('.map').evaluate((map) => {
    const end = map.appendChild(document.createElement('div'));
    end.style.cssText = 'position: absolute; bottom: 0; width: 1px; height: 1px';
    end.scrollIntoView();
    end.remove();
  });
  expect(await scrolled()).toEqual([0, 0]);
  await page.getByRole('button', { name: 'Show the timeline' }).click();
  await page.getByRole('button', { name: /^Time zone:/ }).click();
  await page.getByRole('searchbox').focus();
  await page.getByRole('searchbox').evaluate((field) => field.scrollIntoView({ block: 'end' }));
  expect(await scrolled()).toEqual([0, 0]);
});

test('opens the Options menu from the basemap button', async ({ page }) => {
  const vp = page.viewportSize()!;
  await page.getByRole('button', { name: /Options/ }).click();
  const menu = page.getByRole('dialog', { name: 'Options' });
  await expect(menu.getByRole('heading', { name: 'Language' })).toBeVisible();
  await expect(menu.getByRole('heading', { name: 'Units' })).toBeVisible();
  const b = (await menu.boundingBox())!;
  expect(b.x).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width).toBeLessThanOrEqual(vp.width);
});

test('docks the panel as a bottom sheet and the timeline above it', async ({ page }) => {
  await page.getByRole('button', { name: 'Try the samples' }).click();
  await showList(page);
  await expect(page.locator('.track-row')).toHaveCount(2);
  const vp = page.viewportSize()!;
  const panel = (await page.locator('.panel').boundingBox())!;
  expect(Math.round(panel.y + panel.height)).toBe(vp.height);
  expect(Math.round(panel.width)).toBe(vp.width);
  // The timeline starts minimized on a phone, so Fit is on the map.
  await expect(page.getByRole('region', { name: 'Timeline' })).toHaveCount(0);
  await expect(page.locator('.map-tools').getByRole('button', { name: 'Fit the tracks' })).toBeVisible();
  await page.getByRole('button', { name: 'Show the timeline' }).click();
  const tl = (await page.getByRole('region', { name: 'Timeline' }).boundingBox())!;
  expect(tl.y + tl.height).toBeLessThanOrEqual(panel.y + 1);
  for (const lane of await page.locator('.lane').all()) {
    const b = (await lane.boundingBox())!;
    expect(b.y + b.height).toBeLessThanOrEqual(tl.y + tl.height);
  }
  // One header row: no readout line; the graph shows its value at the cursor instead.
  await expect(page.locator('.tl-values')).toHaveCount(0);
  expect((await page.locator('.tl-head').boundingBox())!.height).toBeLessThan(48);
  await expect(page.locator('.lane[data-role="color"] .lane-value').first()).toContainText('km/h');
  await expect(page.getByRole('button', { name: 'Fit the tracks' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zoom in' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Time zone: Local' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vp.width);
});

test("keeps the timeline's header inside the pane on narrow phones: the date and the badge give way first", async ({ page }) => {
  // An overnight log shows the date in the header: on a 360 px phone it pushed Minimize half off the screen, and
  // zoomed in on a 320 px one, entirely.
  await wideFont(page);
  await page.evaluate(() => localStorage.setItem('tlp.prefs.v1', JSON.stringify({ zone: 'utc' })));
  await page.reload();
  await open(page, 'hudson-overnight.gpx');
  await showTimeline(page);
  const head = page.locator('.tl-head'), hide = page.getByRole('button', { name: 'Minimize the timeline' });
  const fits = async (label: string) => {
    // The header settles a moment after the pane's width changes (it measures itself).
    await expect.poll(() => head.evaluate((h) => h.scrollWidth - h.clientWidth), { message: label }).toBeLessThanOrEqual(1);
    const b = (await hide.boundingBox())!, pane = (await page.locator('.timeline').boundingBox())!;
    expect(b.x + b.width, label).toBeLessThanOrEqual(pane.x + pane.width);
  };
  await page.setViewportSize({ width: 412, height: 800 });
  await expect(page.locator('.tl-time')).toContainText('Jul 11,');
  await expect(head.locator('.badge')).toHaveCount(1);
  await fits('412 px');
  await page.setViewportSize({ width: 360, height: 800 });
  await fits('360 px');
  // At the narrowest, the date and the badge have given way.
  await page.setViewportSize({ width: 320, height: 800 });
  await expect(page.locator('.tl-time')).not.toContainText('Jul');
  await expect(head.locator('.badge')).toHaveCount(0);
  await fits('320 px');
  // The date still shows on the tick at midnight.
  await expect(page.locator('.tl-ticks .tick-date')).toHaveText(['Jul 12']);
  // Zoomed in: Reset zoom joins the buttons.
  const lanes = (await page.locator('.tl-lanes').boundingBox())!;
  await page.mouse.move(lanes.x + lanes.width * 0.7, lanes.y + 15);
  await page.mouse.wheel(0, -600);
  await expect(page.getByRole('button', { name: 'Reset zoom' })).toBeVisible();
  for (const width of [360, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await fits(`${width} px, zoomed`);
  }
});

test('opens the color pane and the time zone list as bottom sheets', async ({ page }) => {
  await open(page, 'central-park-loop.nmea');
  await showList(page);
  const vp = page.viewportSize()!;
  await page.getByRole('button', { name: /^Color/ }).click();
  const pane = (await page.getByRole('dialog', { name: 'Color, halo and timeline' }).boundingBox())!;
  expect(Math.round(pane.width)).toBe(vp.width);
  expect(Math.round(pane.y + pane.height)).toBe(vp.height);
  await page.getByRole('dialog', { name: 'Color, halo and timeline' }).getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Show the timeline' }).click();
  await page.getByRole('button', { name: 'Time zone: Local' }).click();
  const list = page.getByRole('dialog', { name: 'Pick a time zone' });
  const zones = (await list.boundingBox())!;
  expect(Math.round(zones.width)).toBe(vp.width);
  expect(Math.round(zones.y + zones.height)).toBe(vp.height);
  // The phone's one zone button offers UTC at the top of the list (the zone list itself has UTC too).
  await list.getByRole('radio', { name: /^UTC/ }).first().click();
  await expect(page.getByRole('button', { name: 'Time zone: UTC' })).toBeVisible();
});

test("keeps each part of the list's count on one line on a narrow phone: the row wraps between them", async ({ page }) => {
  // With Minimize in the row, the count broke inside its parts: "2 of 3 shown · 2 / loaded", and 已 / 载入 in Chinese.
  await page.setViewportSize({ width: 360, height: 780 });
  await wideFont(page);
  await open(page, 'central-park-loop.nmea', 'roosevelt-island-run.gpx');
  await showList(page);
  // Both logs in, so the count's two parts say so (their words: app.test.tsx).
  await expect(page.locator('.track-row')).toHaveCount(2);
  const parts = page.locator('.tracks-count > span');
  await expect(parts).toHaveCount(2);
  for (const k of [0, 1]) expect(await textLines(parts.nth(k))).toBe(1);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.evaluate(() => localStorage.setItem('tlp.prefs.v1', JSON.stringify({ lang: 'zh' })));
  await page.reload();
  await wideFont(page);
  await open(page, 'central-park-loop.nmea', 'roosevelt-island-run.gpx');
  await page.getByRole('button', { name: '展开面板' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
  await expect(page.locator('.track-row')).toHaveCount(2);
  await expect(parts).toHaveCount(2);
  for (const k of [0, 1]) expect(await textLines(parts.nth(k))).toBe(1);
});

test('says the date on the timeline slider for a log over two days, though the narrow header leaves it out', async ({ page }) => {
  // A screen reader hears neither the ticks nor the header's date: the slider said "11:30:00 PM", then "12:34:05 PM".
  await page.setViewportSize({ width: 360, height: 780 });
  await open(page, 'hudson-overnight.gpx');
  await showTimeline(page);
  await expect(page.locator('.tl-head')).toHaveClass(/is-short/);
  await expect(page.locator('.tl-time')).not.toContainText(',');
  await expect(page.getByRole('slider', { name: 'Position on the timeline' })).toHaveAttribute('aria-valuetext', /^[A-Z][a-z]{2} \d{1,2}, \d/);
});

test("opens a file's own time zone list as a bottom sheet too, not beside the panel and off the screen", async ({ page }) => {
  // It took the desktop's place, right of the panel: at x 380 on a 412px phone.
  await open(page, 'central-park-loop-motion.csv');
  await showList(page);
  await page.locator('.track-row[data-letter="A"]').getByRole('button', { name: /^Properties/ }).click();
  await page.locator('[data-clock-trigger]').click();
  const vp = page.viewportSize()!;
  const list = (await page.locator('.zone-picker.clock').boundingBox())!;
  expect([Math.round(list.x), Math.round(list.width), Math.round(list.y + list.height)]).toEqual([0, vp.width, vp.height]);
});

test('opens the properties page at the top', async ({ page }) => {
  await open(page, 'central-park-loop-truncated.nmea');
  await showList(page);
  await page.locator('.track-row[data-letter="A"]').getByRole('button', { name: /^Properties/ }).click();
  await expect(page.getByRole('button', { name: 'Back' })).toBeInViewport();
  await expect(page.getByText('Last line cut off')).toBeVisible();
});

test('explains a computed value on tap', async ({ page }) => {
  await open(page, 'central-park-loop.nmea');
  await showList(page);
  await page.locator('.stats .computed-btn').first().tap();
  await expect(page.getByRole('tooltip')).toBeVisible();
  await page.locator('.map').tap({ position: { x: 20, y: 200 } });
  await expect(page.getByRole('tooltip')).toHaveCount(0);
});

test('keeps the corrected-fix explanation inside the window on a phone on its side', async ({ page }) => {
  // Explanations opened above their button whenever it was over 140 px down, however long they were: a long version
  // of this one ran off the top of the window (see computed.test.tsx for where they open).
  await page.setViewportSize({ width: 915, height: 412 });
  await open(page, 'central-park-loop.nmea');
  await showList(page);
  await page.locator('.track-row[data-letter="A"]').getByRole('button', { name: /^Properties/ }).click();
  await page.locator('dt', { hasText: 'Corrected fixes' }).locator('.computed-btn').tap();
  await expect(page.getByRole('tooltip')).toBeVisible();
  const tip = (await page.getByRole('tooltip').boundingBox())!;
  expect(tip.y).toBeGreaterThanOrEqual(0);
  expect(tip.y + tip.height).toBeLessThanOrEqual(412);
});

test('keeps the notices clear of Fit under the Options button', async ({ page }) => {
  // A damaged file's notices across the top: its problems, and one for each kind of point left out. The timeline
  // starts minimized on a phone, so Fit is on the map.
  await open(page, 'damaged.nmea');
  // A load's notices all come in at once (store.ts, addLoaded): with one shown, all are.
  await expect(page.locator('.toasts .toast').first()).toBeVisible();
  const notice = page.locator('.toasts');
  await expect(notice).toBeVisible();
  const fit = (await page.locator('.map-tools').getByRole('button', { name: 'Fit the tracks' }).boundingBox())!;
  expect(overlap((await notice.boundingBox())!, fit)).toBe(0);
  // Nor does the notices' box reach over it unseen: a tap there is the button's.
  const at = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('button')?.getAttribute('aria-label'), [fit.x + fit.width / 2, fit.y + fit.height / 2]);
  expect(at).toBe('Fit the tracks');
});

test("keeps the map north up: two fingers twisting on it don't turn it", async ({ page }) => {
  // Nothing on the screen would say that the map is turned, or turn it back. New York and Stanford shown together make
  // each track a dot, which a turn would move.
  await open(page, 'central-park-loop.nmea', 'stanford-drive-car.nmea');
  const map = page.locator('.map');
  await expect(map).toHaveAttribute('data-marks', '2', { timeout: 20_000 });
  const before = await map.getAttribute('data-mark-at');
  const vp = page.viewportSize()!;
  await twist(page, vp.width / 2, vp.height / 2);
  // Time for a turn to show.
  await page.waitForTimeout(500);
  expect(await map.getAttribute('data-mark-at')).toBe(before);
});

test('moves the map with two fingers side by side, dragged down', async ({ page }) => {
  // The gesture was kept for tilting the map, which is switched off: the two fingers moved nothing. New York and
  // Stanford shown together make each track a dot, which a move of the map moves.
  await open(page, 'central-park-loop.nmea', 'stanford-drive-car.nmea');
  const map = page.locator('.map');
  await expect(map).toHaveAttribute('data-marks', '2', { timeout: 20_000 });
  const before = (await map.getAttribute('data-mark-at'))!;
  const vp = page.viewportSize()!;
  await dragTwoFingers(page, vp.width / 2, vp.height / 2, 120);
  await expect(map).not.toHaveAttribute('data-mark-at', before);
});

test("keeps the list's button above the timeline, when the timeline is shown with the list minimized", async ({ page }) => {
  // Both start minimized. The timeline, opened first, lay over the button that opens the list: it couldn't be
  // pressed until the timeline was minimized again.
  await open(page, 'central-park-loop.nmea');
  await mapSettled(page);
  await showTimeline(page);
  const pill = page.getByRole('button', { name: 'Show the panel' });
  const box = (await pill.boundingBox())!;
  expect(overlap(box, (await page.locator('.timeline').boundingBox())!)).toBe(0);
  const at = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('button')?.getAttribute('aria-label'), [box.x + box.width / 2, box.y + box.height / 2]);
  expect(at).toBe('Show the panel');
  await pill.click();
  await expect(page.locator('.panel')).toHaveCount(1);
});

test('keeps a notice inside the screen when it names a file whose name has nowhere to break', async ({ page }) => {
  // A long name of letters, digits and underscores can't wrap at a space or a hyphen: the notice kept its whole width
  // and ran off both sides of the screen, its buttons with it.
  await openAs(page, 'damaged.nmea', 'recorded_by_the_second_logger_on_the_way_home.nmea');
  await expect(page.locator('.toasts .toast').first()).toBeVisible();
  const width = page.viewportSize()!.width;
  const spans = await page.locator('.toasts .toast, .toasts .toast button').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return [r.left, r.right]; }));
  expect(spans.length).toBeGreaterThan(2);
  for (const [left, right] of spans) {
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(width);
  }
});

test('keeps the map credits clear of the Options button, whichever basemap they credit', async ({ page }) => {
  // In the CI runners' wide fallback font too: the credits wrap beside the button.
  await wideFont(page);
  await open(page, 'central-park-loop.nmea');
  const options = page.locator('.bm-button');
  await options.click();
  const tiles = page.getByRole('dialog', { name: 'Options' }).locator('.bm-tile');
  // One basemap for each credit: the two OpenFreeMap styles share one, and so do the two Esri ones.
  for (const provider of ['OpenStreetMap', 'OpenFreeMap', 'OpenTopoMap', 'Esri World Imagery']) {
    const tile = tiles.filter({ has: page.locator('.bm-provider', { hasText: new RegExp(`^${provider}$`) }) }).first();
    await tile.click();
    await expect(tile).toHaveAttribute('aria-pressed', 'true');
    const credits = (await page.locator('.attribution').boundingBox())!;
    expect(overlap(credits, (await options.boundingBox())!), provider).toBe(0);
  }
});

test('scrolls the lanes by touch on their labels, while a finger on a graph moves the cursor', async ({ page }) => {
  // A small phone on its side, with the halo graph: the lanes are taller than the pane, which scrolls them.
  await page.setViewportSize({ width: 568, height: 320 });
  await page.evaluate(() => localStorage.setItem('tlp.prefs.v1', JSON.stringify({ haloGraph: true })));
  await page.reload();
  await open(page, 'central-park-loop.nmea', 'central-park-loop-vendor.gpx', 'roosevelt-island-run.gpx');
  await showTimeline(page);
  await expect(page.locator('.tl-lane-list > .lane')).toHaveCount(4);
  const lanes = page.locator('.tl-lane-list');
  expect(await lanes.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(20);
  const scrolled = () => lanes.evaluate((el) => el.scrollTop);
  // On a graph, a swipe moves the cursor and leaves the lanes where they are.
  const graph = (await page.locator('.lane-canvas').first().boundingBox())!;
  const time = (await page.locator('.tl-time').textContent())!;
  await swipeUp(page, graph.x + graph.width * 0.6, graph.y + graph.height / 2, 80);
  await expect(page.locator('.tl-time')).not.toHaveText(time);
  expect(await scrolled()).toBe(0);
  // On the labels, it scrolls them.
  const box = (await lanes.boundingBox())!;
  await swipeUp(page, box.x + 30, box.y + box.height - 10, 80);
  await expect.poll(scrolled).toBeGreaterThan(0);
  // The cursor line stays over the lanes in view, from top to bottom: it went off with the first screenful.
  const pane = (await page.locator('.tl-lanes').boundingBox())!, line = (await page.locator('.tl-cursor').boundingBox())!;
  expect(Math.abs(line.y - pane.y)).toBeLessThanOrEqual(4);
  expect(Math.abs(line.y + line.height - (pane.y + pane.height))).toBeLessThanOrEqual(2);
});

test('stops the timeline below the Options button on a small phone on its side', async ({ page }) => {
  // With three lanes the timeline reached up under the Options button, and a press on Minimize landed on Options.
  await page.setViewportSize({ width: 667, height: 320 });
  await open(page, 'central-park-loop.nmea', 'central-park-loop-vendor.gpx', 'roosevelt-island-run.gpx');
  await showList(page);
  await showTimeline(page);
  await expect(page.locator('.tl-lane-list > .lane')).toHaveCount(3);
  const options = (await page.locator('.bm-button').boundingBox())!, timeline = (await page.locator('.timeline').boundingBox())!;
  expect(timeline.y).toBeGreaterThanOrEqual(options.y + options.height);
  const hide = page.getByRole('button', { name: 'Minimize the timeline' });
  expect(await hide.evaluate((b) => {
    const r = b.getBoundingClientRect(), at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return !!at && b.contains(at);
  })).toBe(true);
  // With the list minimized the timeline sits at the foot of the window, and keeps its height.
  await page.getByRole('button', { name: 'Minimize the panel' }).click();
  await expect.poll(async () => (await page.locator('.timeline').boundingBox())!.height).toBeGreaterThan(timeline.height + 20);
});

test('starts with both panes minimized to two small buttons, either way up, whatever was open before', async ({ page }) => {
  // The list's sheet and the timeline together leave a phone's map a strip (and on its side, the timeline half a lane).
  const minimized = async () => {
    await expect(page.locator('.map')).toHaveAttribute('data-lines', /^[1-9]/);
    await expect(page.locator('.panel')).toHaveCount(0);
    await expect(page.locator('.timeline')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Show the panel' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show the timeline' })).toBeVisible();
    await expect(page.getByText('Track Log Plotter')).toHaveCount(0);
  };
  await open(page, 'central-park-loop.nmea');
  await minimized();
  // Both opened, then the page loaded again: both minimized again.
  await page.getByRole('button', { name: 'Show the panel' }).click();
  await page.getByRole('button', { name: 'Show the timeline' }).click();
  await expect(page.locator('.panel')).toHaveCount(1);
  await expect(page.locator('.timeline')).toHaveCount(1);
  await page.reload();
  await open(page, 'central-park-loop.nmea');
  await minimized();
  // On its side, wider than the phone layout: the same.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.reload();
  await open(page, 'central-park-loop.nmea');
  await minimized();
});

test('moves a track by dragging its grip with a finger in select mode, without scrolling the list', async ({ page }) => {
  await open(page, 'central-park-loop.nmea', 'roosevelt-island-run.gpx', 'lower-manhattan-walk.gpx');
  await showList(page);
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  const order = () => page.locator('.track-row').evaluateAll((rows) => rows.map((r) => (r as HTMLElement).dataset.letter));
  await expect.poll(order).toEqual(['A', 'B', 'C']);
  const pane = page.locator('.panel-body');
  const scrolled = await pane.evaluate((el) => el.scrollTop);
  // C's grip, dragged up with a finger past the middle of A's row.
  const g = (await page.getByRole('button', { name: 'Move track C' }).boundingBox())!;
  const a = (await page.locator('.track-row[data-letter="A"]').boundingBox())!;
  await swipeUp(page, g.x + g.width / 2, g.y + g.height / 2, g.y + g.height / 2 - (a.y + a.height * 0.3));
  await expect.poll(order).toEqual(['C', 'A', 'B']);
  expect(await pane.evaluate((el) => el.scrollTop)).toBe(scrolled);
});

test("opens the Export menu inside the window, from the track's card in the sheet", async ({ page }) => {
  await open(page, 'central-park-loop.nmea');
  await showList(page);
  await page.getByRole('button', { name: 'Export' }).click();
  const menu = page.getByRole('menu', { name: 'Export as' });
  await expect(menu).toBeVisible();
  const box = (await menu.boundingBox())!, vp = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
  expect(box.y + box.height).toBeLessThanOrEqual(vp.height);
  // Both formats can be pressed where they are drawn.
  for (const item of await menu.getByRole('menuitem').all()) await expect(item).toBeInViewport({ ratio: 1 });
});

test("shows Export's label only where it fits on a phone too: beside \"Properties & time zone\", just its icon", async ({ page }) => {
  // The sheet starts minimized: its card's last row is fitted again once the sheet is shown.
  await open(page, 'roosevelt-island-run.csv');
  await showList(page);
  const row = page.locator('.track-row.is-selected .card-actions');
  await expect(row.getByRole('button', { name: 'Properties & time zone' })).toBeVisible();
  await expect.poll(async () => (await exportFit(row)).icon).toBe(true);
  await expectExportFits(row);
});
