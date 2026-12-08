import { describe, expect, it } from 'vitest';

import { Priority, Status, TicketType } from '../enums.js';
import {
  BOARD_ASSIGNEE_ME,
  BOARD_CURSOR_MAX_LENGTH,
  BOARD_STATUSES,
  boardColumnParamsSchema,
  boardColumnQuerySchema,
  boardQuerySchema,
  INVALID_BOARD_ASSIGNEE_MESSAGE,
} from './board.js';

describe('board schemas (BRD-1)', () => {
  it('lists every status once, in workflow order', () => {
    expect(BOARD_STATUSES).toEqual(['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE']);
    expect([...BOARD_STATUSES].sort()).toEqual(Object.values(Status).sort());
  });

  it('accepts each status as the column parameter, and nothing else', () => {
    for (const status of BOARD_STATUSES) {
      expect(boardColumnParamsSchema.parse({ projectKey: 'WEB', status })).toEqual({ status });
    }
    expect(boardColumnParamsSchema.safeParse({ status: 'todo' }).success).toBe(false);
    expect(boardColumnParamsSchema.safeParse({ status: 'BLOCKED' }).success).toBe(false);
  });

  it('takes an optional cursor and rejects unknown query parameters', () => {
    expect(boardColumnQuerySchema.parse({})).toEqual({});
    expect(boardColumnQuerySchema.parse({ cursor: 'abc' })).toEqual({ cursor: 'abc' });
    expect(boardColumnQuerySchema.safeParse({ cursor: '' }).success).toBe(false);
    expect(
      boardColumnQuerySchema.safeParse({ cursor: 'a'.repeat(BOARD_CURSOR_MAX_LENGTH + 1) }).success,
    ).toBe(false);
    expect(boardColumnQuerySchema.safeParse({ cursor: ['a', 'b'] }).success).toBe(false);
    expect(boardColumnQuerySchema.safeParse({ page: '2' }).success).toBe(false);
  });
});

describe('board filters (BRD-4)', () => {
  const schemas = [
    ['board', boardQuerySchema],
    ['load more', boardColumnQuerySchema],
  ] as const;

  it.each(schemas)('%s: no filter, each filter alone, and all combined', (_name, schema) => {
    expect(schema.parse({})).toEqual({});
    expect(schema.parse({ assignee: BOARD_ASSIGNEE_ME })).toEqual({ assignee: 'me' });
    for (const type of Object.values(TicketType)) {
      expect(schema.parse({ type })).toEqual({ type });
    }
    for (const priority of Object.values(Priority)) {
      expect(schema.parse({ priority })).toEqual({ priority });
    }
    expect(schema.parse({ assignee: 'me', type: 'BUG', priority: 'HIGH' })).toEqual({
      assignee: 'me',
      type: 'BUG',
      priority: 'HIGH',
    });
  });

  it.each(schemas)('%s: rejects bad values, repeats and unknown parameters', (_name, schema) => {
    const assignee = schema.safeParse({ assignee: 'someone-else' });
    expect(assignee.success).toBe(false);
    expect(assignee.error?.issues[0]?.message).toBe(INVALID_BOARD_ASSIGNEE_MESSAGE);

    for (const query of [
      { assignee: '' },
      { assignee: 'ME' },
      { type: 'bug' },
      { type: '' },
      { type: 'EPIC' },
      { type: ['BUG', 'TASK'] },
      { priority: 'URGENT' },
      { priority: 'high' },
      { status: 'TODO' },
    ]) {
      expect(schema.safeParse(query).success).toBe(false);
    }
  });

  it('load more takes the filters together with the cursor', () => {
    expect(boardColumnQuerySchema.parse({ cursor: 'abc', type: 'STORY' })).toEqual({
      cursor: 'abc',
      type: 'STORY',
    });
    expect(boardQuerySchema.safeParse({ cursor: 'abc' }).success).toBe(false);
  });
});
