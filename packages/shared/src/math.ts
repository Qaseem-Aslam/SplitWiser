import type { ExpensePayer, ExpenseSplit, SplitMode } from './types.js';

export interface SplitParticipantInput {
  userId: string;
  /**
   * - EQUAL: ignored (or null)
   * - EXACT: exact integer minor units owed (>= 0)
   * - PERCENTAGE: basis points (10000 = 100.00%, e.g., 3333 = 33.33%)
   * - SHARES: positive weight scaled by 100 (e.g., 100 = 1 share, 150 = 1.5 shares, 50 = 0.5 share)
   */
  inputValue?: number | null;
}

/**
 * Deterministic 32-bit FNV-1a hash used strictly for fair, stable Largest Remainder
 * tie-breaking keyed on (expenseId, userId) per FR-EXP-06.
 */
export function stableTieBreakHash(expenseId: string, userId: string): number {
  const input = `${expenseId}:${userId}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Validates payers array against totalAmount (FR-EXP-04).
 */
export function validatePayers(totalAmount: number, payers: ExpensePayer[]): void {
  if (!Number.isSafeInteger(totalAmount) || totalAmount <= 0) {
    throw new Error('totalAmount must be a positive integer in minor units');
  }
  if (!Array.isArray(payers) || payers.length === 0) {
    throw new Error('At least one payer is required');
  }
  const seen = new Set<string>();
  let sum = 0;
  for (const p of payers) {
    if (!p.userId) {
      throw new Error('Payer userId is required');
    }
    if (seen.has(p.userId)) {
      throw new Error(`Duplicate payer: ${p.userId}`);
    }
    seen.add(p.userId);
    if (!Number.isSafeInteger(p.amountPaid) || p.amountPaid <= 0) {
      throw new Error(`Payer ${p.userId} amountPaid must be a positive integer`);
    }
    sum += p.amountPaid;
  }
  if (sum !== totalAmount) {
    throw new Error(
      `Sum of payer amounts (${sum}) must equal totalAmount (${totalAmount})`,
    );
  }
}

/**
 * Largest Remainder allocator using exact integer numerator/denominator arithmetic
 * (zero IEEE-754 floats) and deterministic hash tie-breaking on (expenseId, userId).
 */
function allocateByWeights(
  expenseId: string,
  totalAmount: number,
  weightedItems: Array<{ userId: string; weight: number; inputValue: number | null }>,
): ExpenseSplit[] {
  const totalWeight = weightedItems.reduce((acc, item) => acc + item.weight, 0);
  if (!Number.isSafeInteger(totalWeight) || totalWeight <= 0) {
    throw new Error('Total split weight must be positive');
  }

  const totalBig = BigInt(totalAmount);
  const weightSumBig = BigInt(totalWeight);

  const preliminary = weightedItems.map((item) => {
    const numerator = totalBig * BigInt(item.weight);
    const floorShare = Number(numerator / weightSumBig);
    const remainder = numerator % weightSumBig; // exact rational remainder numerator
    return {
      userId: item.userId,
      inputValue: item.inputValue,
      floorShare,
      remainder,
      tieBreak: stableTieBreakHash(expenseId, item.userId),
    };
  });

  const allocated = preliminary.reduce((acc, p) => acc + p.floorShare, 0);
  const leftover = totalAmount - allocated;

  if (leftover > 0) {
    const ranked = [...preliminary].sort((a, b) => {
      if (b.remainder !== a.remainder) {
        return b.remainder > a.remainder ? 1 : -1;
      }
      if (a.tieBreak !== b.tieBreak) {
        return a.tieBreak - b.tieBreak;
      }
      return a.userId.localeCompare(b.userId);
    });

    for (let i = 0; i < leftover; i++) {
      const target = ranked[i];
      if (target) {
        target.floorShare += 1;
      }
    }
  }

  return preliminary.map((p) => ({
    userId: p.userId,
    amountOwed: p.floorShare,
    inputValue: p.inputValue,
  }));
}

/**
 * Computes exact persisted integer minor-unit splits for all 4 PRD split modes
 * (FR-EXP-05 & FR-EXP-06). Always guarantees sum(amountOwed) === totalAmount.
 */
export function computeExpenseSplits(params: {
  expenseId: string;
  totalAmount: number;
  splitMode: SplitMode;
  participants: SplitParticipantInput[];
}): ExpenseSplit[] {
  const { expenseId, totalAmount, splitMode, participants } = params;

  if (!Number.isSafeInteger(totalAmount) || totalAmount <= 0) {
    throw new Error('totalAmount must be a positive integer in minor units');
  }
  if (!Array.isArray(participants) || participants.length === 0) {
    throw new Error('At least one split participant is required');
  }

  const seen = new Set<string>();
  for (const p of participants) {
    if (!p.userId) {
      throw new Error('Participant userId is required');
    }
    if (seen.has(p.userId)) {
      throw new Error(`Duplicate split participant: ${p.userId}`);
    }
    seen.add(p.userId);
  }

  switch (splitMode) {
    case 'EQUAL': {
      return allocateByWeights(
        expenseId,
        totalAmount,
        participants.map((p) => ({ userId: p.userId, weight: 1, inputValue: null })),
      );
    }

    case 'EXACT': {
      let sum = 0;
      const result: ExpenseSplit[] = [];
      for (const p of participants) {
        const val = p.inputValue;
        if (val === null || val === undefined || !Number.isSafeInteger(val) || val < 0) {
          throw new Error(
            `Exact split amount for ${p.userId} must be a non-negative integer`,
          );
        }
        sum += val;
        result.push({ userId: p.userId, amountOwed: val, inputValue: val });
      }
      if (sum !== totalAmount) {
        throw new Error(
          `Sum of exact splits (${sum}) must equal totalAmount (${totalAmount})`,
        );
      }
      return result;
    }

    case 'PERCENTAGE': {
      let bpsSum = 0;
      const items = participants.map((p) => {
        const bps = p.inputValue;
        if (bps === null || bps === undefined || !Number.isSafeInteger(bps) || bps < 0) {
          throw new Error(
            `Percentage (basis points) for ${p.userId} must be a non-negative integer`,
          );
        }
        bpsSum += bps;
        return { userId: p.userId, weight: bps, inputValue: bps };
      });
      if (bpsSum !== 10000) {
        throw new Error(
          `Percentages must sum to 100.00% (10000 bps), got ${bpsSum} bps`,
        );
      }
      return allocateByWeights(expenseId, totalAmount, items);
    }

    case 'SHARES': {
      let anyPositive = false;
      const items = participants.map((p) => {
        const weight = p.inputValue;
        if (
          weight === null ||
          weight === undefined ||
          !Number.isSafeInteger(weight) ||
          weight < 0
        ) {
          throw new Error(
            `Share weight for ${p.userId} must be a non-negative integer (scaled by 100)`,
          );
        }
        if (weight > 0) anyPositive = true;
        return { userId: p.userId, weight, inputValue: weight };
      });
      if (!anyPositive) {
        throw new Error('At least one participant must have a positive share weight');
      }
      return allocateByWeights(expenseId, totalAmount, items);
    }

    default: {
      const exhaustive: never = splitMode;
      throw new Error(`Unsupported split mode: ${String(exhaustive)}`);
    }
  }
}
