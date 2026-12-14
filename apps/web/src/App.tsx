import { useCallback, useEffect, useRef, useState } from 'react';
import type { Expense, Group, GroupInvitation, GroupSummary, User } from '@splitwiser/shared';
import { Check, Plus, WifiOff, Users, X } from 'lucide-react';
import {
  api,
  ApiClientError,
  type AuthTokenErrorDetails,
  type GroupDetailResponse,
} from './api/client.js';
import { AuthScreen } from './components/AuthScreen.js';
import { CreateGroupModal } from './components/CreateGroupModal.js';
import { DevInboxDrawer, type DevAuthLink } from './components/DevInboxDrawer.js';
import { ErrorBoundary } from './components/ErrorBoundary.js';
import { ExpenseInspector } from './components/ExpenseInspector.js';
import { ExpenseModal } from './components/ExpenseModal.js';
import { GroupWorkspace } from './components/GroupWorkspace.js';
import { NavRail, type ActiveNavSection } from './components/NavRail.js';
import { OnboardingModal } from './components/OnboardingModal.js';
import { PeerPayoutsModal } from './components/PeerPayoutsModal.js';
import { ProfileView } from './components/ProfileView.js';
import { SettleUpModal, type SettlePreset } from './components/SettleUpModal.js';
import { ToastHost, type ToastItem } from './components/ToastHost.js';

const RESUME_REFRESH_THROTTLE_MS = 1500;

function pickSelectedGroupId(
  nextGroups: GroupSummary[],
  preferredGroupId?: string | null,
  currentGroupId?: string | null,
): string | null {
  const candidate = preferredGroupId ?? currentGroupId;
  if (candidate && nextGroups.some((g) => g.id === candidate)) {
    return candidate;
  }
  const firstActive = nextGroups.find((g) => !g.isArchived) ?? nextGroups[0];
  return firstActive?.id ?? null;
}

export function App() {
  // Auth & Session state
  const [authBootstrapping, setAuthBootstrapping] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [verifyingEmail, setVerifyingEmail] = useState(false);
  const [tokenError, setTokenError] = useState<{
    code: string;
    message: string;
    email?: string;
  } | null>(null);
  const [pendingInviteToken, setPendingInviteToken] = useState<string | null>(null);
  const [pendingResetToken, setPendingResetToken] = useState<string | null>(null);

  // Offline indicator (PRD Section 7)
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  // Navigation & Groups state
  const [activeSection, setActiveSection] = useState<ActiveNavSection>('group');
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [invitations, setInvitations] = useState<GroupInvitation[]>([]);
  const [busyInviteGroupId, setBusyInviteGroupId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [groupDetail, setGroupDetail] = useState<GroupDetailResponse | null>(null);
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [loadingGroup, setLoadingGroup] = useState(false);
  const [groupError, setGroupError] = useState<string | null>(null);
  const [lastSyncedAtMs, setLastSyncedAtMs] = useState(() => Date.now());
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  // Inspector & Modals state
  const [selectedExpenseId, setSelectedExpenseId] = useState<string | null>(null);
  const [inspectorRefreshTrigger, setInspectorRefreshTrigger] = useState(0);
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [settleModalOpen, setSettleModalOpen] = useState(false);
  const [settlePreset, setSettlePreset] = useState<SettlePreset | null>(null);
  const [peerPayoutTarget, setPeerPayoutTarget] = useState<{
    userId: string;
    displayName: string;
  } | null>(null);

  // Dev Mail Inbox drawer (enabled only when /api/dev/inbox is available in non-production)
  const [devInboxAvailable, setDevInboxAvailable] = useState(false);
  const [devInboxOpen, setDevInboxOpen] = useState(false);
  const [devInboxCount, setDevInboxCount] = useState(0);
  const devInboxUnavailableRef = useRef(false);

  // Session & refresh guards
  const hasActiveSessionRef = useRef(false);
  const sessionGenerationRef = useRef(0);
  const detailRequestSeqRef = useRef(0);
  const lastResumeRefreshRef = useRef(0);

  // Toast feedback
  const [toast, setToast] = useState<ToastItem | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback(
    (message: string, tone: 'default' | 'success' | 'error' = 'default') => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      setToast({ id: Date.now(), message, tone });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
      }, 3200);
    },
    [],
  );

  // Listen for online/offline browser transitions
  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Poll dev inbox count lightly so evaluators see badge immediately in local dev
  const refreshDevInboxCount = useCallback(async () => {
    if (devInboxUnavailableRef.current) {
      return;
    }
    try {
      const res = await api.getDevInbox();
      setDevInboxAvailable(true);
      setDevInboxCount(res.messages.length);
    } catch (err) {
      // Production mode disables /api/dev/inbox (404) — hide dev inbox UI cleanly and stop polling
      if (err instanceof ApiClientError && err.status === 404) {
        devInboxUnavailableRef.current = true;
        setDevInboxAvailable(false);
        setDevInboxCount(0);
      }
    }
  }, []);

  const clearLocalSessionState = useCallback(() => {
    hasActiveSessionRef.current = false;
    sessionGenerationRef.current += 1;
    detailRequestSeqRef.current += 1;
    setUser(null);
    setGroups([]);
    setInvitations([]);
    setBusyInviteGroupId(null);
    setSelectedGroupId(null);
    setGroupDetail(null);
    setGroupError(null);
    setLoadingGroup(false);
    setIncludeDeleted(false);
    setSelectedExpenseId(null);
    setShowOnboarding(false);
    setCreateGroupOpen(false);
    setExpenseModalOpen(false);
    setEditingExpense(null);
    setSettleModalOpen(false);
    setSettlePreset(null);
    setPeerPayoutTarget(null);
    setMobileDrawerOpen(false);
  }, []);

  const handleSessionExpired = useCallback(() => {
    if (!hasActiveSessionRef.current) {
      return;
    }
    clearLocalSessionState();
    notify('You were signed out. Please sign in again.', 'error');
  }, [clearLocalSessionState, notify]);

  const loadGroups = useCallback(
    async (archivedFlag: boolean, preferredGroupId?: string | null) => {
      const requestGen = sessionGenerationRef.current;
      try {
        const res = await api.listGroups(archivedFlag);
        if (requestGen !== sessionGenerationRef.current || !hasActiveSessionRef.current) {
          return [];
        }
        setGroups(res.groups);
        setInvitations(res.invitations ?? []);
        setSelectedGroupId((current) =>
          pickSelectedGroupId(res.groups, preferredGroupId, current),
        );
        return res.groups;
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 401) {
          if (requestGen === sessionGenerationRef.current) {
            handleSessionExpired();
          }
          return [];
        }
        throw err;
      }
    },
    [handleSessionExpired],
  );

  const loadGroupDetail = useCallback(
    async (groupId: string, withDeleted: boolean, silent = false) => {
      const requestGen = sessionGenerationRef.current;
      const requestSeq = ++detailRequestSeqRef.current;
      if (!silent) {
        setLoadingGroup(true);
      }
      setGroupError(null);
      try {
        const detail = await api.getGroupDetail(groupId, withDeleted);
        if (
          requestGen !== sessionGenerationRef.current ||
          requestSeq !== detailRequestSeqRef.current ||
          !hasActiveSessionRef.current
        ) {
          return;
        }
        setGroupDetail(detail);
        setLastSyncedAtMs(Date.now());
      } catch (err) {
        if (
          requestGen !== sessionGenerationRef.current ||
          requestSeq !== detailRequestSeqRef.current
        ) {
          return;
        }
        if (err instanceof ApiClientError && err.status === 401) {
          handleSessionExpired();
          return;
        }
        setGroupError(
          err instanceof ApiClientError ? err.message : 'Unable to load group details.',
        );
      } finally {
        if (
          requestGen === sessionGenerationRef.current &&
          requestSeq === detailRequestSeqRef.current
        ) {
          setLoadingGroup(false);
        }
      }
    },
    [handleSessionExpired],
  );

  const handleAuthenticated = useCallback(
    async (
      authedUser: User,
      options?: { isNewUser?: boolean; groupId?: string | null; notifyMessage?: string },
    ) => {
      // Fetch groups BEFORE setting authenticated state so failures keep AuthScreen visible
      const res = await api.listGroups(showArchived);
      const nextGroupId = pickSelectedGroupId(res.groups, options?.groupId ?? null, null);

      sessionGenerationRef.current += 1;
      detailRequestSeqRef.current += 1;
      hasActiveSessionRef.current = true;
      lastResumeRefreshRef.current = Date.now();

      setGroups(res.groups);
      setInvitations(res.invitations ?? []);
      setBusyInviteGroupId(null);
      setSelectedGroupId(nextGroupId);
      setGroupDetail(null);
      setGroupError(null);
      setIncludeDeleted(false);
      setActiveSection('group');
      setSelectedExpenseId(null);
      setShowOnboarding(Boolean(options?.isNewUser));
      setTokenError(null);
      setPendingInviteToken(null);
      setPendingResetToken(null);
      setUser(authedUser);

      void refreshDevInboxCount();
      notify(options?.notifyMessage ?? `Signed in as ${authedUser.displayName}`, 'success');
    },
    [notify, refreshDevInboxCount, showArchived],
  );

  // Verify an email verification token (from /?verifyToken=... or Dev Mail Inbox 1-click)
  const verifyEmailToken = useCallback(
    async (token: string) => {
      setVerifyingEmail(true);
      setTokenError(null);
      setPendingInviteToken(null);
      setPendingResetToken(null);
      try {
        const res = await api.verifyEmail(token);
        await handleAuthenticated(res.user, {
          isNewUser: res.isNewUser,
          notifyMessage: `Email verified — signed in as ${res.user.displayName}`,
        });
      } catch (err) {
        if (err instanceof ApiClientError) {
          const details = err.details as AuthTokenErrorDetails | undefined;
          setTokenError({
            code: err.code,
            message: err.message,
            email: details?.email,
          });
        } else {
          setTokenError({
            code: 'UNKNOWN',
            message: 'Unable to verify your email link. Please request a fresh verification email.',
          });
        }
      } finally {
        setVerifyingEmail(false);
      }
    },
    [handleAuthenticated],
  );

  // Handle opening verify / invite / reset links from the Dev Mail Inbox drawer
  const handleOpenDevAuthLink = useCallback(
    async (link: DevAuthLink) => {
      if (user) {
        hasActiveSessionRef.current = false;
        sessionGenerationRef.current += 1;
        try {
          await api.logout();
        } catch {
          // Proceed even if session already expired
        }
        clearLocalSessionState();
      }

      if (link.kind === 'verify') {
        await verifyEmailToken(link.token);
        return;
      }

      setTokenError(null);
      if (link.kind === 'invite') {
        setPendingResetToken(null);
        setPendingInviteToken(link.token);
      } else {
        setPendingInviteToken(null);
        setPendingResetToken(link.token);
      }
    },
    [clearLocalSessionState, user, verifyEmailToken],
  );

  // Initial app bootstrap: inspect verifyToken / inviteToken / resetToken first, else /api/auth/me
  useEffect(() => {
    let active = true;

    const bootstrap = async () => {
      const params = new URLSearchParams(window.location.search);
      const verifyToken = params.get('verifyToken');
      const inviteToken = params.get('inviteToken');
      const resetToken = params.get('resetToken');
      const pathMatch = window.location.pathname.match(/^\/groups\/([^/?#]+)/);
      const urlGroupId = pathMatch?.[1] ?? null;

      void refreshDevInboxCount();

      if (verifyToken) {
        window.history.replaceState({}, '', '/');
        await verifyEmailToken(verifyToken);
        if (active) setAuthBootstrapping(false);
        return;
      }

      if (inviteToken) {
        window.history.replaceState({}, '', '/');
        try {
          await api.logout();
        } catch {
          // Ignore if no existing session
        }
        if (active) {
          clearLocalSessionState();
          setPendingInviteToken(inviteToken);
          setAuthBootstrapping(false);
        }
        return;
      }

      if (resetToken) {
        window.history.replaceState({}, '', '/');
        try {
          await api.logout();
        } catch {
          // Ignore if no existing session
        }
        if (active) {
          clearLocalSessionState();
          setPendingResetToken(resetToken);
          setAuthBootstrapping(false);
        }
        return;
      }

      try {
        const me = await api.getMe();
        if (!active) return;
        const res = await api.listGroups(false);
        if (!active) return;
        const nextGroupId = pickSelectedGroupId(res.groups, urlGroupId, null);
        sessionGenerationRef.current += 1;
        detailRequestSeqRef.current += 1;
        hasActiveSessionRef.current = true;
        lastResumeRefreshRef.current = Date.now();
        setGroups(res.groups);
        setInvitations(res.invitations ?? []);
        setSelectedGroupId(nextGroupId);
        setGroupDetail(null);
        setGroupError(null);
        setUser(me.user);
      } catch {
        // Not signed in or session expired — show AuthScreen cleanly
        if (active) clearLocalSessionState();
      } finally {
        if (active) setAuthBootstrapping(false);
      }
    };

    void bootstrap();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load selected group detail whenever group or includeDeleted changes
  useEffect(() => {
    if (!user || activeSection !== 'group' || !selectedGroupId) {
      setGroupDetail(null);
      return;
    }
    void loadGroupDetail(selectedGroupId, includeDeleted);
  }, [user, activeSection, selectedGroupId, includeDeleted, loadGroupDetail]);

  const triggerResumeRefresh = useCallback(() => {
    if (!user || activeSection !== 'group' || !selectedGroupId) return;
    if (document.visibilityState !== 'visible' || !navigator.onLine) return;

    const now = Date.now();
    if (now - lastResumeRefreshRef.current < RESUME_REFRESH_THROTTLE_MS) {
      return;
    }
    lastResumeRefreshRef.current = now;

    void loadGroups(showArchived, selectedGroupId).catch(() => {});
    void loadGroupDetail(selectedGroupId, includeDeleted, true);
    if (!devInboxUnavailableRef.current) {
      void refreshDevInboxCount();
    }
  }, [
    user,
    activeSection,
    selectedGroupId,
    includeDeleted,
    showArchived,
    loadGroups,
    loadGroupDetail,
    refreshDevInboxCount,
  ]);

  // Automatic refresh on tab visibilitychange & window focus (FR-SYNC-03)
  useEffect(() => {
    if (!user || activeSection !== 'group' || !selectedGroupId) return;

    document.addEventListener('visibilitychange', triggerResumeRefresh);
    window.addEventListener('focus', triggerResumeRefresh);
    return () => {
      document.removeEventListener('visibilitychange', triggerResumeRefresh);
      window.removeEventListener('focus', triggerResumeRefresh);
    };
  }, [user, activeSection, selectedGroupId, triggerResumeRefresh]);

  const handleDemoLogin = async (email: string) => {
    const res = await api.login({ email, password: 'demo1234' });
    await handleAuthenticated(res.user, { isNewUser: false });
  };

  const handleSignOut = async () => {
    hasActiveSessionRef.current = false;
    sessionGenerationRef.current += 1;
    try {
      await api.logout();
    } catch {
      // Clear local session regardless
    }
    clearLocalSessionState();
    notify('Signed out');
  };

  const handleToggleShowArchived = async () => {
    const next = !showArchived;
    setShowArchived(next);
    try {
      await loadGroups(next, selectedGroupId);
    } catch (err) {
      notify(
        err instanceof ApiClientError ? err.message : 'Unable to refresh groups.',
        'error',
      );
    }
  };

  const handleSelectGroup = (groupId: string) => {
    setActiveSection('group');
    setSelectedGroupId(groupId);
    setSelectedExpenseId(null);
    setIncludeDeleted(false);
  };

  const handleGroupCreated = async (created: Group) => {
    setCreateGroupOpen(false);
    setActiveSection('group');
    setSelectedExpenseId(null);
    setIncludeDeleted(false);
    await loadGroups(showArchived, created.id);
    await refreshDevInboxCount();
    notify(`Created group "${created.name}"`, 'success');
  };

  const handleAcceptInvitation = async (groupId: string) => {
    setBusyInviteGroupId(groupId);
    try {
      const res = await api.acceptGroupInvitation(groupId);
      setActiveSection('group');
      setSelectedExpenseId(null);
      setIncludeDeleted(false);
      await loadGroups(showArchived, res.group.id);
      await refreshDevInboxCount();
      notify(`Joined group "${res.group.name}"`, 'success');
    } catch (err) {
      notify(
        err instanceof ApiClientError ? err.message : 'Unable to accept group invitation.',
        'error',
      );
    } finally {
      setBusyInviteGroupId(null);
    }
  };

  const handleDeclineInvitation = async (groupId: string) => {
    setBusyInviteGroupId(groupId);
    try {
      await api.declineGroupInvitation(groupId);
      await loadGroups(showArchived, selectedGroupId);
      await refreshDevInboxCount();
      notify('Invitation declined');
    } catch (err) {
      notify(
        err instanceof ApiClientError ? err.message : 'Unable to decline group invitation.',
        'error',
      );
    } finally {
      setBusyInviteGroupId(null);
    }
  };

  const handleRefreshAll = async () => {
    if (!selectedGroupId) {
      await Promise.all([loadGroups(showArchived, null), refreshDevInboxCount()]);
      return;
    }
    await Promise.all([
      loadGroups(showArchived, selectedGroupId),
      loadGroupDetail(selectedGroupId, includeDeleted),
      refreshDevInboxCount(),
    ]);
    if (selectedExpenseId) {
      setInspectorRefreshTrigger((n) => n + 1);
    }
  };

  const handleGroupMutated = async (options?: { removedSelf?: boolean }) => {
    if (options?.removedSelf) {
      setSelectedExpenseId(null);
      await loadGroups(showArchived, null);
      await refreshDevInboxCount();
      return;
    }
    if (selectedGroupId) {
      await Promise.all([
        loadGroups(showArchived, selectedGroupId),
        loadGroupDetail(selectedGroupId, includeDeleted, true),
        refreshDevInboxCount(),
      ]);
      if (selectedExpenseId) {
        setInspectorRefreshTrigger((n) => n + 1);
      }
    }
  };

  const handleExpenseSaved = async (saved: Expense) => {
    const wasEdit = Boolean(editingExpense);
    setExpenseModalOpen(false);
    setEditingExpense(null);
    setSelectedExpenseId(saved.id);
    setInspectorRefreshTrigger((n) => n + 1);
    if (selectedGroupId) {
      await Promise.all([
        loadGroups(showArchived, selectedGroupId),
        loadGroupDetail(selectedGroupId, includeDeleted, true),
      ]);
    }
    notify(
      wasEdit ? `Updated "${saved.title}"` : `Added "${saved.title}"`,
      'success',
    );
  };

  const handleSettlementRecorded = async (
    _settlement: unknown,
    duplicateWarning: boolean,
  ) => {
    setSettleModalOpen(false);
    setSettlePreset(null);
    await handleGroupMutated();
    notify(
      duplicateWarning
        ? 'Settlement recorded (note: another pending settlement already exists)'
        : 'Settlement recorded — waiting for the other person to confirm',
      'success',
    );
  };

  // Bootstrapping splash
  if (authBootstrapping) {
    return (
      <div className="min-h-screen bg-[var(--bg)] flex items-center justify-center p-6">
        <div className="panel px-6 py-5 flex items-center gap-3">
          <img src="/icon.svg" alt="" className="w-7 h-7 rounded-[6px]" />
          <div>
            <div className="text-[14px] font-semibold text-[var(--text)]">SplitWiser</div>
            <div className="text-[12px] text-[var(--text-muted)]">Loading your groups...</div>
          </div>
        </div>
      </div>
    );
  }

  // Unauthenticated view
  if (!user) {
    return (
      <>
        {!isOnline && (
          <div className="bg-[var(--status-warning-bg)] border-b border-[var(--status-warning-border)] px-4 py-2 text-[12px] text-[var(--status-warning-text)] flex items-center justify-center gap-2">
            <WifiOff className="w-3.5 h-3.5" />
            <span>You're offline. Reconnect to sign in or see the latest updates.</span>
          </div>
        )}
        <AuthScreen
          verifyingEmail={verifyingEmail}
          tokenError={tokenError}
          onClearTokenError={() => setTokenError(null)}
          inviteToken={pendingInviteToken}
          onClearInviteToken={() => setPendingInviteToken(null)}
          resetToken={pendingResetToken}
          onClearResetToken={() => setPendingResetToken(null)}
          onAuthenticated={handleAuthenticated}
          onDemoLogin={handleDemoLogin}
          onOpenDevInbox={() => setDevInboxOpen(true)}
          onRefreshDevInboxCount={() => void refreshDevInboxCount()}
          devInboxAvailable={devInboxAvailable}
          devInboxCount={devInboxCount}
          onNotify={notify}
        />
        {devInboxAvailable && (
          <DevInboxDrawer
            open={devInboxOpen}
            onClose={() => setDevInboxOpen(false)}
            onOpenAuthLink={handleOpenDevAuthLink}
            onNotify={notify}
            onCountChange={setDevInboxCount}
          />
        )}
        <ToastHost toast={toast} />
      </>
    );
  }

  const inspectorVisible =
    activeSection === 'group' && Boolean(selectedExpenseId) && Boolean(groupDetail);
  const allGroupMembers = groupDetail
    ? [...groupDetail.members, ...groupDetail.departedMembers]
    : [];

  return (
    <>
      <div className={`app-shell ${inspectorVisible ? 'has-inspector' : ''}`}>
        <NavRail
          user={user}
          groups={groups}
          invitationCount={invitations.length}
          onFocusInvitations={() => {
            setActiveSection('group');
            setSelectedExpenseId(null);
          }}
          showArchived={showArchived}
          onToggleShowArchived={() => void handleToggleShowArchived()}
          activeSection={activeSection}
          selectedGroupId={selectedGroupId}
          onSelectGroup={handleSelectGroup}
          onSelectProfile={() => {
            setActiveSection('profile');
            setSelectedExpenseId(null);
          }}
          onOpenCreateGroup={() => setCreateGroupOpen(true)}
          onOpenDevInbox={() => setDevInboxOpen(true)}
          devInboxAvailable={devInboxAvailable}
          devInboxCount={devInboxCount}
          onSignOut={() => void handleSignOut()}
          mobileDrawerOpen={mobileDrawerOpen}
          onSetMobileDrawerOpen={setMobileDrawerOpen}
          onQuickAddExpense={() => {
            setEditingExpense(null);
            setExpenseModalOpen(true);
          }}
          canQuickAddExpense={Boolean(groupDetail && !groupDetail.group.isArchived)}
        />

        {/* Center Main Workspace */}
        <main className="workspace-col">
          {!isOnline && (
            <div
              role="status"
              className="bg-[var(--status-warning-bg)] border-b border-[var(--status-warning-border)] px-4 py-2 text-[12px] text-[var(--status-warning-text)] flex items-center justify-center gap-2 shrink-0"
            >
              <WifiOff className="w-3.5 h-3.5 shrink-0" />
              <span>
                You're offline. Showing saved info — reconnect to add expenses or confirm settlements.
              </span>
            </div>
          )}

          <ErrorBoundary
            resetKey={`${user.id}:${activeSection}:${activeSection === 'group' ? (selectedGroupId ?? '') : ''}`}
          >
            {activeSection === 'profile' ? (
              <ProfileView
                user={user}
                onUserUpdated={setUser}
                onSignOut={() => void handleSignOut()}
                onNotify={notify}
              />
            ) : (
              <>
                {invitations.length > 0 && (
                  <div className="max-w-[920px] w-full mx-auto px-3 sm:px-6 pt-4 sm:pt-5">
                    <section
                      aria-label="Pending group invitations"
                      className="panel overflow-hidden"
                    >
                      <div className="px-4 sm:px-5 py-3.5 bg-[var(--surface-subtle)] border-b border-[var(--border)] flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <h2 className="text-[14px] font-semibold text-[var(--text)]">
                            Group invitations
                          </h2>
                          <span className="pill pill-warning tabular">
                            {invitations.length}
                          </span>
                        </div>
                        <span className="text-[12px] text-[var(--text-muted)]">
                          Your payment details stay hidden until you accept.
                        </span>
                      </div>

                      <div className="divide-y divide-[var(--border)]">
                        {invitations.map((inv) => {
                          const isBusy = busyInviteGroupId === inv.groupId;
                          return (
                            <div
                              key={inv.groupId}
                              className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-[14px] font-semibold text-[var(--text)] truncate max-w-full">
                                    {inv.groupName}
                                  </span>
                                  <span className="pill pill-neutral tabular">
                                    {inv.defaultCurrency}
                                  </span>
                                </div>
                                <div className="text-[12px] text-[var(--text-muted)] mt-0.5 tabular break-words">
                                  Invited by {inv.invitedByName} · {inv.memberCount} member
                                  {inv.memberCount === 1 ? '' : 's'}
                                </div>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  disabled={busyInviteGroupId !== null}
                                  onClick={() => void handleAcceptInvitation(inv.groupId)}
                                  className="btn btn-confirm btn-sm flex-1 sm:flex-none"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>{isBusy ? 'Joining...' : 'Accept'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busyInviteGroupId !== null}
                                  onClick={() => void handleDeclineInvitation(inv.groupId)}
                                  className="btn btn-danger-outline btn-sm flex-1 sm:flex-none"
                                >
                                  <X className="w-3.5 h-3.5" />
                                  <span>Decline</span>
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  </div>
                )}

                {!selectedGroupId ? (
                  <div className="flex-1 flex items-center justify-center p-6">
                    <div className="panel p-8 max-w-md w-full text-center">
                      <div className="w-11 h-11 rounded-[10px] bg-[var(--accent-tint)] border border-[var(--accent-border)] text-[var(--accent)] mx-auto flex items-center justify-center mb-4">
                        <Users className="w-5 h-5" />
                      </div>
                      <h1 className="text-[18px] font-semibold text-[var(--text)]">
                        Create your first group
                      </h1>
                      <p className="text-[13px] text-[var(--text-muted)] mt-1.5 leading-relaxed">
                        Track trip expenses, apartment bills, or shared dinners with crystal-clear balances and edit history.
                      </p>
                      <button
                        type="button"
                        onClick={() => setCreateGroupOpen(true)}
                        className="btn btn-primary mt-5"
                      >
                        <Plus className="w-4 h-4" />
                        <span>New group</span>
                      </button>
                    </div>
                  </div>
                ) : groupError && !groupDetail ? (
                  <div className="max-w-[720px] w-full mx-auto p-4 sm:p-6">
                    <div className="notice-danger p-4 text-[13px] flex items-center justify-between gap-3 flex-wrap">
                      <span>{groupError}</span>
                      <button
                        type="button"
                        onClick={() => void handleRefreshAll()}
                        className="btn btn-secondary btn-sm shrink-0"
                      >
                        Retry
                      </button>
                    </div>
                  </div>
                ) : !groupDetail ? (
                  <div className="flex-1 flex items-center justify-center p-8 text-[13px] text-[var(--text-muted)]">
                    Loading group expenses...
                  </div>
                ) : (
                  <GroupWorkspace
                    detail={groupDetail}
                    currentUserId={user.id}
                    selectedExpenseId={selectedExpenseId}
                    includeDeleted={includeDeleted}
                    onToggleIncludeDeleted={(next) => setIncludeDeleted(next)}
                    refreshing={loadingGroup}
                    lastSyncedAtMs={lastSyncedAtMs}
                    devInboxAvailable={devInboxAvailable}
                    onRefresh={handleRefreshAll}
                    onSelectExpense={(expenseId) => setSelectedExpenseId(expenseId)}
                    onOpenAddExpense={() => {
                      setEditingExpense(null);
                      setExpenseModalOpen(true);
                    }}
                    onOpenSettleUp={(preset) => {
                      setSettlePreset(preset ?? null);
                      setSettleModalOpen(true);
                    }}
                    onOpenPeerPayouts={(userId, displayName) =>
                      setPeerPayoutTarget({ userId, displayName })
                    }
                    onGroupMutated={handleGroupMutated}
                    onNotify={notify}
                  />
                )}
              </>
            )}
          </ErrorBoundary>
        </main>

        {/* Contextual Right Transaction Details Inspector */}
        {inspectorVisible && selectedExpenseId && groupDetail && (
          <>
            <div
              className="drawer-backdrop is-open"
              onClick={() => setSelectedExpenseId(null)}
              aria-hidden="true"
            />
            <ExpenseInspector
              groupId={groupDetail.group.id}
              expenseId={selectedExpenseId}
              isArchived={groupDetail.group.isArchived}
              allMembers={allGroupMembers}
              currentUserId={user.id}
              onClose={() => setSelectedExpenseId(null)}
              onEdit={(exp) => {
                setEditingExpense(exp);
                setExpenseModalOpen(true);
              }}
              onChanged={handleGroupMutated}
              onNotify={notify}
              refreshTrigger={inspectorRefreshTrigger}
            />
          </>
        )}
      </div>

      {/* First-Time Onboarding Modal (FR-AUTH-05) */}
      {showOnboarding && (
        <OnboardingModal
          user={user}
          onComplete={(updatedUser, openPayouts) => {
            setUser(updatedUser);
            setShowOnboarding(false);
            if (openPayouts) {
              setActiveSection('profile');
            }
          }}
        />
      )}

      {/* Create Group Modal */}
      <CreateGroupModal
        open={createGroupOpen}
        devInboxAvailable={devInboxAvailable}
        onClose={() => setCreateGroupOpen(false)}
        onCreated={(g) => void handleGroupCreated(g)}
      />

      {/* Add / Edit Expense Modal */}
      {groupDetail && (
        <ExpenseModal
          open={expenseModalOpen}
          groupId={groupDetail.group.id}
          defaultCurrency={groupDetail.group.defaultCurrency}
          members={groupDetail.members}
          departedMembers={groupDetail.departedMembers}
          currentUserId={user.id}
          editingExpense={editingExpense}
          onClose={() => {
            setExpenseModalOpen(false);
            setEditingExpense(null);
          }}
          onSaved={handleExpenseSaved}
        />
      )}

      {/* Settle Up Modal */}
      {groupDetail && (
        <SettleUpModal
          open={settleModalOpen}
          groupId={groupDetail.group.id}
          defaultCurrency={groupDetail.group.defaultCurrency}
          members={groupDetail.members}
          currentUserId={user.id}
          initialBalances={groupDetail.balances}
          initialPendingSettlements={groupDetail.settlements.filter(
            (s) => s.status === 'PENDING_CONFIRMATION',
          )}
          preset={settlePreset}
          onClose={() => {
            setSettleModalOpen(false);
            setSettlePreset(null);
          }}
          onRecorded={handleSettlementRecorded}
          onNotify={notify}
        />
      )}

      {/* Peer Payout Details Modal */}
      <PeerPayoutsModal
        targetUserId={peerPayoutTarget?.userId ?? null}
        targetDisplayName={peerPayoutTarget?.displayName}
        onClose={() => setPeerPayoutTarget(null)}
        onNotify={notify}
      />

      {/* Dev Mail Inbox Drawer */}
      {devInboxAvailable && (
        <DevInboxDrawer
          open={devInboxOpen}
          onClose={() => setDevInboxOpen(false)}
          onOpenAuthLink={handleOpenDevAuthLink}
          onNavigateGroup={(gId) => {
            handleSelectGroup(gId);
            void loadGroups(showArchived, gId);
          }}
          onNotify={notify}
          onCountChange={setDevInboxCount}
        />
      )}

      <ToastHost toast={toast} />
    </>
  );
}
