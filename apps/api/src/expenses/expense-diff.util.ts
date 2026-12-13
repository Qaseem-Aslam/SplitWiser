import {
  formatMinorUnits,
  type Expense,
  type ExpensePayer,
  type ExpenseSnapshot,
  type ExpenseSplit,
  type FieldDiff,
  type SplitMode,
} from '@splitwiser/shared';

const SPLIT_MODE_LABELS: Record<SplitMode, string> = {
  EQUAL: 'Equal',
  EXACT: 'Exact amounts',
  PERCENTAGE: 'Percentages',
  SHARES: 'Shares',
};

export function buildExpenseSnapshot(expense: Expense): ExpenseSnapshot {
  return {
    title: expense.title,
    totalAmount: expense.totalAmount,
    currencyCode: expense.currencyCode,
    expenseDate: expense.expenseDate,
    notes: expense.notes,
    splitMode: expense.splitMode,
    isDeleted: expense.isDeleted,
    payers: expense.payers.map((p) => ({ userId: p.userId, amountPaid: p.amountPaid })),
    splits: expense.splits.map((s) => ({
      userId: s.userId,
      amountOwed: s.amountOwed,
      inputValue: s.inputValue,
    })),
  };
}

function samePayers(a: readonly ExpensePayer[], b: readonly ExpensePayer[]): boolean {
  if (a.length !== b.length) return false;
  const mapA = new Map(a.map((p) => [p.userId, p.amountPaid]));
  for (const p of b) {
    if (mapA.get(p.userId) !== p.amountPaid) return false;
  }
  return true;
}

function sameSplits(a: readonly ExpenseSplit[], b: readonly ExpenseSplit[]): boolean {
  if (a.length !== b.length) return false;
  const mapA = new Map(a.map((s) => [s.userId, s.amountOwed]));
  for (const s of b) {
    if (mapA.get(s.userId) !== s.amountOwed) return false;
  }
  return true;
}

function formatPayersSummary(
  payers: readonly ExpensePayer[],
  currencyCode: string,
  userNames: Map<string, string>,
): string {
  return [...payers]
    .sort((a, b) =>
      (userNames.get(a.userId) ?? a.userId).localeCompare(userNames.get(b.userId) ?? b.userId),
    )
    .map(
      (p) =>
        `${userNames.get(p.userId) ?? p.userId} ${formatMinorUnits(p.amountPaid, currencyCode)}`,
    )
    .join(', ');
}

function formatSplitsSummary(
  splits: readonly ExpenseSplit[],
  currencyCode: string,
  userNames: Map<string, string>,
): string {
  return [...splits]
    .sort((a, b) =>
      (userNames.get(a.userId) ?? a.userId).localeCompare(userNames.get(b.userId) ?? b.userId),
    )
    .map(
      (s) =>
        `${userNames.get(s.userId) ?? s.userId} ${formatMinorUnits(s.amountOwed, currencyCode)}`,
    )
    .join(', ');
}

export function buildExpenseDiffs(
  before: Expense,
  after: Expense,
  userNames: Map<string, string>,
): FieldDiff[] {
  const diffs: FieldDiff[] = [];
  const currencyChanged = before.currencyCode !== after.currencyCode;

  if (before.title !== after.title) {
    diffs.push({
      field: 'title',
      label: 'Title',
      before: before.title,
      after: after.title,
    });
  }

  if (currencyChanged) {
    diffs.push({
      field: 'currencyCode',
      label: 'Currency',
      before: before.currencyCode,
      after: after.currencyCode,
    });
  }

  if (before.totalAmount !== after.totalAmount || currencyChanged) {
    diffs.push({
      field: 'totalAmount',
      label: 'Total Amount',
      before: formatMinorUnits(before.totalAmount, before.currencyCode),
      after: formatMinorUnits(after.totalAmount, after.currencyCode),
    });
  }

  if (before.expenseDate !== after.expenseDate) {
    diffs.push({
      field: 'expenseDate',
      label: 'Date',
      before: before.expenseDate,
      after: after.expenseDate,
    });
  }

  if (before.splitMode !== after.splitMode) {
    diffs.push({
      field: 'splitMode',
      label: 'Split type',
      before: SPLIT_MODE_LABELS[before.splitMode],
      after: SPLIT_MODE_LABELS[after.splitMode],
    });
  }

  if (!samePayers(before.payers, after.payers) || currencyChanged) {
    diffs.push({
      field: 'payers',
      label: 'Payers',
      before: formatPayersSummary(before.payers, before.currencyCode, userNames),
      after: formatPayersSummary(after.payers, after.currencyCode, userNames),
    });
  }

  if (!sameSplits(before.splits, after.splits) || currencyChanged) {
    diffs.push({
      field: 'splits',
      label: 'Member Shares',
      before: formatSplitsSummary(before.splits, before.currencyCode, userNames),
      after: formatSplitsSummary(after.splits, after.currencyCode, userNames),
    });
  }

  if (before.notes !== after.notes) {
    diffs.push({
      field: 'notes',
      label: 'Notes',
      before: before.notes.length > 0 ? before.notes : '(none)',
      after: after.notes.length > 0 ? after.notes : '(none)',
    });
  }

  return diffs;
}
