import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalizeEmail,
  computeExpenseSplits,
  computeGroupBalances,
  EXPENSE_ID_REGEX,
  formatMinorUnits,
  generateExpenseId,
  isValidExpenseId,
  MAX_AMOUNT_MINOR,
  parseToMinorUnits,
  simplifyDebtsForCurrency,
  validatePayers,
} from '../src/index.js';
import type { Expense, Settlement } from '../src/types.js';

test('canonicalizeEmail trims whitespace and lowercases (FR-AUTH-02)', () => {
  assert.equal(canonicalizeEmail('  Sara.K@Gmail.COM  '), 'sara.k@gmail.com');
  assert.equal(canonicalizeEmail('Alex@Site.com'), 'alex@site.com');
});

test('currency formatting and parsing obey ISO minor-unit exponents without floats', () => {
  assert.equal(formatMinorUnits(1050, 'USD'), '$10.50');
  assert.equal(formatMinorUnits(-4500, 'EUR'), '-€45.00');
  assert.equal(formatMinorUnits(1500, 'JPY'), '¥1,500');
  assert.equal(formatMinorUnits(12345, 'KWD'), 'KD 12.345');

  assert.equal(parseToMinorUnits('45.50', 'EUR'), 4550);
  assert.equal(parseToMinorUnits('1500', 'JPY'), 1500);
  assert.equal(parseToMinorUnits('12.345', 'KWD'), 12345);
  assert.throws(() => parseToMinorUnits('12.345', 'USD'));

  // Reject commas explicitly instead of silently stripping them (prevents $4,05 -> $405.00 corruption)
  assert.throws(() => parseToMinorUnits('4,05', 'USD'), /comma/i);
  assert.throws(() => parseToMinorUnits('1,000', 'USD'), /comma/i);
  assert.throws(() => parseToMinorUnits('1,000.50', 'USD'), /comma/i);
  assert.throws(() => parseToMinorUnits(',50', 'USD'), /comma/i);

  // Reject negative values and enforce single-entry MAX_AMOUNT_MINOR with human-readable currency limit
  assert.throws(() => parseToMinorUnits('-10', 'USD'), {
    message: 'Amount must be greater than zero.',
  });
  assert.equal(parseToMinorUnits('10000000000', 'USD'), MAX_AMOUNT_MINOR);
  assert.throws(() => parseToMinorUnits('10000000000.01', 'USD'), {
    message: 'Amount is too large. The maximum for a single entry is $10,000,000,000.00.',
  });
  assert.throws(() => parseToMinorUnits('1000000000001', 'JPY'), {
    message: 'Amount is too large. The maximum for a single entry is ¥1,000,000,000,000.',
  });
  assert.throws(() => parseToMinorUnits('99999999999999999999', 'JPY'), {
    message: 'Amount is too large. The maximum for a single entry is ¥1,000,000,000,000.',
  });
  assert.throws(() => parseToMinorUnits('1000000000.001', 'KWD'), {
    message: 'Amount is too large. The maximum for a single entry is KD 1,000,000,000.000.',
  });
});

test('Equal split of $10.00 / 3 distributes extra penny deterministically (FR-EXP-06)', () => {
  const s1 = computeExpenseSplits({
    expenseId: 'exp-1',
    totalAmount: 1000,
    splitMode: 'EQUAL',
    participants: [{ userId: 'u-maya' }, { userId: 'u-bilal' }, { userId: 'u-sara' }],
  });
  const s2 = computeExpenseSplits({
    expenseId: 'exp-1',
    totalAmount: 1000,
    splitMode: 'EQUAL',
    participants: [{ userId: 'u-sara' }, { userId: 'u-maya' }, { userId: 'u-bilal' }],
  });

  const sum1 = s1.reduce((acc, s) => acc + s.amountOwed, 0);
  assert.equal(sum1, 1000);
  assert.deepEqual(
    s1.map((s) => s.amountOwed).sort((a, b) => a - b),
    [333, 333, 334],
  );

  // Order-independent deterministic assignment for the same expenseId
  const map1 = new Map(s1.map((s) => [s.userId, s.amountOwed]));
  const map2 = new Map(s2.map((s) => [s.userId, s.amountOwed]));
  assert.deepEqual(map1, map2);
});

test('Exact, Percentage, and Shares split modes preserve exact integer sum', () => {
  const exact = computeExpenseSplits({
    expenseId: 'exp-exact',
    totalAmount: 10000,
    splitMode: 'EXACT',
    participants: [
      { userId: 'u1', inputValue: 6000 },
      { userId: 'u2', inputValue: 4000 },
    ],
  });
  assert.equal(exact[0]?.amountOwed, 6000);
  assert.equal(exact[1]?.amountOwed, 4000);

  const pct = computeExpenseSplits({
    expenseId: 'exp-pct',
    totalAmount: 10001,
    splitMode: 'PERCENTAGE',
    participants: [
      { userId: 'u1', inputValue: 3333 },
      { userId: 'u2', inputValue: 3333 },
      { userId: 'u3', inputValue: 3334 },
    ],
  });
  assert.equal(
    pct.reduce((acc, s) => acc + s.amountOwed, 0),
    10001,
  );

  const shares = computeExpenseSplits({
    expenseId: 'exp-shares',
    totalAmount: 1000,
    splitMode: 'SHARES',
    participants: [
      { userId: 'u1', inputValue: 200 }, // 2 shares
      { userId: 'u2', inputValue: 100 }, // 1 share
      { userId: 'u3', inputValue: 100 }, // 1 share
    ],
  });
  assert.deepEqual(
    shares.map((s) => s.amountOwed),
    [500, 250, 250],
  );

  // Negative boundary guards (killed M03 + exact/shares invariants)
  assert.throws(() =>
    computeExpenseSplits({
      expenseId: 'exp-pct-bad',
      totalAmount: 10000,
      splitMode: 'PERCENTAGE',
      participants: [
        { userId: 'u1', inputValue: 5000 },
        { userId: 'u2', inputValue: 4000 },
      ],
    }),
  );
  assert.throws(() =>
    computeExpenseSplits({
      expenseId: 'exp-exact-bad',
      totalAmount: 10000,
      splitMode: 'EXACT',
      participants: [
        { userId: 'u1', inputValue: 6000 },
        { userId: 'u2', inputValue: 3000 },
      ],
    }),
  );
  assert.throws(() =>
    computeExpenseSplits({
      expenseId: 'exp-shares-zero',
      totalAmount: 1000,
      splitMode: 'SHARES',
      participants: [
        { userId: 'u1', inputValue: 0 },
        { userId: 'u2', inputValue: 0 },
      ],
    }),
  );
});

test('validatePayers enforces sum(paid) === totalAmount and allows multi-payer', () => {
  assert.doesNotThrow(() =>
    validatePayers(10500, [
      { userId: 'sara', amountPaid: 6000 },
      { userId: 'bilal', amountPaid: 4500 },
    ]),
  );
  assert.throws(() =>
    validatePayers(10500, [
      { userId: 'sara', amountPaid: 6000 },
      { userId: 'bilal', amountPaid: 4000 },
    ]),
  );
});

test('Debt simplification minimizes transfers and maintains strict balance invariance (FR-BAL-03)', () => {
  // Classic 3-person chain: A owes B 50, B owes C 50 -> simplifies to A pays C 50 (1 transfer!)
  const simplified = simplifyDebtsForCurrency(
    [
      { userId: 'A', netMinor: -5000 },
      { userId: 'B', netMinor: 0 },
      { userId: 'C', netMinor: 5000 },
    ],
    'EUR',
  );
  assert.equal(simplified.length, 1);
  assert.deepEqual(simplified[0], {
    fromUserId: 'A',
    toUserId: 'C',
    amount: 5000,
    currencyCode: 'EUR',
  });

  // Case where greedy largest-debtor-to-largest-creditor produces 4 transfers,
  // while exact subset-partition DP finds the true minimum of 3 transfers:
  // {-700, +700} (1 transfer) + {-500, -300, +800} (2 transfers) = 3 transfers.
  const optimalVsGreedy = simplifyDebtsForCurrency(
    [
      { userId: 'A', netMinor: -700 },
      { userId: 'B', netMinor: -500 },
      { userId: 'C', netMinor: -300 },
      { userId: 'D', netMinor: 800 },
      { userId: 'E', netMinor: 700 },
    ],
    'USD',
  );
  assert.equal(optimalVsGreedy.length, 3);
});

test('computeGroupBalances isolates currencies and ignores pending settlements & deleted expenses', () => {
  const expenses: Expense[] = [
    {
      id: 'e1',
      groupId: 'g1',
      title: 'Taxi',
      totalAmount: 4500,
      currencyCode: 'EUR',
      expenseDate: '2026-12-10',
      notes: '',
      splitMode: 'EQUAL',
      version: 1,
      isDeleted: false,
      createdBy: 'maya',
      createdAt: '2026-12-10T10:00:00Z',
      updatedAt: '2026-12-10T10:00:00Z',
      payers: [{ userId: 'maya', amountPaid: 4500 }],
      splits: [
        { userId: 'maya', amountOwed: 1500, inputValue: null },
        { userId: 'bilal', amountOwed: 1500, inputValue: null },
        { userId: 'sara', amountOwed: 1500, inputValue: null },
      ],
    },
    {
      id: 'e2',
      groupId: 'g1',
      title: 'Deleted Coffee',
      totalAmount: 900,
      currencyCode: 'EUR',
      expenseDate: '2026-12-10',
      notes: '',
      splitMode: 'EQUAL',
      version: 2,
      isDeleted: true,
      createdBy: 'maya',
      createdAt: '2026-12-10T11:00:00Z',
      updatedAt: '2026-12-10T11:05:00Z',
      payers: [{ userId: 'maya', amountPaid: 900 }],
      splits: [
        { userId: 'maya', amountOwed: 450, inputValue: null },
        { userId: 'bilal', amountOwed: 450, inputValue: null },
      ],
    },
    {
      id: 'e3',
      groupId: 'g1',
      title: 'Airport Lounge',
      totalAmount: 6000,
      currencyCode: 'USD',
      expenseDate: '2026-12-10',
      notes: '',
      splitMode: 'EQUAL',
      version: 1,
      isDeleted: false,
      createdBy: 'bilal',
      createdAt: '2026-12-10T12:00:00Z',
      updatedAt: '2026-12-10T12:00:00Z',
      payers: [{ userId: 'bilal', amountPaid: 6000 }],
      splits: [
        { userId: 'maya', amountOwed: 3000, inputValue: null },
        { userId: 'bilal', amountOwed: 3000, inputValue: null },
      ],
    },
  ];

  const settlements: Settlement[] = [
    {
      id: 's1',
      groupId: 'g1',
      fromUserId: 'bilal',
      toUserId: 'maya',
      initiatedBy: 'bilal',
      amount: 1500,
      currencyCode: 'EUR',
      paymentMethod: 'BANK_TRANSFER',
      payoutMethodLabel: 'Maya Wise',
      note: 'Pending transfer',
      status: 'PENDING_CONFIRMATION',
      rejectionNote: null,
      idempotencyKey: 'k1',
      createdAt: '2026-12-11T10:00:00Z',
      resolvedAt: null,
      resolvedBy: null,
    },
  ];

  const balances = computeGroupBalances({ expenses, settlements, simplifyDebts: true });
  assert.equal(balances.length, 2);

  const eur = balances.find((b) => b.currencyCode === 'EUR')!;
  const usd = balances.find((b) => b.currencyCode === 'USD')!;

  // Pending settlement must NOT have reduced Bilal's EUR debt yet
  assert.equal(eur.memberBalances.find((m) => m.userId === 'bilal')?.netMinor, -1500);
  assert.equal(eur.memberBalances.find((m) => m.userId === 'maya')?.netMinor, 3000);

  // USD isolated separately from EUR
  assert.equal(usd.memberBalances.find((m) => m.userId === 'bilal')?.netMinor, 3000);
  assert.equal(usd.memberBalances.find((m) => m.userId === 'maya')?.netMinor, -3000);
});

test('Pairwise mode preserves exact minor-unit net parity and deterministic transfers on multi-payer splits (FR-BAL-04)', () => {
  // Case 1: Regression test for PM Audit Defect #1: P1=50, P2=50; A=33, B=33, C=34
  const multiPayerExpense: Expense = {
    id: 'e-mp-parity',
    groupId: 'g1',
    title: 'Shared Dinner',
    totalAmount: 100,
    currencyCode: 'USD',
    expenseDate: '2026-12-12',
    notes: '',
    splitMode: 'EXACT',
    version: 1,
    isDeleted: false,
    createdBy: 'P1',
    createdAt: '2026-12-12T10:00:00Z',
    updatedAt: '2026-12-12T10:00:00Z',
    payers: [
      { userId: 'P1', amountPaid: 50 },
      { userId: 'P2', amountPaid: 50 },
    ],
    splits: [
      { userId: 'A', amountOwed: 33, inputValue: 33 },
      { userId: 'B', amountOwed: 33, inputValue: 33 },
      { userId: 'C', amountOwed: 34, inputValue: 34 },
    ],
  };

  const [usd] = computeGroupBalances({
    expenses: [multiPayerExpense],
    settlements: [],
    simplifyDebts: false,
  });
  assert.ok(usd);

  const expectedUnevenTransfers = [
    { fromUserId: 'C', toUserId: 'P1', amount: 34, currencyCode: 'USD' },
    { fromUserId: 'B', toUserId: 'P2', amount: 33, currencyCode: 'USD' },
    { fromUserId: 'A', toUserId: 'P2', amount: 17, currencyCode: 'USD' },
    { fromUserId: 'A', toUserId: 'P1', amount: 16, currencyCode: 'USD' },
  ];
  assert.equal(usd.pairwiseTransfers.length, 4);
  assert.deepEqual(usd.pairwiseTransfers, expectedUnevenTransfers);
  assert.deepEqual(usd.activeTransfers, expectedUnevenTransfers);

  // Verify pairwise transfers reconstruct EVERY member's exact netMinor
  const reconstructedNet = new Map<string, number>();
  for (const t of usd.pairwiseTransfers) {
    reconstructedNet.set(t.fromUserId, (reconstructedNet.get(t.fromUserId) ?? 0) - t.amount);
    reconstructedNet.set(t.toUserId, (reconstructedNet.get(t.toUserId) ?? 0) + t.amount);
  }
  for (const member of usd.memberBalances) {
    assert.equal(
      reconstructedNet.get(member.userId) ?? 0,
      member.netMinor,
      `Pairwise net mismatch for ${member.userId}`,
    );
  }

  // Case 2: PRD FR-BAL-04 5-person multi-payer ($100.00 equal split; A pays $60, B pays $40)
  // Proves deterministic 3-transfer matching (no 6-transfer $12/$8 proportional micro-splitting)
  const fivePersonDinner: Expense = {
    id: 'e-mp-5way',
    groupId: 'g1',
    title: '5-Person Dinner',
    totalAmount: 10000,
    currencyCode: 'USD',
    expenseDate: '2026-12-13',
    notes: '',
    splitMode: 'EQUAL',
    version: 1,
    isDeleted: false,
    createdBy: 'A',
    createdAt: '2026-12-13T18:00:00Z',
    updatedAt: '2026-12-13T18:00:00Z',
    payers: [
      { userId: 'A', amountPaid: 6000 },
      { userId: 'B', amountPaid: 4000 },
    ],
    splits: [
      { userId: 'A', amountOwed: 2000, inputValue: null },
      { userId: 'B', amountOwed: 2000, inputValue: null },
      { userId: 'C', amountOwed: 2000, inputValue: null },
      { userId: 'D', amountOwed: 2000, inputValue: null },
      { userId: 'E', amountOwed: 2000, inputValue: null },
    ],
  };

  const [fiveWay] = computeGroupBalances({
    expenses: [fivePersonDinner],
    settlements: [],
    simplifyDebts: false,
  });
  assert.ok(fiveWay);

  assert.deepEqual(fiveWay.memberBalances, [
    { userId: 'A', netMinor: 4000 },
    { userId: 'B', netMinor: 2000 },
    { userId: 'C', netMinor: -2000 },
    { userId: 'D', netMinor: -2000 },
    { userId: 'E', netMinor: -2000 },
  ]);

  const expectedFiveWayTransfers = [
    { fromUserId: 'C', toUserId: 'A', amount: 2000, currencyCode: 'USD' },
    { fromUserId: 'D', toUserId: 'A', amount: 2000, currencyCode: 'USD' },
    { fromUserId: 'E', toUserId: 'B', amount: 2000, currencyCode: 'USD' },
  ];
  assert.equal(fiveWay.pairwiseTransfers.length, 3);
  assert.deepEqual(fiveWay.pairwiseTransfers, expectedFiveWayTransfers);
  assert.deepEqual(fiveWay.activeTransfers, expectedFiveWayTransfers);

  const reconstructedFiveWay = new Map<string, number>();
  for (const t of fiveWay.pairwiseTransfers) {
    reconstructedFiveWay.set(
      t.fromUserId,
      (reconstructedFiveWay.get(t.fromUserId) ?? 0) - t.amount,
    );
    reconstructedFiveWay.set(t.toUserId, (reconstructedFiveWay.get(t.toUserId) ?? 0) + t.amount);
  }
  for (const member of fiveWay.memberBalances) {
    assert.equal(
      reconstructedFiveWay.get(member.userId) ?? 0,
      member.netMinor,
      `5-way pairwise net mismatch for ${member.userId}`,
    );
  }
});

test('Debt simplification handles 64-bit minor units above Int32 max without overflow (PRD Sec 7)', () => {
  // Regression test for PM Audit Defect #2: values > 2^31 - 1 (2,147,483,647)
  // Note: 2^31 + 2^31 = 2^32 wraps to 0 in Int32Array!
  const twoPow31 = 2_147_483_648;
  const transfers = simplifyDebtsForCurrency(
    [
      { userId: 'A', netMinor: twoPow31 },
      { userId: 'B', netMinor: twoPow31 },
      { userId: 'C', netMinor: -twoPow31 * 2 },
    ],
    'IDR',
  );
  assert.equal(transfers.length, 2);
  const totalOut = transfers.reduce((s, t) => s + t.amount, 0);
  assert.equal(totalOut, twoPow31 * 2);
});

test('generateExpenseId and isValidExpenseId produce and validate canonical exp_<24 hex> IDs (FR-EXP-06)', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 20; i++) {
    const id = generateExpenseId();
    assert.match(id, EXPENSE_ID_REGEX);
    assert.equal(isValidExpenseId(id), true);
    assert.equal(seen.has(id), false, 'Generated expense IDs must be unique');
    seen.add(id);
  }

  assert.equal(isValidExpenseId('exp_0123456789abcdef01234567'), true);
  assert.equal(isValidExpenseId('preview'), false);
  assert.equal(isValidExpenseId('exp_short'), false);
  assert.equal(isValidExpenseId('../bad'), false);
  assert.equal(isValidExpenseId(`exp_${'A'.repeat(24)}`), false);
  assert.equal(isValidExpenseId(`grp_${'0'.repeat(24)}`), false);
  assert.equal(isValidExpenseId(`exp_${'0'.repeat(25)}`), false);
  assert.equal(isValidExpenseId(''), false);
});

test('computeGroupBalances isolates corrupted/imbalanced currencies so healthy currencies keep working (FR-BAL-01)', () => {
  const expenses: Expense[] = [
    // Healthy USD expense: Maya paid $40.00 split equally -> Bilal owes Maya $20.00
    {
      id: 'exp_healthy_usd',
      groupId: 'g1',
      title: 'Healthy Dinner',
      totalAmount: 4000,
      currencyCode: 'USD',
      expenseDate: '2026-12-13',
      notes: '',
      splitMode: 'EQUAL',
      version: 1,
      isDeleted: false,
      createdBy: 'maya',
      createdAt: '2026-12-13T10:00:00Z',
      updatedAt: '2026-12-13T10:00:00Z',
      payers: [{ userId: 'maya', amountPaid: 4000 }],
      splits: [
        { userId: 'maya', amountOwed: 2000, inputValue: null },
        { userId: 'bilal', amountOwed: 2000, inputValue: null },
      ],
    },
    // Corrupted EUR expense: paid €100.00, splits only sum to €90.00 (imbalance of +1000 minor units)
    {
      id: 'exp_corrupt_eur',
      groupId: 'g1',
      title: 'Corrupted EUR',
      totalAmount: 10000,
      currencyCode: 'EUR',
      expenseDate: '2026-12-13',
      notes: '',
      splitMode: 'EXACT',
      version: 1,
      isDeleted: false,
      createdBy: 'maya',
      createdAt: '2026-12-13T11:00:00Z',
      updatedAt: '2026-12-13T11:00:00Z',
      payers: [{ userId: 'maya', amountPaid: 10000 }],
      splits: [
        { userId: 'maya', amountOwed: 4500, inputValue: 4500 },
        { userId: 'bilal', amountOwed: 4500, inputValue: 4500 },
      ],
    },
    // Corrupted GBP expense with NaN amount (unsafe number must never leak into memberBalances)
    {
      id: 'exp_corrupt_gbp',
      groupId: 'g1',
      title: 'Corrupted GBP',
      totalAmount: 1000,
      currencyCode: 'GBP',
      expenseDate: '2026-12-13',
      notes: '',
      splitMode: 'EQUAL',
      version: 1,
      isDeleted: false,
      createdBy: 'maya',
      createdAt: '2026-12-13T12:00:00Z',
      updatedAt: '2026-12-13T12:00:00Z',
      payers: [{ userId: 'maya', amountPaid: Number.NaN }],
      splits: [{ userId: 'bilal', amountOwed: 1000, inputValue: null }],
    },
  ];

  const balances = computeGroupBalances({
    expenses,
    settlements: [],
    simplifyDebts: true,
  });

  assert.equal(balances.length, 3);

  const usd = balances.find((b) => b.currencyCode === 'USD')!;
  assert.equal(usd.integrityError ?? null, null);
  assert.equal(usd.isSettled, false);
  assert.deepEqual(usd.activeTransfers, [
    { fromUserId: 'bilal', toUserId: 'maya', amount: 2000, currencyCode: 'USD' },
  ]);

  const eur = balances.find((b) => b.currencyCode === 'EUR')!;
  assert.ok(eur.integrityError && eur.integrityError.includes('EUR'));
  assert.ok(eur.integrityError.includes('€10.00'));
  assert.equal(eur.isSettled, false);
  assert.deepEqual(eur.simplifiedTransfers, []);
  assert.deepEqual(eur.pairwiseTransfers, []);
  assert.deepEqual(eur.activeTransfers, []);

  const gbp = balances.find((b) => b.currencyCode === 'GBP')!;
  assert.ok(gbp.integrityError && gbp.integrityError.includes('GBP'));
  assert.equal(gbp.isSettled, false);
  assert.deepEqual(gbp.memberBalances, []);
  assert.deepEqual(gbp.activeTransfers, []);

  // Direct calls to simplifyDebtsForCurrency remain strict and throw on imbalanced ledgers (including 1 non-zero member)
  assert.throws(() =>
    simplifyDebtsForCurrency(
      [
        { userId: 'maya', netMinor: 5500 },
        { userId: 'bilal', netMinor: -4500 },
      ],
      'EUR',
    ),
  );
  assert.throws(() =>
    simplifyDebtsForCurrency([{ userId: 'maya', netMinor: 500 }], 'EUR'),
  );
});
