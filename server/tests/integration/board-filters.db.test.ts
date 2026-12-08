import {
  BOARD_COLUMN_LIMIT,
  BOARD_STATUSES,
  ErrorCode,
  INVALID_BOARD_ASSIGNEE_MESSAGE,
  PROJECT_NOT_FOUND_MESSAGE,
  Status,
  UNAUTHENTICATED_MESSAGE,
} from '@mini-jira/shared';
import type { Board, BoardColumn, Priority, TicketType } from '@mini-jira/shared';
import type { Express } from 'express';
import { generateNKeysBetween } from 'fractional-indexing';
import type request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { resetDatabase, testPrisma } from '../helpers/database.js';
import {
  createProjectAccessMatrix,
  requestAs,
  type Caller,
  type ProjectAccessMatrix,
} from '../helpers/project-access-matrix.js';
import { createTestApp } from '../helpers/test-app.js';

/** One ticket of the filter fixture: where it is on the board and what the filters look at. */
interface FilterTicket {
  title: string;
  status: Status;
  type: TicketType;
  priority: Priority;
  /** Who it is assigned to: a matrix user, or nobody. */
  assignee: 'owner' | 'member' | null;
}

const TYPE_MESSAGE = 'Type must be TASK, BUG or STORY';
const PRIORITY_MESSAGE = 'Priority must be LOW, MEDIUM, HIGH or CRITICAL';

/**
 * Inserts the tickets directly (one insert, fast even for 100+), in the given order of rank
 * inside each column, numbered after the project's existing tickets.
 */
async function insertTickets(
  matrix: ProjectAccessMatrix,
  tickets: readonly FilterTicket[],
  projectId = matrix.project.id,
): Promise<void> {
  const { ticketCounter } = await testPrisma.project.update({
    where: { id: projectId },
    data: { ticketCounter: { increment: tickets.length } },
    select: { ticketCounter: true },
  });
  const first = ticketCounter - tickets.length + 1;
  const ranks = generateNKeysBetween(null, null, tickets.length);

  await testPrisma.ticket.createMany({
    data: tickets.map(({ title, status, type, priority, assignee }, index) => ({
      projectId,
      number: first + index,
      title,
      status,
      type,
      priority,
      rank: ranks[index] ?? 'a0',
      reporterId: matrix.owner.id,
      assigneeId: assignee === null ? null : matrix[assignee].id,
    })),
  });
}

// The fixture: every combination the filters must tell apart, spread over the columns.
const FIXTURE: readonly FilterTicket[] = [
  {
    title: 'mine-bug-high',
    status: Status.TODO,
    type: 'BUG',
    priority: 'HIGH',
    assignee: 'member',
  },
  { title: 'mine-bug-low', status: Status.TODO, type: 'BUG', priority: 'LOW', assignee: 'member' },
  {
    title: 'mine-task-high',
    status: Status.IN_PROGRESS,
    type: 'TASK',
    priority: 'HIGH',
    assignee: 'member',
  },
  {
    title: 'owner-bug-high',
    status: Status.TODO,
    type: 'BUG',
    priority: 'HIGH',
    assignee: 'owner',
  },
  {
    title: 'nobody-bug-high',
    status: Status.IN_REVIEW,
    type: 'BUG',
    priority: 'HIGH',
    assignee: null,
  },
  {
    title: 'nobody-story-critical',
    status: Status.DONE,
    type: 'STORY',
    priority: 'CRITICAL',
    assignee: null,
  },
  {
    title: 'mine-story-high-done',
    status: Status.DONE,
    type: 'STORY',
    priority: 'HIGH',
    assignee: 'member',
  },
  {
    title: 'mine-bug-high-done',
    status: Status.DONE,
    type: 'BUG',
    priority: 'HIGH',
    assignee: 'member',
  },
];

/** What a board must show for a filter: the fixture's matching titles per column, in order. */
function expectedColumns(
  match: (ticket: FilterTicket) => boolean,
): { status: Status; total: number; titles: string[] }[] {
  return BOARD_STATUSES.map((status) => {
    const titles = FIXTURE.filter((ticket) => ticket.status === status && match(ticket)).map(
      ({ title }) => title,
    );

    return { status, total: titles.length, titles };
  });
}

function columnsOf(board: Board): { status: Status; total: number; titles: string[] }[] {
  return board.columns.map(({ status, total, items }) => ({
    status,
    total,
    titles: items.map(({ title }) => title),
  }));
}

describe('board quick filters (BRD-4)', () => {
  let app: Express;
  let matrix: ProjectAccessMatrix;

  beforeEach(async () => {
    await resetDatabase();
    matrix = await createProjectAccessMatrix();
    app = createTestApp();
  });

  afterAll(async () => {
    await testPrisma.$disconnect();
  });

  const getBoard = (query: string, caller: Caller = 'member'): request.Test =>
    requestAs(app, matrix, caller, 'get', `/api/projects/${matrix.project.key}/board${query}`);
  const getColumn = (status: string, query: string, caller: Caller = 'member'): request.Test =>
    requestAs(
      app,
      matrix,
      caller,
      'get',
      `/api/projects/${matrix.project.key}/board/columns/${status}${query}`,
    );

  describe('the board', () => {
    beforeEach(async () => {
      await insertTickets(matrix, FIXTURE);
    });

    it.each([
      ['no filter', '', (): boolean => true],
      ['assignee=me', '?assignee=me', (t: FilterTicket): boolean => t.assignee === 'member'],
      ['type=BUG', '?type=BUG', (t: FilterTicket): boolean => t.type === 'BUG'],
      ['priority=HIGH', '?priority=HIGH', (t: FilterTicket): boolean => t.priority === 'HIGH'],
      [
        'all three combined (AND)',
        '?assignee=me&type=BUG&priority=HIGH',
        (t: FilterTicket): boolean =>
          t.assignee === 'member' && t.type === 'BUG' && t.priority === 'HIGH',
      ],
      [
        'type and priority',
        '?type=STORY&priority=CRITICAL',
        (t: FilterTicket): boolean => t.type === 'STORY' && t.priority === 'CRITICAL',
      ],
    ])(
      'BRD-4: %s keeps only the matching cards, and the totals count only them',
      async (_name, query, match) => {
        const response = await getBoard(query);

        expect(response.status).toBe(200);
        expect(response.headers['cache-control']).toBe('no-store');
        expect(columnsOf(response.body as Board)).toEqual(expectedColumns(match));
      },
    );

    it('BRD-4: "me" is the caller: the owner gets their own tickets', async () => {
      const response = await getBoard('?assignee=me', 'owner');

      expect(response.status).toBe(200);
      expect(columnsOf(response.body as Board)).toEqual(
        expectedColumns((t) => t.assignee === 'owner'),
      );
    });

    it('BRD-4: a filter nothing matches returns four empty columns', async () => {
      const response = await getBoard('?type=STORY&priority=LOW');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        columns: BOARD_STATUSES.map((status) => ({
          status,
          total: 0,
          items: [],
          nextCursor: null,
        })),
      });
    });

    it("BRD-4: assignee=me shows only this project's tickets", async () => {
      const other = await testPrisma.project.create({
        data: {
          key: 'OTH',
          name: 'Other',
          members: { create: { userId: matrix.member.id, role: 'MEMBER' } },
        },
        select: { id: true },
      });
      await insertTickets(
        matrix,
        [
          {
            title: 'other-project',
            status: Status.TODO,
            type: 'BUG',
            priority: 'HIGH',
            assignee: 'member',
          },
        ],
        other.id,
      );

      const board = (await getBoard('?assignee=me&type=BUG&priority=HIGH')).body as Board;

      expect(board.columns[0]).toMatchObject({ total: 1 });
      expect(board.columns[0]?.items.map(({ title }) => title)).toEqual(['mine-bug-high']);
    });
  });

  describe('load more keeps the filter', () => {
    it(`BRD-4: pages through a filtered column ${BOARD_COLUMN_LIMIT} matching cards at a time, without gaps or repeats`, async () => {
      // Every second card is a high-priority bug of mine; each other card misses one filter.
      const count = (BOARD_COLUMN_LIMIT * 2 + 20) * 2;
      const tickets: FilterTicket[] = Array.from({ length: count }, (_, index) => ({
        title: `card-${String(index).padStart(3, '0')}`,
        status: Status.IN_PROGRESS,
        type: index % 6 === 1 ? 'TASK' : 'BUG',
        priority: index % 6 === 3 ? 'LOW' : 'HIGH',
        assignee: index % 6 === 5 ? 'owner' : 'member',
      }));
      await insertTickets(matrix, tickets);
      const matching = tickets
        .filter((t) => t.assignee === 'member' && t.type === 'BUG' && t.priority === 'HIGH')
        .map(({ title }) => title);
      const filters = 'assignee=me&type=BUG&priority=HIGH';

      const first = ((await getBoard(`?${filters}`)).body as Board).columns[1];
      const seen = (first?.items ?? []).map(({ title }) => title);
      const pageSizes = [first?.items.length];
      let cursor = first?.nextCursor ?? null;
      expect(first?.total).toBe(matching.length);

      while (cursor !== null) {
        const response = await getColumn(Status.IN_PROGRESS, `?cursor=${cursor}&${filters}`);

        expect(response.status).toBe(200);
        const column = response.body as BoardColumn;
        expect(column.total).toBe(matching.length);
        seen.push(...column.items.map(({ title }) => title));
        pageSizes.push(column.items.length);
        cursor = column.nextCursor;
      }

      expect(pageSizes).toEqual([BOARD_COLUMN_LIMIT, BOARD_COLUMN_LIMIT, 20]);
      expect(seen).toEqual(matching);
    });

    it('BRD-4: without a cursor it returns the filtered column from the top', async () => {
      await insertTickets(matrix, FIXTURE);

      const response = await getColumn(Status.DONE, '?priority=HIGH&type=BUG');

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ status: Status.DONE, total: 1, nextCursor: null });
      expect((response.body as BoardColumn).items.map(({ title }) => title)).toEqual([
        'mine-bug-high-done',
      ]);
    });
  });

  describe('invalid filters', () => {
    it.each([
      [
        'an assignee other than "me"',
        '?assignee=someone',
        'assignee',
        INVALID_BOARD_ASSIGNEE_MESSAGE,
      ],
      [
        'a user id as the assignee',
        '?assignee=00000000-0000-4000-8000-000000000000',
        'assignee',
        INVALID_BOARD_ASSIGNEE_MESSAGE,
      ],
      ['an empty assignee', '?assignee=', 'assignee', INVALID_BOARD_ASSIGNEE_MESSAGE],
      ['an unknown type', '?type=EPIC', 'type', TYPE_MESSAGE],
      ['a lowercase type', '?type=bug', 'type', TYPE_MESSAGE],
      ['an empty type', '?type=', 'type', TYPE_MESSAGE],
      ['a repeated type', '?type=BUG&type=TASK', 'type', TYPE_MESSAGE],
      ['an unknown priority', '?priority=URGENT', 'priority', PRIORITY_MESSAGE],
    ])('BRD-4: %s gets 400 on the board and on load more', async (_name, query, field, message) => {
      for (const response of [await getBoard(query), await getColumn(Status.TODO, query)]) {
        expect(response.status).toBe(400);
        expect(response.body).toEqual({
          error: { code: ErrorCode.VALIDATION_ERROR, message, details: [{ field, message }] },
        });
      }
    });

    it('BRD-4: the board does not take a cursor or a status filter', async () => {
      const response = await getBoard('?type=BUG&status=TODO');

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({
        error: {
          code: ErrorCode.VALIDATION_ERROR,
          details: [{ field: 'status', message: 'Unknown field' }],
        },
      });
    });
  });

  describe('access', () => {
    it('BRD-4: an outsider gets 404 and no cards, with valid or invalid filters', async () => {
      await insertTickets(matrix, FIXTURE);

      for (const response of [
        await getBoard('?assignee=me', 'outsider'),
        await getBoard('?type=EPIC', 'outsider'),
        await getColumn(Status.TODO, '?priority=HIGH', 'outsider'),
      ]) {
        expect(response.status).toBe(404);
        expect(response.body).toEqual({
          error: { code: ErrorCode.NOT_FOUND, message: PROJECT_NOT_FOUND_MESSAGE },
        });
      }
    });

    it('BRD-4: a visitor without a session gets 401, also with assignee=me', async () => {
      for (const response of [
        await getBoard('?assignee=me', 'visitor'),
        await getColumn(Status.TODO, '?assignee=me', 'visitor'),
      ]) {
        expect(response.status).toBe(401);
        expect(response.body).toEqual({
          error: { code: ErrorCode.UNAUTHENTICATED, message: UNAUTHENTICATED_MESSAGE },
        });
      }
    });
  });
});
