export type UserStatus = 'INVITED' | 'ACTIVE';

export type SplitMode = 'EQUAL' | 'EXACT' | 'PERCENTAGE' | 'SHARES';

export type ExpenseEventType = 'CREATED' | 'UPDATED' | 'DELETED' | 'RESTORED';

export type SettlementStatus =
  | 'PENDING_CONFIRMATION'
  | 'CONFIRMED'
  | 'REJECTED'
  | 'CANCELLED';

export type SettlementPaymentMethod = 'CASH' | 'BANK_TRANSFER';

export type PayoutMethodType =
  | 'BANK_IBAN'
  | 'VENMO'
  | 'GCASH'
  | 'EASYPAISA'
  | 'PAYPAL'
  | 'WISE'
  | 'UPI'
  | 'ZELLE'
  | 'OTHER_WALLET';

export const PAYOUT_METHOD_LABELS: Record<PayoutMethodType, string> = {
  BANK_IBAN: 'Bank Account / IBAN',
  VENMO: 'Venmo',
  GCASH: 'GCash',
  EASYPAISA: 'Easypaisa',
  PAYPAL: 'PayPal',
  WISE: 'Wise',
  UPI: 'UPI',
  ZELLE: 'Zelle',
  OTHER_WALLET: 'Other / Local Wallet',
};

export interface User {
  id: string;
  email: string;
  displayName: string;
  status: UserStatus;
  createdAt: string;
  updatedAt: string;
}

export type GroupInviteStatus = 'PENDING' | 'ACCEPTED';

export interface GroupMember {
  groupId: string;
  userId: string;
  email: string;
  displayName: string;
  status: UserStatus;
  inviteStatus: GroupInviteStatus;
  invitedBy: string | null;
  joinedAt: string;
  leftAt: string | null;
}

export interface GroupInvitation {
  groupId: string;
  groupName: string;
  defaultCurrency: string;
  memberCount: number;
  invitedBy: string | null;
  invitedByName: string;
  invitedAt: string;
}

export interface Group {
  id: string;
  name: string;
  defaultCurrency: string;
  simplifyDebts: boolean;
  isArchived: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface GroupSummary extends Group {
  memberCount: number;
  pendingConfirmationsForMe: number;
  pendingTotalCount: number;
  myBalances: Array<{ currencyCode: string; netMinor: number }>;
  hasUnsettledBalances: boolean;
}

export interface ExpensePayer {
  userId: string;
  amountPaid: number; // integer minor units > 0
}

export interface ExpenseSplit {
  userId: string;
  amountOwed: number; // integer minor units >= 0 (persisted computed result)
  inputValue: number | null; // optional raw input: exact minor, percent bps (10000 = 100%), share weight*100
}

export interface Expense {
  id: string;
  groupId: string;
  title: string;
  totalAmount: number; // integer minor units > 0
  currencyCode: string;
  expenseDate: string; // YYYY-MM-DD
  notes: string;
  splitMode: SplitMode;
  version: number;
  isDeleted: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  payers: ExpensePayer[];
  splits: ExpenseSplit[];
}

export interface FieldDiff {
  field: string;
  label: string;
  before: string | null;
  after: string | null;
}

export interface ExpenseSnapshot {
  title: string;
  totalAmount: number;
  currencyCode: string;
  expenseDate: string;
  notes: string;
  splitMode: SplitMode;
  isDeleted: boolean;
  payers: ExpensePayer[];
  splits: ExpenseSplit[];
}

export interface ExpenseRevision {
  id: string;
  expenseId: string;
  revisionNumber: number;
  eventType: ExpenseEventType;
  actorUserId: string;
  actorName?: string;
  timestamp: string;
  snapshot: ExpenseSnapshot;
  diffs: FieldDiff[];
}

export interface Settlement {
  id: string;
  groupId: string;
  fromUserId: string;
  toUserId: string;
  initiatedBy: string;
  amount: number; // integer minor units > 0
  currencyCode: string;
  paymentMethod: SettlementPaymentMethod;
  payoutMethodLabel: string | null;
  note: string;
  status: SettlementStatus;
  rejectionNote: string | null;
  idempotencyKey: string | null;
  createdAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
}

export interface PayoutMethod {
  id: string;
  userId: string;
  methodType: PayoutMethodType;
  accountHolderName: string;
  accountIdentifier: string;
  institutionName: string | null;
  label: string | null;
  notes: string | null;
  isPreferred: boolean;
  createdAt: string;
  updatedAt: string;
}

export type ActivityEventType =
  | 'EXPENSE_CREATED'
  | 'EXPENSE_UPDATED'
  | 'EXPENSE_DELETED'
  | 'EXPENSE_RESTORED'
  | 'SETTLEMENT_REQUESTED'
  | 'SETTLEMENT_CONFIRMED'
  | 'SETTLEMENT_REJECTED'
  | 'SETTLEMENT_CANCELLED'
  | 'MEMBER_ADDED'
  | 'MEMBER_JOINED'
  | 'MEMBER_REMOVED'
  | 'MEMBER_INVITE_ACCEPTED'
  | 'MEMBER_INVITE_DECLINED'
  | 'GROUP_CREATED'
  | 'GROUP_UPDATED'
  | 'GROUP_ARCHIVED'
  | 'GROUP_UNARCHIVED';

export interface GroupActivity {
  id: string;
  groupId: string;
  eventType: ActivityEventType;
  actorUserId: string;
  actorName?: string;
  subjectExpenseId: string | null;
  subjectSettlementId: string | null;
  summary: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface SuggestedTransfer {
  fromUserId: string;
  toUserId: string;
  amount: number; // integer minor units > 0
  currencyCode: string;
}

export interface MemberCurrencyBalance {
  userId: string;
  netMinor: number; // > 0 means owed money (creditor); < 0 means owes money (debtor)
}

export interface CurrencyBalanceBreakdown {
  currencyCode: string;
  memberBalances: MemberCurrencyBalance[];
  simplifiedTransfers: SuggestedTransfer[];
  pairwiseTransfers: SuggestedTransfer[];
  activeTransfers: SuggestedTransfer[]; // respects group.simplifyDebts
  isSettled: boolean;
  /**
   * Non-null when this currency's ledger violates accounting invariants (e.g. non-zero sum
   * or unsafe numbers). Faults are isolated per currency so healthy currencies still load.
   */
  integrityError?: string | null;
}

export interface DevEmailMessage {
  id: string;
  to: string;
  subject: string;
  body: string;
  actionUrl?: string;
  token?: string;
  sentAt: string;
}

export interface ApiErrorPayload {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}
