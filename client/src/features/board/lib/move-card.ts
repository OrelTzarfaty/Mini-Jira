import type { BoardCard, MoveTicketFormValues, Status } from '@mini-jira/shared';

/**
 * One board column as the client has it: the board's first 50 cards, then each page "Load more"
 * added, as separate lists (they live in separate caches), and whether the server has more.
 */
export interface LoadedColumn {
  status: Status;
  total: number;
  pages: readonly (readonly BoardCard[])[];
  hasMore: boolean;
}

/** A move as the position API takes it, plus the key of the card that moves. */
export interface CardMove extends MoveTicketFormValues {
  ticketKey: string;
}

function findCard(columns: readonly LoadedColumn[], ticketKey: string): BoardCard | undefined {
  return columns.flatMap((column) => column.pages.flat()).find((card) => card.key === ticketKey);
}

/**
 * Puts the card into the column's pages where the server will put it: right below `beforeKey`,
 * else right above `afterKey`, else at the bottom. A bottom move into a column with unloaded
 * cards lands among those, so it isn't shown (the column's total still counts it), and so is a
 * neighbour the client doesn't have.
 */
function insertCard(
  column: LoadedColumn,
  card: BoardCard,
  { beforeKey, afterKey }: MoveTicketFormValues,
): LoadedColumn['pages'] {
  const anchorKey = beforeKey ?? afterKey;

  if (anchorKey) {
    const offset = beforeKey ? 1 : 0;

    return column.pages.map((page) => {
      const index = page.findIndex((pageCard) => pageCard.key === anchorKey);

      return index === -1 ? page : page.toSpliced(index + offset, 0, card);
    });
  }

  if (column.hasMore) {
    return column.pages;
  }

  // An empty column may have no page at all.
  const lastIndex = Math.max(column.pages.length - 1, 0);
  const lastPage = column.pages[lastIndex] ?? [];

  return column.pages.toSpliced(lastIndex, 1, [...lastPage, card]);
}

/**
 * The board right after a move (BRD-2), the same as the server will have it: the card leaves its
 * column and enters the target one, and both totals change. Pure, so the optimistic update is
 * easy to test. Returns null when the card isn't on the loaded board (nothing to show yet) or
 * stays in its column (reordering is BRD-3).
 */
export function moveCard(columns: readonly LoadedColumn[], move: CardMove): LoadedColumn[] | null {
  const card = findCard(columns, move.ticketKey);

  if (!card || card.status === move.status) {
    return null;
  }

  const movedCard: BoardCard = { ...card, status: move.status };

  return columns.map((column) => {
    if (column.status === card.status) {
      return {
        ...column,
        total: column.total - 1,
        pages: column.pages.map((page) => page.filter(({ key }) => key !== card.key)),
      };
    }

    if (column.status === move.status) {
      return { ...column, total: column.total + 1, pages: insertCard(column, movedCard, move) };
    }

    return column;
  });
}
