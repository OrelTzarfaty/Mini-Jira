import type { Locator, Page } from '@playwright/test';

import { registerThroughApi } from '../support/auth-api.js';
import type { StorageState } from '../support/auth-api.js';
import { expect, test } from '../support/fixtures.js';
import { collectPageErrors } from '../support/page-errors.js';
import { createProjectThroughApi } from '../support/projects-api.js';
import type { CreatedProject } from '../support/projects-api.js';
import {
  createTicketsThroughApi,
  deleteTicketThroughApi,
  moveTicketThroughApi,
} from '../support/tickets-api.js';

// BRD-2: moving a card to another column by mouse drag, keyboard drag, and the card's ⋯ menu
// ("Move to", WCAG 2.5.7). The card moves at once and the server is told in the background; a
// reload shows what the server saved. Each test registers its own owner and project and creates
// its tickets through the API: KEY-1, KEY-2, ... in To Do, in that order.

/** A column by its status name; its accessible name also holds the total ("To Do 3 tickets"). */
function column(page: Page, status: string): Locator {
  return page.getByRole('region', { name: new RegExp(`^${status} \\d+ tickets?$`) });
}

/** A card's link by its key ("WEB-1" doesn't match "WEB-10"). */
function card(page: Page, ticketKey: string): Locator {
  return page.getByRole('link', { name: new RegExp(`\\b${ticketKey}\\b`) });
}

async function centerOf(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error('The element is not on screen');
  }

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/**
 * Drags the card with the mouse, as a user does: press on its middle, move a little (a drag
 * starts after 5px, so a click still opens the ticket), move to the point, and let go there.
 * The dragged card's middle follows the pointer, so the point decides where it lands.
 */
async function dragCardTo(page: Page, from: Locator, to: { x: number; y: number }): Promise<void> {
  const start = await centerOf(from);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 10, start.y, { steps: 2 });
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}

test.describe('Move a card to another column (BRD-2)', () => {
  let ownerSession: StorageState;
  let project: CreatedProject;

  test.beforeEach(async ({ context }) => {
    ({ session: ownerSession } = await registerThroughApi());
    project = await createProjectThroughApi(ownerSession);
    await context.addCookies(ownerSession.cookies);
  });

  test('BRD-2: dragging a card to another column moves it at once, with both counts, and a reload shows it there', async ({
    page,
  }) => {
    await createTicketsThroughApi(ownerSession, project.key, ['Card 01', 'Card 02']);
    const consoleErrors = collectPageErrors(page);
    const movedKey = `${project.key}-1`;
    await page.goto(`/projects/${project.key}/board`);

    await dragCardTo(page, card(page, movedKey), await centerOf(column(page, 'In Progress')));

    await expect(page.getByRole('region', { name: 'In Progress 1 ticket' })).toContainText(
      movedKey,
    );
    await expect(page.getByRole('region', { name: 'To Do 1 ticket' })).not.toContainText(movedKey);

    await page.reload();

    await expect(page.getByRole('region', { name: 'In Progress 1 ticket' })).toContainText(
      movedKey,
    );
    await expect(column(page, 'To Do').getByRole('listitem')).toContainText([`${project.key}-2`]);
    expect(consoleErrors).toEqual([]);
  });

  test('BRD-2: a card dropped between two cards lands between them, also after a reload', async ({
    page,
  }) => {
    await createTicketsThroughApi(ownerSession, project.key, ['Card 01', 'Card 02', 'Card 03']);
    const [first, second, third] = [`${project.key}-1`, `${project.key}-2`, `${project.key}-3`];
    // In Review: KEY-2, then KEY-3 below it.
    await moveTicketThroughApi(ownerSession, project.key, second, { status: 'IN_REVIEW' });
    await moveTicketThroughApi(ownerSession, project.key, third, { status: 'IN_REVIEW' });
    await page.goto(`/projects/${project.key}/board`);
    const inReviewCards = column(page, 'In Review').getByRole('listitem');
    await expect(inReviewCards).toContainText([second, third]);

    // Just inside the bottom edge of KEY-2: below it, above KEY-3.
    const upper = await card(page, second).boundingBox();
    if (!upper) {
      throw new Error('KEY-2 is not on screen');
    }
    await dragCardTo(page, card(page, first), {
      x: upper.x + upper.width / 2,
      y: upper.y + upper.height - 8,
    });

    await expect(inReviewCards).toContainText([second, first, third]);
    await page.reload();
    await expect(inReviewCards).toContainText([second, first, third]);
  });

  test('BRD-2: the keyboard moves a card: Space picks it up, → chooses the next column, Space drops it', async ({
    page,
  }) => {
    await createTicketsThroughApi(ownerSession, project.key, ['Card 01']);
    const movedKey = `${project.key}-1`;
    await page.goto(`/projects/${project.key}/board`);
    // dnd-kit's live region: what a screen reader hears. Each key waits for the answer to the
    // one before, as a user does; a key sent while the pick-up is still being set up is lost
    // (the keyboard listener starts one task later).
    const announcement = page.getByRole('status').filter({ hasText: movedKey });

    await card(page, movedKey).focus();
    await page.keyboard.press('Space');
    await expect(announcement).toHaveText(`Picked up ${movedKey} in To Do.`);
    await page.keyboard.press('ArrowRight');
    await expect(announcement).toHaveText(`${movedKey} is over In Progress.`);
    await page.keyboard.press('Space');
    await expect(announcement).toHaveText(`${movedKey} moved to In Progress.`);

    await expect(page.getByRole('region', { name: 'In Progress 1 ticket' })).toContainText(
      movedKey,
    );
    // The focus followed the card to its new column.
    await expect(column(page, 'In Progress').getByRole('link', { name: /Card 01/ })).toBeFocused();

    // Escape puts it back where it was: nothing moves.
    await page.keyboard.press('Space');
    await expect(announcement).toHaveText(`Picked up ${movedKey} in In Progress.`);
    await page.keyboard.press('ArrowRight');
    await expect(announcement).toHaveText(`${movedKey} is over In Review.`);
    await page.keyboard.press('Escape');
    await expect(announcement).toHaveText(
      `Moving ${movedKey} was cancelled. It stays in In Progress.`,
    );
    await expect(page.getByRole('region', { name: 'In Progress 1 ticket' })).toContainText(
      movedKey,
    );

    await page.reload();
    await expect(page.getByRole('region', { name: 'In Progress 1 ticket' })).toContainText(
      movedKey,
    );
  });

  test('BRD-2: the ⋯ menu "Move to" moves a card to the bottom of a column without dragging, and a reload shows it there', async ({
    page,
  }) => {
    await createTicketsThroughApi(ownerSession, project.key, ['Card 01', 'Card 02']);
    const [first, second] = [`${project.key}-1`, `${project.key}-2`];
    await moveTicketThroughApi(ownerSession, project.key, second, { status: 'DONE' });
    const consoleErrors = collectPageErrors(page);
    await page.goto(`/projects/${project.key}/board`);

    await page.getByRole('button', { name: `Actions for ${first}` }).click();
    await page.getByRole('menuitem', { name: 'Move to' }).click();
    await expect(page.getByRole('menuitemradio', { name: 'To Do' })).toBeChecked();
    await page.getByRole('menuitemradio', { name: 'Done' }).click();

    const doneCards = page.getByRole('region', { name: 'Done 2 tickets' }).getByRole('listitem');
    await expect(doneCards).toContainText([second, first]);
    await expect(page.getByRole('region', { name: 'To Do 0 tickets' })).toBeVisible();
    // The focus stays on the moved card's ⋯ button, now in Done.
    await expect(page.getByRole('button', { name: `Actions for ${first}` })).toBeFocused();

    await page.reload();
    await expect(doneCards).toContainText([second, first]);
    expect(consoleErrors).toEqual([]);
  });

  test('BRD-2: when the board is out of date, the server refuses the move and the card goes back with a message', async ({
    page,
  }) => {
    await createTicketsThroughApi(ownerSession, project.key, ['Card 01', 'Card 02']);
    const [first, second] = [`${project.key}-1`, `${project.key}-2`];
    await moveTicketThroughApi(ownerSession, project.key, second, { status: 'IN_PROGRESS' });
    await page.goto(`/projects/${project.key}/board`);
    await expect(column(page, 'In Progress')).toContainText(second);

    // Someone else moves KEY-2 away, so the board's "below KEY-2" no longer exists.
    await moveTicketThroughApi(ownerSession, project.key, second, { status: 'DONE' });
    const neighbour = await card(page, second).boundingBox();
    if (!neighbour) {
      throw new Error('KEY-2 is not on screen');
    }
    await dragCardTo(page, card(page, first), {
      x: neighbour.x + neighbour.width / 2,
      y: neighbour.y + neighbour.height - 8,
    });

    await expect(page.getByRole('alert')).toHaveText(
      `Couldn't move ${first} — the board changed meanwhile. Try again.`,
    );
    await expect(column(page, 'To Do')).toContainText(first);
    await expect(column(page, 'In Progress')).not.toContainText(first);
  });

  test("BRD-2: a card deleted in another session can't be moved: the message says so and the card leaves the board", async ({
    page,
  }) => {
    await createTicketsThroughApi(ownerSession, project.key, ['Card 01', 'Card 02']);
    const deletedKey = `${project.key}-1`;
    await page.goto(`/projects/${project.key}/board`);
    await expect(card(page, deletedKey)).toBeVisible();

    await deleteTicketThroughApi(ownerSession, project.key, deletedKey);
    await dragCardTo(page, card(page, deletedKey), await centerOf(column(page, 'In Review')));

    await expect(page.getByRole('alert')).toHaveText(
      `Couldn't move ${deletedKey} — it was deleted by someone else.`,
    );
    // The card went back, then the refreshed board no longer has it.
    await expect(page.getByRole('region', { name: 'In Review 0 tickets' })).toBeVisible();
    await expect(card(page, deletedKey)).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'To Do 1 ticket' })).toBeVisible();
  });

  test("BRD-2: the ticket page's status dropdown moves the ticket without Edit, and the board shows it", async ({
    page,
  }) => {
    await createTicketsThroughApi(ownerSession, project.key, ['Card 01']);
    const ticketKey = `${project.key}-1`;
    await page.goto(`/projects/${project.key}/tickets/${ticketKey}`);

    await page.getByRole('combobox', { name: 'Status' }).selectOption({ label: 'In Review' });

    await expect(page.getByRole('status').filter({ hasText: 'Status changed' })).toHaveText(
      'Status changed to In Review',
    );
    await page.getByRole('link', { name: 'Back to board' }).click();
    await expect(page.getByRole('region', { name: 'In Review 1 ticket' })).toContainText(ticketKey);
  });
});
