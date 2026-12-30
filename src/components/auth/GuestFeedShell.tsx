import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  ArrowUpCircle,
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
  RefreshCw,
  Store,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { IS_CLIENT_APK } from '../../config/appMode';
import {
  APK_UPDATE_STATE_EVENT,
  CURRENT_APK_VERSION,
  getLastApkUpdateSummary,
  requestOpenApkUpdateModal,
  type ApkUpdateSummary,
} from '../../services/apkUpdateService';
import { DEFAULT_LOGO_URL, type AppTab } from '../../types/crm';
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

  const [authOpen, setAuthOpen] = useState(false);
  const [authReason, setAuthReason] = useState<string | null>(null);
  const [method, setMethod] = useState<'password' | 'magic'>('password');
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');

  const [name, setName] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [magicSentTo, setMagicSentTo] = useState<string | null>(null);
  const [apkUpdate, setApkUpdate] = useState<ApkUpdateSummary | null>(() => getLastApkUpdateSummary());

  useEffect(() => {
    const latest = getLastApkUpdateSummary();
    if (latest) setApkUpdate(latest);
    const onUpdateState = (evt: Event) => {
      const custom = evt as CustomEvent<ApkUpdateSummary>;
      if (custom.detail) setApkUpdate(custom.detail);
    };
    window.addEventListener(APK_UPDATE_STATE_EVENT, onUpdateState);
    return () => window.removeEventListener(APK_UPDATE_STATE_EVENT, onUpdateState);
  }, []);

  const openAuth = (nextMode: 'signin' | 'signup' = 'signin', reason?: string) => {
    clearError();
    setStatusMsg(null);
    setMagicSentTo(null);
    setMethod('password');
    setMode(nextMode);
    setAuthReason(reason || null);
    setAuthOpen(true);
  };

  const handleLockedTab = (tab: AppTab | 'more') => {
    if (tab === 'feed') return;
    const label = LOCKED_TAB_LABELS[tab] || 'this section';
    openAuth('signin', `Sign in or create a free Client account to open ${label}.`);
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    setStatusMsg(null);
    setSubmitting(true);
    try {
      if (mode === 'signin') {
        await signInWithEmail(email, password);
      } else {
        await signUpWithEmail(name, email, password, whatsapp);
      }
      setAuthOpen(false);
    } catch {
      // surfaced via context error
    } finally {
      setSubmitting(false);
    }
  };

  const handleMagicSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    clearError();
    setStatusMsg(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!EMAIL_RE.test(cleanEmail)) {
      setStatusMsg('Please enter a valid email address.');
      return;
    }
    setSubmitting(true);
    try {
      await sendMagicSignInLink(cleanEmail);
      setMagicSentTo(cleanEmail);
    } catch {
      // surfaced via context error
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async () => {
    clearError();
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

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 h-[52px] md:h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 safe-top">
        <div className="h-full max-w-[1440px] mx-auto px-3 md:px-6 flex items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={goHomeFeed}
            aria-label="Go to Feed Home"
            className="flex items-center gap-2 min-w-0 min-h-[44px] text-left rounded-lg hover:opacity-85 transition-opacity"
          >
            <img
              src={DEFAULT_LOGO_URL}
              alt="iClient"
              className="h-7 w-auto max-w-[36px] object-contain shrink-0"
            />
            <div className="min-w-0 flex items-center gap-1.5 leading-tight">
              <span className="font-display font-bold text-sm tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
                {IS_CLIENT_APK ? 'iClient' : 'IGDMA'}
              </span>
              <span className="text-slate-300 dark:text-slate-700">/</span>
              <span className="text-sm font-medium text-slate-600 dark:text-slate-300 truncate">
                Feed
              </span>
            </div>
          </button>

          {!IS_CLIENT_APK && (
            <nav className="hidden md:flex items-center gap-1" aria-label="Guest navigation">
              <button
                type="button"
                className="min-h-[36px] px-3.5 rounded-lg bg-accent-soft text-accent text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Home className="w-3.5 h-3.5" />
                Feed
              </button>
              <button
                type="button"
                onClick={() => handleLockedTab('dashboard')}
                className="min-h-[36px] px-3 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
              >
                <LayoutDashboard className="w-3.5 h-3.5" />
                Dashboard
              </button>
              <button
                type="button"
                onClick={() => handleLockedTab('projects')}
                className="min-h-[36px] px-3 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
              >
                <FolderKanban className="w-3.5 h-3.5" />
                Projects
              </button>
              <button
                type="button"
                onClick={() => handleLockedTab('services')}
                className="min-h-[36px] px-3 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
              >
                <Store className="w-3.5 h-3.5" />
                Services
              </button>
              <button
                type="button"
                onClick={() => handleLockedTab('ichat')}
                className="min-h-[36px] px-3 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                iChat
              </button>
            </nav>
          )}

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => openAuth('signin')}
              className="min-h-[36px] px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => openAuth('signup', 'Create your free Client Portal account to post, react, comment, and track projects.')}
              className="min-h-[36px] px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white text-xs font-semibold whitespace-nowrap"
            >
              Sign Up
            </button>
          </div>
        </div>
      </header>

      {/* Public Community Feed */}
      <main className="flex-1 px-0 md:px-6 pt-0 pb-[60px] md:py-5 md:pb-8 min-w-0 max-w-[1440px] w-full mx-auto">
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

      {/* Sign In / Create Client Account Modal */}
      {authOpen && (
        <div
          className="fixed inset-0 z-[80] bg-slate-950/55 backdrop-blur-[2px] flex items-end md:items-center justify-center md:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Sign in or create client account"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setAuthOpen(false);
          }}
        >
          <div className="w-full max-w-md max-h-[92dvh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-t-3xl md:rounded-2xl p-5 sm:p-6 shadow-2xl space-y-4 safe-bottom">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src={DEFAULT_LOGO_URL}
                  alt={IS_CLIENT_APK ? 'iClient' : 'IGDMA'}
                  className="h-9 w-auto max-w-[48px] object-contain shrink-0"
                />
                <div className="min-w-0">
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100 leading-tight">
                    {mode === 'signin' ? 'Sign In' : 'Create Client Account'}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {authReason || 'Continue browsing the Feed or sign in for full access.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAuthOpen(false)}
                aria-label="Close sign in dialog"
                className="min-w-[40px] min-h-[40px] -mr-1.5 -mt-1 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Primary Method Toggle: Password FIRST, then Email Link */}
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <button
                type="button"
                onClick={() => {
                  clearError();
                  setStatusMsg(null);
                  setMagicSentTo(null);
                  setMethod('password');
                }}
                className={`flex-1 min-h-[40px] px-3 text-xs font-semibold rounded-lg transition-colors ${
                  method === 'password'
                    ? 'bg-slate-900 dark:bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Password
              </button>
              <button
                type="button"
                onClick={() => {
                  clearError();
                  setStatusMsg(null);
                  setMagicSentTo(null);
                  setMethod('magic');
                  setMode('signin');
                }}
                className={`flex-1 min-h-[40px] px-3 text-xs font-semibold rounded-lg transition-colors ${
                  method === 'magic'
                    ? 'bg-slate-900 dark:bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Email Link
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="p-3 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-200 leading-relaxed"
              >
                {error}
              </div>
            )}

            {statusMsg && (
              <div
                role="status"
                className="p-3 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40 text-xs text-blue-800 dark:text-blue-200 leading-relaxed"
              >
                {statusMsg}
              </div>
            )}

            {method === 'magic' ? (
              magicSentTo ? (
                <div className="space-y-3 py-1 text-center">
                  <div className="w-11 h-11 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-600 flex items-center justify-center mx-auto">
                    <CheckCircle2 className="w-5 h-5" />
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    Sign-in link sent to <strong className="break-all">{magicSentTo}</strong>. Open the newest link on this device to sign in.
                  </p>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleMagicSubmit()}
                    className="w-full min-h-[42px] rounded-xl bg-slate-900 dark:bg-blue-600 text-white text-xs font-semibold disabled:opacity-60"
                  >
                    {submitting ? 'Sending...' : 'Resend Sign-In Link'}
                  </button>
                </div>
              ) : (
                <form onSubmit={(e) => void handleMagicSubmit(e)} className="space-y-3">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Enter your email to receive a free one-tap passwordless sign-in link.
                  </p>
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
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full h-11 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    <span>{submitting ? 'Sending link...' : 'Send Sign-In Link'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              )
            ) : (
              <>
                <div className="flex items-center gap-4 border-b border-slate-200 dark:border-slate-800 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      clearError();
                      setStatusMsg(null);
                      setMode('signin');
                    }}
                    className={`pb-2 font-semibold border-b-2 transition-colors ${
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
                      setStatusMsg(null);
                      setMode('signup');
                    }}
                    className={`pb-2 font-semibold border-b-2 transition-colors ${
                      mode === 'signup'
                        ? 'text-slate-900 dark:text-slate-100 border-slate-900 dark:border-blue-500'
                        : 'text-slate-400 border-transparent hover:text-slate-700 dark:hover:text-slate-200'
                    }`}
                  >
                    Create Client Account
                  </button>
                </div>

                <form onSubmit={(e) => void handlePasswordSubmit(e)} className="space-y-3">
                  {mode === 'signup' && (
                    <>
                      <div className="relative">
                        <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          required
                          autoComplete="name"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="Full name or company"
                          className="w-full h-11 pl-10 pr-4 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600"
                        />
                      </div>
                      <div className="space-y-1">
                        <div className="relative">
                          <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="tel"
                            autoComplete="tel"
                            maxLength={40}
                            value={whatsapp}
                            onChange={(e) => setWhatsapp(e.target.value)}
                            placeholder="WhatsApp number (e.g. +880 17XX XXX XXX)"
                            className="w-full h-11 pl-10 pr-4 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600"
                          />
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 px-1">
                          Kept private for support — never shown on the public Feed.
                        </p>
                      </div>
                    </>
                  )}

                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Email address"
                      className="w-full h-11 pl-10 pr-4 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-600"
                    />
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
                      placeholder={mode === 'signup' ? 'Create password (min 6 chars)' : 'Password'}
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

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full h-11 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    <span>
                      {submitting
                        ? 'Please wait...'
                        : mode === 'signin'
                          ? 'Sign In'
                          : 'Sign Up as Client'}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </button>

                  {mode === 'signin' && (
                    <div className="flex items-center justify-between pt-0.5 text-xs">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleResetPassword()}
                        className="font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        Forgot password?
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          clearError();
                          setStatusMsg(null);
                          setMode('signup');
                        }}
                        className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                      >
                        New client? Sign up
                      </button>
                    </div>
                  )}
                </form>
              </>
            )}

            <div className="relative flex items-center py-0.5">
              <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
              <span className="px-3 text-[11px] font-medium uppercase tracking-wider text-slate-400">
                or
              </span>
              <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleGoogle()}
              className="w-full min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold flex items-center justify-center gap-2.5 disabled:opacity-60"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z" />
                <path fill="#34A853" d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.08.73-2.47 1.16-4.22 1.16-3.24 0-5.99-2.19-6.97-5.13H1.03v3.14C3.04 21.14 7.21 24 12 24z" />
                <path fill="#FBBC05" d="M5.03 14.02c-.25-.73-.39-1.51-.39-2.32s.14-1.59.39-2.32V6.24H1.03C.37 7.56 0 9.04 0 11.7c0 2.66.37 4.14 1.03 5.46l4-3.14z" />
                <path fill="#EA4335" d="M12 4.75c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.09 15.3 0 12 0 7.21 0 3.04 2.86 1.03 7.16l4 3.14c.98-2.94 3.73-5.55 6.97-5.55z" />
              </svg>
              <span>Continue with Google</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setAuthOpen(false);
                requestOpenApkUpdateModal(true, true);
              }}
              className={`w-full min-h-[46px] px-3.5 py-2 rounded-xl border text-xs font-medium flex items-center justify-between gap-2 transition-colors ${
                apkUpdate?.hasUpdate && apkUpdate.bestUpdate
                  ? 'border-blue-300 dark:border-blue-800 bg-blue-50/80 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100/80 dark:hover:bg-blue-950/60'
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                {apkUpdate?.hasUpdate && apkUpdate.bestUpdate ? (
                  <ArrowUpCircle className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                )}
                <span className="truncate font-semibold">
                  {apkUpdate?.hasUpdate && apkUpdate.bestUpdate
                    ? `iClient APK Update Ready · v${apkUpdate.bestUpdate.version}`
                    : `iClient Android APK · v${apkUpdate?.installedVersion || CURRENT_APK_VERSION}`}
                </span>
              </span>
              <span className="shrink-0 text-[11px] font-semibold whitespace-nowrap">
                {apkUpdate?.hasUpdate ? 'Update' : 'Check Update'}
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
