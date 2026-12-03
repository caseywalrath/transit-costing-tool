// The Runtimes Pattern select is the first control of the Runtimes toolbar and stays inside the Runtimes panel at every width, even
// with a long Pattern name (Decision 0093 item 2). It is drawn with the shared select style (no native appearance), so a browser
// cannot draw the closed control outside its box.
import { expect, test } from '@playwright/test';
import { openGoldenTrips } from './support/tripsWorkspace';
import { openRuntimes, region } from './support/ui';

test('the Runtimes Pattern select stays inside the Runtimes toolbar with a long Pattern name', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openGoldenTrips(page);
  await openRuntimes(page);
  const select = region(page, 'runtimes').getByRole('combobox', { name: 'Pattern' });
  await select.selectOption({ label: 'Southbound: Westminster Station to Englewood' });
  await select.evaluate((element: HTMLSelectElement) => { element.options[element.selectedIndex].textContent += ' via Federal Boulevard and Alameda Avenue'; });
  expect(await select.evaluate((element) => getComputedStyle(element).appearance)).toBe('none');

  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const boxes = await select.evaluate((element) => {
      const box = (target: Element) => { const rect = target.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }; };
      const toolbar = element.closest('.runtimes-toolbar')!;
      const surface = element.closest('.work-surface')!;
      const profileTrigger = toolbar.querySelector('.menu-field .menu-trigger')!;
      return { select: box(element), field: box(element.closest('.context-field')!), toolbar: box(toolbar), surface: box(surface), profile: box(profileTrigger) };
    });
    expect(boxes.select.right, `select right edge inside the toolbar at ${width} px`).toBeLessThanOrEqual(boxes.toolbar.right + 0.5);
    expect(boxes.select.right, `select right edge inside the panel at ${width} px`).toBeLessThanOrEqual(boxes.surface.right + 0.5);
    expect(boxes.select.right, `select inside its field at ${width} px`).toBeLessThanOrEqual(boxes.field.right + 0.5);
    expect(boxes.select.left, `select left edge inside the panel at ${width} px`).toBeGreaterThanOrEqual(boxes.surface.left);
    expect(boxes.select.left, `select is the first control at ${width} px`).toBeLessThanOrEqual(boxes.profile.left + 0.5);
    expect(boxes.select.bottom, `select inside the toolbar height at ${width} px`).toBeLessThanOrEqual(boxes.toolbar.bottom + 0.5);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no horizontal page scroll at ${width} px`).toBe(true);
  }
});
