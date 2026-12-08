import { describe, expect, it } from 'vitest';

import { rankBetween } from '../../src/lib/rank.js';

// Byte order, the order PostgreSQL uses for the Ticket.rank column (COLLATE "C").
const byteOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

describe('rankBetween', () => {
  it('TKT-1: gives the first card of an empty column a rank', () => {
    expect(rankBetween(null, null)).toBe('a0');
  });

  it('TKT-1: a rank after the last card sorts after it', () => {
    const last = rankBetween(null, null);

    expect(byteOrder(rankBetween(last, null), last)).toBe(1);
  });

  it('BRD-3: a rank before the first card sorts before it', () => {
    const first = rankBetween(null, null);

    expect(byteOrder(rankBetween(null, first), first)).toBe(-1);
  });

  it('BRD-3: a rank between two cards sorts between them', () => {
    const above = rankBetween(null, null);
    const below = rankBetween(above, null);
    const middle = rankBetween(above, below);

    expect([below, middle, above].sort(byteOrder)).toEqual([above, middle, below]);
  });

  it('TKT-1: 200 cards added at the bottom keep their order and get different ranks', () => {
    const ranks: string[] = [];
    for (let index = 0; index < 200; index += 1) {
      ranks.push(rankBetween(ranks.at(-1) ?? null, null));
    }

    expect([...ranks].sort(byteOrder)).toEqual(ranks);
    expect(new Set(ranks).size).toBe(ranks.length);
  });

  it('BRD-3: 200 cards added at the top keep their order and get different ranks', () => {
    const ranks: string[] = [];
    for (let index = 0; index < 200; index += 1) {
      ranks.unshift(rankBetween(null, ranks[0] ?? null));
    }

    expect([...ranks].sort(byteOrder)).toEqual(ranks);
    expect(new Set(ranks).size).toBe(ranks.length);
  });

  // Many moves into one gap is the worst case: every new rank must fit between two ranks that
  // are already close. The rank only gets longer, about one character per 6 moves (each
  // character is one of 62 digits, ~6 bits), so 250 moves stay well under MAX_LENGTH.
  const MOVES = 250;
  const MAX_LENGTH = 2 + MOVES / 4;

  /** A column top to bottom: strictly ordered (so no two ranks are equal) and short enough. */
  const expectHealthyColumn = (column: readonly string[]): void => {
    for (let index = 1; index < column.length; index += 1) {
      expect(byteOrder(column[index - 1] ?? '', column[index] ?? '')).toBe(-1);
    }
    expect(Math.max(...column.map((rank) => rank.length))).toBeLessThanOrEqual(MAX_LENGTH);
  };

  it(`BRD-3: ${MOVES} cards put into the same gap right below the top card stay in order`, () => {
    const top = rankBetween(null, null);
    const column = [top, rankBetween(top, null)];
    for (let index = 0; index < MOVES; index += 1) {
      column.splice(1, 0, rankBetween(top, column[1] ?? null));
    }

    expectHealthyColumn(column);
  });

  it(`BRD-3: ${MOVES} cards put into the same gap right above the bottom card stay in order`, () => {
    const top = rankBetween(null, null);
    const bottom = rankBetween(top, null);
    const column = [top, bottom];
    for (let index = 0; index < MOVES; index += 1) {
      column.splice(-1, 0, rankBetween(column.at(-2) ?? null, bottom));
    }

    expectHealthyColumn(column);
  });

  it(`BRD-3: ${MOVES} moves that keep splitting one gap in the middle stay in order`, () => {
    const column = [rankBetween(null, null)];
    column.push(rankBetween(column[0] ?? null, null));
    // Always between the two middle cards, so the gap is narrowed from both sides in turn.
    for (let index = 0; index < MOVES; index += 1) {
      const middle = Math.floor(column.length / 2);
      column.splice(middle, 0, rankBetween(column[middle - 1] ?? null, column[middle] ?? null));
    }

    expectHealthyColumn(column);
  });

  it(`BRD-3: ${MOVES} random moves in a 20-card column keep it ordered, one rank per move`, () => {
    // A small seeded generator (mulberry32), so a failure can be repeated.
    let seed = 20_261_208;
    const random = (below: number): number => {
      seed = (seed + 0x6d2b79f5) | 0;
      let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);

      return Math.floor((((value ^ (value >>> 14)) >>> 0) / 2 ** 32) * below);
    };
    const column: string[] = [];
    for (let index = 0; index < 20; index += 1) {
      column.push(rankBetween(column.at(-1) ?? null, null));
    }

    for (let move = 0; move < MOVES; move += 1) {
      // Like the server (rankForMove): take the card out, then rank it between its new
      // neighbours; the other cards keep their ranks.
      column.splice(random(column.length), 1);
      const target = random(column.length + 1);
      column.splice(target, 0, rankBetween(column[target - 1] ?? null, column[target] ?? null));
    }

    expect(column).toHaveLength(20);
    expectHealthyColumn(column);
  });

  it.each([
    ['both ranks are the same', 'a0', 'a0'],
    ['a rank is not a valid key', 'not a rank', null],
    ['a rank has a trailing zero', 'a00', null],
  ])('BRD-3: throws when %s', (_case, before, after) => {
    expect(() => rankBetween(before, after)).toThrow();
  });
});
