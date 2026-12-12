import type {
  Expense,
  ExpensePayer,
  ExpenseSplit,
  SplitMode,
} from '@splitwiser/shared';
import type {
  CreateExpenseInput,
  IExpenseRepository,
  OptimisticExpenseUpdateResult,
  SetExpenseDeletedWithLockInput,
  UpdateExpenseWithLockInput,
} from '../../../interfaces/repositories.js';
import type { SqliteConnectionManager } from '../connection.js';
import { generateId } from '../id.js';

interface ExpenseRow {
  id: string;
  group_id: string;
  title: string;
  total_amount: number;
  currency_code: string;
  expense_date: string;
  notes: string;
  split_mode: SplitMode;
  version: number;
  is_deleted: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

interface ExpensePayerRow {
  expense_id: string;
  user_id: string;
  amount_paid: number;
}

interface ExpenseSplitRow {
  expense_id: string;
  user_id: string;
  amount_owed: number;
  input_value: number | null;
}

function hydrateExpense(
  row: ExpenseRow,
  payers: ExpensePayer[],
  splits: ExpenseSplit[],
): Expense {
  return {
    id: row.id,
    groupId: row.group_id,
    title: row.title,
    totalAmount: Number(row.total_amount),
    currencyCode: row.currency_code,
    expenseDate: row.expense_date,
    notes: row.notes,
    splitMode: row.split_mode,
    version: Number(row.version),
    isDeleted: Number(row.is_deleted) === 1,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    payers,
    splits,
  };
}

export class SqliteExpenseRepository implements IExpenseRepository {
  constructor(private readonly conn: SqliteConnectionManager) {}

  async create(input: CreateExpenseInput): Promise<Expense> {
    const id = input.id ?? generateId('exp');
    const createdAt = input.createdAt ?? new Date().toISOString();
    const notes = input.notes ?? '';
    const currencyCode = input.currencyCode.toUpperCase();

    return this.conn.runTransaction(() => {
      this.conn.db
        .prepare(
          `INSERT INTO expenses (
             id, group_id, title, total_amount, currency_code, expense_date,
             notes, split_mode, version, is_deleted, created_by, created_at, updated_at
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?)`,
        )
        .run(
          id,
          input.groupId,
          input.title.trim(),
          input.totalAmount,
          currencyCode,
          input.expenseDate,
          notes,
          input.splitMode,
          input.createdBy,
          createdAt,
          createdAt,
        );

      const insertPayer = this.conn.db.prepare(
        'INSERT INTO expense_payers (expense_id, user_id, amount_paid) VALUES (?, ?, ?)',
      );
      for (const payer of input.payers) {
        insertPayer.run(id, payer.userId, payer.amountPaid);
      }

      const insertSplit = this.conn.db.prepare(
        'INSERT INTO expense_splits (expense_id, user_id, amount_owed, input_value) VALUES (?, ?, ?, ?)',
      );
      for (const split of input.splits) {
        insertSplit.run(id, split.userId, split.amountOwed, split.inputValue);
      }

      // Bump group updated_at so group home lists recently active groups first
      this.conn.db
        .prepare('UPDATE groups SET updated_at = ? WHERE id = ?')
        .run(createdAt, input.groupId);

      return this.findByIdSync(id)!;
    });
  }

  async findById(id: string): Promise<Expense | null> {
    return this.conn.runInConnection(() => this.findByIdSync(id));
  }

  async listByGroup(
    groupId: string,
    options: { includeDeleted?: boolean } = {},
  ): Promise<Expense[]> {
    const includeDeleted = options.includeDeleted ?? false;

    return this.conn.runInConnection(() => {
      const deletedClause = includeDeleted ? '' : 'AND is_deleted = 0';
      const rows = this.conn.db
        .prepare(
          `SELECT id, group_id, title, total_amount, currency_code, expense_date,
                  notes, split_mode, version, is_deleted, created_by, created_at, updated_at
           FROM expenses
           WHERE group_id = ? ${deletedClause}
           ORDER BY expense_date DESC, created_at DESC`,
        )
        .all(groupId) as unknown as ExpenseRow[];

      if (rows.length === 0) {
        return [];
      }

      const expenseIds = rows.map((r) => r.id);
      const placeholders = expenseIds.map(() => '?').join(', ');

      const payerRows = this.conn.db
        .prepare(
          `SELECT expense_id, user_id, amount_paid
           FROM expense_payers
           WHERE expense_id IN (${placeholders})
           ORDER BY user_id ASC`,
        )
        .all(...expenseIds) as unknown as ExpensePayerRow[];

      const splitRows = this.conn.db
        .prepare(
          `SELECT expense_id, user_id, amount_owed, input_value
           FROM expense_splits
           WHERE expense_id IN (${placeholders})
           ORDER BY user_id ASC`,
        )
        .all(...expenseIds) as unknown as ExpenseSplitRow[];

      const payersMap = new Map<string, ExpensePayer[]>();
      for (const p of payerRows) {
        const list = payersMap.get(p.expense_id) ?? [];
        list.push({ userId: p.user_id, amountPaid: Number(p.amount_paid) });
        payersMap.set(p.expense_id, list);
      }

      const splitsMap = new Map<string, ExpenseSplit[]>();
      for (const s of splitRows) {
        const list = splitsMap.get(s.expense_id) ?? [];
        list.push({
          userId: s.user_id,
          amountOwed: Number(s.amount_owed),
          inputValue: s.input_value === null ? null : Number(s.input_value),
        });
        splitsMap.set(s.expense_id, list);
      }

      return rows.map((row) =>
        hydrateExpense(row, payersMap.get(row.id) ?? [], splitsMap.get(row.id) ?? []),
      );
    });
  }

  async updateWithOptimisticLock(
    input: UpdateExpenseWithLockInput,
  ): Promise<OptimisticExpenseUpdateResult> {
    const updatedAt = input.updatedAt ?? new Date().toISOString();
    const currencyCode = input.currencyCode.toUpperCase();

    return this.conn.runTransaction(() => {
      const res = this.conn.db
        .prepare(
          `UPDATE expenses
           SET title = ?,
               total_amount = ?,
               currency_code = ?,
               expense_date = ?,
               notes = ?,
               split_mode = ?,
               version = version + 1,
               updated_at = ?
           WHERE id = ? AND version = ? AND is_deleted = 0`,
        )
        .run(
          input.title.trim(),
          input.totalAmount,
          currencyCode,
          input.expenseDate,
          input.notes,
          input.splitMode,
          updatedAt,
          input.id,
          input.expectedVersion,
        );

      if (Number(res.changes) === 0) {
        const currentExpense = this.findByIdSync(input.id);
        if (!currentExpense) {
          return { updated: false, reason: 'NOT_FOUND', currentExpense: null };
        }
        if (currentExpense.isDeleted) {
          return { updated: false, reason: 'DELETED', currentExpense };
        }
        return { updated: false, reason: 'VERSION_CONFLICT', currentExpense };
      }

      this.conn.db.prepare('DELETE FROM expense_payers WHERE expense_id = ?').run(input.id);
      this.conn.db.prepare('DELETE FROM expense_splits WHERE expense_id = ?').run(input.id);

      const insertPayer = this.conn.db.prepare(
        'INSERT INTO expense_payers (expense_id, user_id, amount_paid) VALUES (?, ?, ?)',
      );
      for (const payer of input.payers) {
        insertPayer.run(input.id, payer.userId, payer.amountPaid);
      }

      const insertSplit = this.conn.db.prepare(
        'INSERT INTO expense_splits (expense_id, user_id, amount_owed, input_value) VALUES (?, ?, ?, ?)',
      );
      for (const split of input.splits) {
        insertSplit.run(input.id, split.userId, split.amountOwed, split.inputValue);
      }

      const updated = this.findByIdSync(input.id)!;
      this.conn.db
        .prepare('UPDATE groups SET updated_at = ? WHERE id = ?')
        .run(updatedAt, updated.groupId);

      return { updated: true, expense: updated };
    });
  }

  async setDeletedWithOptimisticLock(
    input: SetExpenseDeletedWithLockInput,
  ): Promise<OptimisticExpenseUpdateResult> {
    const updatedAt = input.updatedAt ?? new Date().toISOString();

    return this.conn.runTransaction(() => {
      const res = this.conn.db
        .prepare(
          `UPDATE expenses
           SET is_deleted = ?, version = version + 1, updated_at = ?
           WHERE id = ? AND version = ?`,
        )
        .run(input.isDeleted ? 1 : 0, updatedAt, input.id, input.expectedVersion);

      if (Number(res.changes) === 0) {
        const currentExpense = this.findByIdSync(input.id);
        return {
          updated: false,
          reason: currentExpense ? 'VERSION_CONFLICT' : 'NOT_FOUND',
          currentExpense,
        };
      }

      const updated = this.findByIdSync(input.id)!;
      this.conn.db
        .prepare('UPDATE groups SET updated_at = ? WHERE id = ?')
        .run(updatedAt, updated.groupId);

      return { updated: true, expense: updated };
    });
  }

  private findByIdSync(id: string): Expense | null {
    const row = this.conn.db
      .prepare(
        `SELECT id, group_id, title, total_amount, currency_code, expense_date,
                notes, split_mode, version, is_deleted, created_by, created_at, updated_at
         FROM expenses
         WHERE id = ?`,
      )
      .get(id) as unknown as ExpenseRow | undefined;

    if (!row) {
      return null;
    }

    const payerRows = this.conn.db
      .prepare(
        `SELECT expense_id, user_id, amount_paid
         FROM expense_payers
         WHERE expense_id = ?
         ORDER BY user_id ASC`,
      )
      .all(id) as unknown as ExpensePayerRow[];

    const splitRows = this.conn.db
      .prepare(
        `SELECT expense_id, user_id, amount_owed, input_value
         FROM expense_splits
         WHERE expense_id = ?
         ORDER BY user_id ASC`,
      )
      .all(id) as unknown as ExpenseSplitRow[];

    return hydrateExpense(
      row,
      payerRows.map((p) => ({ userId: p.user_id, amountPaid: Number(p.amount_paid) })),
      splitRows.map((s) => ({
        userId: s.user_id,
        amountOwed: Number(s.amount_owed),
        inputValue: s.input_value === null ? null : Number(s.input_value),
      })),
    );
  }
}
