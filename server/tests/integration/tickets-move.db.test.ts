import {
  boardSchema,
  ErrorCode,
  MOVE_NEIGHBOR_IS_MOVED_TICKET_MESSAGE,
  MOVE_NEIGHBOR_NOT_IN_COLUMN_MESSAGE,
  MOVE_NEIGHBORS_SAME_MESSAGE,
  PROJECT_NOT_FOUND_MESSAGE,
  Status,
  TICKET_NOT_FOUND_MESSAGE,
  ticketSchema,
  UNAUTHENTICATED_MESSAGE,
} from '@mini-jira/shared';
import type { Ticket } from '@mini-jira/shared';
import type { Express } from 'express';
import type request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createProjectsService } from '../../src/modules/projects/projects.service.js';
import { resetDatabase, testPrisma } from '../helpers/database.js';
import {
  createProjectAccessMatrix,
  requestAs,
  type Caller,
  type ProjectAccessMatrix,
} from '../helpers/project-access-matrix.js';
import { createTestApp } from '../helpers/test-app.js';
import { createTestTickets } from '../helpers/tickets.js';

/** The stored rank and updatedAt of a ticket (the rank is internal: the API never returns it). */
async function storedRow(key: string): Promise<{ rank: string; updatedAt: Date }> {
  const number = Number(key.split('-')[1]);

  return testPrisma.ticket.findFirstOrThrow({
    where: { number, project: { key: key.split('-')[0] } },
    select: { rank: true, updatedAt: true },
  });
}

describe('PATCH /api/projects/:projectKey/tickets/:ticketKey/position (BRD-2, BRD-3)', () => {
  let app: Express;
  let matrix: ProjectAccessMatrix;

  beforeEach(async () => {
    await resetDatabase();
    matrix = await createProjectAccessMatrix();
    app = createTestApp();
    // WEB-1 .. WEB-5, all in To Do, in this order.
    await createTestTickets(matrix.project, matrix.owner.id, [
      'One',
      'Two',
      'Three',
      'Four',
      'Five',
    ]);
  });

  afterAll(async () => {
    await testPrisma.$disconnect();
  });

  const positionUrl = (ticketKey: string, projectKey = matrix.project.key): string =>
    `/api/projects/${projectKey}/tickets/${ticketKey}/position`;
  const move = (ticketKey: string, body: object, caller: Caller = 'member'): request.Test =>
    requestAs(app, matrix, caller, 'patch', positionUrl(ticketKey)).send(body);
  /** The keys of one board column, top to bottom, as every member sees them. */
  const columnKeys = async (status: Status): Promise<string[]> => {
    const response = await requestAs(
      app,
      matrix,
      'member',
      'get',
      `/api/projects/${matrix.project.key}/board`,
    );
    expect(response.status).toBe(200);
    const column = boardSchema.parse(response.body).columns.find((c) => c.status === status);

    return column?.items.map((card) => card.key) ?? [];
  };
  /** Moves the tickets one after the other to the bottom of a column. */
  const moveAllTo = async (status: Status, keys: readonly string[]): Promise<void> => {
    for (const key of keys) {
      expect((await move(key, { status })).status).toBe(200);
    }
  };
  const expectFieldError = (response: request.Response, field: string, message: string): void => {
    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: { code: ErrorCode.VALIDATION_ERROR, message, details: [{ field, message }] },
    });
  };

  describe('main path', () => {
    it('BRD-2: moves a card to another column between two cards; only that row changes', async () => {
      await moveAllTo(Status.IN_PROGRESS, ['WEB-1', 'WEB-2']);
      const neighboursBefore = [await storedRow('WEB-1'), await storedRow('WEB-2')];
      const before = await requestAs(
        app,
        matrix,
        'member',
        'get',
        '/api/projects/WEB/tickets/WEB-3',
      );

      const response = await move('WEB-3', {
        status: Status.IN_PROGRESS,
        beforeKey: 'WEB-1',
        afterKey: 'WEB-2',
      });

      expect(response.status).toBe(200);
      // strict(): the GET shape exactly (never the rank).
      const moved = ticketSchema.strict().parse(response.body);
      const original = before.body as Ticket;
      expect(moved).toEqual({
        ...original,
        status: Status.IN_PROGRESS,
        updatedAt: moved.updatedAt,
      });
      expect(new Date(moved.updatedAt) > new Date(original.updatedAt)).toBe(true);
      expect(await columnKeys(Status.IN_PROGRESS)).toEqual(['WEB-1', 'WEB-3', 'WEB-2']);
      expect(await columnKeys(Status.TODO)).toEqual(['WEB-4', 'WEB-5']);
      // The neighbours keep their rank and updatedAt: one row per move (architecture §10.2).
      expect([await storedRow('WEB-1'), await storedRow('WEB-2')]).toEqual(neighboursBefore);
    });

    it.each([
      ['no neighbour fields', {}],
      ['null neighbours', { beforeKey: null, afterKey: null }],
    ])('BRD-2: with %s the card goes to the bottom of the column', async (_case, neighbours) => {
      const response = await move('WEB-1', { status: Status.TODO, ...neighbours });

      expect(response.status).toBe(200);
      expect(await columnKeys(Status.TODO)).toEqual(['WEB-2', 'WEB-3', 'WEB-4', 'WEB-5', 'WEB-1']);
    });

    it('BRD-3: with only afterKey the card goes right above it (here: the top)', async () => {
      const response = await move('WEB-5', { status: Status.TODO, afterKey: 'WEB-1' });

      expect(response.status).toBe(200);
      expect(await columnKeys(Status.TODO)).toEqual(['WEB-5', 'WEB-1', 'WEB-2', 'WEB-3', 'WEB-4']);
    });

    it('BRD-3: with only beforeKey the card goes right below it', async () => {
      const response = await move('WEB-5', { status: Status.TODO, beforeKey: 'WEB-1' });

      expect(response.status).toBe(200);
      expect(await columnKeys(Status.TODO)).toEqual(['WEB-1', 'WEB-5', 'WEB-2', 'WEB-3', 'WEB-4']);
    });

    it('BRD-2: a move is "last move wins": no updatedAt is needed, and the edit form then gets 409', async () => {
      const loaded = await requestAs(
        app,
        matrix,
        'owner',
        'get',
        '/api/projects/WEB/tickets/WEB-1',
      );
      expect((await move('WEB-1', { status: Status.DONE })).status).toBe(200);

      const edit = await requestAs(
        app,
        matrix,
        'owner',
        'patch',
        '/api/projects/WEB/tickets/WEB-1',
      ).send({ updatedAt: (loaded.body as Ticket).updatedAt, title: 'Stale edit' });

      expect(edit.status).toBe(409);
      expect(edit.body).toMatchObject({ error: { code: ErrorCode.EDIT_CONFLICT } });
    });
  });

  // The column starts as WEB-1 .. WEB-5 (top to bottom); every move stays in To Do.
  describe('reorder within one column (BRD-3)', () => {
    const KEYS = ['WEB-1', 'WEB-2', 'WEB-3', 'WEB-4', 'WEB-5'] as const;
    /** The stored rows of every card except the moved one, to prove a move writes one row. */
    const othersThan = (moved: string): Promise<{ rank: string; updatedAt: Date }[]> =>
      Promise.all(KEYS.filter((key) => key !== moved).map(storedRow));

    it.each([
      ['up one', 'WEB-3', { beforeKey: 'WEB-1', afterKey: 'WEB-2' }, [1, 3, 2, 4, 5]],
      ['down one', 'WEB-3', { beforeKey: 'WEB-4', afterKey: 'WEB-5' }, [1, 2, 4, 3, 5]],
      ['to the top', 'WEB-3', { beforeKey: null, afterKey: 'WEB-1' }, [3, 1, 2, 4, 5]],
      ['to the bottom', 'WEB-3', { beforeKey: 'WEB-5', afterKey: null }, [1, 2, 4, 5, 3]],
      ['the top card to the bottom', 'WEB-1', { beforeKey: 'WEB-5' }, [2, 3, 4, 5, 1]],
      ['the bottom card to the top', 'WEB-5', { afterKey: 'WEB-1' }, [5, 1, 2, 3, 4]],
    ])('moves a card %s; only that row changes', async (_case, moved, neighbours, order) => {
      const othersBefore = await othersThan(moved);

      const response = await move(moved, { status: Status.TODO, ...neighbours });

      expect(response.status).toBe(200);
      expect(ticketSchema.parse(response.body).status).toBe(Status.TODO);
      expect(await columnKeys(Status.TODO)).toEqual(order.map((number) => `WEB-${number}`));
      expect(await othersThan(moved)).toEqual(othersBefore);
    });

    it.each([
      [
        'a middle card between its own neighbours',
        'WEB-3',
        { beforeKey: 'WEB-2', afterKey: 'WEB-4' },
      ],
      ['the top card above its own lower neighbour', 'WEB-1', { afterKey: 'WEB-2' }],
      ['the bottom card below its own upper neighbour', 'WEB-5', { beforeKey: 'WEB-4' }],
      ['the bottom card to the bottom (no neighbours)', 'WEB-5', {}],
    ])(
      'a move to the same spot (%s) is a 200 and keeps the order',
      async (_case, moved, neighbours) => {
        const othersBefore = await othersThan(moved);

        const response = await move(moved, { status: Status.TODO, ...neighbours });

        expect(response.status).toBe(200);
        expect(await columnKeys(Status.TODO)).toEqual([...KEYS]);
        expect(await othersThan(moved)).toEqual(othersBefore);
      },
    );

    it('neighbours given in the wrong order (a stale view) put the card right below beforeKey', async () => {
      const response = await move('WEB-2', {
        status: Status.TODO,
        beforeKey: 'WEB-4',
        afterKey: 'WEB-1',
      });

      expect(response.status).toBe(200);
      expect(await columnKeys(Status.TODO)).toEqual(['WEB-1', 'WEB-3', 'WEB-4', 'WEB-2', 'WEB-5']);
    });

    it('an afterKey in another column is a 400 on afterKey, and nothing moves', async () => {
      await moveAllTo(Status.DONE, ['WEB-5']);
      const rowsBefore = await Promise.all(['WEB-1', 'WEB-2', 'WEB-3', 'WEB-4'].map(storedRow));

      const response = await move('WEB-2', {
        status: Status.TODO,
        beforeKey: 'WEB-4',
        afterKey: 'WEB-5',
      });

      expectFieldError(response, 'afterKey', MOVE_NEIGHBOR_NOT_IN_COLUMN_MESSAGE);
      expect(await Promise.all(['WEB-1', 'WEB-2', 'WEB-3', 'WEB-4'].map(storedRow))).toEqual(
        rowsBefore,
      );
    });

    it('the same card as both neighbours is a 400 on afterKey, and nothing moves', async () => {
      const response = await move('WEB-4', {
        status: Status.TODO,
        beforeKey: 'WEB-2',
        afterKey: 'WEB-2',
      });

      expectFieldError(response, 'afterKey', MOVE_NEIGHBORS_SAME_MESSAGE);
      expect(await columnKeys(Status.TODO)).toEqual([...KEYS]);
    });

    it('30 moves into the same gap (right below the top card) keep the column ordered', async () => {
      // Each move puts a card between WEB-1 and the card now right below it, so the gap under
      // WEB-1 keeps shrinking, and the expected order is easy to follow.
      const expected: string[] = [...KEYS];
      for (let index = 0; index < 30; index += 1) {
        const moved = KEYS[1 + (index % 4)];
        const rest = expected.filter((key) => key !== moved);
        const response = await move(moved, {
          status: Status.TODO,
          beforeKey: 'WEB-1',
          afterKey: rest[1],
        });
        expect(response.status).toBe(200);
        expected.splice(0, expected.length, rest[0], moved, ...rest.slice(1));
      }

      expect(await columnKeys(Status.TODO)).toEqual(expected);
      const ranks = await Promise.all(KEYS.map(async (key) => (await storedRow(key)).rank));
      expect(new Set(ranks).size).toBe(ranks.length);
    });
  });

  describe('access', () => {
    it.each([
      ['owner', 200],
      ['member', 200],
    ] as const)('BRD-2: the %s may move a card (%i)', async (caller, status) => {
      const response = await move('WEB-1', { status: Status.DONE }, caller);

      expect(response.status).toBe(status);
      expect(await columnKeys(Status.DONE)).toEqual(['WEB-1']);
    });

    it('PRJ-6: a non-member gets 404 "Project not found" and nothing moves', async () => {
      const response = await move('WEB-1', { status: Status.DONE }, 'outsider');

      expect(response.status).toBe(404);
      expect(response.body).toEqual({
        error: { code: ErrorCode.NOT_FOUND, message: PROJECT_NOT_FOUND_MESSAGE },
      });
      expect(await columnKeys(Status.DONE)).toEqual([]);
    });

    it('AUTH-4: without a session the answer is 401 and nothing moves', async () => {
      const response = await move('WEB-1', { status: Status.DONE }, 'visitor');

      expect(response.status).toBe(401);
      expect(response.body).toEqual({
        error: { code: ErrorCode.UNAUTHENTICATED, message: UNAUTHENTICATED_MESSAGE },
      });
      expect(await columnKeys(Status.DONE)).toEqual([]);
    });
  });

  describe('failure paths', () => {
    it.each([
      ['an unknown number', 'WEB-99'],
      ["another project's prefix", 'API-1'],
      ['a malformed key', 'web-1'],
    ])('TKT-2: a ticket key with %s gets 404 "Ticket not found"', async (_case, ticketKey) => {
      const response = await move(ticketKey, { status: Status.DONE });

      expect(response.status).toBe(404);
      expect(response.body).toEqual({
        error: { code: ErrorCode.NOT_FOUND, message: TICKET_NOT_FOUND_MESSAGE },
      });
    });

    it('BRD-3: a neighbour in another column is a 400 on its field, and nothing moves', async () => {
      await moveAllTo(Status.IN_PROGRESS, ['WEB-1']);

      const response = await move('WEB-3', { status: Status.TODO, beforeKey: 'WEB-1' });

      expectFieldError(response, 'beforeKey', MOVE_NEIGHBOR_NOT_IN_COLUMN_MESSAGE);
      expect(await columnKeys(Status.TODO)).toEqual(['WEB-2', 'WEB-3', 'WEB-4', 'WEB-5']);
    });

    it("BRD-2: a neighbour of another project (also one the caller can't see) is a 400", async () => {
      const other = await createProjectsService(testPrisma).createProject(matrix.outsider.id, {
        key: 'API',
        name: 'API',
        description: null,
      });
      await createTestTickets(other, matrix.outsider.id, ['Other project']);

      expectFieldError(
        await move('WEB-1', { status: Status.TODO, afterKey: 'API-1' }),
        'afterKey',
        MOVE_NEIGHBOR_NOT_IN_COLUMN_MESSAGE,
      );
    });

    it('BRD-2: an unknown neighbour is a 400 on its field', async () => {
      expectFieldError(
        await move('WEB-1', { status: Status.TODO, afterKey: 'WEB-99' }),
        'afterKey',
        MOVE_NEIGHBOR_NOT_IN_COLUMN_MESSAGE,
      );
    });

    it.each(['beforeKey', 'afterKey'])(
      'BRD-2: the moved ticket as its own %s is a 400',
      async (field) => {
        expectFieldError(
          await move('WEB-2', { status: Status.TODO, [field]: 'WEB-2' }),
          field,
          MOVE_NEIGHBOR_IS_MOVED_TICKET_MESSAGE,
        );
      },
    );

    it.each(['updatedAt', 'rank', 'title'])(
      'BRD-2: the unknown field %s is a 400, and nothing moves',
      async (field) => {
        const response = await move('WEB-1', { status: Status.DONE, [field]: 'x' });

        expect(response.status).toBe(400);
        expect(response.body).toMatchObject({
          error: {
            code: ErrorCode.VALIDATION_ERROR,
            details: [{ field, message: 'Unknown field' }],
          },
        });
        expect(await columnKeys(Status.DONE)).toEqual([]);
      },
    );

    it('BRD-2: a missing status is a 400 on status', async () => {
      const response = await move('WEB-1', { beforeKey: 'WEB-2' });

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ error: { details: [{ field: 'status' }] } });
    });
  });

  describe('rank safety', () => {
    it('BRD-3: neighbours that share one rank are repaired: 200 and the right order', async () => {
      // A tie, as a create racing an edit-form status change could leave before BRD-2.
      const { rank } = await storedRow('WEB-1');
      await testPrisma.ticket.updateMany({
        where: { projectId: matrix.project.id, number: 2 },
        data: { rank },
      });
      const tiedNeighbour = await storedRow('WEB-2');

      const response = await move('WEB-5', {
        status: Status.TODO,
        beforeKey: 'WEB-1',
        afterKey: 'WEB-2',
      });

      expect(response.status).toBe(200);
      expect(await columnKeys(Status.TODO)).toEqual(['WEB-1', 'WEB-5', 'WEB-2', 'WEB-3', 'WEB-4']);
      // The repaired neighbour keeps its updatedAt, so an open edit form for it doesn't get 409.
      expect((await storedRow('WEB-2')).updatedAt).toEqual(tiedNeighbour.updatedAt);
    });

    it('BRD-3: neighbours out of order (a stale view) still get 200: right below beforeKey', async () => {
      const response = await move('WEB-5', {
        status: Status.TODO,
        beforeKey: 'WEB-3',
        afterKey: 'WEB-1',
      });

      expect(response.status).toBe(200);
      expect(await columnKeys(Status.TODO)).toEqual(['WEB-1', 'WEB-2', 'WEB-3', 'WEB-5', 'WEB-4']);
    });

    it('BRD-3: parallel moves into the same gap all succeed with different ranks, in the gap', async () => {
      await moveAllTo(Status.IN_PROGRESS, ['WEB-1', 'WEB-2']);
      await createTestTickets(matrix.project, matrix.owner.id, ['Six', 'Seven']);
      const movedKeys = ['WEB-3', 'WEB-4', 'WEB-5', 'WEB-6', 'WEB-7'];

      const responses = await Promise.all(
        movedKeys.map((key) =>
          move(key, { status: Status.IN_PROGRESS, beforeKey: 'WEB-1', afterKey: 'WEB-2' }),
        ),
      );

      expect(responses.map((response) => response.status)).toEqual(movedKeys.map(() => 200));
      const column = await columnKeys(Status.IN_PROGRESS);
      expect(column[0]).toBe('WEB-1');
      expect(column.at(-1)).toBe('WEB-2');
      expect(column.slice(1, -1).sort()).toEqual(movedKeys);
      const ranks = await Promise.all(column.map(async (key) => (await storedRow(key)).rank));
      expect(new Set(ranks).size).toBe(ranks.length);
    });

    it('BRD-2: parallel creates, edit-form status changes and moves into one column never share a rank', async () => {
      await moveAllTo(Status.DONE, ['WEB-1', 'WEB-2']);
      const loaded = await requestAs(
        app,
        matrix,
        'member',
        'get',
        '/api/projects/WEB/tickets/WEB-1',
      );

      const responses = await Promise.all([
        ...['A', 'B', 'C'].map((title) =>
          requestAs(app, matrix, 'member', 'post', '/api/projects/WEB/tickets').send({ title }),
        ),
        requestAs(app, matrix, 'member', 'patch', '/api/projects/WEB/tickets/WEB-1').send({
          updatedAt: (loaded.body as Ticket).updatedAt,
          status: Status.TODO,
        }),
        move('WEB-2', { status: Status.TODO }),
        move('WEB-3', { status: Status.TODO }),
      ]);

      expect(responses.map((response) => response.status)).toEqual([201, 201, 201, 200, 200, 200]);
      const todo = await testPrisma.ticket.findMany({
        where: { projectId: matrix.project.id, status: Status.TODO },
        select: { rank: true },
      });
      expect(todo).toHaveLength(8);
      expect(new Set(todo.map(({ rank }) => rank)).size).toBe(todo.length);
    });
  });
});
