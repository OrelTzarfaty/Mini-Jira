import { boardFiltersSchema, ticketSchema } from '@mini-jira/shared';
import type {
  Board,
  BoardColumn,
  BoardFilters,
  MoveTicketFormValues,
  Ticket,
} from '@mini-jira/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { InfiniteData, QueryClient, QueryKey, UseMutationResult } from '@tanstack/react-query';

import { apiRequest } from '@/api/client';
import {
  boardQueryKey,
  filteredBoardQueryKey,
  moreColumnCardsQueryKey,
  PROJECTS_QUERY_KEY,
  ticketQueryKey,
} from '@/api/query-keys';
import { moveCard } from '@/features/board/lib/move-card';
import type { CardMove, LoadedColumn } from '@/features/board/lib/move-card';

export interface MoveTicketVariables {
  ticketKey: string;
  move: MoveTicketFormValues;
}

interface MoveContext {
  /** Every cache the move changed, as it was before, to put back if the server says no. */
  previous: [QueryKey, unknown][];
}

/** One key for every move in a project, so the last one to finish knows it is the last. */
function moveMutationKey(projectKey: string): readonly unknown[] {
  return ['move-ticket', projectKey];
}

/** The board's caches: the first 50 cards per column, and the pages "Load more" added. */
function readLoadedColumns(
  queryClient: QueryClient,
  projectKey: string,
  filters: BoardFilters,
  board: Board,
): { column: BoardColumn; more: InfiniteData<BoardColumn> | undefined; loaded: LoadedColumn }[] {
  return board.columns.map((column) => {
    const more = queryClient.getQueryData<InfiniteData<BoardColumn>>(
      moreColumnCardsQueryKey(projectKey, filters, column.status, column.nextCursor),
    );
    const lastPage = more?.pages.at(-1);

    return {
      column,
      more,
      loaded: {
        status: column.status,
        total: column.total,
        pages: [column.items, ...(more?.pages.map((page) => page.items) ?? [])],
        hasMore: (lastPage ?? column).nextCursor !== null,
      },
    };
  });
}

/**
 * The filter sets of the project's boards in the cache (BRD-4), read back from their keys
 * (`[...board, filters]`; the "Load more" keys under them are longer).
 */
function cachedBoardFilters(queryClient: QueryClient, projectKey: string): BoardFilters[] {
  const prefix = boardQueryKey(projectKey);

  return queryClient
    .getQueryCache()
    .findAll({ queryKey: prefix })
    .flatMap(({ queryKey }) => {
      const filters =
        queryKey.length === prefix.length + 1
          ? boardFiltersSchema.safeParse(queryKey.at(-1))
          : null;

      return filters?.success ? [filters.data] : [];
    });
}

/**
 * Shows the move on one cached board at once (wireframe 03 C): the card and both column totals.
 * The status is not a quick filter (BRD-4), so a card that matches a board's filters still
 * matches them in its new column.
 */
function moveOnBoard(
  queryClient: QueryClient,
  projectKey: string,
  filters: BoardFilters,
  move: CardMove,
): void {
  const boardKey = filteredBoardQueryKey(projectKey, filters);
  const board = queryClient.getQueryData<Board>(boardKey);

  if (!board) {
    return;
  }

  const columns = readLoadedColumns(queryClient, projectKey, filters, board);
  const moved = moveCard(
    columns.map(({ loaded }) => loaded),
    move,
  );

  if (!moved) {
    return;
  }

  const updated = columns.map((entry, index) => ({ ...entry, loaded: moved[index] }));

  queryClient.setQueryData<Board>(boardKey, {
    ...board,
    columns: updated.map(({ column, loaded }) =>
      loaded ? { ...column, total: loaded.total, items: [...(loaded.pages[0] ?? [])] } : column,
    ),
  });
  updated.forEach(({ column, more, loaded }) => {
    if (!more || !loaded) {
      return;
    }

    queryClient.setQueryData<InfiniteData<BoardColumn>>(
      moreColumnCardsQueryKey(projectKey, filters, column.status, column.nextCursor),
      {
        ...more,
        pages: more.pages.map((page, index) => ({
          ...page,
          total: loaded.total,
          items: [...(loaded.pages[index + 1] ?? [])],
        })),
      },
    );
  });
}

/**
 * Moves a ticket to another status column through `PATCH .../position` (BRD-2, architecture
 * §10.2): the board drag, the card's "Move to" menu, and the ticket page's status dropdown.
 * The body is the API's: the target `status` and the cards that end up right above
 * (`beforeKey`) and below (`afterKey`) it; neither puts it at the bottom.
 *
 * Optimistic (standards §8.5), because a move is small and the server almost always agrees: the
 * board and the ticket show the new status at once. If the server says no (the ticket was
 * deleted, or the board changed so a neighbour moved away), every cache goes back to how it was,
 * and the caller shows why. When the last running move finishes, the project's data is fetched
 * again, so the order, the totals, and My Projects' open counts come from the server; waiting
 * for the last one keeps an earlier answer from undoing a later move on screen.
 */
export function useMoveTicketMutation(
  projectKey: string,
): UseMutationResult<Ticket, Error, MoveTicketVariables, MoveContext> {
  const queryClient = useQueryClient();
  const mutationKey = moveMutationKey(projectKey);

  return useMutation({
    mutationKey,
    // Send at once even offline, so the card comes back with "Couldn't reach the server"
    // instead of a move that waits for a connection (as the other mutations).
    networkMode: 'always',
    mutationFn: ({ ticketKey, move }: MoveTicketVariables) =>
      apiRequest(
        `/projects/${encodeURIComponent(projectKey)}/tickets/${encodeURIComponent(ticketKey)}/position`,
        { method: 'PATCH', body: move, schema: ticketSchema },
      ),
    onMutate: async ({ ticketKey, move }) => {
      const boardKey = boardQueryKey(projectKey);
      const ticketKeyOfQuery = ticketQueryKey(projectKey, ticketKey);
      // A refresh that is on its way would draw the old board over the move.
      await Promise.all([
        queryClient.cancelQueries({ queryKey: boardKey }),
        queryClient.cancelQueries({ queryKey: ticketKeyOfQuery, exact: true }),
      ]);
      const previous: [QueryKey, unknown][] = [
        ...queryClient.getQueriesData({ queryKey: boardKey }),
        [ticketKeyOfQuery, queryClient.getQueryData(ticketKeyOfQuery)],
      ];

      // Every filter set of the board that has the card (BRD-4), so going back to one doesn't
      // show the card in its old column until the refresh.
      cachedBoardFilters(queryClient, projectKey).forEach((filters) => {
        moveOnBoard(queryClient, projectKey, filters, { ticketKey, ...move });
      });
      queryClient.setQueryData<Ticket>(ticketKeyOfQuery, (ticket) =>
        ticket ? { ...ticket, status: move.status } : ticket,
      );

      return { previous };
    },
    onError: (_error, _variables, context) => {
      context?.previous.forEach(([queryKey, data]) => {
        queryClient.setQueryData(queryKey, data);
      });
    },
    // The answer is the saved ticket with its new updatedAt, so an edit started now sends the
    // right version (CON-1).
    onSuccess: (ticket) => {
      queryClient.setQueryData(ticketQueryKey(projectKey, ticket.key), ticket);
    },
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey }) === 1) {
        void queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
      }
    },
  });
}
