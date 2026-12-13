import type {
  ActivityEventType,
  Expense,
  ExpenseEventType,
  ExpensePayer,
  ExpenseRevision,
  ExpenseSnapshot,
  ExpenseSplit,
  FieldDiff,
  Group,
  GroupActivity,
  GroupInvitation,
  GroupInviteStatus,
  GroupMember,
  PayoutMethod,
  PayoutMethodType,
  Settlement,
  SettlementPaymentMethod,
  SettlementStatus,
  SplitMode,
  User,
} from '@splitwiser/shared';

/**
 * Supported persistence drivers.
 * Switching from SQLite to PostgreSQL requires implementing IDatabaseProvider
 * under `adapters/postgres/` and setting `DB_DRIVER=postgres`.
 */
export type DatabaseDriver = 'sqlite' | 'postgres';

export interface DatabaseConfig {
  driver: DatabaseDriver;
  /** File path for SQLite (or ':memory:' for ephemeral/test databases). */
  sqlitePath: string;
  /** Connection URL for PostgreSQL adapter (when driver === 'postgres'). */
  postgresUrl?: string;
  /** Automatically execute pending migrations on module boot (default: true). */
  autoMigrate?: boolean;
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

export interface UserAuthRecord {
  user: User;
  passwordHash: string | null;
  emailVerifiedAt: string | null;
}

export interface CreateInvitedUserInput {
  id?: string;
  email: string;
  displayName: string;
  passwordHash?: string | null;
  createdAt?: string;
}

export interface CreateActiveUserInput {
  id?: string;
  email: string;
  displayName: string;
  passwordHash?: string | null;
  emailVerifiedAt?: string | null;
  createdAt?: string;
}

export interface IUserRepository {
  findById(id: string): Promise<User | null>;
  /** Lookup by canonicalized (trimmed, lowercased) email per FR-AUTH-02. */
  findByEmail(email: string): Promise<User | null>;
  findByIds(ids: string[]): Promise<User[]>;
  /** Auth-internal lookup including bcrypt passwordHash & emailVerifiedAt (never serialize directly in API responses). */
  findAuthByEmail(email: string): Promise<UserAuthRecord | null>;
  /** Auth-internal lookup by id including bcrypt passwordHash & emailVerifiedAt. */
  findAuthById(id: string): Promise<UserAuthRecord | null>;
  createInvited(input: CreateInvitedUserInput): Promise<User>;
  createActive(input: CreateActiveUserInput): Promise<User>;
  /** Updates passwordHash for a user; returns true if the user existed. */
  setPasswordHash(id: string, passwordHash: string): Promise<boolean>;
  /**
   * Updates passwordHash (and optional displayName) strictly when status === 'INVITED',
   * keeping emailVerifiedAt = null until verification completes.
   * Returns null if the user does not exist or is already ACTIVE.
   */
  setInvitedCredentials(
    id: string,
    input: { passwordHash: string; displayName?: string },
  ): Promise<UserAuthRecord | null>;
  /**
   * Transitions an INVITED user to ACTIVE, updates their displayName, sets emailVerifiedAt,
   * and updates passwordHash when provided (preserving existing passwordHash if omitted).
   * Returns null if the user does not exist or is not currently INVITED.
   */
  activateUser(
    id: string,
    displayName: string,
    options?: { passwordHash?: string | null; verifiedAt?: string },
  ): Promise<User | null>;
  /**
   * Updates passwordHash, sets status = 'ACTIVE', and ensures emailVerifiedAt is populated
   * (`COALESCE(email_verified_at, verifiedAt ?? now)`).
   */
  resetPasswordAndVerify(
    id: string,
    passwordHash: string,
    verifiedAt?: string,
  ): Promise<User | null>;
  updateDisplayName(id: string, displayName: string): Promise<User | null>;
}

// ---------------------------------------------------------------------------
// Magic Links (Single-Use, Hashed Tokens)
// ---------------------------------------------------------------------------

export type MagicLinkPurpose =
  | 'LOGIN'
  | 'INVITE'
  | 'EMAIL_VERIFICATION'
  | 'PASSWORD_RESET';

export interface MagicLinkRecord {
  id: string;
  tokenHash: string;
  email: string;
  purpose: MagicLinkPurpose;
  groupId: string | null;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

export interface CreateMagicLinkInput {
  id?: string;
  /** SHA-256 hex hash of the raw cryptographically random token — never store raw tokens. */
  tokenHash: string;
  email: string;
  purpose: MagicLinkPurpose;
  expiresAt: string;
  groupId?: string | null;
  createdAt?: string;
}

export interface IMagicLinkRepository {
  create(input: CreateMagicLinkInput): Promise<MagicLinkRecord>;
  /** Finds a magic link by SHA-256 hash only if unused and unexpired. */
  findValidByTokenHash(tokenHash: string, nowIso?: string): Promise<MagicLinkRecord | null>;
  /** Finds a magic link regardless of expiry/use (e.g. to render expired-invite recovery UX per FR-AUTH-06). */
  findByTokenHash(tokenHash: string): Promise<MagicLinkRecord | null>;
  /**
   * Atomically marks a magic link as consumed (`used_at = now`).
   * Returns `true` strictly once; concurrent or repeated attempts return `false`.
   */
  consume(tokenHash: string, nowIso?: string): Promise<boolean>;
  /** Counts links issued for a canonical email since `sinceIso` (optionally filtered by purpose) for rate limiting. */
  countRecentByEmail(
    email: string,
    sinceIso: string,
    purpose?: MagicLinkPurpose,
  ): Promise<number>;
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

export interface SessionRecord {
  id: string;
  tokenHash: string;
  userId: string;
  expiresAt: string;
  createdAt: string;
}

export interface CreateSessionInput {
  id?: string;
  /** SHA-256 hex hash of the session token. */
  tokenHash: string;
  userId: string;
  expiresAt: string;
  createdAt?: string;
}

export interface ISessionRepository {
  create(input: CreateSessionInput): Promise<SessionRecord>;
  findValidByTokenHash(tokenHash: string, nowIso?: string): Promise<SessionRecord | null>;
  deleteByTokenHash(tokenHash: string): Promise<boolean>;
  deleteAllForUser(userId: string): Promise<number>;
}

// ---------------------------------------------------------------------------
// Groups & Memberships
// ---------------------------------------------------------------------------

export interface CreateGroupInput {
  id?: string;
  name: string;
  defaultCurrency: string;
  simplifyDebts?: boolean;
  createdBy: string;
  createdAt?: string;
}

export interface UpdateGroupInput {
  name?: string;
  defaultCurrency?: string;
  simplifyDebts?: boolean;
}

export interface ListUserGroupsOptions {
  /** Include archived groups in results (default: true). */
  includeArchived?: boolean;
  /** Return only archived groups (default: false). */
  archivedOnly?: boolean;
}

export interface GetGroupMembersOptions {
  /** Include members with `leftAt !== null` so historical audit names remain intact (default: false). */
  includeDeparted?: boolean;
}

export interface AddGroupMemberOptions {
  joinedAt?: string;
  inviteStatus?: GroupInviteStatus;
  invitedBy?: string | null;
}

export interface IGroupRepository {
  create(input: CreateGroupInput): Promise<Group>;
  findById(id: string): Promise<Group | null>;
  /** Lists groups where `userId` is an active, accepted member (`left_at IS NULL AND invite_status = 'ACCEPTED'`). */
  listForUser(userId: string, options?: ListUserGroupsOptions): Promise<Group[]>;
  update(id: string, patch: UpdateGroupInput): Promise<Group | null>;
  setArchived(id: string, isArchived: boolean): Promise<Group | null>;
  /**
   * Adds a user to a group (or re-activates membership if they previously left).
   * Defaults to `inviteStatus = 'ACCEPTED'` and `invitedBy = null` for backward compatibility.
   */
  addMember(
    groupId: string,
    userId: string,
    optionsOrJoinedAt?: string | AddGroupMemberOptions,
  ): Promise<GroupMember>;
  /**
   * Atomically accepts a pending group invitation (`PENDING -> ACCEPTED`) for `userId`.
   * Returns updated `GroupMember` or `null` if no active pending invitation exists.
   */
  acceptInvitation(
    groupId: string,
    userId: string,
    acceptedAt?: string,
  ): Promise<GroupMember | null>;
  /**
   * Declines a pending group invitation by setting `left_at` where `invite_status = 'PENDING'`.
   * Returns `true` if a pending invitation was declined.
   */
  declineInvitation(
    groupId: string,
    userId: string,
    declinedAt?: string,
  ): Promise<boolean>;
  /** Lists all active pending group invitations for `userId` ordered newest first. */
  listPendingInvitationsForUser(userId: string): Promise<GroupInvitation[]>;
  getMembers(groupId: string, options?: GetGroupMembersOptions): Promise<GroupMember[]>;
  /** Returns non-departed membership (`left_at IS NULL`), including `inviteStatus` (`PENDING` or `ACCEPTED`). */
  getActiveMembership(groupId: string, userId: string): Promise<GroupMember | null>;
  /** Returns `true` strictly when `left_at IS NULL AND invite_status = 'ACCEPTED'`. */
  isActiveMember(groupId: string, userId: string): Promise<boolean>;
  /** Marks an active member as departed by setting `left_at` (FR-GRP-04). */
  markMemberLeft(groupId: string, userId: string, leftAt?: string): Promise<boolean>;
  /**
   * Enforces FR-PAY-04 & consent privacy: returns true strictly if `viewerId` and `targetUserId`
   * are BOTH `ACTIVE` users AND both hold `ACCEPTED`, non-departed (`left_at IS NULL`)
   * memberships in at least one common group.
   */
  usersShareActiveGroup(viewerId: string, targetUserId: string): Promise<boolean>;
}

// ---------------------------------------------------------------------------
// Expenses (with Optimistic Concurrency Control)
// ---------------------------------------------------------------------------

export interface CreateExpenseInput {
  id?: string;
  groupId: string;
  title: string;
  /** Positive 64-bit integer in minor units. */
  totalAmount: number;
  currencyCode: string;
  expenseDate: string;
  notes?: string;
  splitMode: SplitMode;
  createdBy: string;
  payers: ExpensePayer[];
  splits: ExpenseSplit[];
  createdAt?: string;
}

export interface UpdateExpenseWithLockInput {
  id: string;
  expectedVersion: number;
  title: string;
  /** Positive 64-bit integer in minor units. */
  totalAmount: number;
  currencyCode: string;
  expenseDate: string;
  notes: string;
  splitMode: SplitMode;
  payers: ExpensePayer[];
  splits: ExpenseSplit[];
  updatedAt?: string;
}

export interface SetExpenseDeletedWithLockInput {
  id: string;
  expectedVersion: number;
  isDeleted: boolean;
  updatedAt?: string;
}

export type OptimisticExpenseUpdateResult =
  | {
      updated: true;
      expense: Expense;
    }
  | {
      updated: false;
      reason: 'NOT_FOUND' | 'VERSION_CONFLICT' | 'DELETED';
      currentExpense: Expense | null;
    };

export interface IExpenseRepository {
  create(input: CreateExpenseInput): Promise<Expense>;
  findById(id: string): Promise<Expense | null>;
  listByGroup(groupId: string, options?: { includeDeleted?: boolean }): Promise<Expense[]>;
  /**
   * Atomically updates a non-deleted expense if and only if `version === expectedVersion`,
   * incrementing `version` and replacing payers + splits.
   * Returns `{ updated: false, currentExpense }` on version mismatch so API returns `409 Conflict`.
   */
  updateWithOptimisticLock(
    input: UpdateExpenseWithLockInput,
  ): Promise<OptimisticExpenseUpdateResult>;
  /**
   * Atomically soft-deletes or restores an expense if and only if `version === expectedVersion`,
   * incrementing `version`.
   */
  setDeletedWithOptimisticLock(
    input: SetExpenseDeletedWithLockInput,
  ): Promise<OptimisticExpenseUpdateResult>;
}

// ---------------------------------------------------------------------------
// Expense Revisions (Append-Only Audit Log — FR-HIST-01)
// ---------------------------------------------------------------------------

export interface AppendExpenseRevisionInput {
  id?: string;
  expenseId: string;
  revisionNumber: number;
  eventType: ExpenseEventType;
  actorUserId: string;
  timestamp?: string;
  snapshot: ExpenseSnapshot;
  diffs: FieldDiff[];
}

/**
 * Append-only repository: intentionally exposes NO update or delete methods.
 */
export interface IExpenseRevisionRepository {
  append(input: AppendExpenseRevisionInput): Promise<ExpenseRevision>;
  listByExpenseId(expenseId: string): Promise<ExpenseRevision[]>;
}

// ---------------------------------------------------------------------------
// Settlements (Two-Sided Confirmation & Immutability — FR-SET)
// ---------------------------------------------------------------------------

export type TerminalSettlementStatus = 'CONFIRMED' | 'REJECTED' | 'CANCELLED';

export interface CreateSettlementInput {
  id?: string;
  groupId: string;
  fromUserId: string;
  toUserId: string;
  initiatedBy: string;
  /** Positive 64-bit integer in minor units. */
  amount: number;
  currencyCode: string;
  paymentMethod: SettlementPaymentMethod;
  payoutMethodLabel?: string | null;
  note?: string;
  idempotencyKey?: string | null;
  createdAt?: string;
}

export interface TransitionSettlementStatusInput {
  id: string;
  nextStatus: TerminalSettlementStatus;
  resolvedBy: string;
  rejectionNote?: string | null;
  resolvedAt?: string;
}

export type SettlementTransitionResult =
  | {
      transitioned: true;
      settlement: Settlement;
    }
  | {
      transitioned: false;
      currentSettlement: Settlement | null;
    };

export interface ISettlementRepository {
  /**
   * Creates a new settlement in `PENDING_CONFIRMATION` state.
   * Enforces unique `(group_id, idempotency_key)` when `idempotencyKey` is non-null.
   */
  create(input: CreateSettlementInput): Promise<Settlement>;
  findById(id: string): Promise<Settlement | null>;
  findByIdempotencyKey(groupId: string, idempotencyKey: string): Promise<Settlement | null>;
  listByGroup(groupId: string, options?: { status?: SettlementStatus }): Promise<Settlement[]>;
  listPendingForPair(
    groupId: string,
    userAId: string,
    userBId: string,
    currencyCode?: string,
  ): Promise<Settlement[]>;
  /**
   * Atomically transitions a settlement from `PENDING_CONFIRMATION` to a terminal state.
   * Once resolved, settlements are permanently immutable (FR-SET-06).
   */
  transitionStatus(input: TransitionSettlementStatusInput): Promise<SettlementTransitionResult>;
}

// ---------------------------------------------------------------------------
// Payout Methods (FR-PAY)
// ---------------------------------------------------------------------------

export interface CreatePayoutMethodInput {
  id?: string;
  userId: string;
  methodType: PayoutMethodType;
  accountHolderName: string;
  accountIdentifier: string;
  institutionName?: string | null;
  label?: string | null;
  notes?: string | null;
  isPreferred?: boolean;
  createdAt?: string;
}

export interface UpdatePayoutMethodInput {
  methodType?: PayoutMethodType;
  accountHolderName?: string;
  accountIdentifier?: string;
  institutionName?: string | null;
  label?: string | null;
  notes?: string | null;
  isPreferred?: boolean;
}

export interface IPayoutMethodRepository {
  /** Returns a user's payout methods ordered with Preferred first (FR-PAY-05). */
  listByUser(userId: string): Promise<PayoutMethod[]>;
  findById(id: string): Promise<PayoutMethod | null>;
  create(input: CreatePayoutMethodInput): Promise<PayoutMethod>;
  update(id: string, userId: string, patch: UpdatePayoutMethodInput): Promise<PayoutMethod | null>;
  delete(id: string, userId: string): Promise<boolean>;
  /** Atomically clears any previous preferred method for `userId` and marks `id` as preferred. */
  setPreferred(id: string, userId: string): Promise<PayoutMethod | null>;
}

// ---------------------------------------------------------------------------
// Group Activity Feed (FR-HIST-04)
// ---------------------------------------------------------------------------

export interface AppendActivityInput {
  id?: string;
  groupId: string;
  eventType: ActivityEventType;
  actorUserId: string;
  subjectExpenseId?: string | null;
  subjectSettlementId?: string | null;
  summary: string;
  metadata?: Record<string, unknown>;
  createdAt?: string;
}

export interface IActivityRepository {
  append(input: AppendActivityInput): Promise<GroupActivity>;
  listByGroup(groupId: string, options?: { limit?: number }): Promise<GroupActivity[]>;
}

// ---------------------------------------------------------------------------
// Aggregate Repositories, Unit of Work & Database Provider
// ---------------------------------------------------------------------------

export interface IRepositories {
  users: IUserRepository;
  magicLinks: IMagicLinkRepository;
  sessions: ISessionRepository;
  groups: IGroupRepository;
  expenses: IExpenseRepository;
  expenseRevisions: IExpenseRevisionRepository;
  settlements: ISettlementRepository;
  payoutMethods: IPayoutMethodRepository;
  activities: IActivityRepository;
}

export interface IUnitOfWork {
  /**
   * Executes `fn` inside an ACID transaction.
   * Supports nested/re-entrant calls via savepoints; rolls back on any thrown error.
   */
  transaction<T>(fn: (repos: IRepositories) => T | Promise<T>): Promise<T>;
}

export interface IDatabaseProvider extends IUnitOfWork {
  readonly driver: DatabaseDriver;
  readonly repos: IRepositories;
  migrate(): Promise<void>;
  close(): Promise<void>;
  healthCheck(): Promise<boolean>;
}
