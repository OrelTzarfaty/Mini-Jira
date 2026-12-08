import { boardCardSchema, BOARD_STATUSES, Status } from '@mini-jira/shared';
import type { BoardCard } from '@mini-jira/shared';
import { closestCenter, pointerWithin } from '@dnd-kit/core';
import type {
  Active,
  ClientRect,
  CollisionDetection,
  DroppableContainer,
  KeyboardCoordinateGetter,
  Over,
  UniqueIdentifier,
} from '@dnd-kit/core';
import { z } from 'zod';

// BRD-2: the facts dnd-kit carries for the board. dnd-kit types them as `any`, so they are
// parsed (standards §5) instead of trusted.

/** What a dragged card carries: the card itself, for the lifted copy and the announcements. */
const dragDataSchema = z.object({ card: boardCardSchema });

/** What a card under the dragged one knows: its column and the cards above and below it. */
const cardDropDataSchema = z.object({
  type: z.literal('card'),
  status: z.enum(Status),
  ticketKey: z.string(),
  previousKey: z.string().nullable(),
  nextKey: z.string().nullable(),
});

/** What a column knows: its status and its last loaded card, for a drop below every card. */
const columnDropDataSchema = z.object({
  type: z.literal('column'),
  status: z.enum(Status),
  lastKey: z.string().nullable(),
});

const dropDataSchema = z.discriminatedUnion('type', [cardDropDataSchema, columnDropDataSchema]);

export type DragData = z.infer<typeof dragDataSchema>;
export type CardDropData = z.infer<typeof cardDropDataSchema>;
export type ColumnDropData = z.infer<typeof columnDropDataSchema>;
type DropData = z.infer<typeof dropDataSchema>;

/** The dragged card, or null if dnd-kit carries something else. */
export function draggedCard(active: Pick<Active, 'data'>): BoardCard | null {
  return dragDataSchema.safeParse(active.data.current).data?.card ?? null;
}

function dropData(container: Pick<DroppableContainer, 'data'>): DropData | null {
  return dropDataSchema.safeParse(container.data.current).data ?? null;
}

/** A column's droppable id, kept apart from the cards' ids (their ticket keys). */
export function columnDropId(status: Status): string {
  return `column:${status}`;
}

/**
 * Where a drop would put the card, in the position API's words (BRD-2): the target column, the
 * card that ends up right above it (`beforeKey`), and the one right below it (`afterKey`).
 */
export interface DropTarget {
  status: Status;
  beforeKey: string | null;
  afterKey: string | null;
}

function centerY(rect: ClientRect): number {
  return rect.top + rect.height / 2;
}

/**
 * Whether the target is where the card already is: in its own column, right next to itself
 * (the neighbours of the card under it still count the dragged card).
 */
function isStartingPlace(card: BoardCard, target: DropTarget): boolean {
  return (
    target.status === card.status && (target.beforeKey === card.key || target.afterKey === card.key)
  );
}

/**
 * The drop target for the card being dragged over `over`, or null when the drop wouldn't move
 * it: nothing under it, or the place it started from. Over a card, the dragged card goes above
 * or below it, whichever side its middle is on; over a column's empty space, below its last
 * loaded card. So a drop at the end of a column with unloaded cards lands right below the last
 * card the user sees, not after cards they can't see. The target may be the card's own column:
 * that reorders it (BRD-3).
 */
export function dropTargetFor(active: Active, over: Over | null): DropTarget | null {
  const card = draggedCard(active);
  const data = over ? dropData(over) : null;

  if (!card || !over || !data) {
    return null;
  }

  let target: DropTarget;

  if (data.type === 'column') {
    target = { status: data.status, beforeKey: data.lastKey, afterKey: null };
  } else {
    const draggedRect = active.rect.current.translated;
    const isBelow = draggedRect !== null && centerY(draggedRect) > centerY(over.rect);

    target = isBelow
      ? { status: data.status, beforeKey: data.ticketKey, afterKey: data.nextKey }
      : { status: data.status, beforeKey: data.previousKey, afterKey: data.ticketKey };
  }

  return isStartingPlace(card, target) ? null : target;
}

/** Whether two drop targets are the same place, so the board only re-renders on a change. */
export function isSameDropTarget(a: DropTarget | null, b: DropTarget | null): boolean {
  return a?.status === b?.status && a?.beforeKey === b?.beforeKey && a?.afterKey === b?.afterKey;
}

function containersOfType(
  containers: readonly DroppableContainer[],
  type: DropData['type'],
): DroppableContainer[] {
  return containers.filter((container) => dropData(container)?.type === type);
}

/**
 * Which droppable the dragged card is over: first the column (the one under the pointer, or the
 * nearest one for the keyboard), then the nearest other card in that column, or the column
 * itself when it has no other card. Choosing the column first keeps a card from snapping to a
 * card in a neighbouring column.
 */
export const boardCollisionDetection: CollisionDetection = (args) => {
  const columnArgs = {
    ...args,
    droppableContainers: containersOfType(args.droppableContainers, 'column'),
  };
  const [pointedColumn] = args.pointerCoordinates ? pointerWithin(columnArgs) : [];
  const column = pointedColumn ?? closestCenter(columnArgs)[0];
  const columnContainer = columnArgs.droppableContainers.find(({ id }) => id === column?.id);
  const status = columnContainer ? dropData(columnContainer)?.status : undefined;

  if (!column || !status) {
    return [];
  }

  const cardsInColumn = containersOfType(args.droppableContainers, 'card').filter(
    (container) => container.id !== args.active.id && dropData(container)?.status === status,
  );
  const [nearestCard] = closestCenter({ ...args, droppableContainers: cardsInColumn });

  return [nearestCard ?? column];
};

// How far past a card's edge a keyboard step puts the dragged card's middle: just enough to be
// on that side of it.
const KEYBOARD_STEP_PAST_EDGE_PX = 1;

/** The rectangles of the given cards that dnd-kit measured, from the top of the column down. */
function cardRectsFromTop(
  containers: readonly DroppableContainer[],
  rectFor: (id: UniqueIdentifier) => ClientRect | undefined,
): ClientRect[] {
  return containers.flatMap(({ id }) => rectFor(id) ?? []).sort((a, b) => a.top - b.top);
}

/**
 * The keyboard drag (BRD-2, wireframe 03 D): ← and → jump to the middle of the next column,
 * ↑ and ↓ step past the next card in the column, so every key press means one place. dnd-kit
 * moves the dragged card to the returned top-left corner and finds the drop target from there.
 */
export const boardKeyboardCoordinates: KeyboardCoordinateGetter = (event, { context }) => {
  const { active, collisionRect, droppableContainers, droppableRects, over } = context;

  if (!active || !collisionRect) {
    return undefined;
  }

  const containers = droppableContainers.getEnabled();
  // dnd-kit measures the drop areas one render after the pick-up; a key pressed before that
  // measures the area itself, so the first arrow press is never lost.
  const rectFor = (id: UniqueIdentifier): ClientRect | undefined =>
    droppableRects.get(id) ?? droppableContainers.get(id)?.node.current?.getBoundingClientRect();
  const overData = over ? dropData(over) : null;
  const currentStatus = overData?.status ?? draggedCard(active)?.status;
  const middleY = centerY(collisionRect);

  switch (event.code) {
    case 'ArrowLeft':
    case 'ArrowRight': {
      const currentIndex = BOARD_STATUSES.findIndex((status) => status === currentStatus);
      const step = event.code === 'ArrowRight' ? 1 : -1;
      const nextStatus = BOARD_STATUSES[currentIndex + step];
      const nextRect = nextStatus ? rectFor(columnDropId(nextStatus)) : undefined;

      if (!nextRect) {
        return undefined;
      }
      event.preventDefault();

      return {
        x: nextRect.left + (nextRect.width - collisionRect.width) / 2,
        y: collisionRect.top,
      };
    }
    case 'ArrowUp':
    case 'ArrowDown': {
      const cardRects = cardRectsFromTop(
        containersOfType(containers, 'card').filter(
          (container) =>
            container.id !== active.id && dropData(container)?.status === currentStatus,
        ),
        rectFor,
      );
      const isDown = event.code === 'ArrowDown';
      const nextRect = isDown
        ? // ">=": a card whose middle is level with the dragged card's is still below it (as in
          // dropTargetFor), so ↓ goes past it.
          cardRects.find((rect) => centerY(rect) >= middleY)
        : cardRects.findLast((rect) => centerY(rect) < middleY);

      if (!nextRect) {
        return undefined;
      }
      event.preventDefault();
      const newMiddleY = isDown
        ? nextRect.top + nextRect.height + KEYBOARD_STEP_PAST_EDGE_PX
        : nextRect.top - KEYBOARD_STEP_PAST_EDGE_PX;

      return { x: collisionRect.left, y: newMiddleY - collisionRect.height / 2 };
    }
    default:
      return undefined;
  }
};
