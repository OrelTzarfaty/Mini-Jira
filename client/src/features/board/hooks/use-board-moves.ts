import { ErrorCode } from '@mini-jira/shared';
import type { BoardCard, MoveTicketFormValues } from '@mini-jira/shared';
import { useState } from 'react';

import { ApiError, isNotFoundError } from '@/api/api-error';
import type { FocusRequest } from '@/features/board/components/board-column';
import type { CardFocusTarget } from '@/features/board/components/movable-ticket-card';
import { useMoveTicketMutation } from '@/features/board/hooks/use-move-ticket-mutation';
import { placeIn } from '@/features/board/lib/drag-announcements';
import { serverErrorMessage } from '@/lib/show-server-error';

/** Why the server refused a move, in the words of wireframe 03 C. */
export function moveErrorMessage(ticketKey: string, error: unknown): string {
  if (isNotFoundError(error)) {
    return `Couldn't move ${ticketKey} — it was deleted by someone else.`;
  }

  // A neighbour the client sent isn't in the target column any more: the board is out of date.
  if (error instanceof ApiError && error.code === ErrorCode.VALIDATION_ERROR) {
    return `Couldn't move ${ticketKey} — the board changed meanwhile. Try again.`;
  }

  return `Couldn't move ${ticketKey}. ${serverErrorMessage(error instanceof Error ? error : new Error())}`;
}

interface BoardMoves {
  /**
   * Moves the card (optimistic, BRD-2). `focusTarget` is set for a keyboard drag or a menu move:
   * the focus follows the card to its new place, and back if the server says no.
   */
  moveCard: (
    card: BoardCard,
    move: MoveTicketFormValues,
    focusTarget: CardFocusTarget | null,
  ) => void;
  /** The last refused move's message (wireframe 03 C); it stays until dismissed or a new move. */
  moveError: string | null;
  dismissMoveError: () => void;
  /**
   * What screen readers hear after a ⋯ menu move (WCAG 4.1.3): the focus goes back to the same
   * ⋯ button, so without it they wouldn't know where the card went. A drag has dnd-kit's own.
   */
  menuMoveMessage: string | null;
  focusRequest: FocusRequest | null;
  clearFocusRequest: () => void;
}

/** The board's moves: the request, the error message, and where the focus goes after one. */
export function useBoardMoves(projectKey: string): BoardMoves {
  const moveTicket = useMoveTicketMutation(projectKey);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
  const [menuMoveMessage, setMenuMoveMessage] = useState<string | null>(null);

  function moveCard(
    card: BoardCard,
    move: MoveTicketFormValues,
    focusTarget: CardFocusTarget | null,
  ): void {
    setMoveError(null);
    setMenuMoveMessage(focusTarget === 'menu' ? `${card.key} moved to ${placeIn(move)}.` : null);

    if (focusTarget) {
      const hasNeighbors = Boolean(move.beforeKey ?? move.afterKey);
      setFocusRequest({
        ticketKey: card.key,
        status: move.status,
        target: focusTarget,
        orLoadMore: !hasNeighbors,
      });
    }

    // mutateAsync, not mutate: its rejection arrives for every move, also when the user made
    // another one meanwhile (mutate's own callbacks only run for the latest).
    void moveTicket.mutateAsync({ ticketKey: card.key, move }).catch((error: unknown) => {
      setMoveError(moveErrorMessage(card.key, error));
      setMenuMoveMessage(null);

      if (focusTarget) {
        setFocusRequest({
          ticketKey: card.key,
          status: card.status,
          target: focusTarget,
          orLoadMore: false,
        });
      }
    });
  }

  return {
    moveCard,
    moveError,
    menuMoveMessage,
    dismissMoveError: () => {
      setMoveError(null);
    },
    focusRequest,
    clearFocusRequest: () => {
      setFocusRequest(null);
    },
  };
}
