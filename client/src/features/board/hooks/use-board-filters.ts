import type { BoardFilters } from '@mini-jira/shared';
import { useSearchParams } from 'react-router';

import { parseBoardFilters, withBoardFilters } from '@/features/board/lib/board-filters';

interface BoardFiltersState {
  filters: BoardFilters;
  setFilters: (filters: BoardFilters) => void;
}

/**
 * The board's quick filters (BRD-4), kept in the URL's query string like the list's filters
 * (architecture §5.3), so a refresh, the browser's Back button, and a shared link show the same
 * filtered board. A change replaces the history entry instead of adding one, so Back leaves the
 * board rather than stepping through every filter click.
 */
export function useBoardFilters(): BoardFiltersState {
  const [searchParams, setSearchParams] = useSearchParams();

  return {
    filters: parseBoardFilters(searchParams),
    setFilters: (filters) => {
      setSearchParams((current) => withBoardFilters(current, filters), {
        replace: true,
        preventScrollReset: true,
      });
    },
  };
}
