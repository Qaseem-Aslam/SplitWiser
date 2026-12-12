import type {
  ExpenseEventType,
  ExpenseRevision,
  ExpenseSnapshot,
  FieldDiff,
} from '@splitwiser/shared';
import type {
  AppendExpenseRevisionInput,
  IExpenseRevisionRepository,
} from '../../../interfaces/repositories.js';
import type { SqliteConnectionManager } from '../connection.js';
import { generateId } from '../id.js';

interface ExpenseRevisionRow {
  id: string;
  expense_id: string;
  revision_number: number;
  event_type: ExpenseEventType;
  actor_user_id: string;
  actor_name: string | null;
  timestamp: string;
  snapshot_json: string;
  diffs_json: string;
}

function mapRevisionRow(row: ExpenseRevisionRow): ExpenseRevision {
  return {
    id: row.id,
    expenseId: row.expense_id,
    revisionNumber: Number(row.revision_number),
    eventType: row.event_type,
    actorUserId: row.actor_user_id,
    actorName: row.actor_name ?? undefined,
    timestamp: row.timestamp,
    snapshot: JSON.parse(row.snapshot_json) as ExpenseSnapshot,
    diffs: JSON.parse(row.diffs_json) as FieldDiff[],
  };
}

/**
 * Append-only SQLite repository for `expense_revisions`.
 * Intentionally provides NO update or delete methods (and database triggers
 * additionally abort any UPDATE/DELETE attempt).
 */
export class SqliteExpenseRevisionRepository implements IExpenseRevisionRepository {
  constructor(private readonly conn: SqliteConnectionManager) {}

  async append(input: AppendExpenseRevisionInput): Promise<ExpenseRevision> {
    const id = input.id ?? generateId('rev');
    const timestamp = input.timestamp ?? new Date().toISOString();
    const snapshotJson = JSON.stringify(input.snapshot);
    const diffsJson = JSON.stringify(input.diffs);

    return this.conn.runInConnection(() => {
      this.conn.db
        .prepare(
          `INSERT INTO expense_revisions (
             id, expense_id, revision_number, event_type, actor_user_id,
             timestamp, snapshot_json, diffs_json
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.expenseId,
          input.revisionNumber,
          input.eventType,
          input.actorUserId,
          timestamp,
          snapshotJson,
          diffsJson,
        );

      const actorRow = this.conn.db
        .prepare('SELECT display_name FROM users WHERE id = ?')
        .get(input.actorUserId) as unknown as { display_name: string } | undefined;

      return {
        id,
        expenseId: input.expenseId,
        revisionNumber: input.revisionNumber,
        eventType: input.eventType,
        actorUserId: input.actorUserId,
        actorName: actorRow?.display_name,
        timestamp,
        snapshot: input.snapshot,
        diffs: input.diffs,
      };
    });
  }

  async listByExpenseId(expenseId: string): Promise<ExpenseRevision[]> {
    return this.conn.runInConnection(() => {
      const rows = this.conn.db
        .prepare(
          `SELECT r.id, r.expense_id, r.revision_number, r.event_type,
                  r.actor_user_id, u.display_name AS actor_name,
                  r.timestamp, r.snapshot_json, r.diffs_json
           FROM expense_revisions r
           LEFT JOIN users u ON u.id = r.actor_user_id
           WHERE r.expense_id = ?
           ORDER BY r.revision_number ASC`,
        )
        .all(expenseId) as unknown as ExpenseRevisionRow[];

      return rows.map(mapRevisionRow);
    });
  }
}
