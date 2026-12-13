import { formatMinorUnits, type GroupSummary, type User } from '@splitwiser/shared';
import {
  Plus,
  Landmark,
  Inbox,
  LogOut,
  Archive,
  Menu,
  X,
  Users,
  Wallet,
} from 'lucide-react';
import { getInitials } from '../utils/format.js';

export type ActiveNavSection = 'group' | 'profile';

interface NavRailProps {
  user: User;
  groups: GroupSummary[];
  invitationCount: number;
  onFocusInvitations: () => void;
  showArchived: boolean;
  onToggleShowArchived: () => void;
  activeSection: ActiveNavSection;
  selectedGroupId: string | null;
  onSelectGroup: (groupId: string) => void;
  onSelectProfile: () => void;
  onOpenCreateGroup: () => void;
  onOpenDevInbox: () => void;
  devInboxAvailable?: boolean;
  devInboxCount: number;
  onSignOut: () => void;
  mobileDrawerOpen: boolean;
  onSetMobileDrawerOpen: (open: boolean) => void;
  onQuickAddExpense: () => void;
  canQuickAddExpense: boolean;
}

export function NavRail({
  user,
  groups,
  invitationCount,
  onFocusInvitations,
  showArchived,
  onToggleShowArchived,
  activeSection,
  selectedGroupId,
  onSelectGroup,
  onSelectProfile,
  onOpenCreateGroup,
  onOpenDevInbox,
  devInboxAvailable = false,
  devInboxCount,
  onSignOut,
  mobileDrawerOpen,
  onSetMobileDrawerOpen,
  onQuickAddExpense,
  canQuickAddExpense,
}: NavRailProps) {
  const activeGroups = groups.filter((g) => !g.isArchived);
  const archivedGroups = groups.filter((g) => g.isArchived);
  const currentGroup = groups.find((g) => g.id === selectedGroupId) ?? null;

  const renderGroupItem = (group: GroupSummary) => {
    const isSelected = activeSection === 'group' && selectedGroupId === group.id;
    const primaryBalance = group.myBalances[0];
    const extraCurrencies = Math.max(0, group.myBalances.length - 1);

    return (
      <button
        key={group.id}
        type="button"
        onClick={() => {
          onSelectGroup(group.id);
          onSetMobileDrawerOpen(false);
        }}
        className={`rail-item ${isSelected ? 'is-active' : ''}`}
      >
        <div className="min-w-0 flex-1 pr-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[13px] font-medium truncate text-[var(--rail-text)]">
              {group.name}
            </span>
            {group.pendingConfirmationsForMe > 0 && (
              <span
                className="w-2 h-2 rounded-full bg-[var(--rail-pending)] shrink-0"
                title={`${group.pendingConfirmationsForMe} settlement awaiting your confirmation`}
                aria-label={`${group.pendingConfirmationsForMe} pending confirmation`}
              />
            )}
          </div>
          <div className="flex items-center gap-1.5 mt-0.5 text-[12px] tabular flex-wrap">
            {group.isArchived ? (
              <>
                <span className="text-[var(--rail-muted)]">Archived</span>
                {group.hasUnsettledBalances && (
                  <span className="text-[var(--rail-warning)] font-medium">· Has unsettled balances</span>
                )}
              </>
            ) : primaryBalance ? (
              <span
                className={
                  primaryBalance.netMinor > 0
                    ? 'text-[var(--rail-owed)]'
                    : 'text-[var(--rail-owe)]'
                }
              >
                {primaryBalance.netMinor > 0 ? 'Owed ' : 'Owe '}
                {formatMinorUnits(Math.abs(primaryBalance.netMinor), primaryBalance.currencyCode)}
                {extraCurrencies > 0 ? ` +${extraCurrencies}` : ''}
              </span>
            ) : (
              <span className="text-[var(--rail-muted)]">Settled</span>
            )}
          </div>
        </div>
        <span className="text-[12px] text-[var(--rail-muted)] tabular shrink-0">
          {group.defaultCurrency}
        </span>
      </button>
    );
  };

  return (
    <>
      {/* Mobile Top Bar (< 1024px) */}
      <header className="mobile-topbar">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => onSetMobileDrawerOpen(true)}
            className="w-11 h-11 -ml-1.5 rounded-[8px] flex items-center justify-center text-[var(--rail-text)] hover:bg-[var(--rail-active)] cursor-pointer shrink-0"
            aria-label="Open groups navigation"
          >
            <Menu className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-[var(--text-inverse)] truncate leading-tight">
              {activeSection === 'profile'
                ? 'Payment Details & Profile'
                : currentGroup?.name ?? 'SplitWiser'}
            </div>
            <div className="text-[12px] text-[var(--rail-muted)] truncate leading-tight">
              {activeSection === 'profile'
                ? user.email
                : currentGroup
                  ? `${currentGroup.memberCount} members · ${currentGroup.defaultCurrency}`
                  : 'Group Expenses'}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenCreateGroup}
          className="min-h-[44px] px-3 rounded-[8px] bg-[var(--rail-active)] border border-[var(--rail-border-strong)] text-[12px] font-medium text-[var(--rail-text)] inline-flex items-center gap-1 cursor-pointer shrink-0"
        >
          <Plus className="w-3.5 h-3.5 shrink-0" />
          <span>Group</span>
        </button>
      </header>

      {/* Mobile Drawer Backdrop */}
      {mobileDrawerOpen && (
        <div
          className="fixed inset-0 bg-[var(--scrim-strong)] z-[52] lg:hidden"
          onClick={() => onSetMobileDrawerOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Left Slate-Navy Navigation Rail */}
      <aside
        aria-label="Primary navigation"
        className={`nav-rail ${mobileDrawerOpen ? 'is-open' : ''}`}
      >
        {/* Brand Header */}
        <div className="px-4 py-4 border-b border-[var(--rail-border)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/icon.svg" alt="" className="w-7 h-7 rounded-[6px] shrink-0" />
            <div className="min-w-0">
              <div className="text-[15px] font-semibold text-[var(--text-inverse)] tracking-tight leading-tight">
                SplitWiser
              </div>
              <div className="text-[12px] text-[var(--rail-muted)] leading-tight">
                Group Expenses
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onSetMobileDrawerOpen(false)}
            className="lg:hidden w-11 h-11 rounded-[8px] flex items-center justify-center text-[var(--rail-muted)] hover:text-[var(--text-inverse)] hover:bg-[var(--rail-active)] shrink-0 cursor-pointer"
            aria-label="Close navigation menu"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Groups List */}
        <div className="flex-1 overflow-y-auto rail-scroll px-2.5 py-3 space-y-4">
          <div>
            <div className="px-2 pb-1.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[12px] font-medium text-[var(--rail-muted)]">
                  Groups ({activeGroups.length})
                </span>
                {invitationCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onFocusInvitations();
                      onSetMobileDrawerOpen(false);
                    }}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[var(--rail-surface)] border border-[var(--rail-border-strong)] text-[12px] font-medium text-[var(--rail-warning)] hover:bg-[var(--rail-active)] tabular cursor-pointer leading-none"
                    title={`${invitationCount} pending group invitation${invitationCount === 1 ? '' : 's'}`}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--rail-pending)] shrink-0" />
                    <span>{invitationCount} invite{invitationCount === 1 ? '' : 's'}</span>
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  onOpenCreateGroup();
                  onSetMobileDrawerOpen(false);
                }}
                className="text-[12px] font-medium text-[var(--rail-accent-fg)] hover:text-[var(--text-inverse)] inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[6px] hover:bg-[var(--rail-active)] cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New</span>
              </button>
            </div>

            <div className="space-y-1">
              {activeGroups.length === 0 ? (
                <div className="px-2.5 py-3 rounded-[8px] border border-[var(--rail-border)] bg-[var(--rail-surface)] text-[12px] text-[var(--rail-muted)]">
                  No active groups yet. Create one to start splitting.
                </div>
              ) : (
                activeGroups.map(renderGroupItem)
              )}
            </div>
          </div>

          {/* Archived Toggle */}
          <div>
            <button
              type="button"
              onClick={onToggleShowArchived}
              className="w-full px-2 py-1.5 flex items-center justify-between text-[12px] text-[var(--rail-muted)] hover:text-[var(--rail-text)] rounded-[6px] hover:bg-[var(--rail-hover)] cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <Archive className="w-3.5 h-3.5" />
                <span>{showArchived ? 'Hide archived groups' : 'Show archived groups'}</span>
              </span>
              {showArchived && (
                <span className="tabular">{archivedGroups.length}</span>
              )}
            </button>

            {showArchived && (
              <div className="mt-1 space-y-1">
                {archivedGroups.length === 0 ? (
                  <p className="px-2.5 py-2 text-[12px] text-[var(--rail-muted)]">
                    No archived groups.
                  </p>
                ) : (
                  archivedGroups.map(renderGroupItem)
                )}
              </div>
            )}
          </div>

          {/* Account & Utilities */}
          <div className="pt-3 border-t border-[var(--rail-border)] space-y-1">
            <button
              type="button"
              onClick={() => {
                onSelectProfile();
                onSetMobileDrawerOpen(false);
              }}
              className={`rail-item ${activeSection === 'profile' ? 'is-active' : ''}`}
            >
              <span className="inline-flex items-center gap-2 text-[13px] font-medium">
                <Landmark className="w-4 h-4 text-[var(--rail-muted)]" />
                <span>Payment Details &amp; Profile</span>
              </span>
            </button>

            {devInboxAvailable && (
              <button
                type="button"
                onClick={() => {
                  onOpenDevInbox();
                  onSetMobileDrawerOpen(false);
                }}
                className="rail-item"
              >
                <span className="inline-flex items-center gap-2 text-[13px] font-medium">
                  <Inbox className="w-4 h-4 text-[var(--rail-muted)]" />
                  <span>Demo Inbox</span>
                </span>
                {devInboxCount > 0 && (
                  <span className="px-1.5 py-0.5 text-[12px] rounded-full bg-[var(--accent)] text-[var(--text-inverse)] tabular leading-none">
                    {devInboxCount}
                  </span>
                )}
              </button>
            )}
          </div>
        </div>

        {/* User Footer */}
        <div className="px-3 py-3 border-t border-[var(--rail-border)] bg-[var(--rail-footer-bg)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-full bg-[var(--rail-active)] border border-[var(--rail-border-strong)] text-[var(--rail-text)] text-[12px] font-semibold flex items-center justify-center shrink-0">
              {getInitials(user.displayName)}
            </div>
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--rail-text)] truncate leading-tight">
                {user.displayName}
              </div>
              <div className="text-[12px] text-[var(--rail-muted)] truncate leading-tight">
                {user.email}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            title="Sign out"
            aria-label="Sign out"
            className="w-11 h-11 lg:w-8 lg:h-8 rounded-[6px] flex items-center justify-center text-[var(--rail-muted)] hover:text-[var(--text-inverse)] hover:bg-[var(--rail-active)] shrink-0 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Mobile Bottom Navigation (< 1024px) */}
      <nav aria-label="Mobile navigation" className="mobile-bottombar">
        <button
          type="button"
          onClick={() => onSetMobileDrawerOpen(true)}
          className={`flex flex-col items-center justify-center gap-0.5 min-w-0 px-1 text-[12px] font-medium cursor-pointer ${
            activeSection === 'group' ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
          }`}
        >
          <span className="relative inline-flex">
            <Users className="w-4 h-4" />
            {invitationCount > 0 && (
              <span
                className="absolute -top-0.5 -right-1.5 w-2 h-2 rounded-full bg-[var(--status-warning-icon)]"
                aria-label={`${invitationCount} pending group invitation${invitationCount === 1 ? '' : 's'}`}
              />
            )}
          </span>
          <span className="truncate max-w-full">Groups</span>
        </button>

        <button
          type="button"
          onClick={onQuickAddExpense}
          disabled={!canQuickAddExpense}
          className="flex flex-col items-center justify-center gap-0.5 min-w-0 px-1 text-[12px] font-medium text-[var(--accent)] disabled:opacity-40 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span className="truncate max-w-full">Expense</span>
        </button>

        <button
          type="button"
          onClick={onSelectProfile}
          className={`flex flex-col items-center justify-center gap-0.5 min-w-0 px-1 text-[12px] font-medium cursor-pointer ${
            activeSection === 'profile' ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
          }`}
        >
          <Wallet className="w-4 h-4" />
          <span className="truncate max-w-full">Payments</span>
        </button>

        {devInboxAvailable && (
          <button
            type="button"
            onClick={onOpenDevInbox}
            className="relative flex flex-col items-center justify-center gap-0.5 min-w-0 px-1 text-[12px] font-medium text-[var(--text-muted)] cursor-pointer"
          >
            <Inbox className="w-4 h-4" />
            <span className="truncate max-w-full">
              Inbox{devInboxCount > 0 ? ` (${devInboxCount})` : ''}
            </span>
          </button>
        )}
      </nav>
    </>
  );
}
