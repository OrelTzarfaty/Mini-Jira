import { ErrorCode } from '@mini-jira/shared';
import type { BoardCard, MoveTicketFormValues } from '@mini-jira/shared';
import { useState } from 'react';

import { ApiError, isNotFoundError } from '@/api/api-error';
import { useMoveTicketMutation } from '@/features/board/hooks/use-move-ticket-mutation';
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
  /** Moves the card (optimistic, BRD-2). */
  moveCard: (card: BoardCard, move: MoveTicketFormValues) => void;
  /** The last refused move's message (wireframe 03 C); it stays until dismissed or a new move. */
  moveError: string | null;
  dismissMoveError: () => void;
}

/** The board's moves: the request and the error message. */
export function useBoardMoves(projectKey: string): BoardMoves {
  const moveTicket = useMoveTicketMutation(projectKey);
  const [moveError, setMoveError] = useState<string | null>(null);

  function moveCard(card: BoardCard, move: MoveTicketFormValues): void {
    setMoveError(null);

    // mutateAsync, not mutate: its rejection arrives for every move, also when the user made
    // another one meanwhile (mutate's own callbacks only run for the latest).
    void moveTicket.mutateAsync({ ticketKey: card.key, move }).catch((error: unknown) => {
      setMoveError(moveErrorMessage(card.key, error));
    });
  }

  return {
    moveCard,
    moveError,
    dismissMoveError: () => {
      setMoveError(null);
    },
  };
}
