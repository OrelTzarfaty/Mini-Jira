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
 * The board right after a move (BRD-2, BRD-3), the same as the server will have it: the card
 * leaves its place and enters the target column at its new place. A move to another column
 * changes both totals; a reorder inside one column changes none. Pure, so the optimistic update
 * is easy to test. Returns null when the card isn't on the loaded board (nothing to show yet).
 */
export function moveCard(columns: readonly LoadedColumn[], move: CardMove): LoadedColumn[] | null {
  const card = findCard(columns, move.ticketKey);

  if (!card) {
    return null;
  }

  const movedCard: BoardCard = { ...card, status: move.status };
  const isReorder = card.status === move.status;

  return columns.map((column) => {
    const isSource = column.status === card.status;
    const isTarget = column.status === move.status;

    if (!isSource && !isTarget) {
      return column;
    }

    // Taken out first, so a reorder inserts it among the other cards only.
    const withoutCard: LoadedColumn = isSource
      ? {
          ...column,
          total: isReorder ? column.total : column.total - 1,
          pages: column.pages.map((page) => page.filter(({ key }) => key !== card.key)),
        }
      : { ...column, total: column.total + 1 };

    return isTarget
      ? { ...withoutCard, pages: insertCard(withoutCard, movedCard, move) }
      : withoutCard;
  });
}

/** Where a card is on the loaded board: its column and the cards right above and below it. */
export function placeOf(columns: readonly LoadedColumn[], ticketKey: string): CardMove | null {
  for (const column of columns) {
    const cards = column.pages.flat();
    const index = cards.findIndex(({ key }) => key === ticketKey);

    if (index !== -1) {
      return {
        ticketKey,
        status: column.status,
        beforeKey: cards[index - 1]?.key ?? null,
        afterKey: cards[index + 1]?.key ?? null,
      };
    }
  }

  return null;
}

/**
 * The move that puts a card back where it was (`origin`) after the server refused its move: next
 * to the same card as before if that card is still in the column, else at the bottom. Other
 * moves may have happened meanwhile, so it starts from the board as it is now, and undoes only
 * this card's move, not theirs. The refetch after the last move puts every card in the server's
 * order.
 */
export function moveBack(columns: readonly LoadedColumn[], origin: CardMove): CardMove {
  const keysInColumn = new Set(
    columns
      .find(({ status }) => status === origin.status)
      ?.pages.flat()
      .map(({ key }) => key)
      .filter((key) => key !== origin.ticketKey),
  );
  const isThere = (key: string | null | undefined): key is string =>
    key !== null && key !== undefined && keysInColumn.has(key);

  if (isThere(origin.beforeKey)) {
    return { ticketKey: origin.ticketKey, status: origin.status, beforeKey: origin.beforeKey };
  }

  return isThere(origin.afterKey)
    ? { ticketKey: origin.ticketKey, status: origin.status, afterKey: origin.afterKey }
    : { ticketKey: origin.ticketKey, status: origin.status };
}
