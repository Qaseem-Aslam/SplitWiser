import { useEffect, useState } from 'react';
import { PAYOUT_METHOD_LABELS, type PayoutMethod } from '@splitwiser/shared';
import { Check, Copy, Landmark, Star, X } from 'lucide-react';
import { api, ApiClientError } from '../api/client.js';
import { copyTextToClipboard } from '../utils/format.js';

interface PeerPayoutsModalProps {
  targetUserId: string | null;
  targetDisplayName?: string;
  onClose: () => void;
  onNotify: (message: string, tone?: 'default' | 'success' | 'error') => void;
}

export function PeerPayoutsModal({
  targetUserId,
  targetDisplayName,
  onClose,
  onNotify,
}: PeerPayoutsModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState(targetDisplayName ?? '');
  const [methods, setMethods] = useState<PayoutMethod[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!targetUserId) return;
    let active = true;
    setLoading(true);
    setError(null);
    setDisplayName(targetDisplayName ?? '');

    api
      .getPeerPayoutMethods(targetUserId)
      .then((res) => {
        if (!active) return;
        setDisplayName(res.user.displayName);
        const sorted = [...res.payoutMethods].sort((a, b) => Number(b.isPreferred) - Number(a.isPreferred));
        setMethods(sorted);
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load payment details for this member.',
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [targetUserId, targetDisplayName]);

  useEffect(() => {
    if (!targetUserId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [targetUserId, onClose]);

  if (!targetUserId) return null;

  const handleCopy = async (m: PayoutMethod) => {
    const ok = await copyTextToClipboard(m.accountIdentifier);
    if (ok) {
      setCopiedId(m.id);
      onNotify(`Copied ${displayName}'s ${PAYOUT_METHOD_LABELS[m.methodType]} details`, 'success');
      window.setTimeout(() => setCopiedId((prev) => (prev === m.id ? null : prev)), 1800);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="peer-payouts-title"
        className="modal-panel modal-panel-sm"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-5 py-4 border-b border-[var(--border)] flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 id="peer-payouts-title" className="text-[16px] font-semibold text-[var(--text)] break-words">
              {displayName ? `${displayName}'s payment details` : 'Member payment details'}
            </h2>
            <p className="text-[12px] text-[var(--text-muted)] mt-0.5">
              Receive-only payment details shared with your groups
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn btn-ghost btn-sm min-w-[44px] min-h-[44px] lg:min-w-0 lg:min-h-0 shrink-0"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto">
          {loading && (
            <div className="py-8 text-center text-[13px] text-[var(--text-muted)]">
              Loading payment details...
            </div>
          )}

          {error && (
            <div className="notice-danger p-3.5 text-[13px]" role="alert">
              {error}
            </div>
          )}

          {!loading && !error && methods.length === 0 && (
            <div className="py-6 text-center">
              <div className="w-10 h-10 rounded-[8px] bg-[var(--neutral-bg)] border border-[var(--neutral-border)] text-[var(--text-muted)] mx-auto flex items-center justify-center mb-3">
                <Landmark className="w-5 h-5" />
              </div>
              <p className="text-[14px] font-medium text-[var(--text)]">
                No payment details saved yet
              </p>
              <p className="text-[13px] text-[var(--text-muted)] mt-1">
                {displayName || 'This member'} has not added any bank account or wallet details yet. You can still settle via Cash or ask them to add details in their profile.
              </p>
            </div>
          )}

          {!loading && !error && methods.length > 0 && (
            <div className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-[8px] overflow-hidden">
              {methods.map((m) => (
                <div key={m.id} className="p-3.5 bg-[var(--surface)]">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[13px] font-semibold text-[var(--text)]">
                          {m.label || PAYOUT_METHOD_LABELS[m.methodType]}
                        </span>
                        {m.isPreferred && (
                          <span className="pill pill-accent">
                            <Star className="w-3 h-3 fill-current" />
                            Preferred
                          </span>
                        )}
                      </div>
                      <div className="text-[12px] text-[var(--text-muted)] mt-0.5">
                        {PAYOUT_METHOD_LABELS[m.methodType]}
                        {m.institutionName ? ` · ${m.institutionName}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopy(m)}
                      className="btn btn-secondary btn-sm shrink-0"
                    >
                      {copiedId === m.id ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[var(--status-success-fg)]" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>

                  <div className="mt-2.5 px-2.5 py-2 rounded-[6px] bg-[var(--surface-subtle)] border border-[var(--border)]">
                    <div className="mono text-[13px] text-[var(--text)] break-all">
                      {m.accountIdentifier}
                    </div>
                    <div className="text-[12px] text-[var(--text-muted)] mt-1">
                      Account holder: {m.accountHolderName}
                    </div>
                  </div>

                  {m.notes && (
                    <p className="text-[12px] text-[var(--text-secondary)] mt-2">{m.notes}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="px-4 sm:px-5 py-3.5 border-t border-[var(--border)] flex justify-end modal-footer-safe">
          <button type="button" onClick={onClose} className="btn btn-secondary">
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
