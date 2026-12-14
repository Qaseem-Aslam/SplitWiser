import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  CURATED_CURRENCIES,
  formatMinorUnits,
  type Expense,
  type GroupMember,
  type Settlement,
} from '@splitwiser/shared';
import {
  Activity,
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowRight,
  Banknote,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  GitMerge,
  HelpCircle,
  Landmark,
  Mail,
  Plus,
  Receipt,
  RefreshCw,
  Scale,
  Settings,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  api,
  ApiClientError,
  type GroupDetailResponse,
  type LeaveBlockedDetails,
} from '../api/client.js';
import {
  formatDateTime,
  formatRelativeUpdated,
  formatShortDate,
  formatSplitModeLabel,
  getInitials,
  getMemberColor,
} from '../utils/format.js';
import type { SettlePreset } from './SettleUpModal.js';

export type GroupTab = 'expenses' | 'balances' | 'activity' | 'members';

interface GroupWorkspaceProps {
  detail: GroupDetailResponse;
  currentUserId: string;
  selectedExpenseId: string | null;
  includeDeleted: boolean;
  onToggleIncludeDeleted: (next: boolean) => void;
  refreshing: boolean;
  lastSyncedAtMs: number;
  devInboxAvailable?: boolean;
  onRefresh: () => Promise<void>;
  onSelectExpense: (expenseId: string) => void;
  onOpenAddExpense: () => void;
  onOpenSettleUp: (preset?: SettlePreset) => void;
  onOpenPeerPayouts: (userId: string, displayName: string) => void;
  onGroupMutated: (options?: { removedSelf?: boolean }) => Promise<void>;
  onNotify: (message: string, tone?: 'default' | 'success' | 'error') => void;
}

export function GroupWorkspace({
  detail,
  currentUserId,
  selectedExpenseId,
  includeDeleted,
  onToggleIncludeDeleted,
  refreshing,
  lastSyncedAtMs,
  devInboxAvailable = false,
  onRefresh,
  onSelectExpense,
  onOpenAddExpense,
  onOpenSettleUp,
  onOpenPeerPayouts,
  onGroupMutated,
  onNotify,
}: GroupWorkspaceProps) {
  const {
    group,
    members,
    pendingMembers = [],
    departedMembers,
    balances,
    expenses,
    settlements,
    activities,
  } = detail;

  const [activeTab, setActiveTab] = useState<GroupTab>('expenses');
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Settlement inline actions
  const [settlementBusyId, setSettlementBusyId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectionNote, setRejectionNote] = useState('');

  // Balances tab: expandable "How is this calculated?" per currency
  const [expandedMathCurrencies, setExpandedMathCurrencies] = useState<Record<string, boolean>>({});
  const [togglingSimplify, setTogglingSimplify] = useState(false);

  // Members & Settings state
  const [addEmail, setAddEmail] = useState('');
  const [addName, setAddName] = useState('');
  const [addingMember, setAddingMember] = useState(false);
  const [addMemberError, setAddMemberError] = useState<string | null>(null);
  const [memberActionBusyId, setMemberActionBusyId] = useState<string | null>(null);
  const [leaveBlockedError, setLeaveBlockedError] = useState<{
    message: string;
    details?: LeaveBlockedDetails;
  } | null>(null);

  // Settings form state
  const [settingsName, setSettingsName] = useState(group.name);
  const [settingsCurrency, setSettingsCurrency] = useState(group.defaultCurrency);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);
  const [archiving, setArchiving] = useState(false);

  useEffect(() => {
    setSettingsName(group.name);
    setSettingsCurrency(group.defaultCurrency);
    setSettingsError(null);
    setLeaveBlockedError(null);
    setArchiveConfirmOpen(false);
  }, [group.id, group.name, group.defaultCurrency]);

  // Live "Updated Xm ago" ticker
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const allMembers = useMemo(
    () => [...members, ...pendingMembers, ...departedMembers],
    [members, pendingMembers, departedMembers],
  );

  const memberName = (userId: string) => {
    const m = allMembers.find((x) => x.userId === userId);
    if (!m) return 'Former member';
    return m.userId === currentUserId ? 'You' : m.displayName;
  };

  const memberFullName = (userId: string) => {
    const m = allMembers.find((x) => x.userId === userId);
    if (!m) return 'Former member';
    return m.displayName;
  };

  // Current user's isolated per-currency net balances (excluding corrupted currencies)
  const myCurrencyBalances = useMemo(() => {
    const list: Array<{ currencyCode: string; netMinor: number }> = [];
    for (const b of balances) {
      if (b.integrityError) continue;
      const me = b.memberBalances.find((mb) => mb.userId === currentUserId);
      if (me && me.netMinor !== 0) {
        list.push({ currencyCode: b.currencyCode, netMinor: me.netMinor });
      }
    }
    return list;
  }, [balances, currentUserId]);

  const corruptedCurrencies = useMemo(
    () => balances.filter((b) => Boolean(b.integrityError)),
    [balances],
  );

  const pendingSettlements = useMemo(
    () => settlements.filter((s) => s.status === 'PENDING_CONFIRMATION'),
    [settlements],
  );

  const recentResolvedSettlements = useMemo(
    () => settlements.filter((s) => s.status !== 'PENDING_CONFIRMATION').slice(0, 8),
    [settlements],
  );

  const hasUnsettled = useMemo(
    () => balances.some((b) => !b.isSettled) || pendingSettlements.length > 0,
    [balances, pendingSettlements],
  );

  const handleConfirmSettlement = async (s: Settlement) => {
    setSettlementBusyId(s.id);
    try {
      await api.confirmSettlement(group.id, s.id);
      onNotify(
        `Confirmed ${formatMinorUnits(s.amount, s.currencyCode)} settlement`,
        'success',
      );
      await onGroupMutated();
    } catch (err) {
      onNotify(
        err instanceof ApiClientError ? err.message : 'Could not confirm settlement.',
        'error',
      );
    } finally {
      setSettlementBusyId(null);
    }
  };

  const handleRejectSettlement = async (s: Settlement) => {
    setSettlementBusyId(s.id);
    try {
      await api.rejectSettlement(group.id, s.id, rejectionNote.trim() || undefined);
      setRejectingId(null);
      setRejectionNote('');
      onNotify('Settlement rejected — balances unchanged');
      await onGroupMutated();
    } catch (err) {
      onNotify(
        err instanceof ApiClientError ? err.message : 'Could not reject settlement.',
        'error',
      );
    } finally {
      setSettlementBusyId(null);
    }
  };

  const handleCancelSettlement = async (s: Settlement) => {
    setSettlementBusyId(s.id);
    try {
      await api.cancelSettlement(group.id, s.id);
      onNotify('Pending settlement cancelled');
      await onGroupMutated();
    } catch (err) {
      onNotify(
        err instanceof ApiClientError ? err.message : 'Could not cancel settlement.',
        'error',
      );
    } finally {
      setSettlementBusyId(null);
    }
  };

  const handleToggleSimplifyDebts = async () => {
    if (group.isArchived) return;
    setTogglingSimplify(true);
    try {
      await api.updateGroup(group.id, { simplifyDebts: !group.simplifyDebts });
      onNotify(
        !group.simplifyDebts
          ? 'Simplify Debts turned on — showing the fewest repayments'
          : 'Simplify Debts turned off — showing who owes whom directly',
        'success',
      );
      await onGroupMutated();
    } catch (err) {
      onNotify(
        err instanceof ApiClientError ? err.message : 'Unable to update Simplify Debts.',
        'error',
      );
    } finally {
      setTogglingSimplify(false);
    }
  };

  const handleAddMember = async (e: FormEvent) => {
    e.preventDefault();
    if (!addEmail.trim()) return;
    setAddingMember(true);
    setAddMemberError(null);
    try {
      const res = await api.addGroupMember(group.id, {
        email: addEmail.trim(),
        ...(addName.trim() ? { displayName: addName.trim() } : {}),
      });
      setAddEmail('');
      setAddName('');
      onNotify(
        res.pendingAcceptance
          ? `Invitation sent to ${res.member.email} — they'll join once they accept`
          : res.invited
            ? `Invited ${res.member.email} — sign-up invite sent`
            : `Added ${res.member.displayName} to ${group.name}`,
        'success',
      );
      await onGroupMutated();
    } catch (err) {
      setAddMemberError(
        err instanceof ApiClientError ? err.message : 'Unable to add member.',
      );
    } finally {
      setAddingMember(false);
    }
  };

  const handleResendInvite = async (member: GroupMember) => {
    setMemberActionBusyId(member.userId);
    try {
      await api.resendMemberInvite(group.id, member.userId);
      onNotify(`Fresh invite link sent to ${member.email}`, 'success');
    } catch (err) {
      onNotify(
        err instanceof ApiClientError ? err.message : 'Could not resend invite.',
        'error',
      );
    } finally {
      setMemberActionBusyId(null);
    }
  };

  const handleCancelPendingInvite = async (member: GroupMember) => {
    setMemberActionBusyId(member.userId);
    setLeaveBlockedError(null);
    try {
      await api.removeGroupMember(group.id, member.userId);
      onNotify(`Cancelled invitation for ${member.displayName}`);
      await onGroupMutated();
    } catch (err) {
      onNotify(
        err instanceof ApiClientError ? err.message : 'Unable to cancel invitation.',
        'error',
      );
    } finally {
      setMemberActionBusyId(null);
    }
  };

  const handleRemoveOrLeave = async (member: GroupMember) => {
    setMemberActionBusyId(member.userId);
    setLeaveBlockedError(null);
    try {
      await api.removeGroupMember(group.id, member.userId);
      const isSelf = member.userId === currentUserId;
      onNotify(
        isSelf ? `You left "${group.name}"` : `Removed ${member.displayName} from "${group.name}"`,
        'success',
      );
      await onGroupMutated({ removedSelf: isSelf });
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'LEAVE_BLOCKED') {
        setLeaveBlockedError({
          message: err.message,
          details: err.details as LeaveBlockedDetails | undefined,
        });
      } else {
        onNotify(
          err instanceof ApiClientError ? err.message : 'Unable to remove member.',
          'error',
        );
      }
    } finally {
      setMemberActionBusyId(null);
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setSettingsError(null);
    try {
      await api.updateGroup(group.id, {
        name: settingsName.trim(),
        defaultCurrency: settingsCurrency,
      });
      onNotify('Group settings saved', 'success');
      await onGroupMutated();
    } catch (err) {
      setSettingsError(
        err instanceof ApiClientError ? err.message : 'Unable to update group settings.',
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const handleArchiveToggle = async () => {
    setArchiving(true);
    try {
      if (group.isArchived) {
        await api.unarchiveGroup(group.id);
        onNotify(`Unarchived "${group.name}"`, 'success');
      } else {
        await api.archiveGroup(group.id);
        onNotify(`Archived "${group.name}" — view only`);
      }
      setArchiveConfirmOpen(false);
      await onGroupMutated();
    } catch (err) {
      onNotify(
        err instanceof ApiClientError ? err.message : 'Unable to update archive status.',
        'error',
      );
    } finally {
      setArchiving(false);
    }
  };

  const computeMyExpenseNet = (expense: Expense): number => {
    const paid = expense.payers.find((p) => p.userId === currentUserId)?.amountPaid ?? 0;
    const owed = expense.splits.find((s) => s.userId === currentUserId)?.amountOwed ?? 0;
    return paid - owed;
  };

  const isInvolvedInExpense = (expense: Expense): boolean =>
    expense.payers.some((p) => p.userId === currentUserId) ||
    expense.splits.some((s) => s.userId === currentUserId);

  return (
    <div className="max-w-[920px] w-full mx-auto px-3 sm:px-6 py-4 sm:py-5 space-y-4">
      {/* Top Group Summary Panel (Flat 1px Hairline Border, Zero Drop Shadow) */}
      <section className="panel p-3.5 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-[20px] sm:text-[22px] font-semibold text-[var(--text)] tracking-[-0.02em] leading-tight break-words max-w-full">
                {group.name}
              </h1>
              <span className="pill pill-neutral tabular">{group.defaultCurrency}</span>
              {group.isArchived && <span className="pill pill-neutral">Archived · View only</span>}
              {group.isArchived && hasUnsettled && (
                <span className="pill pill-warning">Has unsettled balances</span>
              )}
            </div>

            <div className="mt-1.5 flex items-center gap-3 text-[12px] text-[var(--text-muted)] flex-wrap">
              <span className="inline-flex items-center gap-1 tabular">
                <Users className="w-3.5 h-3.5" />
                {members.length} active member{members.length === 1 ? '' : 's'}
              </span>
              <span className="inline-flex items-center gap-1 tabular">
                <Clock className="w-3.5 h-3.5" />
                {formatRelativeUpdated(lastSyncedAtMs, nowMs)}
              </span>
              <button
                type="button"
                disabled={refreshing}
                onClick={() => void onRefresh()}
                className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline font-medium cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
              </button>
            </div>
          </div>

          <div className="flex flex-col sm:items-end gap-2 shrink-0">
            {!group.isArchived && (
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => onOpenSettleUp()}
                  className="btn btn-secondary flex-1 sm:flex-none"
                >
                  <Scale className="w-4 h-4" />
                  <span>Settle Up</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenAddExpense}
                  className="btn btn-primary flex-1 sm:flex-none"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Expense</span>
                </button>
              </div>
            )}

            <button
              type="button"
              role="switch"
              aria-checked={group.simplifyDebts}
              disabled={group.isArchived || togglingSimplify}
              onClick={() => void handleToggleSimplifyDebts()}
              title={
                group.isArchived
                  ? 'Unarchive group to change debt simplification'
                  : group.simplifyDebts
                    ? 'Showing the fewest repayments per currency — click to see who owes whom directly'
                    : 'Showing who owes whom directly — click to turn on Simplify Debts'
              }
              className={`simplify-toggle w-full sm:w-auto ${group.simplifyDebts ? 'is-on' : ''}`}
            >
              <span className="inline-flex items-center gap-1.5">
                <GitMerge className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {togglingSimplify
                    ? 'Updating simplified debts…'
                    : group.simplifyDebts
                      ? 'Simplified debts enabled'
                      : 'Simplified debts off'}
                </span>
              </span>
              <span aria-hidden="true" className="simplify-switch">
                <span className="simplify-switch-thumb" />
              </span>
            </button>
          </div>
        </div>

        {/* Isolated Per-Currency Net Position Strip (Zero FX Conversion) */}
        <div className="mt-4 pt-4 border-t border-[var(--border)] flex items-center gap-2 flex-wrap">
          <span className="text-[12px] font-medium text-[var(--text-muted)] mr-1">Your net balance:</span>
          {myCurrencyBalances.length === 0 && corruptedCurrencies.length === 0 ? (
            <span className="pill pill-settled">
              <Check className="w-3.5 h-3.5" />
              All settled up
            </span>
          ) : (
            <>
              {myCurrencyBalances.map((cb) => (
                <span
                  key={cb.currencyCode}
                  className={`pill tabular ${cb.netMinor > 0 ? 'pill-owed' : 'pill-owe'}`}
                >
                  {cb.netMinor > 0 ? 'You are owed ' : 'You owe '}
                  <strong className="font-semibold">
                    {formatMinorUnits(Math.abs(cb.netMinor), cb.currencyCode)}
                  </strong>
                </span>
              ))}
              {corruptedCurrencies.map((b) => (
                <button
                  key={b.currencyCode}
                  type="button"
                  onClick={() => setActiveTab('balances')}
                  title={b.integrityError ?? undefined}
                  className="pill pill-danger cursor-pointer"
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>{b.currencyCode} balance issue</span>
                </button>
              ))}
            </>
          )}
        </div>
      </section>

      {/* Pinned Pending Confirmations Banner (FR-SET-03) */}
      {pendingSettlements.length > 0 && (
        <section aria-label="Pending settlement confirmations" className="notice-warning p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-[var(--status-warning-icon)] shrink-0" />
              <h2 className="text-[14px] font-semibold text-[var(--status-warning-text)]">
                Pending settlement confirmation{pendingSettlements.length === 1 ? '' : 's'} (
                {pendingSettlements.length})
              </h2>
            </div>
            <span className="text-[12px] text-[var(--status-warning-fg)]">
              Balances update once the other person confirms
            </span>
          </div>

          <div className="space-y-2.5">
            {pendingSettlements.map((s) => {
              const isInitiator = s.initiatedBy === currentUserId;
              const isCounterparty =
                (s.fromUserId === currentUserId || s.toUserId === currentUserId) && !isInitiator;
              const isBusy = settlementBusyId === s.id;
              const isRejecting = rejectingId === s.id;
              const counterpartyId =
                s.initiatedBy === s.fromUserId ? s.toUserId : s.fromUserId;

              return (
                <div
                  key={s.id}
                  className="bg-[var(--surface)] border border-[var(--status-warning-border)] rounded-[8px] p-3.5 space-y-2.5"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[14px] font-semibold text-[var(--text)] tabular">
                          {formatMinorUnits(s.amount, s.currencyCode)}
                        </span>
                        <span className="text-[13px] text-[var(--text-secondary)]">
                          {memberName(s.fromUserId)} → {memberName(s.toUserId)}
                        </span>
                        <span className="pill pill-neutral">
                          {s.paymentMethod === 'BANK_TRANSFER' ? (
                            <Building2 className="w-3 h-3" />
                          ) : (
                            <Banknote className="w-3 h-3" />
                          )}
                          {s.paymentMethod === 'BANK_TRANSFER'
                            ? s.payoutMethodLabel || 'Bank Transfer'
                            : 'Cash'}
                        </span>
                      </div>

                      <div className="text-[12px] text-[var(--text-muted)] mt-1 break-words">
                        Recorded by {memberName(s.initiatedBy)} on {formatDateTime(s.createdAt)}
                        {s.note ? ` · "${s.note}"` : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 flex-wrap max-w-full">
                      {isCounterparty && !group.isArchived && (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleConfirmSettlement(s)}
                            className="btn btn-confirm btn-sm"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>{isBusy ? 'Confirming...' : 'Confirm'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setRejectingId(isRejecting ? null : s.id);
                              setRejectionNote('');
                            }}
                            className="btn btn-danger-outline btn-sm"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>
                        </>
                      )}

                      {isInitiator && !group.isArchived && (
                        <>
                          <span className="pill pill-warning max-w-full overflow-hidden">
                            <span className="truncate">
                              Awaiting {memberFullName(counterpartyId)}
                            </span>
                          </span>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleCancelSettlement(s)}
                            className="btn btn-secondary btn-sm"
                          >
                            {isBusy ? 'Cancelling...' : 'Cancel'}
                          </button>
                        </>
                      )}

                      {!isInitiator && !isCounterparty && (
                        <span className="pill pill-warning max-w-full overflow-hidden">
                          <span className="truncate">
                            Awaiting {memberFullName(counterpartyId)}
                          </span>
                        </span>
                      )}
                    </div>
                  </div>

                  {isRejecting && (
                    <div className="pt-2.5 border-t border-[var(--border)] flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <input
                        type="text"
                        maxLength={250}
                        value={rejectionNote}
                        onChange={(e) => setRejectionNote(e.target.value)}
                        placeholder="Optional note (e.g., transfer hasn't arrived yet)"
                        className="field-input flex-1"
                        autoFocus
                      />
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleRejectSettlement(s)}
                          className="btn btn-danger-outline btn-sm font-semibold"
                        >
                          {isBusy ? 'Rejecting...' : 'Confirm rejection'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRejectingId(null);
                            setRejectionNote('');
                          }}
                          className="btn btn-ghost btn-sm"
                        >
                          Close
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Main Tabbed Workbench Panel */}
      <section className="panel overflow-hidden">
        <div className="px-2 sm:px-5 pt-1 bg-[var(--surface)]">
          <div className="tab-bar" role="tablist" aria-label="Group sections">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'expenses'}
              onClick={() => setActiveTab('expenses')}
              className={`tab-btn ${activeTab === 'expenses' ? 'is-active' : ''}`}
            >
              <Receipt className="w-4 h-4 hidden sm:block shrink-0" />
              <span className="truncate">Expenses</span>
              <span className="text-[11px] sm:text-[12px] text-[var(--text-muted)] tabular shrink-0">
                ({expenses.length})
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'balances'}
              onClick={() => setActiveTab('balances')}
              className={`tab-btn ${activeTab === 'balances' ? 'is-active' : ''}`}
            >
              <Scale className="w-4 h-4 hidden sm:block shrink-0" />
              <span className="truncate">Balances</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'activity'}
              onClick={() => setActiveTab('activity')}
              className={`tab-btn ${activeTab === 'activity' ? 'is-active' : ''}`}
            >
              <Activity className="w-4 h-4 hidden sm:block shrink-0" />
              <span className="truncate">Activity</span>
              <span className="text-[11px] sm:text-[12px] text-[var(--text-muted)] tabular shrink-0">
                ({activities.length})
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'members'}
              onClick={() => setActiveTab('members')}
              className={`tab-btn ${activeTab === 'members' ? 'is-active' : ''}`}
            >
              <Settings className="w-4 h-4 hidden sm:block shrink-0" />
              <span className="truncate">
                Members<span className="hidden sm:inline"> &amp; Settings</span>
              </span>
            </button>
          </div>
        </div>

        {/* TAB 1: EXPENSES */}
        {activeTab === 'expenses' && (
          <div>
            <div className="px-3.5 sm:px-5 py-2.5 bg-[var(--surface-subtle)] border-b border-[var(--border)] flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[12px] text-[var(--text-muted)]">
                Select any expense to inspect shares and full edit history
              </span>
              <label className="inline-flex items-center gap-2 text-[12px] text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeDeleted}
                  onChange={(e) => onToggleIncludeDeleted(e.target.checked)}
                  className="w-3.5 h-3.5 accent-[var(--accent)]"
                />
                <span>Show deleted expenses</span>
              </label>
            </div>

            {expenses.length === 0 ? (
              <div className="px-6 py-14 text-center">
                <div className="w-10 h-10 rounded-[8px] bg-[var(--neutral-bg)] border border-[var(--neutral-border)] text-[var(--text-muted)] mx-auto flex items-center justify-center mb-3">
                  <Receipt className="w-5 h-5" />
                </div>
                <p className="text-[14px] font-medium text-[var(--text)]">No expenses yet</p>
                <p className="text-[13px] text-[var(--text-muted)] mt-1 max-w-xs mx-auto">
                  Add your first shared expense in {group.defaultCurrency} or any other currency.
                </p>
                {!group.isArchived && (
                  <button
                    type="button"
                    onClick={onOpenAddExpense}
                    className="btn btn-primary mt-4"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add first expense</span>
                  </button>
                )}
              </div>
            ) : (
              <div>
                {expenses.map((expense) => {
                  const isSelected = selectedExpenseId === expense.id;
                  const myNet = computeMyExpenseNet(expense);
                  const involved = isInvolvedInExpense(expense);
                  const payerLabel =
                    expense.payers.length === 1
                      ? `Paid by ${memberName(expense.payers[0]!.userId)}`
                      : `Paid by ${expense.payers.length} people`;

                  return (
                    <button
                      key={expense.id}
                      type="button"
                      onClick={() => onSelectExpense(expense.id)}
                      className={`expense-row ${isSelected ? 'is-selected' : ''}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className={`text-[14px] font-semibold leading-snug break-words max-w-full ${
                                expense.isDeleted
                                  ? 'line-through text-[var(--text-muted)]'
                                  : 'text-[var(--text)]'
                              }`}
                            >
                              {expense.title}
                            </span>
                            {expense.isDeleted && (
                              <span className="pill pill-neutral">Deleted</span>
                            )}
                            {!expense.isDeleted && expense.version > 1 && (
                              <span className="pill pill-neutral">Edited</span>
                            )}
                          </div>

                          <div className="mt-1 flex items-center gap-2 text-[12px] text-[var(--text-muted)] flex-wrap tabular">
                            <span>{formatShortDate(expense.expenseDate)}</span>
                            <span>·</span>
                            <span>{payerLabel}</span>
                            <span>·</span>
                            <span>
                              {formatSplitModeLabel(expense.splitMode)} ({expense.splits.length})
                            </span>
                          </div>
                        </div>

                        <div className="text-right shrink-0 tabular">
                          <div className="text-[14px] font-semibold text-[var(--text)]">
                            {formatMinorUnits(expense.totalAmount, expense.currencyCode)}
                          </div>
                          <div className="text-[12px] mt-0.5 font-medium">
                            {expense.isDeleted ? (
                              <span className="text-[var(--text-muted)]">Excluded</span>
                            ) : !involved ? (
                              <span className="text-[var(--text-muted)]">Not involved</span>
                            ) : myNet > 0 ? (
                              <span className="text-[var(--fin-credit-fg)]">
                                You lent {formatMinorUnits(myNet, expense.currencyCode)}
                              </span>
                            ) : myNet < 0 ? (
                              <span className="text-[var(--fin-debt-fg)]">
                                You borrowed {formatMinorUnits(Math.abs(myNet), expense.currencyCode)}
                              </span>
                            ) : (
                              <span className="text-[var(--text-muted)]">Settled</span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Signature 4px Paid-vs-Owed Proportion Strip */}
                      <div className="mt-2.5 flex items-center gap-2.5">
                        <div className="proportion-strip flex-1" aria-hidden="true">
                          {expense.splits.map((sp) => {
                            const pct =
                              expense.totalAmount > 0
                                ? (sp.amountOwed / expense.totalAmount) * 100
                                : 0;
                            if (pct <= 0) return null;
                            return (
                              <div
                                key={sp.userId}
                                className="proportion-seg"
                                style={{
                                  width: `${pct}%`,
                                  backgroundColor: getMemberColor(sp.userId, allMembers),
                                  opacity: expense.isDeleted ? 0.35 : 1,
                                }}
                              />
                            );
                          })}
                        </div>
                        <span className="text-[12px] text-[var(--text-muted)] tabular shrink-0">
                          {expense.currencyCode}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: BALANCES */}
        {activeTab === 'balances' && (
          <div className="p-3.5 sm:p-5 space-y-5">
            {balances.length === 0 ? (
              <div className="py-10 text-center">
                <p className="text-[14px] font-medium text-[var(--text)]">No balances to display</p>
                <p className="text-[13px] text-[var(--text-muted)] mt-1">
                  Add an expense to see per-currency balances and suggested settlements.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {balances.map((breakdown) => {
                  const hasIntegrityError = Boolean(breakdown.integrityError);
                  const mathExpanded = Boolean(expandedMathCurrencies[breakdown.currencyCode]);
                  return (
                    <div
                      key={breakdown.currencyCode}
                      className="rounded-[10px] border border-[var(--border)] bg-[var(--surface)] overflow-hidden"
                    >
                      <div className="px-3 sm:px-4 py-3 bg-[var(--surface-subtle)] border-b border-[var(--border)] flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[14px] font-semibold text-[var(--text)] tabular">
                            {breakdown.currencyCode} balances
                          </span>
                          {hasIntegrityError ? (
                            <span className="pill pill-danger">
                              <AlertTriangle className="w-3 h-3" />
                              Balance issue
                            </span>
                          ) : breakdown.isSettled ? (
                            <span className="pill pill-settled">
                              <Check className="w-3 h-3" />
                              Settled
                            </span>
                          ) : (
                            <span className="pill pill-neutral">
                              {breakdown.activeTransfers.length} transfer
                              {breakdown.activeTransfers.length === 1 ? '' : 's'}
                            </span>
                          )}
                        </div>

                        {!hasIntegrityError && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedMathCurrencies((prev) => ({
                                ...prev,
                                [breakdown.currencyCode]: !prev[breakdown.currencyCode],
                              }))
                            }
                            className="btn btn-ghost btn-sm text-[var(--accent)]"
                          >
                            <HelpCircle className="w-3.5 h-3.5 shrink-0" />
                            <span>How is this calculated?</span>
                            {mathExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                            )}
                          </button>
                        )}
                      </div>

                      {hasIntegrityError ? (
                        <div className="p-4">
                          <div className="notice-danger p-4 flex items-start gap-2.5" role="alert">
                            <AlertTriangle className="w-4 h-4 text-[var(--status-danger-fg)] shrink-0 mt-0.5" />
                            <div className="space-y-1 text-[13px]">
                              <div className="font-semibold text-[var(--status-danger-text)]">
                                Couldn&apos;t calculate {breakdown.currencyCode} balances
                              </div>
                              <p className="text-[12px] text-[var(--status-danger-text)] leading-relaxed">
                                {breakdown.integrityError}
                              </p>
                              <p className="text-[12px] text-[var(--status-danger-text)] leading-relaxed">
                                Other currencies in this group still work normally. Check your recent{' '}
                                {breakdown.currencyCode} expenses to fix the mismatch.
                              </p>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <>
                          {/* Member Net Positions */}
                          <div className="p-4 border-b border-[var(--border)]">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              {breakdown.memberBalances.map((mb) => (
                                <div
                                  key={mb.userId}
                                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)]"
                                >
                                  <span className="flex items-center gap-2 min-w-0">
                                    <span
                                      className="w-2.5 h-2.5 rounded-full shrink-0"
                                      style={{
                                        backgroundColor: getMemberColor(mb.userId, allMembers),
                                      }}
                                    />
                                    <span className="text-[13px] font-medium text-[var(--text)] truncate">
                                      {memberName(mb.userId)}
                                    </span>
                                  </span>

                                  {mb.netMinor > 0 ? (
                                    <span className="text-[13px] font-semibold text-[var(--fin-credit-fg)] tabular shrink-0">
                                      Owed {formatMinorUnits(mb.netMinor, breakdown.currencyCode)}
                                    </span>
                                  ) : mb.netMinor < 0 ? (
                                    <span className="text-[13px] font-semibold text-[var(--fin-debt-fg)] tabular shrink-0">
                                      Owes {formatMinorUnits(Math.abs(mb.netMinor), breakdown.currencyCode)}
                                    </span>
                                  ) : (
                                    <span className="text-[12px] text-[var(--text-muted)] shrink-0">Settled</span>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>

                          {/* Suggested / Active Transfers */}
                          <div className="divide-y divide-[var(--border)]">
                            {breakdown.activeTransfers.length === 0 ? (
                              <div className="px-4 py-4 text-[13px] text-[var(--settled-fg)] flex items-center gap-2">
                                <Check className="w-4 h-4 text-[var(--settled-icon)]" />
                                <span>Everyone is settled up in {breakdown.currencyCode}.</span>
                              </div>
                            ) : (
                              breakdown.activeTransfers.map((tr, idx) => {
                                const involvesMe =
                                  tr.fromUserId === currentUserId || tr.toUserId === currentUserId;
                                return (
                                  <div
                                    key={`${tr.fromUserId}-${tr.toUserId}-${idx}`}
                                    className="px-3 sm:px-4 py-3 flex items-center justify-between gap-3 flex-wrap"
                                  >
                                    <div className="flex items-center gap-2 text-[13px] min-w-0 flex-wrap">
                                      <span className="font-semibold text-[var(--text)] break-words max-w-full">
                                        {memberName(tr.fromUserId)}
                                      </span>
                                      <ArrowRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                                      <span className="font-semibold text-[var(--text)] break-words max-w-full">
                                        {memberName(tr.toUserId)}
                                      </span>
                                      <span className="pill pill-neutral tabular font-semibold text-[var(--text)]">
                                        {formatMinorUnits(tr.amount, tr.currencyCode)}
                                      </span>
                                    </div>

                                    {involvesMe && !group.isArchived && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onOpenSettleUp({
                                            fromUserId: tr.fromUserId,
                                            toUserId: tr.toUserId,
                                            currencyCode: tr.currencyCode,
                                            amountMinor: tr.amount,
                                          })
                                        }
                                        className="btn btn-primary btn-sm"
                                      >
                                        <span>Settle</span>
                                      </button>
                                    )}
                                  </div>
                                );
                              })
                            )}
                          </div>

                          {/* Expandable "How is this calculated?" Breakdown (FR-BAL-05) */}
                          {mathExpanded && (() => {
                            const paidByUser = new Map<string, number>();
                            const shareByUser = new Map<string, number>();
                            const repaymentsByUser = new Map<string, number>();

                            for (const e of expenses) {
                              if (e.isDeleted || e.currencyCode !== breakdown.currencyCode) continue;
                              for (const p of e.payers) {
                                paidByUser.set(
                                  p.userId,
                                  (paidByUser.get(p.userId) ?? 0) + p.amountPaid,
                                );
                              }
                              for (const sp of e.splits) {
                                shareByUser.set(
                                  sp.userId,
                                  (shareByUser.get(sp.userId) ?? 0) + sp.amountOwed,
                                );
                              }
                            }

                            for (const s of settlements) {
                              if (
                                s.status !== 'CONFIRMED' ||
                                s.currencyCode !== breakdown.currencyCode
                              ) {
                                continue;
                              }
                              repaymentsByUser.set(
                                s.fromUserId,
                                (repaymentsByUser.get(s.fromUserId) ?? 0) + s.amount,
                              );
                              repaymentsByUser.set(
                                s.toUserId,
                                (repaymentsByUser.get(s.toUserId) ?? 0) - s.amount,
                              );
                            }

                            const mathRows = breakdown.memberBalances.map((mb) => {
                              const paidMinor = paidByUser.get(mb.userId) ?? 0;
                              const shareMinor = shareByUser.get(mb.userId) ?? 0;
                              const repaymentsMinor = repaymentsByUser.get(mb.userId) ?? 0;
                              const netMinor = paidMinor - shareMinor + repaymentsMinor;
                              return {
                                userId: mb.userId,
                                paidMinor,
                                shareMinor,
                                repaymentsMinor,
                                netMinor,
                              };
                            });

                            const totalPaidMinor = mathRows.reduce((sum, r) => sum + r.paidMinor, 0);
                            const totalShareMinor = mathRows.reduce((sum, r) => sum + r.shareMinor, 0);
                            const totalRepaymentsMinor = mathRows.reduce(
                              (sum, r) => sum + r.repaymentsMinor,
                              0,
                            );
                            const totalNetMinor = mathRows.reduce((sum, r) => sum + r.netMinor, 0);

                            return (
                              <div className="px-3.5 sm:px-4 py-3.5 bg-[var(--surface-subtle)] border-t border-[var(--border)] space-y-3 text-[12px] text-[var(--text-secondary)]">
                                <p className="leading-relaxed">
                                  Each person’s {breakdown.currencyCode} balance is what they paid minus their share, adjusted for confirmed repayments. Pending repayments aren’t counted until confirmed, and each currency stays separate (never converted).
                                </p>

                                {/* Per-Person Exact Integer Math Table */}
                                <div className="overflow-x-auto border border-[var(--border)] rounded-[8px] bg-[var(--surface)]">
                                  <table className="w-full border-collapse text-[12px]">
                                    <thead>
                                      <tr className="bg-[var(--surface-subtle)] border-b border-[var(--border)] text-[var(--text-muted)]">
                                        <th scope="col" className="text-left font-medium px-2.5 py-1.5 whitespace-nowrap">
                                          Member
                                        </th>
                                        <th scope="col" className="text-right font-medium px-2 py-1.5 whitespace-nowrap">
                                          Paid
                                        </th>
                                        <th scope="col" className="text-right font-medium px-2 py-1.5 whitespace-nowrap">
                                          Share
                                        </th>
                                        <th scope="col" className="text-right font-medium px-2 py-1.5 whitespace-nowrap">
                                          Repayments
                                        </th>
                                        <th scope="col" className="text-right font-medium px-2.5 py-1.5 whitespace-nowrap">
                                          Net
                                        </th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-[var(--border)]">
                                      {mathRows.map((row) => (
                                        <tr key={row.userId}>
                                          <td className="px-2.5 py-1.5 font-medium text-[var(--text)] whitespace-nowrap">
                                            <span className="inline-flex items-center gap-1.5">
                                              <span
                                                className="w-2 h-2 rounded-full shrink-0"
                                                style={{
                                                  backgroundColor: getMemberColor(
                                                    row.userId,
                                                    allMembers,
                                                  ),
                                                }}
                                                aria-hidden="true"
                                              />
                                              <span>{memberName(row.userId)}</span>
                                            </span>
                                          </td>
                                          <td className="px-2 py-1.5 text-right tabular whitespace-nowrap text-[var(--text-secondary)]">
                                            {formatMinorUnits(row.paidMinor, breakdown.currencyCode)}
                                          </td>
                                          <td className="px-2 py-1.5 text-right tabular whitespace-nowrap text-[var(--text-secondary)]">
                                            {formatMinorUnits(row.shareMinor, breakdown.currencyCode)}
                                          </td>
                                          <td
                                            className={`px-2 py-1.5 text-right tabular whitespace-nowrap ${
                                              row.repaymentsMinor === 0
                                                ? 'text-[var(--text-muted)]'
                                                : 'text-[var(--text-secondary)]'
                                            }`}
                                          >
                                            {row.repaymentsMinor === 0
                                              ? '—'
                                              : formatMinorUnits(
                                                  row.repaymentsMinor,
                                                  breakdown.currencyCode,
                                                  { signed: true },
                                                )}
                                          </td>
                                          <td
                                            className={`px-2.5 py-1.5 text-right tabular font-semibold whitespace-nowrap ${
                                              row.netMinor > 0
                                                ? 'text-[var(--fin-credit-fg)]'
                                                : row.netMinor < 0
                                                  ? 'text-[var(--fin-debt-fg)]'
                                                  : 'text-[var(--text-muted)]'
                                            }`}
                                          >
                                            {row.netMinor === 0
                                              ? formatMinorUnits(0, breakdown.currencyCode)
                                              : formatMinorUnits(
                                                  row.netMinor,
                                                  breakdown.currencyCode,
                                                  { signed: true },
                                                )}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                    <tfoot>
                                      <tr className="bg-[var(--surface-subtle)] border-t border-[var(--border)] font-semibold text-[var(--text)]">
                                        <td className="px-2.5 py-1.5 whitespace-nowrap">
                                          Total
                                        </td>
                                        <td className="px-2 py-1.5 text-right tabular whitespace-nowrap">
                                          {formatMinorUnits(totalPaidMinor, breakdown.currencyCode)}
                                        </td>
                                        <td className="px-2 py-1.5 text-right tabular whitespace-nowrap">
                                          {formatMinorUnits(totalShareMinor, breakdown.currencyCode)}
                                        </td>
                                        <td className="px-2 py-1.5 text-right tabular whitespace-nowrap text-[var(--text-muted)]">
                                          {totalRepaymentsMinor === 0
                                            ? formatMinorUnits(0, breakdown.currencyCode)
                                            : formatMinorUnits(
                                                totalRepaymentsMinor,
                                                breakdown.currencyCode,
                                                { signed: true },
                                              )}
                                        </td>
                                        <td className="px-2.5 py-1.5 text-right tabular whitespace-nowrap text-[var(--text-muted)]">
                                          {totalNetMinor === 0
                                            ? formatMinorUnits(0, breakdown.currencyCode)
                                            : formatMinorUnits(
                                                totalNetMinor,
                                                breakdown.currencyCode,
                                                { signed: true },
                                              )}
                                        </td>
                                      </tr>
                                    </tfoot>
                                  </table>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                  <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-3">
                                    <div className="font-semibold text-[var(--text)] mb-1.5">
                                      Simplified transfers ({breakdown.simplifiedTransfers.length})
                                      {group.simplifyDebts && ' · Active'}
                                    </div>
                                    {breakdown.simplifiedTransfers.length === 0 ? (
                                      <p className="text-[var(--text-muted)]">No transfers needed.</p>
                                    ) : (
                                      <ul className="space-y-1 tabular">
                                        {breakdown.simplifiedTransfers.map((t, i) => (
                                          <li key={i}>
                                            {memberName(t.fromUserId)} pays {memberName(t.toUserId)}{' '}
                                            <strong>{formatMinorUnits(t.amount, t.currencyCode)}</strong>
                                          </li>
                                        ))}
                                      </ul>
                                    )}
                                  </div>

                                  <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface)] p-3">
                                    <div className="font-semibold text-[var(--text)] mb-1.5">
                                      Direct person-to-person balances ({breakdown.pairwiseTransfers.length})
                                      {!group.simplifyDebts && ' · Active'}
                                    </div>
                                    {breakdown.pairwiseTransfers.length === 0 ? (
                                      <p className="text-[var(--text-muted)]">No direct balances owed.</p>
                                    ) : (
                                      <ul className="space-y-1 tabular">
                                        {breakdown.pairwiseTransfers.map((t, i) => (
                                          <li key={i}>
                                            {memberName(t.fromUserId)} owes {memberName(t.toUserId)}{' '}
                                            <strong>{formatMinorUnits(t.amount, t.currencyCode)}</strong>
                                          </li>
                                        ))}
                                      </ul>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })()}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Recent Confirmed / Resolved Settlements */}
            {recentResolvedSettlements.length > 0 && (
              <div className="pt-2">
                <h3 className="text-[13px] font-semibold text-[var(--text)] mb-2">
                  Recent settlement history
                </h3>
                <div className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-[8px] overflow-hidden bg-[var(--surface)]">
                  {recentResolvedSettlements.map((s) => (
                    <div
                      key={s.id}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3 flex-wrap text-[12px]"
                    >
                      <div className="min-w-0">
                        <span className="font-medium text-[var(--text)]">
                          {memberName(s.fromUserId)} → {memberName(s.toUserId)}
                        </span>{' '}
                        <span className="font-semibold text-[var(--text)] tabular">
                          {formatMinorUnits(s.amount, s.currencyCode)}
                        </span>
                        <span className="text-[var(--text-muted)]">
                          {' '}
                          · {s.paymentMethod === 'BANK_TRANSFER' ? 'Bank Transfer' : 'Cash'}
                        </span>
                        {s.rejectionNote && (
                          <div className="text-[var(--status-danger-fg)] mt-0.5 break-words">
                            Note: &quot;{s.rejectionNote}&quot;
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`pill ${
                            s.status === 'CONFIRMED'
                              ? 'pill-settled'
                              : s.status === 'REJECTED'
                                ? 'pill-danger'
                                : 'pill-neutral'
                          }`}
                        >
                          {s.status === 'CONFIRMED' && <Check className="w-3 h-3" />}
                          {s.status === 'CONFIRMED'
                            ? 'Confirmed'
                            : s.status === 'REJECTED'
                              ? 'Rejected'
                              : 'Cancelled'}
                        </span>
                        <span className="text-[var(--text-muted)] tabular">
                          {formatDateTime(s.resolvedAt ?? s.createdAt)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: ACTIVITY (FR-HIST-04) */}
        {activeTab === 'activity' && (
          <div className="divide-y divide-[var(--border)]">
            {activities.length === 0 ? (
              <div className="px-6 py-12 text-center text-[13px] text-[var(--text-muted)]">
                No activity recorded in this group yet.
              </div>
            ) : (
              activities.map((item) => {
                const clickable = Boolean(item.subjectExpenseId);
                return (
                  <div
                    key={item.id}
                    onClick={() => {
                      if (item.subjectExpenseId) {
                        onSelectExpense(item.subjectExpenseId);
                      }
                    }}
                    role={clickable ? 'button' : undefined}
                    tabIndex={clickable ? 0 : undefined}
                    onKeyDown={(e) => {
                      if (clickable && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault();
                        if (item.subjectExpenseId) onSelectExpense(item.subjectExpenseId);
                      }
                    }}
                    className={`px-3.5 sm:px-5 py-3.5 flex items-start justify-between gap-3 ${
                      clickable
                        ? 'hover:bg-[var(--surface-subtle)] cursor-pointer transition-colors'
                        : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] text-[var(--text)] leading-snug break-words">
                        {item.summary}
                      </p>
                      <div className="mt-1 flex items-center gap-2 text-[12px] text-[var(--text-muted)] tabular">
                        <span>{formatDateTime(item.createdAt)}</span>
                        {clickable && (
                          <span className="text-[var(--accent)] font-medium inline-flex items-center gap-1">
                            <Eye className="w-3 h-3" />
                            View history
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* TAB 4: MEMBERS & SETTINGS */}
        {activeTab === 'members' && (
          <div className="p-3.5 sm:p-5 space-y-6">
            {/* Leave / Remove Guardrail Error Banner (FR-GRP-04) */}
            {leaveBlockedError && (
              <div className="notice-danger p-4 space-y-2" role="alert">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-[var(--status-danger-fg)] shrink-0 mt-0.5" />
                  <div className="text-[13px]">
                    <div className="font-semibold text-[var(--status-danger-text)]">
                      Cannot remove member with unsettled balances
                    </div>
                    <p className="mt-0.5">{leaveBlockedError.message}</p>
                    {leaveBlockedError.details && (
                      <div className="mt-2 flex flex-wrap gap-1.5 tabular">
                        {leaveBlockedError.details.unsettledCurrencies.map((c) => (
                          <span
                            key={c.currencyCode}
                            className={`pill ${
                              c.netMinor > 0
                                ? 'pill-owed'
                                : c.netMinor < 0
                                  ? 'pill-owe'
                                  : 'pill-neutral'
                            }`}
                          >
                            {c.currencyCode}:{' '}
                            {formatMinorUnits(c.netMinor, c.currencyCode, { signed: true })}
                          </span>
                        ))}
                        {leaveBlockedError.details.pendingSettlementsCount > 0 && (
                          <span className="pill pill-warning">
                            {leaveBlockedError.details.pendingSettlementsCount} pending settlement
                            {leaveBlockedError.details.pendingSettlementsCount === 1 ? '' : 's'}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Add Member by Email */}
            {!group.isArchived && (
              <div>
                <h3 className="text-[14px] font-semibold text-[var(--text)] mb-2">
                  Add member by email
                </h3>
                <form
                  onSubmit={handleAddMember}
                  className="grid grid-cols-1 sm:grid-cols-[1fr_180px_auto] gap-2"
                >
                  <input
                    type="email"
                    required
                    value={addEmail}
                    onChange={(e) => setAddEmail(e.target.value)}
                    placeholder="friend@example.com"
                    className="field-input"
                    aria-label="Member email"
                  />
                  <input
                    type="text"
                    maxLength={60}
                    value={addName}
                    onChange={(e) => setAddName(e.target.value)}
                    placeholder="Display name (optional)"
                    className="field-input"
                    aria-label="Member display name"
                  />
                  <button type="submit" disabled={addingMember} className="btn btn-primary">
                    <UserPlus className="w-4 h-4" />
                    <span>{addingMember ? 'Adding...' : 'Add member'}</span>
                  </button>
                </form>
                {!devInboxAvailable && (
                  <p className="text-[12px] text-[var(--text-muted)] mt-1.5 leading-relaxed">
                    Note: Real email delivery isn&apos;t enabled in this hosted preview — existing users will still see invitations in-app, and you can test new-user email invite links locally with{' '}
                    <code className="mono px-1 py-0.5 rounded-[4px] bg-[var(--surface-subtle)] border border-[var(--border)] text-[var(--text-secondary)]">
                      npm run dev
                    </code>
                    .
                  </p>
                )}
                {addMemberError && (
                  <div className="notice-danger px-3 py-2 text-[12px] mt-2" role="alert">
                    {addMemberError}
                  </div>
                )}
              </div>
            )}

            {/* Active Members Roster */}
            <div>
              <h3 className="text-[14px] font-semibold text-[var(--text)] mb-2.5">
                Active members ({members.length})
              </h3>
              <div className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-[8px] overflow-hidden bg-[var(--surface)]">
                {members.map((m) => {
                  const isMe = m.userId === currentUserId;
                  const isBusy = memberActionBusyId === m.userId;
                  return (
                    <div
                      key={m.userId}
                      className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className="w-8 h-8 rounded-full text-[var(--text-inverse)] text-[12px] font-semibold flex items-center justify-center shrink-0"
                          style={{ backgroundColor: getMemberColor(m.userId, allMembers) }}
                        >
                          {getInitials(m.displayName)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[13px] font-semibold text-[var(--text)] truncate max-w-full">
                              {m.displayName}
                              {isMe ? ' (You)' : ''}
                            </span>
                            <span
                              className={`pill ${
                                m.status === 'ACTIVE' ? 'pill-neutral' : 'pill-warning'
                              }`}
                            >
                              {m.status === 'ACTIVE' ? 'Active' : 'Invited'}
                            </span>
                          </div>
                          <div className="text-[12px] text-[var(--text-muted)] truncate max-w-full">
                            {m.email}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                        {m.status === 'INVITED' && !group.isArchived && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleResendInvite(m)}
                            className="btn btn-secondary btn-sm"
                          >
                            <Mail className="w-3.5 h-3.5" />
                            <span>Resend invite</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenPeerPayouts(m.userId, m.displayName)}
                          className="btn btn-secondary btn-sm"
                        >
                          <Landmark className="w-3.5 h-3.5" />
                          <span>Payment details</span>
                        </button>
                        {!group.isArchived && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleRemoveOrLeave(m)}
                            className="btn btn-danger-outline btn-sm"
                          >
                            <UserMinus className="w-3.5 h-3.5" />
                            <span>{isMe ? 'Leave' : 'Remove'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Pending Group Invitations (Awaiting Acceptance) */}
            {pendingMembers.length > 0 && (
              <div>
                <h3 className="text-[14px] font-semibold text-[var(--text)]">
                  Pending group invitations ({pendingMembers.length})
                </h3>
                <p className="text-[12px] text-[var(--text-muted)] mt-0.5 mb-2.5">
                  Their payment details stay hidden, and they can&apos;t be added to expenses or settlements until they accept.
                </p>
                <div className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-[8px] overflow-hidden bg-[var(--surface)]">
                  {pendingMembers.map((m) => {
                    const isBusy = memberActionBusyId === m.userId;
                    return (
                      <div
                        key={m.userId}
                        className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className="w-8 h-8 rounded-full text-[var(--text-inverse)] text-[12px] font-semibold flex items-center justify-center shrink-0"
                            style={{ backgroundColor: getMemberColor(m.userId, allMembers) }}
                          >
                            {getInitials(m.displayName)}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[13px] font-semibold text-[var(--text)] truncate max-w-full">
                                {m.displayName}
                              </span>
                              <span className="pill pill-warning">Pending invite</span>
                            </div>
                            <div className="text-[12px] text-[var(--text-muted)] truncate max-w-full">
                              {m.email}
                            </div>
                          </div>
                        </div>

                        {!group.isArchived && (
                          <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleCancelPendingInvite(m)}
                              className="btn btn-secondary btn-sm"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>{isBusy ? 'Cancelling...' : 'Cancel invite'}</span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Group Settings Form */}
            <div className="pt-4 border-t border-[var(--border)]">
              <h3 className="text-[14px] font-semibold text-[var(--text)] mb-3">
                Group settings
              </h3>

              <form
                onSubmit={handleSaveSettings}
                className="grid grid-cols-1 sm:grid-cols-[1fr_200px_auto] gap-3 items-end"
              >
                <div>
                  <label
                    htmlFor="settings-group-name"
                    className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1"
                  >
                    Group name
                  </label>
                  <input
                    id="settings-group-name"
                    type="text"
                    required
                    maxLength={80}
                    disabled={group.isArchived}
                    value={settingsName}
                    onChange={(e) => setSettingsName(e.target.value)}
                    className="field-input disabled:bg-[var(--surface-subtle)]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="settings-default-currency"
                    className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1"
                  >
                    Default currency
                  </label>
                  <select
                    id="settings-default-currency"
                    disabled={group.isArchived}
                    value={settingsCurrency}
                    onChange={(e) => setSettingsCurrency(e.target.value)}
                    className="field-select disabled:bg-[var(--surface-subtle)]"
                  >
                    {CURATED_CURRENCIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code} — {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="submit"
                  disabled={
                    group.isArchived ||
                    savingSettings ||
                    (settingsName.trim() === group.name &&
                      settingsCurrency === group.defaultCurrency)
                  }
                  className="btn btn-primary"
                >
                  {savingSettings ? 'Saving...' : 'Save settings'}
                </button>
              </form>
              {settingsError && (
                <div className="notice-danger px-3 py-2 text-[12px] mt-2" role="alert">
                  {settingsError}
                </div>
              )}
            </div>

            {/* Archive / Unarchive Section (FR-GRP-05) */}
            <div className="pt-4 border-t border-[var(--border)]">
              <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-[13px] font-semibold text-[var(--text)]">
                    {group.isArchived ? 'Unarchive this group' : 'Archive this group'}
                  </div>
                  <p className="text-[12px] text-[var(--text-muted)] mt-0.5">
                    {group.isArchived
                      ? 'Reopen this group so members can add expenses and record settlements again.'
                      : 'Archived groups are locked from new edits while keeping all past expenses and balances visible.'}
                  </p>
                </div>

                {group.isArchived ? (
                  <button
                    type="button"
                    disabled={archiving}
                    onClick={() => void handleArchiveToggle()}
                    className="btn btn-primary shrink-0"
                  >
                    <ArchiveRestore className="w-4 h-4" />
                    <span>{archiving ? 'Unarchiving...' : 'Unarchive group'}</span>
                  </button>
                ) : !archiveConfirmOpen ? (
                  <button
                    type="button"
                    onClick={() => setArchiveConfirmOpen(true)}
                    className="btn btn-danger-outline shrink-0"
                  >
                    <Archive className="w-4 h-4" />
                    <span>Archive group</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={archiving}
                      onClick={() => void handleArchiveToggle()}
                      className="btn btn-danger-outline btn-sm font-semibold"
                    >
                      {archiving ? 'Archiving...' : 'Confirm archive'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setArchiveConfirmOpen(false)}
                      className="btn btn-ghost btn-sm"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>

              {archiveConfirmOpen && hasUnsettled && !group.isArchived && (
                <div className="notice-warning p-3 text-[12px] mt-2.5 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-[var(--status-warning-icon)] shrink-0 mt-0.5" />
                  <span>
                    <strong>Unsettled balances remain:</strong> This group still has open balances or pending settlements. Archiving will lock it from edits until you unarchive it.
                  </span>
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
