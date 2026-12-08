import type {
  BoardCard,
  BoardColumn as BoardColumnData,
  MoveTicketFormValues,
  Status,
} from '@mini-jira/shared';
import { useDroppable } from '@dnd-kit/core';
import { Loader2Icon } from 'lucide-react';
import { Fragment, useId, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { MovableTicketCard } from '@/features/board/components/movable-ticket-card';
import type { CardFocusTarget } from '@/features/board/components/movable-ticket-card';
import { useMoreColumnCards } from '@/features/board/hooks/use-more-column-cards';
import { columnDropId } from '@/features/board/lib/board-drag';
import type { ColumnDropData, DropTarget } from '@/features/board/lib/board-drag';
import { STATUS_LABELS } from '@/features/tickets/lib/ticket-labels';

/**
 * Where the focus goes after a move by keyboard or menu (BRD-2): the moved card in its new
 * column, so the user can go on from there. A move to the bottom of a column with unloaded cards
 * puts the card out of sight, so then the column's "Load more" gets it (`orLoadMore`).
 */
export interface FocusRequest {
  ticketKey: string;
  status: Status;
  target: CardFocusTarget;
  orLoadMore: boolean;
}

interface BoardColumnProps {
  projectKey: string;
  column: BoardColumnData;
  /** Shown in place of the cards when the column has none (the empty board, wireframe 03 G). */
  emptyState?: ReactNode;
  /** Where the dragged card would land in this column, shown as a dashed slot (wireframe 03 C). */
  dropTarget: DropTarget | null;
  /** The dragged card's height, so the slot it would land in has the same size. */
  dropSlotHeight: number;
  focusRequest: FocusRequest | null;
  onFocusDone: () => void;
  /** A move from a card's ⋯ menu: Move to, Move up, or Move down. */
  onMenuMove: (card: BoardCard, move: MoveTicketFormValues) => void;
}

/** Where the drop slot goes among the cards: right below `beforeKey`, else right above `afterKey`. */
function dropSlotIndex(cards: readonly BoardCard[], { beforeKey, afterKey }: DropTarget): number {
  const beforeIndex = cards.findIndex(({ key }) => key === beforeKey);

  if (beforeIndex !== -1) {
    return beforeIndex + 1;
  }

  const afterIndex = cards.findIndex(({ key }) => key === afterKey);

  return afterIndex === -1 ? cards.length : afterIndex;
}

/**
 * Move up (BRD-3): right above the card above it. Null for the first card.
 */
function moveUp(cards: readonly BoardCard[], index: number): MoveTicketFormValues | null {
  const cardAbove = cards[index - 1];
  const card = cards[index];

  return cardAbove && card
    ? { status: card.status, beforeKey: cards[index - 2]?.key ?? null, afterKey: cardAbove.key }
    : null;
}

/**
 * Move down (BRD-3): right below the card below it. Null for the last loaded card, also when
 * the column has unloaded cards: the request needs a neighbour's key, and the client doesn't
 * know the next one until "Load more" shows it. With only `beforeKey` (the card below is the
 * last loaded one), the server puts the card right below it, above whatever it has next.
 */
function moveDown(cards: readonly BoardCard[], index: number): MoveTicketFormValues | null {
  const cardBelow = cards[index + 1];
  const card = cards[index];

  return cardBelow && card
    ? { status: card.status, beforeKey: cardBelow.key, afterKey: cards[index + 2]?.key ?? null }
    : null;
}

/**
 * The board's first 50 cards and the pages "Load more" added, as one list. A card moved between
 * two requests can come back twice; it is shown once.
 */
function uniqueCards(pages: readonly BoardCard[][]): BoardCard[] {
  const cardsById = new Map(pages.flat().map((card) => [card.id, card]));

  return [...cardsById.values()];
}

/**
 * One status column of the board (wireframe 03 A): the status name and the total number of
 * tickets in it, then its cards in rank order. The cards scroll on their own, so the header
 * stays visible in a long column. "Load more" adds the next 50 cards when there are more. The
 * whole column is a drop area (BRD-2), so a card can also land in an empty column.
 */
export function BoardColumn({
  projectKey,
  column,
  emptyState,
  dropTarget,
  dropSlotHeight,
  focusRequest,
  onFocusDone,
  onMenuMove,
}: BoardColumnProps): ReactElement {
  const headingId = useId();
  const [isMoreRequested, setIsMoreRequested] = useState(false);
  // The first card that "Load more" adds gets focus, so focus isn't lost when the button goes.
  const [firstAddedIndex, setFirstAddedIndex] = useState<number | null>(null);
  const more = useMoreColumnCards({
    projectKey,
    status: column.status,
    firstCursor: column.nextCursor,
    enabled: isMoreRequested,
  });
  const extraPages = more.data?.pages ?? [];
  const cards = uniqueCards([column.items, ...extraPages.map((page) => page.items)]);
  const hasMore = more.data ? more.hasNextPage : column.nextCursor !== null;
  const dropData: ColumnDropData = {
    type: 'column',
    status: column.status,
    lastKey: cards.at(-1)?.key ?? null,
  };
  const { setNodeRef } = useDroppable({ id: columnDropId(column.status), data: dropData });
  const slotIndex = dropTarget ? dropSlotIndex(cards, dropTarget) : -1;
  const focusRequestHere = focusRequest?.status === column.status ? focusRequest : null;
  const requestedIndex = cards.findIndex(({ key }) => key === focusRequestHere?.ticketKey);
  const isLoadMoreFocused =
    focusRequestHere !== null && requestedIndex === -1 && focusRequestHere.orLoadMore && hasMore;

  function focusTargetAt(index: number): CardFocusTarget | undefined {
    if (index === firstAddedIndex) {
      return 'card';
    }

    return index === requestedIndex ? focusRequestHere?.target : undefined;
  }

  /** The focus has landed: forget what asked for it, so it doesn't jump there again. */
  function handleFocused(index: number): void {
    if (index === firstAddedIndex) {
      setFirstAddedIndex(null);
    } else {
      onFocusDone();
    }
  }

  function focusLoadMore(button: HTMLButtonElement | null): void {
    if (button) {
      button.focus();
      onFocusDone();
    }
  }

  function handleLoadMore(): void {
    setFirstAddedIndex(cards.length);

    if (!isMoreRequested) {
      // Turning the query on loads the first extra page.
      setIsMoreRequested(true);
    } else if (more.data) {
      void more.fetchNextPage();
    } else {
      // The first extra page failed: ask for it again.
      void more.refetch();
    }
  }

  return (
    <section ref={setNodeRef} aria-labelledby={headingId} className={COLUMN_CLASSES}>
      <h2
        id={headingId}
        className="flex items-baseline justify-between gap-2 px-3 pt-3 pb-2 text-sm font-medium"
      >
        {/* The {' '} keep the words apart for screen readers ("To Do 12 tickets"). */}
        {STATUS_LABELS[column.status]}{' '}
        <span className="text-muted-foreground tabular-nums">
          {column.total}{' '}
          <span className="sr-only">{column.total === 1 ? 'ticket' : 'tickets'}</span>
        </span>
      </h2>
      {/* relative: the screen-reader-only text (position absolute) stays inside the scrolling area;
          without it, the text of the last cards would stretch the whole page. */}
      <div className="relative flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pt-1 pb-3">
        {cards.length === 0 && !dropTarget ? (
          emptyState
        ) : (
          <ul className="flex flex-col gap-2">
            {cards.map((card, index) => {
              const up = moveUp(cards, index);
              const down = moveDown(cards, index);

              return (
                <Fragment key={card.id}>
                  {index === slotIndex && <DropSlot height={dropSlotHeight} />}
                  <MovableTicketCard
                    projectKey={projectKey}
                    card={card}
                    previousKey={cards[index - 1]?.key ?? null}
                    nextKey={cards[index + 1]?.key ?? null}
                    focusTarget={focusTargetAt(index)}
                    onFocused={() => {
                      handleFocused(index);
                    }}
                    onMoveTo={(status) => {
                      onMenuMove(card, { status });
                    }}
                    onMoveUp={
                      up &&
                      (() => {
                        onMenuMove(card, up);
                      })
                    }
                    onMoveDown={
                      down &&
                      (() => {
                        onMenuMove(card, down);
                      })
                    }
                  />
                </Fragment>
              );
            })}
            {slotIndex === cards.length && <DropSlot height={dropSlotHeight} />}
          </ul>
        )}
        {more.isError && (
          <p role="alert" className="text-center text-sm">
            Couldn&apos;t load more tickets. Try again.
          </p>
        )}
        {hasMore && (
          <Button
            ref={isLoadMoreFocused ? focusLoadMore : undefined}
            variant="outline"
            className="bg-background"
            disabled={more.isFetching}
            onClick={handleLoadMore}
          >
            {more.isFetching ? (
              <>
                <Loader2Icon aria-hidden="true" className="motion-safe:animate-spin" />
                Loading…
              </>
            ) : (
              <>
                {/* Four columns can each have the button: the name says which one. */}
                Load more <span className="sr-only">{STATUS_LABELS[column.status]} tickets</span>
              </>
            )}
          </Button>
        )}
      </div>
    </section>
  );
}

/**
 * The dashed slot where a dragged card would land (wireframe 03 C). Screen readers hear the drag
 * announcements instead.
 */
function DropSlot({ height }: { height: number }): ReactElement {
  return (
    <li
      aria-hidden="true"
      // shrink-0: a long column must not squeeze the empty slot to nothing.
      className="shrink-0 rounded-lg border-2 border-dashed border-primary bg-background/60"
      style={{ height }}
    />
  );
}

/**
 * The column's frame, shared with the loading placeholder so both line up. The height fills
 * the screen below the project header (13.125rem: top bar, page padding, header, and the room
 * under the board), with a floor so a short window still shows a few cards. `relative` keeps the
 * heading's screen-reader-only text inside the column. Below 1024px a column keeps a usable
 * width (at most 80% of the screen, so the next one peeks in) and the board scrolls sideways
 * (wireframe 03 H); from 1024px the four share the width.
 */
export const COLUMN_CLASSES =
  'relative flex h-[max(20rem,calc(100dvh-13.125rem))] w-[min(18rem,80vw)] shrink-0 snap-start flex-col rounded-lg bg-muted lg:w-auto lg:min-w-0 lg:flex-1';
