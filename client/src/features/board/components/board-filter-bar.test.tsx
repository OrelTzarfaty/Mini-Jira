import { Status, TicketType } from '@mini-jira/shared';
import type { Board } from '@mini-jira/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import {
  BOARD_URL,
  buildBoard,
  buildBoardCard,
  buildBoardColumn,
  mockMoveTicket,
  renderBoard,
} from '@/test/board';
import { server } from '@/test/server';

const FULL_BOARD = buildBoard({
  [Status.TODO]: buildBoardColumn(Status.TODO, [
    buildBoardCard(1),
    buildBoardCard(2, { type: TicketType.BUG }),
  ]),
  [Status.DONE]: buildBoardColumn(Status.DONE, [buildBoardCard(3, { status: Status.DONE })]),
});

const BUG_BOARD = buildBoard({
  [Status.TODO]: buildBoardColumn(Status.TODO, [buildBoardCard(2, { type: TicketType.BUG })]),
});

/**
 * Answers GET /board with the board for each query string ('' = no filters), as the API filters
 * on its side. Returns the query strings the client sent.
 */
function mockBoardsByQuery(boards: Record<string, Board>): string[] {
  const queries: string[] = [];

  server.use(
    http.get(BOARD_URL, ({ request }) => {
      const query = new URL(request.url).search.replace(/^\?/, '');
      queries.push(query);

      return HttpResponse.json(boards[query] ?? buildBoard());
    }),
  );

  return queries;
}

function column(name: RegExp): HTMLElement {
  return screen.getByRole('region', { name });
}

describe('Board quick filters (BRD-4)', () => {
  it('BRD-4: picking a type filters the board, shows it on the button and in the URL', async () => {
    const queries = mockBoardsByQuery({ '': FULL_BOARD, 'type=BUG': BUG_BOARD });
    const router = renderBoard();

    await screen.findByRole('region', { name: 'To Do 2 tickets' });
    await userEvent.click(screen.getByRole('button', { name: 'Type' }));
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Bug' }));

    expect(await screen.findByRole('region', { name: 'To Do 1 ticket' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Type: Bug' })).toBeVisible();
    expect(router.state.location.search).toBe('?type=BUG');
    expect(queries).toEqual(['', 'type=BUG']);
    expect(screen.getByText('1 ticket matches the filters')).toHaveAttribute('role', 'status');
  });

  it('BRD-4: filters in the URL are sent combined, the controls show them, and Clear filters shows everything', async () => {
    const queries = mockBoardsByQuery({
      '': FULL_BOARD,
      'assignee=me&type=BUG&priority=HIGH': BUG_BOARD,
    });
    const router = renderBoard('?priority=HIGH&type=BUG&assignee=me');

    expect(await screen.findByRole('region', { name: 'To Do 1 ticket' })).toBeVisible();
    expect(queries).toEqual(['assignee=me&type=BUG&priority=HIGH']);
    expect(screen.getByRole('checkbox', { name: 'Only my tickets' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Type: Bug' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Priority: High' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Filters (3)' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));

    expect(await screen.findByRole('region', { name: 'To Do 2 tickets' })).toBeVisible();
    expect(router.state.location.search).toBe('');
    expect(screen.getByRole('checkbox', { name: 'Only my tickets' })).not.toBeChecked();
    // The button left with the filters; the focus moved to the first filter, not the page.
    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Only my tickets' })).toHaveFocus();
  });

  it('BRD-4: "Only my tickets" and a priority combine; "All priorities" turns that one off', async () => {
    const queries = mockBoardsByQuery({ '': FULL_BOARD });
    const router = renderBoard();

    await screen.findByRole('region', { name: 'To Do 2 tickets' });
    await userEvent.click(screen.getByRole('checkbox', { name: 'Only my tickets' }));
    await userEvent.click(screen.getByRole('button', { name: 'Priority' }));
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Critical' }));

    await waitFor(() => {
      expect(router.state.location.search).toBe('?assignee=me&priority=CRITICAL');
    });
    expect(queries.at(-1)).toBe('assignee=me&priority=CRITICAL');

    await userEvent.click(screen.getByRole('button', { name: 'Priority: Critical' }));
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'All priorities' }));

    await waitFor(() => {
      expect(router.state.location.search).toBe('?assignee=me');
    });
  });

  it('BRD-4: an empty column with filters on says nothing matches, not that the board is new', async () => {
    mockBoardsByQuery({ 'type=STORY': buildBoard() });
    renderBoard('?type=STORY');

    expect(await screen.findAllByText('No tickets match the filters')).toHaveLength(4);
    expect(screen.queryByText('No tickets yet.')).not.toBeInTheDocument();
  });

  it('BRD-4: an invalid value in the URL is ignored instead of failing the board', async () => {
    const queries = mockBoardsByQuery({ 'priority=LOW': BUG_BOARD });
    renderBoard('?type=EPIC&priority=LOW');

    expect(await screen.findByRole('region', { name: 'To Do 1 ticket' })).toBeVisible();
    expect(queries).toEqual(['priority=LOW']);
    expect(screen.getByRole('button', { name: 'Type' })).toBeVisible();
  });

  it('BRD-4: "Load more" continues the filtered column with the same filters', async () => {
    mockBoardsByQuery({
      'type=BUG': buildBoard({
        [Status.TODO]: buildBoardColumn(Status.TODO, [buildBoardCard(2)], {
          total: 2,
          nextCursor: 'c1',
        }),
      }),
    });
    const requests: string[] = [];
    server.use(
      http.get(`${BOARD_URL}/columns/${Status.TODO}`, ({ request }) => {
        requests.push(new URL(request.url).search);

        return HttpResponse.json(
          buildBoardColumn(Status.TODO, [buildBoardCard(9, { type: TicketType.BUG })], {
            total: 2,
          }),
        );
      }),
    );
    renderBoard('?type=BUG');

    await userEvent.click(await screen.findByRole('button', { name: 'Load more To Do tickets' }));

    expect(await screen.findByRole('link', { name: /WEB-9/ })).toBeVisible();
    expect(requests).toEqual(['?cursor=c1&type=BUG']);
  });

  it('BRD-2 + BRD-4: moving a card while filtered moves it at once on the filtered board', async () => {
    mockBoardsByQuery({ 'type=BUG': BUG_BOARD });
    const move = mockMoveTicket({ hold: true });
    renderBoard('?type=BUG');

    await userEvent.click(await screen.findByRole('button', { name: 'Actions for WEB-2' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Move to' }));
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Done' }));

    expect(column(/^Done/)).toHaveAccessibleName('Done 1 ticket');
    expect(within(column(/^Done/)).getByRole('link', { name: /WEB-2/ })).toBeVisible();
    expect(within(column(/^To Do/)).getByText('No tickets match the filters')).toBeVisible();
    expect(move.bodies).toEqual([{ status: Status.DONE }]);
    move.answer();
  });
});
