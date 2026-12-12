import type { SQLInputValue } from 'node:sqlite';
import type { PayoutMethod, PayoutMethodType } from '@splitwiser/shared';
import type {
  CreatePayoutMethodInput,
  IPayoutMethodRepository,
  UpdatePayoutMethodInput,
} from '../../../interfaces/repositories.js';
import type { SqliteConnectionManager } from '../connection.js';
import { generateId } from '../id.js';

interface PayoutMethodRow {
  id: string;
  user_id: string;
  method_type: PayoutMethodType;
  account_holder_name: string;
  account_identifier: string;
  institution_name: string | null;
  label: string | null;
  notes: string | null;
  is_preferred: number;
  created_at: string;
  updated_at: string;
}

function mapPayoutMethodRow(row: PayoutMethodRow): PayoutMethod {
  return {
    id: row.id,
    userId: row.user_id,
    methodType: row.method_type,
    accountHolderName: row.account_holder_name,
    accountIdentifier: row.account_identifier,
    institutionName: row.institution_name,
    label: row.label,
    notes: row.notes,
    isPreferred: Number(row.is_preferred) === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const SELECT_PAYOUT_COLUMNS = `
  id, user_id, method_type, account_holder_name, account_identifier,
  institution_name, label, notes, is_preferred, created_at, updated_at
`;

export class SqlitePayoutMethodRepository implements IPayoutMethodRepository {
  constructor(private readonly conn: SqliteConnectionManager) {}

  async listByUser(userId: string): Promise<PayoutMethod[]> {
    return this.conn.runInConnection(() => {
      const rows = this.conn.db
        .prepare(
          `SELECT ${SELECT_PAYOUT_COLUMNS}
           FROM payout_methods
           WHERE user_id = ?
           ORDER BY is_preferred DESC, created_at ASC`,
        )
        .all(userId) as unknown as PayoutMethodRow[];
      return rows.map(mapPayoutMethodRow);
    });
  }

  async findById(id: string): Promise<PayoutMethod | null> {
    return this.conn.runInConnection(() => this.findByIdSync(id));
  }

  async create(input: CreatePayoutMethodInput): Promise<PayoutMethod> {
    const id = input.id ?? generateId('pay');
    const createdAt = input.createdAt ?? new Date().toISOString();
    const isPreferred = input.isPreferred ?? false;
    const institutionName = input.institutionName ?? null;
    const label = input.label ?? null;
    const notes = input.notes ?? null;

    return this.conn.runTransaction(() => {
      if (isPreferred) {
        this.conn.db
          .prepare(
            `UPDATE payout_methods
             SET is_preferred = 0, updated_at = ?
             WHERE user_id = ? AND is_preferred = 1`,
          )
          .run(createdAt, input.userId);
      }

      this.conn.db
        .prepare(
          `INSERT INTO payout_methods (
             id, user_id, method_type, account_holder_name, account_identifier,
             institution_name, label, notes, is_preferred, created_at, updated_at
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.userId,
          input.methodType,
          input.accountHolderName.trim(),
          input.accountIdentifier.trim(),
          institutionName,
          label,
          notes,
          isPreferred ? 1 : 0,
          createdAt,
          createdAt,
        );

      return {
        id,
        userId: input.userId,
        methodType: input.methodType,
        accountHolderName: input.accountHolderName.trim(),
        accountIdentifier: input.accountIdentifier.trim(),
        institutionName,
        label,
        notes,
        isPreferred,
        createdAt,
        updatedAt: createdAt,
      };
    });
  }

  async update(
    id: string,
    userId: string,
    patch: UpdatePayoutMethodInput,
  ): Promise<PayoutMethod | null> {
    const updatedAt = new Date().toISOString();

    return this.conn.runTransaction(() => {
      const existing = this.conn.db
        .prepare(`SELECT ${SELECT_PAYOUT_COLUMNS} FROM payout_methods WHERE id = ? AND user_id = ?`)
        .get(id, userId) as unknown as PayoutMethodRow | undefined;

      if (!existing) {
        return null;
      }

      const sets: string[] = [];
      const params: SQLInputValue[] = [];

      if (patch.methodType !== undefined) {
        sets.push('method_type = ?');
        params.push(patch.methodType);
      }
      if (patch.accountHolderName !== undefined) {
        sets.push('account_holder_name = ?');
        params.push(patch.accountHolderName.trim());
      }
      if (patch.accountIdentifier !== undefined) {
        sets.push('account_identifier = ?');
        params.push(patch.accountIdentifier.trim());
      }
      if (patch.institutionName !== undefined) {
        sets.push('institution_name = ?');
        params.push(patch.institutionName);
      }
      if (patch.label !== undefined) {
        sets.push('label = ?');
        params.push(patch.label);
      }
      if (patch.notes !== undefined) {
        sets.push('notes = ?');
        params.push(patch.notes);
      }
      if (patch.isPreferred !== undefined) {
        if (patch.isPreferred) {
          this.conn.db
            .prepare(
              `UPDATE payout_methods
               SET is_preferred = 0, updated_at = ?
               WHERE user_id = ? AND is_preferred = 1 AND id <> ?`,
            )
            .run(updatedAt, userId, id);
        }
        sets.push('is_preferred = ?');
        params.push(patch.isPreferred ? 1 : 0);
      }

      if (sets.length === 0) {
        return mapPayoutMethodRow(existing);
      }

      sets.push('updated_at = ?');
      params.push(updatedAt, id, userId);

      this.conn.db
        .prepare(`UPDATE payout_methods SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`)
        .run(...params);

      return this.findByIdSync(id);
    });
  }

  async delete(id: string, userId: string): Promise<boolean> {
    return this.conn.runInConnection(() => {
      const res = this.conn.db
        .prepare('DELETE FROM payout_methods WHERE id = ? AND user_id = ?')
        .run(id, userId);
      return Number(res.changes) === 1;
    });
  }

  async setPreferred(id: string, userId: string): Promise<PayoutMethod | null> {
    const updatedAt = new Date().toISOString();

    return this.conn.runTransaction(() => {
      const exists = this.conn.db
        .prepare('SELECT id FROM payout_methods WHERE id = ? AND user_id = ?')
        .get(id, userId) as unknown as { id: string } | undefined;

      if (!exists) {
        return null;
      }

      this.conn.db
        .prepare(
          `UPDATE payout_methods
           SET is_preferred = 0, updated_at = ?
           WHERE user_id = ? AND is_preferred = 1`,
        )
        .run(updatedAt, userId);

      this.conn.db
        .prepare(
          `UPDATE payout_methods
           SET is_preferred = 1, updated_at = ?
           WHERE id = ? AND user_id = ?`,
        )
        .run(updatedAt, id, userId);

      return this.findByIdSync(id);
    });
  }

  private findByIdSync(id: string): PayoutMethod | null {
    const row = this.conn.db
      .prepare(`SELECT ${SELECT_PAYOUT_COLUMNS} FROM payout_methods WHERE id = ?`)
      .get(id) as unknown as PayoutMethodRow | undefined;
    return row ? mapPayoutMethodRow(row) : null;
  }
}
