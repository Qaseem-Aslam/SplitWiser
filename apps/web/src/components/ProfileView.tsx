import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  PAYOUT_METHOD_LABELS,
  type PayoutMethod,
  type PayoutMethodType,
  type User,
} from '@splitwiser/shared';
import {
  Check,
  Copy,
  Edit3,
  Landmark,
  LogOut,
  Plus,
  ShieldAlert,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { api, ApiClientError } from '../api/client.js';
import { copyTextToClipboard } from '../utils/format.js';

const PAYOUT_TYPES = Object.keys(PAYOUT_METHOD_LABELS) as PayoutMethodType[];

interface ProfileViewProps {
  user: User;
  onUserUpdated: (user: User) => void;
  onSignOut: () => void;
  onNotify: (message: string, tone?: 'default' | 'success' | 'error') => void;
}

interface PayoutFormState {
  methodType: PayoutMethodType;
  accountHolderName: string;
  accountIdentifier: string;
  institutionName: string;
  label: string;
  notes: string;
  isPreferred: boolean;
}

function emptyPayoutForm(defaultHolder: string, defaultPreferred: boolean): PayoutFormState {
  return {
    methodType: 'BANK_IBAN',
    accountHolderName: defaultHolder,
    accountIdentifier: '',
    institutionName: '',
    label: '',
    notes: '',
    isPreferred: defaultPreferred,
  };
}

export function ProfileView({
  user,
  onUserUpdated,
  onSignOut,
  onNotify,
}: ProfileViewProps) {
  const [displayName, setDisplayName] = useState(user.displayName);
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);

  const [methods, setMethods] = useState<PayoutMethod[]>([]);
  const [loadingMethods, setLoadingMethods] = useState(true);
  const [methodsError, setMethodsError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<PayoutFormState>(() =>
    emptyPayoutForm(user.displayName, true),
  );
  const [savingPayout, setSavingPayout] = useState(false);
  const [payoutFormError, setPayoutFormError] = useState<string | null>(null);
  const [busyMethodId, setBusyMethodId] = useState<string | null>(null);

  useEffect(() => {
    setDisplayName(user.displayName);
  }, [user.displayName]);

  const loadPayoutMethods = useCallback(async () => {
    setLoadingMethods(true);
    setMethodsError(null);
    try {
      const res = await api.listMyPayoutMethods();
      const sorted = [...res.payoutMethods].sort(
        (a, b) => Number(b.isPreferred) - Number(a.isPreferred),
      );
      setMethods(sorted);
    } catch (err) {
      setMethodsError(
        err instanceof ApiClientError ? err.message : 'Unable to load payment methods.',
      );
    } finally {
      setLoadingMethods(false);
    }
  }, []);

  useEffect(() => {
    void loadPayoutMethods();
  }, [loadPayoutMethods]);

  const handleSaveName = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = displayName.trim();
    if (!trimmed) {
      setNameError('Display name cannot be empty.');
      return;
    }
    setSavingName(true);
    setNameError(null);
    try {
      const res = await api.updateMe(trimmed);
      onUserUpdated(res.user);
      onNotify('Display name updated', 'success');
    } catch (err) {
      setNameError(err instanceof ApiClientError ? err.message : 'Unable to update display name.');
    } finally {
      setSavingName(false);
    }
  };

  const openCreateForm = () => {
    setEditingId(null);
    setForm(emptyPayoutForm(user.displayName, methods.length === 0));
    setPayoutFormError(null);
    setFormOpen(true);
  };

  const openEditForm = (m: PayoutMethod) => {
    setEditingId(m.id);
    setForm({
      methodType: m.methodType,
      accountHolderName: m.accountHolderName,
      accountIdentifier: m.accountIdentifier,
      institutionName: m.institutionName ?? '',
      label: m.label ?? '',
      notes: m.notes ?? '',
      isPreferred: m.isPreferred,
    });
    setPayoutFormError(null);
    setFormOpen(true);
  };

  const handleSavePayout = async (e: FormEvent) => {
    e.preventDefault();
    setSavingPayout(true);
    setPayoutFormError(null);
    const payload = {
      methodType: form.methodType,
      accountHolderName: form.accountHolderName.trim(),
      accountIdentifier: form.accountIdentifier.trim(),
      institutionName: form.institutionName.trim() || null,
      label: form.label.trim() || null,
      notes: form.notes.trim() || null,
      isPreferred: form.isPreferred,
    };

    try {
      if (editingId) {
        await api.updatePayoutMethod(editingId, payload);
        onNotify('Payment method updated', 'success');
      } else {
        await api.createPayoutMethod(payload);
        onNotify('Payment method added', 'success');
      }
      setFormOpen(false);
      setEditingId(null);
      await loadPayoutMethods();
    } catch (err) {
      setPayoutFormError(
        err instanceof ApiClientError ? err.message : 'Unable to save payment method.',
      );
    } finally {
      setSavingPayout(false);
    }
  };

  const handleSetPreferred = async (m: PayoutMethod) => {
    setBusyMethodId(m.id);
    try {
      await api.updatePayoutMethod(m.id, { isPreferred: true });
      await loadPayoutMethods();
      onNotify('Updated preferred payment method', 'success');
    } catch (err) {
      onNotify(
        err instanceof ApiClientError ? err.message : 'Unable to update preferred method.',
        'error',
      );
    } finally {
      setBusyMethodId(null);
    }
  };

  const handleDelete = async (m: PayoutMethod) => {
    setBusyMethodId(m.id);
    try {
      await api.deletePayoutMethod(m.id);
      await loadPayoutMethods();
      onNotify('Payment method removed');
    } catch (err) {
      onNotify(
        err instanceof ApiClientError ? err.message : 'Unable to remove payment method.',
        'error',
      );
    } finally {
      setBusyMethodId(null);
    }
  };

  const handleCopy = async (m: PayoutMethod) => {
    const ok = await copyTextToClipboard(m.accountIdentifier);
    if (ok) {
      setCopiedId(m.id);
      onNotify('Copied payment details', 'success');
      window.setTimeout(() => setCopiedId((prev) => (prev === m.id ? null : prev)), 1800);
    }
  };

  return (
    <div className="max-w-[820px] w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-5 sm:space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] font-semibold text-[var(--text)] tracking-[-0.02em]">
            Payment Details &amp; Profile
          </h1>
          <p className="text-[13px] text-[var(--text-muted)] mt-0.5">
            Manage your display name and how friends can pay you back
          </p>
        </div>
        <button type="button" onClick={onSignOut} className="btn btn-danger-outline">
          <LogOut className="w-4 h-4" />
          <span>Sign out</span>
        </button>
      </div>

      {/* Account Profile Panel */}
      <section className="panel p-4 sm:p-5">
        <h2 className="text-[15px] font-semibold text-[var(--text)]">Account details</h2>
        <form onSubmit={handleSaveName} className="mt-4 grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-3 items-end">
          <div>
            <label htmlFor="profile-email" className="block text-[12px] font-medium text-[var(--text-muted)] mb-1">
              Email address
            </label>
            <input
              id="profile-email"
              type="email"
              value={user.email}
              disabled
              className="field-input bg-[var(--surface-subtle)] text-[var(--text-muted)]"
            />
          </div>

          <div>
            <label htmlFor="profile-display-name" className="block text-[12px] font-medium text-[var(--text-muted)] mb-1">
              Display name
            </label>
            <input
              id="profile-display-name"
              type="text"
              required
              maxLength={60}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="field-input"
            />
          </div>

          <button
            type="submit"
            disabled={savingName || displayName.trim() === user.displayName}
            className="btn btn-primary"
          >
            {savingName ? 'Saving...' : 'Save name'}
          </button>
        </form>
        {nameError && (
          <div className="notice-danger px-3 py-2 text-[13px] mt-3" role="alert">
            {nameError}
          </div>
        )}
      </section>

      {/* Payout Methods Section */}
      <section className="panel overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-[var(--border)] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-[var(--text)]">
              Receiving payment methods
            </h2>
            <p className="text-[12px] text-[var(--text-muted)] mt-0.5">
              Shown to your group friends in Settle Up so they can copy and pay you easily
            </p>
          </div>
          <button type="button" onClick={openCreateForm} className="btn btn-primary">
            <Plus className="w-4 h-4" />
            <span>Add payment method</span>
          </button>
        </div>

        {/* Mandatory FR-PAY-03 Persistent Safety Notice */}
        <div className="px-4 sm:px-5 py-3.5 bg-[var(--status-warning-bg)] border-b border-[var(--status-warning-border)] flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-[var(--status-warning-icon)] shrink-0 mt-0.5" />
          <p className="text-[12px] text-[var(--status-warning-text)] leading-relaxed">
            <strong>Receive-only details:</strong> Add receive-only payment details so friends know where to send money. Never enter credit/debit card numbers, CVVs, PINs, or passwords.
          </p>
        </div>

        {/* Add / Edit Inline Panel */}
        {formOpen && (
          <form onSubmit={handleSavePayout} className="p-4 sm:p-5 bg-[var(--surface-subtle)] border-b border-[var(--border)] space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[14px] font-semibold text-[var(--text)]">
                {editingId ? 'Edit payment method' : 'New payment method'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setFormOpen(false);
                  setEditingId(null);
                }}
                className="btn btn-ghost btn-sm min-w-[44px] min-h-[44px] lg:min-w-0 lg:min-h-0 shrink-0"
                aria-label="Close payment method form"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label htmlFor="pm-type" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                  Method type
                </label>
                <select
                  id="pm-type"
                  value={form.methodType}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, methodType: e.target.value as PayoutMethodType }))
                  }
                  className="field-select"
                >
                  {PAYOUT_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {PAYOUT_METHOD_LABELS[type]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="pm-holder" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                  Account holder name
                </label>
                <input
                  id="pm-holder"
                  type="text"
                  required
                  maxLength={100}
                  value={form.accountHolderName}
                  onChange={(e) => setForm((f) => ({ ...f, accountHolderName: e.target.value }))}
                  placeholder="Full name on account"
                  className="field-input"
                />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="pm-identifier" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                  Account number, IBAN, username, or phone
                </label>
                <input
                  id="pm-identifier"
                  type="text"
                  required
                  maxLength={120}
                  value={form.accountIdentifier}
                  onChange={(e) => setForm((f) => ({ ...f, accountIdentifier: e.target.value }))}
                  placeholder="e.g., BE68 5390 0754 7034, @handle, or phone number"
                  className="field-input mono"
                />
              </div>

              <div>
                <label htmlFor="pm-institution" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                  Bank / provider name (optional)
                </label>
                <input
                  id="pm-institution"
                  type="text"
                  maxLength={100}
                  value={form.institutionName}
                  onChange={(e) => setForm((f) => ({ ...f, institutionName: e.target.value }))}
                  placeholder="e.g., Wise Europe, Chase, Meezan Bank"
                  className="field-input"
                />
              </div>

              <div>
                <label htmlFor="pm-label" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                  Short label (optional)
                </label>
                <input
                  id="pm-label"
                  type="text"
                  maxLength={60}
                  value={form.label}
                  onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))}
                  placeholder="e.g., EUR Account, Primary Wallet"
                  className="field-input"
                />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="pm-notes" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                  Transfer notes (optional)
                </label>
                <input
                  id="pm-notes"
                  type="text"
                  maxLength={250}
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="e.g., Instant SEPA preferred, include trip name in reference"
                  className="field-input"
                />
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-[13px] text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={form.isPreferred}
                onChange={(e) => setForm((f) => ({ ...f, isPreferred: e.target.checked }))}
                className="w-4 h-4 accent-[var(--accent)]"
              />
              <span>Mark as my preferred payment method</span>
            </label>

            {payoutFormError && (
              <div className="notice-danger px-3 py-2 text-[13px]" role="alert">
                {payoutFormError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  setFormOpen(false);
                  setEditingId(null);
                }}
                className="btn btn-secondary"
              >
                Cancel
              </button>
              <button type="submit" disabled={savingPayout} className="btn btn-primary">
                {savingPayout ? 'Saving...' : editingId ? 'Save changes' : 'Save payment method'}
              </button>
            </div>
          </form>
        )}

        {/* Saved Payout Methods List */}
        <div>
          {loadingMethods && (
            <div className="p-8 text-center text-[13px] text-[var(--text-muted)]">
              Loading your payment methods...
            </div>
          )}

          {methodsError && (
            <div className="p-5">
              <div className="notice-danger p-3 text-[13px]">{methodsError}</div>
            </div>
          )}

          {!loadingMethods && !methodsError && methods.length === 0 && (
            <div className="px-6 py-12 text-center">
              <div className="w-10 h-10 rounded-[8px] bg-[var(--neutral-bg)] border border-[var(--neutral-border)] text-[var(--text-muted)] mx-auto flex items-center justify-center mb-3">
                <Landmark className="w-5 h-5" />
              </div>
              <p className="text-[14px] font-medium text-[var(--text)]">No payment methods yet</p>
              <p className="text-[13px] text-[var(--text-muted)] mt-1 max-w-sm mx-auto">
                Add your IBAN, Venmo, GCash, Easypaisa, PayPal, Wise, UPI, or local wallet so friends can pay you back with one tap.
              </p>
            </div>
          )}

          {!loadingMethods && methods.length > 0 && (
            <div className="divide-y divide-[var(--border)]">
              {methods.map((m) => {
                const isBusy = busyMethodId === m.id;
                return (
                  <div key={m.id} className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[14px] font-semibold text-[var(--text)] break-words">
                          {m.label || PAYOUT_METHOD_LABELS[m.methodType]}
                        </span>
                        <span className="pill pill-neutral">
                          {PAYOUT_METHOD_LABELS[m.methodType]}
                        </span>
                        {m.isPreferred && (
                          <span className="pill pill-accent">
                            <Star className="w-3 h-3 fill-current" />
                            Preferred
                          </span>
                        )}
                      </div>

                      <div className="mt-2 inline-flex items-center gap-1.5 pl-2.5 pr-1 py-1 rounded-[6px] bg-[var(--surface-subtle)] border border-[var(--border)] max-w-full">
                        <span className="mono text-[13px] text-[var(--text)] break-all">
                          {m.accountIdentifier}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopy(m)}
                          className="min-w-[44px] min-h-[44px] sm:min-w-[32px] sm:min-h-[32px] inline-flex items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--neutral-bg)] shrink-0 cursor-pointer transition-colors"
                          aria-label="Copy payment details"
                        >
                          {copiedId === m.id ? (
                            <Check className="w-3.5 h-3.5 text-[var(--status-success-fg)]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>

                      <div className="text-[12px] text-[var(--text-muted)] mt-1.5">
                        Holder: {m.accountHolderName}
                        {m.institutionName ? ` · ${m.institutionName}` : ''}
                      </div>
                      {m.notes && (
                        <p className="text-[12px] text-[var(--text-secondary)] mt-1">{m.notes}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                      {!m.isPreferred && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleSetPreferred(m)}
                          className="btn btn-secondary btn-sm"
                        >
                          <Star className="w-3.5 h-3.5" />
                          <span>Set preferred</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => openEditForm(m)}
                        className="btn btn-secondary btn-sm"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDelete(m)}
                        className="btn btn-danger-outline btn-sm"
                        aria-label={`Remove ${m.label || PAYOUT_METHOD_LABELS[m.methodType]}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
