import type { Locator, Page } from '@playwright/test';

import { newApiContext, registerThroughApi } from '../support/auth-api.js';
import type { StorageState } from '../support/auth-api.js';
import { expect, test } from '../support/fixtures.js';
import { collectPageErrors } from '../support/page-errors.js';
import { createProjectThroughApi } from '../support/projects-api.js';
import type { CreatedProject } from '../support/projects-api.js';
import { createTicketThroughApi } from '../support/tickets-api.js';

// BRD-4: the board's quick filters ("Only my tickets", type, priority), each alone and combined,
// kept in the URL, and "Clear filters". Each test registers its own owner and project (parallel
// logins of one seed account can hit the login rate limit). The four tickets are picked so every
// filter alone matches a different pair, and all three together match only the first one.

/** The logged-in user's id, for assigning tickets to them (TKT-5). */
async function userIdOf(session: StorageState): Promise<string> {
  const api = await newApiContext(session);
  try {
    const response = await api.get('/api/auth/me');
    expect(response.status()).toBe(200);
    const me = (await response.json()) as { id: string };

    return me.id;
  } finally {
    await api.dispose();
  }
}

function toDo(page: Page): Locator {
  return page.getByRole('region', { name: /^To Do/ });
}

/** To Do shows exactly these cards, in rank order. */
async function expectToDoCards(page: Page, titles: string[]): Promise<void> {
  const cards = toDo(page).getByRole('listitem');
  await expect(cards).toHaveCount(titles.length);
  await expect(cards).toContainText(titles);
}

/** Picks a choice in the Type or Priority filter menu; `button` is the menu button's name now. */
async function pickFilter(page: Page, button: string, choice: string): Promise<void> {
  await page.getByRole('button', { name: button, exact: true }).click();
  await page.getByRole('menuitemradio', { name: choice, exact: true }).click();
}

test.describe('Board quick filters (BRD-4)', () => {
  let ownerSession: StorageState;
  let project: CreatedProject;

  test.beforeEach(async ({ context }) => {
    ({ session: ownerSession } = await registerThroughApi());
    project = await createProjectThroughApi(ownerSession);
    const ownerId = await userIdOf(ownerSession);
    // Created one at a time, so the keys are KEY-1 ... KEY-4 in this order.
    for (const ticket of [
      { title: 'My high bug', type: 'BUG', priority: 'HIGH', assigneeId: ownerId },
      { title: 'My low task', type: 'TASK', priority: 'LOW', assigneeId: ownerId },
      { title: 'Open medium bug', type: 'BUG', priority: 'MEDIUM' },
      { title: 'Open high story', type: 'STORY', priority: 'HIGH' },
    ] as const) {
      await createTicketThroughApi(ownerSession, project.key, ticket);
    }
    await context.addCookies(ownerSession.cookies);
  });

  test('BRD-4: each filter alone and all combined narrow the board, survive a reload, and Clear filters shows everything', async ({
    page,
  }) => {
    const consoleErrors = collectPageErrors(page);

    await page.goto(`/projects/${project.key}/board`);
    await expect(toDo(page)).toHaveAccessibleName('To Do 4 tickets');

    // "Only my tickets" alone.
    await page.getByRole('checkbox', { name: 'Only my tickets' }).check();
    await expect(toDo(page)).toHaveAccessibleName('To Do 2 tickets');
    await expectToDoCards(page, ['My high bug', 'My low task']);
    await expect(page).toHaveURL(/\?assignee=me$/);
    await page.getByRole('checkbox', { name: 'Only my tickets' }).uncheck();

    // Type alone.
    await pickFilter(page, 'Type', 'Bug');
    await expect(page.getByRole('button', { name: 'Type: Bug' })).toBeVisible();
    await expect(toDo(page)).toHaveAccessibleName('To Do 2 tickets');
    await expectToDoCards(page, ['My high bug', 'Open medium bug']);
    await pickFilter(page, 'Type: Bug', 'All types');

    // Priority alone.
    await pickFilter(page, 'Priority', 'High');
    await expect(toDo(page)).toHaveAccessibleName('To Do 2 tickets');
    await expectToDoCards(page, ['My high bug', 'Open high story']);
    await expect(page).toHaveURL(/\?priority=HIGH$/);

    // All three together (AND): only my high bug.
    await page.getByRole('checkbox', { name: 'Only my tickets' }).check();
    await pickFilter(page, 'Type', 'Bug');
    await expect(toDo(page)).toHaveAccessibleName('To Do 1 ticket');
    await expectToDoCards(page, ['My high bug']);
    await expect(page).toHaveURL(/\?assignee=me&type=BUG&priority=HIGH$/);

    // The filters live in the URL, so a reload keeps them.
    await page.reload();
    await expect(toDo(page)).toHaveAccessibleName('To Do 1 ticket');
    await expect(page.getByRole('checkbox', { name: 'Only my tickets' })).toBeChecked();
    await expect(page.getByRole('button', { name: 'Type: Bug' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Priority: High' })).toBeVisible();

    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(toDo(page)).toHaveAccessibleName('To Do 4 tickets');
    await expect(page).toHaveURL(new RegExp(`/projects/${project.key}/board$`));
    await expect(page.getByRole('checkbox', { name: 'Only my tickets' })).not.toBeChecked();
    await expect(page.getByRole('button', { name: 'Clear filters' })).toHaveCount(0);
    expect(consoleErrors).toEqual([]);
  });

  test('BRD-4: a column with no matching tickets says so, and an invalid URL value is ignored', async ({
    page,
  }) => {
    const consoleErrors = collectPageErrors(page);

    // Nothing of mine is a story; "priority=URGENT" isn't a priority, so it is left out.
    await page.goto(`/projects/${project.key}/board?assignee=me&type=STORY&priority=URGENT`);

    await expect(page.getByText('No tickets match the filters')).toHaveCount(4);
    await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText([
      'To Do 0 tickets',
      'In Progress 0 tickets',
      'In Review 0 tickets',
      'Done 0 tickets',
    ]);
    // Not the new-project message: the board has tickets, they just don't match.
    await expect(page.getByText('No tickets yet.')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Priority', exact: true })).toBeVisible();
    expect(consoleErrors).toEqual([]);
  });
});
