import {
  ASSIGNEE_NOT_MEMBER_MESSAGE,
  EDIT_CONFLICT_MESSAGE,
  ErrorCode,
  MOVE_NEIGHBOR_IS_MOVED_TICKET_MESSAGE,
  MOVE_NEIGHBOR_NOT_IN_COLUMN_MESSAGE,
  PROJECT_NOT_FOUND_MESSAGE,
  Role,
  Status,
  TICKET_DELETE_FORBIDDEN_MESSAGE,
  TICKET_NOT_FOUND_MESSAGE,
  ticketSchema,
} from '@mini-jira/shared';
import type {
  CreateTicketInput,
  MoveTicketInput,
  Ticket,
  UpdateTicketInput,
} from '@mini-jira/shared';

import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../lib/errors.js';
import { isRecordNotFound } from '../../lib/prisma-errors.js';
import { rankBetween } from '../../lib/rank.js';
import { formatTicketKey, parseTicketKey } from '../../lib/ticket-key.js';

/** The project a ticket belongs to: its id for the queries and its key for the ticket key. */
export interface TicketProject {
  id: string;
  key: string;
}

export interface TicketsService {
  /**
   * TKT-1: creates a ticket in To Do, at the bottom of the column, with the project's next
   * number (never reused). Throws 404 when the project was deleted in the meantime, and 400 on
   * `assigneeId` when the assignee isn't a member of the project (TKT-5).
   */
  createTicket(
    project: TicketProject,
    reporterId: string,
    input: CreateTicketInput,
  ): Promise<Ticket>;

  /**
   * TKT-2: the ticket with this key in this project. Throws 404 when the key is malformed, its
   * prefix is another project's key, or the project has no ticket with that number.
   */
  getTicket(project: TicketProject, ticketKey: string): Promise<Ticket>;

  /**
   * TKT-3: saves the sent fields if the ticket is still at the `updatedAt` the client loaded
   * (CON-1, architecture §10.3). Throws 404 like getTicket (also when the ticket is deleted while
   * saving), 409 EDIT_CONFLICT when someone else changed the ticket in the meantime, and 400 on
   * `assigneeId` when the new assignee isn't a member of the project (TKT-5).
   */
  updateTicket(
    project: TicketProject,
    ticketKey: string,
    input: UpdateTicketInput,
  ): Promise<Ticket>;

  /**
   * TKT-4: hard-deletes the ticket with this key in this project. Only its reporter or the
   * project owner may: any other member gets 403. Throws 404 for the same keys as getTicket, and
   * when the ticket is already gone.
   */
  deleteTicket(project: TicketProject, ticketKey: string, caller: TicketCaller): Promise<void>;

  /**
   * BRD-2, BRD-3: moves the ticket into the `status` column, right below `beforeKey` and/or
   * right above `afterKey` (neither: the bottom of the column). Updates only the moved ticket's
   * status and rank (and its updatedAt); no conflict check ("last move wins"). Throws 404 like
   * getTicket (also when the ticket is deleted while moving), and 400 on `beforeKey`/`afterKey`
   * when a neighbour isn't a ticket of this project in the target column, or is the moved ticket.
   */
  moveTicket(project: TicketProject, ticketKey: string, input: MoveTicketInput): Promise<Ticket>;
}

/** TKT-4: who is asking, for the reporter-or-owner rule. */
export interface TicketCaller {
  userId: string;
  role: Role;
}

// Only the fields the API returns; users show only their public id and name.
const USER_FIELDS = { select: { id: true, name: true } } as const;
const TICKET_FIELDS = {
  id: true,
  number: true,
  title: true,
  description: true,
  type: true,
  priority: true,
  status: true,
  dueDate: true,
  createdAt: true,
  updatedAt: true,
  reporter: USER_FIELDS,
  assignee: USER_FIELDS,
} as const;

interface TicketRow {
  id: string;
  number: number;
  title: string;
  description: string | null;
  type: Ticket['type'];
  priority: Ticket['priority'];
  status: Ticket['status'];
  dueDate: Date | null;
  createdAt: Date;
  updatedAt: Date;
  reporter: Ticket['reporter'];
  assignee: Ticket['assignee'];
}

/** A DATE column comes back as midnight UTC of that day; the API sends only the day. */
export function toCalendarDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** The API shape of a ticket row, parsed through the shared schema (a DTO, standards §6.3). */
function toTicketResponse(projectKey: string, ticket: TicketRow): Ticket {
  return ticketSchema.parse({
    ...ticket,
    key: formatTicketKey(projectKey, ticket.number),
    dueDate: ticket.dueDate === null ? null : toCalendarDay(ticket.dueDate),
    createdAt: ticket.createdAt.toISOString(),
    updatedAt: ticket.updatedAt.toISOString(),
  });
}

const ticketNotFound = (): NotFoundError => new NotFoundError(TICKET_NOT_FOUND_MESSAGE);

/** TKT-2: the ticket number from a key, or a 404 when the key isn't one of this project's. */
function ticketNumberIn(project: TicketProject, ticketKey: string): number {
  const parts = parseTicketKey(ticketKey);
  if (parts?.projectKey !== project.key) {
    throw ticketNotFound();
  }

  return parts.number;
}

/** "2026-12-01" is parsed as midnight UTC, which the DATE column stores as that day. */
const toDueDateColumn = (dueDate: string | null): Date | null =>
  dueDate === null ? null : new Date(dueDate);

/**
 * TKT-5: the assignee must be a member of this project. Call it inside the transaction that
 * writes the ticket. `FOR SHARE` locks the membership row until that transaction ends, so a
 * member removal at the same moment (PRJ-4, which deletes the row and then unassigns the user's
 * tickets) either waits and then also unassigns this ticket, or commits first, and then this
 * finds no row. Without the lock, a ticket could stay assigned to a removed member.
 * A user of another project and an id no user has get the same 400, so the answer never says
 * whether the user exists.
 */
async function assertAssigneeIsMember(
  tx: Prisma.TransactionClient,
  projectId: string,
  assigneeId: string,
): Promise<void> {
  const membership = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM "ProjectMember"
    WHERE "projectId" = ${projectId}::uuid AND "userId" = ${assigneeId}::uuid
    FOR SHARE`;
  if (membership.length === 0) {
    throw new ValidationError(ASSIGNEE_NOT_MEMBER_MESSAGE, [
      { field: 'assigneeId', message: ASSIGNEE_NOT_MEMBER_MESSAGE },
    ]);
  }
}

/**
 * BRD-2 (architecture §10.2): every write that picks a rank (create, a status change in the edit
 * form, a board move) calls this first in its transaction, so they run one at a time per
 * project. Without it, two of them could read the same "last card" or the same gap and give two
 * cards the same rank. The create's ticketCounter increment (§10.1) takes the same lock: an
 * UPDATE of a non-key column locks the row FOR NO KEY UPDATE, which conflicts with itself. That
 * mode, unlike FOR UPDATE, doesn't block the foreign-key checks of inserts into the project
 * (adding a member or a ticket only takes FOR KEY SHARE). The waiting transaction then reads the
 * ranks again (READ COMMITTED: each statement sees what committed before it started), so it
 * sees the card the first one placed. Throws 404 when the project was deleted in the meantime.
 */
async function lockProjectRanks(tx: Prisma.TransactionClient, projectId: string): Promise<void> {
  const project = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM "Project" WHERE "id" = ${projectId}::uuid FOR NO KEY UPDATE`;
  if (project.length === 0) {
    throw new NotFoundError(PROJECT_NOT_FOUND_MESSAGE);
  }
}

/** BRD-2: a neighbour card of a move: what the rank needs, and its updatedAt for a repair. */
interface Neighbor {
  id: string;
  rank: string;
  updatedAt: Date;
}

type NeighborField = 'beforeKey' | 'afterKey';

/**
 * BRD-2: the neighbour card with this key. It must be a ticket of this project in the target
 * column, and not the moved ticket; otherwise a 400 on its field. A key with another project's
 * prefix, an unknown number and a card in another column get the same message.
 */
async function findNeighbor(
  tx: Prisma.TransactionClient,
  project: TicketProject,
  movedId: string,
  status: Status,
  field: NeighborField,
  ticketKey: string,
): Promise<Neighbor> {
  const invalid = (message: string): ValidationError =>
    new ValidationError(message, [{ field, message }]);
  const parts = parseTicketKey(ticketKey);
  if (parts?.projectKey !== project.key) {
    throw invalid(MOVE_NEIGHBOR_NOT_IN_COLUMN_MESSAGE);
  }

  const neighbor = await tx.ticket.findUnique({
    where: { projectId_number: { projectId: project.id, number: parts.number } },
    select: { id: true, status: true, rank: true, updatedAt: true },
  });
  if (neighbor?.id === movedId) {
    throw invalid(MOVE_NEIGHBOR_IS_MOVED_TICKET_MESSAGE);
  }
  if (neighbor?.status !== status) {
    throw invalid(MOVE_NEIGHBOR_NOT_IN_COLUMN_MESSAGE);
  }

  return neighbor;
}

/**
 * BRD-2, BRD-3 (architecture §10.2): the rank of a card moved into a column, between the
 * neighbours the client saw. The column is read without the moved card, and the bound on the
 * other side is the nearest card in the database, not the client's other neighbour: after an
 * earlier move into the same gap (or any change this client hasn't seen yet), that card is
 * closer, and the new rank must go between the real neighbours to stay unique.
 *
 * - `before` given: right below it (between its rank and the next higher rank in the column).
 *   This also covers both neighbours in order. If the client's `after` is above `before` (a
 *   stale view: someone reordered them), the card still goes right below `before`.
 * - Only `after`: right above it (between the next lower rank and its rank).
 * - Neither: the bottom of the column.
 *
 * A tie (`before` and `after` share one rank) can be left from before lockProjectRanks existed
 * (a create racing an edit-form status change, TKT-3). No rank fits strictly between equal ranks
 * (generateKeyBetween throws), so we repair it here: `after` gets a rank between the tie and the
 * next higher rank, and the moved card goes between the tie and that new rank. One extra row,
 * only in this rare case. Its updatedAt is kept, because none of its fields changed, so an open
 * edit form for it doesn't get a 409. (Tied cards sort by id; a third card in the same tie, which
 * no known race creates, could end up above the moved card.)
 */
async function rankForMove(
  tx: Prisma.TransactionClient,
  column: { projectId: string; status: Status; movedId: string },
  before: Neighbor | null,
  after: Neighbor | null,
): Promise<string> {
  const others = {
    projectId: column.projectId,
    status: column.status,
    id: { not: column.movedId },
  };

  if (before) {
    const next = await tx.ticket.findFirst({
      where: { ...others, rank: { gt: before.rank } },
      orderBy: { rank: 'asc' },
      select: { rank: true },
    });
    const upper = next?.rank ?? null;
    if (after?.rank !== before.rank) {
      return rankBetween(before.rank, upper);
    }

    const repaired = rankBetween(before.rank, upper);
    // updateMany: the neighbour may have been deleted meanwhile (a delete doesn't take the
    // project lock); then there is nothing to repair, and the moved card's rank is still fine.
    await tx.ticket.updateMany({
      where: { id: after.id, projectId: column.projectId },
      data: { rank: repaired, updatedAt: after.updatedAt },
    });

    return rankBetween(before.rank, repaired);
  }

  if (after) {
    const previous = await tx.ticket.findFirst({
      where: { ...others, rank: { lt: after.rank } },
      orderBy: { rank: 'desc' },
      select: { rank: true },
    });

    return rankBetween(previous?.rank ?? null, after.rank);
  }

  const last = await tx.ticket.findFirst({
    where: others,
    orderBy: { rank: 'desc' },
    select: { rank: true },
  });

  return rankBetween(last?.rank ?? null, null);
}

export function createTicketsService(prisma: PrismaClient): TicketsService {
  return {
    // TKT-1 (architecture §10.1, §10.2): one transaction, three steps, in this order.
    // 1. The atomic increment takes a row lock on the project, so a second create in the same
    //    project waits here until the first one commits, and then gets the next number. Numbers
    //    are unique and never reused (the counter only goes up; the (projectId, number) unique
    //    index is the safety net).
    // 2. The rank is read after the lock: in READ COMMITTED each statement sees every row
    //    committed before it started, so the waiting create sees the ticket the first one added
    //    and goes below it. The (projectId, status, rank) index finds the last To Do card.
    // 3. The insert, with picked fields only: the request body never reaches Prisma as it is.
    // If any step fails, all three roll back, so no number is spent on a ticket that wasn't saved.
    // TKT-5: an assignee is checked first, in the same transaction (see assertAssigneeIsMember).
    async createTicket(
      project,
      reporterId,
      { title, description, type, priority, dueDate, assigneeId },
    ) {
      try {
        const ticket = await prisma.$transaction(async (tx) => {
          if (typeof assigneeId === 'string') {
            await assertAssigneeIsMember(tx, project.id, assigneeId);
          }
          const { ticketCounter } = await tx.project.update({
            where: { id: project.id },
            data: { ticketCounter: { increment: 1 } },
            select: { ticketCounter: true },
          });
          const lastInTodo = await tx.ticket.findFirst({
            where: { projectId: project.id, status: Status.TODO },
            orderBy: { rank: 'desc' },
            select: { rank: true },
          });

          return tx.ticket.create({
            data: {
              projectId: project.id,
              number: ticketCounter,
              title,
              description,
              type,
              priority,
              status: Status.TODO,
              rank: rankBetween(lastInTodo?.rank ?? null, null),
              reporterId,
              // Missing or null: unassigned.
              assigneeId: assigneeId ?? null,
              dueDate: toDueDateColumn(dueDate),
            },
            select: TICKET_FIELDS,
          });
        });

        return toTicketResponse(project.key, ticket);
      } catch (error) {
        // The project was deleted after loadProjectAccess checked it: the same 404 as for a
        // missing project.
        if (isRecordNotFound(error)) {
          throw new NotFoundError(PROJECT_NOT_FOUND_MESSAGE);
        }
        throw error;
      }
    },

    // TKT-2: the key's prefix must be this project's key, so WEB-3 under /projects/API/... is
    // a 404 and never another project's ticket. The query is also scoped by the project id
    // (architecture §6), and the (projectId, number) unique index finds the row directly.
    async getTicket(project, ticketKey) {
      const number = ticketNumberIn(project, ticketKey);
      const ticket = await prisma.ticket.findUnique({
        where: { projectId_number: { projectId: project.id, number } },
        select: TICKET_FIELDS,
      });
      if (!ticket) {
        throw ticketNotFound();
      }

      return toTicketResponse(project.key, ticket);
    },

    // TKT-3 (architecture §10.3): one transaction.
    // 1. Find the ticket by key, scoped by the project like getTicket.
    // 2. TKT-5: a new assignee must be a member of the project (null unassigns, no check).
    // 3. A new status puts the ticket at the bottom of the new column, like a /position move
    //    without neighbours (§10.2), so the (projectId, status, rank) order stays valid. The
    //    project lock (BRD-2) comes after the assignee check, in the same order as in create.
    // 4. The conditional update: `WHERE id AND updatedAt = <the client's updatedAt>`. In READ
    //    COMMITTED a concurrent save that commits first changes updatedAt (@updatedAt sets it on
    //    every update), so PostgreSQL re-checks the row and this update matches 0 rows: no lost
    //    update. 0 rows means the ticket was deleted (404) or changed (409); either way nothing
    //    was written. Only the picked fields reach Prisma; a missing field (undefined) stays as it is.
    async updateTicket(project, ticketKey, { updatedAt, dueDate, status, assigneeId, ...fields }) {
      const number = ticketNumberIn(project, ticketKey);

      const ticket = await prisma.$transaction(async (tx) => {
        const current = await tx.ticket.findUnique({
          where: { projectId_number: { projectId: project.id, number } },
          select: { id: true, status: true },
        });
        if (!current) {
          throw ticketNotFound();
        }

        if (typeof assigneeId === 'string') {
          await assertAssigneeIsMember(tx, project.id, assigneeId);
        }

        let rank: string | undefined;
        if (status !== undefined && status !== current.status) {
          // BRD-2: one rank writer at a time per project, so a create or a board move at the
          // same moment can't pick the same bottom rank (see lockProjectRanks).
          await lockProjectRanks(tx, project.id);
          const lastInStatus = await tx.ticket.findFirst({
            where: { projectId: project.id, status },
            orderBy: { rank: 'desc' },
            select: { rank: true },
          });
          rank = rankBetween(lastInStatus?.rank ?? null, null);
        }

        const { count } = await tx.ticket.updateMany({
          where: { id: current.id, projectId: project.id, updatedAt: new Date(updatedAt) },
          data: {
            title: fields.title,
            description: fields.description,
            type: fields.type,
            priority: fields.priority,
            status,
            rank,
            assigneeId,
            dueDate: dueDate === undefined ? undefined : toDueDateColumn(dueDate),
          },
        });
        if (count === 0) {
          const stillThere = await tx.ticket.findUnique({
            where: { id: current.id },
            select: { id: true },
          });
          throw stillThere
            ? new ConflictError(ErrorCode.EDIT_CONFLICT, EDIT_CONFLICT_MESSAGE)
            : ticketNotFound();
        }

        // ACT-1: the activity entries for a changed status or priority (and assignee, TKT-5) are
        // written here, in this transaction, so the history and the ticket change together.

        return tx.ticket.findUniqueOrThrow({ where: { id: current.id }, select: TICKET_FIELDS });
      });

      return toTicketResponse(project.key, ticket);
    },

    // TKT-4 (architecture §6 rule 4, §10.5): the permission is part of the DELETE itself, so
    // there is no "read the reporter, then delete" gap. A member's delete only matches a ticket
    // they reported; the owner's matches any ticket of the project. Both are scoped by the
    // project id and found through the (projectId, number) unique index. Only when nothing was
    // deleted do we look again, to tell "not yours" (403) from "not there" (404, also when a
    // parallel request deleted it first). The number is never handed out again: the project's
    // ticketCounter only goes up (§10.1). Comments and activity will go with the ticket through
    // ON DELETE CASCADE once their tables exist.
    async deleteTicket(project, ticketKey, { userId, role }) {
      const ticketWhere = { projectId: project.id, number: ticketNumberIn(project, ticketKey) };
      const { count } = await prisma.ticket.deleteMany({
        where: role === Role.OWNER ? ticketWhere : { ...ticketWhere, reporterId: userId },
      });
      if (count > 0) {
        return;
      }

      const stillThere = await prisma.ticket.count({ where: ticketWhere });
      throw stillThere > 0 ? new ForbiddenError(TICKET_DELETE_FORBIDDEN_MESSAGE) : ticketNotFound();
    },

    // BRD-2, BRD-3 (architecture §10.2, §11): one transaction.
    // 1. The project lock: moves, creates and edit-form status changes in this project run one
    //    at a time, so two of them never compute the same rank (see lockProjectRanks).
    // 2. The ticket by key, scoped by the project like getTicket (404 otherwise).
    // 3. The neighbours (400 on their field when they aren't in the target column).
    // 4. The rank between the real neighbours (rankForMove), then one UPDATE of the moved row:
    //    status and rank (Prisma's @updatedAt sets a new updatedAt, so an open edit form gets a
    //    409 on save). No updatedAt condition: board moves are "last move wins" (§11).
    async moveTicket(project, ticketKey, { status, beforeKey, afterKey }) {
      const number = ticketNumberIn(project, ticketKey);

      const ticket = await prisma.$transaction(async (tx) => {
        await lockProjectRanks(tx, project.id);
        const moved = await tx.ticket.findUnique({
          where: { projectId_number: { projectId: project.id, number } },
          select: { id: true },
        });
        if (!moved) {
          throw ticketNotFound();
        }

        const neighbor = (field: NeighborField, key: string | null): Promise<Neighbor | null> =>
          key === null
            ? Promise.resolve(null)
            : findNeighbor(tx, project, moved.id, status, field, key);
        const before = await neighbor('beforeKey', beforeKey);
        const after = await neighbor('afterKey', afterKey);
        const rank = await rankForMove(
          tx,
          { projectId: project.id, status, movedId: moved.id },
          before,
          after,
        );

        // A delete doesn't wait for the project lock: 0 rows means the ticket was deleted after
        // step 2, and the throw also rolls back a tie repair.
        const { count } = await tx.ticket.updateMany({
          where: { id: moved.id, projectId: project.id },
          data: { status, rank },
        });
        if (count === 0) {
          throw ticketNotFound();
        }

        // ACT-1: when the status changed, the STATUS activity entry is written here, in this
        // transaction (architecture §10.2), so the history and the move change together.

        return tx.ticket.findUniqueOrThrow({ where: { id: moved.id }, select: TICKET_FIELDS });
      });

      return toTicketResponse(project.key, ticket);
    },
  };
}
