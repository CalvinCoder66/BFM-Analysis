import { expect, type Page, test } from '@playwright/test';

function collectErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

const chartArea = (page: Page) => page.getByRole('region', { name: 'Chart' });
const focusTab = (page: Page, name: RegExp) => page.getByRole('tab', { name });
const statCell = (page: Page, label: string, column = 0) =>
  page
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name: label, exact: true }) })
    .getByRole('cell')
    .nth(column);
const statNumber = async (page: Page, label: string, column = 0) =>
  Number.parseFloat((await statCell(page, label, column).textContent()) ?? '');
const openPilotAndLimits = (page: Page, side: 'Attacker' | 'Defender') =>
  page.getByRole('group', { name: side }).getByText('Pilot & limits').click();

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
});

test('opens on a compact summary with no console errors', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');

  await expect(page.getByRole('heading', { name: /bfm analysis/i })).toBeVisible();
  await expect(focusTab(page, /^Summary/)).toHaveAttribute('aria-selected', 'true');
  await expect(focusTab(page, /^1-circle/)).toContainText('tighter');
  await expect(focusTab(page, /^2-circle/)).toContainText('sustained');
  await expect(chartArea(page).getByText('Turn rate (°/s)')).toBeVisible();
  // The full stats table stays hidden until asked for.
  await expect(page.getByRole('rowheader', { name: 'Wing loading' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show all stats' }).click();
  await expect(page.getByRole('rowheader', { name: 'Wing loading' })).toBeVisible();

  expect(errors).toEqual([]);
});

test('fits the turn circles within the screen on an ultrawide', async ({ page }) => {
  await page.setViewportSize({ width: 3440, height: 1440 });
  await page.goto('/');
  await focusTab(page, /^2-circle/).click();
  const circles = chartArea(page).getByRole('img', { name: 'Turn circles, 2-circle fight' });
  await expect(circles.locator('polyline[data-track]')).toHaveCount(2);
  // The square drawing is capped by height, not stretched to the full page width.
  const box = await circles.boundingBox();
  expect(box?.height ?? Number.POSITIVE_INFINITY).toBeLessThan(950);
  // Hotbar and chart fit above the fold.
  const chartBox = await chartArea(page).boundingBox();
  expect((chartBox?.y ?? 0) + (chartBox?.height ?? 0)).toBeLessThan(1440);
});

test('turns the 3D turn circles by dragging and shows them full screen', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await focusTab(page, /^2-circle/).click();
  const circles = chartArea(page).getByRole('img', { name: 'Turn circles, 2-circle fight' });
  const track = circles.locator('polyline[data-track=attacker]');
  const before = await track.getAttribute('points');

  const box = await circles.boundingBox();
  if (!box) throw new Error('turn circles not rendered');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 40, { steps: 5 });
  await page.mouse.up();
  await expect(track).not.toHaveAttribute('points', before ?? '');
  await expect(chartArea(page).getByLabel('3D')).not.toBeChecked();

  // Scrolling over the drawing zooms it instead of scrolling the page.
  const viewWidth = async () => Number((await circles.getAttribute('viewBox'))?.split(' ')[2]);
  const wide = await viewWidth();
  const scrollY = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, -300);
  await expect.poll(viewWidth).toBeLessThan(wide / 1.5);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
  await chartArea(page).getByRole('button', { name: 'Reset view' }).click();
  await expect.poll(viewWidth).toBeCloseTo(wide, 6);

  // Right-drag moves where the camera looks, without opening the browser menu.
  const viewOrigin = async () => (await circles.getAttribute('viewBox'))?.split(' ').slice(0, 2);
  const centred = await viewOrigin();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(box.x + box.width / 2 - 80, box.y + box.height / 2 + 60, { steps: 5 });
  await page.mouse.up({ button: 'right' });
  await expect.poll(viewOrigin).not.toEqual(centred);
  expect(await viewWidth()).toBeCloseTo(wide, 6);

  // Time and merge labels never sit on top of each other.
  const labelBoxes = await circles
    .locator('[data-labels] text')
    .evaluateAll((texts) => texts.map((t) => t.getBoundingClientRect().toJSON()));
  expect(labelBoxes.length).toBeGreaterThan(4);
  for (const [i, a] of labelBoxes.entries()) {
    for (const b of labelBoxes.slice(i + 1)) {
      const apart =
        a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
      expect(apart, `labels ${i} and ${labelBoxes.indexOf(b)} overlap`).toBe(true);
    }
  }

  await chartArea(page).getByLabel('Box').uncheck();
  await expect(circles.locator('[data-box]')).toHaveCount(0);
  await expect(circles.locator('polyline[data-track]')).toHaveCount(2);

  await chartArea(page).getByRole('button', { name: 'Full screen' }).click();
  await expect
    .poll(() => page.evaluate(() => document.fullscreenElement?.querySelector('svg')?.ariaLabel))
    .toBe('Turn circles, 2-circle fight');
  // Only the turn circles are full screen: the stats and hotbar are not part of it.
  expect(
    await page.evaluate(() => document.fullscreenElement?.textContent?.includes('Best STR')),
  ).toBe(false);
  await page.getByRole('button', { name: 'Exit full screen' }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
  expect(errors).toEqual([]);
});

test('drills into each fight with its own charts and stats', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  const views = [
    [/^1-circle/, ['Turn circles', 'Turn radius'], 'Min radius'],
    [/^2-circle/, ['Turn circles', 'Turn timeline', 'Rate advantage'], 'Best STR'],
    [/^Energy/, ['Energy (Ps)', 'Turn timeline'], 'Airspeed left'],
  ] as const;
  for (const [tab, charts, stat] of views) {
    await focusTab(page, tab).click();
    await expect(page.getByRole('rowheader', { name: stat, exact: true })).toBeVisible();
    for (const chart of charts) {
      const picker = chartArea(page).getByRole('group', { name: 'Chart' });
      if ((await picker.count()) > 0) await picker.getByText(chart, { exact: true }).click();
      if (chart === 'Turn circles') {
        await expect(chartArea(page).locator('svg[role=img] polyline[data-track]')).toHaveCount(2);
      } else {
        expect(
          await chartArea(page).locator('.scatterlayer .trace').count(),
        ).toBeGreaterThanOrEqual(2);
      }
    }
  }
  expect(errors).toEqual([]);
});

test('updates the comparison when the scenario changes', async ({ page }) => {
  await page.goto('/');
  await focusTab(page, /^2-circle/).click();
  const before = await statNumber(page, 'Best STR');

  await page.getByLabel('Altitude').fill('9000');
  await expect(page.getByText('9,000 m · 29,528 ft')).toBeVisible();
  await expect.poll(() => statNumber(page, 'Best STR')).toBeLessThan(before);

  await page.getByLabel('Defender aircraft', { exact: true }).selectOption('su-27');
  await expect(page.getByRole('columnheader', { name: /^Su-27/ })).toBeVisible();

  // The attacker can merge at its own speed, over the scenario's.
  await page.getByLabel(/Attacker Own merge speed/).check();
  await page.getByLabel('Attacker merge speed').fill('1000');
  await expect(page.getByText('1000 vs 800 km/h merge')).toBeVisible();
});

test('models the RB instructor and pilot style', async ({ page }) => {
  await page.goto('/');
  await focusTab(page, /^Energy/).click();
  // The smooth 7 g pilot keeps more speed than when yanking to the limiter.
  const smoothSpeed = await statNumber(page, 'Airspeed left');

  await openPilotAndLimits(page, 'Attacker');
  await page.getByRole('group', { name: 'Attacker pilot' }).getByText('Yanks to limit').click();
  await expect(
    page
      .getByRole('group', { name: 'Attacker', exact: true })
      .getByText(/Instructor [\d.]+ g · yanks/),
  ).toBeVisible();
  await expect.poll(() => statNumber(page, 'Airspeed left')).toBeLessThan(smoothSpeed);

  // Realistic Battles only: there is no instructor-off option.
  await expect(page.getByRole('group', { name: 'Attacker G limiter' })).toHaveCount(0);
});

test('customises a loadout slot by slot and credits the data source', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await page.getByLabel('Search defender aircraft').fill('tomcat');
  await page.getByLabel('Defender aircraft', { exact: true }).selectOption('f-14d');
  await expect(page.getByText(/vs F-14D Super Tomcat/)).toBeVisible();

  const defender = page.getByRole('group', { name: 'Defender', exact: true });
  await page.getByLabel('Defender loadout').selectOption('clean');
  await defender.getByText('Customise').click();
  // Two Phoenix pairs under the fuselage, found by preset so slot names don't matter.
  const slotWith = (preset: string) => defender.locator(`select:has(option[value="${preset}"])`);
  await slotWith('aim_54c_x2_fuse').selectOption('aim_54c_x2_fuse');
  await slotWith('aim_54c_x2').selectOption('aim_54c_x2');
  await expect(defender.getByText(/4× AIM-54C\+? · [\d,]+ kg/)).toBeVisible();
  await expect(page.getByLabel('Defender loadout')).toHaveValue('__custom');
  // A heavier load costs turn performance in the stats straight away.
  await focusTab(page, /^1-circle/).click();
  await expect(page.getByRole('rowheader', { name: 'Min radius', exact: true })).toBeVisible();

  await expect(page.getByText(/extracted by gszabi99\/War-Thunder-Datamine/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('shows top and bottom turn rates for an inclined turn plane', async ({ page }) => {
  await page.goto('/');
  await focusTab(page, /^2-circle/).click();
  await page.getByRole('button', { name: 'Show more stats' }).click();
  await expect(page.getByRole('rowheader', { name: 'Over the top of the plane' })).toHaveCount(0);
  await openPilotAndLimits(page, 'Attacker');
  await page.getByLabel('Attacker turn plane').fill('90');
  await expect(page.getByText('90° · vertical')).toBeVisible();
  await expect(page.getByRole('rowheader', { name: 'Over the top of the plane' })).toBeVisible();
});

test('switches the whole dashboard to knots', async ({ page }) => {
  await page.goto('/');
  await page.getByText('kts', { exact: true }).click();
  await expect(page.getByText(/432 kts merge/)).toBeVisible();
  await expect(chartArea(page).getByText('Indicated airspeed (kts)')).toBeVisible();
});

test('flies the launching jet’s missiles at a reference target', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  await focusTab(page, /^Missiles/).click();
  const stats = page.getByRole('complementary', { name: 'Missiles stats' });
  // Every missile the jet can carry, so the check holds whatever its first quick pick is.
  await stats.getByText('All it carries').click();
  await expect(stats.getByText('Time to impact').first()).toBeVisible();
  // At least one missile path and the target's.
  expect(await chartArea(page).locator('.scatterlayer .trace').count()).toBeGreaterThanOrEqual(2);

  // The side view says how much it stretches heights, and goes full screen on its own.
  await expect(chartArea(page).getByText(/^heights ×\d/)).toBeVisible();
  await chartArea(page).getByRole('button', { name: 'Full screen' }).click();
  await expect
    .poll(() => page.evaluate(() => document.fullscreenElement?.getAttribute('aria-label')))
    .toBe('Chart');
  expect(
    await page.evaluate(() => document.fullscreenElement?.textContent?.includes('Time to impact')),
  ).toBe(false);
  await chartArea(page).getByText('True scale', { exact: true }).click();
  await expect(chartArea(page).getByText(/^heights ×/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Exit full screen' }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();

  await page.getByLabel('Target range').fill('5000');
  await expect(stats.getByText('5.0 km')).toBeVisible();
  await chartArea(page).getByText('Speed', { exact: true }).click();
  await expect(chartArea(page).getByText('Mach', { exact: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});
