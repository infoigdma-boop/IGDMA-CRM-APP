import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Camera,
  Clock,
  CreditCard,
  Eye,
  EyeOff,
  Globe,
  Layers,
  Lock,
  Mail,
  MessageSquare,
  Phone,
  Receipt,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Store,
  User,
  X,
} from 'lucide-react';
import { collection, doc, getDocs, limit, query, serverTimestamp, setDoc, where } from 'firebase/firestore';
import { db } from '../config/firebase';
import { useAuth } from '../context/AuthContext';
import { clampStr, makeId } from '../services/firestoreService';
import { sendEmailOtp, verifyEmailOtp } from '../services/otpAuthService';
import { getCategoryVisual } from '../config/serviceMarketplace';
import { IS_CLIENT_APK } from '../config/appMode';
import { DEFAULT_LOGO_URL, type CrmService } from '../types/crm';

export const PENDING_SERVICE_STORAGE_KEY = 'igdma_pending_service_id';

const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

function normalizeWebsiteUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProto);
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || !parsed.hostname.includes('.')) {
      return null;
    }
    return parsed.toString().slice(0, 300);
  } catch {
    return null;
  }
}

export const AuthPage: React.FC = () => {
  const {
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    sendMagicSignInLink,
    resetPassword,
    error,
    clearError,
  } = useAuth();

  // Public services catalog
  const [publicServices, setPublicServices] = useState<CrmService[]>([]);
  const [servicesLoading, setServicesLoading] = useState(true);
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [serviceSearch, setServiceSearch] = useState('');

  // Auth modal state
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authContextService, setAuthContextService] = useState<string | null>(null);
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [clientAuthMethod, setClientAuthMethod] = useState<'password' | 'magic'>('password');
  const [magicLinkSentTo, setMagicLinkSentTo] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resetSentMsg, setResetSentMsg] = useState<string | null>(null);
  const [localAuthError, setLocalAuthError] = useState<string | null>(null);
  const [signupOtpStage, setSignupOtpStage] = useState(false);
  const [signupOtpCode, setSignupOtpCode] = useState('');
  const [loginOtpSentTo, setLoginOtpSentTo] = useState<string | null>(null);
  const [loginOtpCode, setLoginOtpCode] = useState('');

  // Free Website Audit hero form
  const [auditUrl, setAuditUrl] = useState('');
  const [auditEmail, setAuditEmail] = useState('');
  const [auditName, setAuditName] = useState('');
  const [auditNotes, setAuditNotes] = useState('');
  const [auditSubmitting, setAuditSubmitting] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditResult, setAuditResult] = useState<{
    id: string;
    websiteUrl: string;
    email: string;
    emailed: boolean;
  } | null>(null);

  useEffect(() => {
    if (IS_CLIENT_APK) {
      setServicesLoading(false);
      return;
    }
    let active = true;
    const loadAllActiveServices = async () => {
      setServicesLoading(true);
      try {
        const q = query(
          collection(db, 'crm_services'),
          where('active', '==', true),
          limit(50),
        );
        const snap = await getDocs(q);
        if (!active) return;
        const rows = snap.docs
          .map((d) => d.data() as CrmService)
          .sort(
            (a, b) =>
              Number(Boolean(b.featured)) - Number(Boolean(a.featured)) ||
              a.category.localeCompare(b.category) ||
              a.defaultRateUsd - b.defaultRateUsd,
          );
        setPublicServices(rows);
      } catch {
        // Non-blocking public catalog preview
      } finally {
        if (active) setServicesLoading(false);
      }
    };
    void loadAllActiveServices();
    return () => {
      active = false;
    };
  }, []);

  const categories = useMemo(() => {
    const set = new Set<string>(['All']);
    publicServices.forEach((s) => {
      if (s.category?.trim()) set.add(s.category.trim());
    });
    return Array.from(set);
  }, [publicServices]);

  const filteredServices = useMemo(() => {
    const q = serviceSearch.trim().toLowerCase();
    return publicServices.filter((svc) => {
      const catOk = categoryFilter === 'All' || svc.category === categoryFilter;
      if (!catOk) return false;
      if (!q) return true;
      return (
        svc.name.toLowerCase().includes(q) ||
        svc.category.toLowerCase().includes(q) ||
        svc.description.toLowerCase().includes(q) ||
        (svc.tags || []).some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [publicServices, categoryFilter, serviceSearch]);

  const handleGoogle = async (pendingService?: CrmService) => {
    clearError();
    if (pendingService) {
      try {
        sessionStorage.setItem(PENDING_SERVICE_STORAGE_KEY, pendingService.id);
      } catch {
        // ignore storage errors
      }
      setAuthContextService(pendingService.name);
    } else {
      try {
        sessionStorage.removeItem(PENDING_SERVICE_STORAGE_KEY);
      } catch {
        // ignore storage errors
      }
      setAuthContextService(null);
    }
    setSubmitting(true);
    try {
      await signInWithGoogle();
    } catch {
      // On desktop web, open sign-in modal so user sees any popup blocker / auth error clearly
      if (!IS_CLIENT_APK) {
        setAuthModalOpen(true);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    setLocalAuthError(null);
    setResetSentMsg(null);

    if (mode === 'signin') {
      setSubmitting(true);
      try {
        await signInWithEmail(email, password);
      } catch {
        // error shown via context
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanName) {
      setLocalAuthError('Please enter your full name.');
      return;
    }
    if (!EMAIL_RE.test(cleanEmail)) {
      setLocalAuthError('Please enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setLocalAuthError('Password must be at least 6 characters.');
      return;
    }

    setSubmitting(true);
    try {
      if (!signupOtpStage) {
        await sendEmailOtp({ email: cleanEmail, purpose: 'signup', name: cleanName });
        setSignupOtpStage(true);
        setSignupOtpCode('');
        setResetSentMsg(`We sent a 6-digit verification code to ${cleanEmail}. Enter it below to finish registering.`);
      } else {
        const cleanCode = signupOtpCode.replace(/\D+/g, '').slice(0, 6);
        if (cleanCode.length !== 6) {
          setLocalAuthError('Enter the 6-digit confirmation code sent to your email.');
          setSubmitting(false);
          return;
        }
        await verifyEmailOtp({ email: cleanEmail, code: cleanCode, purpose: 'signup' });
        await signUpWithEmail(cleanName, cleanEmail, password, whatsapp);
      }
    } catch (err) {
      setLocalAuthError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendSignupOtp = async () => {
    clearError();
    setLocalAuthError(null);
    setResetSentMsg(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!EMAIL_RE.test(cleanEmail)) return;
    setSubmitting(true);
    try {
      await sendEmailOtp({ email: cleanEmail, purpose: 'signup', name: name.trim() });
      setResetSentMsg(`New 6-digit confirmation code sent to ${cleanEmail}.`);
    } catch (err) {
      setLocalAuthError(err instanceof Error ? err.message : 'Could not resend code.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendLoginOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    clearError();
    setLocalAuthError(null);
    setResetSentMsg(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!EMAIL_RE.test(cleanEmail)) {
      setLocalAuthError('Please enter a valid client email address.');
      return;
    }
    setSubmitting(true);
    try {
      await sendEmailOtp({ email: cleanEmail, purpose: 'login' });
      setLoginOtpSentTo(cleanEmail);
      setLoginOtpCode('');
      setResetSentMsg(`6-digit login code sent to ${cleanEmail}.`);
    } catch (err) {
      setLocalAuthError(err instanceof Error ? err.message : 'Could not send login OTP.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyLoginOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    setLocalAuthError(null);
    setResetSentMsg(null);
    const targetEmail = (loginOtpSentTo || email).trim().toLowerCase();
    const cleanCode = loginOtpCode.replace(/\D+/g, '').slice(0, 6);
    if (!EMAIL_RE.test(targetEmail) || cleanCode.length !== 6) {
      setLocalAuthError('Enter the 6-digit verification code sent to your email.');
      return;
    }
    setSubmitting(true);
    try {
      const verifyRes = await verifyEmailOtp({ email: targetEmail, code: cleanCode, purpose: 'login' });
      if (verifyRes.customToken) {
        const { signInWithCustomToken } = await import('firebase/auth');
        const { auth } = await import('../config/firebase');
        await signInWithCustomToken(auth, verifyRes.customToken);
        return;
      }
      await sendMagicSignInLink(targetEmail);
      setMagicLinkSentTo(targetEmail);
    } catch (err) {
      setLocalAuthError(err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAuditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuditError(null);
    const normalizedUrl = normalizeWebsiteUrl(auditUrl);
    if (!normalizedUrl) {
      setAuditError('Please enter a valid website URL (e.g. yourcompany.com).');
      return;
    }
    const cleanEmail = auditEmail.trim().toLowerCase();
    if (!EMAIL_RE.test(cleanEmail) || cleanEmail.length > 200) {
      setAuditError('Please enter a valid email address so we can send your audit status.');
      return;
    }

    setAuditSubmitting(true);
    const auditId = makeId('aud');
    const cleanName = clampStr(auditName.trim(), 120);
    const cleanNotes = clampStr(auditNotes.trim(), 1000);

    try {
      const payload: Record<string, unknown> = {
        id: auditId,
        websiteUrl: normalizedUrl,
        email: cleanEmail,
        emailLower: cleanEmail,
        status: 'Pending Review',
        source: 'landing_hero',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (cleanName) payload.contactName = cleanName;
      if (cleanNotes) payload.clientNotes = cleanNotes;

      await setDoc(doc(db, 'crm_website_audits', auditId), payload);

      let emailed = false;
      try {
        const res = await fetch('/api/public/website-audit-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            auditId,
            websiteUrl: normalizedUrl,
            email: cleanEmail,
            contactName: cleanName || undefined,
            clientNotes: cleanNotes || undefined,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; emailed?: boolean };
        emailed = Boolean(data?.ok && data?.emailed);
      } catch {
        // Confirmation email is best-effort
      }

      setAuditResult({ id: auditId, websiteUrl: normalizedUrl, email: cleanEmail, emailed });
      setEmail(cleanEmail);
      setAuditUrl('');
      setAuditEmail('');
      setAuditName('');
      setAuditNotes('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not submit website audit request.';
      setAuditError(msg.replace('Firebase: ', ''));
    } finally {
      setAuditSubmitting(false);
    }
  };

  const handlePasswordReset = async () => {
    clearError();
    setResetSentMsg(null);
    if (!email.trim()) {
      setResetSentMsg('Enter your client email address first, then tap Reset Password.');
      return;
    }
    setSubmitting(true);
    try {
      await resetPassword(email);
      setResetSentMsg(`Password reset email sent to ${email.trim()}. Open the newest link to set your password.`);
    } catch {
      // error surfaced via context
    } finally {
      setSubmitting(false);
    }
  };

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  if (IS_CLIENT_APK) {
    return (
      <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col safe-top safe-bottom">
        <div className="w-full max-w-md mx-auto flex-1 flex flex-col justify-center px-4 py-6 space-y-5">
          {/* Branded iClient Welcome Card (Deep Navy Hero Surface) */}
          <section className="rounded-3xl bg-slate-900 text-white p-6 shadow-sm space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-white p-1.5 flex items-center justify-center shrink-0">
                  <img
                    src={DEFAULT_LOGO_URL}
                    alt="iClient"
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="min-w-0">
                  <h1 className="font-display text-xl font-bold tracking-tight leading-none text-white">
                    iClient
                  </h1>
                  <p className="text-xs text-slate-300 mt-1 truncate">
                    IGDMA Client Portal
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <h2 className="font-display text-2xl font-bold tracking-tight leading-tight text-balance text-white">
                Your agency workspace, ready in your pocket.
              </h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                Inspect live Work Diary screenshots, approve deliverables, review proposals, and message your delivery team directly.
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2.5 pt-1 border-t border-white/10">
              <div className="pt-2.5 space-y-1">
                <Camera className="w-4 h-4 text-sky-400" />
                <p className="text-xs font-semibold text-white leading-snug">Work Diary</p>
                <p className="text-[11px] text-slate-400 leading-tight">Exact logs &amp; proof</p>
              </div>
              <div className="pt-2.5 space-y-1">
                <MessageSquare className="w-4 h-4 text-sky-400" />
                <p className="text-xs font-semibold text-white leading-snug">Direct iChat</p>
                <p className="text-[11px] text-slate-400 leading-tight">Live team thread</p>
              </div>
              <div className="pt-2.5 space-y-1">
                <Receipt className="w-4 h-4 text-sky-400" />
                <p className="text-xs font-semibold text-white leading-snug">Billing &amp; Reports</p>
                <p className="text-[11px] text-slate-400 leading-tight">Invoices &amp; PDFs</p>
              </div>
            </div>
          </section>

          {/* Crisp Light Sign-In / Sign-Up Surface */}
          <section className="rounded-3xl bg-white border border-slate-200 p-5 sm:p-6 shadow-sm space-y-4">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-2xl">
              <button
                type="button"
                onClick={() => {
                  clearError();
                  setResetSentMsg(null);
                  setMagicLinkSentTo(null);
                  setClientAuthMethod('password');
                }}
                className={`flex-1 min-h-[44px] px-3 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap ${
                  clientAuthMethod === 'password'
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Password
              </button>
              <button
                type="button"
                onClick={() => {
                  clearError();
                  setLocalAuthError(null);
                  setResetSentMsg(null);
                  setMagicLinkSentTo(null);
                  setLoginOtpSentTo(null);
                  setLoginOtpCode('');
                  setClientAuthMethod('magic');
                  setMode('signin');
                }}
                className={`flex-1 min-h-[44px] px-3 text-xs font-semibold rounded-xl transition-colors whitespace-nowrap ${
                  clientAuthMethod === 'magic'
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Email OTP
              </button>
            </div>

            {(localAuthError || error) && (
              <div
                role="alert"
                className="p-3.5 rounded-2xl border border-rose-200 bg-rose-50 text-xs text-rose-700 leading-relaxed"
              >
                {localAuthError || error}
              </div>
            )}

            {resetSentMsg && (
              <div
                role="status"
                className="p-3.5 rounded-2xl border border-blue-200 bg-blue-50 text-xs text-blue-800 leading-relaxed"
              >
                {resetSentMsg}
              </div>
            )}

            {clientAuthMethod === 'magic' ? (
              magicLinkSentTo ? (
                <div className="space-y-4 py-1 text-center">
                  <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center mx-auto">
                    <CheckCircle2 className="w-6 h-6" />
                  </div>
                  <div className="space-y-1.5">
                    <h3 className="font-display text-lg font-bold text-slate-900">
                      OTP Verified — Check Email
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      We verified your 6-digit code and sent a confirmation sign-in link to{' '}
                      <strong className="text-slate-900 break-all">{magicLinkSentTo}</strong>.
                      Tap that link on this phone to open <strong>iClient</strong> logged in.
                    </p>
                  </div>
                  <div className="flex flex-col gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        clearError();
                        setLocalAuthError(null);
                        setMagicLinkSentTo(null);
                        setLoginOtpSentTo(null);
                        setLoginOtpCode('');
                      }}
                      className="w-full min-h-[44px] px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors"
                    >
                      Use a different email
                    </button>
                  </div>
                </div>
              ) : loginOtpSentTo ? (
                <form onSubmit={(e) => void handleVerifyLoginOtp(e)} className="space-y-3.5">
                  <div className="space-y-1">
                    <h3 className="font-display text-base font-bold text-slate-900">
                      Enter 6-Digit Login OTP
                    </h3>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      Code sent to <strong className="text-slate-900">{loginOtpSentTo}</strong>.
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="iclient-login-otp"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      6-Digit Verification Code
                    </label>
                    <input
                      id="iclient-login-otp"
                      type="text"
                      inputMode="numeric"
                      required
                      maxLength={6}
                      value={loginOtpCode}
                      onChange={(e) => setLoginOtpCode(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                      placeholder="••••••"
                      className="w-full h-12 px-4 text-center font-mono text-lg tracking-[0.45em] rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting || loginOtpCode.length !== 6}
                    className="w-full h-12 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 active:scale-[0.99] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-all disabled:opacity-60"
                  >
                    <span>{submitting ? 'Verifying OTP...' : 'Verify OTP & Continue'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>

                  <div className="flex items-center justify-between text-xs pt-0.5">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleSendLoginOtp()}
                      className="font-semibold text-blue-600 hover:underline"
                    >
                      Resend code
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setLoginOtpSentTo(null);
                        setLoginOtpCode('');
                      }}
                      className="text-slate-500 hover:text-slate-800"
                    >
                      Change email
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={(e) => void handleSendLoginOtp(e)} className="space-y-3.5">
                  <div className="space-y-1">
                    <h3 className="font-display text-base font-bold text-slate-900">
                      Email OTP Login
                    </h3>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      Enter your email to get a 6-digit OTP verification code to sign in to iClient.
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="iclient-magic-email"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Client Email
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="iclient-magic-email"
                        type="email"
                        required
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="client@company.com"
                        className="w-full h-12 pl-10 pr-4 text-sm rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full h-12 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 active:scale-[0.99] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-all disabled:opacity-60"
                  >
                    <span>{submitting ? 'Sending OTP...' : 'Send 6-Digit Login OTP'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              )
            ) : (
              <>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      clearError();
                      setLocalAuthError(null);
                      setResetSentMsg(null);
                      setSignupOtpStage(false);
                      setMode('signin');
                    }}
                    className={`font-semibold pb-1 border-b-2 transition-colors ${
                      mode === 'signin'
                        ? 'text-slate-900 border-slate-900'
                        : 'text-slate-400 border-transparent hover:text-slate-700'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      clearError();
                      setLocalAuthError(null);
                      setResetSentMsg(null);
                      setSignupOtpStage(false);
                      setMode('signup');
                    }}
                    className={`font-semibold pb-1 border-b-2 transition-colors ${
                      mode === 'signup'
                        ? 'text-slate-900 border-slate-900'
                        : 'text-slate-400 border-transparent hover:text-slate-700'
                    }`}
                  >
                    Create Account
                  </button>
                </div>

                <form onSubmit={(e) => void handleEmailSubmit(e)} className="space-y-3.5">
                  {mode === 'signup' && signupOtpStage ? (
                    <div className="space-y-3.5">
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 space-y-0.5">
                        <p className="font-semibold text-slate-900">{name}</p>
                        <p className="truncate">{email}</p>
                      </div>
                      <div>
                        <label
                          htmlFor="iclient-signup-otp"
                          className="block text-xs font-semibold text-slate-700 mb-1.5"
                        >
                          6-Digit Email Verification Code
                        </label>
                        <input
                          id="iclient-signup-otp"
                          type="text"
                          inputMode="numeric"
                          required
                          maxLength={6}
                          value={signupOtpCode}
                          onChange={(e) => setSignupOtpCode(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                          placeholder="••••••"
                          className="w-full h-12 px-4 text-center font-mono text-lg tracking-[0.45em] rounded-xl border border-slate-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={submitting || signupOtpCode.length !== 6}
                        className="w-full h-12 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 active:scale-[0.99] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-all disabled:opacity-60"
                      >
                        <span>{submitting ? 'Confirming OTP...' : 'Confirm OTP & Create Account'}</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                      <div className="flex items-center justify-between text-xs pt-0.5">
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void handleResendSignupOtp()}
                          className="font-semibold text-blue-600 hover:underline"
                        >
                          Resend code
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSignupOtpStage(false);
                            setSignupOtpCode('');
                          }}
                          className="text-slate-500 hover:text-slate-800"
                        >
                          Edit name / email
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {mode === 'signup' && (
                        <>
                          <div>
                            <label
                              htmlFor="iclient-name"
                              className="block text-xs font-semibold text-slate-700 mb-1.5"
                            >
                              Full Name or Company
                            </label>
                            <div className="relative">
                              <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                              <input
                                id="iclient-name"
                                type="text"
                                required
                                autoComplete="name"
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                placeholder="Alex Rivera · Acme Studio"
                                className="w-full h-12 pl-10 pr-4 text-sm rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                              />
                            </div>
                          </div>
                          <div>
                            <label
                              htmlFor="iclient-whatsapp"
                              className="block text-xs font-semibold text-slate-700 mb-1.5"
                            >
                              WhatsApp Number
                            </label>
                            <div className="relative">
                              <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                              <input
                                id="iclient-whatsapp"
                                type="tel"
                                autoComplete="tel"
                                maxLength={40}
                                value={whatsapp}
                                onChange={(e) => setWhatsapp(e.target.value)}
                                placeholder="+880 17XX XXX XXX"
                                className="w-full h-12 pl-10 pr-4 text-sm rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                              />
                            </div>
                            <p className="text-[11px] text-slate-500 mt-1">
                              Private contact only — never shown on the public Feed.
                            </p>
                          </div>
                        </>
                      )}

                      <div>
                        <label
                          htmlFor="iclient-email"
                          className="block text-xs font-semibold text-slate-700 mb-1.5"
                        >
                          Client Email
                        </label>
                        <div className="relative">
                          <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="iclient-email"
                            type="email"
                            required
                            autoComplete="email"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            placeholder="client@company.com"
                            className="w-full h-12 pl-10 pr-4 text-sm rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                          />
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="iclient-password"
                          className="block text-xs font-semibold text-slate-700 mb-1.5"
                        >
                          Password
                        </label>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="iclient-password"
                            type={showPassword ? 'text' : 'password'}
                            required
                            minLength={6}
                            autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="Minimum 6 characters"
                            className="w-full h-12 pl-10 pr-12 text-sm rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((prev) => !prev)}
                            aria-label={showPassword ? 'Hide password' : 'Show password'}
                            className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900"
                          >
                            {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={submitting}
                        className="w-full h-12 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 active:scale-[0.99] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-all disabled:opacity-60"
                      >
                        <span>
                          {submitting
                            ? 'Connecting...'
                            : mode === 'signin'
                              ? 'Sign In to iClient'
                              : 'Send 6-Digit Email OTP'}
                        </span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </form>

                {mode === 'signin' && (
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handlePasswordReset()}
                      className="min-h-[40px] px-1 text-xs font-semibold text-blue-600 hover:text-blue-700 hover:underline text-left"
                    >
                      Forgot or Set Password
                    </button>
                    <span className="text-xs text-slate-500">Client Access Only</span>
                  </div>
                )}
              </>
            )}

            <div className="relative flex items-center py-0.5">
              <div className="flex-1 border-t border-slate-200" />
              <span className="px-3 text-[11px] font-medium uppercase tracking-wider text-slate-400">
                or
              </span>
              <div className="flex-1 border-t border-slate-200" />
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleGoogle()}
              className="w-full min-h-[44px] px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 active:scale-[0.99] text-slate-800 text-xs font-semibold flex items-center justify-center gap-2.5 shadow-2xs transition-all disabled:opacity-60"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.08.73-2.47 1.16-4.22 1.16-3.24 0-5.99-2.19-6.97-5.13H1.03v3.14C3.04 21.14 7.21 24 12 24z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.03 14.02c-.25-.73-.39-1.51-.39-2.32s.14-1.59.39-2.32V6.24H1.03C.37 7.56 0 9.04 0 11.7c0 2.66.37 4.14 1.03 5.46l4-3.14z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.09 15.3 0 12 0 7.21 0 3.04 2.86 1.03 7.16l4 3.14c.98-2.94 3.73-5.55 6.97-5.55z"
                />
              </svg>
              <span>Continue with Google</span>
            </button>

            <p className="text-[11px] text-slate-500 leading-relaxed pt-2 border-t border-slate-100">
              Sign in with your email and password first, or switch to Email Link for passwordless access. New client emails automatically receive a Client Portal workspace.
            </p>
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Sticky Public Header */}
      <header className="sticky top-0 z-40 h-16 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 safe-top">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            aria-label="Go to top"
            className="flex items-center gap-2.5 min-w-0 text-left rounded-lg hover:opacity-85 transition-opacity"
          >
            <img
              src={DEFAULT_LOGO_URL}
              alt="IGDMA"
              className="h-9 w-auto max-w-[54px] object-contain shrink-0"
            />
            <div className="min-w-0 leading-tight">
              <p className="font-display font-bold text-sm sm:text-base tracking-tight truncate">
                IGDMA
              </p>
              <p className="hidden sm:block text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Growth Agency &amp; Client Portal
              </p>
            </div>
          </button>

          <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-slate-600 dark:text-slate-300">
            <button type="button" onClick={() => scrollToSection('audit')} className="hover:text-blue-600 transition-colors">
              Free Audit
            </button>
            <button type="button" onClick={() => scrollToSection('services')} className="hover:text-blue-600 transition-colors">
              Services ({publicServices.length})
            </button>
            <button type="button" onClick={() => scrollToSection('how-it-works')} className="hover:text-blue-600 transition-colors">
              How It Works
            </button>
            <button type="button" onClick={() => scrollToSection('payments')} className="hover:text-blue-600 transition-colors">
              Payment Rules
            </button>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                clearError();
                setAuthContextService(null);
                setAuthModalOpen(true);
              }}
              className="px-3.5 h-9 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              Sign In
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleGoogle()}
              className="px-3.5 sm:px-4 h-9 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              Continue with Google
            </button>
          </div>
        </div>
      </header>

      {error && !authModalOpen && (
        <div className="bg-rose-50 dark:bg-rose-950/60 border-b border-rose-200 dark:border-rose-900">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex items-center justify-between gap-3 text-xs text-rose-700 dark:text-rose-200">
            <span className="leading-relaxed">{error}</span>
            <button
              type="button"
              onClick={clearError}
              className="p-1 rounded hover:bg-rose-100 dark:hover:bg-rose-900/50 shrink-0"
              aria-label="Dismiss error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Hero Section with Website Audit Lead Capture */}
      <section
        id="audit"
        className="relative bg-slate-900 text-white border-b border-slate-800 overflow-hidden"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(37,99,235,0.22),transparent_55%)]"
        />
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          {/* Left Hero Copy */}
          <div className="lg:col-span-7 space-y-6">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-300 tracking-wide uppercase">
              <Sparkles className="w-3.5 h-3.5" />
              International Growth &amp; Digital Marketing Agency
            </p>
            <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight leading-[1.1] text-white text-balance">
              Scale your traffic, leads, and revenue with one transparent client portal.
            </h1>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
              Explore our packaged SEO, Paid Ads, Web Development, and Growth services. Start with a free website audit, talk first in real-time iChat before closing any deal, and track every milestone and proposal live.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => scrollToSection('services')}
                className="h-11 px-5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors"
              >
                Explore All Services
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleGoogle()}
                className="h-11 px-5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-800 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors disabled:opacity-60"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"
                  />
                </svg>
                Client Portal Login
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 border-t border-slate-800/90 text-xs text-slate-300">
              <div className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                <span>Click any service to launch with Google login</span>
              </div>
              <div className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                <span>Talk first in iChat before closing the deal</span>
              </div>
              <div className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                <span>Live audit status, proposals &amp; invoices</span>
              </div>
            </div>
          </div>

          {/* Right Hero Card: Free Website Audit Lead Capture */}
          <div className="lg:col-span-5">
            <div className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl p-6 sm:p-7">
              {auditResult ? (
                <div className="space-y-4">
                  <div className="w-11 h-11 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                    <CheckCircle2 className="w-6 h-6" />
                  </div>
                  <div>
                    <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                      Website Audit Requested
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                      We have queued <span className="font-medium text-slate-900 dark:text-slate-100 break-all">{auditResult.websiteUrl}</span> for review by our strategy team.
                      {auditResult.emailed
                        ? ` A confirmation email with your login link has been sent to ${auditResult.email}.`
                        : ` Sign in with ${auditResult.email} to track your live audit status and receive your proposal.`}
                    </p>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Reference ID</span>
                      <span className="font-mono font-semibold">{auditResult.id}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Status</span>
                      <span className="font-medium text-amber-600 dark:text-amber-400">Pending Review</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleGoogle()}
                    className="w-full h-11 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    Sign In with Google to Track Status
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuditResult(null)}
                    className="w-full text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  >
                    Submit another website
                  </button>
                </div>
              ) : (
                <form onSubmit={(e) => void handleAuditSubmit(e)} className="space-y-4">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                      Free Diagnostic
                    </p>
                    <h2 className="font-display text-lg font-bold mt-0.5">
                      Request a Free Website Audit
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Submit your URL &amp; email. Get an instant client workspace link to track your audit status and custom growth proposal.
                    </p>
                  </div>

                  {auditError && (
                    <div className="p-2.5 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300">
                      {auditError}
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Website URL *
                    </label>
                    <div className="relative">
                      <Globe className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        required
                        value={auditUrl}
                        onChange={(e) => setAuditUrl(e.target.value)}
                        placeholder="https://yourwebsite.com"
                        className="w-full h-10 pl-9 pr-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Business Email *
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="email"
                        required
                        value={auditEmail}
                        onChange={(e) => setAuditEmail(e.target.value)}
                        placeholder="you@company.com"
                        className="w-full h-10 pl-9 pr-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Your Name
                      </label>
                      <input
                        type="text"
                        maxLength={120}
                        value={auditName}
                        onChange={(e) => setAuditName(e.target.value)}
                        placeholder="Optional"
                        className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Main Goal
                      </label>
                      <input
                        type="text"
                        maxLength={240}
                        value={auditNotes}
                        onChange={(e) => setAuditNotes(e.target.value)}
                        placeholder="SEO, Ads, Speed..."
                        className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={auditSubmitting}
                    className="w-full h-11 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                  >
                    {auditSubmitting ? 'Submitting Audit Request...' : 'Send Website for Free Audit'}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center">
                    No credit card needed · Track status &amp; receive proposal inside your Client Portal.
                  </p>
                </form>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Public Services Catalog — Click Any Service -> Opens Google Login Popup */}
      <section id="services" className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-8">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400 flex items-center gap-1.5">
              <Store className="w-3.5 h-3.5" />
              Agency Services Marketplace
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
              Packaged growth services, ready to launch
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-2xl">
              Click any service package below to sign in with Google as a Client, open a direct iChat kickoff room, and finalize scope before paying.
            </p>
          </div>

          <div className="relative w-full md:w-72 shrink-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={serviceSearch}
              onChange={(e) => setServiceSearch(e.target.value)}
              placeholder="Search services..."
              className="w-full h-10 pl-9 pr-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
          </div>
        </div>

        {/* Category Filter Tabs */}
        {categories.length > 1 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {categories.map((cat) => {
              const active = categoryFilter === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`shrink-0 px-3.5 h-9 rounded-lg text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-blue-600 dark:border-blue-600'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        )}

        {servicesLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-72 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
              />
            ))}
          </div>
        ) : filteredServices.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-3">
            <Store className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="text-sm font-semibold">
              {publicServices.length === 0 ? 'Services catalog is ready to sign in' : 'No services match your filter'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {publicServices.length === 0
                ? 'Sign in with Google to view all agency packages or submit a website audit above.'
                : 'Try clearing your search or selecting a different category.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredServices.map((svc) => {
              const visual = getCategoryVisual(svc.category);
              const isMonthly = svc.billingCycle === 'monthly';
              const minRate =
                svc.packages && svc.packages.length > 0
                  ? Math.min(...svc.packages.map((p) => Number(p.priceUsd) || 0))
                  : svc.defaultRateUsd;
              const deliverables = (svc.deliverables || []).slice(0, 3);
              return (
                <article
                  key={svc.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => void handleGoogle(svc)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      void handleGoogle(svc);
                    }
                  }}
                  className="group cursor-pointer rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-500 dark:hover:border-blue-500 shadow-xs hover:shadow-lg transition-all overflow-hidden flex flex-col justify-between"
                >
                  <div>
                    {/* Visual Header Strip */}
                    <div className={`h-24 px-5 py-4 bg-gradient-to-br ${visual.bg} border-b border-slate-100 dark:border-slate-800 flex flex-col justify-between`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-md border ${visual.badge}`}>
                          {svc.category}
                        </span>
                        {svc.featured && (
                          <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                            Featured
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        {isMonthly
                          ? 'Monthly Retainer · 50/50 Month 1'
                          : svc.billingCycle === 'quarterly'
                          ? 'Quarterly Plan · Full / Milestone'
                          : 'One-Time · Full Payment Priority'}
                      </p>
                    </div>

                    {/* Body */}
                    <div className="p-5 space-y-3">
                      <div>
                        <h3 className="font-display text-base font-bold text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors leading-snug">
                          {svc.name}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 line-clamp-2 leading-relaxed">
                          {svc.tagline || svc.description}
                        </p>
                      </div>

                      {deliverables.length > 0 && (
                        <ul className="space-y-1.5 pt-1 text-xs text-slate-600 dark:text-slate-300">
                          {deliverables.map((item) => (
                            <li key={item} className="flex items-start gap-2">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                              <span className="line-clamp-1">{item}</span>
                            </li>
                          ))}
                        </ul>
                      )}

                      <div className="flex items-center flex-wrap gap-3 pt-2 text-[11px] text-slate-500 dark:text-slate-400">
                        {svc.deliveryDays && svc.deliveryDays > 0 && (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" />
                            {svc.deliveryDays} days delivery
                          </span>
                        )}
                        {svc.revisions && (
                          <span className="inline-flex items-center gap-1">
                            <RefreshCw className="w-3.5 h-3.5" />
                            {svc.revisions}
                          </span>
                        )}
                        {svc.packages && svc.packages.length > 0 && (
                          <span className="inline-flex items-center gap-1">
                            <Layers className="w-3.5 h-3.5" />
                            {svc.packages.length} tiers
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Card Footer */}
                  <div className="px-5 py-3.5 bg-slate-50/80 dark:bg-slate-950/60 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-slate-500">
                        {svc.packages && svc.packages.length > 1 ? 'Starting at' : 'Package rate'}
                      </p>
                      <p className="font-mono font-bold text-base text-slate-900 dark:text-slate-100 tabular-nums">
                        ${minRate.toLocaleString()}
                        <span className="text-xs font-normal text-slate-500 ml-1">
                          {isMonthly ? '/mo' : svc.billingCycle === 'quarterly' ? '/qtr' : 'fixed'}
                        </span>
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-lg bg-slate-900 group-hover:bg-blue-600 dark:bg-blue-600 dark:group-hover:bg-blue-700 text-white text-xs font-medium transition-colors whitespace-nowrap">
                      Order &amp; Sign In
                      <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* How It Works & Payment Rules */}
      <section id="how-it-works" className="bg-white dark:bg-slate-900 border-y border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-10">
          <div className="max-w-2xl">
            <h2 className="font-display text-2xl font-bold tracking-tight">
              Talk first, then close the deal
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Every service order or website audit opens a transparent workspace flow so you never pay blindly.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {[
              {
                icon: Globe,
                title: '1. Audit or Pick a Service',
                desc: 'Submit your website URL for a free audit or click any active service package to sign in with Google as a Client.',
              },
              {
                icon: MessageSquare,
                title: '2. Kickoff Chat & Proposal',
                desc: 'Our agency automatically creates a direct iChat room or sends a versioned proposal after reviewing your website.',
              },
              {
                icon: ShieldCheck,
                title: '3. Approve & Track Delivery',
                desc: 'View projects, open tasks, invoices, files, and real-time email + bell notifications from one executive dashboard.',
              },
            ].map(({ icon: Icon, title, desc }) => (
              <div
                key={title}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-5 space-y-2.5"
              >
                <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                  <Icon className="w-4.5 h-4.5" />
                </div>
                <h3 className="text-sm font-bold">{title}</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="payments" className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400 flex items-center gap-1.5">
              <CreditCard className="w-3.5 h-3.5" />
              Transparent Agency Billing
            </p>
            <h2 className="font-display text-2xl font-bold tracking-tight mt-1">
              Payment methods &amp; terms
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Accepted: Payoneer · Bank Transfer · Visa Card Transfer
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold">
              <Building2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              Monthly Retainer Services
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              For your first month, pay <strong>50% upfront before work kickoff</strong> and the remaining <strong>50% after work completion</strong>. Standard monthly billing applies from Month 2 onward.
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              One-Time &amp; Project Services
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              We prioritize <strong>Full Payment (100% upfront)</strong> to lock dedicated delivery capacity immediately. An optional <strong>50/50 milestone split</strong> is also available upon scope confirmation.
            </p>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="mt-auto border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-2.5">
            <img
              src={DEFAULT_LOGO_URL}
              alt="IGDMA"
              className="h-6 w-auto max-w-[36px] object-contain shrink-0"
            />
            <p>© {new Date().getFullYear()} IGDMA — International Growth &amp; Digital Marketing Agency</p>
          </div>
          <div className="flex items-center gap-4">
            <button type="button" onClick={() => scrollToSection('audit')} className="hover:text-slate-900 dark:hover:text-slate-100">
              Free Website Audit
            </button>
            <button type="button" onClick={() => scrollToSection('services')} className="hover:text-slate-900 dark:hover:text-slate-100">
              Services
            </button>
            <button type="button" onClick={() => setAuthModalOpen(true)} className="hover:text-slate-900 dark:hover:text-slate-100">
              Portal Login
            </button>
          </div>
        </div>
      </footer>

      {/* Sign In / Create Account Modal */}
      {authModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setAuthModalOpen(false)}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-7 shadow-2xl relative"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setAuthModalOpen(false)}
              className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Close login modal"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-3 mb-2">
              <div className="w-10 h-10 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-1.5 flex items-center justify-center shrink-0">
                <img
                  src={DEFAULT_LOGO_URL}
                  alt="IGDMA"
                  className="w-full h-full object-contain"
                />
              </div>
              <div>
                <p className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                  IGDMA Workspace
                </p>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100 leading-tight">
                  {mode === 'signin' ? 'Sign in with Email' : 'Create Client Account'}
                </h2>
              </div>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {authContextService
                ? `Sign in or create your account to kick off "${authContextService}".`
                : 'New users sign in as Client accounts with access to audits, proposals, services, and iChat.'}
            </p>

            {(localAuthError || error) && (
              <div className="mt-4 p-3 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300 leading-relaxed">
                {localAuthError || error}
              </div>
            )}

            {resetSentMsg && (
              <div className="mt-4 p-3 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40 text-xs text-blue-800 dark:text-blue-200 leading-relaxed">
                {resetSentMsg}
              </div>
            )}

            <form onSubmit={(e) => void handleEmailSubmit(e)} className="mt-4 space-y-3.5">
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-full">
                <button
                  type="button"
                  onClick={() => {
                    clearError();
                    setLocalAuthError(null);
                    setResetSentMsg(null);
                    setSignupOtpStage(false);
                    setMode('signin');
                  }}
                  className={`flex-1 py-2 text-xs font-semibold rounded-full transition-colors ${
                    mode === 'signin'
                      ? 'bg-slate-900 dark:bg-blue-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearError();
                    setLocalAuthError(null);
                    setResetSentMsg(null);
                    setSignupOtpStage(false);
                    setMode('signup');
                  }}
                  className={`flex-1 py-2 text-xs font-semibold rounded-full transition-colors ${
                    mode === 'signup'
                      ? 'bg-slate-900 dark:bg-blue-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Create Account
                </button>
              </div>

              {mode === 'signup' && signupOtpStage ? (
                <div className="space-y-3.5">
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-3 text-xs text-slate-600 dark:text-slate-300">
                    <p className="font-semibold text-slate-900 dark:text-slate-100">{name}</p>
                    <p className="truncate">{email}</p>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      6-Digit Email Verification Code
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      required
                      maxLength={6}
                      value={signupOtpCode}
                      onChange={(e) => setSignupOtpCode(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                      placeholder="••••••"
                      className="w-full h-11 px-4 text-center font-mono text-base tracking-[0.45em] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={submitting || signupOtpCode.length !== 6}
                    className="w-full h-11 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                  >
                    {submitting ? 'Confirming OTP...' : 'Confirm OTP & Create Account'}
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
                      Edit details
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {mode === 'signup' && (
                    <>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          Full Name
                        </label>
                        <div className="relative">
                          <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            required
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            placeholder="Alex Rahman"
                            className="w-full h-10 pl-9 pr-3 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          WhatsApp Number
                        </label>
                        <div className="relative">
                          <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="tel"
                            autoComplete="tel"
                            maxLength={40}
                            value={whatsapp}
                            onChange={(e) => setWhatsapp(e.target.value)}
                            placeholder="+880 17XX XXX XXX"
                            className="w-full h-10 pl-9 pr-3 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                          />
                        </div>
                      </div>
                    </>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Work Email
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="name@company.com"
                        className="w-full h-10 pl-9 pr-3 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Password
                      </label>
                      {mode === 'signin' && (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void handlePasswordReset()}
                          className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          Forgot password?
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Minimum 6 characters"
                        className="w-full h-10 pl-9 pr-10 text-sm rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full h-11 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                  >
                    {mode === 'signin' ? 'Sign In with Email' : 'Send 6-Digit Email OTP'}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </>
              )}
            </form>

            <div className="my-4 flex items-center gap-3 text-xs text-slate-400">
              <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
              <span>or</span>
              <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleGoogle()}
              className="w-full h-11 px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold flex items-center justify-center gap-2.5 transition-colors disabled:opacity-60"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"
                />
              </svg>
              Continue with Google
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
