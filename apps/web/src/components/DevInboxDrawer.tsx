import { useCallback, useEffect, useState } from 'react';
import type { DevEmailMessage } from '@splitwiser/shared';
import {
  Mail,
  RefreshCw,
  Trash2,
  X,
  ExternalLink,
  Copy,
  Check,
  KeyRound,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { api, ApiClientError } from '../api/client.js';
import { copyTextToClipboard, formatDateTime } from '../utils/format.js';

export type DevAuthLink = {
  kind: 'verify' | 'invite' | 'reset';
  token: string;
};

interface DevInboxDrawerProps {
  open: boolean;
  onClose: () => void;
  onOpenAuthLink: (link: DevAuthLink) => Promise<void> | void;
  onNavigateGroup?: (groupId: string) => void;
  onNotify: (message: string, tone?: 'default' | 'success' | 'error') => void;
  onCountChange?: (count: number) => void;
}

function extractAuthLink(msg: DevEmailMessage): DevAuthLink | null {
  if (msg.actionUrl) {
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
      const parsed = new URL(msg.actionUrl, origin);
      const verifyToken = parsed.searchParams.get('verifyToken');
      if (verifyToken) return { kind: 'verify', token: verifyToken };
      const inviteToken = parsed.searchParams.get('inviteToken');
      if (inviteToken) return { kind: 'invite', token: inviteToken };
      const resetToken = parsed.searchParams.get('resetToken');
      if (resetToken) return { kind: 'reset', token: resetToken };
    } catch {
      // Fallback to regex parsing below
    }
    const verifyMatch = msg.actionUrl.match(/[?&]verifyToken=([^&#]+)/);
    if (verifyMatch?.[1]) return { kind: 'verify', token: decodeURIComponent(verifyMatch[1]) };
    const inviteMatch = msg.actionUrl.match(/[?&]inviteToken=([^&#]+)/);
    if (inviteMatch?.[1]) return { kind: 'invite', token: decodeURIComponent(inviteMatch[1]) };
    const resetMatch = msg.actionUrl.match(/[?&]resetToken=([^&#]+)/);
    if (resetMatch?.[1]) return { kind: 'reset', token: decodeURIComponent(resetMatch[1]) };
  }
  return null;
}

function getAuthLinkMeta(kind: DevAuthLink['kind']): {
  pillLabel: string;
  pillClass: string;
  buttonLabel: string;
  busyLabel: string;
} {
  switch (kind) {
    case 'verify':
      return {
        pillLabel: 'Verify Email',
        pillClass: 'pill pill-accent',
        buttonLabel: 'Verify email',
        busyLabel: 'Verifying...',
      };
    case 'invite':
      return {
        pillLabel: 'Group Invite',
        pillClass: 'pill pill-accent',
        buttonLabel: 'Accept invite',
        busyLabel: 'Opening invite...',
      };
    case 'reset':
      return {
        pillLabel: 'Password Reset',
        pillClass: 'pill pill-warning',
        buttonLabel: 'Reset password',
        busyLabel: 'Opening reset...',
      };
  }
}

export function DevInboxDrawer({
  open,
  onClose,
  onOpenAuthLink,
  onNavigateGroup,
  onNotify,
  onCountChange,
}: DevInboxDrawerProps) {
  const [messages, setMessages] = useState<DevEmailMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filterEmail, setFilterEmail] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadMessages = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getDevInbox(filterEmail.trim() || undefined);
      setMessages(res.messages);
      if (!filterEmail.trim()) {
        onCountChange?.(res.messages.length);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load Demo Inbox.');
    } finally {
      setLoading(false);
    }
  }, [filterEmail, onCountChange]);

  useEffect(() => {
    if (open) {
      void loadMessages();
    }
  }, [open, loadMessages]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const extractGroupId = (msg: DevEmailMessage): string | null => {
    if (!msg.actionUrl) return null;
    const match = msg.actionUrl.match(/\/groups\/([^/?#]+)/);
    return match?.[1] ?? null;
  };

  const handleOpenLink = async (msg: DevEmailMessage) => {
    const authLink = extractAuthLink(msg);
    if (authLink) {
      setBusyId(msg.id);
      try {
        await onOpenAuthLink(authLink);
        onClose();
      } finally {
        setBusyId(null);
      }
      return;
    }

    const groupId = extractGroupId(msg);
    if (groupId && onNavigateGroup) {
      onNavigateGroup(groupId);
      onClose();
    }
  };

  const handleCopy = async (msg: DevEmailMessage) => {
    const text = msg.actionUrl ?? msg.token ?? msg.body;
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedId(msg.id);
      onNotify('Copied link to clipboard', 'success');
      window.setTimeout(() => setCopiedId((prev) => (prev === msg.id ? null : prev)), 1800);
    }
  };

  const handleClear = async () => {
    try {
      await api.clearDevInbox();
      setMessages([]);
      onCountChange?.(0);
      onNotify('Demo Inbox cleared');
    } catch (err) {
      onNotify(
        err instanceof ApiClientError ? err.message : 'Unable to clear inbox',
        'error',
      );
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex justify-end">
      <div
        className="fixed inset-0 bg-[var(--scrim)]"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Demo Inbox"
        className="relative z-10 w-full max-w-[460px] h-full bg-[var(--surface)] border-l border-[var(--border)] flex flex-col"
      >
        <div className="px-4 sm:px-5 py-4 border-b border-[var(--border)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-[8px] bg-[var(--rail-bg)] text-[var(--rail-text)] flex items-center justify-center shrink-0">
              <Mail className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-[var(--text)] leading-tight">
                Demo Inbox
              </h2>
              <p className="text-[12px] text-[var(--text-muted)] truncate">
                Sample emails sent by SplitWiser in demo mode
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadMessages()}
              className="btn btn-secondary btn-sm"
              aria-label="Refresh inbox"
              disabled={loading}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="btn btn-ghost btn-sm min-w-[44px] min-h-[44px] lg:min-w-0 lg:min-h-0"
              aria-label="Close Demo Inbox"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="px-4 sm:px-5 py-3 border-b border-[var(--border)] bg-[var(--surface-subtle)] flex items-center gap-2">
          <input
            type="search"
            value={filterEmail}
            onChange={(e) => setFilterEmail(e.target.value)}
            placeholder="Filter by recipient email..."
            className="field-input flex-1 min-w-0"
            aria-label="Filter emails by recipient"
          />
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => void handleClear()}
              className="btn btn-danger-outline btn-sm shrink-0"
              title="Clear all demo emails"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border)]">
          {error && (
            <div className="p-4">
              <div className="notice-danger p-3 text-[13px]">{error}</div>
            </div>
          )}

          {!loading && messages.length === 0 && !error && (
            <div className="px-6 py-14 text-center">
              <div className="w-10 h-10 rounded-[8px] bg-[var(--neutral-bg)] border border-[var(--neutral-border)] text-[var(--text-muted)] mx-auto flex items-center justify-center mb-3">
                <Mail className="w-5 h-5" />
              </div>
              <p className="text-[14px] font-medium text-[var(--text)]">No emails yet</p>
              <p className="text-[13px] text-[var(--text-muted)] mt-1 max-w-xs mx-auto">
                Sign up, reset a password, invite a friend, or record a settlement to see the emails SplitWiser sends here.
              </p>
            </div>
          )}

          {messages.map((msg) => {
            const authLink = extractAuthLink(msg);
            const authMeta = authLink ? getAuthLinkMeta(authLink.kind) : null;
            const groupId = extractGroupId(msg);
            const isBusy = busyId === msg.id;
            const isCopied = copiedId === msg.id;

            return (
              <div key={msg.id} className="p-4 hover:bg-[var(--surface-subtle)] transition-colors">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[12px] font-medium text-[var(--text)] truncate max-w-full">
                        To: {msg.to}
                      </span>
                      {authLink && authMeta && (
                        <span className={authMeta.pillClass}>
                          {authLink.kind === 'verify' ? (
                            <ShieldCheck className="w-3 h-3" />
                          ) : authLink.kind === 'invite' ? (
                            <UserPlus className="w-3 h-3" />
                          ) : (
                            <KeyRound className="w-3 h-3" />
                          )}
                          {authMeta.pillLabel}
                        </span>
                      )}
                    </div>
                    <h3 className="text-[13px] font-semibold text-[var(--text)] mt-1 leading-snug">
                      {msg.subject}
                    </h3>
                  </div>
                  <span className="text-[12px] text-[var(--text-muted)] tabular shrink-0">
                    {formatDateTime(msg.sentAt)}
                  </span>
                </div>

                <p className="text-[12px] text-[var(--text-secondary)] mt-2 whitespace-pre-line break-words leading-relaxed">
                  {msg.body}
                </p>

                <div className="mt-3 flex items-center gap-2 flex-wrap">
                  {authLink && authMeta && (
                    <button
                      type="button"
                      onClick={() => void handleOpenLink(msg)}
                      disabled={isBusy}
                      className="btn btn-primary btn-sm"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>{isBusy ? authMeta.busyLabel : authMeta.buttonLabel}</span>
                    </button>
                  )}
                  {!authLink && groupId && onNavigateGroup && (
                    <button
                      type="button"
                      onClick={() => void handleOpenLink(msg)}
                      className="btn btn-primary btn-sm"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open Group</span>
                    </button>
                  )}
                  {msg.actionUrl && (
                    <button
                      type="button"
                      onClick={() => void handleCopy(msg)}
                      className="btn btn-secondary btn-sm"
                    >
                      {isCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[var(--status-success-fg)]" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy link</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </aside>
    </div>
  );
}
