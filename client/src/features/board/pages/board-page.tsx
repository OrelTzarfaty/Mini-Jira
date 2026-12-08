import { PlusIcon } from 'lucide-react';
import type { ReactElement } from 'react';

import { DocumentTitle } from '@/components/document-title';
import { ErrorState } from '@/components/error-state';
import { Button } from '@/components/ui/button';
import { BoardColumns } from '@/features/board/components/board-columns';
import { BoardFilterBar } from '@/features/board/components/board-filter-bar';
import { BoardSkeleton } from '@/features/board/components/board-skeleton';
import { useBoard } from '@/features/board/hooks/use-board';
import { useBoardFilters } from '@/features/board/hooks/use-board-filters';
import { boardFiltersQuery, countBoardFilters } from '@/features/board/lib/board-filters';
import { useCurrentProject } from '@/features/projects/hooks/use-project';
import { useProjectTabs } from '@/features/projects/hooks/use-project-tabs';
import { TicketDeletedMessage } from '@/features/tickets/components/ticket-deleted-message';

// Narrow screens: the columns sit side by side and the board scrolls sideways, stopping at each
// column (wireframe 03 H). It reaches the screen edges (the negative margin undoes the page
// padding), so a peeking column isn't cut off early, and scroll-padding keeps the stop aligned.
const BOARD_CLASSES =
  '-mx-4 flex scroll-px-4 gap-3 overflow-x-auto px-4 pb-2 max-lg:snap-x max-lg:snap-mandatory sm:-mx-6 sm:scroll-px-6 sm:px-6';

/**
 * The project board (BRD-1, wireframe 03 A, G): one column per status, left to right in workflow
 * order, each with its total and its cards. ProjectTabsLayout draws the project header above it.
 * BRD-4: the quick filters above the columns, kept in the URL; the columns and their totals show
 * only the matching tickets.
 */
export function BoardPage(): ReactElement {
  const project = useCurrentProject();
  const { filters, setFilters } = useBoardFilters();
  const isFiltered = countBoardFilters(filters) > 0;
  const board = useBoard(project.key, filters);
  const matchCount = board.data?.columns.reduce((sum, column) => sum + column.total, 0);

  function renderContent(): ReactElement {
    if (board.data) {
      const isEmpty = board.data.columns.every((column) => column.total === 0);

      return (
        <BoardColumns
          // A new filter set starts fresh: no "Load more" pages or drag left from the last one.
          key={boardFiltersQuery(filters)}
          projectKey={project.key}
          filters={filters}
          columns={board.data.columns}
          // A new project: To Do says so and offers the next step (wireframe 03 G). With filters
          // on, an empty board only means nothing matches them.
          emptyState={isEmpty && !isFiltered ? <EmptyBoard /> : undefined}
          emptyColumnState={isFiltered ? <NoMatchingTickets /> : undefined}
          className={BOARD_CLASSES}
        />
      );
    }

    if (board.error) {
      return (
        <ErrorState
          message="Couldn't load the board."
          onRetry={() => {
            void board.refetch();
          }}
        />
      );
    }

    return <BoardSkeleton className={BOARD_CLASSES} />;
  }

  return (
    <>
      <DocumentTitle title={`${project.key} board`} />
      <BoardFilterBar filters={filters} onChange={setFilters} />
      {/* Tells screen reader users what a filter change did; the columns' counts show it on screen. */}
      <p role="status" className="sr-only">
        {isFiltered && matchCount !== undefined
          ? `${String(matchCount)} ${matchCount === 1 ? 'ticket matches' : 'tickets match'} the filters`
          : ''}
      </p>
      {renderContent()}
      {/* "WEB-12 deleted" after deleting a ticket on its page (TKT-4). */}
      <TicketDeletedMessage />
    </>
  );
}

/** An empty column with filters on (wireframe 03 F). */
function NoMatchingTickets(): ReactElement {
  return <p className="pt-1 text-sm text-muted-foreground">No tickets match the filters</p>;
}

/** The empty board's message in To Do (wireframe 03 G): it opens the header's Create ticket popup. */
function EmptyBoard(): ReactElement {
  const { openCreateTicket } = useProjectTabs();

  return (
    <div className="grid justify-items-start gap-3 pt-1">
      <p className="text-sm text-muted-foreground">No tickets yet.</p>
      {/* Outline, not navy: the header's "Create ticket" is the view's one primary button. */}
      <Button variant="outline" className="bg-background" onClick={openCreateTicket}>
        <PlusIcon aria-hidden="true" />
        Create the first ticket
      </Button>
    </div>
  );
}
