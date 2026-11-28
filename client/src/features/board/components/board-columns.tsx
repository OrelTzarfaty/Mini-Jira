import { Status } from '@mini-jira/shared';
import type { BoardCard, BoardColumn as BoardColumnData } from '@mini-jira/shared';
import {
  DndContext,
  DragOverlay,
  MeasuringStrategy,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type {
  DragMoveEvent,
  DragOverEvent,
  DragStartEvent,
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
  draggedCard,
  dropTargetFor,
  isSameDropTarget,
} from '@/features/board/lib/board-drag';
import type { DropTarget } from '@/features/board/lib/board-drag';

// A mouse drag starts after 5px, so a click still opens the ticket.
const MOUSE_SENSOR_OPTIONS: MouseSensorOptions = { activationConstraint: { distance: 5 } };
// On a phone a drag starts with a long press (250 ms, moving less than 5px), so a swipe still
// scrolls the board sideways (wireframe 03 H).
const TOUCH_SENSOR_OPTIONS: TouchSensorOptions = {
  activationConstraint: { delay: 250, tolerance: 5 },
};
// The drop slot pushes the cards below it down, so they are measured again while dragging.
const MEASURING: MeasuringConfiguration = {
  droppable: { strategy: MeasuringStrategy.Always },
};

interface Drag {
  card: BoardCard;
  /** The card's height, for the slot where it would land. */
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
 * The board's columns and moving cards between them (BRD-2, wireframe 03 C): drag with the mouse
 * or a long press on a phone. The card moves at once and the server is told in the background;
 * if it says no, the card goes back and a message says why. Dropping a card in its own column
 * changes nothing (reordering is BRD-3).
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
  );

  function handleDragStart({ active }: DragStartEvent): void {
    const card = draggedCard(active);

    if (card) {
      setDrag({ card, height: active.rect.current.initial?.height ?? 0, target: null });
    }
  }

  function handleDragMove({ active, over }: DragMoveEvent | DragOverEvent): void {
    const target = dropTargetFor(active, over);

    setDrag((current) =>
      current && !isSameDropTarget(current.target, target) ? { ...current, target } : current,
    );
  }

  // The card lands where the slot was shown, so the drop matches what the user saw.
  function handleDragEnd(): void {
    setDrag(null);

    if (drag?.target) {
      moves.moveCard(drag.card, drag.target);
    }
  }

  return (
    <>
      <DndContext
        sensors={sensors}
        collisionDetection={boardCollisionDetection}
        measuring={MEASURING}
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
    </>
  );
}
