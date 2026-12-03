// Test seams for the interface revision (plan UR-0). Specs reach scope selectors, panels, and menu commands through these helpers, so a
// package that moves a control changes this file and not every spec. Later packages change only the maps below.
import { expect, type Locator, type Page } from '@playwright/test';

/** The scope selectors. The names are the revised ones (T1-A); `todayLabel` is the label the control carries now. */
export type ScopeFieldName = 'Route' | 'Day' | 'Direction' | 'Trip profile' | 'Cost basis' | 'View year';

const scopeFieldToday: Record<ScopeFieldName, string> = {
  Route: 'Route',
  Day: 'Day',
  Direction: 'Direction',
  'Trip profile': 'Trip profile',
  'Cost basis': 'Cost basis',
  'View year': 'View year',
};

/** Returns the scope selector with this label. The selectors sit in row 2 of the header (the scope bar). */
export const scopeField = (page: Page, label: ScopeFieldName): Locator => page.getByRole('region', { name: 'Scope', exact: true }).getByLabel(scopeFieldToday[label], { exact: true });

/** A Day or Direction choice: by full name, by position, or by record id. */
export type ScopeChoice = { label?: string; index?: number; value?: string };
type ToggleScope = Extract<ScopeFieldName, 'Day' | 'Direction'>;
const isSelect = (field: Locator) => field.evaluate((element) => element.tagName === 'SELECT');

/** Chooses a Day or Direction. At desktop widths the control is a radio group (Decision 0059); in the narrow layout it is a select. */
export async function chooseScope(page: Page, label: ToggleScope, choice: ScopeChoice) {
  const field = scopeField(page, label);
  if (await isSelect(field)) {
    await field.selectOption(choice.label !== undefined ? { label: choice.label } : choice.index !== undefined ? { index: choice.index } : { value: choice.value! });
    return;
  }
  const radios = field.getByRole('radio');
  const target = choice.label !== undefined ? field.getByRole('radio', { name: choice.label, exact: true }) : choice.index !== undefined ? radios.nth(choice.index) : field.locator(`[role="radio"][data-value="${choice.value}"]`);
  await target.click();
}

/**
 * Chooses a Cost basis (Decision 0081, D5): Blocked costs the working Blocking scenario named `name`; Estimated costs the working Trip
 * profile named `name`. The kind is the Cost basis radio group; the name is chosen in the breadcrumb.
 */
export async function chooseCostBasis(page: Page, group: 'Blocked hours' | 'Estimated from running time', name: string) {
  const kind = group === 'Blocked hours' ? 'Blocked' : 'Estimated';
  // A Trip profile without a Blocking scenario shows Estimated whatever kind is stored, so the Trip profile is chosen first.
  if (kind === 'Estimated' && (await tripProfileSwitcher(page).getAttribute('aria-label')) !== `Trip profile: ${name}`) await chooseTripProfile(page, name);
  // Costing draws its scope controls into the header after it loads, so a click can land on a control that is drawn again; retry until checked.
  const radio = scopeField(page, 'Cost basis').getByRole('radio', { name: kind, exact: true });
  await expect(async () => { if (await radio.getAttribute('aria-checked', { timeout: 3000 }) !== 'true') await radio.click({ timeout: 3000 }); await expect(radio).toHaveAttribute('aria-checked', 'true', { timeout: 2000 }); }).toPass({ timeout: 30000 });
  if (kind === 'Estimated') { if ((await tripProfileSwitcher(page).getAttribute('aria-label')) !== `Trip profile: ${name}`) await chooseTripProfile(page, name); return; }
  if ((await blockingScenarioMenu(page).getAttribute('aria-label')) !== `Blocking scenario: ${name}`) await chooseBlockingScenario(page, name);
}

/** The working cost basis as "Blocked: <blocking scenario>" or "Estimated: <trip profile>". */
export async function costBasisText(page: Page): Promise<string> {
  const kind = await scopeField(page, 'Cost basis').locator('[role="radio"][aria-checked="true"]').textContent();
  const name = kind === 'Blocked' ? await selectedBlockingScenarioName(page) : ((await tripProfileSwitcher(page).getAttribute('aria-label')) ?? '').replace(/^Trip profile: /, '');
  return `${kind}: ${name}`;
}

/** The record id of the chosen Day or Direction. */
export const scopeValue = (page: Page, label: ToggleScope): Promise<string> => scopeField(page, label).evaluate((element) => element instanceof HTMLSelectElement ? element.value : element.querySelector('[role="radio"][aria-checked="true"]')?.getAttribute('data-value') ?? '');

/** The full name of the chosen Day or Direction. */
export const scopeText = (page: Page, label: ToggleScope): Promise<string> => scopeField(page, label).evaluate((element) => {
  if (element instanceof HTMLSelectElement) return element.selectedOptions[0]?.textContent ?? '';
  const checked = element.querySelector('[role="radio"][aria-checked="true"]');
  return checked?.getAttribute('aria-label') ?? checked?.textContent ?? '';
});

/** The Project and Scenario switchers in the header: the menu buttons whose names are "Project: <name>" and "Scenario: <name>". */
export const projectSwitcher = (page: Page): Locator => page.getByRole('button', { name: /^Project: / });
export const scenarioSwitcher = (page: Page): Locator => page.getByRole('button', { name: /^Scenario: / });

/** Chooses a project or scenario from its switcher menu. */
export async function chooseProject(page: Page, name: string) {
  await projectSwitcher(page).click();
  await page.getByRole('menu', { name: 'Project actions', exact: true }).getByRole('menuitemradio', { name, exact: true }).click();
}
export async function chooseScenario(page: Page, name: string) {
  await scenarioSwitcher(page).click();
  await page.getByRole('menu', { name: 'Scenario actions', exact: true }).getByRole('menuitemradio', { name, exact: true }).click();
}

export type RegionId = 'blockingSummary' | 'unassignedTrips' | 'currentBlock' | 'runtimes' | 'trips' | 'blockingControls' | 'routeControls' | 'costingControls';

const regionToday: Record<RegionId, string> = {
  blockingSummary: 'Blocking summary',
  unassignedTrips: 'Unassigned trips',
  currentBlock: 'Current block',
  runtimes: 'Runtimes section',
  trips: 'Trips section',
  blockingControls: 'Scope',
  routeControls: 'Scope',
  costingControls: 'Scope',
};

/** The Blocking scenario level of the scope bar's breadcrumb (Decision 0081, D6). Its name is "Blocking scenario: <name>". */
export const blockingScenarioMenu = (page: Page): Locator => page.getByRole('region', { name: 'Scope', exact: true }).getByRole('button', { name: /^Blocking scenario: / });
/** The Trip profile level of the scope bar's breadcrumb (Decision 0081, D6). Its menu is named "Trip profile". */
export const tripProfileSwitcher = (page: Page): Locator => page.getByRole('region', { name: 'Scope', exact: true }).getByRole('button', { name: /^Trip profile: / });
/** Chooses the working Trip profile from the breadcrumb. */
export async function chooseTripProfile(page: Page, name: string) {
  await openMenu(page, tripProfileSwitcher(page), 'Trip profile');
  await page.getByRole('menu', { name: 'Trip profile', exact: true }).getByRole('menuitemradio', { name, exact: true }).click();
  await expect(tripProfileSwitcher(page)).toHaveAccessibleName(`Trip profile: ${name}`);
}

/** The selected Blocking Scenario's name, read from the field menu trigger; '' when none is selected. */
export async function selectedBlockingScenarioName(page: Page): Promise<string> {
  const name = (await blockingScenarioMenu(page).getAttribute('aria-label')) ?? '';
  return name === 'Blocking scenario: none selected' ? '' : name.replace(/^Blocking scenario: /, '');
}

/** Waits until a Blocking Scenario is selected (the old `toHaveValue(/.+/)` on the scope-bar select). */
export async function expectBlockingScenarioSelected(page: Page) {
  await expect(blockingScenarioMenu(page)).toHaveAccessibleName(/^Blocking scenario: (?!none selected$).+/);
}

/** Chooses a Blocking Scenario by name from the field menu. */
export async function chooseBlockingScenario(page: Page, name: string) {
  await openMenu(page, blockingScenarioMenu(page), 'Blocking scenario');
  await page.getByRole('menu', { name: 'Blocking scenario', exact: true }).getByRole('menuitemradio', { name, exact: true }).click();
  await expect(blockingScenarioMenu(page)).toHaveAccessibleName(`Blocking scenario: ${name}`);
}

/** The names of the listed Blocking Scenarios. Opens the menu, reads it, and closes it with Escape. */
export async function blockingScenarioNames(page: Page): Promise<string[]> {
  await openMenu(page, blockingScenarioMenu(page), 'Blocking scenario');
  const names = await page.getByRole('menu', { name: 'Blocking scenario', exact: true }).getByRole('menuitemradio').allTextContents();
  await page.keyboard.press('Escape');
  // Decision 0093 item 3: the menu starts with a "Sort by" group of two radio items, which are not Blocking scenarios.
  return names.map((name) => name.trim()).filter((name) => name.replace(/^✓/, '').trim() !== 'Name' && name.replace(/^✓/, '').trim() !== 'Recently used');
}

/** The Shift controls (UR-15: a mode of the Trips selection bar, `role="toolbar"`). Only the live copy is visible, so this finds one. */
export const shiftBar = (page: Page): Locator => page.getByRole('toolbar', { name: 'Shift selected trips', exact: true });

/** Returns the panel with this id. */
export const region = (page: Page, id: RegionId): Locator => page.locator(`[aria-label="${regionToday[id]}"]`);

/**
 * Opens the Runtimes section on the Trips tab (R-A). It is collapsed by default, and every spec that edits or reads the Runtime editor,
 * profile, or actions calls this first. Does nothing when the section is already open.
 */
export async function openRuntimes(page: Page) {
  const toggle = region(page, 'runtimes').getByRole('button', { name: 'Runtimes', exact: true });
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

/**
 * A cell of the Runtimes grid (UR-7), named as its editing field is: "Time band 1 start", "Time band 1 end", "Time band 2 segment 3".
 * At rest the cell shows its value as text; use `toHaveText` where specs used `toHaveValue` on the old inputs.
 */
export const runtimeCell = (scope: Page | Locator, name: string) => scope.locator(`[role="gridcell"][data-cell="${name}"]`);

/** A cell of the Nodes grid or the Pattern points grid (UR-7b), by its `data-cell` name, for example "Node name" or "Point 2 segment miles". */
export const gridCell = (scope: Page | Locator, name: string) => scope.locator(`[role="gridcell"][data-cell="${name}"]`);

/** Edits any grid cell (a locator for the cell): double-click opens its field, `text` replaces the value, and `key` commits. */
export async function editGridCell(cell: Locator, text: string, key: 'Tab' | 'Enter' = 'Tab') {
  await cell.dblclick();
  const field = cell.locator('input');
  await field.fill(text);
  await field.press(key);
}

/** Edits a Runtimes grid cell: double-click opens its field, the text is typed, and `key` commits (Tab moves right, Enter moves down). */
export async function editRuntimeCell(scope: Page | Locator, name: string, text: string, key: 'Tab' | 'Enter' = 'Tab') {
  await runtimeCell(scope, name).dblclick();
  const field = scope.getByRole('textbox', { name, exact: true });
  await field.fill(text);
  await field.press(key);
}

type Command = {
  /** The accessible name of the menu trigger, which is also the menu's name. */
  menu: string;
  /** The trigger's accessible name when it differs from the menu's: the header switchers read "Project: <name>". */
  trigger?: RegExp;
  /** The trigger is the panel's field menu (`.menu-field`), whose name is the chosen item's: Current block (Decision 0082 item 5). */
  field?: true;
  /** The panel that holds the trigger. Omitted when the trigger is unique on the page. */
  within?: RegionId;
  item: string;
  role?: 'menuitem' | 'menuitemradio' | 'menuitemcheckbox';
};

/** Commands that are a plain button, not a menu item. `within` is the panel that holds the button. */
const buttonCommands = {
  // UR-6c: Build trips and Add trip are header buttons; the commands that need a selection are buttons in the selection bar.
  'trips.build': { name: 'Build trips…', within: 'trips' },
  'trips.add': { name: 'Add trip', within: 'trips' },
  'trips.shift': { name: 'Shift…', within: 'selectionBar' },
  // Decision 0046: always present while trips are selected, and disabled until a selected Trip has changed runtimes.
  'trips.regenerate': { name: 'Regenerate…', within: 'selectionBar' },
  'trips.changePattern': { name: 'Change pattern…', within: 'selectionBar' },
  'trips.assignBlock': { name: 'Assign block…', within: 'selectionBar' },
  'trips.unassignBlock': { name: 'Unassign…', within: 'selectionBar' },
  'trips.delete': { name: 'Delete…', within: 'selectionBar' },
  'runtime.addBand': { name: 'Add time band', within: 'runtimes' },
  // UR-6d: New block and the unassigned filters are visible buttons; the selected-trip commands are in the block's selection bar.
  'block.new': { name: 'New block', within: 'currentBlock' },
  'block.addPullOut': { name: '+ Add pull-out', within: 'currentBlock' },
  'block.addPullIn': { name: '+ Add pull-in', within: 'currentBlock' },
  'unassigned.clearFilters': { name: 'Clear filters', within: 'unassignedTrips' },
  'block.removeTrips': { name: 'Remove from block…', within: 'blockSelectionBar' },
  'block.reassignTrips': { name: 'Move to block…', within: 'blockSelectionBar' },
  'unassigned.assignSelected': { name: /^Assign to Block /, within: 'unassignedSelectionBar' },
} satisfies Record<string, { name: string | RegExp; within?: RegionId | 'selectionBar' | 'blockSelectionBar' | 'unassignedSelectionBar' }>;

/** How each menu command is run today. Section 7, UR-0 of `docs/implementation/ui-revision-plan.md` lists the ids. */
const commands = {
  // Decision 0054: the Costing scope bar has an Actions menu.
  'costing.exportCsv': { menu: 'Costing actions', item: 'Export costing CSV' },
  'costing.viewSummary': { menu: 'Costing actions', item: 'View cost summary…' },
  // A separate item, listed only while the newest trip change in view can be restored (Decision 0081 item 12). Its name is "Undo regenerated N trips".
  'trips.undoRegeneration': { menu: 'Trip actions', within: 'trips', item: 'Undo regenerated' },
  'trips.copyDay': { menu: 'Trip actions', within: 'trips', item: 'Copy trips from another day…' },
  'trips.exportCsv': { menu: 'Trip actions', within: 'trips', item: 'Export trips CSV' },
  'trips.toggleHeadways': { menu: 'View', within: 'trips', item: 'Show headways', role: 'menuitemcheckbox' },
  'trips.toggleBands': { menu: 'View', within: 'trips', item: 'Show runtime bands', role: 'menuitemcheckbox' },
  'trips.toggleRounding': { menu: 'View', within: 'trips', item: 'Round displayed times', role: 'menuitemcheckbox' },
  'runtime.copyDay': { menu: 'Runtime actions', within: 'runtimes', item: 'Copy runtimes from another day…' },
  'runtime.exportCsv': { menu: 'Runtime actions', within: 'runtimes', item: 'Export profile CSV' },
  'runtime.method.singleBand': { menu: 'Runtime actions', within: 'runtimes', item: 'Single band for trip', role: 'menuitemradio' },
  'runtime.method.segmentStart': { menu: 'Runtime actions', within: 'runtimes', item: 'Band at segment start', role: 'menuitemradio' },
  'project.new': { menu: 'Project actions', trigger: /^Project: /, item: 'New project…' },
  'project.newFromGtfs': { menu: 'Project actions', trigger: /^Project: /, item: 'New project from GTFS feed…' },
  'project.rename': { menu: 'Project actions', trigger: /^Project: /, item: 'Rename project…' },
  'project.delete': { menu: 'Project actions', trigger: /^Project: /, item: 'Delete project…' },
  'project.backup': { menu: 'Project actions', trigger: /^Project: /, item: 'Back up project (JSON)' },
  'project.restore': { menu: 'Project actions', trigger: /^Project: /, item: 'Restore project from backup…' },
  'scenario.new': { menu: 'Scenario actions', trigger: /^Scenario: /, item: 'New scenario…' },
  'scenario.newFromGtfs': { menu: 'Scenario actions', trigger: /^Scenario: /, item: 'New scenario from GTFS feed…' },
  'scenario.rename': { menu: 'Scenario actions', trigger: /^Scenario: /, item: 'Rename scenario…' },
  'scenario.duplicate': { menu: 'Scenario actions', trigger: /^Scenario: /, item: 'Duplicate scenario…' },
  'scenario.delete': { menu: 'Scenario actions', trigger: /^Scenario: /, item: 'Delete scenario…' },
  'pattern.duplicate': { menu: 'Pattern actions', item: 'Duplicate pattern' },
  'pattern.delete': { menu: 'Pattern actions', item: 'Delete pattern…' },
  // Decision 0082 item 4: the Route switcher holds the Route commands, on the Route tab only.
  'route.new': { menu: 'Route', trigger: /^Route: /, item: 'New route' },
  'route.addFromGtfs': { menu: 'Route', trigger: /^Route: /, item: 'Add routes from GTFS feed…' },
  'route.rename': { menu: 'Route', trigger: /^Route: /, item: 'Rename route' },
  'route.duplicate': { menu: 'Route', trigger: /^Route: /, item: 'Duplicate route' },
  'route.exportCsv': { menu: 'Route', trigger: /^Route: /, item: 'Export route CSV (ZIP)' },
  'route.delete': { menu: 'Route', trigger: /^Route: /, item: 'Delete route…' },
  // Decision 0076: the Blocking scenario field menu in the Blocking summary header ("Blocking scenario: <name>").
  'blockingScenario.new': { menu: 'Blocking scenario', trigger: /^Blocking scenario: /, within: 'blockingControls', item: 'New blocking scenario…' },
  'blockingScenario.autoBlocking': { menu: 'Blocking scenario', trigger: /^Blocking scenario: /, within: 'blockingControls', item: 'Auto-blocking…' },
  'blockingScenario.rename': { menu: 'Blocking scenario', trigger: /^Blocking scenario: /, within: 'blockingControls', item: 'Rename blocking scenario…' },
  'blockingScenario.duplicate': { menu: 'Blocking scenario', trigger: /^Blocking scenario: /, within: 'blockingControls', item: 'Duplicate blocking scenario…' },
  'blockingScenario.delete': { menu: 'Blocking scenario', trigger: /^Blocking scenario: /, within: 'blockingControls', item: 'Delete blocking scenario…' },
  'blockingScenario.exportCsv': { menu: 'Blocking scenario', trigger: /^Blocking scenario: /, within: 'blockingControls', item: 'Export blocking CSV (ZIP)' },
  // Decision 0076 item 10: the same lifecycle items on the Trips Blocking scenario field menu (no `within`: the trigger is unique on the Trips tab).
  'tripsBlockingScenario.new': { menu: 'Blocking scenario', trigger: /^Blocking scenario: /, item: 'New blocking scenario…' },
  'tripsBlockingScenario.duplicate': { menu: 'Blocking scenario', trigger: /^Blocking scenario: /, item: 'Duplicate blocking scenario…' },
  'tripsBlockingScenario.rename': { menu: 'Blocking scenario', trigger: /^Blocking scenario: /, item: 'Rename blocking scenario…' },
  'tripsBlockingScenario.delete': { menu: 'Blocking scenario', trigger: /^Blocking scenario: /, item: 'Delete blocking scenario…' },
  'blocks.copyDay': { menu: 'Blocks actions', within: 'blockingSummary', item: 'Copy blocks from another day…' },
  'block.rename': { menu: 'Current block', field: true, within: 'currentBlock', item: 'Rename block…' },
  'block.notes': { menu: 'Current block', field: true, within: 'currentBlock', item: 'Edit notes…' },
  'block.delete': { menu: 'Current block', field: true, within: 'currentBlock', item: 'Delete block…' },
  'unassigned.minimumLayover': { menu: 'Unassigned trip actions', within: 'unassignedTrips', item: 'Minimum layover…' },
  'unassigned.autoBlock': { menu: 'Unassigned trip actions', within: 'unassignedTrips', item: 'Auto-block unassigned trips…' },
} satisfies Record<string, Command>;

export type CommandId = keyof typeof commands | keyof typeof buttonCommands;

/** Opens a menu and waits until it is open. Many menu triggers are disabled while the screen is busy (Blocking disables its menus during
 * the compatibility review). Playwright checks that the trigger is enabled and then clicks, so a review that starts between the two
 * leaves the click on a disabled button: nothing opens, and a later wait for the menu item runs to the test timeout. Clicking again
 * until the menu is visible fixes that. A trigger that is already open is not clicked again, since a second click would close it. */
export async function openMenu(page: Page, trigger: Locator, menuName: string) {
  const menu = page.getByRole('menu', { name: menuName, exact: true });
  await expect(async () => {
    if (await trigger.getAttribute('aria-expanded', { timeout: 3000 }) !== 'true') await trigger.click({ timeout: 3000 });
    await expect(menu).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 40000 });
}

/** Opens the command's menu and chooses its item. Item names match exactly, except the Undo item, whose name ends in "(N trips)". */
export async function runCommand(page: Page, id: CommandId) {
  if (id in buttonCommands) {
    const button: { name: string | RegExp; within?: RegionId | 'selectionBar' | 'blockSelectionBar' | 'unassignedSelectionBar' } = buttonCommands[id as keyof typeof buttonCommands];
    // The Trips selection bar is above the table, or pinned above the table headings (outside the Trips section) while the page is scrolled.
    const toolbars = { selectionBar: 'Selected trips', blockSelectionBar: 'Selected block trips', unassignedSelectionBar: 'Selected unassigned trips' } as const;
    const scope = button.within && button.within in toolbars ? page.getByRole('toolbar', { name: toolbars[button.within as keyof typeof toolbars] }) : button.within ? region(page, button.within as RegionId) : page;
    const target = scope.getByRole('button', typeof button.name === 'string' ? { name: button.name, exact: true } : { name: button.name });
    // Selecting a Trip can swap the bar above the table for the pinned one a moment later. A click that started on the first copy waits on
    // it for the whole timeout once it is hidden, because Playwright keeps the element it found. Looking the button up again fixes that.
    if (button.within === 'selectionBar') await expect(async () => { await target.click({ timeout: 3000 }); }).toPass({ timeout: 40000 });
    else await target.click();
    return;
  }
  const command: Command = commands[id as keyof typeof commands];
  const scope = command.within ? region(page, command.within) : page;
  const trigger = 'field' in command ? scope.locator('.menu-field').getByRole('button').first() : scope.getByRole('button', 'trigger' in command && command.trigger ? { name: command.trigger } : { name: command.menu, exact: true });
  await openMenu(page, trigger, command.menu);
  await page.getByRole('menu', { name: command.menu, exact: true }).getByRole(command.role ?? 'menuitem', { name: command.item, exact: id !== 'trips.undoRegeneration' }).click();
}
