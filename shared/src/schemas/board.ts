import { z } from 'zod';

import { Status } from '../enums.js';
import { ticketPrioritySchema, ticketSchema, ticketTypeSchema } from './tickets.js';

// BRD-1 (architecture §11): a column shows up to 50 cards; "load more" fetches the next 50.
export const BOARD_COLUMN_LIMIT = 50;

// BRD-1: the board's columns, left to right, in workflow order. The board always returns all
// four, also when a column is empty.
export const BOARD_STATUSES = [
  Status.TODO,
  Status.IN_PROGRESS,
  Status.IN_REVIEW,
  Status.DONE,
] as const satisfies readonly Status[];

// The cursor is opaque to the client (it only sends back what the API gave it). The limit keeps
// a pasted or forged value small; real cursors are far shorter.
export const BOARD_CURSOR_MAX_LENGTH = 512;
export const INVALID_BOARD_CURSOR_MESSAGE = 'Cursor is invalid';
export const INVALID_BOARD_STATUS_MESSAGE = 'Status must be TODO, IN_PROGRESS, IN_REVIEW or DONE';

// BRD-4: the only value of the `assignee` filter: "only my tickets". The server turns it into the
// caller's id from the session; BRD-4 has no filter by another person.
export const BOARD_ASSIGNEE_ME = 'me';
export const INVALID_BOARD_ASSIGNEE_MESSAGE = 'Assignee filter must be "me"';

// BRD-1: one card on the board: what the card shows and what the client needs to open or move
// it. Picked from the ticket, so the fields mean the same everywhere; no description, and never
// the rank (an internal sort value).
export const boardCardSchema = ticketSchema.pick({
  id: true,
  key: true,
  number: true,
  title: true,
  type: true,
  priority: true,
  status: true,
  dueDate: true,
  assignee: true,
  updatedAt: true,
});

export type BoardCard = z.infer<typeof boardCardSchema>;

// BRD-1: one column: `total` is every ticket in the column (the header count; BRD-4: with filters
// on, only the tickets that match them), `items` the cards of this page in rank order, and
// `nextCursor` what to send for the next page (null: no more).
export const boardColumnSchema = z.object({
  status: z.enum(Status),
  total: z.number().int().min(0),
  items: z.array(boardCardSchema),
  nextCursor: z.string().nullable(),
});

export type BoardColumn = z.infer<typeof boardColumnSchema>;

// BRD-1: `GET /api/projects/:projectKey/board`: the four columns in workflow order.
export const boardSchema = z.object({
  columns: z.array(boardColumnSchema),
});

export type Board = z.infer<typeof boardSchema>;

// BRD-4: the board's quick filters, all optional and combined with AND: `assignee=me` (only my
// tickets), one `type` and one `priority`. Strict, so an unknown parameter is a 400 instead of
// being silently ignored; a repeated parameter (`type=BUG&type=TASK`) arrives as an array and is
// a 400 too.
export const boardFiltersSchema = z.strictObject({
  assignee: z.literal(BOARD_ASSIGNEE_ME, INVALID_BOARD_ASSIGNEE_MESSAGE).optional(),
  type: ticketTypeSchema.optional(),
  priority: ticketPrioritySchema.optional(),
});

export type BoardFilters = z.infer<typeof boardFiltersSchema>;

// BRD-1 + BRD-4: the query of `GET /api/projects/:projectKey/board`: only the filters.
export const boardQuerySchema = boardFiltersSchema;

export type BoardQuery = z.infer<typeof boardQuerySchema>;

// BRD-1: the path parameters of `GET /api/projects/:projectKey/board/columns/:status`. A plain
// (stripping) object: `projectKey` was already checked by loadProjectAccess.
export const boardColumnParamsSchema = z.object({
  status: z.enum(Status, INVALID_BOARD_STATUS_MESSAGE),
});

export type BoardColumnParams = z.infer<typeof boardColumnParamsSchema>;

// BRD-1: the query of the "load more" request. `cursor` is the `nextCursor` of the column;
// without it the column starts from the top. BRD-4: it takes the same filters as the board, so
// "load more" continues the filtered column. Strict: unknown parameters are a 400.
export const boardColumnQuerySchema = boardFiltersSchema.extend({
  cursor: z
    .string(INVALID_BOARD_CURSOR_MESSAGE)
    .min(1, INVALID_BOARD_CURSOR_MESSAGE)
    .max(BOARD_CURSOR_MAX_LENGTH, INVALID_BOARD_CURSOR_MESSAGE)
    .optional(),
});

export type BoardColumnQuery = z.infer<typeof boardColumnQuerySchema>;
