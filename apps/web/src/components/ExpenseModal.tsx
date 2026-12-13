import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  CURATED_CURRENCIES,
  MAX_AMOUNT_MINOR,
  amountTooLargeMessage,
  computeExpenseSplits,
  formatMinorUnits,
  generateExpenseId,
  getCurrency,
  parseToMinorUnits,
  type Expense,
  type GroupMember,
  type SplitMode,
  type SplitParticipantInput,
} from '@splitwiser/shared';
import { AlertTriangle, Check, RefreshCw, Users, X } from 'lucide-react';
import { api, ApiClientError, type VersionConflictDetails } from '../api/client.js';
import { todayIsoDate } from '../utils/format.js';

interface ExpenseModalProps {
  open: boolean;
  groupId: string;
  defaultCurrency: string;
  members: GroupMember[];
  departedMembers: GroupMember[];
  currentUserId: string;
  editingExpense: Expense | null;
  onClose: () => void;
  onSaved: (expense: Expense) => Promise<void>;
}

const SPLIT_MODES: Array<{ value: SplitMode; label: string }> = [
  { value: 'EQUAL', label: 'Equal' },
  { value: 'EXACT', label: 'Exact' },
  { value: 'PERCENTAGE', label: '%' },
  { value: 'SHARES', label: 'Shares' },
];

function parseDecimalToScaledInt(raw: string, scale: number): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  if (trimmed.includes(',')) return null;
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  const [majorStr = '0', fracStr = ''] = trimmed.split('.');
  const digits = Math.round(Math.log10(scale));
  if (fracStr.length > digits) return null;
  const padded = fracStr.padEnd(digits, '0');
  const val = Number(majorStr) * scale + (padded ? Number(padded) : 0);
  return Number.isSafeInteger(val) ? val : null;
}

export function ExpenseModal({
  open,
  groupId,
  defaultCurrency,
  members,
  departedMembers,
  currentUserId,
  editingExpense,
  onClose,
  onSaved,
}: ExpenseModalProps) {
  // Include active members + any departed member already referenced on editingExpense
  const eligibleMembers = useMemo(() => {
    const map = new Map<string, GroupMember>();
    for (const m of members) map.set(m.userId, m);
    if (editingExpense) {
      for (const p of editingExpense.payers) {
        if (!map.has(p.userId)) {
          const dep = departedMembers.find((d) => d.userId === p.userId);
          if (dep) map.set(dep.userId, dep);
        }
      }
      for (const s of editingExpense.splits) {
        if (!map.has(s.userId)) {
          const dep = departedMembers.find((d) => d.userId === s.userId);
          if (dep) map.set(dep.userId, dep);
        }
      }
    }
    return Array.from(map.values());
  }, [members, departedMembers, editingExpense]);

  const [draftExpenseId, setDraftExpenseId] = useState<string>(() => generateExpenseId());
  const [title, setTitle] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [currencyCode, setCurrencyCode] = useState(defaultCurrency);
  const [expenseDate, setExpenseDate] = useState(todayIsoDate());
  const [notes, setNotes] = useState('');
  const [expectedVersion, setExpectedVersion] = useState<number | null>(null);

  // Payers state
  const [multiPayerOpen, setMultiPayerOpen] = useState(false);
  const [singlePayerId, setSinglePayerId] = useState(currentUserId);
  const [multiPayerInputs, setMultiPayerInputs] = useState<Record<string, string>>({});

  // Split state
  const [splitMode, setSplitMode] = useState<SplitMode>('EQUAL');
  const [selectedParticipants, setSelectedParticipants] = useState<Record<string, boolean>>({});
  const [exactInputs, setExactInputs] = useState<Record<string, string>>({});
  const [percentInputs, setPercentInputs] = useState<Record<string, string>>({});
  const [shareInputs, setShareInputs] = useState<Record<string, string>>({});

  // Submit & 409 Conflict state
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<VersionConflictDetails | null>(null);

  const hydrateFromExpense = (exp: Expense | null) => {
    setConflict(null);
    setError(null);

    if (!exp) {
      setDraftExpenseId(generateExpenseId());
      setTitle('');
      setAmountInput('');
      setCurrencyCode(defaultCurrency);
      setExpenseDate(todayIsoDate());
      setNotes('');
      setExpectedVersion(null);
      setMultiPayerOpen(false);
      setSinglePayerId(
        eligibleMembers.some((m) => m.userId === currentUserId)
          ? currentUserId
          : (eligibleMembers[0]?.userId ?? currentUserId),
      );
      setMultiPayerInputs({});
      setSplitMode('EQUAL');

      const allChecked: Record<string, boolean> = {};
      const defaultShares: Record<string, string> = {};
      for (const m of eligibleMembers) {
        allChecked[m.userId] = true;
        defaultShares[m.userId] = '1';
      }
      setSelectedParticipants(allChecked);
      setExactInputs({});
      setPercentInputs({});
      setShareInputs(defaultShares);
      return;
    }

    setTitle(exp.title);
    setAmountInput(formatMinorUnits(exp.totalAmount, exp.currencyCode, { plainNumber: true }));
    setCurrencyCode(exp.currencyCode);
    setExpenseDate(exp.expenseDate);
    setNotes(exp.notes);
    setExpectedVersion(exp.version);

    const isMulti = exp.payers.length > 1;
    setMultiPayerOpen(isMulti);
    setSinglePayerId(exp.payers[0]?.userId ?? currentUserId);
    const payerMap: Record<string, string> = {};
    for (const p of exp.payers) {
      payerMap[p.userId] = formatMinorUnits(p.amountPaid, exp.currencyCode, { plainNumber: true });
    }
    setMultiPayerInputs(payerMap);

    setSplitMode(exp.splitMode);
    const selected: Record<string, boolean> = {};
    const exacts: Record<string, string> = {};
    const percents: Record<string, string> = {};
    const shares: Record<string, string> = {};

    for (const m of eligibleMembers) {
      const sp = exp.splits.find((s) => s.userId === m.userId);
      selected[m.userId] = Boolean(sp);
      if (sp) {
        exacts[m.userId] = formatMinorUnits(sp.amountOwed, exp.currencyCode, { plainNumber: true });
        if (exp.splitMode === 'PERCENTAGE' && sp.inputValue !== null) {
          percents[m.userId] = String(sp.inputValue / 100);
        }
        if (exp.splitMode === 'SHARES' && sp.inputValue !== null) {
          shares[m.userId] = String(sp.inputValue / 100);
        } else {
          shares[m.userId] = '1';
        }
      } else {
        shares[m.userId] = '1';
      }
    }

    setSelectedParticipants(selected);
    setExactInputs(exacts);
    setPercentInputs(percents);
    setShareInputs(shares);
  };

  useEffect(() => {
    if (open) {
      hydrateFromExpense(editingExpense);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingExpense?.id, editingExpense?.version]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const currencyInfo = getCurrency(currencyCode);
  const currencyPlaceholder =
    currencyInfo?.exponent === 0
      ? '0'
      : currencyInfo?.exponent === 3
        ? '0.000'
        : '0.00';

  const parsedTotal = useMemo(() => {
    if (!amountInput.trim()) return { value: 0, error: null as string | null };
    try {
      const minor = parseToMinorUnits(amountInput, currencyCode);
      if (minor <= 0) return { value: 0, error: 'Amount must be greater than zero.' };
      if (minor > MAX_AMOUNT_MINOR) {
        return { value: 0, error: amountTooLargeMessage(currencyCode) };
      }
      return { value: minor, error: null as string | null };
    } catch (err) {
      return {
        value: 0,
        error: err instanceof Error ? err.message : 'Please enter a valid amount.',
      };
    }
  }, [amountInput, currencyCode]);

  const payerValidation = useMemo(() => {
    if (!multiPayerOpen) {
      return {
        payers:
          parsedTotal.value > 0
            ? [{ userId: singlePayerId, amountPaid: parsedTotal.value }]
            : [],
        sum: parsedTotal.value,
        sumSafe: true,
        sumExceedsMax: false,
        remaining: 0,
        valid: parsedTotal.value > 0 && parsedTotal.value <= MAX_AMOUNT_MINOR,
        error: null as string | null,
        fieldErrors: {} as Record<string, string>,
      };
    }

    const payers: Array<{ userId: string; amountPaid: number }> = [];
    const fieldErrors: Record<string, string> = {};
    let firstFieldError: string | null = null;
    let sum = 0;
    let sumSafe = true;
    let sumExceedsMax = false;

    for (const m of eligibleMembers) {
      const raw = (multiPayerInputs[m.userId] ?? '').trim();
      if (!raw) continue;
      try {
        const minor = parseToMinorUnits(raw, currencyCode);
        if (minor <= 0) {
          const msg = 'Amount must be greater than zero.';
          fieldErrors[m.userId] = msg;
          if (!firstFieldError) firstFieldError = `${m.displayName}: ${msg}`;
          continue;
        }
        payers.push({ userId: m.userId, amountPaid: minor });
        const nextSum = sum + minor;
        if (!Number.isSafeInteger(nextSum)) {
          sumSafe = false;
          sumExceedsMax = true;
        } else {
          sum = nextSum;
          if (sum > MAX_AMOUNT_MINOR) {
            sumExceedsMax = true;
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Please enter a valid amount.';
        fieldErrors[m.userId] = msg;
        if (!firstFieldError) firstFieldError = `${m.displayName}: ${msg}`;
      }
    }

    if (firstFieldError) {
      return {
        payers: [],
        sum,
        sumSafe,
        sumExceedsMax,
        remaining: parsedTotal.value,
        valid: false,
        error: firstFieldError,
        fieldErrors,
      };
    }

    if (sumExceedsMax || !sumSafe) {
      return {
        payers: [],
        sum,
        sumSafe,
        sumExceedsMax: true,
        remaining: 0,
        valid: false,
        error: amountTooLargeMessage(currencyCode),
        fieldErrors,
      };
    }

    const remaining = parsedTotal.value - sum;
    return {
      payers,
      sum,
      sumSafe: true,
      sumExceedsMax: false,
      remaining,
      valid: parsedTotal.value > 0 && payers.length > 0 && remaining === 0,
      error:
        parsedTotal.value > 0 && remaining !== 0
          ? remaining > 0
            ? `Payers are short by ${formatMinorUnits(remaining, currencyCode)}`
            : `Payers exceed total by ${formatMinorUnits(Math.abs(remaining), currencyCode)}`
          : null,
      fieldErrors,
    };
  }, [multiPayerOpen, singlePayerId, parsedTotal.value, eligibleMembers, multiPayerInputs, currencyCode]);

  const splitValidation = useMemo(() => {
    const activeIds = eligibleMembers
      .filter((m) => selectedParticipants[m.userId])
      .map((m) => m.userId);

    if (activeIds.length === 0) {
      return {
        participants: [] as SplitParticipantInput[],
        preview: [] as Array<{ userId: string; amountOwed: number }>,
        fieldErrors: {} as Record<string, string>,
        sumExceedsMax: false,
        statusText: 'Select at least one participant',
        statusTone: 'danger' as 'neutral' | 'success' | 'warning' | 'danger',
        valid: false,
      };
    }

    const participants: SplitParticipantInput[] = [];
    const fieldErrors: Record<string, string> = {};
    let sumExceedsMax = false;
    let statusText = '';
    let statusTone: 'neutral' | 'success' | 'warning' | 'danger' = 'neutral';
    let valid = parsedTotal.value > 0 && parsedTotal.value <= MAX_AMOUNT_MINOR;

    if (splitMode === 'EQUAL') {
      for (const userId of activeIds) {
        participants.push({ userId, inputValue: null });
      }
      statusText = `Split equally across ${activeIds.length} member${activeIds.length === 1 ? '' : 's'}`;
      statusTone = 'neutral';
    } else if (splitMode === 'EXACT') {
      let sum = 0;
      let sumSafe = true;
      let firstFieldError: string | null = null;
      for (const userId of activeIds) {
        const raw = (exactInputs[userId] ?? '').trim();
        if (!raw) {
          participants.push({ userId, inputValue: 0 });
          continue;
        }
        try {
          const minor = parseToMinorUnits(raw, currencyCode);
          const nextSum = sum + minor;
          if (!Number.isSafeInteger(nextSum)) {
            sumSafe = false;
            sumExceedsMax = true;
          } else {
            sum = nextSum;
            if (sum > MAX_AMOUNT_MINOR) {
              sumExceedsMax = true;
            }
          }
          participants.push({ userId, inputValue: minor });
        } catch (err) {
          const memberLabel =
            eligibleMembers.find((m) => m.userId === userId)?.displayName ?? 'member';
          const msg = err instanceof Error ? err.message : 'Please enter a valid amount.';
          fieldErrors[userId] = msg;
          if (!firstFieldError) {
            firstFieldError = `${memberLabel}: ${msg}`;
          }
        }
      }

      if (firstFieldError) {
        return {
          participants: [],
          preview: [],
          fieldErrors,
          sumExceedsMax,
          statusText: firstFieldError,
          statusTone: 'danger' as const,
          valid: false,
        };
      }

      if (sumExceedsMax || !sumSafe) {
        return {
          participants: [],
          preview: [],
          fieldErrors,
          sumExceedsMax: true,
          statusText: amountTooLargeMessage(currencyCode),
          statusTone: 'danger' as const,
          valid: false,
        };
      }

      const diff = parsedTotal.value - sum;
      valid = parsedTotal.value > 0 && diff === 0;
      if (parsedTotal.value === 0) {
        statusText =
          sum > 0
            ? `Entered ${formatMinorUnits(sum, currencyCode)} — enter total amount above`
            : 'Enter total amount and exact shares';
        statusTone = 'neutral';
      } else if (diff === 0) {
        statusText = `Exact total matched (${formatMinorUnits(sum, currencyCode)})`;
        statusTone = 'success';
      } else if (diff > 0) {
        statusText = `${formatMinorUnits(diff, currencyCode)} left to assign`;
        statusTone = 'warning';
      } else {
        statusText = `Over by ${formatMinorUnits(Math.abs(diff), currencyCode)}`;
        statusTone = 'danger';
      }
    } else if (splitMode === 'PERCENTAGE') {
      let bpsSum = 0;
      let bpsOverflow = false;
      let firstFieldError: string | null = null;
      for (const userId of activeIds) {
        const raw = (percentInputs[userId] ?? '').trim();
        if (raw.includes(',')) {
          const msg = 'Commas are not supported. Use a dot (.) for decimals, e.g., 4.05.';
          fieldErrors[userId] = msg;
          if (!firstFieldError) firstFieldError = msg;
          continue;
        }
        const bps = parseDecimalToScaledInt(raw, 100);
        if (bps === null) {
          const msg = 'Percentages support up to 2 decimal places';
          fieldErrors[userId] = msg;
          if (!firstFieldError) firstFieldError = msg;
          continue;
        }
        const nextBpsSum = bpsSum + bps;
        if (!Number.isSafeInteger(nextBpsSum)) {
          bpsOverflow = true;
        } else {
          bpsSum = nextBpsSum;
        }
        participants.push({ userId, inputValue: bps });
      }
      if (firstFieldError) {
        return {
          participants: [],
          preview: [],
          fieldErrors,
          sumExceedsMax: false,
          statusText: firstFieldError,
          statusTone: 'danger' as const,
          valid: false,
        };
      }
      if (bpsOverflow) {
        return {
          participants: [],
          preview: [],
          fieldErrors,
          sumExceedsMax: true,
          statusText: 'Percentages exceed maximum allowed value',
          statusTone: 'danger' as const,
          valid: false,
        };
      }
      const diffBps = 10000 - bpsSum;
      valid = parsedTotal.value > 0 && diffBps === 0;
      if (diffBps === 0) {
        statusText = '100.00% allocated';
        statusTone = parsedTotal.value > 0 ? 'success' : 'neutral';
      } else if (diffBps > 0) {
        statusText = `${(diffBps / 100).toFixed(2)}% remaining`;
        statusTone = parsedTotal.value === 0 ? 'neutral' : 'warning';
      } else {
        statusText = `Over by ${(Math.abs(diffBps) / 100).toFixed(2)}%`;
        statusTone = 'danger';
      }
    } else if (splitMode === 'SHARES') {
      let totalShares = 0;
      let sharesOverflow = false;
      let firstFieldError: string | null = null;
      for (const userId of activeIds) {
        const raw = (shareInputs[userId] ?? '').trim();
        if (raw.includes(',')) {
          const msg = 'Commas are not supported. Use a dot (.) for decimals, e.g., 4.05.';
          fieldErrors[userId] = msg;
          if (!firstFieldError) firstFieldError = msg;
          continue;
        }
        const weight = parseDecimalToScaledInt(raw, 100);
        if (weight === null) {
          const msg = 'Shares support up to 2 decimal places (e.g., 1, 1.5, 2)';
          fieldErrors[userId] = msg;
          if (!firstFieldError) firstFieldError = msg;
          continue;
        }
        const nextShares = totalShares + weight;
        if (!Number.isSafeInteger(nextShares)) {
          sharesOverflow = true;
        } else {
          totalShares = nextShares;
        }
        participants.push({ userId, inputValue: weight });
      }
      if (firstFieldError) {
        return {
          participants: [],
          preview: [],
          fieldErrors,
          sumExceedsMax: false,
          statusText: firstFieldError,
          statusTone: 'danger' as const,
          valid: false,
        };
      }
      if (sharesOverflow) {
        return {
          participants: [],
          preview: [],
          fieldErrors,
          sumExceedsMax: true,
          statusText: 'Shares are too large.',
          statusTone: 'danger' as const,
          valid: false,
        };
      }
      valid = parsedTotal.value > 0 && totalShares > 0;
      statusText =
        totalShares > 0
          ? `${(totalShares / 100).toFixed(totalShares % 100 === 0 ? 0 : 2)} total shares`
          : 'Give at least one person a share greater than 0';
      statusTone = totalShares > 0 ? 'neutral' : 'danger';
    }

    let preview: Array<{ userId: string; amountOwed: number }> = [];
    if (valid && parsedTotal.value > 0) {
      try {
        preview = computeExpenseSplits({
          expenseId: editingExpense?.id ?? draftExpenseId,
          totalAmount: parsedTotal.value,
          splitMode,
          participants,
        });
      } catch {
        valid = false;
        statusTone = 'danger';
      }
    }

    return { participants, preview, fieldErrors, sumExceedsMax, statusText, statusTone, valid };
  }, [
    eligibleMembers,
    selectedParticipants,
    splitMode,
    exactInputs,
    percentInputs,
    shareInputs,
    parsedTotal.value,
    currencyCode,
    editingExpense?.id,
    draftExpenseId,
  ]);

  if (!open) return null;

  const handleToggleMultiPayer = () => {
    if (!multiPayerOpen) {
      // Pre-fill single payer with full amount when expanding multi-payer editor
      setMultiPayerInputs({
        [singlePayerId]: amountInput.trim(),
      });
    }
    setMultiPayerOpen((v) => !v);
  };

  const handleSplitModeChange = (nextMode: SplitMode) => {
    setSplitMode(nextMode);
    if (nextMode === 'PERCENTAGE') {
      const activeIds = eligibleMembers.filter((m) => selectedParticipants[m.userId]).map((m) => m.userId);
      const anyFilled = activeIds.some((id) => (percentInputs[id] ?? '').trim().length > 0);
      if (!anyFilled && activeIds.length > 0) {
        const base = Math.floor(10000 / activeIds.length);
        let rem = 10000 - base * activeIds.length;
        const next: Record<string, string> = {};
        for (const id of activeIds) {
          const bps = base + (rem > 0 ? 1 : 0);
          if (rem > 0) rem -= 1;
          next[id] = String(bps / 100);
        }
        setPercentInputs(next);
      }
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError('Please enter a description for this expense.');
      return;
    }
    if (parsedTotal.error || parsedTotal.value <= 0 || parsedTotal.value > MAX_AMOUNT_MINOR) {
      setError(parsedTotal.error ?? 'Please enter an amount greater than zero.');
      return;
    }
    if (!payerValidation.valid) {
      setError(payerValidation.error ?? 'The amounts paid must add up to the total.');
      return;
    }
    if (!splitValidation.valid) {
      setError(splitValidation.statusText);
      return;
    }

    setSubmitting(true);
    setError(null);
    setConflict(null);

    try {
      let saved: Expense;
      if (editingExpense && expectedVersion !== null) {
        const res = await api.updateExpense(groupId, editingExpense.id, {
          title: trimmedTitle,
          totalAmount: parsedTotal.value,
          currencyCode,
          expenseDate,
          notes: notes.trim(),
          splitMode,
          payers: payerValidation.payers,
          participants: splitValidation.participants,
          expectedVersion,
        });
        saved = res.expense;
      } else {
        const res = await api.createExpense(groupId, {
          id: draftExpenseId,
          title: trimmedTitle,
          totalAmount: parsedTotal.value,
          currencyCode,
          expenseDate,
          notes: notes.trim(),
          splitMode,
          payers: payerValidation.payers,
          participants: splitValidation.participants,
        });
        saved = res.expense;
      }
      await onSaved(saved);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'CONFLICT_VERSION') {
        const details = err.details as VersionConflictDetails | undefined;
        if (details?.currentExpense) {
          setConflict(details);
        } else {
          setError(err.message);
        }
      } else {
        setError(err instanceof ApiClientError ? err.message : 'Unable to save expense.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="expense-modal-title"
        className="modal-panel"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-4 border-b border-[var(--border)] flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 id="expense-modal-title" className="text-[16px] font-semibold text-[var(--text)]">
              {editingExpense ? 'Edit expense' : 'Add expense'}
            </h2>
            <p className="text-[12px] text-[var(--text-muted)] mt-0.5">
              {editingExpense
                ? 'Changes are saved to edit history'
                : 'Defaults to paid by you and split equally'}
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

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* 409 Optimistic Concurrency Conflict Banner (FR-SYNC-02) */}
          {conflict && (
            <div className="notice-warning p-3.5 space-y-2.5" role="alert">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-[var(--status-warning-icon)] shrink-0 mt-0.5" />
                <div className="text-[13px]">
                  <div className="font-semibold text-[var(--status-warning-text)]">
                    Updated by {conflict.lastEditorName} — reload latest changes
                  </div>
                  <p className="text-[12px] text-[var(--status-warning-text)] mt-0.5">
                    This expense was just updated to{' '}
                    {formatMinorUnits(
                      conflict.currentExpense.totalAmount,
                      conflict.currentExpense.currencyCode,
                    )}
                    . Reload the latest details so you don&apos;t overwrite their changes.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => hydrateFromExpense(conflict.currentExpense)}
                className="btn btn-primary btn-sm"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Reload latest changes</span>
              </button>
            </div>
          )}

          {/* Amount + Currency */}
          <div className="grid grid-cols-[104px_minmax(0,1fr)] sm:grid-cols-[120px_minmax(0,1fr)] gap-3">
            <div>
              <label
                htmlFor="exp-currency"
                className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1"
              >
                Currency
              </label>
              <select
                id="exp-currency"
                value={currencyCode}
                onChange={(e) => {
                  setCurrencyCode(e.target.value);
                  setError(null);
                }}
                className="field-select tabular"
              >
                {CURATED_CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} ({c.symbol.trim()})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="exp-amount"
                className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1"
              >
                Total amount
              </label>
              <input
                id="exp-amount"
                type="text"
                inputMode="decimal"
                required
                value={amountInput}
                onChange={(e) => {
                  setAmountInput(e.target.value);
                  setError(null);
                }}
                placeholder={currencyPlaceholder}
                aria-invalid={Boolean(parsedTotal.error)}
                aria-describedby={parsedTotal.error ? 'exp-amount-error' : undefined}
                className="field-input tabular text-[16px] font-semibold"
                autoFocus
              />
              {parsedTotal.error && (
                <p
                  id="exp-amount-error"
                  role="alert"
                  className="text-[12px] text-[var(--status-danger-fg)] mt-1"
                >
                  {parsedTotal.error}
                </p>
              )}
            </div>
          </div>

          {/* Description + Date */}
          <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_168px] gap-3">
            <div>
              <label
                htmlFor="exp-title"
                className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1"
              >
                Description
              </label>
              <input
                id="exp-title"
                type="text"
                required
                maxLength={120}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Dinner at Time Out, Airport taxi"
                className="field-input"
              />
            </div>

            <div>
              <label
                htmlFor="exp-date"
                className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1"
              >
                Date
              </label>
              <input
                id="exp-date"
                type="date"
                required
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                className="field-input tabular"
              />
            </div>
          </div>

          {/* Paid By Section (Single default + collapsible Multi-Payer) */}
          <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[13px] font-semibold text-[var(--text)]">Paid by</span>
              <button
                type="button"
                onClick={handleToggleMultiPayer}
                className="btn btn-ghost btn-sm text-[var(--accent)]"
              >
                <Users className="w-3.5 h-3.5" />
                <span>{multiPayerOpen ? 'Switch to single payer' : 'Multiple payers'}</span>
              </button>
            </div>

            {!multiPayerOpen ? (
              <select
                value={singlePayerId}
                onChange={(e) => setSinglePayerId(e.target.value)}
                className="field-select"
                aria-label="Paid by member"
              >
                {eligibleMembers.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.displayName}
                    {m.userId === currentUserId ? ' (You)' : ''}
                    {m.status === 'INVITED' ? ' · Invited' : ''}
                  </option>
                ))}
              </select>
            ) : (
              <div className="space-y-2">
                {eligibleMembers.map((m) => {
                  const rowError = payerValidation.fieldErrors[m.userId];
                  const hasPayerError =
                    Boolean(rowError) ||
                    (payerValidation.sumExceedsMax &&
                      Boolean((multiPayerInputs[m.userId] ?? '').trim()));
                  return (
                    <div key={m.userId}>
                      <div className="grid grid-cols-[minmax(0,1fr)_116px] sm:grid-cols-[minmax(0,1fr)_130px] items-center gap-2">
                        <span className="text-[13px] text-[var(--text-secondary)] truncate">
                          {m.displayName}
                          {m.userId === currentUserId ? ' (You)' : ''}
                        </span>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={multiPayerInputs[m.userId] ?? ''}
                          onChange={(e) => {
                            setMultiPayerInputs((prev) => ({
                              ...prev,
                              [m.userId]: e.target.value,
                            }));
                            setError(null);
                          }}
                          placeholder={currencyPlaceholder}
                          aria-invalid={hasPayerError}
                          aria-describedby={
                            rowError
                              ? `exp-payer-err-${m.userId}`
                              : payerValidation.error
                                ? 'exp-payers-status'
                                : undefined
                          }
                          className="field-input tabular text-right"
                          aria-label={`Amount paid by ${m.displayName}`}
                        />
                      </div>
                      {rowError && (
                        <p
                          id={`exp-payer-err-${m.userId}`}
                          role="alert"
                          className="text-[11.5px] text-[var(--status-danger-text)] mt-1"
                        >
                          {rowError}
                        </p>
                      )}
                    </div>
                  );
                })}
                <div className="pt-1.5 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[12px] tabular">
                  <span className="text-[var(--text-muted)]">
                    Total paid:{' '}
                    {payerValidation.sumSafe
                      ? formatMinorUnits(payerValidation.sum, currencyCode)
                      : `>${formatMinorUnits(MAX_AMOUNT_MINOR, currencyCode)}`}
                  </span>
                  <span
                    id="exp-payers-status"
                    role={payerValidation.error ? 'alert' : undefined}
                    className={`font-medium ${
                      payerValidation.valid
                        ? 'text-[var(--status-success-fg)]'
                        : payerValidation.error
                          ? 'text-[var(--status-danger-fg)]'
                          : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {payerValidation.valid
                      ? 'Matches total'
                      : payerValidation.error ?? 'Enter payer amounts'}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Split Mode Switcher & Participants */}
          <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[13px] font-semibold text-[var(--text)]">Split</span>
              <span
                id="exp-split-status"
                role={splitValidation.statusTone === 'danger' ? 'alert' : undefined}
                className={`text-[12px] tabular font-medium ${
                  splitValidation.statusTone === 'success'
                    ? 'text-[var(--status-success-fg)]'
                    : splitValidation.statusTone === 'warning'
                      ? 'text-[var(--status-warning-fg)]'
                      : splitValidation.statusTone === 'danger'
                        ? 'text-[var(--status-danger-fg)]'
                        : 'text-[var(--text-muted)]'
                }`}
              >
                {splitValidation.statusText}
              </span>
            </div>

            <div className="seg-control grid-cols-4" role="tablist" aria-label="Split mode">
              {SPLIT_MODES.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  role="tab"
                  aria-selected={splitMode === m.value}
                  onClick={() => handleSplitModeChange(m.value)}
                  className={`seg-btn ${splitMode === m.value ? 'is-active' : ''}`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="space-y-2">
              {eligibleMembers.map((m) => {
                const checked = Boolean(selectedParticipants[m.userId]);
                const computed = splitValidation.preview.find((p) => p.userId === m.userId);
                const rowError = checked ? splitValidation.fieldErrors[m.userId] : undefined;

                return (
                  <div key={m.userId} className="py-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-2.5 min-w-0 flex-1 min-h-[44px] sm:min-h-[34px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setSelectedParticipants((prev) => ({
                              ...prev,
                              [m.userId]: e.target.checked,
                            }))
                          }
                          className="w-4 h-4 accent-[var(--accent)] shrink-0"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block text-[13px] text-[var(--text)] truncate">
                            {m.displayName}
                            {m.userId === currentUserId ? ' (You)' : ''}
                          </span>
                          {(splitMode === 'PERCENTAGE' || splitMode === 'SHARES') &&
                            checked &&
                            computed && (
                              <span className="block min-[480px]:hidden text-[11.5px] text-[var(--text-muted)] tabular">
                                {formatMinorUnits(computed.amountOwed, currencyCode)}
                              </span>
                            )}
                        </span>
                      </label>

                      {splitMode === 'EQUAL' && (
                        <span className="text-[13px] text-[var(--text-secondary)] tabular shrink-0">
                          {checked && computed
                            ? formatMinorUnits(computed.amountOwed, currencyCode)
                            : '—'}
                        </span>
                      )}

                      {splitMode === 'EXACT' && (
                        <input
                          type="text"
                          inputMode="decimal"
                          disabled={!checked}
                          value={exactInputs[m.userId] ?? ''}
                          onChange={(e) => {
                            setExactInputs((prev) => ({ ...prev, [m.userId]: e.target.value }));
                            setError(null);
                          }}
                          placeholder={currencyPlaceholder}
                          aria-invalid={
                            checked &&
                            (Boolean(rowError) ||
                              (splitValidation.sumExceedsMax &&
                                Boolean((exactInputs[m.userId] ?? '').trim())))
                          }
                          aria-describedby={
                            rowError
                              ? `exp-split-err-${m.userId}`
                              : checked && splitValidation.statusTone === 'danger'
                                ? 'exp-split-status'
                                : undefined
                          }
                          className="field-input tabular text-right w-[110px] sm:w-[124px] shrink-0 disabled:opacity-40"
                          aria-label={`Exact share for ${m.displayName}`}
                        />
                      )}

                      {splitMode === 'PERCENTAGE' && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <input
                            type="text"
                            inputMode="decimal"
                            disabled={!checked}
                            value={percentInputs[m.userId] ?? ''}
                            onChange={(e) => {
                              setPercentInputs((prev) => ({ ...prev, [m.userId]: e.target.value }));
                              setError(null);
                            }}
                            placeholder="0"
                            aria-invalid={Boolean(rowError)}
                            aria-describedby={
                              rowError
                                ? `exp-split-err-${m.userId}`
                                : checked && splitValidation.statusTone === 'danger'
                                  ? 'exp-split-status'
                                  : undefined
                            }
                            className="field-input tabular text-right w-[74px] sm:w-[86px] shrink-0 disabled:opacity-40"
                            aria-label={`Percentage share for ${m.displayName}`}
                          />
                          <span className="text-[12px] text-[var(--text-muted)] w-3.5 text-center shrink-0">
                            %
                          </span>
                          {checked && computed && (
                            <span className="hidden min-[480px]:inline-block text-[12px] text-[var(--text-muted)] tabular w-[72px] text-right shrink-0">
                              {formatMinorUnits(computed.amountOwed, currencyCode)}
                            </span>
                          )}
                        </div>
                      )}

                      {splitMode === 'SHARES' && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <input
                            type="text"
                            inputMode="decimal"
                            disabled={!checked}
                            value={shareInputs[m.userId] ?? ''}
                            onChange={(e) => {
                              setShareInputs((prev) => ({ ...prev, [m.userId]: e.target.value }));
                              setError(null);
                            }}
                            placeholder="1"
                            aria-invalid={Boolean(rowError)}
                            aria-describedby={
                              rowError
                                ? `exp-split-err-${m.userId}`
                                : checked && splitValidation.statusTone === 'danger'
                                  ? 'exp-split-status'
                                  : undefined
                            }
                            className="field-input tabular text-right w-[68px] sm:w-[76px] shrink-0 disabled:opacity-40"
                            aria-label={`Shares for ${m.displayName}`}
                          />
                          <span className="text-[12px] text-[var(--text-muted)] w-3.5 text-center shrink-0">
                            ×
                          </span>
                          {checked && computed && (
                            <span className="hidden min-[480px]:inline-block text-[12px] text-[var(--text-muted)] tabular w-[72px] text-right shrink-0">
                              {formatMinorUnits(computed.amountOwed, currencyCode)}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {rowError && (
                      <p
                        id={`exp-split-err-${m.userId}`}
                        role="alert"
                        className="text-[11.5px] text-[var(--status-danger-text)] mt-1"
                      >
                        {rowError}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Optional Notes */}
          <div>
            <label
              htmlFor="exp-notes"
              className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1"
            >
              Notes (optional)
            </label>
            <textarea
              id="exp-notes"
              maxLength={500}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Receipt reference, tax/tip note, or context..."
              className="field-textarea"
            />
          </div>

          {error && (
            <div className="notice-danger px-3 py-2.5 text-[13px]" role="alert">
              {error}
            </div>
          )}

          {/* Footer Buttons */}
          <div className="pt-3 border-t border-[var(--border)] flex items-center justify-end gap-2 modal-footer-safe">
            <button type="button" onClick={onClose} className="btn btn-secondary">
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                submitting ||
                Boolean(parsedTotal.error) ||
                parsedTotal.value <= 0 ||
                parsedTotal.value > MAX_AMOUNT_MINOR ||
                !payerValidation.valid ||
                !splitValidation.valid
              }
              className="btn btn-primary"
            >
              <Check className="w-4 h-4" />
              <span>
                {submitting
                  ? 'Saving...'
                  : editingExpense
                    ? 'Save changes'
                    : 'Add expense'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
