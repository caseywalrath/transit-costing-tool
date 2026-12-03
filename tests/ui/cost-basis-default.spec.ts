import { expect, test, type Page } from '@playwright/test';
import { seedCostingFixture } from './support/costingFixture';
import { chooseCostBasis, scopeField } from './support/ui';

// Decision 0093 item 1: Costing opens on the basis that the Blocking scenario's completeness and the planner's explicit choice give.
// The fixture's Blocking scenario "Weekday plan" (id `bs`) has one unassigned Trip (`t2`), so it is incomplete until that Trip is in a Block.

async function openCosting(page: Page) {
  await page.getByRole('button', { name: 'Costing', exact: true }).click();
}

async function expectBasis(page: Page, kind: 'Blocked' | 'Estimated') {
  await expect(scopeField(page, 'Cost basis').getByRole('radio', { name: kind, exact: true })).toHaveAttribute('aria-checked', 'true');
}

test('the fixture opens on Estimated, because its Blocking scenario has an unassigned Trip', async ({ page }) => {
  await seedCostingFixture(page);
  await page.reload();
  await openCosting(page);

  await expectBasis(page, 'Estimated');
});

test('after Blocked is chosen and the page reloads, Costing opens on Blocked', async ({ page }) => {
  await seedCostingFixture(page);
  await page.reload();
  await openCosting(page);
  await chooseCostBasis(page, 'Blocked hours', 'Weekday plan');

  await page.reload();
  await openCosting(page);
  await expectBasis(page, 'Blocked');
});

test('with no remembered choice, assigning the unassigned Trip makes the Blocking scenario complete, and Costing opens on Blocked', async ({ page }) => {
  await seedCostingFixture(page);
  await page.reload();
  await openCosting(page);
  await expectBasis(page, 'Estimated');

  // The assignment is seeded as a Block that holds `t2`, written the same way the fixture writes its Blocks. No choice is remembered.
  await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('transit-costing-tool');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const now = '2026-09-23T12:00:00.000Z';
    const transaction = database.transaction(['blocks'], 'readwrite');
    transaction.objectStore('blocks').put({
      id: 'b2', scenarioId: 's', blockingScenarioId: 'bs', serviceDayId: 'wd', label: 'Block 102',
      activities: [
        { id: 'po2', type: 'pullOut', sequence: 0, minutesBeforeFirstTrip: 10, toNodeId: 'n1', miles: 1 },
        { id: 'ra2', type: 'revenueTrip', sequence: 1, tripId: 't2' },
        { id: 'pi2', type: 'pullIn', sequence: 2, minutesAfterLastTrip: 10, fromNodeId: 'n2', miles: 1 },
      ],
      createdAt: now,
      updatedAt: now,
    });
    await new Promise<void>((resolve, reject) => { transaction.oncomplete = () => resolve(); transaction.onerror = () => reject(transaction.error); });
    database.close();
  });

  await page.reload();
  await openCosting(page);
  await expectBasis(page, 'Blocked');
});

test('a stored plain blocked value reads as no choice, so an incomplete Blocking scenario opens on Estimated', async ({ page }) => {
  await seedCostingFixture(page);
  await page.evaluate(() => localStorage.setItem('transit-costing-tool.costing-basis.v1', JSON.stringify({ s: 'blocked' })));
  await page.reload();
  await openCosting(page);

  await expectBasis(page, 'Estimated');
});
