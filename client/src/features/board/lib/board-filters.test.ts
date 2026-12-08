import { Priority, TicketType } from '@mini-jira/shared';
import { describe, expect, it } from 'vitest';

import {
  boardFiltersQuery,
  countBoardFilters,
  parseBoardFilters,
  withBoardFilters,
} from '@/features/board/lib/board-filters';

describe('board filters in the URL (BRD-4)', () => {
  it('reads every filter from the query string', () => {
    expect(parseBoardFilters(new URLSearchParams('assignee=me&type=BUG&priority=HIGH'))).toEqual({
      assignee: 'me',
      type: TicketType.BUG,
      priority: Priority.HIGH,
    });
  });

  it('leaves out values the API would refuse, so the board still loads', () => {
    expect(
      parseBoardFilters(new URLSearchParams('assignee=someone&type=EPIC&priority=high')),
    ).toEqual({});
  });

  it('writes the filters in a fixed order, keeps other parameters, and drops filters that are off', () => {
    const params = withBoardFilters(new URLSearchParams('type=EPIC&view=compact'), {
      priority: Priority.LOW,
      type: undefined,
      assignee: 'me',
    });

    expect(params.toString()).toBe('view=compact&assignee=me&priority=LOW');
  });

  it('builds the API query and counts the filters that are on', () => {
    const filters = { type: TicketType.STORY, priority: Priority.CRITICAL };

    expect(boardFiltersQuery(filters)).toBe('type=STORY&priority=CRITICAL');
    expect(boardFiltersQuery({})).toBe('');
    expect(countBoardFilters(filters)).toBe(2);
  });
});
