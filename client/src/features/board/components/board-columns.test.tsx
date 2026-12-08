import { ErrorCode, Status, TICKET_NOT_FOUND_MESSAGE } from '@mini-jira/shared';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import {
  buildBoard,
  buildBoardCard,
  buildBoardColumn,
  mockBoard,
  mockMoveTicket,
  renderBoard,
} from '@/test/board';
import { server } from '@/test/server';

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

/** To Do with WEB-1, WEB-2, WEB-3; `more` says the server has more cards after them. */
function mockThreeCardColumn(more = false): void {
  mockBoard(
    buildBoard({
      [Status.TODO]: buildBoardColumn(
        Status.TODO,
        [buildBoardCard(1), buildBoardCard(2), buildBoardCard(3)],
        more ? { total: 60, nextCursor: 'c1' } : {},
      ),
    }),
  );
}

async function openMenu(ticketKey: string): Promise<void> {
  await userEvent.click(await screen.findByRole('button', { name: `Actions for ${ticketKey}` }));
}

describe('Move up and Move down (BRD-3)', () => {
  it('BRD-3: Move up is disabled on the first card and Move down on the last', async () => {
    mockThreeCardColumn();
    renderBoard();

    await openMenu('WEB-1');
    expect(await screen.findByRole('menuitem', { name: 'Move up' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.getByRole('menuitem', { name: 'Move down' })).not.toHaveAttribute(
      'aria-disabled',
    );
    await userEvent.keyboard('{Escape}');

    await openMenu('WEB-3');
    expect(await screen.findByRole('menuitem', { name: 'Move down' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.getByRole('menuitem', { name: 'Move up' })).not.toHaveAttribute('aria-disabled');
  });

  it('BRD-3: Move down puts the card below the next one at once, focuses its menu, and says where it went', async () => {
    mockThreeCardColumn();
    const move = mockMoveTicket({ hold: true });
    renderBoard();

    await openMenu('WEB-1');
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Move down' }));

    // Before the server answers (optimistic); the total stays.
    expect(cardKeys(column(/^To Do/))).toEqual(['WEB-2', 'WEB-1', 'WEB-3']);
    expect(column(/^To Do/)).toHaveAccessibleName('To Do 3 tickets');
    expect(move.bodies).toEqual([{ status: Status.TODO, beforeKey: 'WEB-2', afterKey: 'WEB-3' }]);
    expect(await screen.findByRole('button', { name: 'Actions for WEB-1' })).toHaveFocus();
    expect(
      screen.getAllByRole('status').find((region) => region.textContent.includes('WEB-1 moved')),
    ).toHaveTextContent('WEB-1 moved to To Do, below WEB-2.');
    move.answer();
  });

  it('BRD-3: Move up puts the card above the previous one (the top: only afterKey)', async () => {
    mockThreeCardColumn();
    const move = mockMoveTicket({ hold: true });
    renderBoard();

    await openMenu('WEB-2');
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Move up' }));

    expect(cardKeys(column(/^To Do/))).toEqual(['WEB-2', 'WEB-1', 'WEB-3']);
    expect(move.bodies).toEqual([{ status: Status.TODO, beforeKey: null, afterKey: 'WEB-1' }]);
    move.answer();
  });

  it('BRD-3: when the server refuses a reorder, the card goes back to its place', async () => {
    mockThreeCardColumn();
    const move = mockMoveTicket({
      hold: true,
      error: { status: 404, code: ErrorCode.NOT_FOUND, message: TICKET_NOT_FOUND_MESSAGE },
    });
    renderBoard();

    await openMenu('WEB-3');
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Move up' }));
    expect(cardKeys(column(/^To Do/))).toEqual(['WEB-1', 'WEB-3', 'WEB-2']);

    move.answer();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't move WEB-3 — it was deleted by someone else.",
    );
    expect(cardKeys(column(/^To Do/))).toEqual(['WEB-1', 'WEB-2', 'WEB-3']);
  });

  it('BRD-3: with unloaded cards, the last loaded card cannot move down, and the one above it goes right below it', async () => {
    mockThreeCardColumn(true);
    const move = mockMoveTicket({ hold: true });
    renderBoard();

    await openMenu('WEB-3');
    expect(await screen.findByRole('menuitem', { name: 'Move down' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await userEvent.keyboard('{Escape}');

    await openMenu('WEB-2');
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Move down' }));

    expect(move.bodies).toEqual([{ status: Status.TODO, beforeKey: 'WEB-3', afterKey: null }]);
    expect(cardKeys(column(/^To Do/))).toEqual(['WEB-1', 'WEB-3', 'WEB-2']);
    move.answer();
  });
});

/**
 * Moves that the server answers one by one: each request waits until the test calls
 * `fail(n)` for the n-th request (a 404), so a test can refuse one move while another waits.
 */
function mockMovesAnsweredOneByOne(): { fail: (request: number) => void } {
  const gates: PromiseWithResolvers<undefined>[] = [];
  server.use(
    http.patch('/api/projects/:projectKey/tickets/:ticketKey/position', async () => {
      const gate = Promise.withResolvers<undefined>();
      gates.push(gate);
      await gate.promise;

      return HttpResponse.json(
        { error: { code: ErrorCode.NOT_FOUND, message: TICKET_NOT_FOUND_MESSAGE } },
        { status: 404 },
      );
    }),
  );

  return {
    fail: (request) => {
      gates[request]?.resolve(undefined);
    },
  };
}

describe('A refused move while another one waits (BRD-2 QA finding)', () => {
  it('BRD-2: puts back only the refused card; the other move stays on screen', async () => {
    mockTwoColumnBoard();
    const moves = mockMovesAnsweredOneByOne();
    renderBoard();

    await moveWithMenu('WEB-1', 'Done');
    await moveWithMenu('WEB-2', 'In Progress');
    expect(cardKeys(column(/^Done/))).toEqual(['WEB-1']);
    expect(cardKeys(column(/^In Progress/))).toEqual(['WEB-2']);

    moves.fail(0);

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't move WEB-1");
    expect(cardKeys(column(/^To Do/))).toEqual(['WEB-1']);
    expect(cardKeys(column(/^Done/))).toEqual([]);
    // WEB-2's move still waits for the server: it stays where the user put it.
    expect(cardKeys(column(/^In Progress/))).toEqual(['WEB-2']);
    expect(column(/^In Progress/)).toHaveAccessibleName('In Progress 1 ticket');
    expect(column(/^To Do/)).toHaveAccessibleName('To Do 1 ticket');
  });

  it('BRD-2: a refused move of a card that was moved again meanwhile leaves it at the later place', async () => {
    mockTwoColumnBoard();
    const moves = mockMovesAnsweredOneByOne();
    renderBoard();

    await moveWithMenu('WEB-1', 'Done');
    await moveWithMenu('WEB-1', 'In Progress');

    moves.fail(0);

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't move WEB-1");
    expect(cardKeys(column(/^In Progress/))).toEqual(['WEB-1']);
    expect(cardKeys(column(/^To Do/))).toEqual(['WEB-2']);
  });
});
