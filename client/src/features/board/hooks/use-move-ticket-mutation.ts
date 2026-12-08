import { ticketSchema } from '@mini-jira/shared';
import type { Board, BoardColumn, MoveTicketFormValues, Ticket } from '@mini-jira/shared';
import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query';
import type { InfiniteData, QueryClient, UseMutationResult } from '@tanstack/react-query';
import { z } from 'zod';

import { apiRequest } from '@/api/client';
import {
  boardQueryKey,
  moreColumnCardsQueryKey,
  PROJECTS_QUERY_KEY,
  ticketQueryKey,
} from '@/api/query-keys';
import { moveBack, moveCard, placeOf } from '@/features/board/lib/move-card';
import type { CardMove, LoadedColumn } from '@/features/board/lib/move-card';

export interface MoveTicketVariables {
  ticketKey: string;
  move: MoveTicketFormValues;
}

interface MoveContext {
  /**
   * Where the card was before the move, to put it back if the server says no: its board place
   * (null when the board isn't loaded or doesn't show the card), and its status on the ticket page.
   */
  origin: CardMove | null;
  previousStatus: Ticket['status'] | undefined;
}

/** One key for every move in a project, so the last one to finish knows it is the last. */
export function moveMutationKey(projectKey: string): readonly unknown[] {
  return ['move-ticket', projectKey];
}

const movedTicketSchema = z.object({ ticketKey: z.string() });

/**
 * Whether a move of this ticket is waiting for the server (CON-1). Until it answers, the ticket on
 * screen is optimistic: the new status with the old `updatedAt`, a version the server never had.
 * The move gives the ticket a new `updatedAt`, so an edit started from the optimistic ticket
 * would be refused as a conflict with the user's own move.
 */
export function useIsTicketMoving(projectKey: string, ticketKey: string): boolean {
  const movesOfTicket = useIsMutating({
    mutationKey: moveMutationKey(projectKey),
    predicate: (mutation) =>
      movedTicketSchema.safeParse(mutation.state.variables).data?.ticketKey === ticketKey,
  });

  return movesOfTicket > 0;
}

/**
 * Whether the same ticket was moved again after `variables`' move, and that move is still
 * waiting for the server. Then the card's place on screen is that later move's, so a refusal of
 * this one must not undo it; the later move puts it back itself if it fails too.
 */
function hasLaterMoveOfSameTicket(
  queryClient: QueryClient,
  projectKey: string,
  variables: MoveTicketVariables,
): boolean {
  const pending = queryClient
    .getMutationCache()
    .findAll({ mutationKey: moveMutationKey(projectKey), status: 'pending' });
  // The failing move itself is still pending while its onError runs.
  const own = pending.find((mutation) => mutation.state.variables === variables);

  return pending.some(
    (mutation) =>
      own !== undefined &&
      mutation.mutationId > own.mutationId &&
      movedTicketSchema.safeParse(mutation.state.variables).data?.ticketKey === variables.ticketKey,
  );
}

/** The board's caches: the first 50 cards per column, and the pages "Load more" added. */
function readLoadedColumns(
  queryClient: QueryClient,
  projectKey: string,
  board: Board,
): { column: BoardColumn; more: InfiniteData<BoardColumn> | undefined; loaded: LoadedColumn }[] {
  return board.columns.map((column) => {
    const more = queryClient.getQueryData<InfiniteData<BoardColumn>>(
      moreColumnCardsQueryKey(projectKey, column.status, column.nextCursor),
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

/** The board's loaded cards as one list per column, or null when the board isn't loaded. */
function loadedBoard(queryClient: QueryClient, projectKey: string): LoadedColumn[] | null {
  const board = queryClient.getQueryData<Board>(boardQueryKey(projectKey));

  return board
    ? readLoadedColumns(queryClient, projectKey, board).map(({ loaded }) => loaded)
    : null;
}

/**
 * Shows a move on the board at once (wireframe 03 C): the card and the column totals. `move`
 * gets the board as it is now, so a move back can start from where other moves put the cards.
 */
function moveOnBoard(
  queryClient: QueryClient,
  projectKey: string,
  move: (columns: LoadedColumn[]) => CardMove,
): void {
  const boardKey = boardQueryKey(projectKey);
  const board = queryClient.getQueryData<Board>(boardKey);

  if (!board) {
    return;
  }

  const columns = readLoadedColumns(queryClient, projectKey, board);
  const loadedColumns = columns.map(({ loaded }) => loaded);
  const moved = moveCard(loadedColumns, move(loadedColumns));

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
      moreColumnCardsQueryKey(projectKey, column.status, column.nextCursor),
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
 * Moves a ticket to another status column (BRD-2) or to another place in its column (BRD-3)
 * through `PATCH .../position` (architecture §10.2): the board drag, the card's ⋯ menu, and the
 * ticket page's status dropdown. The body is the API's: the target `status` and the cards that
 * end up right above (`beforeKey`) and below (`afterKey`) it; neither puts it at the bottom.
 *
 * Optimistic (standards §8.5), because a move is small and the server almost always agrees: the
 * board and the ticket show the new status at once. If the server says no (the ticket was
 * deleted, or the board changed so a neighbour moved away), the card goes back to its place and
 * status, and the caller shows why. Only this card goes back: other moves made meanwhile stay on
 * screen (a snapshot of the whole board would undo them too). When the last running move
 * finishes, the project's data is fetched again, so the order, the totals, and My Projects' open
 * counts come from the server; waiting for the last one keeps an earlier answer from undoing a
 * later move on screen.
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
      const board = loadedBoard(queryClient, projectKey);
      const origin = board && placeOf(board, ticketKey);
      const previousStatus = queryClient.getQueryData<Ticket>(ticketKeyOfQuery)?.status;

      moveOnBoard(queryClient, projectKey, () => ({ ticketKey, ...move }));
      queryClient.setQueryData<Ticket>(ticketKeyOfQuery, (ticket) =>
        ticket ? { ...ticket, status: move.status } : ticket,
      );

      return { origin, previousStatus };
    },
    onError: (_error, variables, context) => {
      if (!context || hasLaterMoveOfSameTicket(queryClient, projectKey, variables)) {
        return;
      }

      const { origin, previousStatus } = context;

      if (origin) {
        moveOnBoard(queryClient, projectKey, (columns) => moveBack(columns, origin));
      }

      if (previousStatus) {
        queryClient.setQueryData<Ticket>(
          ticketQueryKey(projectKey, variables.ticketKey),
          (ticket) => (ticket ? { ...ticket, status: previousStatus } : ticket),
        );
      }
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
