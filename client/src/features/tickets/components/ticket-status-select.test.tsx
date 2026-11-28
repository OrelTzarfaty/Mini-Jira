import { ErrorCode, Status } from '@mini-jira/shared';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { mockMoveTicket } from '@/test/board';
import { mockProject } from '@/test/project';
import { renderRoute } from '@/test/render-route';
import { mockLoggedIn } from '@/test/session';
import { findTicketMessage, mockTicket, TEST_TICKET } from '@/test/tickets';

async function openTicketPage(): Promise<HTMLElement> {
  mockLoggedIn();
  mockProject();
  mockTicket();
  renderRoute(`/projects/WEB/tickets/${TEST_TICKET.key}`);

  return screen.findByRole('combobox', { name: 'Status' });
}

describe('Status dropdown on the ticket page (BRD-2)', () => {
  it('BRD-2: one choice moves the ticket with the board move (no neighbours) and confirms it', async () => {
    const move = mockMoveTicket({ hold: true });
    const status = await openTicketPage();

    expect(status).toHaveValue(Status.IN_PROGRESS);

    await userEvent.selectOptions(status, Status.IN_REVIEW);

    // At once, before the server answers.
    expect(status).toHaveValue(Status.IN_REVIEW);
    expect(move.bodies).toEqual([{ status: Status.IN_REVIEW }]);

    mockTicket({ ...TEST_TICKET, status: Status.IN_REVIEW });
    move.answer();

    expect(await findTicketMessage('Status changed to In Review')).toBeVisible();
    expect(status).toHaveValue(Status.IN_REVIEW);
  });

  it('BRD-2: when the server refuses, the dropdown goes back and says why', async () => {
    mockMoveTicket({
      error: { status: 500, code: ErrorCode.INTERNAL_ERROR, message: 'Something went wrong' },
    });
    const status = await openTicketPage();

    await userEvent.selectOptions(status, Status.DONE);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't change the status. Something went wrong",
    );
    expect(status).toHaveValue(Status.IN_PROGRESS);
  });
});
