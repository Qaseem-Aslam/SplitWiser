import type {
  Settlement,
  SettlementPaymentMethod,
  SettlementStatus,
} from '@splitwiser/shared';
import type {
  CreateSettlementInput,
  ISettlementRepository,
  SettlementTransitionResult,
  TransitionSettlementStatusInput,
} from '../../../interfaces/repositories.js';
import type { SqliteConnectionManager } from '../connection.js';
import { generateId } from '../id.js';

interface SettlementRow {
  id: string;
  group_id: string;
  from_user_id: string;
  to_user_id: string;
  initiated_by: string;
  amount: number;
  currency_code: string;
  payment_method: SettlementPaymentMethod;
  payout_method_label: string | null;
  note: string;
  status: SettlementStatus;
  rejection_note: string | null;
  idempotency_key: string | null;
  created_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
}

function mapSettlementRow(row: SettlementRow): Settlement {
  return {
    id: row.id,
    groupId: row.group_id,
    fromUserId: row.from_user_id,
    toUserId: row.to_user_id,
    initiatedBy: row.initiated_by,
    amount: Number(row.amount),
    currencyCode: row.currency_code,
    paymentMethod: row.payment_method,
    payoutMethodLabel: row.payout_method_label,
    note: row.note,
    status: row.status,
    rejectionNote: row.rejection_note,
    idempotencyKey: row.idempotency_key,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
    resolvedBy: row.resolved_by,
  };
}

const SELECT_SETTLEMENT_COLUMNS = `
  id, group_id, from_user_id, to_user_id, initiated_by, amount, currency_code,
  payment_method, payout_method_label, note, status, rejection_note,
  idempotency_key, created_at, resolved_at, resolved_by
`;

export class SqliteSettlementRepository implements ISettlementRepository {
  constructor(private readonly conn: SqliteConnectionManager) {}

  async create(input: CreateSettlementInput): Promise<Settlement> {
    const id = input.id ?? generateId('stl');
    const createdAt = input.createdAt ?? new Date().toISOString();
    const currencyCode = input.currencyCode.toUpperCase();
    const payoutMethodLabel = input.payoutMethodLabel ?? null;
    const note = input.note ?? '';
    const idempotencyKey =
      input.idempotencyKey && input.idempotencyKey.trim().length > 0
        ? input.idempotencyKey.trim()
        : null;

    return this.conn.runTransaction(() => {
      this.conn.db
        .prepare(
          `INSERT INTO settlements (
             id, group_id, from_user_id, to_user_id, initiated_by, amount, currency_code,
             payment_method, payout_method_label, note, status, rejection_note,
             idempotency_key, created_at, resolved_at, resolved_by
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_CONFIRMATION', NULL, ?, ?, NULL, NULL)`,
        )
        .run(
          id,
          input.groupId,
          input.fromUserId,
          input.toUserId,
          input.initiatedBy,
          input.amount,
          currencyCode,
          input.paymentMethod,
          payoutMethodLabel,
          note,
          idempotencyKey,
          createdAt,
        );

      this.conn.db
        .prepare('UPDATE groups SET updated_at = ? WHERE id = ?')
        .run(createdAt, input.groupId);

      return {
        id,
        groupId: input.groupId,
        fromUserId: input.fromUserId,
        toUserId: input.toUserId,
        initiatedBy: input.initiatedBy,
        amount: input.amount,
        currencyCode,
        paymentMethod: input.paymentMethod,
        payoutMethodLabel,
        note,
        status: 'PENDING_CONFIRMATION',
        rejectionNote: null,
        idempotencyKey,
        createdAt,
        resolvedAt: null,
        resolvedBy: null,
      };
    });
  }

  async findById(id: string): Promise<Settlement | null> {
    return this.conn.runInConnection(() => this.findByIdSync(id));
  }

  async findByIdempotencyKey(
    groupId: string,
    idempotencyKey: string,
  ): Promise<Settlement | null> {
    return this.conn.runInConnection(() => {
      const row = this.conn.db
        .prepare(
          `SELECT ${SELECT_SETTLEMENT_COLUMNS}
           FROM settlements
           WHERE group_id = ? AND idempotency_key = ?`,
        )
        .get(groupId, idempotencyKey) as unknown as SettlementRow | undefined;
      return row ? mapSettlementRow(row) : null;
    });
  }

  async listByGroup(
    groupId: string,
    options: { status?: SettlementStatus } = {},
  ): Promise<Settlement[]> {
    return this.conn.runInConnection(() => {
      if (options.status) {
        const rows = this.conn.db
          .prepare(
            `SELECT ${SELECT_SETTLEMENT_COLUMNS}
             FROM settlements
             WHERE group_id = ? AND status = ?
             ORDER BY created_at DESC`,
          )
          .all(groupId, options.status) as unknown as SettlementRow[];
        return rows.map(mapSettlementRow);
      }

      const rows = this.conn.db
        .prepare(
          `SELECT ${SELECT_SETTLEMENT_COLUMNS}
           FROM settlements
           WHERE group_id = ?
           ORDER BY created_at DESC`,
        )
        .all(groupId) as unknown as SettlementRow[];
      return rows.map(mapSettlementRow);
    });
  }

  async listPendingForPair(
    groupId: string,
    userAId: string,
    userBId: string,
    currencyCode?: string,
  ): Promise<Settlement[]> {
    return this.conn.runInConnection(() => {
      if (currencyCode) {
        const rows = this.conn.db
          .prepare(
            `SELECT ${SELECT_SETTLEMENT_COLUMNS}
             FROM settlements
             WHERE group_id = ?
               AND status = 'PENDING_CONFIRMATION'
               AND currency_code = ?
               AND (
                 (from_user_id = ? AND to_user_id = ?)
                 OR (from_user_id = ? AND to_user_id = ?)
               )
             ORDER BY created_at DESC`,
          )
          .all(
            groupId,
            currencyCode.toUpperCase(),
            userAId,
            userBId,
            userBId,
            userAId,
          ) as unknown as SettlementRow[];
        return rows.map(mapSettlementRow);
      }

      const rows = this.conn.db
        .prepare(
          `SELECT ${SELECT_SETTLEMENT_COLUMNS}
           FROM settlements
           WHERE group_id = ?
             AND status = 'PENDING_CONFIRMATION'
             AND (
               (from_user_id = ? AND to_user_id = ?)
               OR (from_user_id = ? AND to_user_id = ?)
             )
           ORDER BY created_at DESC`,
        )
        .all(groupId, userAId, userBId, userBId, userAId) as unknown as SettlementRow[];
      return rows.map(mapSettlementRow);
    });
  }

  async transitionStatus(
    input: TransitionSettlementStatusInput,
  ): Promise<SettlementTransitionResult> {
    const resolvedAt = input.resolvedAt ?? new Date().toISOString();
    const rejectionNote =
      input.nextStatus === 'REJECTED' ? (input.rejectionNote ?? null) : null;

    return this.conn.runTransaction(() => {
      const res = this.conn.db
        .prepare(
          `UPDATE settlements
           SET status = ?,
               resolved_by = ?,
               resolved_at = ?,
               rejection_note = ?
           WHERE id = ? AND status = 'PENDING_CONFIRMATION'`,
        )
        .run(
          input.nextStatus,
          input.resolvedBy,
          resolvedAt,
          rejectionNote,
          input.id,
        );

      const currentSettlement = this.findByIdSync(input.id);

      if (Number(res.changes) === 0) {
        return {
          transitioned: false,
          currentSettlement,
        };
      }

      if (currentSettlement) {
        this.conn.db
          .prepare('UPDATE groups SET updated_at = ? WHERE id = ?')
          .run(resolvedAt, currentSettlement.groupId);
      }

      return {
        transitioned: true,
        settlement: currentSettlement!,
      };
    });
  }

  private findByIdSync(id: string): Settlement | null {
    const row = this.conn.db
      .prepare(`SELECT ${SELECT_SETTLEMENT_COLUMNS} FROM settlements WHERE id = ?`)
      .get(id) as unknown as SettlementRow | undefined;
    return row ? mapSettlementRow(row) : null;
  }
}
