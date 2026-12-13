import { useCallback, useEffect, useState } from 'react';
import {
  formatMinorUnits,
  type Expense,
  type ExpenseRevision,
  type GroupMember,
} from '@splitwiser/shared';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Clock,
  Edit3,
  History,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { api, ApiClientError, type VersionConflictDetails } from '../api/client.js';
import {
  formatDateTime,
  formatShortDate,
  formatSplitModeLabel,
  getMemberColor,
} from '../utils/format.js';

interface ExpenseInspectorProps {
  groupId: string;
  expenseId: string;
  isArchived: boolean;
  allMembers: GroupMember[];
  currentUserId: string;
  onClose: () => void;
  onEdit: (expense: Expense) => void;
  onChanged: () => Promise<void>;
  onNotify: (message: string, tone?: 'default' | 'success' | 'error') => void;
  refreshTrigger: number;
}

export function ExpenseInspector({
  groupId,
  expenseId,
  isArchived,
  allMembers,
  currentUserId,
  onClose,
  onEdit,
  onChanged,
  onNotify,
  refreshTrigger,
}: ExpenseInspectorProps) {
  const [expense, setExpense] = useState<Expense | null>(null);
  const [revisions, setRevisions] = useState<ExpenseRevision[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mutating, setMutating] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [conflictBanner, setConflictBanner] = useState<string | null>(null);

  const memberName = (userId: string) => {
    const found = allMembers.find((m) => m.userId === userId);
    if (!found) return 'Former member';
    return found.userId === currentUserId ? `${found.displayName} (You)` : found.displayName;
  };

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    setConflictBanner(null);
    try {
      const res = await api.getExpenseDetail(groupId, expenseId);
      setExpense(res.expense);
      setRevisions(res.revisions);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Unable to load expense details.',
      );
    } finally {
      setLoading(false);
    }
  }, [groupId, expenseId]);

  useEffect(() => {
    setConfirmDelete(false);
    void loadDetail();
  }, [loadDetail, refreshTrigger]);

  const handleDelete = async () => {
    if (!expense) return;
    setMutating(true);
    setConflictBanner(null);
    try {
      await api.deleteExpense(groupId, expense.id, expense.version);
      setConfirmDelete(false);
      onNotify(`Deleted "${expense.title}" — you can restore it anytime`, 'success');
      await loadDetail();
      await onChanged();
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'CONFLICT_VERSION') {
        const details = err.details as VersionConflictDetails | undefined;
        setConflictBanner(
          `Updated by ${details?.lastEditorName ?? 'another member'} — reload latest changes before deleting.`,
        );
      } else {
        onNotify(
          err instanceof ApiClientError ? err.message : 'Unable to delete expense.',
          'error',
        );
      }
    } finally {
      setMutating(false);
    }
  };

  const handleRestore = async () => {
    if (!expense) return;
    setMutating(true);
    setConflictBanner(null);
    try {
      await api.restoreExpense(groupId, expense.id, expense.version);
      onNotify(`Restored "${expense.title}"`, 'success');
      await loadDetail();
      await onChanged();
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'CONFLICT_VERSION') {
        const details = err.details as VersionConflictDetails | undefined;
        setConflictBanner(
          `Updated by ${details?.lastEditorName ?? 'another member'} — reload latest changes before restoring.`,
        );
      } else {
        onNotify(
          err instanceof ApiClientError ? err.message : 'Unable to restore expense.',
          'error',
        );
      }
    } finally {
      setMutating(false);
    }
  };

  const revisionEventMeta = (type: ExpenseRevision['eventType']) => {
    switch (type) {
      case 'CREATED':
        return { label: 'Created', cls: 'pill-accent' };
      case 'UPDATED':
        return { label: 'Edited', cls: 'pill-neutral' };
      case 'DELETED':
        return { label: 'Deleted', cls: 'pill-danger' };
      case 'RESTORED':
        return { label: 'Restored', cls: 'pill-accent' };
    }
  };

  return (
    <aside
      aria-label="Expense details"
      className="inspector-col"
    >
      {/* Inspector Header */}
      <div className="px-4 py-3.5 border-b border-[var(--border)] flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h2 className="text-[14px] font-semibold text-[var(--text)] truncate">
            Expense details
          </h2>
          {expense && (
            <div className="text-[12px] text-[var(--text-muted)] tabular">
              {expense.version > 1 ? 'Edited · ' : ''}
              {formatShortDate(expense.expenseDate)}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="btn btn-ghost btn-sm min-w-[44px] min-h-[44px] lg:min-w-0 lg:min-h-0 shrink-0"
          aria-label="Close expense details"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {loading && (
          <div className="py-12 text-center text-[13px] text-[var(--text-muted)]">
            Loading expense details...
          </div>
        )}

        {error && !loading && (
          <div className="notice-danger p-3.5 text-[13px] space-y-2">
            <p>{error}</p>
            <button
              type="button"
              onClick={() => void loadDetail()}
              className="btn btn-secondary btn-sm"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          </div>
        )}

        {expense && !loading && (
          <>
            {conflictBanner && (
              <div className="notice-warning p-3 text-[12px] space-y-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-[var(--status-warning-icon)] shrink-0 mt-0.5" />
                  <span>{conflictBanner}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void loadDetail()}
                  className="btn btn-secondary btn-sm"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Reload latest</span>
                </button>
              </div>
            )}

            {expense.isDeleted && (
              <div className="notice-neutral p-3 text-[12px] flex items-center justify-between gap-2">
                <span>
                  This expense was deleted and isn&apos;t included in balances.
                </span>
                {!isArchived && (
                  <button
                    type="button"
                    disabled={mutating}
                    onClick={() => void handleRestore()}
                    className="btn btn-secondary btn-sm shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Restore</span>
                  </button>
                )}
              </div>
            )}

            {/* Title & Total */}
            <div>
              <div className="flex items-start justify-between gap-2">
                <h3
                  className={`text-[17px] font-semibold leading-snug break-words max-w-full min-w-0 ${
                    expense.isDeleted
                      ? 'line-through text-[var(--text-muted)]'
                      : 'text-[var(--text)]'
                  }`}
                >
                  {expense.title}
                </h3>
                {expense.version > 1 && !expense.isDeleted && (
                  <span className="pill pill-neutral shrink-0">Edited</span>
                )}
              </div>

              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-[24px] font-semibold text-[var(--text)] tabular tracking-[-0.02em]">
                  {formatMinorUnits(expense.totalAmount, expense.currencyCode)}
                </span>
                <span className="text-[12px] text-[var(--text-muted)]">{expense.currencyCode}</span>
              </div>

              <div className="mt-2 flex items-center gap-3 text-[12px] text-[var(--text-muted)] flex-wrap">
                <span className="inline-flex items-center gap-1 tabular">
                  <Calendar className="w-3.5 h-3.5" />
                  {formatShortDate(expense.expenseDate)}
                </span>
                <span>Split: {formatSplitModeLabel(expense.splitMode)}</span>
              </div>

              {/* Action Bar */}
              {!isArchived && (
                <div className="mt-4 flex items-center gap-2 flex-wrap">
                  {!expense.isDeleted ? (
                    !confirmDelete ? (
                      <>
                        <button
                          type="button"
                          onClick={() => onEdit(expense)}
                          className="btn btn-primary flex-1"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Edit expense</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(true)}
                          className="btn btn-danger-outline"
                          aria-label="Delete expense"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      </>
                    ) : (
                      <div className="flex items-center gap-2 flex-wrap w-full">
                        <button
                          type="button"
                          disabled={mutating}
                          onClick={() => void handleDelete()}
                          className="btn btn-danger-outline btn-sm font-semibold flex-1"
                        >
                          {mutating ? 'Deleting...' : 'Confirm delete'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(false)}
                          className="btn btn-ghost btn-sm"
                        >
                          Cancel
                        </button>
                      </div>
                    )
                  ) : (
                    <button
                      type="button"
                      disabled={mutating}
                      onClick={() => void handleRestore()}
                      className="btn btn-primary w-full"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{mutating ? 'Restoring...' : 'Restore expense'}</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Proportion Strip */}
            <div className="pt-3 border-t border-[var(--border)] space-y-2">
              <div className="flex items-center justify-between text-[12px] text-[var(--text-muted)]">
                <span>Share breakdown</span>
                <span className="tabular">{expense.splits.length} participants</span>
              </div>
              <div className="proportion-strip" aria-hidden="true">
                {expense.splits.map((s) => {
                  const pct = expense.totalAmount > 0 ? (s.amountOwed / expense.totalAmount) * 100 : 0;
                  if (pct <= 0) return null;
                  return (
                    <div
                      key={s.userId}
                      className="proportion-seg"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: getMemberColor(s.userId, allMembers),
                      }}
                    />
                  );
                })}
              </div>
            </div>

            {/* Paid By */}
            <section className="pt-3 border-t border-[var(--border)]">
              <h4 className="text-[13px] font-semibold text-[var(--text)] mb-2">Paid by</h4>
              <div className="space-y-1.5">
                {expense.payers.map((p) => (
                  <div
                    key={p.userId}
                    className="flex items-center justify-between gap-2 text-[13px] py-1"
                  >
                    <span className="flex items-center gap-2 text-[var(--text-secondary)] min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: getMemberColor(p.userId, allMembers) }}
                      />
                      <span className="truncate">{memberName(p.userId)}</span>
                    </span>
                    <span className="font-medium text-[var(--text)] tabular shrink-0">
                      {formatMinorUnits(p.amountPaid, expense.currencyCode)}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            {/* Split Among */}
            <section className="pt-3 border-t border-[var(--border)]">
              <h4 className="text-[13px] font-semibold text-[var(--text)] mb-2">
                Split ({formatSplitModeLabel(expense.splitMode)})
              </h4>
              <div className="space-y-1.5">
                {expense.splits.map((s) => {
                  const extraInput =
                    expense.splitMode === 'PERCENTAGE' && s.inputValue !== null
                      ? `${(s.inputValue / 100).toFixed(s.inputValue % 100 === 0 ? 0 : 2)}%`
                      : expense.splitMode === 'SHARES' && s.inputValue !== null
                        ? `${s.inputValue / 100} share${s.inputValue === 100 ? '' : 's'}`
                        : null;

                  return (
                    <div
                      key={s.userId}
                      className="flex items-center justify-between gap-2 text-[13px] py-1"
                    >
                      <span className="flex items-center gap-2 text-[var(--text-secondary)] min-w-0">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: getMemberColor(s.userId, allMembers) }}
                        />
                        <span className="truncate">{memberName(s.userId)}</span>
                        {extraInput && (
                          <span className="text-[12px] text-[var(--text-muted)] tabular shrink-0">
                            ({extraInput})
                          </span>
                        )}
                      </span>
                      <span className="font-medium text-[var(--text)] tabular shrink-0">
                        {formatMinorUnits(s.amountOwed, expense.currencyCode)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Notes */}
            {expense.notes && (
              <section className="pt-3 border-t border-[var(--border)]">
                <h4 className="text-[13px] font-semibold text-[var(--text)] mb-1.5">Notes</h4>
                <p className="text-[13px] text-[var(--text-secondary)] whitespace-pre-line break-words max-w-full bg-[var(--surface-subtle)] border border-[var(--border)] rounded-[8px] px-3 py-2.5">
                  {expense.notes}
                </p>
              </section>
            )}

            {/* Full Edit History Timeline (FR-HIST-02) */}
            <section className="pt-4 border-t border-[var(--border)]">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h4 className="text-[13px] font-semibold text-[var(--text)] inline-flex items-center gap-1.5">
                  <History className="w-4 h-4 text-[var(--accent)]" />
                  <span>Edit history</span>
                </h4>
                <span className="text-[12px] text-[var(--text-muted)] tabular">
                  {revisions.length} {revisions.length === 1 ? 'entry' : 'entries'}
                </span>
              </div>

              <ol className="space-y-3">
                {[...revisions].reverse().map((rev) => {
                  const meta = revisionEventMeta(rev.eventType);
                  return (
                    <li
                      key={rev.id}
                      className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className={`pill ${meta.cls}`}>{meta.label}</span>
                          <span className="text-[12px] font-medium text-[var(--text)] truncate">
                            {rev.actorName ?? memberName(rev.actorUserId)}
                          </span>
                        </div>
                        <span className="text-[12px] text-[var(--text-muted)] tabular shrink-0">
                          #{rev.revisionNumber}
                        </span>
                      </div>

                      <div className="mt-1 flex items-center gap-1 text-[12px] text-[var(--text-muted)] tabular">
                        <Clock className="w-3 h-3" />
                        <span>{formatDateTime(rev.timestamp)}</span>
                      </div>

                      {rev.diffs.length > 0 ? (
                        <div className="mt-2.5 pt-2.5 border-t border-[var(--border)] space-y-2">
                          {rev.diffs.map((diff, i) => (
                            <div key={`${diff.field}-${i}`} className="text-[12px]">
                              <div className="font-medium text-[var(--text-secondary)]">{diff.label}</div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 tabular">
                                <span className="diff-before break-words max-w-full">
                                  {diff.before ?? 'None'}
                                </span>
                                <ArrowRight className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
                                <span className="diff-after break-words max-w-full">
                                  {diff.after ?? 'None'}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : rev.eventType === 'CREATED' ? (
                        <p className="mt-2 text-[12px] text-[var(--text-muted)] tabular">
                          Added for{' '}
                          {formatMinorUnits(
                            rev.snapshot.totalAmount,
                            rev.snapshot.currencyCode,
                          )}{' '}
                          ({formatSplitModeLabel(rev.snapshot.splitMode)})
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            </section>
          </>
        )}
      </div>
    </aside>
  );
}
