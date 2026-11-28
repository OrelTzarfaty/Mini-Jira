import { ErrorCode, Status, TICKET_NOT_FOUND_MESSAGE } from '@mini-jira/shared';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import {
  buildBoard,
  buildBoardCard,
  buildBoardColumn,
  mockBoard,
  mockMoveTicket,
  renderBoard,
} from '@/test/board';

/** A board with WEB-1 and WEB-2 in To Do, WEB-3 in In Review, and an empty Done. */
function mockTwoColumnBoard(): void {
  mockBoard(
    buildBoard({
      [Status.TODO]: buildBoardColumn(Status.TODO, [buildBoardCard(1), buildBoardCard(2)]),
      [Status.IN_REVIEW]: buildBoardColumn(Status.IN_REVIEW, [
        buildBoardCard(3, { status: Status.IN_REVIEW }),
      ]),
    }),
  );
}

function column(name: RegExp): HTMLElement {
  return screen.getByRole('region', { name });
}

function cardKeys(region: HTMLElement): string[] {
  return within(region)
    .queryAllByRole('link')
    .map((link) => link.getAttribute('href')?.split('/').at(-1) ?? '');
}

/** Opens WEB-1's ⋯ menu and picks the column under "Move to" (wireframe 03 D). */
async function moveWithMenu(ticketKey: string, columnName: string): Promise<void> {
  await userEvent.click(await screen.findByRole('button', { name: `Actions for ${ticketKey}` }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Move to' }));
  await userEvent.click(await screen.findByRole('menuitemradio', { name: columnName }));
}

describe('Moving a card (BRD-2)', () => {
  it('BRD-2: "Move to" lists every column with a check on the current one', async () => {
    mockTwoColumnBoard();
    renderBoard();

    await userEvent.click(await screen.findByRole('button', { name: 'Actions for WEB-1' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Move to' }));
    const items = await screen.findAllByRole('menuitemradio');

    expect(items.map((item) => item.textContent)).toEqual([
      'To Do',
      'In Progress',
      'In Review',
      'Done',
    ]);
    expect(screen.getByRole('menuitemradio', { name: 'To Do' })).toBeChecked();
    // Move up and Move down come with BRD-3.
    expect(screen.queryByRole('menuitem', { name: /Move (up|down)/ })).not.toBeInTheDocument();
  });

  it('BRD-2: "Move to" moves the card to the bottom of the column at once, with both counts, and focuses its menu there', async () => {
    mockTwoColumnBoard();
    const move = mockMoveTicket({ hold: true });
    renderBoard();

    await moveWithMenu('WEB-1', 'In Review');

    // Before the server answers (optimistic).
    expect(cardKeys(column(/^In Review/))).toEqual(['WEB-3', 'WEB-1']);
    expect(cardKeys(column(/^To Do/))).toEqual(['WEB-2']);
    expect(column(/^In Review/)).toHaveAccessibleName('In Review 2 tickets');
    expect(column(/^To Do/)).toHaveAccessibleName('To Do 1 ticket');
    expect(move.bodies).toEqual([{ status: Status.IN_REVIEW }]);
    expect(await screen.findByRole('button', { name: 'Actions for WEB-1' })).toHaveFocus();

    // The refetch after the move shows what the server has.
    mockBoard(
      buildBoard({
        [Status.TODO]: buildBoardColumn(Status.TODO, [buildBoardCard(2)]),
        [Status.IN_REVIEW]: buildBoardColumn(Status.IN_REVIEW, [
          buildBoardCard(3, { status: Status.IN_REVIEW }),
          buildBoardCard(1, { status: Status.IN_REVIEW }),
        ]),
      }),
    );
    move.answer();

    expect(await screen.findByRole('region', { name: 'In Review 2 tickets' })).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('BRD-2: when the server refuses, the card goes back to its column and a message says why', async () => {
    mockTwoColumnBoard();
    const move = mockMoveTicket({
      hold: true,
      error: { status: 404, code: ErrorCode.NOT_FOUND, message: TICKET_NOT_FOUND_MESSAGE },
    });
    renderBoard();

    await moveWithMenu('WEB-2', 'Done');
    expect(cardKeys(column(/^Done/))).toEqual(['WEB-2']);

    move.answer();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't move WEB-2 — it was deleted by someone else.",
    );
    expect(cardKeys(column(/^To Do/))).toEqual(['WEB-1', 'WEB-2']);
    expect(column(/^Done/)).toHaveAccessibleName('Done 0 tickets');

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('BRD-2: a stale board (a neighbour moved away) says the board changed', async () => {
    mockTwoColumnBoard();
    mockMoveTicket({
      error: { status: 400, code: ErrorCode.VALIDATION_ERROR, message: 'Request is invalid' },
    });
    renderBoard();

    await moveWithMenu('WEB-1', 'In Progress');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't move WEB-1 — the board changed meanwhile. Try again.",
    );
  });

  it('BRD-2: each card can be dragged: its link carries the keyboard instructions', async () => {
    mockTwoColumnBoard();
    renderBoard();

    const card = await screen.findByRole('link', { name: /WEB-1/ });

    expect(card).toHaveAccessibleDescription(/press Space/);
  });
});
