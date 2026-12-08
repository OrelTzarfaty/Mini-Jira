import type { Locator, Page } from '@playwright/test';

// The board's parts as a user finds them, for the board E2E tests (BRD-2, BRD-3).

/** A column by its status name; its accessible name also holds the total ("To Do 3 tickets"). */
export function column(page: Page, status: string): Locator {
  return page.getByRole('region', { name: new RegExp(`^${status} \\d+ tickets?$`) });
}

/** A card's link by its key ("WEB-1" doesn't match "WEB-10"). */
export function card(page: Page, ticketKey: string): Locator {
  return page.getByRole('link', { name: new RegExp(`\\b${ticketKey}\\b`) });
}

export async function centerOf(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error('The element is not on screen');
  }

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** A point just inside the bottom edge of the element: a card dropped there goes below it. */
export async function justAboveBottomOf(locator: Locator): Promise<{ x: number; y: number }> {
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error('The element is not on screen');
  }

  return { x: box.x + box.width / 2, y: box.y + box.height - 8 };
}

/**
 * Drags the card with the mouse, as a user does: press on its middle, move a little (a drag
 * starts after 5px, so a click still opens the ticket), move to the point, and let go there.
 * The dragged card's middle follows the pointer, so the point decides where it lands.
 */
export async function dragCardTo(
  page: Page,
  from: Locator,
  to: { x: number; y: number },
): Promise<void> {
  const start = await centerOf(from);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 10, start.y, { steps: 2 });
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}
