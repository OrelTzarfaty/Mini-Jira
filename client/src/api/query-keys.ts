import type { BoardFilters, Status } from '@mini-jira/shared';

/**
 * Query keys that more than one module uses, so they can't drift apart (architecture §5.1).
 * The current user (AUTH-4): read by useMe, written by login, register, and the API's 401 handling.
 */
export const ME_QUERY_KEY = ['auth', 'me'] as const;

/** The current user's projects (PRJ-2 lists them); creating a project (PRJ-1) marks them stale. */
export const PROJECTS_QUERY_KEY = ['projects'] as const;

/** One project by its key (PRJ-6). Under PROJECTS_QUERY_KEY, so marking the projects stale refreshes it too. */
export function projectQueryKey(
  projectKey: string,
): readonly [...typeof PROJECTS_QUERY_KEY, string] {
  return [...PROJECTS_QUERY_KEY, projectKey];
}

/** A project's members (PRJ-3). Under the project's key, so refreshing the project refreshes them too. */
export function projectMembersQueryKey(
  projectKey: string,
): readonly [...ReturnType<typeof projectQueryKey>, 'members'] {
  return [...projectQueryKey(projectKey), 'members'];
}

/**
 * Every cached board of a project, whatever its filters (BRD-1, BRD-4). Under the project's key,
 * so creating a ticket (TKT-1) refreshes them; a move (BRD-2) cancels and restores them as one.
 */
export function boardQueryKey(
  projectKey: string,
): readonly [...ReturnType<typeof projectQueryKey>, 'board'] {
  return [...projectQueryKey(projectKey), 'board'];
}

/**
 * The board with one set of quick filters (BRD-4), `{}` for none. The filters are part of the
 * key, so each filter set is cached on its own and switching back shows it at once.
 */
export function filteredBoardQueryKey(
  projectKey: string,
  filters: BoardFilters,
): readonly [...ReturnType<typeof boardQueryKey>, BoardFilters] {
  return [...boardQueryKey(projectKey), filters];
}

/**
 * The cards "Load more" added to one board column (BRD-1), from the board's `nextCursor` for that
 * column. Under the filtered board's key (BRD-4: "load more" continues the filtered column), so
 * refreshing the board refreshes them too; a move (BRD-2) updates them in place.
 */
export function moreColumnCardsQueryKey(
  projectKey: string,
  filters: BoardFilters,
  status: Status,
  firstCursor: string | null,
): readonly [...ReturnType<typeof filteredBoardQueryKey>, 'column', Status, string | null] {
  return [...filteredBoardQueryKey(projectKey, filters), 'column', status, firstCursor];
}

/**
 * One ticket by its key (TKT-2). Under the project's key, so creating a ticket (which marks every
 * project query stale) and deleting the project refresh or drop it too.
 */
export function ticketQueryKey(
  projectKey: string,
  ticketKey: string,
): readonly [...ReturnType<typeof projectQueryKey>, 'tickets', string] {
  return [...projectQueryKey(projectKey), 'tickets', ticketKey];
}
