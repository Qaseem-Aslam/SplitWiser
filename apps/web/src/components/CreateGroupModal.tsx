import { useEffect, useState, type FormEvent } from 'react';
import { CURATED_CURRENCIES, type Group } from '@splitwiser/shared';
import { Plus, Trash2, X } from 'lucide-react';
import { api, ApiClientError } from '../api/client.js';

interface CreateGroupModalProps {
  open: boolean;
  devInboxAvailable?: boolean;
  onClose: () => void;
  onCreated: (group: Group) => void;
}

interface MemberDraft {
  email: string;
  displayName: string;
}

export function CreateGroupModal({
  open,
  devInboxAvailable = false,
  onClose,
  onCreated,
}: CreateGroupModalProps) {
  const [name, setName] = useState('');
  const [defaultCurrency, setDefaultCurrency] = useState('USD');
  const [simplifyDebts, setSimplifyDebts] = useState(true);
  const [members, setMembers] = useState<MemberDraft[]>([{ email: '', displayName: '' }]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const updateMember = (idx: number, field: keyof MemberDraft, value: string) => {
    setMembers((prev) => prev.map((m, i) => (i === idx ? { ...m, [field]: value } : m)));
  };

  const addRow = () => {
    setMembers((prev) => [...prev, { email: '', displayName: '' }]);
  };

  const removeRow = (idx: number) => {
    setMembers((prev) => (prev.length === 1 ? [{ email: '', displayName: '' }] : prev.filter((_, i) => i !== idx)));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Please enter a group name.');
      return;
    }

    const initialMembers = members
      .filter((m) => m.email.trim().length > 0)
      .map((m) => ({
        email: m.email.trim(),
        ...(m.displayName.trim() ? { displayName: m.displayName.trim() } : {}),
      }));

    setSubmitting(true);
    setError(null);
    try {
      const res = await api.createGroup({
        name: trimmedName,
        defaultCurrency,
        simplifyDebts,
        initialMembers: initialMembers.length > 0 ? initialMembers : undefined,
      });
      setName('');
      setDefaultCurrency('USD');
      setSimplifyDebts(true);
      setMembers([{ email: '', displayName: '' }]);
      onCreated(res.group);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to create group.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-group-title"
        className="modal-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-5 py-4 border-b border-[var(--border)] flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 id="create-group-title" className="text-[16px] font-semibold text-[var(--text)]">
              Create a new group
            </h2>
            <p className="text-[12px] text-[var(--text-muted)] mt-0.5">
              Set a default currency and optionally invite members by email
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

        <form onSubmit={handleSubmit} className="p-4 sm:p-5 overflow-y-auto space-y-4">
          <div>
            <label
              htmlFor="new-group-name"
              className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5"
            >
              Group name
            </label>
            <input
              id="new-group-name"
              type="text"
              required
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Tokyo Trip, Apartment 4B"
              className="field-input"
              autoFocus
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="new-group-currency"
                className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5"
              >
                Default currency
              </label>
              <select
                id="new-group-currency"
                value={defaultCurrency}
                onChange={(e) => setDefaultCurrency(e.target.value)}
                className="field-select"
              >
                {CURATED_CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} — {c.name} ({c.symbol.trim()})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-end">
              <div className="w-full min-h-[44px] lg:h-[38px] lg:min-h-0 px-3 rounded-[8px] border border-[var(--border)] bg-[var(--surface-subtle)] flex items-center justify-between gap-2">
                <span className="text-[13px] text-[var(--text-secondary)]">Simplify debts</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={simplifyDebts}
                  onClick={() => setSimplifyDebts((v) => !v)}
                  className="switch-track"
                >
                  <span className="switch-thumb" />
                </button>
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-[var(--border)]">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[13px] font-medium text-[var(--text-secondary)]">
                Invite members (optional)
              </span>
              <button
                type="button"
                onClick={addRow}
                className="btn btn-ghost btn-sm text-[var(--accent)]"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add another</span>
              </button>
            </div>

            <div className="space-y-2.5 sm:space-y-2">
              {members.map((m, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 sm:grid-cols-[1fr_150px_auto] gap-2 p-2.5 sm:p-0 border sm:border-0 border-[var(--border)] rounded-lg sm:rounded-none bg-[var(--surface-subtle)] sm:bg-transparent"
                >
                  <input
                    type="email"
                    value={m.email}
                    onChange={(e) => updateMember(idx, 'email', e.target.value)}
                    placeholder="friend@example.com"
                    className="field-input"
                    aria-label={`Member ${idx + 1} email`}
                  />
                  <input
                    type="text"
                    maxLength={60}
                    value={m.displayName}
                    onChange={(e) => updateMember(idx, 'displayName', e.target.value)}
                    placeholder="Name (optional)"
                    className="field-input"
                    aria-label={`Member ${idx + 1} display name`}
                  />
                  <button
                    type="button"
                    onClick={() => removeRow(idx)}
                    className="btn btn-ghost btn-sm text-[var(--text-muted)]"
                    aria-label="Remove member row"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span className="sm:hidden">Remove</span>
                  </button>
                </div>
              ))}
            </div>
            <p className="text-[12px] text-[var(--text-muted)] mt-1.5 leading-relaxed">
              Friends who already use SplitWiser will get an invite to accept or decline (their payment details stay private until they accept). Friends new to SplitWiser will get a 7-day invite link by email.
            </p>
            {!devInboxAvailable && (
              <p className="text-[12px] text-[var(--text-muted)] mt-1 leading-relaxed">
                Note: Real email delivery isn&apos;t enabled in this hosted preview — existing users will still see invitations in-app, and you can test new-user email invite links locally with{' '}
                <code className="mono px-1 py-0.5 rounded-[4px] bg-[var(--surface-subtle)] border border-[var(--border)] text-[var(--text-secondary)]">
                  npm run dev
                </code>
                .
              </p>
            )}
          </div>

          {error && (
            <div className="notice-danger px-3 py-2.5 text-[13px]" role="alert">
              {error}
            </div>
          )}

          <div className="pt-2 border-t border-[var(--border)] flex items-center justify-end gap-2 modal-footer-safe">
            <button type="button" onClick={onClose} className="btn btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={submitting} className="btn btn-primary">
              {submitting ? 'Creating...' : 'Create group'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
