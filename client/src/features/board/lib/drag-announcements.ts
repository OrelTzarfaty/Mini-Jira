import type { MoveTicketFormValues } from '@mini-jira/shared';
import type { Active, Announcements, Over, ScreenReaderInstructions } from '@dnd-kit/core';

import { draggedCard, dropTargetFor, isSameDropTarget } from '@/features/board/lib/board-drag';
import type { DropTarget } from '@/features/board/lib/board-drag';
import { STATUS_LABELS } from '@/features/tickets/lib/ticket-labels';

/** Read out when a card gets the focus (wireframe 03 D). */
export const DRAG_INSTRUCTIONS: ScreenReaderInstructions = {
  draggable:
    'To move this ticket, press Space, choose a column and a place with the arrow keys, then press Space again to drop it. Press Escape to cancel. The ticket’s actions menu can move it too.',
};

/** A card's place in the board's words: "To Do, below WEB-3" (also for the ⋯ menu's moves). */
export function placeIn({ status, beforeKey, afterKey }: MoveTicketFormValues): string {
  const column = STATUS_LABELS[status];

  if (beforeKey) {
    return `${column}, below ${beforeKey}`;
  }

  return afterKey ? `${column}, above ${afterKey}` : column;
}

/**
 * Where the card is now, said only when that changed. dnd-kit also reports a move right after
 * the pick-up, and again on every pointer move; saying "where it started" then would cut off
 * "Picked up ..." and repeat itself.
 */
function whereItIs(
  active: Active,
  over: Over | null,
  previousTarget: DropTarget | null,
): string | undefined {
  const card = draggedCard(active);
  const target = dropTargetFor(active, over);

  if (!card || isSameDropTarget(target, previousTarget)) {
    return undefined;
  }

  return target
    ? `${card.key} is over ${placeIn(target)}.`
    : `${card.key} is back in ${STATUS_LABELS[card.status]}, where it started.`;
}

/**
 * What screen readers hear during a drag (BRD-2, BRD-3, WCAG 4.1.3), in the board's words. A
 * reorder says the same: the column and the card it lands below or above. dnd-kit
 * says them in its own live region. `currentTarget` is where the card would land right now, the
 * place the board shows (before this event changes it), so the drop message matches what
 * happens and an unchanged place isn't said again.
 */
export function dragAnnouncements(currentTarget: () => DropTarget | null): Announcements {
  return {
    onDragStart: ({ active }) => {
      const card = draggedCard(active);

      return card ? `Picked up ${card.key} in ${STATUS_LABELS[card.status]}.` : undefined;
    },
    // Both: a column that scrolls under the card reports the card under it after the move.
    onDragMove: ({ active, over }) => whereItIs(active, over, currentTarget()),
    onDragOver: ({ active, over }) => whereItIs(active, over, currentTarget()),
    onDragEnd: ({ active }) => {
      const card = draggedCard(active);
      const target = currentTarget();

      if (!card) {
        return undefined;
      }

      return target
        ? `${card.key} moved to ${placeIn(target)}.`
        : `${card.key} was not moved. It stays in ${STATUS_LABELS[card.status]}.`;
    },
    onDragCancel: ({ active }) => {
      const card = draggedCard(active);

      return card
        ? `Moving ${card.key} was cancelled. It stays in ${STATUS_LABELS[card.status]}.`
        : undefined;
    },
  };
}
