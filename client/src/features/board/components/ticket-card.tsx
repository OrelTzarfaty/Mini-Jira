import { Priority, TicketType } from '@mini-jira/shared';
import type { BoardCard, Status } from '@mini-jira/shared';
import {
  BookOpenIcon,
  BugIcon,
  CalendarIcon,
  CalendarX2Icon,
  ChevronDownIcon,
  ChevronsUpIcon,
  ChevronUpIcon,
  EqualIcon,
  SquareCheckBigIcon,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { HTMLAttributes, ReactElement, ReactNode, Ref } from 'react';
import { Link } from 'react-router';

import { Avatar } from '@/components/avatar';
import { isOverdue } from '@/features/tickets/lib/is-overdue';
import { PRIORITY_LABELS, TICKET_TYPE_LABELS } from '@/features/tickets/lib/ticket-labels';
import { formatDueDate } from '@/lib/format-date';
import { cn } from '@/lib/utils';

// Wireframe 03 B: ☑ Task · 🐞 Bug · 📘 Story.
const TYPE_ICONS: Record<TicketType, LucideIcon> = {
  [TicketType.TASK]: SquareCheckBigIcon,
  [TicketType.BUG]: BugIcon,
  [TicketType.STORY]: BookOpenIcon,
};

// Wireframe 03 B: ⏫ Critical · ▲ High · ● Medium · ▼ Low. The word always shows next to the icon.
const PRIORITY_ICONS: Record<Priority, LucideIcon> = {
  [Priority.CRITICAL]: ChevronsUpIcon,
  [Priority.HIGH]: ChevronUpIcon,
  [Priority.MEDIUM]: EqualIcon,
  [Priority.LOW]: ChevronDownIcon,
};

interface TicketCardProps {
  projectKey: string;
  card: BoardCard;
  /** Lets "Load more" and a finished move put the focus on the card. */
  ref?: Ref<HTMLAnchorElement>;
  /** What makes the card draggable (BRD-2): dnd-kit's listeners and the drag instructions. */
  dragHandleProps?: HTMLAttributes<HTMLAnchorElement>;
  /** The card's ⋯ menu (BRD-2), in the top right corner. */
  menu?: ReactNode;
}

const CARD_CLASSES = 'grid gap-2 rounded-lg border bg-background p-3 text-sm';

/**
 * One ticket on the board (BRD-1, wireframe 03 B): type icon and key, the title (two lines at
 * most), priority, due date, and assignee. The whole card opens the ticket page (TKT-2) and is
 * what you drag (BRD-2); the ⋯ menu sits next to the link, not inside it, because a button
 * can't be inside a link. The estimate waits for the mentor's OK (DOC-5).
 */
export function TicketCard({
  projectKey,
  card,
  ref,
  dragHandleProps,
  menu,
}: TicketCardProps): ReactElement {
  return (
    <div className="relative">
      <Link
        ref={ref}
        to={`/projects/${projectKey}/tickets/${card.key}`}
        {...dragHandleProps}
        // touch-manipulation: a long press picks the card up on a phone (BRD-2) instead of
        // zooming, and no callout menu opens over it.
        className={cn(
          CARD_CLASSES,
          'touch-manipulation transition-colors [-webkit-touch-callout:none] hover:border-input',
        )}
      >
        <TicketCardContent card={card} />
      </Link>
      {menu && <div className="absolute top-2 right-2">{menu}</div>}
    </div>
  );
}

/**
 * The card lifted under the pointer or keyboard while it is dragged (wireframe 03 C): the same
 * look with the large shadow, because it floats above the board (DESIGN.md "Flat Desk Rule").
 * Not a link: it is only a picture of the card, and screen readers hear the announcements.
 */
export function TicketCardPreview({ card }: { card: BoardCard }): ReactElement {
  return (
    <div aria-hidden="true" className={cn(CARD_CLASSES, 'cursor-grabbing border-input shadow-lg')}>
      <TicketCardContent card={card} />
    </div>
  );
}

function TicketCardContent({ card }: { card: BoardCard }): ReactElement {
  const TypeIcon = TYPE_ICONS[card.type];
  const PriorityIcon = PRIORITY_ICONS[card.priority];

  // The {' '} between the parts keep the link's name readable for screen readers ("Bug WEB-12
  // Fix login redirect High ..."); in a grid or flex box they take no space.
  return (
    <>
      {/* pr-8: room for the ⋯ button in the corner. */}
      <span className="flex items-center gap-1.5 pr-8 text-muted-foreground">
        <TypeIcon aria-hidden="true" className="size-4 shrink-0" />
        <span className="sr-only">{TICKET_TYPE_LABELS[card.type]}</span>{' '}
        <span className="font-medium">{card.key}</span>
      </span>{' '}
      {/* break-words: a long word without spaces wraps instead of widening the column. */}
      <span className="line-clamp-2 font-medium break-words">{card.title}</span>{' '}
      <span className="flex items-center gap-1.5">
        <PriorityIcon aria-hidden="true" className="size-4 shrink-0" />
        {PRIORITY_LABELS[card.priority]}
      </span>{' '}
      <span className="flex min-h-8 items-center justify-between gap-2">
        {card.dueDate !== null && <DueDate dueDate={card.dueDate} status={card.status} />}{' '}
        <Assignee assignee={card.assignee} />
      </span>
    </>
  );
}

function DueDate({ dueDate, status }: { dueDate: string; status: Status }): ReactElement {
  const overdue = isOverdue({ dueDate, status });
  // Red is for overdue dates only (DESIGN.md), and never alone: the calendar icon changes too.
  const Icon = overdue ? CalendarX2Icon : CalendarIcon;

  return (
    <span
      className={cn(
        'flex items-center gap-1.5',
        overdue ? 'font-medium text-destructive' : 'text-muted-foreground',
      )}
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      <span className="sr-only">{overdue ? 'Overdue, due' : 'Due'}</span> {formatDueDate(dueDate)}
    </span>
  );
}

function Assignee({ assignee }: { assignee: BoardCard['assignee'] }): ReactElement {
  if (assignee === null) {
    // Wireframe 03 B: ◌ an empty dashed circle.
    return (
      <span
        role="img"
        aria-label="Unassigned"
        className="ml-auto size-8 shrink-0 rounded-full border border-dashed border-input"
      />
    );
  }

  return <Avatar name={assignee.name} className="ml-auto" />;
}
