import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  canonicalizeEmail,
  computeGroupBalances,
  computePerCurrencyNetBalances,
  deriveDisplayNameFromEmail,
  formatMinorUnits,
  isSupportedCurrency,
  isValidEmail,
  type CurrencyBalanceBreakdown,
  type Expense,
  type Group,
  type GroupActivity,
  type GroupInvitation,
  type GroupMember,
  type GroupSummary,
  type Settlement,
  type User,
} from '@splitwiser/shared';
import { AuthService } from '../auth/auth.service.js';
import {
  getWebOrigin,
  MAGIC_LINK_MAX_PER_WINDOW,
  MAGIC_LINK_RATE_LIMIT_WINDOW_MS,
} from '../common/constants.js';
import {
  AppHttpException,
  LeaveGroupBlockedException,
  RateLimitException,
} from '../common/exceptions.js';
import { DATABASE_PROVIDER, type IDatabaseProvider } from '../database/index.js';
import { EMAIL_PROVIDER, type IEmailProvider } from '../email/email.interface.js';

export interface CreateGroupPayload {
  name?: unknown;
  defaultCurrency?: unknown;
  simplifyDebts?: unknown;
  initialMembers?: unknown;
}

export interface UpdateGroupPayload {
  name?: unknown;
  defaultCurrency?: unknown;
  simplifyDebts?: unknown;
}

export interface AddGroupMemberPayload {
  email?: unknown;
  displayName?: unknown;
}

export interface GroupDetailPayload {
  group: Group;
  members: GroupMember[];
  pendingMembers: GroupMember[];
  departedMembers: GroupMember[];
  balances: CurrencyBalanceBreakdown[];
  expenses: Expense[];
  settlements: Settlement[];
  activities: GroupActivity[];
  serverTime: string;
}

interface QueuedInviteEmail {
  to: string;
  inviterName: string;
  groupName: string;
  actionUrl: string;
  token?: string;
  isExistingActiveUser: boolean;
}

@Injectable()
export class GroupsService {
  private readonly logger = new Logger(GroupsService.name);

  constructor(
    @Inject(DATABASE_PROVIDER)
    private readonly db: IDatabaseProvider,
    @Inject(EMAIL_PROVIDER)
    private readonly emailProvider: IEmailProvider,
    @Inject(AuthService)
    private readonly authService: AuthService,
  ) {}

  async requireActiveGroupMember(groupId: string, userId: string): Promise<Group> {
    const group = await this.db.repos.groups.findById(groupId);
    if (!group) {
      throw new AppHttpException(HttpStatus.NOT_FOUND, 'GROUP_NOT_FOUND', 'Group not found.');
    }

    const isMember = await this.db.repos.groups.isActiveMember(groupId, userId);
    if (!isMember) {
      throw new AppHttpException(
        HttpStatus.FORBIDDEN,
        'FORBIDDEN',
        'You do not have access to this group.',
      );
    }

    return group;
  }

  requireWritableGroup(group: Group): void {
    if (group.isArchived) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'GROUP_ARCHIVED',
        'This group is archived. Unarchive it to make changes.',
      );
    }
  }

  async listGroupsForUser(
    userId: string,
    includeArchived = false,
  ): Promise<{ groups: GroupSummary[]; invitations: GroupInvitation[]; serverTime: string }> {
    const [groups, invitations] = await Promise.all([
      this.db.repos.groups.listForUser(userId, { includeArchived }),
      this.db.repos.groups.listPendingInvitationsForUser(userId),
    ]);

    const summaries: GroupSummary[] = [];
    for (const group of groups) {
      const [allNonDeparted, expenses, settlements] = await Promise.all([
        this.db.repos.groups.getMembers(group.id, { includeDeparted: false }),
        this.db.repos.expenses.listByGroup(group.id, { includeDeleted: false }),
        this.db.repos.settlements.listByGroup(group.id),
      ]);
      const acceptedMembers = allNonDeparted.filter((m) => m.inviteStatus === 'ACCEPTED');

      const breakdowns = computeGroupBalances({
        expenses,
        settlements,
        simplifyDebts: group.simplifyDebts,
      });

      const myBalances: Array<{ currencyCode: string; netMinor: number }> = [];
      for (const b of breakdowns) {
        if (b.integrityError) {
          this.logger.warn(
            `Ledger integrity fault in group ${group.id} (${b.currencyCode}): ${b.integrityError}`,
          );
          continue;
        }
        const entry = b.memberBalances.find((m) => m.userId === userId);
        if (entry && entry.netMinor !== 0) {
          myBalances.push({ currencyCode: b.currencyCode, netMinor: entry.netMinor });
        }
      }

      const pendingSettlements = settlements.filter(
        (s) => s.status === 'PENDING_CONFIRMATION',
      );
      const pendingConfirmationsForMe = pendingSettlements.filter(
        (s) =>
          (s.fromUserId === userId || s.toUserId === userId) && s.initiatedBy !== userId,
      ).length;
      const pendingTotalCount = pendingSettlements.length;
      const hasUnsettledBalances =
        breakdowns.some((b) => !b.isSettled) || pendingTotalCount > 0;

      summaries.push({
        ...group,
        memberCount: acceptedMembers.length,
        pendingConfirmationsForMe,
        pendingTotalCount,
        myBalances,
        hasUnsettledBalances,
      });
    }

    return {
      groups: summaries,
      invitations,
      serverTime: new Date().toISOString(),
    };
  }

  async listInvitationsForUser(
    userId: string,
  ): Promise<{ invitations: GroupInvitation[]; serverTime: string }> {
    const invitations = await this.db.repos.groups.listPendingInvitationsForUser(userId);
    return {
      invitations,
      serverTime: new Date().toISOString(),
    };
  }

  async createGroup(
    actor: User,
    payload: CreateGroupPayload,
  ): Promise<{ group: Group; members: GroupMember[]; pendingMembers: GroupMember[] }> {
    const name = this.validateGroupName(payload.name);
    const defaultCurrency = this.validateCurrency(payload.defaultCurrency);
    const simplifyDebts =
      payload.simplifyDebts === undefined ? true : Boolean(payload.simplifyDebts);

    const parsedInitialMembers: Array<{ email: string; displayName?: string }> = [];
    if (payload.initialMembers !== undefined) {
      if (!Array.isArray(payload.initialMembers)) {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'Please provide a valid list of friends to invite.',
        );
      }
      const seenEmails = new Set<string>([canonicalizeEmail(actor.email)]);
      for (const item of payload.initialMembers) {
        if (!item || typeof item !== 'object') {
          throw new AppHttpException(
            HttpStatus.BAD_REQUEST,
            'VALIDATION_ERROR',
            'Each invited friend must have an email address.',
          );
        }
        const candidate = item as { email?: unknown; displayName?: unknown };
        if (typeof candidate.email !== 'string' || !isValidEmail(candidate.email)) {
          throw new AppHttpException(
            HttpStatus.BAD_REQUEST,
            'INVALID_EMAIL',
            `Invalid member email: "${String(candidate.email ?? '')}".`,
          );
        }
        const canonical = canonicalizeEmail(candidate.email);
        if (seenEmails.has(canonical)) {
          continue;
        }
        seenEmails.add(canonical);

        let displayName: string | undefined;
        if (candidate.displayName !== undefined && candidate.displayName !== null) {
          if (typeof candidate.displayName !== 'string') {
            throw new AppHttpException(
              HttpStatus.BAD_REQUEST,
              'VALIDATION_ERROR',
              'Please enter a valid name for this member.',
            );
          }
          const trimmedName = candidate.displayName.trim();
          if (trimmedName.length > 60) {
            throw new AppHttpException(
              HttpStatus.BAD_REQUEST,
              'VALIDATION_ERROR',
              'Member names can be at most 60 characters.',
            );
          }
          if (trimmedName.length > 0) {
            displayName = trimmedName;
          }
        }

        parsedInitialMembers.push({ email: canonical, displayName });
      }
    }

    const queuedEmails: QueuedInviteEmail[] = [];

    const result = await this.db.transaction(async (repos) => {
      const group = await repos.groups.create({
        name,
        defaultCurrency,
        simplifyDebts,
        createdBy: actor.id,
      });

      await repos.groups.addMember(group.id, actor.id, {
        inviteStatus: 'ACCEPTED',
        invitedBy: null,
      });

      await repos.activities.append({
        groupId: group.id,
        eventType: 'GROUP_CREATED',
        actorUserId: actor.id,
        summary: `${actor.displayName} created group "${group.name}" (${group.defaultCurrency})`,
        metadata: { defaultCurrency: group.defaultCurrency, simplifyDebts: group.simplifyDebts },
      });

      for (const memberSpec of parsedInitialMembers) {
        let user = await repos.users.findByEmail(memberSpec.email);
        if (user && user.status === 'ACTIVE') {
          // Consent-based invite: existing ACTIVE users must accept before sharing payout details or expenses
          await repos.groups.addMember(group.id, user.id, {
            inviteStatus: 'PENDING',
            invitedBy: actor.id,
          });

          await repos.activities.append({
            groupId: group.id,
            eventType: 'MEMBER_ADDED',
            actorUserId: actor.id,
            summary: `${actor.displayName} invited ${user.displayName} (${user.email}) to join the group`,
            metadata: { memberUserId: user.id, status: user.status, inviteStatus: 'PENDING' },
          });

          queuedEmails.push({
            to: user.email,
            inviterName: actor.displayName,
            groupName: group.name,
            actionUrl: getWebOrigin(),
            isExistingActiveUser: true,
          });
        } else {
          if (!user) {
            user = await repos.users.createInvited({
              email: memberSpec.email,
              displayName: memberSpec.displayName ?? deriveDisplayNameFromEmail(memberSpec.email),
            });
          }

          await repos.groups.addMember(group.id, user.id, {
            inviteStatus: 'ACCEPTED',
            invitedBy: actor.id,
          });

          await repos.activities.append({
            groupId: group.id,
            eventType: 'MEMBER_ADDED',
            actorUserId: actor.id,
            summary: `${actor.displayName} invited ${user.displayName} (${user.email})`,
            metadata: { memberUserId: user.id, status: user.status, inviteStatus: 'ACCEPTED' },
          });

          const invite = await this.authService.issueInviteMagicLink(repos, user.email, group.id);
          queuedEmails.push({
            to: user.email,
            inviterName: actor.displayName,
            groupName: group.name,
            actionUrl: invite.actionUrl,
            token: invite.rawToken,
            isExistingActiveUser: false,
          });
        }
      }

      const allNonDeparted = await repos.groups.getMembers(group.id, { includeDeparted: false });
      const members = allNonDeparted.filter((m) => m.inviteStatus === 'ACCEPTED');
      const pendingMembers = allNonDeparted.filter((m) => m.inviteStatus === 'PENDING');
      return { group, members, pendingMembers };
    });

    for (const email of queuedEmails) {
      await this.sendGroupInviteEmail(email);
    }

    return result;
  }

  async getGroupDetail(
    actor: User,
    groupId: string,
    includeDeleted = false,
  ): Promise<GroupDetailPayload> {
    const group = await this.requireActiveGroupMember(groupId, actor.id);

    const [allMembers, expenses, settlements, activities] = await Promise.all([
      this.db.repos.groups.getMembers(groupId, { includeDeparted: true }),
      this.db.repos.expenses.listByGroup(groupId, { includeDeleted }),
      this.db.repos.settlements.listByGroup(groupId),
      this.db.repos.activities.listByGroup(groupId, { limit: 100 }),
    ]);

    const members = allMembers.filter(
      (m) => m.leftAt === null && m.inviteStatus === 'ACCEPTED',
    );
    const pendingMembers = allMembers.filter(
      (m) => m.leftAt === null && m.inviteStatus === 'PENDING',
    );
    const departedMembers = allMembers.filter((m) => m.leftAt !== null);

    // computeGroupBalances automatically skips isDeleted expenses
    const balances = computeGroupBalances({
      expenses,
      settlements,
      simplifyDebts: group.simplifyDebts,
    });

    for (const b of balances) {
      if (b.integrityError) {
        this.logger.warn(
          `Ledger integrity fault in group ${groupId} (${b.currencyCode}): ${b.integrityError}`,
        );
      }
    }

    return {
      group,
      members,
      pendingMembers,
      departedMembers,
      balances,
      expenses,
      settlements,
      activities,
      serverTime: new Date().toISOString(),
    };
  }

  async updateGroup(
    actor: User,
    groupId: string,
    payload: UpdateGroupPayload,
  ): Promise<{ group: Group }> {
    const existing = await this.requireActiveGroupMember(groupId, actor.id);
    this.requireWritableGroup(existing);

    const patch: { name?: string; defaultCurrency?: string; simplifyDebts?: boolean } = {};
    const changes: string[] = [];

    if (payload.name !== undefined) {
      const nextName = this.validateGroupName(payload.name);
      if (nextName !== existing.name) {
        patch.name = nextName;
        changes.push(`name "${existing.name}" → "${nextName}"`);
      }
    }

    if (payload.defaultCurrency !== undefined) {
      const nextCurrency = this.validateCurrency(payload.defaultCurrency);
      if (nextCurrency !== existing.defaultCurrency) {
        patch.defaultCurrency = nextCurrency;
        changes.push(`default currency ${existing.defaultCurrency} → ${nextCurrency}`);
      }
    }

    if (payload.simplifyDebts !== undefined) {
      if (typeof payload.simplifyDebts !== 'boolean') {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'Invalid Simplify Debts setting.',
        );
      }
      if (payload.simplifyDebts !== existing.simplifyDebts) {
        patch.simplifyDebts = payload.simplifyDebts;
        changes.push(`Simplify Debts ${payload.simplifyDebts ? 'ON' : 'OFF'}`);
      }
    }

    if (changes.length === 0) {
      return { group: existing };
    }

    const updated = await this.db.transaction(async (repos) => {
      const nextGroup = await repos.groups.update(groupId, patch);
      if (!nextGroup) {
        throw new AppHttpException(HttpStatus.NOT_FOUND, 'GROUP_NOT_FOUND', 'Group not found.');
      }

      await repos.activities.append({
        groupId,
        eventType: 'GROUP_UPDATED',
        actorUserId: actor.id,
        summary: `${actor.displayName} updated group settings: ${changes.join(', ')}`,
        metadata: { changes: patch },
      });

      return nextGroup;
    });

    return { group: updated };
  }

  async setGroupArchived(
    actor: User,
    groupId: string,
    isArchived: boolean,
  ): Promise<{ group: Group }> {
    const existing = await this.requireActiveGroupMember(groupId, actor.id);
    if (existing.isArchived === isArchived) {
      return { group: existing };
    }

    const updated = await this.db.transaction(async (repos) => {
      const nextGroup = await repos.groups.setArchived(groupId, isArchived);
      if (!nextGroup) {
        throw new AppHttpException(HttpStatus.NOT_FOUND, 'GROUP_NOT_FOUND', 'Group not found.');
      }

      await repos.activities.append({
        groupId,
        eventType: isArchived ? 'GROUP_ARCHIVED' : 'GROUP_UNARCHIVED',
        actorUserId: actor.id,
        summary: isArchived
          ? `${actor.displayName} archived "${nextGroup.name}"`
          : `${actor.displayName} unarchived "${nextGroup.name}"`,
        metadata: { isArchived },
      });

      return nextGroup;
    });

    return { group: updated };
  }

  async addMember(
    actor: User,
    groupId: string,
    payload: AddGroupMemberPayload,
  ): Promise<{ member: GroupMember; invited: boolean; pendingAcceptance: boolean }> {
    const group = await this.requireActiveGroupMember(groupId, actor.id);
    this.requireWritableGroup(group);

    if (typeof payload.email !== 'string' || !isValidEmail(payload.email)) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'INVALID_EMAIL',
        'Please enter a valid email address.',
      );
    }

    const canonical = canonicalizeEmail(payload.email);

    let customDisplayName: string | undefined;
    if (payload.displayName !== undefined && payload.displayName !== null) {
      if (typeof payload.displayName !== 'string') {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'Please enter a valid display name.',
        );
      }
      const trimmed = payload.displayName.trim();
      if (trimmed.length > 60) {
        throw new AppHttpException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          'Display name can be at most 60 characters.',
        );
      }
      if (trimmed.length > 0) {
        customDisplayName = trimmed;
      }
    }

    let queuedEmail: QueuedInviteEmail | null = null;

    const result = await this.db.transaction(async (repos) => {
      let target = await repos.users.findByEmail(canonical);
      if (target) {
        const existingMembership = await repos.groups.getActiveMembership(groupId, target.id);
        if (existingMembership) {
          if (existingMembership.inviteStatus === 'ACCEPTED') {
            throw new AppHttpException(
              HttpStatus.CONFLICT,
              'MEMBER_ALREADY_IN_GROUP',
              `${canonical} is already an active member of this group.`,
            );
          }
          throw new AppHttpException(
            HttpStatus.CONFLICT,
            'MEMBER_INVITE_ALREADY_PENDING',
            `${canonical} already has a pending invitation to this group.`,
          );
        }
      }

      if (target && target.status === 'ACTIVE') {
        const member = await repos.groups.addMember(groupId, target.id, {
          inviteStatus: 'PENDING',
          invitedBy: actor.id,
        });

        await repos.activities.append({
          groupId,
          eventType: 'MEMBER_ADDED',
          actorUserId: actor.id,
          summary: `${actor.displayName} invited ${target.displayName} (${target.email}) to join the group`,
          metadata: { memberUserId: target.id, status: target.status, inviteStatus: 'PENDING' },
        });

        queuedEmail = {
          to: target.email,
          inviterName: actor.displayName,
          groupName: group.name,
          actionUrl: getWebOrigin(),
          isExistingActiveUser: true,
        };

        return { member, invited: true, pendingAcceptance: true };
      }

      if (!target) {
        target = await repos.users.createInvited({
          email: canonical,
          displayName: customDisplayName ?? deriveDisplayNameFromEmail(canonical),
        });
      }

      const member = await repos.groups.addMember(groupId, target.id, {
        inviteStatus: 'ACCEPTED',
        invitedBy: actor.id,
      });

      await repos.activities.append({
        groupId,
        eventType: 'MEMBER_ADDED',
        actorUserId: actor.id,
        summary: `${actor.displayName} invited ${target.displayName} (${target.email})`,
        metadata: { memberUserId: target.id, status: target.status, inviteStatus: 'ACCEPTED' },
      });

      const invite = await this.authService.issueInviteMagicLink(repos, target.email, groupId);
      queuedEmail = {
        to: target.email,
        inviterName: actor.displayName,
        groupName: group.name,
        actionUrl: invite.actionUrl,
        token: invite.rawToken,
        isExistingActiveUser: false,
      };

      return { member, invited: true, pendingAcceptance: false };
    });

    if (queuedEmail) {
      await this.sendGroupInviteEmail(queuedEmail);
    }

    return result;
  }

  async acceptInvitation(
    actor: User,
    groupId: string,
  ): Promise<{ group: Group; member: GroupMember }> {
    const group = await this.db.repos.groups.findById(groupId);
    if (!group) {
      throw new AppHttpException(HttpStatus.NOT_FOUND, 'GROUP_NOT_FOUND', 'Group not found.');
    }
    this.requireWritableGroup(group);

    return this.db.transaction(async (repos) => {
      const member = await repos.groups.acceptInvitation(groupId, actor.id);
      if (!member) {
        throw new AppHttpException(
          HttpStatus.NOT_FOUND,
          'INVITATION_NOT_FOUND',
          'No pending invitation found for this group.',
        );
      }

      await repos.activities.append({
        groupId,
        eventType: 'MEMBER_INVITE_ACCEPTED',
        actorUserId: actor.id,
        summary: `${actor.displayName} accepted the group invitation`,
        metadata: { userId: actor.id },
      });

      return { group, member };
    });
  }

  async declineInvitation(
    actor: User,
    groupId: string,
  ): Promise<{ declined: true; groupId: string }> {
    const group = await this.db.repos.groups.findById(groupId);
    if (!group) {
      throw new AppHttpException(HttpStatus.NOT_FOUND, 'GROUP_NOT_FOUND', 'Group not found.');
    }

    return this.db.transaction(async (repos) => {
      const declined = await repos.groups.declineInvitation(groupId, actor.id);
      if (!declined) {
        throw new AppHttpException(
          HttpStatus.NOT_FOUND,
          'INVITATION_NOT_FOUND',
          'No pending invitation found for this group.',
        );
      }

      await repos.activities.append({
        groupId,
        eventType: 'MEMBER_INVITE_DECLINED',
        actorUserId: actor.id,
        summary: `${actor.displayName} declined the group invitation`,
        metadata: { userId: actor.id },
      });

      return { declined: true, groupId };
    });
  }

  async resendInvite(
    actor: User,
    groupId: string,
    targetUserId: string,
  ): Promise<{ sent: true; email: string }> {
    const group = await this.requireActiveGroupMember(groupId, actor.id);
    this.requireWritableGroup(group);

    const membership = await this.db.repos.groups.getActiveMembership(groupId, targetUserId);
    if (!membership) {
      throw new AppHttpException(
        HttpStatus.NOT_FOUND,
        'MEMBER_NOT_FOUND',
        'Member not found in this group.',
      );
    }

    if (membership.status !== 'INVITED') {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'USER_ALREADY_ACTIVE',
        `${membership.displayName} has already joined SplitWiser.`,
      );
    }

    const sinceIso = new Date(Date.now() - MAGIC_LINK_RATE_LIMIT_WINDOW_MS).toISOString();
    const recentCount = await this.db.repos.magicLinks.countRecentByEmail(
      membership.email,
      sinceIso,
      'INVITE',
    );
    if (recentCount >= MAGIC_LINK_MAX_PER_WINDOW) {
      throw new RateLimitException(
        'Too many invites sent to this email recently. Please wait 15 minutes and try again.',
      );
    }

    const invite = await this.authService.issueInviteMagicLink(
      this.db.repos,
      membership.email,
      groupId,
    );

    await this.sendGroupInviteEmail({
      to: membership.email,
      inviterName: actor.displayName,
      groupName: group.name,
      actionUrl: invite.actionUrl,
      token: invite.rawToken,
      isExistingActiveUser: false,
    });

    return { sent: true, email: membership.email };
  }

  async removeMember(
    actor: User,
    groupId: string,
    targetUserId: string,
  ): Promise<{ removed: true; userId: string }> {
    const group = await this.requireActiveGroupMember(groupId, actor.id);
    this.requireWritableGroup(group);

    const targetMembership = await this.db.repos.groups.getActiveMembership(
      groupId,
      targetUserId,
    );
    if (!targetMembership) {
      throw new AppHttpException(
        HttpStatus.NOT_FOUND,
        'MEMBER_NOT_FOUND',
        'Member is not currently active in this group.',
      );
    }

    // Any accepted group member can cancel a pending invitation cleanly with zero balance checks
    if (targetMembership.inviteStatus === 'PENDING') {
      await this.db.transaction(async (repos) => {
        await repos.groups.declineInvitation(groupId, targetUserId);
        await repos.activities.append({
          groupId,
          eventType: 'MEMBER_REMOVED',
          actorUserId: actor.id,
          summary: `${actor.displayName} cancelled the invitation for ${targetMembership.displayName}`,
          metadata: { removedUserId: targetUserId, cancelledPendingInvite: true },
        });
      });

      return { removed: true, userId: targetUserId };
    }

    // FR-GRP-04: Enforce zero confirmed net balance across ALL currencies AND zero pending settlements
    const [expenses, settlements] = await Promise.all([
      this.db.repos.expenses.listByGroup(groupId, { includeDeleted: false }),
      this.db.repos.settlements.listByGroup(groupId),
    ]);

    const netByCurrency = computePerCurrencyNetBalances(expenses, settlements);
    const unsettledCurrencies: Array<{ currencyCode: string; netMinor: number }> = [];

    for (const [currencyCode, memberMap] of netByCurrency.entries()) {
      const netMinor = memberMap.get(targetUserId) ?? 0;
      if (netMinor !== 0) {
        unsettledCurrencies.push({ currencyCode, netMinor });
      }
    }
    unsettledCurrencies.sort((a, b) => a.currencyCode.localeCompare(b.currencyCode));

    const pendingSettlementsCount = settlements.filter(
      (s) =>
        s.status === 'PENDING_CONFIRMATION' &&
        (s.fromUserId === targetUserId || s.toUserId === targetUserId),
    ).length;

    if (unsettledCurrencies.length > 0 || pendingSettlementsCount > 0) {
      const parts: string[] = [];
      if (unsettledCurrencies.length > 0) {
        const formattedList = unsettledCurrencies
          .map((c) => formatMinorUnits(Math.abs(c.netMinor), c.currencyCode, { includeCode: true }))
          .join(', ');
        parts.push(`settle remaining balances (${formattedList})`);
      }
      if (pendingSettlementsCount > 0) {
        parts.push(
          `resolve ${pendingSettlementsCount} pending settlement${
            pendingSettlementsCount === 1 ? '' : 's'
          }`,
        );
      }
      const subject =
        actor.id === targetUserId
          ? 'You cannot leave this group yet'
          : `Cannot remove ${targetMembership.displayName} yet`;
      throw new LeaveGroupBlockedException(`${subject}: ${parts.join(' and ')} first.`, {
        unsettledCurrencies,
        pendingSettlementsCount,
      });
    }

    await this.db.transaction(async (repos) => {
      await repos.groups.markMemberLeft(groupId, targetUserId);
      await repos.activities.append({
        groupId,
        eventType: 'MEMBER_REMOVED',
        actorUserId: actor.id,
        summary:
          actor.id === targetUserId
            ? `${targetMembership.displayName} left the group`
            : `${actor.displayName} removed ${targetMembership.displayName} from the group`,
        metadata: { removedUserId: targetUserId, selfLeft: actor.id === targetUserId },
      });
    });

    return { removed: true, userId: targetUserId };
  }

  private validateGroupName(rawName: unknown): string {
    if (typeof rawName !== 'string') {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Group name is required.',
      );
    }
    const trimmed = rawName.trim();
    if (trimmed.length < 1 || trimmed.length > 80) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_ERROR',
        'Group name must be between 1 and 80 characters.',
      );
    }
    return trimmed;
  }

  private validateCurrency(rawCurrency: unknown): string {
    if (typeof rawCurrency !== 'string' || !isSupportedCurrency(rawCurrency)) {
      throw new AppHttpException(
        HttpStatus.BAD_REQUEST,
        'UNSUPPORTED_CURRENCY',
        `Unsupported currency: "${String(rawCurrency ?? '')}".`,
      );
    }
    return rawCurrency.toUpperCase();
  }

  private async sendGroupInviteEmail(input: QueuedInviteEmail): Promise<void> {
    if (input.isExistingActiveUser) {
      await this.emailProvider.sendEmail({
        to: input.to,
        subject: `${input.inviterName} invited you to join "${input.groupName}" on SplitWiser`,
        body: `${input.inviterName} invited you to join "${input.groupName}" on SplitWiser.\n\nSign in to accept or decline the invitation — your payment details stay hidden until you accept.\n\n${input.actionUrl}`,
        actionUrl: input.actionUrl,
      });
      return;
    }

    await this.emailProvider.sendEmail({
      to: input.to,
      subject: `${input.inviterName} added you to "${input.groupName}" on SplitWiser`,
      body: `${input.inviterName} added you to "${input.groupName}" on SplitWiser.\n\nOpen the invite link below to set your password and automatically see all your shared expenses and balances (or register with ${input.to}). This invite link expires in 7 days.\n\n${input.actionUrl}`,
      actionUrl: input.actionUrl,
      token: input.token,
    });
  }
}
