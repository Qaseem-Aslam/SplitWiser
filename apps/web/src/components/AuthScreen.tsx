import { useEffect, useState, type FormEvent } from 'react';
import {
  Mail,
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
  Inbox,
  UserCheck,
  RefreshCw,
} from 'lucide-react';
import { api, ApiClientError, type MagicLinkErrorDetails } from '../api/client.js';

interface DemoAccount {
  name: string;
  email: string;
  role: string;
}

const DEMO_ACCOUNTS: DemoAccount[] = [
  { name: 'Maya Lin', email: 'maya@splitwiser.app', role: 'Lisbon Trip, Flat 4B, Friday Club' },
  { name: 'Bilal Ahmad', email: 'bilal@splitwiser.app', role: 'Pending settlement initiator' },
  { name: 'Sara Costa', email: 'sara@splitwiser.app', role: 'Multi-currency payer & member' },
];

interface AuthScreenProps {
  verifyingToken: boolean;
  tokenError: { code: string; message: string; email?: string } | null;
  onClearTokenError: () => void;
  onDemoLogin: (email: string) => Promise<void>;
  onOpenDevInbox: () => void;
  devInboxCount: number;
  onNotify: (message: string, tone?: 'default' | 'success' | 'error') => void;
}

export function AuthScreen({
  verifyingToken,
  tokenError,
  onClearTokenError,
  onDemoLogin,
  onOpenDevInbox,
  devInboxCount,
  onNotify,
}: AuthScreenProps) {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);
  const [demoBusyEmail, setDemoBusyEmail] = useState<string | null>(null);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  const sendMagicLink = async (targetEmail: string) => {
    setSubmitting(true);
    setFormError(null);
    onClearTokenError();
    try {
      const res = await api.requestMagicLink(targetEmail.trim());
      setSentTo(res.email);
      setResendCooldown(30);
      onNotify(`Sign-in link sent to ${res.email}`, 'success');
    } catch (err) {
      if (err instanceof ApiClientError) {
        const details = err.details as MagicLinkErrorDetails | undefined;
        setFormError(
          details?.email ? `${err.message} (${details.email})` : err.message,
        );
      } else {
        setFormError('Could not send login link. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim()) {
      setFormError('Please enter your email address.');
      return;
    }
    await sendMagicLink(email);
  };

  const handleDemoClick = async (demoEmail: string) => {
    setDemoBusyEmail(demoEmail);
    setFormError(null);
    try {
      await onDemoLogin(demoEmail);
    } catch (err) {
      setFormError(
        err instanceof ApiClientError ? err.message : 'Unable to sign into demo account.',
      );
    } finally {
      setDemoBusyEmail(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F8FB] flex flex-col lg:grid lg:grid-cols-[380px_minmax(0,1fr)]">
      {/* Committed Slate-Navy Brand Rail */}
      <aside className="bg-[#131A2B] text-[#E8EDF5] border-b lg:border-b-0 lg:border-r border-[#253252] px-6 py-7 lg:px-8 lg:py-10 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-3">
            <img src="/icon.svg" alt="" className="w-9 h-9 rounded-[8px]" />
            <div>
              <div className="text-[16px] font-semibold tracking-tight text-white">SplitWiser</div>
              <div className="text-[12px] text-[#8B98B1]">Shared expense ledger</div>
            </div>
          </div>

          <h1 className="text-[24px] lg:text-[26px] font-semibold tracking-[-0.02em] text-white mt-8 leading-snug">
            Clear balances, visible math, and confirmed settlements.
          </h1>
          <p className="text-[14px] text-[#B8C4DA] mt-3 leading-relaxed">
            Split multi-currency expenses without hidden conversions, review full edit histories on every entry, and settle up with two-sided confirmation.
          </p>

          <ul className="mt-7 space-y-3 text-[13px] text-[#CBD5E1]">
            <li className="flex items-start gap-2.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB] mt-2 shrink-0" />
              <span>Isolated per-currency ledgers with integer minor-unit precision</span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E] mt-2 shrink-0" />
              <span>Audit-grade before-and-after revision diffs on every edited expense</span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[#4F46E5] mt-2 shrink-0" />
              <span>Two-sided settlement confirmation with receive-only payout details</span>
            </li>
          </ul>
        </div>

        <div className="mt-8 pt-5 border-t border-[#253252] flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onOpenDevInbox}
            className="inline-flex items-center gap-2 text-[13px] font-medium text-[#E8EDF5] bg-[#1A233A] hover:bg-[#1E2942] border border-[#253252] rounded-[8px] px-3 py-2 cursor-pointer transition-colors"
          >
            <Inbox className="w-4 h-4 text-[#60A5FA]" />
            <span>Dev Mail Inbox</span>
            {devInboxCount > 0 && (
              <span className="px-1.5 py-0.5 text-[12px] rounded-full bg-[#2563EB] text-white tabular leading-none">
                {devInboxCount}
              </span>
            )}
          </button>
          <span className="text-[12px] text-[#8B98B1]">Passwordless sign-in</span>
        </div>
      </aside>

      {/* Main Sign-In Workspace */}
      <main className="flex-1 flex items-center justify-center px-5 py-8 lg:p-12">
        <div className="w-full max-w-[440px] space-y-5">
          {verifyingToken && (
            <div className="panel p-6 flex items-center gap-3">
              <RefreshCw className="w-5 h-5 text-[#2563EB] animate-spin shrink-0" />
              <div>
                <p className="text-[14px] font-semibold text-[#0F172A]">
                  Verifying your Magic Link...
                </p>
                <p className="text-[13px] text-[#526277] mt-0.5">
                  Signing you in and restoring any pending group invitations.
                </p>
              </div>
            </div>
          )}

          {tokenError && !verifyingToken && (
            <div className="notice-pending p-4">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-[#B45309] shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold text-[#78350F]">
                    {tokenError.code === 'MAGIC_LINK_EXPIRED'
                      ? 'This login link has expired'
                      : tokenError.code === 'MAGIC_LINK_USED'
                        ? 'This login link was already used'
                        : 'Could not verify login link'}
                  </p>
                  <p className="text-[13px] text-[#78350F] mt-1">{tokenError.message}</p>
                  {tokenError.email && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void sendMagicLink(tokenError.email!)}
                      className="btn btn-primary btn-sm mt-3"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      <span>Send fresh login link to {tokenError.email}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          <section className="panel p-6">
            {sentTo ? (
              <div>
                <div className="w-10 h-10 rounded-[8px] bg-[#ECFDF5] border border-[#A7F3D0] text-[#047857] flex items-center justify-center">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <h2 className="text-[18px] font-semibold text-[#0F172A] mt-4">
                  Check your inbox
                </h2>
                <p className="text-[13px] text-[#334155] mt-1.5 leading-relaxed">
                  We sent a single-use Magic Link to{' '}
                  <strong className="font-semibold text-[#0F172A]">{sentTo}</strong>. It expires in 15 minutes.
                </p>

                <div className="mt-4 notice-info p-3 text-[12px] leading-relaxed">
                  Testing locally without SMTP? Open the <strong>Dev Mail Inbox</strong> to click your Magic Link in one tap.
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={onOpenDevInbox}
                    className="btn btn-primary flex-1"
                  >
                    <Inbox className="w-4 h-4" />
                    <span>Open Dev Mail Inbox</span>
                  </button>
                  <button
                    type="button"
                    disabled={resendCooldown > 0 || submitting}
                    onClick={() => void sendMagicLink(sentTo)}
                    className="btn btn-secondary"
                  >
                    <span className="tabular">
                      {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend link'}
                    </span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setSentTo(null);
                    setFormError(null);
                  }}
                  className="btn btn-ghost btn-sm mt-3 w-full"
                >
                  Use a different email address
                </button>
              </div>
            ) : (
              <div>
                <h2 className="text-[18px] font-semibold text-[#0F172A]">
                  Sign in to SplitWiser
                </h2>
                <p className="text-[13px] text-[#526277] mt-1">
                  Enter your email and we will send a single-use Magic Link. No password needed.
                </p>

                <form onSubmit={handleSubmit} className="mt-5 space-y-4">
                  <div>
                    <label
                      htmlFor="signin-email"
                      className="block text-[13px] font-medium text-[#334155] mb-1.5"
                    >
                      Email address
                    </label>
                    <input
                      id="signin-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="field-input"
                    />
                  </div>

                  {formError && (
                    <div className="notice-conflict px-3 py-2.5 text-[13px]" role="alert">
                      {formError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="btn btn-primary w-full"
                  >
                    <Mail className="w-4 h-4" />
                    <span>{submitting ? 'Sending login link...' : 'Send Magic Link'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              </div>
            )}
          </section>

          {/* Local Demo Accounts Switcher */}
          <section className="panel p-5">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="text-[14px] font-semibold text-[#0F172A]">
                  Quick demo accounts
                </h3>
                <p className="text-[12px] text-[#526277] mt-0.5">
                  One-tap sign-in for seeded groups, two-sided settlements, and conflict testing
                </p>
              </div>
            </div>

            <div className="divide-y divide-[#E3E8EF] border border-[#E3E8EF] rounded-[8px] overflow-hidden">
              {DEMO_ACCOUNTS.map((acct) => {
                const isBusy = demoBusyEmail === acct.email;
                return (
                  <button
                    key={acct.email}
                    type="button"
                    disabled={demoBusyEmail !== null}
                    onClick={() => void handleDemoClick(acct.email)}
                    className="w-full px-3.5 py-2.5 bg-white hover:bg-[#F9FAFC] text-left flex items-center justify-between gap-3 cursor-pointer transition-colors disabled:opacity-50"
                  >
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-[#0F172A] truncate">
                        {acct.name}{' '}
                        <span className="text-[12px] font-normal text-[#526277]">
                          ({acct.email})
                        </span>
                      </div>
                      <div className="text-[12px] text-[#526277] truncate mt-0.5">
                        {acct.role}
                      </div>
                    </div>
                    <span className="pill pill-neutral shrink-0">
                      <UserCheck className="w-3 h-3" />
                      {isBusy ? 'Signing in...' : 'Sign in'}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
