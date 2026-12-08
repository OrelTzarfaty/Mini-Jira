import { BOARD_ASSIGNEE_ME, ticketPrioritySchema, ticketTypeSchema } from '@mini-jira/shared';
import type { BoardFilters } from '@mini-jira/shared';

/** The board's quick filters as URL and API parameters (BRD-4), in the order the URL shows them. */
const FILTER_PARAMS = [
  'assignee',
  'type',
  'priority',
] as const satisfies readonly (keyof BoardFilters)[];

/**
 * The quick filters in the board's URL (BRD-4). A value the API wouldn't take (`?type=EPIC`, an
 * edited or old link) is left out, so the board still loads, just without that filter, instead
 * of failing with a 400. The object only has the filters that are on, so equal filter sets get
 * the same query key.
 */
export function parseBoardFilters(params: URLSearchParams): BoardFilters {
  const filters: BoardFilters = {};
  const type = ticketTypeSchema.safeParse(params.get('type'));
  const priority = ticketPrioritySchema.safeParse(params.get('priority'));

  if (params.get('assignee') === BOARD_ASSIGNEE_ME) {
    filters.assignee = BOARD_ASSIGNEE_ME;
  }

  if (type.success) {
    filters.type = type.data;
  }

  if (priority.success) {
    filters.priority = priority.data;
  }

  return filters;
}

/** The filters that are on, as `name=value` pairs in a fixed order. */
function filterEntries(filters: BoardFilters): [string, string][] {
  return FILTER_PARAMS.flatMap((name) => {
    const value = filters[name];

    return value ? [[name, value]] : [];
  });
}

/**
 * The URL's search parameters with these filters in place of the old ones. Other parameters
 * stay, and a filter that is off (or was invalid) leaves the URL.
 */
export function withBoardFilters(params: URLSearchParams, filters: BoardFilters): URLSearchParams {
  const next = new URLSearchParams(params);

  FILTER_PARAMS.forEach((name) => {
    next.delete(name);
  });
  filterEntries(filters).forEach(([name, value]) => {
    next.append(name, value);
  });

  return next;
}

/** The filters as the API's query string (`assignee=me&type=BUG`), empty when none is on. */
export function boardFiltersQuery(filters: BoardFilters): string {
  return new URLSearchParams(filterEntries(filters)).toString();
}

/** How many filters are on: the phone's "Filters (n)" button (wireframe 03 H). */
export function countBoardFilters(filters: BoardFilters): number {
  return filterEntries(filters).length;
}
