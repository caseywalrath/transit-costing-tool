// Routes sent by the Transit Analysis Tool (Decision 0098). The other application is not here, so each test stores a handoff the way it does:
// with IndexedDB alone, in its own database. Screenshots go to GTFS_SHOTS_DIR when that variable is set, for review.
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, type Page, test } from '@playwright/test';
import { mountGtfsImport } from './support/gtfsImport';
import { projectSwitcher, runCommand, scenarioSwitcher } from './support/ui';

const MINI_FEED = fileURLToPath(new URL('../fixtures/gtfs/zips/mini-deflate.zip', import.meta.url));
const SHOTS_DIR = process.env.GTFS_SHOTS_DIR;
const TITLE = 'New project from Transit Analysis Tool';

test.use({ viewport: { width: 1440, height: 900 } });

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return;
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({ path: `${SHOTS_DIR}/${name}.png` });
}

interface Sent { id: string; name?: string; annualDays?: Record<string, number>; feed?: number[]; link?: Record<string, unknown> }

/** Stores a handoff from a page of the same address that is not this application, as the other application does. */
async function send(page: Page, { id, name = 'Colfax study', annualDays = { weekday: 255, saturday: 52, sunday: 58 }, feed = [...readFileSync(MINI_FEED)], link = {} }: Sent) {
  await page.evaluate((sent) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('mat3:costing', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('sent');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const transaction = request.result.transaction('sent', 'readwrite');
      transaction.objectStore('sent').put({ version: 1, name: sent.name, feed: new Uint8Array(sent.feed).buffer, annualDays: sent.annualDays, ...sent.link }, sent.id);
      transaction.oncomplete = () => { request.result.close(); resolve(); };
    };
  }), { id, name, annualDays, feed, link });
}

/** The ids that are still stored. */
const stored = (page: Page) => page.evaluate(() => new Promise<IDBValidKey[]>((resolve) => {
  const request = indexedDB.open('mat3:costing', 1);
  request.onsuccess = () => {
    const keys = request.result.transaction('sent').objectStore('sent').getAllKeys();
    keys.onsuccess = () => { request.result.close(); resolve(keys.result); };
  };
}));

/** Sends from a file of the same address, then opens the application with the handoff. */
async function openWith(page: Page, sent: Sent) {
  await page.goto('/favicon.svg');
  await send(page, sent);
  await page.goto(`/#analysis=${sent.id}`);
}

const dialog = (page: Page) => page.getByRole('dialog', { name: TITLE });
const importButton = (page: Page) => dialog(page).getByRole('button', { name: 'Import', exact: true });
const currentStep = (page: Page) => page.locator('.gtfs-steps [aria-current="step"]');

test('sent Routes open at the review, and one press imports them as a Project with the name and annual days sent', async ({ page }) => {
  await openWith(page, { id: 'a1' });
  await expect(dialog(page).getByRole('heading', { level: 2 })).toHaveText(`${TITLE}: Colfax study`);
  await expect(currentStep(page)).toContainText('5 Review');
  await expect(dialog(page)).toContainText('Creates 1 Project, 1 Scenario, 3 Routes');
  await expect(importButton(page)).toBeFocused();
  await shot(page, 'handoff-review');

  await dialog(page).getByRole('button', { name: 'Back' }).click();
  await dialog(page).getByRole('button', { name: 'Back' }).click();
  await expect(currentStep(page)).toContainText('3 Days');
  for (const [day, days] of [['Weekday', '255'], ['Saturday', '52'], ['Sunday', '58'], ['Holiday', '0']]) await expect(page.getByLabel(`${day} annual service days`, { exact: true })).toHaveValue(days);
  await dialog(page).getByRole('button', { name: 'Next' }).click();
  await dialog(page).getByRole('button', { name: 'Next' }).click();

  await importButton(page).click();
  await expect(page.locator('.notice')).toContainText('3 routes imported from Colfax study.zip');
  await expect(projectSwitcher(page)).toContainText('Colfax study');
  await expect(scenarioSwitcher(page)).toContainText('Scenario 1');
  expect(new URL(page.url()).hash).toBe('');
  expect(await stored(page)).toEqual([]);
  await shot(page, 'handoff-imported');
});

test('the new Project is linked with the project that sent it, and knows which Route is which there', async ({ page }) => {
  await openWith(page, { id: 'a1', link: { analysis: { id: 'study', name: 'Colfax study' }, routes: [{ id: 'B1', from: 'drawn-1', mark: 'm1', number: 'B1', name: 'Main St' }, { id: 'gone', from: 'drawn-2', mark: 'm2', number: '', name: '' }] } });
  await importButton(page).click();
  await page.getByRole('button', { name: 'Analysis link', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Analysis link' })).toContainText('Scenario 1');
  const [link] = await page.evaluate(() => new Promise<Array<Record<string, any>>>((resolve) => {
    const request = indexedDB.open('mat3:link', 1);
    request.onsuccess = () => {
      const links = request.result.transaction('links').objectStore('links').getAll();
      links.onsuccess = () => { request.result.close(); resolve(links.result); };
    };
  }));
  expect(link).toMatchObject({ analysis: { id: 'study' }, costing: { name: 'Colfax study' }, existing: null, taken: null });
  expect(link.applied).toEqual([{ route: expect.any(String), from: 'drawn-1', mark: 'm1', stops: {} }]);
});

test('a reload brings the dialog back, and Cancel lets go of what was sent', async ({ page }) => {
  await openWith(page, { id: 'a1' });
  await expect(importButton(page)).toBeEnabled();
  await page.reload();
  await expect(importButton(page)).toBeEnabled();
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(new URL(page.url()).hash).toBe('');
  expect(await stored(page)).toEqual([]);
  // The next import starts from nothing.
  await runCommand(page, 'project.newFromGtfs');
  await expect(page.getByRole('dialog', { name: 'New project from GTFS feed' })).toContainText('No file chosen');
});

test('Routes sent to an open application replace the ones in the dialog', async ({ page }) => {
  await openWith(page, { id: 'a1' });
  await expect(importButton(page)).toBeEnabled();
  await send(page, { id: 'a2', name: 'Broadway study' });
  await page.evaluate(() => { window.location.hash = 'analysis=a2'; });
  await expect(dialog(page).getByRole('heading', { level: 2 })).toHaveText(`${TITLE}: Broadway study`);
  await importButton(page).click();
  await expect(projectSwitcher(page)).toContainText('Broadway study');
});

test('Routes that arrive while others are being saved keep their dialog, and the same name gets a number', async ({ page }) => {
  await openWith(page, { id: 'a1' });
  await expect(importButton(page)).toBeEnabled();
  await send(page, { id: 'a2' });
  // Both in one task, so the import is still being saved when the address changes.
  await importButton(page).evaluate((button) => { (button as HTMLButtonElement).click(); window.location.hash = 'analysis=a2'; });
  await expect(page.locator('.notice')).toContainText('3 routes imported from Colfax study.zip');
  await expect(importButton(page)).toBeEnabled();
  expect(new URL(page.url()).hash).toBe('#analysis=a2');
  await importButton(page).click();
  await expect(projectSwitcher(page)).toContainText('Colfax study 2');
  expect(await stored(page)).toEqual([]);
});

test('it stops at the days when they are more than a year, and at the feed when it cannot be read', async ({ page }) => {
  await openWith(page, { id: 'a1', annualDays: { weekday: 300, saturday: 52, sunday: 58 } });
  await expect(currentStep(page)).toContainText('3 Days');
  await expect(dialog(page).getByRole('button', { name: 'Next' })).toBeDisabled();
  await page.getByLabel('Weekday annual service days', { exact: true }).fill('255');
  await dialog(page).getByRole('button', { name: 'Next' }).click();
  await expect(currentStep(page)).toContainText('4 Options');

  await openWith(page, { id: 'a2', feed: [1, 2, 3] });
  await expect(dialog(page).getByRole('alert')).toBeVisible();
  await expect(currentStep(page)).toContainText('1 Feed');
});

test('another file chosen in the dialog is an ordinary import', async ({ page }) => {
  await openWith(page, { id: 'a1' });
  await expect(importButton(page)).toBeEnabled();
  for (let step = 5; step > 1; step -= 1) await dialog(page).getByRole('button', { name: 'Back' }).click();
  await page.getByLabel('Choose ZIP file').setInputFiles(MINI_FEED);
  await expect(page.getByRole('dialog', { name: 'New project from GTFS feed' })).toContainText('mini-deflate.zip');
  await expect(page.getByRole('button', { name: 'Next' })).toBeEnabled();
  await expect(currentStep(page)).toContainText('1 Feed');
});

test('what is no longer stored gives a notice and leaves the address clean', async ({ page }) => {
  await page.goto('/#analysis=gone');
  await expect(page.locator('.notice')).toContainText('Send them again.');
  expect(new URL(page.url()).hash).toBe('');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a read-only tab keeps what was sent for the reload that makes it writable', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const first = await context.newPage();
  await first.goto('/');
  await expect(projectSwitcher(first)).toBeVisible();
  const second = await context.newPage();
  await openWith(second, { id: 'a1' });
  await expect(second.getByText('This tab is read-only.')).toBeVisible({ timeout: 30_000 });
  await expect(second.getByRole('dialog')).toHaveCount(0);
  await first.close();
  await second.reload();
  await expect(importButton(second)).toBeEnabled();
  await context.close();
});

test('the dialog mounted without a handoff starts at the feed', async ({ page }) => {
  await page.goto('/');
  await mountGtfsImport(page, { level: 'A' });
  await expect(currentStep(page)).toContainText('1 Feed');
});
