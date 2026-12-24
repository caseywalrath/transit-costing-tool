// Pairs shared with the Transit Analysis Tool (Decision 0100), on the invented pair of src/application/link/linkPairFixture.ts. The other
// application is not here: its address gives an empty page, and each test does its part with IndexedDB alone, as it does. Screenshots go to
// GTFS_SHOTS_DIR when that variable is set, for review.
import { mkdirSync, readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { storedZip } from '../../src/testSupport/storedZip';
import { runInPage } from './support/dexieEnv';
import { chooseTripProfile, tripProfileSwitcher } from './support/ui';

test.setTimeout(60_000);
test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 15_000 });
const SHOTS_DIR = process.env.GTFS_SHOTS_DIR;

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return;
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({ path: `${SHOTS_DIR}/${name}.png` });
}

/** The pair's Project in the application's own database, before the application starts. */
async function openProject(page: Page) {
  await page.context().route('**/transit-analysis-tool/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>Analysis</title>' }));
  await page.goto('/src/ui/styles/index.css');
  await runInPage(page, `
    const { pairRecords } = await import('/src/application/link/linkPairFixture.ts');
    const { project, existing, proposed } = pairRecords();
    const both = [existing, proposed];
    const all = (name) => both.flatMap((side) => side[name] ?? []);
    await e.repository.saveProjectSnapshot({
      project, scenarios: both.map((side) => side.scenario), serviceDays: all('serviceDays'), routes: all('routes'), nodes: all('nodes'), patterns: all('patterns'), directions: all('directions'),
      runtimeProfiles: [], runtimeAssignments: [], generationSets: [], tripProfiles: all('tripProfiles'), blockingScenarios: all('blockingScenarios'), trips: all('trips'), blocks: all('blocks'),
      costingAssumptions: all('costingAssumptions'), routeStopSets: all('routeStopSets'),
    });`);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Project: Test Transit' })).toBeVisible();
}

const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name, exact: true });
const flag = (page: Page) => page.getByRole('button', { name: 'Analysis link', exact: true });
const drawer = (page: Page) => page.getByRole('complementary', { name: 'Analysis link' });
const rowOf = (page: Page, name: string, index = 0) => drawer(page).getByRole('row', { name }).nth(index);

/** Everything in one store of the shared database. */
const stored = (page: Page, store: 'links' | 'published' | 'changes') => page.evaluate((name) => new Promise<Array<[string, Record<string, any>]>>((resolve, reject) => {
  const request = indexedDB.open('mat3:link', 1);
  request.onerror = () => reject(request.error);
  request.onsuccess = () => {
    const from = request.result.transaction(name).objectStore(name);
    const [keys, values] = [from.getAllKeys(), from.getAll()];
    values.onsuccess = () => { request.result.close(); resolve(keys.result.map((key, index) => [String(key), values.result[index]])); };
  };
}), store);

/** Does what the other application does once it has brought the pair in. */
const take = (page: Page, id: string) => page.evaluate((link) => new Promise<void>((resolve) => {
  const request = indexedDB.open('mat3:link', 1);
  request.onsuccess = () => {
    const transaction = request.result.transaction(['links', 'published'], 'readwrite');
    const links = transaction.objectStore('links');
    const [before, published] = [links.get(link), transaction.objectStore('published').get(link)];
    published.onsuccess = () => {
      const side = (name: string) => published.result[name] && Object.fromEntries(published.result[name].routes.map((route: any) => [route.id, { number: route.number, name: route.name, line: route.marks.line, trips: route.marks.trips, cost: route.marks.cost.estimate, every: route.every }]));
      links.put({ ...before.result, analysis: { id: 'a1', name: 'Main Street study' }, taken: { basis: 'estimate', chosen: false, existing: side('existing'), proposed: side('proposed') } }, link);
    };
    transaction.oncomplete = () => { request.result.close(); new BroadcastChannel('mat3:link').postMessage(link); resolve(); };
  };
}), id);

/** Leaves what the other application's own test has sent (`changes.json`, the same file in both repositories). */
async function send(page: Page, id: string) {
  const file = JSON.parse(readFileSync('tests/fixtures/costing-link/changes.json', 'utf8'));
  const feed = [...storedZip(file.proposed.feed)];
  await page.evaluate(({ link, changes, bytes }) => new Promise<void>((resolve) => {
    const request = indexedDB.open('mat3:link', 1);
    request.onsuccess = () => {
      const transaction = request.result.transaction('changes', 'readwrite');
      transaction.objectStore('changes').put({ ...changes, proposed: { ...changes.proposed, feed: new Uint8Array(bytes).buffer } }, link);
      transaction.oncomplete = () => { request.result.close(); new BroadcastChannel('mat3:link').postMessage(link); resolve(); };
    };
  }), { link: id, changes: file, bytes: feed });
}
const review = (page: Page) => page.getByRole('dialog', { name: 'Update Frequent from analysis tool' });

async function openFromCompare(page: Page): Promise<string> {
  await tab(page, 'Compare').click();
  const opened = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Open in analysis tool' }).click();
  const other = await opened;
  await other.waitForURL('**/transit-analysis-tool/v3/#costing=*');
  return decodeURIComponent(other.url().split('#costing=')[1]);
}

test('the Compare tab opens both sides, and the flag and drawer show the pair from then on', async ({ page }) => {
  await openProject(page);
  await expect(flag(page)).toHaveCount(0);
  await tab(page, 'Compare').click();
  await shot(page, 'link-compare');
  const id = await openFromCompare(page);
  const [[linkId, link]] = await stored(page, 'links');
  expect(linkId).toBe(id);
  expect(link).toMatchObject({ analysis: null, existing: { scenario: { name: 'Today' } }, proposed: { scenario: { name: 'Frequent' } } });
  const [[, published]] = await stored(page, 'published');
  expect(published.existing.gaps).toEqual({ blocks: null, estimate: null });
  expect(published.existing.figures.blocks).not.toBeNull();

  // The other application has brought it in: nothing waits, and what is missing here says so.
  await take(page, id);
  await flag(page).click();
  await expect(drawer(page)).toContainText('Today · Default');
  await expect(rowOf(page, '20 Crosstown')).toContainText('No stop locations');
  await expect(rowOf(page, '10 Main Street').getByLabel('The same')).toHaveCount(3);
  await expect(drawer(page).getByText('Cost from').locator('..')).toContainText('Estimate');
  await shot(page, 'link-drawer');
  await page.keyboard.press('Escape');
  await expect(drawer(page)).toHaveCount(0);
});

test('a change is published once saves are quiet, and the drawer says what waits', async ({ page }) => {
  await openProject(page);
  const id = await openFromCompare(page);
  await take(page, id);
  await flag(page).click();
  const before = (await stored(page, 'published'))[0][1];
  // A name is a saved change like any other.
  await tab(page, 'Route').click();
  await page.getByRole('textbox', { name: 'Route name' }).fill('Main Street local');
  await page.getByRole('textbox', { name: 'Route name' }).blur();
  await expect(rowOf(page, '10 Main Street local')).toContainText('Changed', { timeout: 15_000 });
  const after = (await stored(page, 'published'))[0][1];
  expect(after.existing.routes[0].marks.line).not.toBe(before.existing.routes[0].marks.line);
  expect(after.existing.routes[0].marks.trips).toBe(before.existing.routes[0].marks.trips);
  await shot(page, 'link-drawer-waits');
});

test('the trip profile menu opens that profile alone, and pairs that share it are told apart', async ({ page }) => {
  await openProject(page);
  await openFromCompare(page);
  await tab(page, 'Trips').click();
  await tripProfileSwitcher(page).click();
  const reused = page.context().pages().length;
  await page.getByRole('menuitem', { name: 'Open in analysis tool' }).click();
  await expect.poll(async () => (await stored(page, 'links')).length).toBe(2);
  // The same tab is used again.
  expect(page.context().pages()).toHaveLength(reused);
  await flag(page).click();
  await expect(drawer(page).getByRole('combobox', { name: 'Pair' }).getByRole('option')).toHaveCount(2);
});

test('what was sent waits in the drawer, is gone through, and can be undone', async ({ page }) => {
  await openProject(page);
  const id = await openFromCompare(page);
  await take(page, id);
  await send(page, id);
  // The dot and the row are there without a reload. Nothing has changed yet.
  await page.getByRole('button', { name: 'Analysis link, changes waiting' }).click();
  await expect(rowOf(page, '10 Main Street', 1)).toContainText('Stops moved');
  await expect(rowOf(page, '10 Airport')).toContainText('Not in costing tool');
  await shot(page, 'link-drawer-sent');

  await drawer(page).getByRole('button', { name: 'Update' }).click();
  await expect(review(page).getByRole('row', { name: /Stops added/ })).toContainText('Main & 5th');
  await expect(review(page).getByRole('row', { name: /Timepoint, stays/ })).toContainText('Center');
  await expect(review(page).getByRole('checkbox', { name: 'Stops removed' })).toBeChecked();
  await expect(review(page).getByRole('checkbox', { name: 'Miles changed' })).not.toBeChecked();
  await shot(page, 'link-review');
  await review(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Analysis link, changes waiting' })).toBeVisible();

  await drawer(page).getByRole('button', { name: 'Update' }).click();
  await review(page).getByRole('button', { name: 'Update' }).click();
  await expect(review(page)).toHaveCount(0);
  await expect(flag(page)).toBeVisible();
  await expect(rowOf(page, '10 Airport')).toContainText('New');
  await tab(page, 'Route').click();
  await expect(page.getByRole('button', { name: 'Scenario: Frequent' })).toBeVisible();
  expect(await stored(page, 'changes')).toEqual([]);
  expect((await stored(page, 'links'))[0][1].applied.map((route: { from: string }) => route.from)).toEqual(['copy-10', 'drawn-airport']);

  await page.locator('.notice').getByRole('button', { name: 'Undo' }).click();
  await expect(rowOf(page, '10 Airport')).toHaveCount(0, { timeout: 15_000 });
});

test('the address that comes with what was sent opens the review, once', async ({ page }) => {
  await openProject(page);
  const id = await openFromCompare(page);
  await send(page, id);
  // In the open page, and when the page has just been opened.
  await page.goto(`/#changes=${id}`);
  await expect(review(page)).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
  await page.goto('about:blank');
  await page.goto(`/#changes=${id}`);
  await review(page).getByRole('button', { name: 'Update' }).click();
  await expect(review(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Scenario: Frequent' })).toBeVisible();
  await page.goto(`/#changes=${id}`);
  await expect(page.locator('.notice')).toContainText('No changes from the Transit Analysis Tool');
});

test('a warning in the drawer, and an address from the other application, open the place where it is dealt with', async ({ page }) => {
  await openProject(page);
  await openFromCompare(page);
  await flag(page).click();
  await rowOf(page, '20 Crosstown').getByRole('button', { name: 'No stop locations' }).click();
  await expect(page.getByRole('button', { name: 'Scenario: Frequent' })).toBeVisible();
  await expect(tab(page, 'Route')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('textbox', { name: 'Route name' })).toHaveValue('Crosstown');
  await drawer(page).getByRole('button', { name: 'Not fully blocked' }).click();
  await expect(tab(page, 'Blocking')).toHaveAttribute('aria-current', 'page');

  await page.goto('/#open=costing&project=project&scenario=existing&profile=existing-profile');
  await expect(tab(page, 'Costing')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: 'Scenario: Today' })).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
  // The same when the page has just been opened.
  await page.goto('about:blank');
  await page.goto('/#open=blocking&project=project&scenario=proposed&profile=proposed-profile');
  await expect(tab(page, 'Blocking')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: 'Scenario: Frequent' })).toBeVisible();
  // A trip profile that is gone meanwhile: the scenario opens with one that it has.
  await page.goto('/#open=costing&project=project&scenario=existing&profile=gone');
  await expect(page.getByRole('button', { name: 'Scenario: Today' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Trip profile: Default/ })).toBeVisible();
});
