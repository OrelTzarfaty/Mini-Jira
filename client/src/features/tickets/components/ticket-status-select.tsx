import { BOARD_STATUSES } from '@mini-jira/shared';
import type { Status, Ticket } from '@mini-jira/shared';
import type { ReactElement } from 'react';

import { FormAlert } from '@/components/form-alert';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { useMoveTicketMutation } from '@/features/board/hooks/use-move-ticket-mutation';
import { STATUS_LABELS } from '@/features/tickets/lib/ticket-labels';
import { serverErrorMessage } from '@/lib/show-server-error';

interface TicketStatusSelectProps {
  id: string;
  projectKey: string;
  ticket: Pick<Ticket, 'key' | 'status'>;
  /** After the server saved it: the page confirms it ("Status changed to In Review"). */
  onChanged: (status: Status) => void;
}

/**
 * The status dropdown in view mode (wireframe 04 A): one choice changes the status, without
 * Edit. It is the board's move (BRD-2): the same `position` request with no neighbours, so the
 * ticket goes to the bottom of the new column, with no conflict check ("last move wins"). The
 * dropdown shows the new status at once; if the server says no, it goes back and says why.
 */
export function TicketStatusSelect({
  id,
  projectKey,
  ticket,
  onChanged,
}: TicketStatusSelectProps): ReactElement {
  const moveTicket = useMoveTicketMutation(projectKey);
  const { error } = moveTicket;

  return (
    <div className="grid gap-2">
      <NativeSelect
        id={id}
        value={ticket.status}
        className="w-full"
        onChange={(event) => {
          const status = BOARD_STATUSES.find((column) => column === event.target.value);

          if (status && status !== ticket.status) {
            moveTicket.mutate(
              { ticketKey: ticket.key, move: { status } },
              {
                onSuccess: () => {
                  onChanged(status);
                },
              },
            );
          }
        }}
      >
        {BOARD_STATUSES.map((status) => (
          <NativeSelectOption key={status} value={status}>
            {STATUS_LABELS[status]}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      {error && <FormAlert message={`Couldn't change the status. ${serverErrorMessage(error)}`} />}
    </div>
  );
}
