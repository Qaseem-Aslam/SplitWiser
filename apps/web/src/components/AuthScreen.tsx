import { useEffect, useState, type FormEvent } from 'react';
import type { User } from '@splitwiser/shared';
import {
  Mail,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  AlertTriangle,
  Inbox,
  UserCheck,
  RefreshCw,
  Eye,
  EyeOff,
  Lock,
  UserPlus,
  KeyRound,
  Users,
} from 'lucide-react';
import {
  api,
  ApiClientError,
  type AuthTokenErrorDetails,
  type InvitePreviewResponse,
} from '../api/client.js';

interface DemoAccount {
  name: string;
  email: string;
  role: string;
}

const DEMO_ACCOUNTS: DemoAccount[] = [
  { name: 'Maya Lin', email: 'maya@splitwiser.app', role: 'Lisbon Trip, Flat 4B, Friday Club' },
  { name: 'Bilal Ahmad', email: 'bilal@splitwiser.app', role: 'Recorded a pending payment' },
  { name: 'Sara Costa', email: 'sara@splitwiser.app', role: 'Splits expenses in EUR, USD & PKR' },
];

type AuthPanelMode = 'signin' | 'register' | 'verify-sent' | 'forgot' | 'forgot-sent';

interface PasswordInputProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  placeholder?: string;
  minLength?: number;
  required?: boolean;
}

function PasswordInput({
  id,
  value,
  onChange,
  autoComplete,
  placeholder,
  minLength,
  required = true,
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="relative">
      <input
        id={id}
        type={visible ? 'text' : 'password'}
        required={required}
        minLength={minLength}
        autoComplete={autoComplete}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="field-input pr-11"
      />
      <button
        type="button"
        onClick={() => setVisible((prev) => !prev)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        aria-pressed={visible}
        className="absolute right-0.5 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-[var(--neutral-bg)] cursor-pointer transition-colors"
      >
        {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
      </button>
    </div>
  );
}

export interface AuthScreenProps {
  verifyingEmail: boolean;
  tokenError: { code: string; message: string; email?: string } | null;
  onClearTokenError: () => void;
  inviteToken: string | null;
  onClearInviteToken: () => void;
  resetToken: string | null;
  onClearResetToken: () => void;
  onAuthenticated: (
    user: User,
    options?: { isNewUser?: boolean; groupId?: string | null },
  ) => Promise<void>;
  onDemoLogin: (email: string) => Promise<void>;
  onOpenDevInbox: () => void;
  onRefreshDevInboxCount?: () => void;
  devInboxAvailable?: boolean;
  devInboxCount: number;
  onNotify: (message: string, tone?: 'default' | 'success' | 'error') => void;
}

export function AuthScreen({
  verifyingEmail,
  tokenError,
  onClearTokenError,
  inviteToken,
  onClearInviteToken,
  resetToken,
  onClearResetToken,
  onAuthenticated,
  onDemoLogin,
  onOpenDevInbox,
  onRefreshDevInboxCount,
  devInboxAvailable = false,
  devInboxCount,
  onNotify,
}: AuthScreenProps) {
  const [mode, setMode] = useState<AuthPanelMode>('signin');

  // Shared & Sign-in fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);
  const [resetSuccessEmail, setResetSuccessEmail] = useState<string | null>(null);
  const [alreadyActiveEmail, setAlreadyActiveEmail] = useState<string | null>(null);

  // Register fields
  const [regDisplayName, setRegDisplayName] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [verifySentEmail, setVerifySentEmail] = useState<string | null>(null);
  const [alreadyRegisteredError, setAlreadyRegisteredError] = useState(false);

  // Forgot password fields
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotSentEmail, setForgotSentEmail] = useState<string | null>(null);

  // Reset password fields
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [resetTokenFailure, setResetTokenFailure] = useState<{
    code: string;
    message: string;
    email?: string;
  } | null>(null);

  // Accept invite state
  const [inviteLoading, setInviteLoading] = useState(false);
  const [invitePreview, setInvitePreview] = useState<InvitePreviewResponse | null>(null);
  const [inviteError, setInviteError] = useState<{
    code: string;
    message: string;
    email?: string;
  } | null>(null);
  const [inviteDisplayName, setInviteDisplayName] = useState('');
  const [invitePassword, setInvitePassword] = useState('');
  const [inviteConfirmPassword, setInviteConfirmPassword] = useState('');

  // Async & feedback state
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);
  const [demoBusyEmail, setDemoBusyEmail] = useState<string | null>(null);

  // Resend cooldown ticker
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  // Reset local Reset Password form whenever resetToken changes
  useEffect(() => {
    if (resetToken) {
      setNewPassword('');
      setConfirmNewPassword('');
      setResetTokenFailure(null);
      setFormError(null);
    }
  }, [resetToken]);

  // Fetch invite preview whenever inviteToken becomes active
  useEffect(() => {
    if (!inviteToken) {
      setInvitePreview(null);
      setInviteError(null);
      setInviteLoading(false);
      return;
    }

    let active = true;
    setInviteLoading(true);
    setInvitePreview(null);
    setInviteError(null);
    setInvitePassword('');
    setInviteConfirmPassword('');
    setFormError(null);

    api
      .getInvitePreview(inviteToken)
      .then((preview) => {
        if (!active) return;
        if (preview.alreadyActive) {
          setEmail(preview.email);
          setPassword('');
          setAlreadyActiveEmail(preview.email);
          setResetSuccessEmail(null);
          setUnverifiedEmail(null);
          setMode('signin');
          onClearInviteToken();
          onNotify('Your account is already active. Please sign in.', 'default');
          return;
        }
        setInvitePreview(preview);
        setInviteDisplayName(preview.displayName);
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof ApiClientError) {
          const details = err.details as AuthTokenErrorDetails | undefined;
          setInviteError({
            code: err.code,
            message: err.message,
            email: details?.email,
          });
        } else {
          setInviteError({
            code: 'UNKNOWN',
            message: 'Unable to load this group invitation. Please ask for a fresh invite link.',
          });
        }
      })
      .finally(() => {
        if (active) setInviteLoading(false);
      });

    return () => {
      active = false;
    };
  }, [inviteToken, onClearInviteToken, onNotify]);

  const switchMainTab = (next: 'signin' | 'register') => {
    setMode(next);
    setFormError(null);
    setUnverifiedEmail(null);
    setAlreadyRegisteredError(false);
    if (next === 'register') {
      setResetSuccessEmail(null);
      setAlreadyActiveEmail(null);
    }
  };

  const handleResendVerification = async (targetEmail: string, switchToVerifySent = false) => {
    if (resendCooldown > 0 || resending) return;
    setResending(true);
    setFormError(null);
    try {
      const res = await api.resendVerification(targetEmail.trim());
      setResendCooldown(30);
      onClearTokenError();
      onRefreshDevInboxCount?.();
      if (switchToVerifySent) {
        setVerifySentEmail(res.email);
        setMode('verify-sent');
      }
      onNotify(`Verification email sent to ${res.email}`, 'success');
    } catch (err) {
      setFormError(
        err instanceof ApiClientError
          ? err.message
          : 'Could not resend verification email. Please try again.',
      );
    } finally {
      setResending(false);
    }
  };

  const handleSignInSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setFormError('Please enter both your email address and password.');
      return;
    }

    setSubmitting(true);
    setFormError(null);
    setUnverifiedEmail(null);
    onClearTokenError();

    try {
      const res = await api.login({ email: trimmedEmail, password });
      setResetSuccessEmail(null);
      setAlreadyActiveEmail(null);
      await onAuthenticated(res.user, { isNewUser: false });
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.code === 'EMAIL_NOT_VERIFIED') {
          const details = err.details as AuthTokenErrorDetails | undefined;
          setUnverifiedEmail(details?.email ?? trimmedEmail);
        } else {
          setFormError(err.message);
        }
      } else {
        setFormError('Unable to sign in right now. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegisterSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setFormError('Please enter your email address.');
      return;
    }
    if (password.length < 8) {
      setFormError('Password must be at least 8 characters long.');
      return;
    }
    if (password !== regConfirmPassword) {
      setFormError('Passwords do not match. Please re-enter to confirm.');
      return;
    }

    setSubmitting(true);
    setFormError(null);
    setAlreadyRegisteredError(false);
    onClearTokenError();

    try {
      const res = await api.register({
        email: trimmedEmail,
        password,
        ...(regDisplayName.trim() ? { displayName: regDisplayName.trim() } : {}),
      });
      setVerifySentEmail(res.email);
      setResendCooldown(30);
      setPassword('');
      setRegConfirmPassword('');
      setMode('verify-sent');
      onRefreshDevInboxCount?.();
      onNotify(`Verification link sent to ${res.email}`, 'success');
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.code === 'EMAIL_ALREADY_REGISTERED') {
          setAlreadyRegisteredError(true);
        }
        setFormError(err.message);
      } else {
        setFormError('Unable to create your account right now. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedEmail = forgotEmail.trim();
    if (!trimmedEmail) {
      setFormError('Please enter your email address.');
      return;
    }

    setSubmitting(true);
    setFormError(null);
    try {
      const res = await api.forgotPassword(trimmedEmail);
      setForgotSentEmail(res.email);
      setMode('forgot-sent');
      onRefreshDevInboxCount?.();
      onNotify(`Password reset link sent to ${res.email}`, 'success');
    } catch (err) {
      setFormError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to send reset link. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!resetToken) return;
    if (newPassword.length < 8) {
      setFormError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setFormError('Passwords do not match. Please re-enter to confirm.');
      return;
    }

    setSubmitting(true);
    setFormError(null);
    setResetTokenFailure(null);

    try {
      const res = await api.resetPassword(resetToken, newPassword);
      setEmail(res.email);
      setPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setResetSuccessEmail(res.email);
      setAlreadyActiveEmail(null);
      setUnverifiedEmail(null);
      setMode('signin');
      onClearResetToken();
      onNotify(`Password updated for ${res.email}`, 'success');
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (
          err.code === 'RESET_TOKEN_INVALID' ||
          err.code === 'RESET_TOKEN_USED' ||
          err.code === 'RESET_TOKEN_EXPIRED'
        ) {
          const details = err.details as AuthTokenErrorDetails | undefined;
          setResetTokenFailure({
            code: err.code,
            message: err.message,
            email: details?.email,
          });
        } else {
          setFormError(err.message);
        }
      } else {
        setFormError('Unable to update password right now. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleAcceptInviteSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!inviteToken || !invitePreview) return;
    if (invitePassword.length < 8) {
      setFormError('Password must be at least 8 characters long.');
      return;
    }
    if (invitePassword !== inviteConfirmPassword) {
      setFormError('Passwords do not match. Please re-enter to confirm.');
      return;
    }

    setSubmitting(true);
    setFormError(null);
    try {
      const res = await api.acceptInvite({
        token: inviteToken,
        password: invitePassword,
        ...(inviteDisplayName.trim() ? { displayName: inviteDisplayName.trim() } : {}),
      });
      onClearInviteToken();
      await onAuthenticated(res.user, {
        isNewUser: res.isNewUser,
        groupId: res.groupId ?? invitePreview.groupId,
      });
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.code === 'EMAIL_ALREADY_REGISTERED') {
          setEmail(invitePreview.email);
          setPassword('');
          setAlreadyActiveEmail(invitePreview.email);
          setMode('signin');
          onClearInviteToken();
          return;
        }
        if (
          err.code === 'INVITE_TOKEN_INVALID' ||
          err.code === 'INVITE_TOKEN_USED' ||
          err.code === 'INVITE_TOKEN_EXPIRED'
        ) {
          const details = err.details as AuthTokenErrorDetails | undefined;
          setInviteError({
            code: err.code,
            message: err.message,
            email: details?.email,
          });
          return;
        }
        setFormError(err.message);
      } else {
        setFormError('Unable to complete invitation right now. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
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

  const isSpecialTokenView = Boolean(inviteToken || resetToken);

  const scrollToDemoAccounts = () => {
    const section = document.getElementById('quick-demo-accounts');
    section?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const firstBtn = section?.querySelector<HTMLButtonElement>('button:not(:disabled)');
    firstBtn?.focus({ preventScroll: true });
  };

  return (
    <div className="min-h-screen bg-[var(--bg)] flex flex-col lg:grid lg:grid-cols-[380px_minmax(0,1fr)]">
      {/* Committed Slate-Navy Brand Rail */}
      <aside className="bg-[var(--rail-bg)] text-[var(--rail-text)] border-b lg:border-b-0 lg:border-r border-[var(--rail-border)] px-5 py-4 lg:px-8 lg:py-10 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-3">
            <img src="/icon.svg" alt="" className="w-9 h-9 rounded-[8px]" />
            <div>
              <div className="text-[16px] font-semibold tracking-tight text-[var(--text-inverse)]">SplitWiser</div>
              <div className="text-[12px] text-[var(--rail-muted)]">Group expense splitting</div>
            </div>
          </div>

          <h1 className="text-[18px] lg:text-[26px] font-semibold tracking-[-0.02em] text-[var(--text-inverse)] mt-3.5 lg:mt-8 leading-snug">
            Clear balances, visible math, and confirmed settlements.
          </h1>
          <p className="hidden lg:block text-[14px] text-[var(--rail-text-secondary)] mt-3 leading-relaxed">
            Split expenses in any currency with no hidden conversions, see every change in edit history, and confirm repayments together.
          </p>

          <ul className="hidden lg:block mt-7 space-y-3 text-[13px] text-[var(--rail-text)]">
            <li className="flex items-start gap-2.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--series-0)] mt-2 shrink-0" />
              <span>Each currency stays separate and adds up to the exact penny</span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--series-1)] mt-2 shrink-0" />
              <span>Clear before-and-after edit history on every changed expense</span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--series-2)] mt-2 shrink-0" />
              <span>Both people confirm every repayment, with receive-only payment details</span>
            </li>
          </ul>
        </div>

        <div className="mt-4 pt-3.5 lg:mt-8 lg:pt-5 border-t border-[var(--rail-border)] flex flex-wrap items-center justify-between gap-2.5">
          {devInboxAvailable && (
            <button
              type="button"
              onClick={onOpenDevInbox}
              className="inline-flex items-center gap-2 text-[13px] font-medium text-[var(--rail-text)] bg-[var(--rail-surface)] hover:bg-[var(--rail-active)] border border-[var(--rail-border)] rounded-[8px] px-3 py-2 cursor-pointer transition-colors"
            >
              <Inbox className="w-4 h-4 text-[var(--rail-info)]" />
              <span>Demo Inbox</span>
              {devInboxCount > 0 && (
                <span className="px-1.5 py-0.5 text-[12px] rounded-full bg-[var(--accent)] text-[var(--text-inverse)] tabular leading-none">
                  {devInboxCount}
                </span>
              )}
            </button>
          )}
          <span className="text-[12px] text-[var(--rail-muted)]">Verified email &amp; password</span>
        </div>
      </aside>

      {/* Main Sign-In Workspace */}
      <main className="flex-1 flex items-center justify-center px-4 py-5 lg:p-12">
        <div className="w-full max-w-[440px] space-y-5">
          {/* Email Verification Progress Banner */}
          {verifyingEmail && (
            <div className="panel p-5 flex items-center gap-3" role="status">
              <RefreshCw className="w-5 h-5 text-[var(--accent)] animate-spin shrink-0" />
              <div>
                <p className="text-[14px] font-semibold text-[var(--text)]">
                  Verifying your email address...
                </p>
                <p className="text-[13px] text-[var(--text-muted)] mt-0.5">
                  Activating your account and unlocking any pending group invitations.
                </p>
              </div>
            </div>
          )}

          {/* Email Verification Error Banner */}
          {tokenError && !verifyingEmail && (
            <div className="notice-warning p-4" role="alert">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-[var(--status-warning-icon)] shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold text-[var(--status-warning-text)]">
                    {tokenError.code === 'VERIFICATION_TOKEN_EXPIRED'
                      ? 'This verification link has expired'
                      : tokenError.code === 'VERIFICATION_TOKEN_USED'
                        ? 'This verification link was already used'
                        : 'Could not verify email link'}
                  </p>
                  <p className="text-[13px] text-[var(--status-warning-text)] mt-1">{tokenError.message}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {tokenError.email && (
                      <button
                        type="button"
                        disabled={resending || resendCooldown > 0}
                        onClick={() => void handleResendVerification(tokenError.email!, true)}
                        className="btn btn-primary btn-sm"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        <span className="tabular">
                          {resendCooldown > 0
                            ? `Resend in ${resendCooldown}s`
                            : `Resend verification email`}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onClearTokenError}
                      className="btn btn-secondary btn-sm"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Primary Auth Panel */}
          <section className="panel p-5 sm:p-6">
            {/* ACCEPT INVITE MODE */}
            {inviteToken ? (
              <div>
                {inviteLoading ? (
                  <div className="py-6 flex items-center gap-3">
                    <RefreshCw className="w-5 h-5 text-[var(--accent)] animate-spin shrink-0" />
                    <div>
                      <p className="text-[14px] font-semibold text-[var(--text)]">
                        Loading group invitation...
                      </p>
                      <p className="text-[13px] text-[var(--text-muted)] mt-0.5">
                        Checking your invite details.
                      </p>
                    </div>
                  </div>
                ) : inviteError ? (
                  <div>
                    <div className="notice-warning p-4" role="alert">
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle className="w-4 h-4 text-[var(--status-warning-icon)] shrink-0 mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <p className="text-[14px] font-semibold text-[var(--status-warning-text)]">
                            {inviteError.code === 'INVITE_TOKEN_EXPIRED'
                              ? 'This invitation link has expired'
                              : inviteError.code === 'INVITE_TOKEN_USED'
                                ? 'This invitation link was already used'
                                : 'Invalid invitation link'}
                          </p>
                          <p className="text-[13px] text-[var(--status-warning-text)] mt-1 leading-relaxed">
                            {inviteError.message}
                          </p>
                          <p className="text-[12px] text-[var(--status-warning-text)] mt-2">
                            Ask a member of the group to resend your invitation from Members &amp; Settings, or sign in if your account is already active.
                          </p>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (inviteError.email) setEmail(inviteError.email);
                        onClearInviteToken();
                        setMode('signin');
                      }}
                      className="btn btn-secondary w-full mt-4"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>Back to Sign in</span>
                    </button>
                  </div>
                ) : invitePreview ? (
                  <div>
                    <div className="notice-info p-3.5 flex items-start gap-2.5 mb-5">
                      <Users className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
                      <div className="text-[13px] leading-snug">
                        <span className="font-semibold text-[var(--status-info-text)]">
                          {invitePreview.groupName
                            ? `You're invited to ${invitePreview.groupName}`
                            : 'You have a SplitWiser group invitation'}
                        </span>
                        <div className="text-[12px] text-[var(--status-info-fg)] mt-0.5">
                          Set your password below to verify your email and join right away.
                        </div>
                      </div>
                    </div>

                    <h2 className="text-[18px] font-semibold text-[var(--text)]">
                      Accept invite &amp; set password
                    </h2>

                    <form onSubmit={handleAcceptInviteSubmit} className="mt-4 space-y-4">
                      <div>
                        <label
                          htmlFor="invite-email"
                          className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5"
                        >
                          Invited email
                        </label>
                        <input
                          id="invite-email"
                          type="email"
                          value={invitePreview.email}
                          readOnly
                          disabled
                          className="field-input bg-[var(--surface-subtle)] text-[var(--text-muted)] cursor-not-allowed"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="invite-display-name"
                          className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5"
                        >
                          Display name
                        </label>
                        <input
                          id="invite-display-name"
                          type="text"
                          maxLength={60}
                          autoComplete="name"
                          value={inviteDisplayName}
                          onChange={(e) => setInviteDisplayName(e.target.value)}
                          placeholder="How friends see your name"
                          className="field-input"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="invite-password"
                          className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5"
                        >
                          Password
                        </label>
                        <PasswordInput
                          id="invite-password"
                          value={invitePassword}
                          onChange={setInvitePassword}
                          autoComplete="new-password"
                          placeholder="At least 8 characters"
                          minLength={8}
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="invite-confirm-password"
                          className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5"
                        >
                          Confirm password
                        </label>
                        <PasswordInput
                          id="invite-confirm-password"
                          value={inviteConfirmPassword}
                          onChange={setInviteConfirmPassword}
                          autoComplete="new-password"
                          placeholder="Re-enter your password"
                          minLength={8}
                        />
                      </div>

                      {formError && (
                        <div className="notice-danger px-3 py-2.5 text-[13px]" role="alert">
                          {formError}
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={submitting}
                        className="btn btn-primary w-full"
                      >
                        <UserPlus className="w-4 h-4" />
                        <span>
                          {submitting ? 'Setting up your account...' : 'Set password & join group'}
                        </span>
                        <ArrowRight className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          onClearInviteToken();
                          setMode('signin');
                        }}
                        className="btn btn-ghost btn-sm w-full"
                      >
                        Back to Sign in
                      </button>
                    </form>
                  </div>
                ) : null}
              </div>
            ) : resetToken ? (
              /* RESET PASSWORD MODE */
              <div>
                <h2 className="text-[18px] font-semibold text-[var(--text)]">
                  Set a new password
                </h2>
                <p className="text-[13px] text-[var(--text-muted)] mt-1 leading-relaxed">
                  Choose a new password of at least 8 characters. For security, you&apos;ll be signed out on all other devices.
                </p>

                {resetTokenFailure ? (
                  <div className="mt-4 space-y-4">
                    <div className="notice-warning p-4" role="alert">
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle className="w-4 h-4 text-[var(--status-warning-icon)] shrink-0 mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] font-semibold text-[var(--status-warning-text)]">
                            {resetTokenFailure.code === 'RESET_TOKEN_EXPIRED'
                              ? 'This reset link has expired'
                              : resetTokenFailure.code === 'RESET_TOKEN_USED'
                                ? 'This reset link was already used'
                                : 'Invalid password reset link'}
                          </p>
                          <p className="text-[13px] text-[var(--status-warning-text)] mt-1">
                            {resetTokenFailure.message}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (resetTokenFailure.email) {
                            setForgotEmail(resetTokenFailure.email);
                          }
                          onClearResetToken();
                          setResetTokenFailure(null);
                          setFormError(null);
                          setMode('forgot');
                        }}
                        className="btn btn-primary w-full"
                      >
                        <KeyRound className="w-4 h-4" />
                        <span>Request a new reset link</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onClearResetToken();
                          setResetTokenFailure(null);
                          setMode('signin');
                        }}
                        className="btn btn-ghost btn-sm w-full"
                      >
                        Back to Sign in
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleResetPasswordSubmit} className="mt-5 space-y-4">
                    <div>
                      <label
                        htmlFor="reset-new-password"
                        className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5"
                      >
                        New password
                      </label>
                      <PasswordInput
                        id="reset-new-password"
                        value={newPassword}
                        onChange={setNewPassword}
                        autoComplete="new-password"
                        placeholder="At least 8 characters"
                        minLength={8}
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="reset-confirm-password"
                        className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5"
                      >
                        Confirm new password
                      </label>
                      <PasswordInput
                        id="reset-confirm-password"
                        value={confirmNewPassword}
                        onChange={setConfirmNewPassword}
                        autoComplete="new-password"
                        placeholder="Re-enter your new password"
                        minLength={8}
                      />
                    </div>

                    {formError && (
                      <div className="notice-danger px-3 py-2.5 text-[13px]" role="alert">
                        {formError}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={submitting}
                      className="btn btn-primary w-full"
                    >
                      <Lock className="w-4 h-4" />
                      <span>{submitting ? 'Updating password...' : 'Update password'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onClearResetToken();
                        setFormError(null);
                        setMode('signin');
                      }}
                      className="btn btn-ghost btn-sm w-full"
                    >
                      Back to Sign in
                    </button>
                  </form>
                )}
              </div>
            ) : mode === 'verify-sent' && verifySentEmail ? (
              /* VERIFY YOUR EMAIL CONFIRMATION STATE */
              <div>
                <div className="w-10 h-10 rounded-[8px] bg-[var(--status-info-bg)] border border-[var(--status-info-border)] text-[var(--accent)] flex items-center justify-center">
                  <Mail className="w-5 h-5" />
                </div>
                <h2 className="text-[18px] font-semibold text-[var(--text)] mt-4">
                  Verify your email
                </h2>
                <p className="text-[13px] text-[var(--text-secondary)] mt-1.5 leading-relaxed">
                  We sent a single-use verification link to{' '}
                  <strong className="font-semibold text-[var(--text)] break-all">
                    {verifySentEmail}
                  </strong>
                  . Your groups and balances stay locked until you verify your email address.
                </p>
                <p className="text-[13px] text-[var(--text-muted)] mt-2 leading-relaxed">
                  Once verified — even on another browser or device — return here and sign in with your email and password.
                </p>

                {devInboxAvailable ? (
                  <div className="mt-4 notice-info p-3 text-[12px] leading-relaxed">
                    Running in demo mode? Open the <strong>Demo Inbox</strong> to verify your email in one tap.
                  </div>
                ) : (
                  <div className="mt-4 notice-info p-3 text-[12px] leading-relaxed space-y-2.5">
                    <p>
                      Email delivery isn&apos;t enabled in this hosted preview, so no email will arrive. To explore right away, sign in with one of the demo accounts below — or run{' '}
                      <code className="mono px-1 py-0.5 rounded-[4px] bg-[var(--surface)] border border-[var(--status-info-border)] text-[var(--status-info-text)]">
                        npm run dev
                      </code>{' '}
                      locally to verify new accounts using the built-in Demo Inbox.
                    </p>
                    <button
                      type="button"
                      onClick={scrollToDemoAccounts}
                      className="btn btn-secondary btn-sm"
                    >
                      <span>Use a demo account</span>
                    </button>
                  </div>
                )}

                {formError && (
                  <div className="notice-danger px-3 py-2.5 text-[13px] mt-4" role="alert">
                    {formError}
                  </div>
                )}

                <div className="mt-5 flex flex-wrap items-center gap-2">
                  {devInboxAvailable && (
                    <button
                      type="button"
                      onClick={onOpenDevInbox}
                      className="btn btn-primary flex-1"
                    >
                      <Inbox className="w-4 h-4" />
                      <span>Open Demo Inbox</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={resendCooldown > 0 || resending}
                    onClick={() => void handleResendVerification(verifySentEmail)}
                    className={`btn btn-secondary ${devInboxAvailable ? '' : 'w-full'}`}
                  >
                    <span className="tabular">
                      {resendCooldown > 0
                        ? `Resend in ${resendCooldown}s`
                        : resending
                          ? 'Sending...'
                          : 'Resend verification email'}
                    </span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setEmail(verifySentEmail);
                    setPassword('');
                    setFormError(null);
                    setUnverifiedEmail(null);
                    setMode('signin');
                  }}
                  className="btn btn-ghost btn-sm mt-3 w-full"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Sign in</span>
                </button>
              </div>
            ) : mode === 'forgot' ? (
              /* FORGOT PASSWORD FORM */
              <div>
                <h2 className="text-[18px] font-semibold text-[var(--text)]">
                  Reset your password
                </h2>
                <p className="text-[13px] text-[var(--text-muted)] mt-1 leading-relaxed">
                  Enter your email address and we will send a single-use password reset link valid for 15 minutes.
                </p>

                <form onSubmit={handleForgotSubmit} className="mt-5 space-y-4">
                  <div>
                    <label
                      htmlFor="forgot-email"
                      className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5"
                    >
                      Email address
                    </label>
                    <input
                      id="forgot-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={forgotEmail}
                      onChange={(e) => setForgotEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="field-input"
                    />
                  </div>

                  {formError && (
                    <div className="notice-danger px-3 py-2.5 text-[13px]" role="alert">
                      {formError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="btn btn-primary w-full"
                  >
                    <Mail className="w-4 h-4" />
                    <span>{submitting ? 'Sending reset link...' : 'Send reset link'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setFormError(null);
                      setMode('signin');
                    }}
                    className="btn btn-ghost btn-sm w-full"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back to Sign in</span>
                  </button>
                </form>
              </div>
            ) : mode === 'forgot-sent' && forgotSentEmail ? (
              /* FORGOT PASSWORD SENT CONFIRMATION */
              <div>
                <div className="w-10 h-10 rounded-[8px] bg-[var(--status-info-bg)] border border-[var(--status-info-border)] text-[var(--accent)] flex items-center justify-center">
                  <Mail className="w-5 h-5" />
                </div>
                <h2 className="text-[18px] font-semibold text-[var(--text)] mt-4">
                  Check your inbox
                </h2>
                <p className="text-[13px] text-[var(--text-secondary)] mt-1.5 leading-relaxed">
                  We&apos;ve sent a password reset link to{' '}
                  <strong className="font-semibold text-[var(--text)] break-all">
                    {forgotSentEmail}
                  </strong>
                  . The link is single-use and expires in 15 minutes.
                </p>

                {devInboxAvailable ? (
                  <div className="mt-4 notice-info p-3 text-[12px] leading-relaxed">
                    Running in demo mode? Open the <strong>Demo Inbox</strong> to use your reset link in one tap.
                  </div>
                ) : (
                  <div className="mt-4 notice-info p-3 text-[12px] leading-relaxed">
                    Email delivery isn&apos;t enabled in this hosted preview, so no reset email will arrive. Run{' '}
                    <code className="mono px-1 py-0.5 rounded-[4px] bg-[var(--surface)] border border-[var(--status-info-border)] text-[var(--status-info-text)]">
                      npm run dev
                    </code>{' '}
                    locally to test password resets in the built-in Demo Inbox, or sign in with a demo account below.
                  </div>
                )}

                <div className="mt-5 flex flex-wrap items-center gap-2">
                  {devInboxAvailable && (
                    <button
                      type="button"
                      onClick={onOpenDevInbox}
                      className="btn btn-primary flex-1"
                    >
                      <Inbox className="w-4 h-4" />
                      <span>Open Demo Inbox</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setEmail(forgotSentEmail);
                      setFormError(null);
                      setMode('signin');
                    }}
                    className={`btn btn-secondary ${devInboxAvailable ? '' : 'w-full'}`}
                  >
                    Back to Sign in
                  </button>
                </div>
              </div>
            ) : (
              /* SIGN IN / CREATE ACCOUNT SEGMENTED TABS */
              <div>
                <div className="notice-info flex items-center justify-between gap-2 flex-wrap px-3 py-2 text-[12px] mb-4">
                  <span>
                    {devInboxAvailable ? 'Just exploring?' : 'Exploring the hosted preview?'}
                  </span>
                  <button
                    type="button"
                    onClick={scrollToDemoAccounts}
                    className="min-h-[44px] lg:min-h-0 -my-2 lg:my-0 px-1 inline-flex items-center font-semibold text-[var(--accent)] hover:text-[var(--accent-hover)] hover:underline bg-transparent border-0 cursor-pointer"
                  >
                    {devInboxAvailable ? 'Try a demo account ↓' : 'Jump to demo accounts ↓'}
                  </button>
                </div>

                <div
                  role="tablist"
                  aria-label="Account access"
                  className="seg-control grid-cols-2 mb-5"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'signin'}
                    onClick={() => switchMainTab('signin')}
                    className={`seg-btn ${mode === 'signin' ? 'is-active' : ''}`}
                  >
                    Sign in
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'register'}
                    onClick={() => switchMainTab('register')}
                    className={`seg-btn ${mode === 'register' ? 'is-active' : ''}`}
                  >
                    Create account
                  </button>
                </div>

                {mode === 'signin' ? (
                  <div>
                    <h2 className="text-[18px] font-semibold text-[var(--text)]">
                      Sign in to SplitWiser
                    </h2>
                    <p className="text-[13px] text-[var(--text-muted)] mt-1">
                      Enter your verified email and password to open your groups.
                    </p>

                    {resetSuccessEmail && (
                      <div
                        className="notice-success p-3.5 mt-4 flex items-start gap-2.5 text-[13px]"
                        role="status"
                      >
                        <CheckCircle2 className="w-4 h-4 text-[var(--status-success-fg)] shrink-0 mt-0.5" />
                        <span className="min-w-0">
                          Password updated for{' '}
                          <strong className="font-semibold break-all">{resetSuccessEmail}</strong>.
                          Sign in with your new password.
                        </span>
                      </div>
                    )}

                    {alreadyActiveEmail && !resetSuccessEmail && (
                      <div
                        className="notice-info p-3.5 mt-4 text-[13px] leading-relaxed"
                        role="status"
                      >
                        Your account (
                        <strong className="font-semibold break-all">{alreadyActiveEmail}</strong>)
                        is already active. Sign in with your password to access your groups.
                      </div>
                    )}

                    {unverifiedEmail && (
                      <div className="notice-warning p-4 mt-4" role="alert">
                        <div className="flex items-start gap-2.5">
                          <AlertTriangle className="w-4 h-4 text-[var(--status-warning-icon)] shrink-0 mt-0.5" />
                          <div className="min-w-0 flex-1">
                            <p className="text-[13px] font-semibold text-[var(--status-warning-text)]">
                              Verify your email to view groups
                            </p>
                            <p className="text-[13px] text-[var(--status-warning-text)] mt-1 leading-relaxed">
                              Your account (<strong className="break-all">{unverifiedEmail}</strong>)
                              must be verified before signing in. Click the verification link in your
                              email first.
                            </p>
                            {!devInboxAvailable && (
                              <p className="text-[12px] text-[var(--status-warning-text)] mt-1.5 leading-relaxed">
                                Email delivery isn&apos;t enabled in this hosted preview — use a demo account below or run{' '}
                                <code className="mono px-1 py-0.5 rounded-[4px] bg-[var(--surface)] border border-[var(--status-warning-border)] text-[var(--status-warning-text)]">
                                  npm run dev
                                </code>{' '}
                                locally to test verification in the Demo Inbox.
                              </p>
                            )}
                            <div className="mt-3 flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={resending || resendCooldown > 0}
                                onClick={() => void handleResendVerification(unverifiedEmail)}
                                className="btn btn-primary btn-sm"
                              >
                                <Mail className="w-3.5 h-3.5" />
                                <span className="tabular">
                                  {resendCooldown > 0
                                    ? `Resend in ${resendCooldown}s`
                                    : resending
                                      ? 'Sending...'
                                      : 'Resend verification email'}
                                </span>
                              </button>
                              {devInboxAvailable && (
                                <button
                                  type="button"
                                  onClick={onOpenDevInbox}
                                  className="btn btn-secondary btn-sm"
                                >
                                  <Inbox className="w-3.5 h-3.5" />
                                  <span>Open Demo Inbox</span>
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    <form onSubmit={handleSignInSubmit} className="mt-5 space-y-4">
                      <div>
                        <label
                          htmlFor="signin-email"
                          className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5"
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

                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <label
                            htmlFor="signin-password"
                            className="block text-[13px] font-medium text-[var(--text-secondary)]"
                          >
                            Password
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setForgotEmail(email.trim());
                              setFormError(null);
                              setUnverifiedEmail(null);
                              setMode('forgot');
                            }}
                            className="min-h-[44px] lg:min-h-0 -my-2 lg:my-0 inline-flex items-center px-1 text-[12px] font-medium text-[var(--accent)] hover:text-[var(--accent-hover)] bg-transparent border-0 cursor-pointer"
                          >
                            Forgot password?
                          </button>
                        </div>
                        <PasswordInput
                          id="signin-password"
                          value={password}
                          onChange={setPassword}
                          autoComplete="current-password"
                          placeholder="Enter your password"
                        />
                      </div>

                      {formError && (
                        <div className="notice-danger px-3 py-2.5 text-[13px]" role="alert">
                          {formError}
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={submitting}
                        className="btn btn-primary w-full"
                      >
                        <Lock className="w-4 h-4" />
                        <span>{submitting ? 'Signing in...' : 'Sign in'}</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </form>
                  </div>
                ) : (
                  <div>
                    <h2 className="text-[18px] font-semibold text-[var(--text)]">
                      Create your account
                    </h2>
                    <p className="text-[13px] text-[var(--text-muted)] mt-1">
                      We will send a verification email before activating your groups.
                    </p>

                    <form onSubmit={handleRegisterSubmit} className="mt-5 space-y-4">
                      <div>
                        <label
                          htmlFor="register-display-name"
                          className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5"
                        >
                          Display name <span className="font-normal text-[var(--text-muted)]">(optional)</span>
                        </label>
                        <input
                          id="register-display-name"
                          type="text"
                          maxLength={60}
                          autoComplete="name"
                          value={regDisplayName}
                          onChange={(e) => setRegDisplayName(e.target.value)}
                          placeholder="How friends see your name"
                          className="field-input"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="register-email"
                          className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5"
                        >
                          Email address
                        </label>
                        <input
                          id="register-email"
                          type="email"
                          required
                          autoComplete="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="you@example.com"
                          className="field-input"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="register-password"
                          className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5"
                        >
                          Password
                        </label>
                        <PasswordInput
                          id="register-password"
                          value={password}
                          onChange={setPassword}
                          autoComplete="new-password"
                          placeholder="At least 8 characters"
                          minLength={8}
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="register-confirm-password"
                          className="block text-[13px] font-medium text-[var(--text-secondary)] mb-1.5"
                        >
                          Confirm password
                        </label>
                        <PasswordInput
                          id="register-confirm-password"
                          value={regConfirmPassword}
                          onChange={setRegConfirmPassword}
                          autoComplete="new-password"
                          placeholder="Re-enter your password"
                          minLength={8}
                        />
                      </div>

                      {formError && (
                        <div className="notice-danger px-3 py-2.5 text-[13px]" role="alert">
                          <div>{formError}</div>
                          {alreadyRegisteredError && (
                            <button
                              type="button"
                              onClick={() => switchMainTab('signin')}
                              className="btn btn-secondary btn-sm mt-2"
                            >
                              Go to Sign in
                            </button>
                          )}
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={submitting}
                        className="btn btn-primary w-full"
                      >
                        <UserPlus className="w-4 h-4" />
                        <span>{submitting ? 'Creating account...' : 'Create account'}</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </form>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Local Demo Accounts Switcher */}
          {!isSpecialTokenView && (
            <section id="quick-demo-accounts" className="panel p-5">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div>
                  <h3 className="text-[14px] font-semibold text-[var(--text)]">
                    Quick demo accounts
                  </h3>
                  <p className="text-[12px] text-[var(--text-muted)] mt-0.5">
                    One-tap sign-in to explore sample groups and expenses{' '}
                    <span className="mono text-[var(--text-secondary)]">(password: demo1234)</span>
                  </p>
                </div>
              </div>

              <div className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-[8px] overflow-hidden">
                {DEMO_ACCOUNTS.map((acct) => {
                  const isBusy = demoBusyEmail === acct.email;
                  return (
                    <button
                      key={acct.email}
                      type="button"
                      disabled={demoBusyEmail !== null}
                      onClick={() => void handleDemoClick(acct.email)}
                      className="w-full px-3.5 py-2.5 bg-[var(--surface)] hover:bg-[var(--surface-subtle)] text-left flex items-center justify-between gap-3 cursor-pointer transition-colors disabled:opacity-50"
                    >
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[var(--text)] truncate">
                          {acct.name}{' '}
                          <span className="text-[12px] font-normal text-[var(--text-muted)]">
                            ({acct.email})
                          </span>
                        </div>
                        <div className="text-[12px] text-[var(--text-muted)] truncate mt-0.5">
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
          )}
        </div>
      </main>
    </div>
  );
}
