import { canonicalizeEmail } from '@splitwiser/shared';
import type {
  CreateMagicLinkInput,
  IMagicLinkRepository,
  MagicLinkPurpose,
  MagicLinkRecord,
} from '../../../interfaces/repositories.js';
import type { SqliteConnectionManager } from '../connection.js';
import { generateId } from '../id.js';

interface MagicLinkRow {
  id: string;
  token_hash: string;
  email: string;
  purpose: MagicLinkPurpose;
  group_id: string | null;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

function mapMagicLinkRow(row: MagicLinkRow): MagicLinkRecord {
  return {
    id: row.id,
    tokenHash: row.token_hash,
    email: row.email,
    purpose: row.purpose,
    groupId: row.group_id,
    expiresAt: row.expires_at,
    usedAt: row.used_at,
    createdAt: row.created_at,
  };
}

export class SqliteMagicLinkRepository implements IMagicLinkRepository {
  constructor(private readonly conn: SqliteConnectionManager) {}

  async create(input: CreateMagicLinkInput): Promise<MagicLinkRecord> {
    const id = input.id ?? generateId('mlk');
    const canonicalEmail = canonicalizeEmail(input.email);
    const createdAt = input.createdAt ?? new Date().toISOString();
    const groupId = input.groupId ?? null;

    return this.conn.runInConnection(() => {
      this.conn.db
        .prepare(
          `INSERT INTO magic_links (id, token_hash, email, purpose, group_id, expires_at, used_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
        )
        .run(
          id,
          input.tokenHash,
          canonicalEmail,
          input.purpose,
          groupId,
          input.expiresAt,
          createdAt,
        );

      return {
        id,
        tokenHash: input.tokenHash,
        email: canonicalEmail,
        purpose: input.purpose,
        groupId,
        expiresAt: input.expiresAt,
        usedAt: null,
        createdAt,
      };
    });
  }

  async findValidByTokenHash(
    tokenHash: string,
    nowIso = new Date().toISOString(),
  ): Promise<MagicLinkRecord | null> {
    return this.conn.runInConnection(() => {
      const row = this.conn.db
        .prepare(
          `SELECT id, token_hash, email, purpose, group_id, expires_at, used_at, created_at
           FROM magic_links
           WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?`,
        )
        .get(tokenHash, nowIso) as unknown as MagicLinkRow | undefined;
      return row ? mapMagicLinkRow(row) : null;
    });
  }

  async findByTokenHash(tokenHash: string): Promise<MagicLinkRecord | null> {
    return this.conn.runInConnection(() => {
      const row = this.conn.db
        .prepare(
          `SELECT id, token_hash, email, purpose, group_id, expires_at, used_at, created_at
           FROM magic_links
           WHERE token_hash = ?`,
        )
        .get(tokenHash) as unknown as MagicLinkRow | undefined;
      return row ? mapMagicLinkRow(row) : null;
    });
  }

  async consume(tokenHash: string, nowIso = new Date().toISOString()): Promise<boolean> {
    return this.conn.runInConnection(() => {
      const res = this.conn.db
        .prepare(
          `UPDATE magic_links
           SET used_at = ?
           WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?`,
        )
        .run(nowIso, tokenHash, nowIso);
      return Number(res.changes) === 1;
    });
  }

  async countRecentByEmail(
    email: string,
    sinceIso: string,
    purpose?: MagicLinkPurpose,
  ): Promise<number> {
    const canonicalEmail = canonicalizeEmail(email);
    return this.conn.runInConnection(() => {
      const row =
        purpose !== undefined
          ? (this.conn.db
              .prepare(
                `SELECT COUNT(*) AS cnt
                 FROM magic_links
                 WHERE email = ? AND created_at >= ? AND purpose = ?`,
              )
              .get(canonicalEmail, sinceIso, purpose) as unknown as
              | { cnt: number }
              | undefined)
          : (this.conn.db
              .prepare(
                `SELECT COUNT(*) AS cnt
                 FROM magic_links
                 WHERE email = ? AND created_at >= ?`,
              )
              .get(canonicalEmail, sinceIso) as unknown as
              | { cnt: number }
              | undefined);
      return Number(row?.cnt ?? 0);
    });
  }
}
