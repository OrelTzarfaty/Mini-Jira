import { Status } from '@mini-jira/shared';
import type { BoardCard, BoardColumn as BoardColumnData } from '@mini-jira/shared';
import {
  DndContext,
  DragOverlay,
  KeyboardCode,
  KeyboardSensor,
  MeasuringStrategy,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type {
  DragEndEvent,
  DragMoveEvent,
  DragOverEvent,
  DragStartEvent,
  KeyboardSensorOptions,
  MeasuringConfiguration,
  MouseSensorOptions,
  TouchSensorOptions,
} from '@dnd-kit/core';
import { useState } from 'react';
import type { ReactElement, ReactNode } from 'react';

import { ToastMessage } from '@/components/toast-message';
import { BoardColumn } from '@/features/board/components/board-column';
import { TicketCardPreview } from '@/features/board/components/ticket-card';
import { useBoardMoves } from '@/features/board/hooks/use-board-moves';
import {
  boardCollisionDetection,
  boardKeyboardCoordinates,
  draggedCard,
  dropTargetFor,
  isSameDropTarget,
} from '@/features/board/lib/board-drag';
import type { DropTarget } from '@/features/board/lib/board-drag';
import { DRAG_INSTRUCTIONS, dragAnnouncements } from '@/features/board/lib/drag-announcements';

// A mouse drag starts after 5px, so a click still opens the ticket.
const MOUSE_SENSOR_OPTIONS: MouseSensorOptions = { activationConstraint: { distance: 5 } };
// On a phone a drag starts with a long press (250 ms, moving less than 5px), so a swipe still
// scrolls the board sideways (wireframe 03 H).
const TOUCH_SENSOR_OPTIONS: TouchSensorOptions = {
  activationConstraint: { delay: 250, tolerance: 5 },
};
// Wireframe 03 D: Space picks the card up and drops it, Escape cancels. Enter keeps opening the
// ticket, so it only drops (it never starts a drag), and Tab cancels instead of dropping where
// the card happens to be.
const KEYBOARD_SENSOR_OPTIONS: KeyboardSensorOptions = {
  keyboardCodes: {
    start: [KeyboardCode.Space],
    cancel: [KeyboardCode.Esc, KeyboardCode.Tab],
    end: [KeyboardCode.Space, KeyboardCode.Enter],
  },
  coordinateGetter: boardKeyboardCoordinates,
};
// The drop slot pushes the cards below it down, so they are measured again while dragging.
const MEASURING: MeasuringConfiguration = {
  droppable: { strategy: MeasuringStrategy.Always },
};

interface Drag {
  card: BoardCard;
  /**
   * The card's height, for the slot where it would land. dnd-kit measures the card just after
   * the pick-up, so it is 0 until the first move event.
   */
  height: number;
  target: DropTarget | null;
}

interface BoardColumnsProps {
  projectKey: string;
  columns: readonly BoardColumnData[];
  /** Shown in To Do when the board has no tickets at all (wireframe 03 G). */
  emptyState?: ReactNode;
  className: string;
}

/**
 * The board's columns and moving cards between them (BRD-2) and inside one (BRD-3), wireframe
 * 03 C and D: drag with the mouse, a long press on a phone, or the keyboard, or use a card's ⋯
 * menu. The card moves at once and the server is told in the background; if it says no, the
 * card goes back and a message says why. Dropping a card where it started changes nothing.
 */
export function BoardColumns({
  projectKey,
  columns,
  emptyState,
  className,
}: BoardColumnsProps): ReactElement {
  const moves = useBoardMoves(projectKey);
  const [drag, setDrag] = useState<Drag | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, MOUSE_SENSOR_OPTIONS),
    useSensor(TouchSensor, TOUCH_SENSOR_OPTIONS),
    useSensor(KeyboardSensor, KEYBOARD_SENSOR_OPTIONS),
  );

  function handleDragStart({ active }: DragStartEvent): void {
    const card = draggedCard(active);

    if (card) {
      moves.clearFocusRequest();
      setDrag({ card, height: active.rect.current.initial?.height ?? 0, target: null });
    }
  }

  function handleDragMove({ active, over }: DragMoveEvent | DragOverEvent): void {
    const target = dropTargetFor(active, over);
    const measuredHeight = active.rect.current.initial?.height;

    setDrag((current) => {
      if (!current) {
        return current;
      }

      const height = measuredHeight ?? current.height;

      return isSameDropTarget(current.target, target) && height === current.height
        ? current
        : { ...current, target, height };
    });
  }

  // The card lands where the slot was shown, so the drop matches what the user saw.
  function handleDragEnd({ activatorEvent }: DragEndEvent): void {
    setDrag(null);

    if (drag?.target) {
      // After a keyboard drop the focus follows the card; a mouse drop doesn't move it.
      const focusTarget = activatorEvent instanceof KeyboardEvent ? 'card' : null;
      moves.moveCard(drag.card, drag.target, focusTarget);
    }
  }

  return (
    <>
      <DndContext
        sensors={sensors}
        collisionDetection={boardCollisionDetection}
        measuring={MEASURING}
        accessibility={{
          announcements: dragAnnouncements(() => drag?.target ?? null),
          screenReaderInstructions: DRAG_INSTRUCTIONS,
        }}
        onDragStart={handleDragStart}
        // Also on "over": when a column scrolls under a resting card, dnd-kit reports the new
        // card under it after the move event.
        onDragMove={handleDragMove}
        onDragOver={handleDragMove}
        onDragEnd={handleDragEnd}
        onDragCancel={() => {
          setDrag(null);
        }}
      >
        <div className={className}>
          {columns.map((column) => (
            <BoardColumn
              key={column.status}
              projectKey={projectKey}
              column={column}
              emptyState={column.status === Status.TODO ? emptyState : undefined}
              dropTarget={drag?.target?.status === column.status ? drag.target : null}
              dropSlotHeight={drag?.height ?? 0}
              focusRequest={moves.focusRequest}
              onFocusDone={moves.clearFocusRequest}
              onMenuMove={(card, move) => {
                // The ⋯ menu: focus back on the card's ⋯ in its new place.
                moves.moveCard(card, move, 'menu');
              }}
            />
          ))}
        </div>
        {/* No drop animation: it would fly the card back to where it started before it
            appears in its new column. */}
        <DragOverlay dropAnimation={null}>
          {drag && <TicketCardPreview card={drag.card} />}
        </DragOverlay>
      </DndContext>
      <ToastMessage tone="error" message={moves.moveError} onDismiss={moves.dismissMoveError} />
      {/* Always in the page, so the message is read when it changes. */}
      <p role="status" className="sr-only">
        {moves.menuMoveMessage}
      </p>
    </>
  );
}
