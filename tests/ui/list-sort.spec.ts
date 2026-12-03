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

async function chooseSort(page: Page, trigger: Locator, menuName: string, sort: 'Name' | 'Recently used') {
  await openMenu(page, trigger, menuName);
  await page.getByRole('menu', { name: menuName, exact: true }).getByRole('menuitemradio', { name: sort, exact: true }).click();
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
