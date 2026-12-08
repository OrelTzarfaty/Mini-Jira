import { registerThroughApi } from '../support/auth-api.js';
import type { StorageState } from '../support/auth-api.js';
import { card, column, dragCardTo, justAboveBottomOf } from '../support/board-page.js';
import { E2E_BASE_URL } from '../support/e2e-stack.js';
import { expect, test } from '../support/fixtures.js';
import { collectPageErrors } from '../support/page-errors.js';
import { addMemberThroughApi, createProjectThroughApi } from '../support/projects-api.js';
import type { CreatedProject } from '../support/projects-api.js';
import { createTicketsThroughApi } from '../support/tickets-api.js';

// BRD-3: reordering cards inside one column by mouse drag, keyboard drag, and the card's ⋯ menu
// (Move up / Move down, WCAG 2.5.7). The order is saved on the server, so it survives a reload
// and every member sees the same one. Each test registers its own owner and project and creates
// KEY-1, KEY-2, KEY-3 in To Do, in that order, through the API.

test.describe('Reorder cards inside a column (BRD-3)', () => {
  let ownerSession: StorageState;
  let project: CreatedProject;
  let keys: [string, string, string];

  test.beforeEach(async ({ context }) => {
    ({ session: ownerSession } = await registerThroughApi());
    project = await createProjectThroughApi(ownerSession);
    await createTicketsThroughApi(ownerSession, project.key, ['Card 01', 'Card 02', 'Card 03']);
    keys = [`${project.key}-1`, `${project.key}-2`, `${project.key}-3`];
    await context.addCookies(ownerSession.cookies);
  });

  test('BRD-3: a card dragged down its column stays there after a reload, and a second member sees the same order', async ({
    page,
    browser,
  }) => {
    const [first, second, third] = keys;
    const consoleErrors = collectPageErrors(page);
    await page.goto(`/projects/${project.key}/board`);
    const toDoCards = column(page, 'To Do').getByRole('listitem');
    await expect(toDoCards).toContainText([first, second, third]);

    // Just inside the bottom edge of KEY-3: below it, the bottom of the column.
    await dragCardTo(page, card(page, first), await justAboveBottomOf(card(page, third)));

    await expect(toDoCards).toContainText([second, third, first]);
    // A reorder keeps the total.
    await expect(page.getByRole('region', { name: 'To Do 3 tickets' })).toBeVisible();

    await page.reload();
    await expect(toDoCards).toContainText([second, third, first]);
    expect(consoleErrors).toEqual([]);

    // Another member, in a browser of their own, gets the order from the server.
    const member = await registerThroughApi();
    await addMemberThroughApi(ownerSession, project.key, member.email);
    const memberContext = await browser.newContext({
      baseURL: E2E_BASE_URL,
      storageState: member.session,
    });
    try {
      const memberPage = await memberContext.newPage();
      await memberPage.goto(`/projects/${project.key}/board`);
      await expect(column(memberPage, 'To Do').getByRole('listitem')).toContainText([
        second,
        third,
        first,
      ]);
    } finally {
      await memberContext.close();
    }
  });

  test('BRD-3: the keyboard reorders a card: Space picks it up, ↑ moves it one place, Space drops it', async ({
    page,
  }) => {
    const [first, second, third] = keys;
    await page.goto(`/projects/${project.key}/board`);
    const toDoCards = column(page, 'To Do').getByRole('listitem');
    await expect(toDoCards).toContainText([first, second, third]);
    // dnd-kit's live region: what a screen reader hears. Each key waits for the answer to the
    // one before, as a user does.
    const announcement = page.getByRole('status').filter({ hasText: third });

    await card(page, third).focus();
    await page.keyboard.press('Space');
    await expect(announcement).toHaveText(`Picked up ${third} in To Do.`);
    await page.keyboard.press('ArrowUp');
    await expect(announcement).toHaveText(`${third} is over To Do, below ${first}.`);
    await page.keyboard.press('Space');
    await expect(announcement).toHaveText(`${third} moved to To Do, below ${first}.`);

    await expect(toDoCards).toContainText([first, third, second]);
    // The focus followed the card to its new place.
    await expect(column(page, 'To Do').getByRole('link', { name: /Card 03/ })).toBeFocused();

    await page.reload();
    await expect(toDoCards).toContainText([first, third, second]);
  });
  test('BRD-3: the ⋯ menu moves a card up and down without dragging, disabled at the ends, and a reload shows the order', async ({
    page,
  }) => {
    const [first, second, third] = keys;
    const consoleErrors = collectPageErrors(page);
    await page.goto(`/projects/${project.key}/board`);
    const toDoCards = column(page, 'To Do').getByRole('listitem');
    await expect(toDoCards).toContainText([first, second, third]);

    // The top card can't go up, the bottom one can't go down.
    await page.getByRole('button', { name: `Actions for ${first}` }).click();
    await expect(page.getByRole('menuitem', { name: 'Move up' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: `Actions for ${third}` }).click();
    await expect(page.getByRole('menuitem', { name: 'Move down' })).toBeDisabled();
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: `Actions for ${first}` }).click();
    await page.getByRole('menuitem', { name: 'Move down' }).click();

    await expect(toDoCards).toContainText([second, first, third]);
    // The focus stays on the moved card's ⋯ button, and screen readers hear where it went.
    await expect(page.getByRole('button', { name: `Actions for ${first}` })).toBeFocused();
    await expect(page.getByRole('status').filter({ hasText: `${first} moved` })).toHaveText(
      `${first} moved to To Do, below ${second}.`,
    );

    await page.getByRole('button', { name: `Actions for ${third}` }).click();
    await page.getByRole('menuitem', { name: 'Move up' }).click();
    await expect(toDoCards).toContainText([second, third, first]);

    await page.reload();
    await expect(toDoCards).toContainText([second, third, first]);
    expect(consoleErrors).toEqual([]);
  });
});
