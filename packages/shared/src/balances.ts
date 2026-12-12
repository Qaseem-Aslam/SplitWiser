import type {
  CurrencyBalanceBreakdown,
  Expense,
  MemberCurrencyBalance,
  Settlement,
  SuggestedTransfer,
} from './types.js';

/**
 * Computes exact per-currency net balances from non-deleted expenses and
 * CONFIRMED settlements only (FR-BAL-01).
 * Invariant: sum(net[u]) === 0 for every currency.
 */
export function computePerCurrencyNetBalances(
  expenses: readonly Expense[],
  settlements: readonly Settlement[],
): Map<string, Map<string, number>> {
  const byCurrency = new Map<string, Map<string, number>>();

  const addDelta = (currency: string, userId: string, delta: number) => {
    let map = byCurrency.get(currency);
    if (!map) {
      map = new Map<string, number>();
      byCurrency.set(currency, map);
    }
    map.set(userId, (map.get(userId) ?? 0) + delta);
  };

  for (const exp of expenses) {
    if (exp.isDeleted) continue;
    for (const payer of exp.payers) {
      addDelta(exp.currencyCode, payer.userId, payer.amountPaid);
    }
    for (const split of exp.splits) {
      addDelta(exp.currencyCode, split.userId, -split.amountOwed);
    }
  }

  for (const s of settlements) {
    if (s.status !== 'CONFIRMED') continue;
    // Payer (fromUserId) paid money out, increasing their net position toward 0
    addDelta(s.currencyCode, s.fromUserId, s.amount);
    // Payee (toUserId) received money, decreasing their net position toward 0
    addDelta(s.currencyCode, s.toUserId, -s.amount);
  }

  return byCurrency;
}

/**
 * Greedy min-cash-flow settlement matcher (deterministic ordering).
 * Guarantees <= M - 1 transfers, zero cycles, exact sum preservation.
 */
function simplifyGreedy(
  balances: readonly MemberCurrencyBalance[],
  currencyCode: string,
): SuggestedTransfer[] {
  const debtors = balances
    .filter((b) => b.netMinor < 0)
    .map((b) => ({ userId: b.userId, remaining: -b.netMinor }))
    .sort((a, b) => b.remaining - a.remaining || a.userId.localeCompare(b.userId));

  const creditors = balances
    .filter((b) => b.netMinor > 0)
    .map((b) => ({ userId: b.userId, remaining: b.netMinor }))
    .sort((a, b) => b.remaining - a.remaining || a.userId.localeCompare(b.userId));

  const transfers: SuggestedTransfer[] = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i]!;
    const creditor = creditors[j]!;
    const amount = Math.min(debtor.remaining, creditor.remaining);

    if (amount > 0) {
      transfers.push({
        fromUserId: debtor.userId,
        toUserId: creditor.userId,
        amount,
        currencyCode,
      });
      debtor.remaining -= amount;
      creditor.remaining -= amount;
    }

    if (debtor.remaining === 0) i++;
    if (creditor.remaining === 0) j++;
  }

  return transfers;
}

/**
 * Exact subset-partition min-cash-flow simplification for small groups (<= 12 non-zero members).
 * Finds maximum number of disjoint zero-sum subsets via bitmask DP, minimizing total transfers,
 * and falls back to deterministic greedy for larger groups (> 12 non-zero members).
 */
export function simplifyDebtsForCurrency(
  balances: readonly MemberCurrencyBalance[],
  currencyCode: string,
): SuggestedTransfer[] {
  const nonZero = balances
    .filter((b) => b.netMinor !== 0)
    .sort((a, b) => a.userId.localeCompare(b.userId));

  if (nonZero.length <= 1) return [];

  // Assert zero-sum invariant
  const totalNet = nonZero.reduce((sum, b) => sum + b.netMinor, 0);
  if (totalNet !== 0) {
    throw new Error(
      `Ledger invariant violated for ${currencyCode}: net balances sum to ${totalNet}, expected 0`,
    );
  }

  if (nonZero.length > 12) {
    return simplifyGreedy(nonZero, currencyCode);
  }

  const n = nonZero.length;
  const fullMask = (1 << n) - 1;

  // Precompute subset sums
  const subsetSum = new Int32Array(1 << n);
  for (let mask = 1; mask <= fullMask; mask++) {
    const lsb = mask & -mask;
    const bitIndex = Math.clz32(lsb) ^ 31;
    subsetSum[mask] = subsetSum[mask ^ lsb]! + nonZero[bitIndex]!.netMinor;
  }

  // dp[mask] = max number of disjoint non-empty zero-sum subsets partitioning mask
  const dp = new Int8Array(1 << n);
  const splitMask = new Int32Array(1 << n);

  for (let mask = 1; mask <= fullMask; mask++) {
    if (subsetSum[mask] !== 0) continue;
    dp[mask] = 1;
    splitMask[mask] = mask;

    // Iterate proper non-empty submasks
    for (let sub = (mask - 1) & mask; sub > 0; sub = (sub - 1) & mask) {
      if (subsetSum[sub] === 0 && dp[sub]! > 0 && dp[mask ^ sub]! > 0) {
        const candidate = dp[sub]! + dp[mask ^ sub]!;
        if (candidate > dp[mask]!) {
          dp[mask] = candidate;
          splitMask[mask] = sub;
        }
      }
    }
  }

  // Reconstruct disjoint minimal zero-sum groups
  const groups: MemberCurrencyBalance[][] = [];
  const stack: number[] = [fullMask];
  while (stack.length > 0) {
    const m = stack.pop()!;
    const sub = splitMask[m]!;
    if (sub === m || sub === 0) {
      const members: MemberCurrencyBalance[] = [];
      for (let i = 0; i < n; i++) {
        if ((m & (1 << i)) !== 0) {
          members.push(nonZero[i]!);
        }
      }
      groups.push(members);
    } else {
      stack.push(sub);
      stack.push(m ^ sub);
    }
  }

  const transfers: SuggestedTransfer[] = [];
  for (const group of groups) {
    transfers.push(...simplifyGreedy(group, currencyCode));
  }

  return transfers.sort(
    (a, b) =>
      b.amount - a.amount ||
      a.fromUserId.localeCompare(b.fromUserId) ||
      a.toUserId.localeCompare(b.toUserId),
  );
}

/**
 * Computes direct pairwise obligations per currency (FR-BAL-04) when simplifyDebts = OFF.
 * For multi-payer expenses, attributes each participant's owed share proportionally across payers
 * using exact integer largest-remainder allocation so pairwise nets strictly equal member nets.
 */
export function computePairwiseTransfersForCurrency(
  currencyCode: string,
  expenses: readonly Expense[],
  settlements: readonly Settlement[],
): SuggestedTransfer[] {
  // directed[a->b] = amount a owes b (can be negative, meaning b owes a)
  const pairNet = new Map<string, number>();

  const addPairDebt = (fromUserId: string, toUserId: string, amount: number) => {
    if (fromUserId === toUserId || amount === 0) return;
    if (fromUserId < toUserId) {
      const key = `${fromUserId}|${toUserId}`;
      pairNet.set(key, (pairNet.get(key) ?? 0) + amount);
    } else {
      const key = `${toUserId}|${fromUserId}`;
      pairNet.set(key, (pairNet.get(key) ?? 0) - amount);
    }
  };

  for (const exp of expenses) {
    if (exp.isDeleted || exp.currencyCode !== currencyCode) continue;

    if (exp.payers.length === 1) {
      const solePayer = exp.payers[0]!;
      for (const split of exp.splits) {
        if (split.userId !== solePayer.userId && split.amountOwed > 0) {
          addPairDebt(split.userId, solePayer.userId, split.amountOwed);
        }
      }
    } else {
      // Multi-payer: attribute each participant's owed share proportionally to payers
      // using exact integer largest-remainder so sum of attributed debts === totalAmount
      const totalBig = BigInt(exp.totalAmount);
      for (const split of exp.splits) {
        if (split.amountOwed <= 0) continue;
        const owedBig = BigInt(split.amountOwed);
        const allocs = exp.payers.map((payer) => {
          const num = owedBig * BigInt(payer.amountPaid);
          return {
            payerId: payer.userId,
            floorVal: Number(num / totalBig),
            rem: num % totalBig,
          };
        });
        let remUnits = split.amountOwed - allocs.reduce((s, a) => s + a.floorVal, 0);
        if (remUnits > 0) {
          const sorted = [...allocs].sort((a, b) =>
            b.rem !== a.rem ? (b.rem > a.rem ? 1 : -1) : a.payerId.localeCompare(b.payerId),
          );
          for (let i = 0; i < remUnits; i++) {
            sorted[i]!.floorVal += 1;
          }
        }
        for (const a of allocs) {
          if (a.payerId !== split.userId && a.floorVal > 0) {
            addPairDebt(split.userId, a.payerId, a.floorVal);
          }
        }
      }
    }
  }

  for (const s of settlements) {
    if (s.status !== 'CONFIRMED' || s.currencyCode !== currencyCode) continue;
    // fromUserId paid toUserId, reducing debt fromUserId -> toUserId
    addPairDebt(s.fromUserId, s.toUserId, -s.amount);
  }

  const transfers: SuggestedTransfer[] = [];
  for (const [key, amount] of pairNet.entries()) {
    if (amount === 0) continue;
    const [u1, u2] = key.split('|') as [string, string];
    if (amount > 0) {
      transfers.push({ fromUserId: u1, toUserId: u2, amount, currencyCode });
    } else {
      transfers.push({ fromUserId: u2, toUserId: u1, amount: -amount, currencyCode });
    }
  }

  return transfers.sort(
    (a, b) =>
      b.amount - a.amount ||
      a.fromUserId.localeCompare(b.fromUserId) ||
      a.toUserId.localeCompare(b.toUserId),
  );
}

/**
 * Full balance engine output for a group across all currencies present in expenses/settlements.
 */
export function computeGroupBalances(params: {
  expenses: readonly Expense[];
  settlements: readonly Settlement[];
  simplifyDebts: boolean;
  includeSettledCurrencies?: boolean;
}): CurrencyBalanceBreakdown[] {
  const { expenses, settlements, simplifyDebts, includeSettledCurrencies = false } = params;
  const netByCurrency = computePerCurrencyNetBalances(expenses, settlements);

  // Also capture currencies that have pending settlements even if net confirmed balance is 0
  const pendingCurrencies = new Set<string>();
  for (const s of settlements) {
    if (s.status === 'PENDING_CONFIRMATION') {
      pendingCurrencies.add(s.currencyCode);
      if (!netByCurrency.has(s.currencyCode)) {
        netByCurrency.set(s.currencyCode, new Map());
      }
    }
  }

  const results: CurrencyBalanceBreakdown[] = [];

  for (const [currencyCode, memberMap] of netByCurrency.entries()) {
    const memberBalances: MemberCurrencyBalance[] = Array.from(memberMap.entries())
      .map(([userId, netMinor]) => ({ userId, netMinor }))
      .sort((a, b) => b.netMinor - a.netMinor || a.userId.localeCompare(b.userId));

    const isSettled = memberBalances.every((b) => b.netMinor === 0);
    const hasPending = pendingCurrencies.has(currencyCode);

    if (isSettled && !hasPending && !includeSettledCurrencies) {
      continue;
    }

    const simplifiedTransfers = simplifyDebtsForCurrency(memberBalances, currencyCode);
    const pairwiseTransfers = computePairwiseTransfersForCurrency(
      currencyCode,
      expenses,
      settlements,
    );

    results.push({
      currencyCode,
      memberBalances,
      simplifiedTransfers,
      pairwiseTransfers,
      activeTransfers: simplifyDebts ? simplifiedTransfers : pairwiseTransfers,
      isSettled,
    });
  }

  return results.sort((a, b) => a.currencyCode.localeCompare(b.currencyCode));
}
