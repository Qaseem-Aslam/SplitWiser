import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  CURATED_CURRENCIES,
  MAX_AMOUNT_MINOR,
  PAYOUT_METHOD_LABELS,
  amountTooLargeMessage,
  formatMinorUnits,
  getCurrency,
  parseToMinorUnits,
  type CurrencyBalanceBreakdown,
  type GroupMember,
  type PayoutMethod,
  type Settlement,
  type SettlementPaymentMethod,
} from '@splitwiser/shared';
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  Building2,
  Check,
  Copy,
  Landmark,
  RefreshCw,
  Star,
  X,
} from 'lucide-react';
import { api, ApiClientError } from '../api/client.js';
import { copyTextToClipboard, generateIdempotencyKey } from '../utils/format.js';

export interface SettlePreset {
  fromUserId: string;
  toUserId: string;
  currencyCode: string;
  amountMinor: number;
}

interface SettleUpModalProps {
  open: boolean;
  groupId: string;
  defaultCurrency: string;
  members: GroupMember[];
  currentUserId: string;
  initialBalances: CurrencyBalanceBreakdown[];
  initialPendingSettlements: Settlement[];
  preset: SettlePreset | null;
  onClose: () => void;
  onRecorded: (settlement: Settlement, duplicateWarning: boolean) => Promise<void>;
  onNotify: (message: string, tone?: 'default' | 'success' | 'error') => void;
}

export function SettleUpModal({
  open,
  groupId,
  defaultCurrency,
  members,
  currentUserId,
  initialBalances,
  initialPendingSettlements,
  preset,
  onClose,
  onRecorded,
  onNotify,
}: SettleUpModalProps) {
  const otherMembers = useMemo(
    () => members.filter((m) => m.userId !== currentUserId),
    [members, currentUserId],
  );

  // Direction: 'PAY' means currentUser -> counterparty; 'RECEIVE' means counterparty -> currentUser
  const [direction, setDirection] = useState<'PAY' | 'RECEIVE'>('PAY');
  const [counterpartyId, setCounterpartyId] = useState<string>('');
  const [currencyCode, setCurrencyCode] = useState<string>(defaultCurrency);
  const [amountInput, setAmountInput] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<SettlementPaymentMethod>('BANK_TRANSFER');
  const [selectedPayoutLabel, setSelectedPayoutLabel] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => generateIdempotencyKey());

  // Fresh balance state (mandatory FR-SYNC-04 pre-settle refresh)
  const [balances, setBalances] = useState<CurrencyBalanceBreakdown[]>(initialBalances);
  const [pendingSettlements, setPendingSettlements] = useState<Settlement[]>(initialPendingSettlements);
  const [refreshingBalances, setRefreshingBalances] = useState(false);
  const [balancesChangedNotice, setBalancesChangedNotice] = useState(false);

  // Recipient payout methods (FR-PAY-05)
  const [recipientPayouts, setRecipientPayouts] = useState<PayoutMethod[]>([]);
  const [loadingPayouts, setLoadingPayouts] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fromUserId = direction === 'PAY' ? currentUserId : counterpartyId;
  const toUserId = direction === 'PAY' ? counterpartyId : currentUserId;

  const findSuggestedAmount = (
    list: CurrencyBalanceBreakdown[],
    fromId: string,
    toId: string,
    curr: string,
  ): number => {
    const breakdown = list.find((b) => b.currencyCode === curr);
    if (!breakdown) return 0;
    const transfer = breakdown.activeTransfers.find(
      (t) => t.fromUserId === fromId && t.toUserId === toId,
    );
    return transfer?.amount ?? 0;
  };

  // Initialize form & execute mandatory pre-settle refresh (FR-SYNC-04)
  useEffect(() => {
    if (!open) return;

    setError(null);
    setNote('');
    setPaymentMethod('BANK_TRANSFER');
    setBalancesChangedNotice(false);
    setIdempotencyKey(generateIdempotencyKey());

    let initDir: 'PAY' | 'RECEIVE' = 'PAY';
    let initCounterparty = otherMembers[0]?.userId ?? '';
    let initCurrency = defaultCurrency;
    let initAmount = 0;

    if (preset) {
      if (preset.fromUserId === currentUserId) {
        initDir = 'PAY';
        initCounterparty = preset.toUserId;
      } else {
        initDir = 'RECEIVE';
        initCounterparty = preset.fromUserId;
      }
      initCurrency = preset.currencyCode;
      initAmount = preset.amountMinor;
    } else {
      // Auto-pick first active transfer involving current user
      for (const b of initialBalances) {
        const myTransfer = b.activeTransfers.find(
          (t) => t.fromUserId === currentUserId || t.toUserId === currentUserId,
        );
        if (myTransfer) {
          if (myTransfer.fromUserId === currentUserId) {
            initDir = 'PAY';
            initCounterparty = myTransfer.toUserId;
          } else {
            initDir = 'RECEIVE';
            initCounterparty = myTransfer.fromUserId;
          }
          initCurrency = b.currencyCode;
          initAmount = myTransfer.amount;
          break;
        }
      }
    }

    setDirection(initDir);
    setCounterpartyId(initCounterparty);
    setCurrencyCode(initCurrency);
    setAmountInput(
      initAmount > 0 ? formatMinorUnits(initAmount, initCurrency, { plainNumber: true }) : '',
    );
    setBalances(initialBalances);
    setPendingSettlements(initialPendingSettlements);

    // Mandatory pre-settle refresh (FR-SYNC-04)
    let active = true;
    setRefreshingBalances(true);
    api
      .getGroupBalances(groupId)
      .then((fresh) => {
        if (!active) return;
        setBalances(fresh.balances);
        setPendingSettlements(fresh.pendingSettlements);

        const fId = initDir === 'PAY' ? currentUserId : initCounterparty;
        const tId = initDir === 'PAY' ? initCounterparty : currentUserId;
        const freshSuggested = findSuggestedAmount(fresh.balances, fId, tId, initCurrency);
        if (freshSuggested !== initAmount) {
          setBalancesChangedNotice(true);
          if (freshSuggested > 0) {
            setAmountInput(formatMinorUnits(freshSuggested, initCurrency, { plainNumber: true }));
          }
        }
      })
      .catch(() => {
        // Non-blocking fallback to initial balances
      })
      .finally(() => {
        if (active) setRefreshingBalances(false);
      });

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, groupId, preset]);

  // Fetch recipient's payout details whenever `toUserId` changes (FR-PAY-05)
  useEffect(() => {
    if (!open || !toUserId) return;
    let active = true;
    setLoadingPayouts(true);
    api
      .getPeerPayoutMethods(toUserId)
      .then((res) => {
        if (!active) return;
        const sorted = [...res.payoutMethods].sort(
          (a, b) => Number(b.isPreferred) - Number(a.isPreferred),
        );
        setRecipientPayouts(sorted);
        const preferred = sorted[0];
        setSelectedPayoutLabel(
          preferred
            ? preferred.label || PAYOUT_METHOD_LABELS[preferred.methodType]
            : '',
        );
      })
      .catch(() => {
        if (active) setRecipientPayouts([]);
      })
      .finally(() => {
        if (active) setLoadingPayouts(false);
      });

    return () => {
      active = false;
    };
  }, [open, toUserId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const selectedBreakdown = useMemo(
    () => balances.find((b) => b.currencyCode === currencyCode) ?? null,
    [balances, currencyCode],
  );

  const suggestedMinor = useMemo(
    () => findSuggestedAmount(balances, fromUserId, toUserId, currencyCode),
    [balances, fromUserId, toUserId, currencyCode],
  );

  const duplicatePending = useMemo(
    () =>
      pendingSettlements.filter(
        (s) =>
          s.currencyCode === currencyCode &&
          ((s.fromUserId === fromUserId && s.toUserId === toUserId) ||
            (s.fromUserId === toUserId && s.toUserId === fromUserId)),
      ),
    [pendingSettlements, currencyCode, fromUserId, toUserId],
  );

  const currencyInfo = getCurrency(currencyCode);
  const currencyPlaceholder =
    currencyInfo?.exponent === 0
      ? '0'
      : currencyInfo?.exponent === 3
        ? '0.000'
        : '0.00';

  const parsedAmount = useMemo(() => {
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
        error: err instanceof Error ? err.message : 'Invalid amount.',
      };
    }
  }, [amountInput, currencyCode]);

  const availableCurrencies = useMemo(() => {
    const codes = new Set<string>([defaultCurrency, currencyCode]);
    for (const b of balances) codes.add(b.currencyCode);
    const prioritized = CURATED_CURRENCIES.filter((c) => codes.has(c.code));
    const others = CURATED_CURRENCIES.filter((c) => !codes.has(c.code));
    return [...prioritized, ...others];
  }, [balances, defaultCurrency, currencyCode]);

  if (!open) return null;

  const recipientMember = members.find((m) => m.userId === toUserId);
  const counterpartyMember = members.find((m) => m.userId === counterpartyId);

  const handleCopy = async (key: string, text: string, label: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      onNotify(`Copied ${label}`, 'success');
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    }
  };

  const handleSelectCounterpartyOrDirection = (
    nextDir: 'PAY' | 'RECEIVE',
    nextCounterparty: string,
    nextCurrency: string,
  ) => {
    setDirection(nextDir);
    setCounterpartyId(nextCounterparty);
    setCurrencyCode(nextCurrency);
    setError(null);
    const fId = nextDir === 'PAY' ? currentUserId : nextCounterparty;
    const tId = nextDir === 'PAY' ? nextCounterparty : currentUserId;
    const suggested = findSuggestedAmount(balances, fId, tId, nextCurrency);
    if (suggested > 0) {
      setAmountInput(formatMinorUnits(suggested, nextCurrency, { plainNumber: true }));
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!counterpartyId) {
      setError('Please select a group member.');
      return;
    }
    if (parsedAmount.error || parsedAmount.value <= 0 || parsedAmount.value > MAX_AMOUNT_MINOR) {
      setError(parsedAmount.error ?? 'Please enter a valid settlement amount.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await api.createSettlement(groupId, {
        fromUserId,
        toUserId,
        amount: parsedAmount.value,
        currencyCode,
        paymentMethod,
        payoutMethodLabel:
          paymentMethod === 'BANK_TRANSFER' && selectedPayoutLabel
            ? selectedPayoutLabel
            : null,
        note: note.trim(),
        idempotencyKey,
      });
      await onRecorded(res.settlement, res.duplicatePendingWarning);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'IDEMPOTENCY_KEY_MISMATCH') {
        setIdempotencyKey(generateIdempotencyKey());
        setError(
          'An earlier settlement attempt already went through with different details. We refreshed your balances and pending settlements — please review them above before submitting again.',
        );
        setRefreshingBalances(true);
        try {
          const fresh = await api.getGroupBalances(groupId);
          setBalances(fresh.balances);
          setPendingSettlements(fresh.pendingSettlements);
          setBalancesChangedNotice(true);
        } catch {
          // Keep the inline mismatch error visible even if the refresh fails
        } finally {
          setRefreshingBalances(false);
        }
      } else {
        setError(
          err instanceof ApiClientError ? err.message : 'Unable to record settlement.',
        );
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
        aria-labelledby="settle-modal-title"
        className="modal-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-5 py-4 border-b border-[var(--border)] flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 id="settle-modal-title" className="text-[16px] font-semibold text-[var(--text)]">
              Settle up
            </h2>
            <p className="text-[12px] text-[var(--text-muted)] mt-0.5">
              Balances update once {counterpartyMember?.displayName ?? 'the other person'} confirms
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn btn-ghost btn-sm min-w-[44px] min-h-[44px] lg:min-w-0 lg:min-h-0 shrink-0"
            aria-label="Close settle up"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {refreshingBalances && (
            <div className="notice-info px-3 py-2 text-[12px] flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>Refreshing latest balances before settling...</span>
            </div>
          )}

          {balancesChangedNotice && !refreshingBalances && (
            <div className="notice-info px-3 py-2 text-[12px]">
              Balances updated just now to reflect recent group changes.
            </div>
          )}

          {selectedBreakdown?.integrityError && (
            <div className="notice-danger p-3 text-[12px] flex items-start gap-2" role="alert">
              <AlertTriangle className="w-4 h-4 text-[var(--status-danger-fg)] shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-semibold text-[var(--status-danger-text)]">
                  Suggested balances for {currencyCode} are unavailable
                </div>
                <p className="text-[var(--status-danger-text)] leading-relaxed">
                  {selectedBreakdown.integrityError} Other currencies in this group are unaffected.
                </p>
              </div>
            </div>
          )}

          {duplicatePending.length > 0 && (
            <div className="notice-warning p-3 text-[12px] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-[var(--status-warning-icon)] shrink-0 mt-0.5" />
              <div>
                <strong>Pending settlement already exists</strong> between you and{' '}
                {counterpartyMember?.displayName ?? 'this member'} in {currencyCode} (
                {formatMinorUnits(duplicatePending[0]!.amount, currencyCode)}). Confirm or
                cancel it first unless you intentionally made a second payment.
              </div>
            </div>
          )}

          {otherMembers.length === 0 ? (
            <div className="notice-info p-4 text-[13px]">
              Add at least one other member to this group before recording a settlement.
            </div>
          ) : (
            <>
              {/* Direction Segmented Control */}
              <div className="seg-control grid-cols-2" role="tablist" aria-label="Settlement direction">
                <button
                  type="button"
                  role="tab"
                  aria-selected={direction === 'PAY'}
                  onClick={() =>
                    handleSelectCounterpartyOrDirection('PAY', counterpartyId, currencyCode)
                  }
                  className={`seg-btn ${direction === 'PAY' ? 'is-active' : ''}`}
                >
                  I paid someone
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={direction === 'RECEIVE'}
                  onClick={() =>
                    handleSelectCounterpartyOrDirection('RECEIVE', counterpartyId, currencyCode)
                  }
                  className={`seg-btn ${direction === 'RECEIVE' ? 'is-active' : ''}`}
                >
                  Someone paid me
                </button>
              </div>

              {/* Counterparty & Currency */}
              <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_130px] gap-3">
                <div>
                  <label
                    htmlFor="settle-counterparty"
                    className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1"
                  >
                    {direction === 'PAY' ? 'Recipient' : 'Payer'}
                  </label>
                  <select
                    id="settle-counterparty"
                    value={counterpartyId}
                    onChange={(e) =>
                      handleSelectCounterpartyOrDirection(direction, e.target.value, currencyCode)
                    }
                    className="field-select"
                  >
                    {otherMembers.map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {m.displayName}
                        {m.status === 'INVITED' ? ' (Invited)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="settle-currency"
                    className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1"
                  >
                    Currency
                  </label>
                  <select
                    id="settle-currency"
                    value={currencyCode}
                    onChange={(e) =>
                      handleSelectCounterpartyOrDirection(direction, counterpartyId, e.target.value)
                    }
                    className="field-select tabular"
                  >
                    {availableCurrencies.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code} ({c.symbol.trim()})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Amount with Copy button + Suggested shortcut */}
              <div>
                <div className="flex items-center justify-between flex-wrap gap-1.5 mb-1">
                  <label
                    htmlFor="settle-amount"
                    className="text-[12px] font-medium text-[var(--text-secondary)]"
                  >
                    Amount ({currencyCode})
                  </label>
                  {suggestedMinor > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setAmountInput(
                          formatMinorUnits(suggestedMinor, currencyCode, { plainNumber: true }),
                        )
                      }
                      className="text-[12px] font-medium text-[var(--accent)] hover:underline tabular cursor-pointer py-1.5"
                    >
                      Suggested: {formatMinorUnits(suggestedMinor, currencyCode)}
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    id="settle-amount"
                    type="text"
                    inputMode="decimal"
                    required
                    value={amountInput}
                    onChange={(e) => {
                      setAmountInput(e.target.value);
                      setError(null);
                    }}
                    placeholder={currencyPlaceholder}
                    aria-invalid={Boolean(parsedAmount.error)}
                    aria-describedby={parsedAmount.error ? 'settle-amount-error' : undefined}
                    className="field-input tabular text-[16px] font-semibold flex-1 min-w-0"
                  />
                  {parsedAmount.value > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(
                          'amount',
                          formatMinorUnits(parsedAmount.value, currencyCode, { plainNumber: true }),
                          `amount ${formatMinorUnits(parsedAmount.value, currencyCode)}`,
                        )
                      }
                      className="btn btn-secondary shrink-0"
                    >
                      {copiedKey === 'amount' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[var(--status-success-fg)]" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>
                            Copy<span className="hidden min-[380px]:inline"> amount</span>
                          </span>
                        </>
                      )}
                    </button>
                  )}
                </div>

                {parsedAmount.error && (
                  <p
                    id="settle-amount-error"
                    role="alert"
                    className="text-[12px] text-[var(--status-danger-fg)] mt-1"
                  >
                    {parsedAmount.error}
                  </p>
                )}

                {suggestedMinor > 0 && parsedAmount.value > suggestedMinor && (
                  <div className="mt-2 notice-warning px-3 py-2 text-[12px] flex items-start gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 text-[var(--status-warning-icon)] shrink-0 mt-0.5" />
                    <span>
                      This amount exceeds the suggested balance of{' '}
                      <strong className="tabular">
                        {formatMinorUnits(suggestedMinor, currencyCode)}
                      </strong>
                      . Confirming it will reverse the remaining balance.
                    </span>
                  </div>
                )}
              </div>

              {/* Recipient's Payout Details Card (FR-PAY-05) */}
              <div className="rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold text-[var(--text)] inline-flex items-center gap-1.5">
                    <Landmark className="w-4 h-4 text-[var(--accent)]" />
                    <span>
                      {recipientMember?.userId === currentUserId
                        ? 'Your payment details'
                        : `${recipientMember?.displayName ?? 'Recipient'}'s payment details`}
                    </span>
                  </span>
                  {loadingPayouts && (
                    <span className="text-[12px] text-[var(--text-muted)]">Loading...</span>
                  )}
                </div>

                {!loadingPayouts && recipientPayouts.length === 0 && (
                  <p className="text-[12px] text-[var(--text-muted)] leading-relaxed">
                    {recipientMember?.displayName ?? 'This member'} has not added bank or wallet details yet. You can settle via Cash or record a Bank Transfer after sending money directly.
                  </p>
                )}

                {!loadingPayouts && recipientPayouts.length > 0 && (
                  <div className="space-y-2">
                    {recipientPayouts.map((pm) => {
                      const pmName = pm.label || PAYOUT_METHOD_LABELS[pm.methodType];
                      const isPicked =
                        paymentMethod === 'BANK_TRANSFER' && selectedPayoutLabel === pmName;
                      const selectBankMethod = () => {
                        setSelectedPayoutLabel(pmName);
                        setPaymentMethod('BANK_TRANSFER');
                      };
                      return (
                        <div
                          key={pm.id}
                          role="button"
                          tabIndex={0}
                          aria-pressed={isPicked}
                          onClick={selectBankMethod}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              selectBankMethod();
                            }
                          }}
                          className={`rounded-[8px] border p-3 bg-[var(--surface)] cursor-pointer transition-colors ${
                            isPicked ? 'border-[var(--accent)]' : 'border-[var(--border)]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-[13px] font-semibold text-[var(--text)]">
                                  {pmName}
                                </span>
                                {pm.isPreferred && (
                                  <span className="pill pill-accent">
                                    <Star className="w-3 h-3 fill-current" />
                                    Preferred
                                  </span>
                                )}
                              </div>
                              <div className="text-[12px] text-[var(--text-muted)] mt-0.5">
                                {PAYOUT_METHOD_LABELS[pm.methodType]}
                                {pm.institutionName ? ` · ${pm.institutionName}` : ''} ·{' '}
                                {pm.accountHolderName}
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleCopy(pm.id, pm.accountIdentifier, pmName);
                              }}
                              onKeyDown={(e) => e.stopPropagation()}
                              className="btn btn-secondary btn-sm shrink-0"
                            >
                              {copiedKey === pm.id ? (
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

                          <div className="mt-2 mono text-[13px] text-[var(--text)] bg-[var(--surface-subtle)] border border-[var(--border)] rounded-[6px] px-2.5 py-1.5 break-all">
                            {pm.accountIdentifier}
                          </div>
                          {pm.notes && (
                            <p className="text-[12px] text-[var(--text-muted)] mt-1.5">{pm.notes}</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Payment Method */}
              <div>
                <span className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1.5">
                  Payment method
                </span>
                <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('BANK_TRANSFER')}
                    className={`btn ${
                      paymentMethod === 'BANK_TRANSFER' ? 'btn-primary' : 'btn-secondary'
                    }`}
                  >
                    <Building2 className="w-4 h-4" />
                    <span>Bank Transfer</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('CASH')}
                    className={`btn ${
                      paymentMethod === 'CASH' ? 'btn-primary' : 'btn-secondary'
                    }`}
                  >
                    <Banknote className="w-4 h-4" />
                    <span>Cash</span>
                  </button>
                </div>
              </div>

              {/* Optional Note */}
              <div>
                <label
                  htmlFor="settle-note"
                  className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1"
                >
                  Note / reference (optional)
                </label>
                <input
                  id="settle-note"
                  type="text"
                  maxLength={300}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g., Wise ref #4482, paid in cash at dinner"
                  className="field-input"
                />
              </div>

              {error && (
                <div className="notice-danger px-3 py-2.5 text-[13px]" role="alert">
                  {error}
                </div>
              )}

              <div className="pt-3 border-t border-[var(--border)] flex items-center justify-between gap-3 modal-footer-safe">
                <div className="text-[12px] text-[var(--text-muted)] hidden sm:flex items-center gap-1 min-w-0">
                  <span className="truncate">
                    {direction === 'PAY' ? 'You' : counterpartyMember?.displayName}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {direction === 'PAY' ? counterpartyMember?.displayName : 'You'}
                  </span>
                </div>
                <div className="flex items-center gap-2 ml-auto">
                  <button type="button" onClick={onClose} className="btn btn-secondary">
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={
                      submitting ||
                      !counterpartyId ||
                      Boolean(parsedAmount.error) ||
                      parsedAmount.value <= 0 ||
                      parsedAmount.value > MAX_AMOUNT_MINOR
                    }
                    className="btn btn-primary"
                  >
                    {submitting ? 'Recording...' : 'Record settlement'}
                  </button>
                </div>
              </div>
            </>
          )}
        </form>
      </div>
    </div>
  );
}
