import type { SQLInputValue } from 'node:sqlite';
import type { Group, GroupMember, UserStatus } from '@splitwiser/shared';
import type {
  CreateGroupInput,
  GetGroupMembersOptions,
  IGroupRepository,
  ListUserGroupsOptions,
  UpdateGroupInput,
} from '../../../interfaces/repositories.js';
import type { SqliteConnectionManager } from '../connection.js';
import { generateId } from '../id.js';

interface GroupRow {
  id: string;
  name: string;
  default_currency: string;
  simplify_debts: number;
  is_archived: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

interface GroupMemberRow {
  group_id: string;
  user_id: string;
  email: string;
  display_name: string;
  status: UserStatus;
  joined_at: string;
  left_at: string | null;
}

function mapGroupRow(row: GroupRow): Group {
  return {
    id: row.id,
    name: row.name,
    defaultCurrency: row.default_currency,
    simplifyDebts: Number(row.simplify_debts) === 1,
    isArchived: Number(row.is_archived) === 1,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapGroupMemberRow(row: GroupMemberRow): GroupMember {
  return {
    groupId: row.group_id,
    userId: row.user_id,
    email: row.email,
    displayName: row.display_name,
    status: row.status,
    joinedAt: row.joined_at,
    leftAt: row.left_at,
  };
}

export class SqliteGroupRepository implements IGroupRepository {
  constructor(private readonly conn: SqliteConnectionManager) {}

  async create(input: CreateGroupInput): Promise<Group> {
    const id = input.id ?? generateId('grp');
    const createdAt = input.createdAt ?? new Date().toISOString();
    const simplifyDebts = input.simplifyDebts ?? true;

    return this.conn.runInConnection(() => {
      this.conn.db
        .prepare(
          `INSERT INTO groups (id, name, default_currency, simplify_debts, is_archived, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, 0, ?, ?, ?)`,
        )
        .run(
          id,
          input.name.trim(),
          input.defaultCurrency.toUpperCase(),
          simplifyDebts ? 1 : 0,
          input.createdBy,
          createdAt,
          createdAt,
        );

      return {
        id,
        name: input.name.trim(),
        defaultCurrency: input.defaultCurrency.toUpperCase(),
        simplifyDebts,
        isArchived: false,
        createdBy: input.createdBy,
        createdAt,
        updatedAt: createdAt,
      };
    });
  }

  async findById(id: string): Promise<Group | null> {
    return this.conn.runInConnection(() => {
      const row = this.conn.db
        .prepare(
          `SELECT id, name, default_currency, simplify_debts, is_archived, created_by, created_at, updated_at
           FROM groups
           WHERE id = ?`,
        )
        .get(id) as unknown as GroupRow | undefined;
      return row ? mapGroupRow(row) : null;
    });
  }

  async listForUser(userId: string, options: ListUserGroupsOptions = {}): Promise<Group[]> {
    const includeArchived = options.includeArchived ?? true;
    const archivedOnly = options.archivedOnly ?? false;

    return this.conn.runInConnection(() => {
      let archiveFilter = '';
      if (archivedOnly) {
        archiveFilter = 'AND g.is_archived = 1';
      } else if (!includeArchived) {
        archiveFilter = 'AND g.is_archived = 0';
      }

      const rows = this.conn.db
        .prepare(
          `SELECT g.id, g.name, g.default_currency, g.simplify_debts, g.is_archived,
                  g.created_by, g.created_at, g.updated_at
           FROM groups g
           INNER JOIN group_members gm ON gm.group_id = g.id
           WHERE gm.user_id = ? AND gm.left_at IS NULL ${archiveFilter}
           ORDER BY g.updated_at DESC, g.created_at DESC`,
        )
        .all(userId) as unknown as GroupRow[];

      return rows.map(mapGroupRow);
    });
  }

  async update(id: string, patch: UpdateGroupInput): Promise<Group | null> {
    const sets: string[] = [];
    const params: SQLInputValue[] = [];

    if (patch.name !== undefined) {
      sets.push('name = ?');
      params.push(patch.name.trim());
    }
    if (patch.defaultCurrency !== undefined) {
      sets.push('default_currency = ?');
      params.push(patch.defaultCurrency.toUpperCase());
    }
    if (patch.simplifyDebts !== undefined) {
      sets.push('simplify_debts = ?');
      params.push(patch.simplifyDebts ? 1 : 0);
    }

    if (sets.length === 0) {
      return this.findById(id);
    }

    const updatedAt = new Date().toISOString();
    sets.push('updated_at = ?');
    params.push(updatedAt, id);

    return this.conn.runInConnection(() => {
      const res = this.conn.db
        .prepare(`UPDATE groups SET ${sets.join(', ')} WHERE id = ?`)
        .run(...params);

      if (Number(res.changes) === 0) {
        return null;
      }

      const row = this.conn.db
        .prepare(
          `SELECT id, name, default_currency, simplify_debts, is_archived, created_by, created_at, updated_at
           FROM groups
           WHERE id = ?`,
        )
        .get(id) as unknown as GroupRow | undefined;
      return row ? mapGroupRow(row) : null;
    });
  }

  async setArchived(id: string, isArchived: boolean): Promise<Group | null> {
    const updatedAt = new Date().toISOString();

    return this.conn.runInConnection(() => {
      const res = this.conn.db
        .prepare('UPDATE groups SET is_archived = ?, updated_at = ? WHERE id = ?')
        .run(isArchived ? 1 : 0, updatedAt, id);

      if (Number(res.changes) === 0) {
        return null;
      }

      const row = this.conn.db
        .prepare(
          `SELECT id, name, default_currency, simplify_debts, is_archived, created_by, created_at, updated_at
           FROM groups
           WHERE id = ?`,
        )
        .get(id) as unknown as GroupRow | undefined;
      return row ? mapGroupRow(row) : null;
    });
  }

  async addMember(
    groupId: string,
    userId: string,
    joinedAt = new Date().toISOString(),
  ): Promise<GroupMember> {
    return this.conn.runTransaction(() => {
      const existing = this.conn.db
        .prepare('SELECT left_at FROM group_members WHERE group_id = ? AND user_id = ?')
        .get(groupId, userId) as unknown as { left_at: string | null } | undefined;

      if (!existing) {
        this.conn.db
          .prepare(
            `INSERT INTO group_members (group_id, user_id, joined_at, left_at)
             VALUES (?, ?, ?, NULL)`,
          )
          .run(groupId, userId, joinedAt);
      } else if (existing.left_at !== null) {
        this.conn.db
          .prepare(
            `UPDATE group_members
             SET joined_at = ?, left_at = NULL
             WHERE group_id = ? AND user_id = ?`,
          )
          .run(joinedAt, groupId, userId);
      }

      const row = this.conn.db
        .prepare(
          `SELECT gm.group_id, gm.user_id, u.email, u.display_name, u.status, gm.joined_at, gm.left_at
           FROM group_members gm
           INNER JOIN users u ON u.id = gm.user_id
           WHERE gm.group_id = ? AND gm.user_id = ?`,
        )
        .get(groupId, userId) as unknown as GroupMemberRow;

      return mapGroupMemberRow(row);
    });
  }

  async getMembers(
    groupId: string,
    options: GetGroupMembersOptions = {},
  ): Promise<GroupMember[]> {
    const includeDeparted = options.includeDeparted ?? false;

    return this.conn.runInConnection(() => {
      const activeClause = includeDeparted ? '' : 'AND gm.left_at IS NULL';
      const rows = this.conn.db
        .prepare(
          `SELECT gm.group_id, gm.user_id, u.email, u.display_name, u.status, gm.joined_at, gm.left_at
           FROM group_members gm
           INNER JOIN users u ON u.id = gm.user_id
           WHERE gm.group_id = ? ${activeClause}
           ORDER BY gm.joined_at ASC, u.display_name ASC`,
        )
        .all(groupId) as unknown as GroupMemberRow[];
      return rows.map(mapGroupMemberRow);
    });
  }

  async getActiveMembership(groupId: string, userId: string): Promise<GroupMember | null> {
    return this.conn.runInConnection(() => {
      const row = this.conn.db
        .prepare(
          `SELECT gm.group_id, gm.user_id, u.email, u.display_name, u.status, gm.joined_at, gm.left_at
           FROM group_members gm
           INNER JOIN users u ON u.id = gm.user_id
           WHERE gm.group_id = ? AND gm.user_id = ? AND gm.left_at IS NULL`,
        )
        .get(groupId, userId) as unknown as GroupMemberRow | undefined;
      return row ? mapGroupMemberRow(row) : null;
    });
  }

  async isActiveMember(groupId: string, userId: string): Promise<boolean> {
    return this.conn.runInConnection(() => {
      const row = this.conn.db
        .prepare(
          `SELECT 1 AS ok
           FROM group_members
           WHERE group_id = ? AND user_id = ? AND left_at IS NULL
           LIMIT 1`,
        )
        .get(groupId, userId) as unknown as { ok: number } | undefined;
      return row !== undefined;
    });
  }

  async markMemberLeft(
    groupId: string,
    userId: string,
    leftAt = new Date().toISOString(),
  ): Promise<boolean> {
    return this.conn.runInConnection(() => {
      const res = this.conn.db
        .prepare(
          `UPDATE group_members
           SET left_at = ?
           WHERE group_id = ? AND user_id = ? AND left_at IS NULL`,
        )
        .run(leftAt, groupId, userId);
      return Number(res.changes) === 1;
    });
  }

  async usersShareActiveGroup(viewerId: string, targetUserId: string): Promise<boolean> {
    return this.conn.runInConnection(() => {
      const row = this.conn.db
        .prepare(
          `SELECT 1 AS shared
           FROM group_members m1
           INNER JOIN group_members m2 ON m1.group_id = m2.group_id
           INNER JOIN groups g ON g.id = m1.group_id
           WHERE m1.user_id = ?
             AND m2.user_id = ?
             AND m1.left_at IS NULL
             AND m2.left_at IS NULL
           LIMIT 1`,
        )
        .get(viewerId, targetUserId) as unknown as { shared: number } | undefined;
      return row !== undefined;
    });
  }
}
