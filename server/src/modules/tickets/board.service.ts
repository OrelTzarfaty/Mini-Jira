import { BOARD_COLUMN_LIMIT, BOARD_STATUSES, boardColumnSchema } from '@mini-jira/shared';
import type { Board, BoardColumn, Priority, Status, TicketType } from '@mini-jira/shared';

import { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { encodeBoardCursor } from '../../lib/board-cursor.js';
import type { BoardCursor } from '../../lib/board-cursor.js';
import { formatTicketKey } from '../../lib/ticket-key.js';
import { toCalendarDay } from './tickets.service.js';
import type { TicketProject } from './tickets.service.js';

/**
 * BRD-4: the board's quick filters, combined with AND; a missing one doesn't filter. The
 * controller has already turned `assignee=me` into the caller's id.
 */
export interface BoardFilter {
  assigneeId?: string;
  type?: TicketType;
  priority?: Priority;
}

export interface BoardService {
  /**
   * BRD-1: all four columns in workflow order, each with its total and its first 50 cards.
   * BRD-4: only the tickets that match the filter, also in the totals.
   */
  getBoard(project: TicketProject, filter: BoardFilter): Promise<Board>;
  /**
   * BRD-1 "load more": the next 50 cards of one column after the cursor (from the top when
   * there is none), with the column's total; BRD-4: both with the same filter as the board.
   */
  getColumn(
    project: TicketProject,
    status: Status,
    filter: BoardFilter,
    after: BoardCursor | null,
  ): Promise<BoardColumn>;
}

// What a card needs, plus the rank for the cursor (stripped from the response).
const CARD_FIELDS = {
  id: true,
  number: true,
  title: true,
  type: true,
  priority: true,
  status: true,
  dueDate: true,
  updatedAt: true,
  rank: true,
  assignee: { select: { id: true, name: true } },
} as const;

type CardRow = Prisma.TicketGetPayload<{ select: typeof CARD_FIELDS }>;

// The board is read in one REPEATABLE READ transaction: every query sees the same snapshot, so
// a column's total always matches its cards, even while other users create or move tickets. A
// read-only transaction never fails with a serialization error in PostgreSQL, so it needs no
// retry.
const SNAPSHOT = { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead };

/**
 * BRD-4: the tickets of the project that match the filter. Every board query (totals and pages)
 * starts from it, so a total always counts exactly the cards the pages return, and no query can
 * leave the project. Undefined values are left out of the query by Prisma: no filter.
 */
function boardWhere(projectId: string, filter: BoardFilter): Prisma.TicketWhereInput {
  return {
    projectId,
    assigneeId: filter.assigneeId,
    type: filter.type,
    priority: filter.priority,
  };
}

/**
 * One page of a column, in rank order with the id as the tie-breaker. The (projectId, status,
 * rank) index finds the column and returns it already sorted, so PostgreSQL reads only about 51
 * index entries, however long the column is. After a cursor, "rank >= cursor rank" is the index
 * range; the OR then skips the cards with the same rank up to and including the cursor's card.
 * One extra row is read to know whether there is a next page, without a second count.
 *
 * BRD-4: the filters are extra conditions on the same index walk (no extra index: see
 * docs/architecture.md §8.1). The cursor still works, because the filtered cards keep the same
 * (rank, id) order: the next page starts after the last filtered card the client has.
 */
function findColumnPage(
  db: Prisma.TransactionClient,
  projectId: string,
  status: Status,
  filter: BoardFilter,
  after: BoardCursor | null,
): Promise<CardRow[]> {
  return db.ticket.findMany({
    where: {
      ...boardWhere(projectId, filter),
      status,
      ...(after && {
        AND: [
          { rank: { gte: after.rank } },
          { OR: [{ rank: { gt: after.rank } }, { id: { gt: after.id } }] },
        ],
      }),
    },
    orderBy: [{ rank: 'asc' }, { id: 'asc' }],
    take: BOARD_COLUMN_LIMIT + 1,
    select: CARD_FIELDS,
  });
}

/** The API shape of a column, parsed through the shared schema (a DTO, standards §6.3). */
function toColumnResponse(
  projectKey: string,
  status: Status,
  total: number,
  rows: CardRow[],
): BoardColumn {
  const cards = rows.slice(0, BOARD_COLUMN_LIMIT);
  const last = cards.at(-1);
  const hasMore = rows.length > BOARD_COLUMN_LIMIT;

  // The schema strips the rank: it is only used for the cursor.
  return boardColumnSchema.parse({
    status,
    total,
    items: cards.map((card) => ({
      ...card,
      key: formatTicketKey(projectKey, card.number),
      dueDate: card.dueDate === null ? null : toCalendarDay(card.dueDate),
      updatedAt: card.updatedAt.toISOString(),
    })),
    nextCursor: hasMore && last ? encodeBoardCursor(last) : null,
  });
}

export function createBoardService(prisma: PrismaClient): BoardService {
  return {
    // BRD-1: one groupBy for the four totals and one bounded query per column: five queries
    // however many tickets the project has (no N+1). A status without tickets has no group, so
    // its total is 0.
    async getBoard(project, filter) {
      const { counts, pages } = await prisma.$transaction(async (tx) => {
        const groups = await tx.ticket.groupBy({
          by: ['status'],
          where: boardWhere(project.id, filter),
          _count: { _all: true },
        });
        const columnPages = await Promise.all(
          BOARD_STATUSES.map((status) => findColumnPage(tx, project.id, status, filter, null)),
        );

        return { counts: groups, pages: columnPages };
      }, SNAPSHOT);

      const totals = new Map(counts.map((group) => [group.status, group._count._all]));

      return {
        columns: BOARD_STATUSES.map((status, index) =>
          toColumnResponse(project.key, status, totals.get(status) ?? 0, pages[index] ?? []),
        ),
      };
    },

    async getColumn(project, status, filter, after) {
      const { total, rows } = await prisma.$transaction(async (tx) => {
        const columnTotal = await tx.ticket.count({
          where: { ...boardWhere(project.id, filter), status },
        });
        const page = await findColumnPage(tx, project.id, status, filter, after);

        return { total: columnTotal, rows: page };
      }, SNAPSHOT);

      return toColumnResponse(project.key, status, total, rows);
    },
  };
}
