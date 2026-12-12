import type {
  CreateSessionInput,
  ISessionRepository,
  SessionRecord,
} from '../../../interfaces/repositories.js';
import type { SqliteConnectionManager } from '../connection.js';
import { generateId } from '../id.js';

interface SessionRow {
  id: string;
  token_hash: string;
  user_id: string;
  expires_at: string;
  created_at: string;
}

function mapSessionRow(row: SessionRow): SessionRecord {
  return {
    id: row.id,
    tokenHash: row.token_hash,
    userId: row.user_id,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

export class SqliteSessionRepository implements ISessionRepository {
  constructor(private readonly conn: SqliteConnectionManager) {}

  async create(input: CreateSessionInput): Promise<SessionRecord> {
    const id = input.id ?? generateId('ses');
    const createdAt = input.createdAt ?? new Date().toISOString();

    return this.conn.runInConnection(() => {
      this.conn.db
        .prepare(
          `INSERT INTO sessions (id, token_hash, user_id, expires_at, created_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(id, input.tokenHash, input.userId, input.expiresAt, createdAt);

      return {
        id,
        tokenHash: input.tokenHash,
        userId: input.userId,
        expiresAt: input.expiresAt,
        createdAt,
      };
    });
  }

  async findValidByTokenHash(
    tokenHash: string,
    nowIso = new Date().toISOString(),
  ): Promise<SessionRecord | null> {
    return this.conn.runInConnection(() => {
      const row = this.conn.db
        .prepare(
          `SELECT id, token_hash, user_id, expires_at, created_at
           FROM sessions
           WHERE token_hash = ? AND expires_at > ?`,
        )
        .get(tokenHash, nowIso) as unknown as SessionRow | undefined;
      return row ? mapSessionRow(row) : null;
    });
  }

  async deleteByTokenHash(tokenHash: string): Promise<boolean> {
    return this.conn.runInConnection(() => {
      const res = this.conn.db
        .prepare('DELETE FROM sessions WHERE token_hash = ?')
        .run(tokenHash);
      return Number(res.changes) > 0;
    });
  }

  async deleteAllForUser(userId: string): Promise<number> {
    return this.conn.runInConnection(() => {
      const res = this.conn.db
        .prepare('DELETE FROM sessions WHERE user_id = ?')
        .run(userId);
      return Number(res.changes);
    });
  }
}
