import type { SQLInputValue } from 'node:sqlite';
import type {
  Group,
  GroupInvitation,
  GroupInviteStatus,
  GroupMember,
  UserStatus,
} from '@splitwiser/shared';
import type {
  AddGroupMemberOptions,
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
  invite_status: GroupInviteStatus;
  invited_by: string | null;
  joined_at: string;
  left_at: string | null;
}

interface GroupInvitationRow {
  group_id: string;
  group_name: string;
  default_currency: string;
  member_count: number;
  invited_by: string | null;
  invited_by_name: string;
  invited_at: string;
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
    inviteStatus: row.invite_status,
    invitedBy: row.invited_by,
    joinedAt: row.joined_at,
    leftAt: row.left_at,
  };
}

function mapGroupInvitationRow(row: GroupInvitationRow): GroupInvitation {
  return {
    groupId: row.group_id,
    groupName: row.group_name,
    defaultCurrency: row.default_currency,
    memberCount: Number(row.member_count),
    invitedBy: row.invited_by,
    invitedByName: row.invited_by_name,
    invitedAt: row.invited_at,
  };
}

const SELECT_MEMBER_COLUMNS = `
  gm.group_id, gm.user_id, u.email, u.display_name, u.status,
  gm.invite_status, gm.invited_by, gm.joined_at, gm.left_at
`;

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
           WHERE gm.user_id = ?
             AND gm.left_at IS NULL
             AND gm.invite_status = 'ACCEPTED'
             ${archiveFilter}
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
    optionsOrJoinedAt?: string | AddGroupMemberOptions,
  ): Promise<GroupMember> {
    const opts: AddGroupMemberOptions =
      typeof optionsOrJoinedAt === 'string'
        ? { joinedAt: optionsOrJoinedAt }
        : (optionsOrJoinedAt ?? {});
    const joinedAt = opts.joinedAt ?? new Date().toISOString();
    const inviteStatus: GroupInviteStatus = opts.inviteStatus ?? 'ACCEPTED';
    const invitedBy = opts.invitedBy ?? null;

    return this.conn.runTransaction(() => {
      const existing = this.conn.db
        .prepare('SELECT left_at FROM group_members WHERE group_id = ? AND user_id = ?')
        .get(groupId, userId) as unknown as { left_at: string | null } | undefined;

      if (!existing) {
        this.conn.db
          .prepare(
            `INSERT INTO group_members (group_id, user_id, joined_at, left_at, invite_status, invited_by)
             VALUES (?, ?, ?, NULL, ?, ?)`,
          )
          .run(groupId, userId, joinedAt, inviteStatus, invitedBy);
      } else if (existing.left_at !== null) {
        this.conn.db
          .prepare(
            `UPDATE group_members
             SET joined_at = ?, left_at = NULL, invite_status = ?, invited_by = ?
             WHERE group_id = ? AND user_id = ?`,
          )
          .run(joinedAt, inviteStatus, invitedBy, groupId, userId);
      }

      const row = this.conn.db
        .prepare(
          `SELECT ${SELECT_MEMBER_COLUMNS}
           FROM group_members gm
           INNER JOIN users u ON u.id = gm.user_id
           WHERE gm.group_id = ? AND gm.user_id = ?`,
        )
        .get(groupId, userId) as unknown as GroupMemberRow;

      return mapGroupMemberRow(row);
    });
  }

  async acceptInvitation(
    groupId: string,
    userId: string,
    acceptedAt = new Date().toISOString(),
  ): Promise<GroupMember | null> {
    return this.conn.runTransaction(() => {
      const res = this.conn.db
        .prepare(
          `UPDATE group_members
           SET invite_status = 'ACCEPTED', joined_at = ?
           WHERE group_id = ?
             AND user_id = ?
             AND left_at IS NULL
             AND invite_status = 'PENDING'`,
        )
        .run(acceptedAt, groupId, userId);

      if (Number(res.changes) === 0) {
        return null;
      }

      const row = this.conn.db
        .prepare(
          `SELECT ${SELECT_MEMBER_COLUMNS}
           FROM group_members gm
           INNER JOIN users u ON u.id = gm.user_id
           WHERE gm.group_id = ? AND gm.user_id = ?`,
        )
        .get(groupId, userId) as unknown as GroupMemberRow | undefined;

      return row ? mapGroupMemberRow(row) : null;
    });
  }

  async declineInvitation(
    groupId: string,
    userId: string,
    declinedAt = new Date().toISOString(),
  ): Promise<boolean> {
    return this.conn.runInConnection(() => {
      const res = this.conn.db
        .prepare(
          `UPDATE group_members
           SET left_at = ?
           WHERE group_id = ?
             AND user_id = ?
             AND left_at IS NULL
             AND invite_status = 'PENDING'`,
        )
        .run(declinedAt, groupId, userId);
      return Number(res.changes) === 1;
    });
  }

  async listPendingInvitationsForUser(userId: string): Promise<GroupInvitation[]> {
    return this.conn.runInConnection(() => {
      const rows = this.conn.db
        .prepare(
          `SELECT g.id AS group_id,
                  g.name AS group_name,
                  g.default_currency,
                  (
                    SELECT COUNT(*)
                    FROM group_members m
                    WHERE m.group_id = g.id
                      AND m.left_at IS NULL
                      AND m.invite_status = 'ACCEPTED'
                  ) AS member_count,
                  gm.invited_by,
                  COALESCE(inv.display_name, creator.display_name, 'A friend') AS invited_by_name,
                  gm.joined_at AS invited_at
           FROM group_members gm
           INNER JOIN groups g ON g.id = gm.group_id
           LEFT JOIN users inv ON inv.id = gm.invited_by
           LEFT JOIN users creator ON creator.id = g.created_by
           WHERE gm.user_id = ?
             AND gm.left_at IS NULL
             AND gm.invite_status = 'PENDING'
           ORDER BY gm.joined_at DESC`,
        )
        .all(userId) as unknown as GroupInvitationRow[];

      return rows.map(mapGroupInvitationRow);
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
          `SELECT ${SELECT_MEMBER_COLUMNS}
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
          `SELECT ${SELECT_MEMBER_COLUMNS}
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
           WHERE group_id = ?
             AND user_id = ?
             AND left_at IS NULL
             AND invite_status = 'ACCEPTED'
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
           INNER JOIN users u1 ON u1.id = m1.user_id
           INNER JOIN users u2 ON u2.id = m2.user_id
           WHERE m1.user_id = ?
             AND m2.user_id = ?
             AND m1.left_at IS NULL
             AND m2.left_at IS NULL
             AND m1.invite_status = 'ACCEPTED'
             AND m2.invite_status = 'ACCEPTED'
             AND u1.status = 'ACTIVE'
             AND u2.status = 'ACTIVE'
           LIMIT 1`,
        )
        .get(viewerId, targetUserId) as unknown as { shared: number } | undefined;
      return row !== undefined;
    });
  }
}
