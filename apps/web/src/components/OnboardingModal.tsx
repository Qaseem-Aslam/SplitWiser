import { useState, type FormEvent } from 'react';
import type { User } from '@splitwiser/shared';
import { UserCheck, Landmark } from 'lucide-react';
import { api, ApiClientError } from '../api/client.js';

interface OnboardingModalProps {
  user: User;
  onComplete: (updatedUser: User, openPayouts: boolean) => void;
}

export function OnboardingModal({ user, onComplete }: OnboardingModalProps) {
  const [displayName, setDisplayName] = useState(user.displayName);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const saveAndContinue = async (openPayouts: boolean) => {
    const trimmed = displayName.trim();
    if (!trimmed) {
      setError('Please enter how friends should see your name.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated =
        trimmed !== user.displayName ? (await api.updateMe(trimmed)).user : user;
      onComplete(updated, openPayouts);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to save display name.');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void saveAndContinue(false);
  };

  return (
    <div className="modal-backdrop">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-title"
        className="modal-panel modal-panel-sm"
      >
        <div className="px-4 sm:px-5 py-4 border-b border-[var(--border)] shrink-0">
          <h2 id="onboarding-title" className="text-[16px] font-semibold text-[var(--text)]">
            Welcome to SplitWiser
          </h2>
          <p className="text-[13px] text-[var(--text-muted)] mt-1">
            Confirm how your name appears to group members on expenses and balances.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          <div>
            <label
              htmlFor="onboarding-display-name"
              className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5"
            >
              Display name
            </label>
            <input
              id="onboarding-display-name"
              type="text"
              required
              maxLength={60}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="field-input"
              autoFocus
            />
            <p className="text-[12px] text-[var(--text-muted)] mt-1 break-all">
              Signed in as {user.email}
            </p>
          </div>

          {error && (
            <div className="notice-conflict px-3 py-2 text-[13px]" role="alert">
              {error}
            </div>
          )}

          <div className="pt-2 flex flex-col gap-2 modal-footer-safe">
            <button type="submit" disabled={saving} className="btn btn-primary w-full">
              <UserCheck className="w-4 h-4 shrink-0" />
              <span>{saving ? 'Saving...' : 'Continue to groups'}</span>
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void saveAndContinue(true)}
              className="btn btn-secondary w-full h-auto py-2.5 whitespace-normal text-center leading-snug"
            >
              <Landmark className="w-4 h-4 shrink-0" />
              <span>Add payment details now (optional)</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
