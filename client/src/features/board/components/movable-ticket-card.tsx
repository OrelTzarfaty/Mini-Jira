import type { BoardCard } from '@mini-jira/shared';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import type { ReactElement } from 'react';

import { TicketCard } from '@/features/board/components/ticket-card';
import type { CardDropData, DragData } from '@/features/board/lib/board-drag';

/** Which part of a card gets the focus: the card itself ("Load more" focuses the first added). */
export type CardFocusTarget = 'card';

interface MovableTicketCardProps {
  projectKey: string;
  card: BoardCard;
  /** The keys of the cards above and below it in its column, for a drop next to it. */
  previousKey: string | null;
  nextKey: string | null;
  /** Puts the focus here once the card is on screen, then calls onFocused. */
  focusTarget?: CardFocusTarget;
  onFocused: () => void;
}

/**
 * A board card that can be dragged and dropped on (BRD-2): the card is the drag handle (mouse,
 * or a long press on a phone).
 * While it is dragged, its place shows an empty dashed slot (wireframe 03 C); the link stays in
 * the page underneath, so a keyboard drag keeps its focus.
 */
export function MovableTicketCard({
  projectKey,
  card,
  previousKey,
  nextKey,
  focusTarget,
  onFocused,
}: MovableTicketCardProps): ReactElement {
  const dropData: CardDropData = {
    type: 'card',
    status: card.status,
    ticketKey: card.key,
    previousKey,
    nextKey,
  };
  const dragData: DragData = { card };
  const droppable = useDroppable({ id: card.key, data: dropData });
  const draggable = useDraggable({ id: card.key, data: dragData });

  function focusOnce(element: HTMLElement | null): void {
    if (element) {
      element.focus();
      onFocused();
    }
  }

  return (
    <li
      ref={(element) => {
        draggable.setNodeRef(element);
        droppable.setNodeRef(element);
      }}
      className="relative"
    >
      <TicketCard
        projectKey={projectKey}
        card={card}
        ref={(element) => {
          draggable.setActivatorNodeRef(element);

          if (focusTarget === 'card') {
            focusOnce(element);
          }
        }}
        // Only the listeners and the instructions: dnd-kit's role="button" would hide that the
        // card is a link.
        dragHandleProps={{
          ...draggable.listeners,
          'aria-describedby': draggable.attributes['aria-describedby'],
        }}
      />
      {draggable.isDragging && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-lg border border-dashed border-input bg-muted"
        />
      )}
    </li>
  );
}
