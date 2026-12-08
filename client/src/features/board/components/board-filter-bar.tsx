import { BOARD_ASSIGNEE_ME, ticketPrioritySchema, ticketTypeSchema } from '@mini-jira/shared';
import type { BoardFilters } from '@mini-jira/shared';
import { ChevronDownIcon, ListFilterIcon } from 'lucide-react';
import { useRef } from 'react';
import type { ReactElement } from 'react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { countBoardFilters } from '@/features/board/lib/board-filters';
import { PRIORITY_LABELS, TICKET_TYPE_LABELS } from '@/features/tickets/lib/ticket-labels';
import { cn } from '@/lib/utils';

// Wireframe 03 F, DESIGN.md: a filter that is on gets a navy outline. Its words say so too
// ("Type: Bug", a ticked box), so the colour is never the only sign (WCAG 1.4.1).
const ACTIVE_CLASSES = 'border-primary inset-ring-1 inset-ring-primary';

// The "Only my tickets" box looks like the outline buttons next to it, 32px tall.
const TOGGLE_CLASSES =
  'inline-flex h-8 cursor-pointer items-center gap-2 rounded-lg border border-input bg-background px-2.5 text-sm font-medium whitespace-nowrap select-none hover:bg-muted';

// The menus' "no filter" choice. Not a real type or priority, so it can never clash with one.
const ANY_VALUE = 'ANY';

interface BoardFilterBarProps {
  filters: BoardFilters;
  onChange: (filters: BoardFilters) => void;
}

/**
 * The board's quick filters (BRD-4, wireframe 03 A, F, H): "Only my tickets", one type, and one
 * priority, combined. From 640px they sit in a row above the columns; on a phone a "Filters (n)"
 * button opens them in a panel, so they don't take a row of the small screen.
 */
export function BoardFilterBar({ filters, onChange }: BoardFilterBarProps): ReactElement {
  const activeCount = countBoardFilters(filters);

  return (
    <div role="group" aria-label="Quick filters" className="mb-4">
      <div className="flex flex-wrap items-center gap-2 max-sm:hidden">
        <FilterControls filters={filters} onChange={onChange} />
      </div>
      <Popover>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            className={cn('bg-background sm:hidden', activeCount > 0 && ACTIVE_CLASSES)}
          >
            <ListFilterIcon aria-hidden="true" />
            Filters{activeCount > 0 && ` (${String(activeCount)})`}
          </Button>
        </PopoverTrigger>
        <PopoverContent aria-label="Quick filters" align="start" className="w-64 items-start">
          <FilterControls filters={filters} onChange={onChange} />
        </PopoverContent>
      </Popover>
    </div>
  );
}

/** The filters themselves, the same in the row and in the phone's panel. */
function FilterControls({ filters, onChange }: BoardFilterBarProps): ReactElement {
  const onlyMineRef = useRef<HTMLInputElement>(null);
  const isOnlyMine = filters.assignee === BOARD_ASSIGNEE_ME;

  return (
    <>
      <label className={cn(TOGGLE_CLASSES, isOnlyMine && ACTIVE_CLASSES)}>
        <input
          ref={onlyMineRef}
          type="checkbox"
          className="size-4 accent-primary"
          checked={isOnlyMine}
          onChange={(event) => {
            onChange({
              ...filters,
              assignee: event.target.checked ? BOARD_ASSIGNEE_ME : undefined,
            });
          }}
        />
        Only my tickets
      </label>
      <FilterMenu
        name="Type"
        anyLabel="All types"
        options={ticketTypeSchema.options}
        labels={TICKET_TYPE_LABELS}
        value={filters.type}
        onChange={(type) => {
          onChange({ ...filters, type });
        }}
      />
      <FilterMenu
        name="Priority"
        anyLabel="All priorities"
        options={ticketPrioritySchema.options}
        labels={PRIORITY_LABELS}
        value={filters.priority}
        onChange={(priority) => {
          onChange({ ...filters, priority });
        }}
      />
      {countBoardFilters(filters) > 0 && (
        <Button
          variant="ghost"
          onClick={() => {
            onChange({});
            // The button goes away with the filters: the focus moves to the first filter
            // instead of being lost.
            onlyMineRef.current?.focus();
          }}
        >
          Clear filters
        </Button>
      )}
    </>
  );
}

interface FilterMenuProps<T extends string> {
  /** What the menu filters by: its button says "Type", or "Type: Bug" with a filter on. */
  name: string;
  anyLabel: string;
  options: readonly T[];
  labels: Record<T, string>;
  value: T | undefined;
  onChange: (value: T | undefined) => void;
}

/** A one-choice filter menu (wireframe 03 F): "All …" turns the filter off. */
function FilterMenu<T extends string>({
  name,
  anyLabel,
  options,
  labels,
  value,
  onChange,
}: FilterMenuProps<T>): ReactElement {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className={cn('bg-background', value && ACTIVE_CLASSES)}>
          {value ? `${name}: ${labels[value]}` : name}
          <ChevronDownIcon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup
          value={value ?? ANY_VALUE}
          onValueChange={(next) => {
            onChange(options.find((option) => option === next));
          }}
        >
          <DropdownMenuRadioItem value={ANY_VALUE}>{anyLabel}</DropdownMenuRadioItem>
          {options.map((option) => (
            <DropdownMenuRadioItem key={option} value={option}>
              {labels[option]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
