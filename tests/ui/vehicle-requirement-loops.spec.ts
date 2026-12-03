// Decision 0093 item 5.6: a Route whose directions are separate loops shows a total row and one row per cycle in Vehicle requirement.
// Fixture: Westracks, Clockwise Trips every 30 minutes and Counter-clockwise every 20, 30 minutes each, All days layover 20%.
import { expect, test, type Page } from '@playwright/test';
import { seedLoopCostingFixture } from './support/costingFixture';
import { gridCell } from './support/ui';

test.setTimeout(120_000);

async function open(page: Page) {
  await seedLoopCostingFixture(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.reload();
  await page.getByRole('button', { name: 'Costing', exact: true }).click();
  const calculator = page.getByRole('region', { name: 'Vehicle requirement' });
  await calculator.getByRole('button', { name: 'Vehicle requirement' }).click();
  await expect(calculator.locator('table')).toBeVisible();
  return calculator;
}

test('a Route of two loops shows a total row and a row per cycle, and Use writes the one layover %', async ({ page }) => {
  const calculator = await open(page);
  const weekday = calculator.locator('tbody tr').filter({ hasText: /^Weekday|^Clockwise|^Counter-clockwise/ });
  await expect(calculator.locator('tbody tr')).toHaveCount(3);
  await expect(calculator.locator('tbody tr.cycle-row--cycle')).toHaveCount(2);
  await expect(calculator.locator('tbody tr.cycle-row--cycle th')).toHaveText(['Clockwise', 'Counter-clockwise']);
  await expect(weekday.first().locator('th')).toHaveText('Weekday');

  // Vehicles mode: 30 ÷ 0.8 ÷ 30 = 1.25 and 30 ÷ 0.8 ÷ 20 = 1.875, together 3.125.
  await expect(calculator.locator('output[aria-label="Weekday Westracks Clockwise vehicles"]')).toHaveText('1.25');
  await expect(calculator.locator('output[aria-label="Weekday Westracks Counter-clockwise vehicles"]')).toHaveText('1.88');
  await expect(calculator.locator('output[aria-label="Weekday vehicles"]')).toHaveText('3.13');
  await expect(calculator.getByRole('textbox', { name: 'Weekday Westracks Clockwise headway minutes' })).toHaveValue('30.0');
  await expect(calculator.getByRole('textbox', { name: 'Weekday Westracks Counter-clockwise headway minutes' })).toHaveValue('20.0');
  await expect(calculator.getByRole('textbox', { name: 'Weekday layover percent' })).toHaveValue('20');

  // Whole vehicles: 2 and 2, together 4, and the shared layover becomes 1 − 60 ÷ 100 = 40%.
  await calculator.getByRole('checkbox', { name: 'Whole vehicles' }).check();
  await expect(calculator.locator('output[aria-label="Weekday Westracks Clockwise vehicles"]')).toHaveText('2');
  await expect(calculator.locator('output[aria-label="Weekday Westracks Counter-clockwise vehicles"]')).toHaveText('2');
  await expect(calculator.locator('output[aria-label="Weekday vehicles"]')).toHaveText('4');
  await expect(calculator.locator('output[aria-label="Weekday layover percent"]')).toHaveText('40.00');

  // Use writes the one layover % into the Weekday cell of the Estimate factors grid.
  await calculator.getByRole('button', { name: 'Use 40.00% layover for Weekday' }).click();
  const grid = page.getByRole('region', { name: 'Estimate factors' }).getByRole('grid', { name: 'Estimate factors' });
  await expect(gridCell(grid, 'Weekday layover percent')).toHaveText('40');
});
