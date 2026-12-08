import { Status } from '@mini-jira/shared';
import type { BoardCard } from '@mini-jira/shared';
import { describe, expect, it } from 'vitest';

import { moveBack, moveCard, placeOf } from '@/features/board/lib/move-card';
import type { LoadedColumn } from '@/features/board/lib/move-card';
import { buildBoardCard } from '@/test/board';

function column(status: Status, pages: BoardCard[][], hasMore = false): LoadedColumn {
  return { status, total: pages.flat().length, pages, hasMore };
}

/** The keys per column, page by page, to compare boards at a glance. */
function keysOf(columns: readonly LoadedColumn[] | null): Record<string, string[][]> | null {
  return (
    columns &&
    Object.fromEntries(
      columns.map(({ status, pages }) => [status, pages.map((page) => page.map(({ key }) => key))]),
    )
  );
}

const TODO_CARDS = [buildBoardCard(1), buildBoardCard(2)];
const IN_PROGRESS_CARDS = [3, 4, 5].map((number) =>
  buildBoardCard(number, { status: Status.IN_PROGRESS }),
);

function board(): LoadedColumn[] {
  return [column(Status.TODO, [TODO_CARDS]), column(Status.IN_PROGRESS, [IN_PROGRESS_CARDS])];
}

describe('moveCard (BRD-2 optimistic move)', () => {
  it('BRD-2: puts the card right below beforeKey, with its new status, and changes both totals', () => {
    const moved = moveCard(board(), {
      ticketKey: 'WEB-1',
      status: Status.IN_PROGRESS,
      beforeKey: 'WEB-3',
      afterKey: 'WEB-4',
    });

    expect(keysOf(moved)).toEqual({
      [Status.TODO]: [['WEB-2']],
      [Status.IN_PROGRESS]: [['WEB-3', 'WEB-1', 'WEB-4', 'WEB-5']],
    });
    expect(moved?.map(({ total }) => total)).toEqual([1, 4]);
    expect(moved?.[1]?.pages[0]?.[1]?.status).toBe(Status.IN_PROGRESS);
  });

  it('BRD-2: with only afterKey, puts the card right above it (the top of the column)', () => {
    const moved = moveCard(board(), {
      ticketKey: 'WEB-2',
      status: Status.IN_PROGRESS,
      afterKey: 'WEB-3',
    });

    expect(keysOf(moved)?.[Status.IN_PROGRESS]).toEqual([['WEB-2', 'WEB-3', 'WEB-4', 'WEB-5']]);
  });

  it('BRD-2: with no neighbours, puts the card at the bottom of a fully loaded column', () => {
    const moved = moveCard(board(), { ticketKey: 'WEB-1', status: Status.IN_PROGRESS });

    expect(keysOf(moved)?.[Status.IN_PROGRESS]).toEqual([['WEB-3', 'WEB-4', 'WEB-5', 'WEB-1']]);
  });

  it('BRD-2: an empty column without any page gets the card', () => {
    const moved = moveCard([...board(), column(Status.DONE, [])], {
      ticketKey: 'WEB-1',
      status: Status.DONE,
    });

    expect(keysOf(moved)?.[Status.DONE]).toEqual([['WEB-1']]);
  });

  it('BRD-2: a bottom move into a column with unloaded cards counts the card but does not show it', () => {
    const columns = [column(Status.TODO, [TODO_CARDS]), column(Status.DONE, [[]], true)];
    const moved = moveCard(columns, { ticketKey: 'WEB-1', status: Status.DONE });

    expect(keysOf(moved)?.[Status.DONE]).toEqual([[]]);
    expect(moved?.[1]?.total).toBe(1);
  });

  it('BRD-2: moves a card that "Load more" added, out of its page and into the right page', () => {
    const columns = [
      column(Status.TODO, [[buildBoardCard(1)], [buildBoardCard(2)]], false),
      column(Status.IN_PROGRESS, [
        [buildBoardCard(3, { status: Status.IN_PROGRESS })],
        IN_PROGRESS_CARDS.slice(1),
      ]),
    ];
    const moved = moveCard(columns, {
      ticketKey: 'WEB-2',
      status: Status.IN_PROGRESS,
      beforeKey: 'WEB-4',
      afterKey: 'WEB-5',
    });

    expect(keysOf(moved)).toEqual({
      [Status.TODO]: [['WEB-1'], []],
      [Status.IN_PROGRESS]: [['WEB-3'], ['WEB-4', 'WEB-2', 'WEB-5']],
    });
  });

  it('BRD-2: changes nothing (null) for a card that is not loaded', () => {
    expect(moveCard(board(), { ticketKey: 'WEB-99', status: Status.DONE })).toBeNull();
  });
});

describe('moveCard (BRD-3 optimistic reorder)', () => {
  it('BRD-3: moves a card down inside its column and keeps the total', () => {
    const moved = moveCard(board(), {
      ticketKey: 'WEB-3',
      status: Status.IN_PROGRESS,
      beforeKey: 'WEB-4',
      afterKey: 'WEB-5',
    });

    expect(keysOf(moved)?.[Status.IN_PROGRESS]).toEqual([['WEB-4', 'WEB-3', 'WEB-5']]);
    expect(moved?.map(({ total }) => total)).toEqual([2, 3]);
  });

  it('BRD-3: moves a card to the top of its column', () => {
    const moved = moveCard(board(), {
      ticketKey: 'WEB-5',
      status: Status.IN_PROGRESS,
      afterKey: 'WEB-3',
    });

    expect(keysOf(moved)?.[Status.IN_PROGRESS]).toEqual([['WEB-5', 'WEB-3', 'WEB-4']]);
  });

  it('BRD-3: moves a card below the last one of its column', () => {
    const moved = moveCard(board(), {
      ticketKey: 'WEB-3',
      status: Status.IN_PROGRESS,
      beforeKey: 'WEB-5',
    });

    expect(keysOf(moved)?.[Status.IN_PROGRESS]).toEqual([['WEB-4', 'WEB-5', 'WEB-3']]);
  });

  it('BRD-3: moves a card from the first page to a page "Load more" added', () => {
    const columns = [
      column(Status.IN_PROGRESS, [IN_PROGRESS_CARDS.slice(0, 2), IN_PROGRESS_CARDS.slice(2)]),
    ];
    const moved = moveCard(columns, {
      ticketKey: 'WEB-3',
      status: Status.IN_PROGRESS,
      beforeKey: 'WEB-5',
    });

    expect(keysOf(moved)?.[Status.IN_PROGRESS]).toEqual([['WEB-4'], ['WEB-5', 'WEB-3']]);
    expect(moved?.[0]?.total).toBe(3);
  });
});

describe('placeOf and moveBack (putting a refused move back)', () => {
  it('BRD-2: placeOf gives the column and neighbours', () => {
    expect(placeOf(board(), 'WEB-4')).toEqual({
      ticketKey: 'WEB-4',
      status: Status.IN_PROGRESS,
      beforeKey: 'WEB-3',
      afterKey: 'WEB-5',
    });
    expect(placeOf(board(), 'WEB-99')).toBeNull();
  });

  it('BRD-2: moveBack goes next to the old neighbour that is still there', () => {
    const origin = placeOf(board(), 'WEB-4');
    // WEB-4 went to To Do, then WEB-3 (its old card above) moved away too.
    const now = [
      column(Status.TODO, [[...TODO_CARDS, buildBoardCard(4), buildBoardCard(3)]]),
      column(Status.IN_PROGRESS, [IN_PROGRESS_CARDS.slice(2)]),
    ];

    expect(origin && moveBack(now, origin)).toEqual({
      ticketKey: 'WEB-4',
      status: Status.IN_PROGRESS,
      afterKey: 'WEB-5',
    });
  });

  it('BRD-2: moveBack goes to the bottom when no old neighbour is left', () => {
    const origin = placeOf(board(), 'WEB-1');
    const now = [column(Status.TODO, [[]]), column(Status.DONE, [[...TODO_CARDS]])];

    expect(origin && moveBack(now, origin)).toEqual({ ticketKey: 'WEB-1', status: Status.TODO });
  });
});
