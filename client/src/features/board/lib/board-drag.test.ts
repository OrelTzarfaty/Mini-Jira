import { Status } from '@mini-jira/shared';
import type { Active, ClientRect, Over } from '@dnd-kit/core';
import { describe, expect, it } from 'vitest';

import { dropTargetFor } from '@/features/board/lib/board-drag';
import type { CardDropData, ColumnDropData } from '@/features/board/lib/board-drag';
import { buildBoardCard } from '@/test/board';

const CARD_HEIGHT = 80;

function rectAt(top: number): ClientRect {
  return { top, left: 0, width: 200, height: CARD_HEIGHT, right: 200, bottom: top + CARD_HEIGHT };
}

/** WEB-1 (in To Do) being dragged, with its middle at `top` + 40. */
function dragged(top: number): Active {
  return {
    id: 'WEB-1',
    data: { current: { card: buildBoardCard(1) } },
    rect: { current: { initial: rectAt(0), translated: rectAt(top) } },
  };
}

function over(data: CardDropData | ColumnDropData, top = 100): Over {
  return { id: 'over', rect: rectAt(top), disabled: false, data: { current: data } };
}

/** A To Do card WEB-<number>, between the given neighbours. */
function cardData(
  number: number,
  previousKey: string | null,
  nextKey: string | null,
): CardDropData {
  return { type: 'card', status: Status.TODO, ticketKey: `WEB-${number}`, previousKey, nextKey };
}

describe('dropTargetFor (BRD-3 reorder inside a column)', () => {
  // To Do: WEB-1, WEB-2, WEB-3. WEB-2 sits at top 100.
  it('BRD-3: below a card of its own column, the card goes right below it', () => {
    expect(dropTargetFor(dragged(130), over(cardData(2, 'WEB-1', 'WEB-3')))).toEqual({
      status: Status.TODO,
      beforeKey: 'WEB-2',
      afterKey: 'WEB-3',
    });
  });

  it('BRD-3: above the card right below it is where it started: no move (null)', () => {
    expect(dropTargetFor(dragged(70), over(cardData(2, 'WEB-1', 'WEB-3')))).toBeNull();
  });

  it('BRD-3: below the card right above it is where it started: no move (null)', () => {
    // To Do: WEB-3, WEB-1. Dragging WEB-1 over the lower half of WEB-3.
    expect(dropTargetFor(dragged(130), over(cardData(3, null, 'WEB-1')))).toBeNull();
  });

  it('BRD-3: above the top card of its column, the card goes to the top', () => {
    // To Do: WEB-2, WEB-3, WEB-1.
    expect(dropTargetFor(dragged(70), over(cardData(2, null, 'WEB-3')))).toEqual({
      status: Status.TODO,
      beforeKey: null,
      afterKey: 'WEB-2',
    });
  });

  it('BRD-3: its own column with no other card is where it started (null)', () => {
    const column: ColumnDropData = { type: 'column', status: Status.TODO, lastKey: 'WEB-1' };

    expect(dropTargetFor(dragged(130), over(column))).toBeNull();
  });

  it('BRD-2: another column still moves the card there', () => {
    const column: ColumnDropData = { type: 'column', status: Status.DONE, lastKey: null };

    expect(dropTargetFor(dragged(130), over(column))).toEqual({
      status: Status.DONE,
      beforeKey: null,
      afterKey: null,
    });
  });
});
