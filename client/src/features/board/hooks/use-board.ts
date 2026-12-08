import { boardSchema } from '@mini-jira/shared';
import type { Board, BoardFilters } from '@mini-jira/shared';
import { useQuery } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';

import { apiRequest } from '@/api/client';
import { filteredBoardQueryKey } from '@/api/query-keys';
import { boardFiltersQuery } from '@/features/board/lib/board-filters';

/**
 * The project's board (BRD-1): the four status columns in workflow order, each with its total
 * and its first 50 cards by rank. One request for the whole board, so the counts and the cards
 * always come from the same moment. BRD-4: only the tickets that match the quick filters, and
 * the totals count only those.
 */
export function useBoard(projectKey: string, filters: BoardFilters): UseQueryResult<Board> {
  const query = boardFiltersQuery(filters);

  return useQuery({
    queryKey: filteredBoardQueryKey(projectKey, filters),
    queryFn: ({ signal }) =>
      apiRequest(`/projects/${encodeURIComponent(projectKey)}/board${query ? `?${query}` : ''}`, {
        schema: boardSchema,
        signal,
      }),
    // Asks even when the browser thinks it is offline, so the user gets the error state with
    // "Try again" instead of a loading state that never ends (as in useProject).
    networkMode: 'always',
  });
}
