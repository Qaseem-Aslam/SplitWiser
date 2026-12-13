import { canonicalizeEmail, type User, type UserStatus } from '@splitwiser/shared';
import type {
  CreateActiveUserInput,
  CreateInvitedUserInput,
  IUserRepository,
  UserAuthRecord,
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

interface UserAuthRow extends UserRow {
  password_hash: string | null;
  email_verified_at: string | null;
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

function mapUserAuthRow(row: UserAuthRow): UserAuthRecord {
  return {
    user: mapUserRow(row),
    passwordHash: row.password_hash,
    emailVerifiedAt: row.email_verified_at,
  };
}

const SELECT_USER_COLUMNS = 'id, email, display_name, status, created_at, updated_at';
const SELECT_USER_AUTH_COLUMNS =
  'id, email, display_name, status, created_at, updated_at, password_hash, email_verified_at';

export class SqliteUserRepository implements IUserRepository {
  constructor(private readonly conn: SqliteConnectionManager) {}

  async findById(id: string): Promise<User | null> {
    return this.conn.runInConnection(() => {
      const row = this.conn.db
        .prepare(`SELECT ${SELECT_USER_COLUMNS} FROM users WHERE id = ?`)
        .get(id) as unknown as UserRow | undefined;
      return row ? mapUserRow(row) : null;
    });
  }

  async findByEmail(email: string): Promise<User | null> {
    const canonical = canonicalizeEmail(email);
    return this.conn.runInConnection(() => {
      const row = this.conn.db
        .prepare(`SELECT ${SELECT_USER_COLUMNS} FROM users WHERE email = ?`)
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
        .prepare(`SELECT ${SELECT_USER_COLUMNS} FROM users WHERE id IN (${placeholders})`)
        .all(...uniqueIds) as unknown as UserRow[];
      return rows.map(mapUserRow);
    });
  }

  async findAuthByEmail(email: string): Promise<UserAuthRecord | null> {
    const canonical = canonicalizeEmail(email);
    return this.conn.runInConnection(() => {
      const row = this.conn.db
        .prepare(`SELECT ${SELECT_USER_AUTH_COLUMNS} FROM users WHERE email = ?`)
        .get(canonical) as unknown as UserAuthRow | undefined;
      return row ? mapUserAuthRow(row) : null;
    });
  }

  async findAuthById(id: string): Promise<UserAuthRecord | null> {
    return this.conn.runInConnection(() => {
      const row = this.conn.db
        .prepare(`SELECT ${SELECT_USER_AUTH_COLUMNS} FROM users WHERE id = ?`)
        .get(id) as unknown as UserAuthRow | undefined;
      return row ? mapUserAuthRow(row) : null;
    });
  }

  async createInvited(input: CreateInvitedUserInput): Promise<User> {
    const createdAt = input.createdAt ?? new Date().toISOString();
    return this.insertUser({
      id: input.id ?? generateId('usr'),
      email: canonicalizeEmail(input.email),
      displayName: input.displayName.trim(),
      status: 'INVITED',
      passwordHash: input.passwordHash ?? null,
      emailVerifiedAt: null,
      createdAt,
    });
  }

  async createActive(input: CreateActiveUserInput): Promise<User> {
    const createdAt = input.createdAt ?? new Date().toISOString();
    return this.insertUser({
      id: input.id ?? generateId('usr'),
      email: canonicalizeEmail(input.email),
      displayName: input.displayName.trim(),
      status: 'ACTIVE',
      passwordHash: input.passwordHash ?? null,
      emailVerifiedAt:
        input.emailVerifiedAt !== undefined ? input.emailVerifiedAt : createdAt,
      createdAt,
    });
  }

  async setPasswordHash(id: string, passwordHash: string): Promise<boolean> {
    const now = new Date().toISOString();
    return this.conn.runInConnection(() => {
      const res = this.conn.db
        .prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
        .run(passwordHash, now, id);
      return Number(res.changes) === 1;
    });
  }

  async setInvitedCredentials(
    id: string,
    input: { passwordHash: string; displayName?: string },
  ): Promise<UserAuthRecord | null> {
    const now = new Date().toISOString();
    const trimmedName =
      input.displayName !== undefined ? input.displayName.trim() : undefined;

    return this.conn.runInConnection(() => {
      const res =
        trimmedName !== undefined
          ? this.conn.db
              .prepare(
                `UPDATE users
                 SET password_hash = ?, display_name = ?, email_verified_at = NULL, updated_at = ?
                 WHERE id = ? AND status = 'INVITED'`,
              )
              .run(input.passwordHash, trimmedName, now, id)
          : this.conn.db
              .prepare(
                `UPDATE users
                 SET password_hash = ?, email_verified_at = NULL, updated_at = ?
                 WHERE id = ? AND status = 'INVITED'`,
              )
              .run(input.passwordHash, now, id);

      if (Number(res.changes) === 0) {
        return null;
      }

      const row = this.conn.db
        .prepare(`SELECT ${SELECT_USER_AUTH_COLUMNS} FROM users WHERE id = ?`)
        .get(id) as unknown as UserAuthRow | undefined;
      return row ? mapUserAuthRow(row) : null;
    });
  }

  async activateUser(
    id: string,
    displayName: string,
    options?: { passwordHash?: string | null; verifiedAt?: string },
  ): Promise<User | null> {
    const now = new Date().toISOString();
    const verifiedAt = options?.verifiedAt ?? now;
    const trimmed = displayName.trim();

    return this.conn.runInConnection(() => {
      const res =
        options?.passwordHash !== undefined
          ? this.conn.db
              .prepare(
                `UPDATE users
                 SET status = 'ACTIVE',
                     display_name = ?,
                     password_hash = ?,
                     email_verified_at = ?,
                     updated_at = ?
                 WHERE id = ? AND status = 'INVITED'`,
              )
              .run(trimmed, options.passwordHash, verifiedAt, now, id)
          : this.conn.db
              .prepare(
                `UPDATE users
                 SET status = 'ACTIVE',
                     display_name = ?,
                     email_verified_at = ?,
                     updated_at = ?
                 WHERE id = ? AND status = 'INVITED'`,
              )
              .run(trimmed, verifiedAt, now, id);

      if (Number(res.changes) === 0) {
        return null;
      }

      const row = this.conn.db
        .prepare(`SELECT ${SELECT_USER_COLUMNS} FROM users WHERE id = ?`)
        .get(id) as unknown as UserRow | undefined;
      return row ? mapUserRow(row) : null;
    });
  }

  async resetPasswordAndVerify(
    id: string,
    passwordHash: string,
    verifiedAt?: string,
  ): Promise<User | null> {
    const now = new Date().toISOString();
    const effectiveVerifiedAt = verifiedAt ?? now;

    return this.conn.runInConnection(() => {
      const res = this.conn.db
        .prepare(
          `UPDATE users
           SET password_hash = ?,
               status = 'ACTIVE',
               email_verified_at = COALESCE(email_verified_at, ?),
               updated_at = ?
           WHERE id = ?`,
        )
        .run(passwordHash, effectiveVerifiedAt, now, id);

      if (Number(res.changes) === 0) {
        return null;
      }

      const row = this.conn.db
        .prepare(`SELECT ${SELECT_USER_COLUMNS} FROM users WHERE id = ?`)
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
        .prepare(`SELECT ${SELECT_USER_COLUMNS} FROM users WHERE id = ?`)
        .get(id) as unknown as UserRow | undefined;
      return row ? mapUserRow(row) : null;
    });
  }

  private async insertUser(params: {
    id: string;
    email: string;
    displayName: string;
    status: UserStatus;
    passwordHash: string | null;
    emailVerifiedAt: string | null;
    createdAt: string;
  }): Promise<User> {
    return this.conn.runInConnection(() => {
      this.conn.db
        .prepare(
          `INSERT INTO users (
             id, email, display_name, status, password_hash, email_verified_at, created_at, updated_at
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          params.id,
          params.email,
          params.displayName,
          params.status,
          params.passwordHash,
          params.emailVerifiedAt,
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
