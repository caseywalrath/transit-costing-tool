// List sorting (Decision 0093 item 3): the Scenario and Trip profile menus sort by Name (case-insensitive, numeric) or by Recently used, and
// the choice is a device preference that survives a reload.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { goldenRaw } from './support/goldenFixture';
import { seedSnapshot } from './support/dexieEnv';
import { chooseScenario, chooseTripProfile, openMenu, scenarioSwitcher, tripProfileSwitcher } from './support/ui';

test.setTimeout(120_000);
test.use({ actionTimeout: 15_000 });

const SCENARIOS = ['Scenario 10', 'Scenario 2', 'alpha'];
const PROFILES = ['Profile 10', 'Profile 2', 'beta'];

async function create(page: Page, opener: Locator, menu: string, command: string, name: string, submit: string) {
  await opener.click();
  await page.getByRole('menu', { name: menu, exact: true }).getByRole('menuitem', { name: command, exact: true }).click();
  await page.locator('#dialog-name').fill(name);
  await page.getByRole('button', { name: submit, exact: true }).last().click();
}

async function openGolden(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedSnapshot(page, { ...goldenRaw(), generationSets: [] });
  await page.goto('/');
  await expect(page.getByRole('textbox', { name: 'Weekday name' })).toBeVisible({ timeout: 30_000 });
}

/** The listed names that are in `wanted`, in menu order. Opens the menu, reads it, and closes it. */
async function listed(page: Page, trigger: Locator, menuName: string, wanted: string[]): Promise<string[]> {
  await openMenu(page, trigger, menuName);
  const names = (await page.getByRole('menu', { name: menuName, exact: true }).getByRole('menuitemradio').allTextContents()).map((name) => name.replace(/^✓/, '').trim());
  await page.keyboard.press('Escape');
  return names.filter((name) => wanted.includes(name));
}

// Decision 0095: the sort choice is a segmented row at the top of the menu. Choosing a segment keeps the menu open, so the helper closes it.
async function chooseSort(page: Page, trigger: Locator, menuName: string, sort: 'Name' | 'Recently used') {
  await openMenu(page, trigger, menuName);
  const segment = page.getByRole('menu', { name: menuName, exact: true }).getByRole('menuitemradio', { name: sort, exact: true });
  await segment.click();
  await expect(segment).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
}

test('scenarios sort by name and by recent use, and the choice survives a reload', async ({ page }) => {
  await openGolden(page);
  for (const name of SCENARIOS) await create(page, scenarioSwitcher(page), 'Scenario actions', 'New scenario…', name, 'Create scenario');
  await expect(scenarioSwitcher(page)).toHaveAccessibleName('Scenario: alpha');

  // Name is the default: case-insensitive, digits as numbers.
  expect(await listed(page, scenarioSwitcher(page), 'Scenario actions', SCENARIOS)).toEqual(['alpha', 'Scenario 2', 'Scenario 10']);

  // Open Scenario 10, then Scenario 2: Recently used lists Scenario 2 first.
  await chooseScenario(page, 'Scenario 10');
  await expect(scenarioSwitcher(page)).toHaveAccessibleName('Scenario: Scenario 10');
  await chooseScenario(page, 'Scenario 2');
  await expect(scenarioSwitcher(page)).toHaveAccessibleName('Scenario: Scenario 2');
  await chooseSort(page, scenarioSwitcher(page), 'Scenario actions', 'Recently used');
  const recent = await listed(page, scenarioSwitcher(page), 'Scenario actions', SCENARIOS);
  expect(recent.slice(0, 2)).toEqual(['Scenario 2', 'Scenario 10']);

  await page.reload();
  await expect(scenarioSwitcher(page)).toBeVisible({ timeout: 30_000 });
  await openMenu(page, scenarioSwitcher(page), 'Scenario actions');
  await expect(page.getByRole('menu', { name: 'Scenario actions', exact: true }).getByRole('menuitemradio', { name: 'Recently used', exact: true })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  expect((await listed(page, scenarioSwitcher(page), 'Scenario actions', SCENARIOS)).slice(0, 2)).toEqual(['Scenario 2', 'Scenario 10']);

  // Back to Name.
  await chooseSort(page, scenarioSwitcher(page), 'Scenario actions', 'Name');
  expect(await listed(page, scenarioSwitcher(page), 'Scenario actions', SCENARIOS)).toEqual(['alpha', 'Scenario 2', 'Scenario 10']);
});

test('trip profiles sort by name and by recent use in the header menu', async ({ page }) => {
  await openGolden(page);
  await page.getByRole('button', { name: 'Trips', exact: true }).click();
  await expect(tripProfileSwitcher(page)).toBeVisible({ timeout: 30_000 });
  for (const name of PROFILES) {
    await create(page, tripProfileSwitcher(page), 'Trip profile', 'New trip profile…', name, 'Create');
    await expect(tripProfileSwitcher(page)).toHaveAccessibleName(`Trip profile: ${name}`);
  }
  expect(await listed(page, tripProfileSwitcher(page), 'Trip profile', PROFILES)).toEqual(['beta', 'Profile 2', 'Profile 10']);

  await chooseTripProfile(page, 'Profile 10');
  await chooseTripProfile(page, 'Profile 2');
  await chooseSort(page, tripProfileSwitcher(page), 'Trip profile', 'Recently used');
  expect((await listed(page, tripProfileSwitcher(page), 'Trip profile', PROFILES)).slice(0, 2)).toEqual(['Profile 2', 'Profile 10']);

  // The Blocking tab's Trip profile menu shares the same choice.
  await page.getByRole('button', { name: 'Blocking', exact: true }).click();
  await expect(tripProfileSwitcher(page)).toBeVisible({ timeout: 30_000 });
  expect((await listed(page, tripProfileSwitcher(page), 'Trip profile', PROFILES)).slice(0, 2)).toEqual(['Profile 2', 'Profile 10']);
});

// Decision 0096: the choices are flat rows in a scrolling list; the commands sit below it, after a separator, and stay in view.
test('the scenario list scrolls above pinned commands, and choices and commands look different', async ({ page }) => {
  await openGolden(page);
  const NAMES = Array.from({ length: 10 }, (_, index) => `Plan ${String(index + 1).padStart(2, '0')}`);
  for (const name of NAMES) await create(page, scenarioSwitcher(page), 'Scenario actions', 'New scenario…', name, 'Create scenario');
  await expect(scenarioSwitcher(page)).toHaveAccessibleName('Scenario: Plan 10');

  await openMenu(page, scenarioSwitcher(page), 'Scenario actions');
  const menu = page.getByRole('menu', { name: 'Scenario actions', exact: true });
  const list = menu.locator('.action-menu-scroll');
  const newScenario = menu.getByRole('menuitem', { name: 'New scenario…', exact: true });
  const rename = menu.getByRole('menuitem', { name: 'Rename scenario…', exact: true });
  const openItem = list.getByRole('menuitemradio', { name: 'Plan 10', exact: true });
  const otherItem = list.getByRole('menuitemradio', { name: 'Plan 09', exact: true });
  const inside = async (inner: Locator, outer: Locator) => { const a = (await inner.boundingBox())!; const b = (await outer.boundingBox())!; return a.y >= b.y - 1 && a.y + a.height <= b.y + b.height + 1; };

  // The list is a box of about eight rows that scrolls; the commands are outside it and below it, still on screen.
  const overflow = await list.evaluate((element) => ({ scrolls: element.scrollHeight > element.clientHeight, height: element.clientHeight }));
  expect(overflow.scrolls).toBe(true);
  expect(overflow.height).toBeLessThanOrEqual(280);
  await expect(list.getByRole('menuitem')).toHaveCount(0);
  await expect(menu.locator('.action-menu-group', { has: page.locator('.action-menu-label', { hasText: 'Scenarios' }) }).getByRole('menuitem', { name: 'New scenario…' })).toHaveCount(0);
  const listBox = (await list.boundingBox())!;
  expect((await newScenario.boundingBox())!.y).toBeGreaterThanOrEqual(listBox.y + listBox.height);
  await expect(newScenario).toBeInViewport();

  // The open scenario is scrolled into view when the menu opens.
  expect(await inside(openItem, list)).toBe(true);

  // A re-sort with the menu open moves the open scenario (Plan 10 is now the most recently used, so it is first), and the box follows it.
  await menu.getByRole('menuitemradio', { name: 'Recently used', exact: true }).click();
  await expect(list.getByRole('menuitemradio').first()).toHaveText(/Plan 10/);
  await expect.poll(() => inside(openItem, list)).toBe(true);
  await menu.getByRole('menuitemradio', { name: 'Name', exact: true }).click();
  await expect.poll(() => inside(openItem, list)).toBe(true);

  // A choice is a flat row (transparent border); a command keeps its border. The check column is reserved on every choice, and the + column on every command of its group.
  const border = (locator: Locator) => locator.evaluate((element) => getComputedStyle(element).borderTopColor);
  expect(await border(otherItem)).toBe('rgba(0, 0, 0, 0)');
  expect(await border(newScenario)).not.toBe('rgba(0, 0, 0, 0)');
  const labelX = async (locator: Locator) => (await locator.locator('.menu-item-label').boundingBox())!.x;
  expect(await labelX(openItem)).toBe(await labelX(otherItem));
  expect(await labelX(newScenario)).toBe(await labelX(rename));
  await expect(newScenario.locator('.menu-icon')).toHaveAttribute('data-icon', '+');
  await expect(rename.locator('.menu-icon')).not.toHaveAttribute('data-icon', /.+/);
  // The symbol is not part of the item's text.
  await expect(newScenario).toHaveText('New scenario…');

  // Arrow keys scroll the list: the focused row stays inside the box all the way down.
  await page.keyboard.press('Escape');
  await scenarioSwitcher(page).focus();
  await page.keyboard.press('ArrowDown');
  await expect(list.getByRole('menuitemradio').first()).toBeFocused();
  for (let step = 0; step < 9; step += 1) await page.keyboard.press('ArrowDown');
  const focusedBox = await page.evaluate(() => { const rect = document.activeElement!.getBoundingClientRect(); return { top: rect.top, bottom: rect.bottom }; });
  // The focus ring is drawn inside the row, so the scrolling box does not clip it.
  expect(await page.evaluate(() => getComputedStyle(document.activeElement!).outlineOffset)).toBe('-2px');
  const afterBox = (await menu.locator('.action-menu-scroll').boundingBox())!;
  expect(focusedBox.top).toBeGreaterThanOrEqual(afterBox.y - 1);
  expect(focusedBox.bottom).toBeLessThanOrEqual(afterBox.y + afterBox.height + 1);
});

test('the sort row is a segmented control: the menu stays open and re-sorts at once, and keys treat it as one stop', async ({ page }) => {
  await openGolden(page);
  for (const name of SCENARIOS) await create(page, scenarioSwitcher(page), 'Scenario actions', 'New scenario…', name, 'Create scenario');
  await chooseScenario(page, 'Scenario 10');
  await chooseScenario(page, 'Scenario 2');
  await expect(scenarioSwitcher(page)).toHaveAccessibleName('Scenario: Scenario 2');

  const menu = page.getByRole('menu', { name: 'Scenario actions', exact: true });
  const sortRow = menu.getByRole('group', { name: 'Sort by', exact: true });
  const listedItems = menu.locator('.action-menu-group', { has: page.locator('.action-menu-label', { hasText: 'Scenarios' }) }).getByRole('menuitemradio');
  const wantedNames = async () => (await listedItems.allTextContents()).map((text) => text.replace(/^✓/, '').trim()).filter((text) => SCENARIOS.includes(text));
  const nameSegment = sortRow.getByRole('menuitemradio', { name: 'Name', exact: true });
  const recentSegment = sortRow.getByRole('menuitemradio', { name: 'Recently used', exact: true });

  // ArrowDown from the switcher opens on the first listed scenario, not on the sort row.
  await scenarioSwitcher(page).focus();
  await page.keyboard.press('ArrowDown');
  await expect(menu).toBeVisible();
  await expect(listedItems.first()).toBeFocused();
  await expect(nameSegment).toHaveAttribute('aria-checked', 'true');
  expect(await wantedNames()).toEqual(['alpha', 'Scenario 2', 'Scenario 10']);

  // ArrowUp from the first item reaches the sort row (one stop: the checked segment). Right chooses Recent, and the list re-sorts with the menu open.
  await page.keyboard.press('ArrowUp');
  await expect(nameSegment).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(recentSegment).toBeFocused();
  await expect(recentSegment).toHaveAttribute('aria-checked', 'true');
  await expect(menu).toBeVisible();
  expect((await wantedNames()).slice(0, 2)).toEqual(['Scenario 2', 'Scenario 10']);

  // Home and End stay inside the row; Down leaves it for the first listed item.
  await page.keyboard.press('Home');
  await expect(nameSegment).toBeFocused();
  await expect(nameSegment).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('End');
  await expect(recentSegment).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(listedItems.first()).toBeFocused();

  // Type-ahead skips the segments: "n" goes to "New scenario…", not to "Name".
  await page.keyboard.press('n');
  await expect(menu.getByRole('menuitem', { name: /^New scenario/ }).first()).toBeFocused();

  // From a listed item, Home and End go to the first and last item of the menu (commands included), not to the sort row.
  await page.keyboard.press('Home');
  await expect(listedItems.first()).toBeFocused();
  await page.keyboard.press('End');
  await expect(menu.getByRole('menuitem').last()).toBeFocused();

  // A click on a segment also keeps the menu open.
  await nameSegment.click();
  await expect(menu).toBeVisible();
  expect(await wantedNames()).toEqual(['alpha', 'Scenario 2', 'Scenario 10']);

  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(scenarioSwitcher(page)).toBeFocused();
});
