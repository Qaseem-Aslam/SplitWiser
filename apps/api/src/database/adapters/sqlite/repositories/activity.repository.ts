import type { ActivityEventType, GroupActivity } from '@splitwiser/shared';
import type {
  AppendActivityInput,
  IActivityRepository,
} from '../../../interfaces/repositories.js';
import type { SqliteConnectionManager } from '../connection.js';
import { generateId } from '../id.js';

interface ActivityRow {
  id: string;
  group_id: string;
  event_type: ActivityEventType;
  actor_user_id: string;
  actor_name: string | null;
  subject_expense_id: string | null;
  subject_settlement_id: string | null;
  summary: string;
  metadata_json: string;
  created_at: string;
}

function mapActivityRow(row: ActivityRow): GroupActivity {
  return {
    id: row.id,
    groupId: row.group_id,
    eventType: row.event_type,
    actorUserId: row.actor_user_id,
    actorName: row.actor_name ?? undefined,
    subjectExpenseId: row.subject_expense_id,
    subjectSettlementId: row.subject_settlement_id,
    summary: row.summary,
    metadata: JSON.parse(row.metadata_json) as Record<string, unknown>,
    createdAt: row.created_at,
  };
}

export class SqliteActivityRepository implements IActivityRepository {
  constructor(private readonly conn: SqliteConnectionManager) {}

  async append(input: AppendActivityInput): Promise<GroupActivity> {
    const id = input.id ?? generateId('act');
    const createdAt = input.createdAt ?? new Date().toISOString();
    const subjectExpenseId = input.subjectExpenseId ?? null;
    const subjectSettlementId = input.subjectSettlementId ?? null;
    const metadata = input.metadata ?? {};
    const metadataJson = JSON.stringify(metadata);

    return this.conn.runInConnection(() => {
      this.conn.db
        .prepare(
          `INSERT INTO group_activities (
             id, group_id, event_type, actor_user_id,
             subject_expense_id, subject_settlement_id,
             summary, metadata_json, created_at
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.groupId,
          input.eventType,
          input.actorUserId,
          subjectExpenseId,
          subjectSettlementId,
          input.summary,
          metadataJson,
          createdAt,
        );

      const actorRow = this.conn.db
        .prepare('SELECT display_name FROM users WHERE id = ?')
        .get(input.actorUserId) as unknown as { display_name: string } | undefined;

      return {
        id,
        groupId: input.groupId,
        eventType: input.eventType,
        actorUserId: input.actorUserId,
        actorName: actorRow?.display_name,
        subjectExpenseId,
        subjectSettlementId,
        summary: input.summary,
        metadata,
        createdAt,
      };
    });
  }

  async listByGroup(
    groupId: string,
    options: { limit?: number } = {},
  ): Promise<GroupActivity[]> {
    return this.conn.runInConnection(() => {
      const baseQuery = `
        SELECT a.id, a.group_id, a.event_type, a.actor_user_id,
               u.display_name AS actor_name,
               a.subject_expense_id, a.subject_settlement_id,
               a.summary, a.metadata_json, a.created_at
        FROM group_activities a
        LEFT JOIN users u ON u.id = a.actor_user_id
        WHERE a.group_id = ?
        ORDER BY a.created_at DESC, a.rowid DESC
      `;

      const rows =
        options.limit !== undefined && options.limit > 0
          ? (this.conn.db
              .prepare(`${baseQuery} LIMIT ?`)
              .all(groupId, Math.floor(options.limit)) as unknown as ActivityRow[])
          : (this.conn.db.prepare(baseQuery).all(groupId) as unknown as ActivityRow[]);

      return rows.map(mapActivityRow);
    });
  }
}
