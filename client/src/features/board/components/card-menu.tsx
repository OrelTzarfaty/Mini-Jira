import { BOARD_STATUSES } from '@mini-jira/shared';
import type { BoardCard, Status } from '@mini-jira/shared';
import { EllipsisIcon } from 'lucide-react';
import type { ReactElement, Ref } from 'react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { STATUS_LABELS } from '@/features/tickets/lib/ticket-labels';

interface CardMenuProps {
  card: Pick<BoardCard, 'key' | 'status'>;
  /** Lets the board put the focus back here after a move from this menu. */
  ref?: Ref<HTMLButtonElement>;
  onMoveTo: (status: Status) => void;
  /** Moves the card one place up in its column; null on the first card, so the item is off. */
  onMoveUp: (() => void) | null;
  /** Moves the card one place down in its column; null on the last card, so the item is off. */
  onMoveDown: (() => void) | null;
}

/**
 * The card's ⋯ menu (wireframe 03 D): the way to move a card without dragging, by click, tap,
 * or keyboard (WCAG 2.5.7). "Move to" lists the four columns with a check on the current one;
 * picking another moves the card to the bottom of that column. Move up and Move down move it one
 * place inside its column (BRD-3); each is disabled where the card can't go further.
 */
export function CardMenu({
  card,
  ref,
  onMoveTo,
  onMoveUp,
  onMoveDown,
}: CardMenuProps): ReactElement {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={ref} variant="ghost" size="icon-sm" className="text-muted-foreground">
          <EllipsisIcon aria-hidden="true" />
          {/* Every card has the button: the name says which ticket it is for. */}
          <span className="sr-only">Actions for {card.key}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>Move to</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup
              value={card.status}
              onValueChange={(value) => {
                const status = BOARD_STATUSES.find((column) => column === value);

                if (status && status !== card.status) {
                  onMoveTo(status);
                }
              }}
            >
              {BOARD_STATUSES.map((status) => (
                <DropdownMenuRadioItem key={status} value={status}>
                  {STATUS_LABELS[status]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem disabled={!onMoveUp} onSelect={onMoveUp ?? undefined}>
          Move up
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!onMoveDown} onSelect={onMoveDown ?? undefined}>
          Move down
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
