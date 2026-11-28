import { describe, expect, it } from 'vitest';

import {
  createTicketSchema,
  DUE_DATE_FORMAT_MESSAGE,
  INVALID_ASSIGNEE_ID_MESSAGE,
  INVALID_TICKET_KEY_MESSAGE,
  MOVE_NEIGHBORS_SAME_MESSAGE,
  moveTicketSchema,
  TICKET_DESCRIPTION_MAX_LENGTH,
  TICKET_KEY_PATTERN,
  TICKET_TITLE_MAX_LENGTH,
  TICKET_UPDATE_EMPTY_MESSAGE,
  TICKET_UPDATED_AT_MESSAGE,
  ticketSchema,
  updateTicketSchema,
} from './tickets.js';

/** The messages zod reports for a field, so tests check the exact text the user sees. */
const USER_ID = '0b6f2c1e-8f4a-4c3b-9a7d-2e5f1a3b4c6d';

const messagesFor = (input: unknown, field: string): string[] => {
  const result = createTicketSchema.safeParse(input);
  if (result.success) return [];

  return result.error.issues
    .filter((issue) => issue.path[0] === field || issue.code === 'unrecognized_keys')
    .map((issue) => issue.message);
};

describe('createTicketSchema', () => {
  it('TKT-1: a title alone gets the defaults: TASK, MEDIUM, no description, no due date', () => {
    expect(createTicketSchema.parse({ title: 'Fix login' })).toEqual({
      title: 'Fix login',
      description: null,
      type: 'TASK',
      priority: 'MEDIUM',
      dueDate: null,
    });
  });

  it('TKT-1: accepts every field and trims the text', () => {
    expect(
      createTicketSchema.parse({
        title: '  Fix login  ',
        description: '  Steps:\n1. Open the page  ',
        type: 'BUG',
        priority: 'CRITICAL',
        dueDate: '2026-12-01',
        assigneeId: USER_ID,
      }),
    ).toEqual({
      title: 'Fix login',
      description: 'Steps:\n1. Open the page',
      type: 'BUG',
      priority: 'CRITICAL',
      dueDate: '2026-12-01',
      assigneeId: USER_ID,
    });
  });

  it('TKT-5: a null assigneeId means unassigned', () => {
    expect(createTicketSchema.parse({ title: 'T', assigneeId: null }).assigneeId).toBeNull();
  });

  it.each(['not-a-uuid', '', 42])('TKT-5: rejects the assigneeId %j', (assigneeId) => {
    expect(messagesFor({ title: 'T', assigneeId }, 'assigneeId')).toEqual([
      INVALID_ASSIGNEE_ID_MESSAGE,
    ]);
  });

  it.each([
    ['missing', {}],
    ['empty', { title: '' }],
    ['only spaces', { title: '   ' }],
  ])('TKT-1: a %s title is required', (_case, input) => {
    expect(messagesFor(input, 'title')).toEqual(['Title is required']);
  });

  it('TKT-1: limits the title to 120 characters', () => {
    const atLimit = 'a'.repeat(TICKET_TITLE_MAX_LENGTH);
    expect(createTicketSchema.parse({ title: atLimit }).title).toBe(atLimit);
    expect(messagesFor({ title: `${atLimit}a` }, 'title')).toEqual([
      'Title must be at most 120 characters',
    ]);
  });

  it('TKT-1: rejects control characters in the title', () => {
    expect(messagesFor({ title: 'bad\u0000title' }, 'title')).toEqual([
      "Title contains characters that aren't allowed",
    ]);
  });

  it('TKT-1: stores a null or blank description as null and keeps line breaks', () => {
    expect(createTicketSchema.parse({ title: 'T', description: null }).description).toBeNull();
    expect(createTicketSchema.parse({ title: 'T', description: ' \n ' }).description).toBeNull();
    expect(createTicketSchema.parse({ title: 'T', description: 'a\r\n\tb' }).description).toBe(
      'a\r\n\tb',
    );
  });

  it('TKT-1: limits the description length and rejects other control characters', () => {
    const atLimit = 'a'.repeat(TICKET_DESCRIPTION_MAX_LENGTH);
    expect(createTicketSchema.parse({ title: 'T', description: atLimit }).description).toBe(
      atLimit,
    );
    expect(messagesFor({ title: 'T', description: `${atLimit}a` }, 'description')).toEqual([
      'Description must be at most 10000 characters',
    ]);
    expect(messagesFor({ title: 'T', description: 'bad\u0000text' }, 'description')).toEqual([
      "Description contains characters that aren't allowed",
    ]);
  });

  it('TKT-1: rejects an unknown type or priority', () => {
    expect(messagesFor({ title: 'T', type: 'EPIC' }, 'type')).toEqual([
      'Type must be TASK, BUG or STORY',
    ]);
    expect(messagesFor({ title: 'T', priority: 'urgent' }, 'priority')).toEqual([
      'Priority must be LOW, MEDIUM, HIGH or CRITICAL',
    ]);
  });

  it('TKT-1: accepts a null due date and real calendar days', () => {
    expect(createTicketSchema.parse({ title: 'T', dueDate: null }).dueDate).toBeNull();
    expect(createTicketSchema.parse({ title: 'T', dueDate: '2028-02-29' }).dueDate).toBe(
      '2028-02-29',
    );
  });

  it.each([
    '2026-02-30',
    '2027-02-29',
    '2026-13-01',
    '2026-1-5',
    '01/12/2026',
    '2026-12-01T10:00:00Z',
    '0000-01-01',
    '',
  ])('TKT-1: rejects the due date %j', (dueDate) => {
    expect(messagesFor({ title: 'T', dueDate }, 'dueDate')).toEqual([DUE_DATE_FORMAT_MESSAGE]);
  });

  it.each(['status', 'number', 'rank', 'reporterId', 'projectId'])(
    'TKT-1: rejects the server-owned field %s',
    (field) => {
      const result = createTicketSchema.safeParse({ title: 'T', [field]: 'x' });

      expect(result.success).toBe(false);
      expect(result.error?.issues).toEqual([
        expect.objectContaining({ code: 'unrecognized_keys', keys: [field] }),
      ]);
    },
  );
});

describe('updateTicketSchema', () => {
  const updatedAt = '2026-11-25T10:00:00.123Z';

  it('TKT-3: keeps only the sent fields, trimmed; missing fields stay undefined (unchanged)', () => {
    expect(
      updateTicketSchema.parse({ updatedAt, title: '  New title  ', status: 'IN_REVIEW' }),
    ).toEqual({ updatedAt, title: 'New title', status: 'IN_REVIEW' });
  });

  it('TKT-3: a null or blank description and a null due date clear them', () => {
    expect(updateTicketSchema.parse({ updatedAt, description: '   ', dueDate: null })).toEqual({
      updatedAt,
      description: null,
      dueDate: null,
    });
    expect(updateTicketSchema.parse({ updatedAt, description: null }).description).toBeNull();
  });

  it('TKT-3: uses the create rules for every field', () => {
    const result = updateTicketSchema.safeParse({
      updatedAt,
      title: 'x'.repeat(TICKET_TITLE_MAX_LENGTH + 1),
      type: 'EPIC',
      priority: 'urgent',
      status: 'BLOCKED',
      dueDate: '2026-02-30',
    });

    expect(result.error?.issues.map((issue) => [issue.path[0], issue.message])).toEqual([
      ['title', `Title must be at most ${TICKET_TITLE_MAX_LENGTH} characters`],
      ['type', 'Type must be TASK, BUG or STORY'],
      ['priority', 'Priority must be LOW, MEDIUM, HIGH or CRITICAL'],
      ['status', 'Status must be TODO, IN_PROGRESS, IN_REVIEW or DONE'],
      ['dueDate', DUE_DATE_FORMAT_MESSAGE],
    ]);
  });

  it('TKT-3: requires updatedAt as an ISO date-time', () => {
    const messages = (input: object): string[] =>
      updateTicketSchema.safeParse({ title: 'T', ...input }).error?.issues.map((i) => i.message) ??
      [];

    expect(messages({})).toEqual(['updatedAt is required']);
    expect(messages({ updatedAt: '2026-11-25' })).toEqual([TICKET_UPDATED_AT_MESSAGE]);
    expect(messages({ updatedAt: 1_764_064_800_000 })).toEqual([TICKET_UPDATED_AT_MESSAGE]);
  });

  it('TKT-3: rejects a body with only updatedAt', () => {
    expect(updateTicketSchema.safeParse({ updatedAt }).error?.issues).toEqual([
      expect.objectContaining({ code: 'custom', path: [], message: TICKET_UPDATE_EMPTY_MESSAGE }),
    ]);
  });

  it('TKT-5: an assigneeId alone is a change: a user id assigns, null unassigns', () => {
    expect(updateTicketSchema.parse({ updatedAt, assigneeId: USER_ID })).toEqual({
      updatedAt,
      assigneeId: USER_ID,
    });
    expect(updateTicketSchema.parse({ updatedAt, assigneeId: null })).toEqual({
      updatedAt,
      assigneeId: null,
    });
  });

  it('TKT-5: rejects an assigneeId that is not a UUID', () => {
    expect(
      updateTicketSchema
        .safeParse({ updatedAt, assigneeId: 'x' })
        .error?.issues.map((issue) => [issue.path[0], issue.message]),
    ).toEqual([['assigneeId', INVALID_ASSIGNEE_ID_MESSAGE]]);
  });

  it.each(['estimateMinutes', 'number', 'rank', 'reporterId', 'key'])(
    'TKT-3: rejects the field %s, which is not editable here',
    (field) => {
      const result = updateTicketSchema.safeParse({ updatedAt, title: 'T', [field]: 'x' });

      expect(result.error?.issues).toEqual([
        expect.objectContaining({ code: 'unrecognized_keys', keys: [field] }),
      ]);
    },
  );
});

describe('ticketSchema', () => {
  it('TKT-1: drops internal fields such as the rank and ids', () => {
    const ticket = {
      id: '6f1c1f0e-3c4b-4a8e-9d4c-2f1b5e7a9c10',
      key: 'WEB-1',
      number: 1,
      title: 'Fix login',
      description: null,
      type: 'TASK',
      priority: 'MEDIUM',
      status: 'TODO',
      reporter: { id: '6f1c1f0e-3c4b-4a8e-9d4c-2f1b5e7a9c11', name: 'Dana' },
      assignee: null,
      dueDate: null,
      createdAt: '2026-11-25T10:00:00.000Z',
      updatedAt: '2026-11-25T10:00:00.000Z',
    };

    expect(ticketSchema.parse({ ...ticket, rank: 'a0', projectId: 'p', reporterId: 'r' })).toEqual(
      ticket,
    );
  });
});

describe('moveTicketSchema', () => {
  const issuesFor = (input: unknown): { path: string; message: string }[] => {
    const result = moveTicketSchema.safeParse(input);
    if (result.success) return [];

    return result.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
  };

  it('BRD-2: a status alone means the bottom of that column (both neighbours null)', () => {
    expect(moveTicketSchema.parse({ status: 'IN_PROGRESS' })).toEqual({
      status: 'IN_PROGRESS',
      beforeKey: null,
      afterKey: null,
    });
  });

  it('BRD-2: accepts both neighbours, and null for "no card on that side"', () => {
    expect(
      moveTicketSchema.parse({ status: 'DONE', beforeKey: 'WEB-1', afterKey: 'WEB-12' }),
    ).toEqual({ status: 'DONE', beforeKey: 'WEB-1', afterKey: 'WEB-12' });
    expect(moveTicketSchema.parse({ status: 'TODO', beforeKey: null, afterKey: 'AB-7' })).toEqual({
      status: 'TODO',
      beforeKey: null,
      afterKey: 'AB-7',
    });
  });

  it('BRD-2: the status is required and must be one of the four', () => {
    expect(issuesFor({ beforeKey: 'WEB-1' })).toEqual([
      { path: 'status', message: 'Status must be TODO, IN_PROGRESS, IN_REVIEW or DONE' },
    ]);
    expect(issuesFor({ status: 'done' })).toEqual([
      { path: 'status', message: 'Status must be TODO, IN_PROGRESS, IN_REVIEW or DONE' },
    ]);
  });

  it.each(['web-1', 'WEB-01', 'WEB-0', 'WEB12', 'W-1', 'WEBSITE-1', ' WEB-1', '', 12])(
    'BRD-2: rejects %j as a neighbour key',
    (key) => {
      expect(issuesFor({ status: 'TODO', beforeKey: key })).toEqual([
        { path: 'beforeKey', message: INVALID_TICKET_KEY_MESSAGE },
      ]);
      expect(issuesFor({ status: 'TODO', afterKey: key })).toEqual([
        { path: 'afterKey', message: INVALID_TICKET_KEY_MESSAGE },
      ]);
    },
  );

  it('BRD-2: the same card above and below is a 400 on afterKey', () => {
    expect(issuesFor({ status: 'TODO', beforeKey: 'WEB-3', afterKey: 'WEB-3' })).toEqual([
      { path: 'afterKey', message: MOVE_NEIGHBORS_SAME_MESSAGE },
    ]);
  });

  it.each(['rank', 'updatedAt', 'title', 'position'])(
    'BRD-2: rejects the unknown field %s',
    (field) => {
      const result = moveTicketSchema.safeParse({ status: 'TODO', [field]: 'x' });

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]).toMatchObject({ code: 'unrecognized_keys', keys: [field] });
    },
  );

  it('TKT-2: the key pattern captures the project key and the number', () => {
    expect(TICKET_KEY_PATTERN.exec('WEB-12')?.slice(1)).toEqual(['WEB', '12']);
  });
});
