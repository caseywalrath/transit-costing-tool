import { expect, test } from '@playwright/test';
import { createRouteWithPattern, createShiftReadySchedule } from './support/tripsWorkspace';
import { chooseTripProfile, scopeField, tripProfileSwitcher } from './support/ui';

test.setTimeout(60_000);

test('places Trip profile selection and lifecycle actions in the Trips header menu', async ({ page }) => {
  await createRouteWithPattern(page, 'Trip profile verification');
  await page.getByRole('button', { name: 'Trips', exact: true }).click();

  const tripsSection = page.locator('[aria-label="Trips section"]');
  const profileButton = page.getByRole('region', { name: 'Scope', exact: true }).getByRole('button', { name: /^Trip profile: / });
  await expect(scopeField(page, 'Trip profile')).toHaveCount(0);
  await expect(page.locator('.trip-profile-context')).toHaveCount(0);
  const [profileControlsBox, scheduleTableBox] = await Promise.all([
    profileButton.boundingBox(),
    page.locator('.schedule-table').boundingBox(),
  ]);
  expect(profileControlsBox).not.toBeNull();
  expect(scheduleTableBox).not.toBeNull();
  expect(scheduleTableBox!.y).toBeGreaterThanOrEqual(profileControlsBox!.y + profileControlsBox!.height);
  await expect(profileButton).toBeVisible();
  await profileButton.focus();
  await profileButton.press('ArrowDown');
  await expect(profileButton).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('menu', { name: 'Trip profile' })).toBeVisible();
  await profileButton.press('Escape');
  await expect(profileButton).toHaveAttribute('aria-expanded', 'false');
  await profileButton.click();
  const menu = page.getByRole('menu', { name: 'Trip profile' });
  // Decision 0093 item 3: count the checked profile within the Profiles group, not the checked sort item.
  await expect(menu.locator('.action-menu-group', { has: page.locator('.action-menu-label', { hasText: 'Profiles' }) }).getByRole('menuitemradio', { checked: true })).toHaveCount(1);
  await menu.getByRole('menuitem', { name: 'Copy profile…' }).click();
  await expect(page.getByRole('heading', { name: 'Copy trip profile' })).toBeVisible();
  await page.locator('#dialog-name').fill('Alternative');
  await page.getByRole('button', { name: 'Copy', exact: true }).last().click();
  await expect(profileButton).toContainText('Alternative');

  await profileButton.click();
  await page.getByRole('menu', { name: 'Trip profile' }).getByRole('menuitem', { name: 'Delete profile…' }).click();
  await expect(page.getByRole('heading', { name: 'Delete trip profile?' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Delete trip profile?' })).toHaveCount(0);
});

test('creates an empty Trip profile from the Trips header menu and leaves the Default profile unchanged (Decision 0093 item 6)', async ({ page }) => {
  await createShiftReadySchedule(page, '06:30');
  const scheduleRows = page.locator('.schedule-table tbody tr');
  await expect(scheduleRows).toHaveCount(4);

  await tripProfileSwitcher(page).click();
  await page.getByRole('menu', { name: 'Trip profile' }).getByRole('menuitem', { name: 'New trip profile…' }).click();
  await expect(page.getByRole('heading', { name: 'New trip profile' })).toBeVisible();
  await page.locator('#dialog-name').fill('Alternative');
  await page.getByRole('button', { name: 'Create', exact: true }).last().click();
  await expect(tripProfileSwitcher(page)).toHaveAccessibleName('Trip profile: Alternative');
  await expect(page.locator('.schedule-table tbody tr[data-trip-id]')).toHaveCount(0);
  await expect(page.locator('.schedule-table tbody td.table-empty')).toHaveText('Use Build trips or Add trip to begin this schedule.');

  await chooseTripProfile(page, 'Default');
  await expect(scheduleRows).toHaveCount(4);

  await tripProfileSwitcher(page).click();
  await page.getByRole('menu', { name: 'Trip profile' }).getByRole('menuitem', { name: 'New trip profile…' }).click();
  await page.locator('#dialog-name').fill('default');
  await page.getByRole('button', { name: 'Create', exact: true }).last().click();
  await expect(page.getByText('A Trip profile with this name already exists.')).toBeVisible();
  await expect(tripProfileSwitcher(page)).toHaveAccessibleName('Trip profile: Default');
});
