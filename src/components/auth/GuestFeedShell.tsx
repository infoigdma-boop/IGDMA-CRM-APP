import React, { useState } from 'react';
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  FolderKanban,
  Home,
  LayoutDashboard,
  LayoutGrid,
  Lock,
  Mail,
  MessageSquare,
  Phone,
  ShieldCheck,
  Store,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { getApkPreviewInitialAuth, useIsClientApk } from '../../config/appMode';
import { sendEmailOtp, verifyEmailOtp } from '../../services/otpAuthService';
import { DEFAULT_LOGO_URL, type AppTab } from '../../types/crm';
import { getHashQueryParam, updateHashQuery } from '../../utils/urlQuery';
import { FeedPage } from '../../pages/FeedPage';

const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

const LOCKED_TAB_LABELS: Record<string, string> = {
  dashboard: 'Dashboard',
  projects: 'Projects',
  workdiary: 'Work Diary',
  ichat: 'iChat',
  services: 'Services',
  more: 'More Options',
};

export const GuestFeedShell: React.FC = () => {
  const {
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    sendMagicSignInLink,
    resetPassword,
    error,
    clearError,
  } = useAuth();

  const { isClientApk } = useIsClientApk();
  const [authOpen, setAuthOpen] = useState(() => {
    const a = getHashQueryParam('auth') || getApkPreviewInitialAuth();
    return a === 'signin' || a === 'signup';
  });
  const [authReason, setAuthReason] = useState<string | null>(null);
  const [method, setMethod] = useState<'password' | 'magic'>('password');
  const [mode, setMode] = useState<'signin' | 'signup'>(() =>
    (getHashQueryParam('auth') || getApkPreviewInitialAuth()) === 'signup' ? 'signup' : 'signin',
  );

  const [name, setName] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [magicSentTo, setMagicSentTo] = useState<string | null>(null);

  // 6-digit OTP state for Signup & Email OTP Login
  const [signupOtpStage, setSignupOtpStage] = useState(false);
  const [signupOtpCode, setSignupOtpCode] = useState('');
  const [loginOtpSentTo, setLoginOtpSentTo] = useState<string | null>(null);
  const [loginOtpCode, setLoginOtpCode] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const closeAuth = () => {
    setAuthOpen(false);
    updateHashQuery({ auth: null });
  };

  const openAuth = (nextMode: 'signin' | 'signup' = 'signin', reason?: string) => {
    clearError();
    setLocalError(null);
    setStatusMsg(null);
    setMagicSentTo(null);
    setSignupOtpStage(false);
    setSignupOtpCode('');
    setLoginOtpSentTo(null);
    setLoginOtpCode('');
    setMethod('password');
    setMode(nextMode);
    setAuthReason(reason || null);
    setAuthOpen(true);
    updateHashQuery({ auth: nextMode });
  };

  const handleLockedTab = (tab: AppTab | 'more') => {
    if (tab === 'feed') return;
    const label = LOCKED_TAB_LABELS[tab] || 'this section';
    openAuth('signin', `Sign in or create a free Client account to open ${label}.`);
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    setLocalError(null);
    setStatusMsg(null);

    if (mode === 'signin') {
      setSubmitting(true);
      try {
        await signInWithEmail(email, password);
        closeAuth();
      } catch {
        // surfaced via context error
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanName) {
      setLocalError('Please enter your full name.');
      return;
    }
    if (!EMAIL_RE.test(cleanEmail)) {
      setLocalError('Please enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setLocalError('Password must be at least 6 characters.');
      return;
    }

    setSubmitting(true);
    try {
      if (!signupOtpStage) {
        await sendEmailOtp({ email: cleanEmail, purpose: 'signup', name: cleanName });
        setSignupOtpStage(true);
        setSignupOtpCode('');
        setStatusMsg(`We sent a 6-digit confirmation code to ${cleanEmail}. Enter it below to finish creating your account.`);
      } else {
        const cleanCode = signupOtpCode.replace(/\D+/g, '').slice(0, 6);
        if (cleanCode.length !== 6) {
          setLocalError('Enter the 6-digit confirmation code sent to your email.');
          setSubmitting(false);
          return;
        }
        await verifyEmailOtp({ email: cleanEmail, code: cleanCode, purpose: 'signup' });
        await signUpWithEmail(cleanName, cleanEmail, password, whatsapp);
        closeAuth();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Verification failed.';
      setLocalError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendSignupOtp = async () => {
    clearError();
    setLocalError(null);
    setStatusMsg(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!EMAIL_RE.test(cleanEmail)) return;
    setSubmitting(true);
    try {
      await sendEmailOtp({ email: cleanEmail, purpose: 'signup', name: name.trim() });
      setStatusMsg(`New 6-digit code sent to ${cleanEmail}.`);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not resend code.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendLoginOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    clearError();
    setLocalError(null);
    setStatusMsg(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!EMAIL_RE.test(cleanEmail)) {
      setLocalError('Please enter a valid email address.');
      return;
    }
    setSubmitting(true);
    try {
      await sendEmailOtp({ email: cleanEmail, purpose: 'login' });
      setLoginOtpSentTo(cleanEmail);
      setLoginOtpCode('');
      setStatusMsg(`6-digit login code sent to ${cleanEmail}.`);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not send login OTP.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyLoginOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    setLocalError(null);
    setStatusMsg(null);
    const targetEmail = (loginOtpSentTo || email).trim().toLowerCase();
    const cleanCode = loginOtpCode.replace(/\D+/g, '').slice(0, 6);
    if (!EMAIL_RE.test(targetEmail) || cleanCode.length !== 6) {
      setLocalError('Enter the 6-digit verification code sent to your email.');
      return;
    }
    setSubmitting(true);
    try {
      const verifyRes = await verifyEmailOtp({ email: targetEmail, code: cleanCode, purpose: 'login' });
      if (verifyRes.customToken) {
        const { signInWithCustomToken } = await import('firebase/auth');
        const { auth } = await import('../../config/firebase');
        await signInWithCustomToken(auth, verifyRes.customToken);
        closeAuth();
        return;
      }
      // Complete passwordless Firebase Auth session handoff via sign-in confirmation link
      await sendMagicSignInLink(targetEmail);
      setMagicSentTo(targetEmail);
      setStatusMsg(
        `6-digit OTP confirmed! Open the one-tap confirmation link sent to ${targetEmail} to complete Firebase sign-in.`,
      );
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async () => {
    clearError();
    setLocalError(null);
    setStatusMsg(null);
    const cleanEmail = email.trim();
    if (!EMAIL_RE.test(cleanEmail)) {
      setStatusMsg('Enter your email address first, then click Forgot password.');
      return;
    }
    setSubmitting(true);
    try {
      await resetPassword(cleanEmail);
      setStatusMsg(`Password reset email sent to ${cleanEmail}. Check your inbox to set a new password.`);
    } catch {
      // surfaced via context error
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogle = async () => {
    clearError();
    setLocalError(null);
    setStatusMsg(null);
    setSubmitting(true);
    try {
      await signInWithGoogle();
      setAuthOpen(false);
    } catch {
      // surfaced via context error
    } finally {
      setSubmitting(false);
    }
  };

  const goHomeFeed = () => {
    setAuthOpen(false);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('iclient:go-feed-home'));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const displayError = localError || error;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 h-[52px] md:h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-100 dark:border-slate-800/70 safe-top">
        <div className="h-full max-w-[1440px] mx-auto px-3 md:px-6 flex items-center gap-3 md:gap-5">
          <div className="flex items-center gap-3 md:gap-5 min-w-0">
            <button
              type="button"
              onClick={goHomeFeed}
              aria-label="Go to Feed Home"
              className="flex items-center gap-2 min-w-0 min-h-[40px] text-left rounded-lg hover:opacity-85 transition-opacity shrink-0"
            >
              <img
                src={DEFAULT_LOGO_URL}
                alt="iClient"
                className="h-7 w-auto max-w-[36px] object-contain shrink-0"
              />
              <div className="min-w-0 flex items-center gap-1.5 leading-tight">
                <span className="font-display font-bold text-sm tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
                  {isClientApk ? 'iClient' : 'IGDMA'}
                </span>
                <span className="text-slate-300 dark:text-slate-700">/</span>
                <span className="text-sm font-medium text-slate-600 dark:text-slate-300 truncate">
                  Feed
                </span>
              </div>
            </button>

            {!isClientApk && (
              <nav className="hidden md:flex items-center gap-1" aria-label="Guest navigation">
                <button
                  type="button"
                  onClick={goHomeFeed}
                  className="min-h-[38px] px-4 py-2 rounded-lg bg-accent-soft text-accent text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Home className="w-3.5 h-3.5" />
                  Feed
                </button>
                <button
                  type="button"
                  onClick={() => handleLockedTab('dashboard')}
                  className="min-h-[38px] px-4 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <LayoutDashboard className="w-3.5 h-3.5" />
                  Dashboard
                </button>
                <button
                  type="button"
                  onClick={() => handleLockedTab('projects')}
                  className="min-h-[38px] px-4 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <FolderKanban className="w-3.5 h-3.5" />
                  Projects
                </button>
                <button
                  type="button"
                  onClick={() => handleLockedTab('services')}
                  className="min-h-[38px] px-4 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Store className="w-3.5 h-3.5" />
                  Services
                </button>
                <button
                  type="button"
                  onClick={() => handleLockedTab('ichat')}
                  className="min-h-[38px] px-4 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  iChat
                </button>
              </nav>
            )}
          </div>

          <div className="ml-auto flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => openAuth('signin')}
              className="min-h-[38px] px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap transition-colors"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => openAuth('signup', 'Create your free Client Portal account to post, react, comment, and track projects.')}
              className="min-h-[38px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap transition-colors"
            >
              Sign Up
            </button>
          </div>
        </div>
      </header>

      {/* Public Community Feed */}
      <main className="flex-1 px-0 pt-0 pb-[calc(72px+env(safe-area-inset-bottom,0px))] md:pb-8 min-w-0 w-full">
        <FeedPage
          isGuest
          onNavigate={(tab) => handleLockedTab(tab)}
          onRequireAuth={(nextMode, reason) => openAuth(nextMode || 'signin', reason)}
        />
      </main>

      {/* Mobile Bottom Tab Bar — Feed active, other options prompt Sign In */}
      <nav
        aria-label="Mobile guest navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 safe-bottom"
      >
        <div className="grid grid-cols-5 h-[60px]">
          <button
            type="button"
            onClick={goHomeFeed}
            className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-accent"
          >
            <Home className="w-5 h-5" />
            <span className="text-[10px] font-semibold">Feed</span>
          </button>
          <button
            type="button"
            onClick={() => handleLockedTab('projects')}
            className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-slate-500 dark:text-slate-400"
          >
            <FolderKanban className="w-5 h-5" />
            <span className="text-[10px] font-medium">Projects</span>
          </button>
          <button
            type="button"
            onClick={() => handleLockedTab('workdiary')}
            className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-slate-500 dark:text-slate-400"
          >
            <Camera className="w-5 h-5" />
            <span className="text-[10px] font-medium">Diary</span>
          </button>
          <button
            type="button"
            onClick={() => handleLockedTab('ichat')}
            className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-slate-500 dark:text-slate-400"
          >
            <MessageSquare className="w-5 h-5" />
            <span className="text-[10px] font-medium">iChat</span>
          </button>
          <button
            type="button"
            onClick={() => handleLockedTab('more')}
            className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-slate-500 dark:text-slate-400"
          >
            <LayoutGrid className="w-5 h-5" />
            <span className="text-[10px] font-medium">More</span>
          </button>
        </div>
      </nav>

      {/* Redesigned Executive Sign In / Create Account Modal — Email & Password First */}
      {authOpen && (
        <div
          className="fixed inset-0 z-[80] bg-slate-950/60 backdrop-blur-xs flex items-end md:items-center justify-center md:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Sign in or create account"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) closeAuth();
          }}
        >
          <div className="w-full max-w-[440px] max-h-[94dvh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl md:rounded-2xl shadow-2xl overflow-hidden safe-bottom">
            {/* Refined Top Brand Header */}
            <div className="px-6 pt-5 pb-4 bg-slate-50/90 dark:bg-slate-950/70 border-b border-slate-200/80 dark:border-slate-800 flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-1.5 flex items-center justify-center shadow-2xs shrink-0">
                  <img
                    src={DEFAULT_LOGO_URL}
                    alt={isClientApk ? 'iClient' : 'IGDMA'}
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 tracking-wide">
                    {isClientApk ? 'iClient Portal Access' : 'IGDMA Workspace Access'}
                  </p>
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100 leading-tight mt-0.5">
                    {method === 'magic'
                      ? 'Email OTP Login'
                      : mode === 'signin'
                        ? 'Sign in with Email'
                        : signupOtpStage
                          ? 'Verify Email Code'
                          : 'Create Client Account'}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={closeAuth}
                aria-label="Close sign in dialog"
                className="min-w-[36px] min-h-[36px] -mr-1 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              {authReason && (
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 rounded-xl px-3.5 py-2.5">
                  {authReason}
                </p>
              )}

              {/* Primary Method Switcher at Top: Email & Password FIRST, Email OTP SECOND */}
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-full">
                <button
                  type="button"
                  onClick={() => {
                    clearError();
                    setLocalError(null);
                    setStatusMsg(null);
                    setMagicSentTo(null);
                    setMethod('password');
                  }}
                  className={`min-h-[38px] px-4 py-2 text-xs font-semibold rounded-full whitespace-nowrap transition-all ${
                    method === 'password'
                      ? 'bg-slate-900 dark:bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Email &amp; Password
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearError();
                    setLocalError(null);
                    setStatusMsg(null);
                    setMagicSentTo(null);
                    setLoginOtpSentTo(null);
                    setLoginOtpCode('');
                    setMethod('magic');
                    setMode('signin');
                  }}
                  className={`min-h-[38px] px-4 py-2 text-xs font-semibold rounded-full whitespace-nowrap transition-all ${
                    method === 'magic'
                      ? 'bg-slate-900 dark:bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Email OTP Login
                </button>
              </div>

              {displayError && (
                <div
                  role="alert"
                  className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-200 leading-relaxed space-y-2"
                >
                  <p>{displayError}</p>
                  {method === 'password' && mode === 'signin' && (
                    <div className="flex items-center gap-3 pt-0.5">
                      <button
                        type="button"
                        onClick={() => void handleResetPassword()}
                        className="font-semibold text-rose-800 dark:text-rose-100 underline"
                      >
                        Reset password
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          clearError();
                          setLocalError(null);
                          setMethod('magic');
                        }}
                        className="font-semibold text-rose-800 dark:text-rose-100 underline"
                      >
                        Use Email OTP instead
                      </button>
                    </div>
                  )}
                </div>
              )}

              {statusMsg && (
                <div
                  role="status"
                  className="p-3.5 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40 text-xs text-blue-800 dark:text-blue-200 leading-relaxed"
                >
                  {statusMsg}
                </div>
              )}

              {method === 'magic' ? (
                magicSentTo ? (
                  <div className="space-y-3 py-2 text-center">
                    <div className="w-11 h-11 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-600 flex items-center justify-center mx-auto">
                      <CheckCircle2 className="w-5 h-5" />
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      OTP confirmed for <strong className="break-all">{magicSentTo}</strong>. Open the confirmation link in your inbox on this device to complete login.
                    </p>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => {
                        setMagicSentTo(null);
                        setLoginOtpSentTo(null);
                        setLoginOtpCode('');
                      }}
                      className="w-full min-h-[42px] rounded-xl bg-slate-900 dark:bg-blue-600 text-white text-xs font-semibold disabled:opacity-60"
                    >
                      Use Another Email
                    </button>
                  </div>
                ) : loginOtpSentTo ? (
                  <form onSubmit={(e) => void handleVerifyLoginOtp(e)} className="space-y-3.5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Enter the 6-digit login code sent to <strong className="text-slate-800 dark:text-slate-200">{loginOtpSentTo}</strong>.
                    </p>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        6-Digit Email OTP
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        required
                        value={loginOtpCode}
                        onChange={(e) => setLoginOtpCode(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                        placeholder="••••••"
                        className="w-full h-12 px-4 text-center font-mono text-lg tracking-[0.45em] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={submitting || loginOtpCode.length !== 6}
                      className="w-full h-11 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
                    >
                      <span>{submitting ? 'Verifying OTP...' : 'Verify OTP & Continue'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <div className="flex items-center justify-between text-xs pt-1">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleSendLoginOtp()}
                        className="font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        Resend 6-digit code
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setLoginOtpSentTo(null);
                          setLoginOtpCode('');
                        }}
                        className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                      >
                        Change email
                      </button>
                    </div>
                  </form>
                ) : (
                  <form onSubmit={(e) => void handleSendLoginOtp(e)} className="space-y-3.5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Enter your email address to receive a 6-digit verification code for OTP login.
                    </p>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        Email Address
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="email"
                          required
                          autoComplete="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="client@company.com"
                          className="w-full h-11 pl-10 pr-4 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600"
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full h-11 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
                    >
                      <span>{submitting ? 'Sending OTP...' : 'Send 6-Digit Login OTP'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </form>
                )
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        clearError();
                        setLocalError(null);
                        setStatusMsg(null);
                        setSignupOtpStage(false);
                        setMode('signin');
                        updateHashQuery({ auth: 'signin' });
                      }}
                      className={`pb-2.5 px-1 font-semibold border-b-2 transition-colors ${
                        mode === 'signin'
                          ? 'text-slate-900 dark:text-slate-100 border-slate-900 dark:border-blue-500'
                          : 'text-slate-400 border-transparent hover:text-slate-700 dark:hover:text-slate-200'
                      }`}
                    >
                      Sign In
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        clearError();
                        setLocalError(null);
                        setStatusMsg(null);
                        setSignupOtpStage(false);
                        setMode('signup');
                        updateHashQuery({ auth: 'signup' });
                      }}
                      className={`pb-2.5 px-1 font-semibold border-b-2 transition-colors ${
                        mode === 'signup'
                          ? 'text-slate-900 dark:text-slate-100 border-slate-900 dark:border-blue-500'
                          : 'text-slate-400 border-transparent hover:text-slate-700 dark:hover:text-slate-200'
                      }`}
                    >
                      Create Client Account
                    </button>
                  </div>

                  <form onSubmit={(e) => void handlePasswordSubmit(e)} className="space-y-3.5">
                    {mode === 'signup' && signupOtpStage ? (
                      <div className="space-y-3.5">
                        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-3 text-xs text-slate-600 dark:text-slate-300 space-y-0.5">
                          <p className="font-semibold text-slate-900 dark:text-slate-100">{name}</p>
                          <p className="truncate">{email}</p>
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                            Enter 6-Digit Email Verification Code
                          </label>
                          <input
                            type="text"
                            inputMode="numeric"
                            required
                            maxLength={6}
                            value={signupOtpCode}
                            onChange={(e) => setSignupOtpCode(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                            placeholder="••••••"
                            className="w-full h-12 px-4 text-center font-mono text-lg tracking-[0.45em] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={submitting || signupOtpCode.length !== 6}
                          className="w-full h-11 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                        >
                          <span>{submitting ? 'Confirming OTP...' : 'Confirm OTP & Create Account'}</span>
                          <ArrowRight className="w-4 h-4" />
                        </button>
                        <div className="flex items-center justify-between text-xs pt-0.5">
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => void handleResendSignupOtp()}
                            className="font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            Resend code
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSignupOtpStage(false);
                              setSignupOtpCode('');
                            }}
                            className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                          >
                            Edit name / email
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {mode === 'signup' && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                                Full Name
                              </label>
                              <div className="relative">
                                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                                <input
                                  type="text"
                                  required
                                  autoComplete="name"
                                  value={name}
                                  onChange={(e) => setName(e.target.value)}
                                  placeholder="Alex Rahman"
                                  className="w-full h-11 pl-10 pr-3 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600"
                                />
                              </div>
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                                WhatsApp / Mobile
                              </label>
                              <div className="relative">
                                <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                                <input
                                  type="tel"
                                  autoComplete="tel"
                                  maxLength={40}
                                  value={whatsapp}
                                  onChange={(e) => setWhatsapp(e.target.value)}
                                  placeholder="+880 17XX XXX XXX"
                                  className="w-full h-11 pl-10 pr-3 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600"
                                />
                              </div>
                            </div>
                          </div>
                        )}

                        <div>
                          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                            Email Address
                          </label>
                          <div className="relative">
                            <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="email"
                              required
                              autoComplete="email"
                              value={email}
                              onChange={(e) => setEmail(e.target.value)}
                              placeholder="name@company.com"
                              className="w-full h-11 pl-10 pr-4 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600"
                            />
                          </div>
                        </div>

                        <div>
                          <div className="flex items-center justify-between mb-1.5">
                            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                              Password
                            </label>
                            {mode === 'signin' && (
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => void handleResetPassword()}
                                className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                              >
                                Forgot password?
                              </button>
                            )}
                          </div>
                          <div className="relative">
                            <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type={showPassword ? 'text' : 'password'}
                              required
                              minLength={6}
                              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                              value={password}
                              onChange={(e) => setPassword(e.target.value)}
                              placeholder={mode === 'signup' ? 'Create password (min 6 chars)' : 'Enter your password'}
                              className="w-full h-11 pl-10 pr-12 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600"
                            />
                            <button
                              type="button"
                              onClick={() => setShowPassword((v) => !v)}
                              aria-label={showPassword ? 'Hide password' : 'Show password'}
                              className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                            >
                              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>

                        <button
                          type="submit"
                          disabled={submitting}
                          className="w-full h-11 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                        >
                          <span>
                            {submitting
                              ? 'Please wait...'
                              : mode === 'signin'
                                ? 'Sign In with Email'
                                : 'Send 6-Digit Email OTP'}
                          </span>
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </form>
                </div>
              )}

              <div className="relative flex items-center py-0.5">
                <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
                <span className="px-3 text-[11px] font-semibold text-slate-400">
                  or quick sign in
                </span>
                <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
              </div>

              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleGoogle()}
                className="w-full min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold flex items-center justify-center gap-2.5 transition-colors disabled:opacity-60"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z" />
                  <path fill="#34A853" d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.08.73-2.47 1.16-4.22 1.16-3.24 0-5.99-2.19-6.97-5.13H1.03v3.14C3.04 21.14 7.21 24 12 24z" />
                  <path fill="#FBBC05" d="M5.03 14.02c-.25-.73-.39-1.51-.39-2.32s.14-1.59.39-2.32V6.24H1.03C.37 7.56 0 9.04 0 11.7c0 2.66.37 4.14 1.03 5.46l4-3.14z" />
                  <path fill="#EA4335" d="M12 4.75c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.09 15.3 0 12 0 7.21 0 3.04 2.86 1.03 7.16l4 3.14c.98-2.94 3.73-5.55 6.97-5.55z" />
                </svg>
                <span>Continue with Google</span>
              </button>

              <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-400 pt-0.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>Verified workspaces &amp; role-scoped access</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
