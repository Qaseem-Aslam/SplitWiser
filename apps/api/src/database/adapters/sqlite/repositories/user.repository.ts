import { canonicalizeEmail, type User, type UserStatus } from '@splitwiser/shared';
import type {
  CreateActiveUserInput,
  CreateInvitedUserInput,
  IUserRepository,
} from '../../../interfaces/repositories.js';
import type { SqliteConnectionManager } from '../connection.js';
import { generateId } from '../id.js';

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  status: UserStatus;
  created_at: string;
  updated_at: string;
}

function mapUserRow(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SqliteUserRepository implements IUserRepository {
  constructor(private readonly conn: SqliteConnectionManager) {}

  async findById(id: string): Promise<User | null> {
    return this.conn.runInConnection(() => {
      const row = this.conn.db
        .prepare(
          'SELECT id, email, display_name, status, created_at, updated_at FROM users WHERE id = ?',
        )
        .get(id) as unknown as UserRow | undefined;
      return row ? mapUserRow(row) : null;
    });
  }

  async findByEmail(email: string): Promise<User | null> {
    const canonical = canonicalizeEmail(email);
    return this.conn.runInConnection(() => {
      const row = this.conn.db
        .prepare(
          'SELECT id, email, display_name, status, created_at, updated_at FROM users WHERE email = ?',
        )
        .get(canonical) as unknown as UserRow | undefined;
      return row ? mapUserRow(row) : null;
    });
  }

  async findByIds(ids: string[]): Promise<User[]> {
    const uniqueIds = Array.from(new Set(ids));
    if (uniqueIds.length === 0) {
      return [];
    }

    return this.conn.runInConnection(() => {
      const placeholders = uniqueIds.map(() => '?').join(', ');
      const rows = this.conn.db
        .prepare(
          `SELECT id, email, display_name, status, created_at, updated_at FROM users WHERE id IN (${placeholders})`,
        )
        .all(...uniqueIds) as unknown as UserRow[];
      return rows.map(mapUserRow);
    });
  }

  async createInvited(input: CreateInvitedUserInput): Promise<User> {
    return this.insertUser({
      id: input.id ?? generateId('usr'),
      email: canonicalizeEmail(input.email),
      displayName: input.displayName.trim(),
      status: 'INVITED',
      createdAt: input.createdAt ?? new Date().toISOString(),
    });
  }

  async createActive(input: CreateActiveUserInput): Promise<User> {
    return this.insertUser({
      id: input.id ?? generateId('usr'),
      email: canonicalizeEmail(input.email),
      displayName: input.displayName.trim(),
      status: 'ACTIVE',
      createdAt: input.createdAt ?? new Date().toISOString(),
    });
  }

  async activateUser(id: string, displayName: string): Promise<User | null> {
    const now = new Date().toISOString();
    const trimmed = displayName.trim();

    return this.conn.runInConnection(() => {
      const res = this.conn.db
        .prepare(
          `UPDATE users
           SET status = 'ACTIVE', display_name = ?, updated_at = ?
           WHERE id = ? AND status = 'INVITED'`,
        )
        .run(trimmed, now, id);

      if (Number(res.changes) === 0) {
        return null;
      }

      const row = this.conn.db
        .prepare(
          'SELECT id, email, display_name, status, created_at, updated_at FROM users WHERE id = ?',
        )
        .get(id) as unknown as UserRow | undefined;
      return row ? mapUserRow(row) : null;
    });
  }

  async updateDisplayName(id: string, displayName: string): Promise<User | null> {
    const now = new Date().toISOString();
    const trimmed = displayName.trim();

    return this.conn.runInConnection(() => {
      const res = this.conn.db
        .prepare(
          `UPDATE users
           SET display_name = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(trimmed, now, id);

      if (Number(res.changes) === 0) {
        return null;
      }

      const row = this.conn.db
        .prepare(
          'SELECT id, email, display_name, status, created_at, updated_at FROM users WHERE id = ?',
        )
        .get(id) as unknown as UserRow | undefined;
      return row ? mapUserRow(row) : null;
    });
  }

  private async insertUser(params: {
    id: string;
    email: string;
    displayName: string;
    status: UserStatus;
    createdAt: string;
  }): Promise<User> {
    return this.conn.runInConnection(() => {
      this.conn.db
        .prepare(
          `INSERT INTO users (id, email, display_name, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          params.id,
          params.email,
          params.displayName,
          params.status,
          params.createdAt,
          params.createdAt,
        );

      return {
        id: params.id,
        email: params.email,
        displayName: params.displayName,
        status: params.status,
        createdAt: params.createdAt,
        updatedAt: params.createdAt,
      };
    });
  }
}
