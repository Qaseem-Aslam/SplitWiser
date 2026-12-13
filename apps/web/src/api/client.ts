import type {
  CurrencyBalanceBreakdown,
  DevEmailMessage,
  Expense,
  ExpensePayer,
  ExpenseRevision,
  Group,
  GroupActivity,
  GroupInvitation,
  GroupMember,
  GroupSummary,
  PayoutMethod,
  PayoutMethodType,
  Settlement,
  SettlementPaymentMethod,
  SplitMode,
  SplitParticipantInput,
  User,
} from '@splitwiser/shared';

export interface VersionConflictDetails {
  currentExpense: Expense;
  lastEditorName: string;
  updatedAt: string;
}

export interface LeaveBlockedDetails {
  unsettledCurrencies: Array<{ currencyCode: string; netMinor: number }>;
  pendingSettlementsCount: number;
}

export interface AuthTokenErrorDetails {
  email?: string;
}

export interface InvitePreviewResponse {
  email: string;
  displayName: string;
  groupName: string | null;
  groupId: string | null;
  alreadyActive: boolean;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface GroupDetailResponse {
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

export interface GroupBalancesResponse {
  simplifyDebts: boolean;
  balances: CurrencyBalanceBreakdown[];
  pendingSettlements: Settlement[];
  serverTime: string;
}

export interface CreateGroupRequest {
  name: string;
  defaultCurrency: string;
  simplifyDebts?: boolean;
  initialMembers?: Array<{ email: string; displayName?: string }>;
}

export interface UpdateGroupRequest {
  name?: string;
  defaultCurrency?: string;
  simplifyDebts?: boolean;
}

export interface ExpenseWriteRequest {
  id?: string;
  title: string;
  totalAmount: number;
  currencyCode: string;
  expenseDate: string;
  notes?: string;
  splitMode: SplitMode;
  payers: ExpensePayer[];
  participants: SplitParticipantInput[];
  expectedVersion?: number;
}

export interface CreateSettlementRequest {
  fromUserId: string;
  toUserId: string;
  amount: number;
  currencyCode: string;
  paymentMethod: SettlementPaymentMethod;
  payoutMethodLabel?: string | null;
  note?: string;
  idempotencyKey?: string;
}

export interface PayoutMethodWriteRequest {
  methodType: PayoutMethodType;
  accountHolderName: string;
  accountIdentifier: string;
  institutionName?: string | null;
  label?: string | null;
  notes?: string | null;
  isPreferred?: boolean;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      ...init,
      headers,
      credentials: 'include',
    });
  } catch {
    throw new ApiClientError(
      0,
      'NETWORK_ERROR',
      'Unable to reach SplitWiser. Check your internet connection and try again.',
    );
  }

  const contentType = response.headers.get('content-type') ?? '';
  const isJson = contentType.includes('application/json');
  const payload: unknown = isJson ? await response.json().catch(() => null) : null;

  if (!response.ok) {
    const errObj =
      payload && typeof payload === 'object' && 'error' in payload
        ? (payload as { error?: { code?: string; message?: string; details?: unknown } }).error
        : undefined;

    throw new ApiClientError(
      response.status,
      errObj?.code ?? `HTTP_${response.status}`,
      errObj?.message ?? `Request failed with status ${response.status}.`,
      errObj?.details,
    );
  }

  return payload as T;
}

export const api = {
  // Auth
  register(body: {
    email: string;
    password: string;
    displayName?: string;
  }): Promise<{ requiresVerification: true; email: string }> {
    return request('/auth/register', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  login(body: { email: string; password: string }): Promise<{ user: User }> {
    return request('/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  verifyEmail(token: string): Promise<{ verified: true; user: User; isNewUser: boolean }> {
    return request('/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token }),
    });
  },

  resendVerification(email: string): Promise<{ sent: true; email: string }> {
    return request('/auth/resend-verification', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  getInvitePreview(token: string): Promise<InvitePreviewResponse> {
    return request(`/auth/invite-preview?token=${encodeURIComponent(token)}`);
  },

  acceptInvite(body: {
    token: string;
    password: string;
    displayName?: string;
  }): Promise<{ user: User; isNewUser: boolean; groupId?: string }> {
    return request('/auth/accept-invite', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  forgotPassword(email: string): Promise<{ sent: true; email: string }> {
    return request('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  resetPassword(token: string, newPassword: string): Promise<{ reset: true; email: string }> {
    return request('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token, newPassword }),
    });
  },

  logout(): Promise<{ loggedOut: true }> {
    return request('/auth/logout', { method: 'POST' });
  },

  getMe(): Promise<{ user: User }> {
    return request('/auth/me');
  },

  updateMe(displayName: string): Promise<{ user: User }> {
    return request('/auth/me', {
      method: 'PATCH',
      body: JSON.stringify({ displayName }),
    });
  },

  // Dev helpers (demo-login + local mail inbox)
  getDevInbox(email?: string): Promise<{ messages: DevEmailMessage[] }> {
    const query = email ? `?email=${encodeURIComponent(email)}` : '';
    return request(`/dev/inbox${query}`);
  },

  clearDevInbox(): Promise<{ cleared: true }> {
    return request('/dev/inbox', { method: 'DELETE' });
  },

  demoLogin(email: string): Promise<{ user: User }> {
    return request('/dev/demo-login', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  // Groups
  listGroups(includeArchived = false): Promise<{
    groups: GroupSummary[];
    invitations: GroupInvitation[];
    serverTime: string;
  }> {
    return request(`/groups?includeArchived=${includeArchived ? 'true' : 'false'}`);
  },

  listInvitations(): Promise<{ invitations: GroupInvitation[]; serverTime: string }> {
    return request('/groups/invitations');
  },

  acceptGroupInvitation(groupId: string): Promise<{ group: Group; member: GroupMember }> {
    return request(`/groups/${encodeURIComponent(groupId)}/invitations/accept`, {
      method: 'POST',
    });
  },

  declineGroupInvitation(groupId: string): Promise<{ declined: true; groupId: string }> {
    return request(`/groups/${encodeURIComponent(groupId)}/invitations/decline`, {
      method: 'POST',
    });
  },

  createGroup(body: CreateGroupRequest): Promise<{
    group: Group;
    members: GroupMember[];
    pendingMembers?: GroupMember[];
  }> {
    return request('/groups', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  getGroupDetail(groupId: string, includeDeleted = false): Promise<GroupDetailResponse> {
    return request(
      `/groups/${encodeURIComponent(groupId)}?includeDeleted=${includeDeleted ? 'true' : 'false'}`,
    );
  },

  updateGroup(groupId: string, body: UpdateGroupRequest): Promise<{ group: Group }> {
    return request(`/groups/${encodeURIComponent(groupId)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },

  archiveGroup(groupId: string): Promise<{ group: Group }> {
    return request(`/groups/${encodeURIComponent(groupId)}/archive`, { method: 'POST' });
  },

  unarchiveGroup(groupId: string): Promise<{ group: Group }> {
    return request(`/groups/${encodeURIComponent(groupId)}/unarchive`, { method: 'POST' });
  },

  addGroupMember(
    groupId: string,
    body: { email: string; displayName?: string },
  ): Promise<{ member: GroupMember; invited: boolean; pendingAcceptance?: boolean }> {
    return request(`/groups/${encodeURIComponent(groupId)}/members`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  resendMemberInvite(groupId: string, userId: string): Promise<{ sent: true; email: string }> {
    return request(
      `/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(userId)}/resend-invite`,
      { method: 'POST' },
    );
  },

  removeGroupMember(
    groupId: string,
    userId: string,
  ): Promise<{ removed: true; userId: string }> {
    return request(
      `/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(userId)}`,
      { method: 'DELETE' },
    );
  },

  // Expenses
  createExpense(groupId: string, body: ExpenseWriteRequest): Promise<{ expense: Expense }> {
    return request(`/groups/${encodeURIComponent(groupId)}/expenses`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  getExpenseDetail(
    groupId: string,
    expenseId: string,
  ): Promise<{ expense: Expense; revisions: ExpenseRevision[] }> {
    return request(
      `/groups/${encodeURIComponent(groupId)}/expenses/${encodeURIComponent(expenseId)}`,
    );
  },

  updateExpense(
    groupId: string,
    expenseId: string,
    body: ExpenseWriteRequest & { expectedVersion: number },
  ): Promise<{ expense: Expense; revision: ExpenseRevision }> {
    return request(
      `/groups/${encodeURIComponent(groupId)}/expenses/${encodeURIComponent(expenseId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      },
    );
  },

  deleteExpense(
    groupId: string,
    expenseId: string,
    expectedVersion: number,
  ): Promise<{ expense: Expense; revision: ExpenseRevision }> {
    return request(
      `/groups/${encodeURIComponent(groupId)}/expenses/${encodeURIComponent(expenseId)}`,
      {
        method: 'DELETE',
        body: JSON.stringify({ expectedVersion }),
      },
    );
  },

  restoreExpense(
    groupId: string,
    expenseId: string,
    expectedVersion: number,
  ): Promise<{ expense: Expense; revision: ExpenseRevision }> {
    return request(
      `/groups/${encodeURIComponent(groupId)}/expenses/${encodeURIComponent(expenseId)}/restore`,
      {
        method: 'POST',
        body: JSON.stringify({ expectedVersion }),
      },
    );
  },

  // Balances
  getGroupBalances(groupId: string): Promise<GroupBalancesResponse> {
    return request(`/groups/${encodeURIComponent(groupId)}/balances`);
  },

  // Settlements
  createSettlement(
    groupId: string,
    body: CreateSettlementRequest,
  ): Promise<{ settlement: Settlement; duplicatePendingWarning: boolean }> {
    return request(`/groups/${encodeURIComponent(groupId)}/settlements`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  confirmSettlement(groupId: string, settlementId: string): Promise<{ settlement: Settlement }> {
    return request(
      `/groups/${encodeURIComponent(groupId)}/settlements/${encodeURIComponent(settlementId)}/confirm`,
      { method: 'POST' },
    );
  },

  rejectSettlement(
    groupId: string,
    settlementId: string,
    rejectionNote?: string,
  ): Promise<{ settlement: Settlement }> {
    return request(
      `/groups/${encodeURIComponent(groupId)}/settlements/${encodeURIComponent(settlementId)}/reject`,
      {
        method: 'POST',
        body: JSON.stringify({ rejectionNote }),
      },
    );
  },

  cancelSettlement(groupId: string, settlementId: string): Promise<{ settlement: Settlement }> {
    return request(
      `/groups/${encodeURIComponent(groupId)}/settlements/${encodeURIComponent(settlementId)}/cancel`,
      { method: 'POST' },
    );
  },

  // Payout Methods
  listMyPayoutMethods(): Promise<{ payoutMethods: PayoutMethod[] }> {
    return request('/payout-methods');
  },

  createPayoutMethod(body: PayoutMethodWriteRequest): Promise<{ payoutMethod: PayoutMethod }> {
    return request('/payout-methods', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  updatePayoutMethod(
    id: string,
    body: Partial<PayoutMethodWriteRequest>,
  ): Promise<{ payoutMethod: PayoutMethod }> {
    return request(`/payout-methods/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },

  deletePayoutMethod(id: string): Promise<{ deleted: true; id: string }> {
    return request(`/payout-methods/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  getPeerPayoutMethods(targetUserId: string): Promise<{
    user: { id: string; displayName: string; status: User['status'] };
    payoutMethods: PayoutMethod[];
  }> {
    return request(`/users/${encodeURIComponent(targetUserId)}/payout-methods`);
  },
};
