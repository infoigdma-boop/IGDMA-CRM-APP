import React, { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, Clock, Lock, Mail, Store, User } from 'lucide-react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '../config/firebase';
import { useAuth } from '../context/AuthContext';
import type { CrmService } from '../types/crm';

export const AuthPage: React.FC = () => {
  const { signInWithGoogle, signInWithEmail, signUpWithEmail, error, clearError } = useAuth();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [publicServices, setPublicServices] = useState<CrmService[]>([]);

  useEffect(() => {
    let active = true;
    const loadPublicServices = async () => {
      try {
        const q = query(
          collection(db, 'crm_services'),
          where('active', '==', true),
          limit(6)
        );
        const snap = await getDocs(q);
        if (!active) return;
        const rows = snap.docs
          .map((d) => d.data() as CrmService)
          .sort((a, b) => Number(Boolean(b.featured)) - Number(Boolean(a.featured)));
        setPublicServices(rows);
      } catch {
        // Non-blocking public catalog preview
      }
    };
    void loadPublicServices();
    return () => {
      active = false;
    };
  }, []);

  const handleGoogle = async () => {
    setSubmitting(true);
    try {
      await signInWithGoogle();
    } catch {
      // error shown via context
    } finally {
      setSubmitting(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (mode === 'signin') {
        await signInWithEmail(email, password);
      } else {
        await signUpWithEmail(name, email, password);
      }
    } catch {
      // error shown via context
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-stretch">
      {/* Left Brand Column */}
      <div className="hidden lg:flex lg:w-[46%] bg-slate-900 text-slate-100 p-10 xl:p-12 flex-col justify-between gap-8 border-r border-slate-800">
        <div>
          <span className="font-display text-lg font-bold tracking-tight text-white">
            IGDMA CRM
          </span>
        </div>

        <div className="max-w-lg space-y-6">
          <h1 className="font-display text-3xl xl:text-4xl font-bold tracking-tight leading-tight text-white text-balance">
            Agency operations, client delivery, and real-time iChat in one workspace.
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            Browse packaged growth services, launch projects directly into your personal client workspace, track tasks, and chat with our team in real time.
          </p>
          <ul className="space-y-2.5 pt-1 text-sm text-slate-200">
            {[
              'Browse & order packaged SEO, Ads, Web & Growth services',
              'Instant personal client workspace to create projects & tasks',
              'Real-time iChat channels, direct messages, and client rooms',
              'Multi-currency invoicing across USD, EUR, GBP, BDT, AUD, and CAD',
            ].map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                <span>{item}</span>
              </li>
            ))}
          </ul>

          {publicServices.length > 0 && (
            <div className="pt-4 border-t border-slate-800 space-y-2.5">
              <p className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <Store className="w-3.5 h-3.5 text-blue-400" />
                Available Services
              </p>
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
                {publicServices.slice(0, 4).map((svc) => (
                  <div
                    key={svc.id}
                    className="rounded-lg border border-slate-800 bg-slate-800/50 p-3 flex flex-col justify-between gap-1.5"
                  >
                    <p className="text-xs font-semibold text-white line-clamp-1">{svc.name}</p>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                      <span className="inline-flex items-center gap-1 truncate">
                        <Clock className="w-3 h-3 shrink-0" />
                        {svc.deliveryDays && svc.deliveryDays > 0 ? `${svc.deliveryDays}d` : svc.category}
                      </span>
                      <span className="font-mono font-semibold text-blue-300 shrink-0">
                        ${svc.defaultRateUsd.toLocaleString()}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-slate-400">
                Sign in to view all packages, pricing tiers, and place an order.
              </p>
            </div>
          )}
        </div>

        <p className="text-xs text-slate-400">
          International Growth &amp; Digital Marketing Agency
        </p>
      </div>

      {/* Right Sign-In Column */}
      <div className="flex-1 flex flex-col items-center justify-center p-6 md:p-12 gap-6 safe-top safe-bottom">
        <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 shadow-sm">
          <div className="lg:hidden mb-6">
            <span className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              IGDMA CRM
            </span>
          </div>

          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
            Sign in to workspace
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Verified email access is required to order services, create projects, and use iChat.
          </p>

          {error && (
            <div className="mt-4 p-3 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300 leading-relaxed">
              {error}
            </div>
          )}

          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleGoogle()}
            className="mt-6 w-full h-11 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white text-sm font-medium flex items-center justify-center gap-2.5 transition-colors disabled:opacity-60"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="currentColor"
                d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"
              />
            </svg>
            Continue with Google
          </button>

          <div className="my-5 flex items-center gap-3 text-xs text-slate-400">
            <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
            <button
              type="button"
              onClick={() => {
                clearError();
                setShowEmailForm((v) => !v);
              }}
              className="hover:text-slate-700 dark:hover:text-slate-200 transition-colors whitespace-nowrap"
            >
              {showEmailForm ? 'Hide email form' : 'Use email & password'}
            </button>
            <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
          </div>

          {showEmailForm && (
            <form onSubmit={(e) => void handleEmailSubmit(e)} className="space-y-3.5">
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    clearError();
                    setMode('signin');
                  }}
                  className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    mode === 'signin'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearError();
                    setMode('signup');
                  }}
                  className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    mode === 'signup'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Create Account
                </button>
              </div>

              {mode === 'signup' && (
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
                      className="w-full h-10 pl-9 pr-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                    />
                  </div>
                </div>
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
                    className="w-full h-10 pl-9 pr-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full h-10 pl-9 pr-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
              >
                {mode === 'signin' ? 'Sign In with Email' : 'Create Account & Verify'}
                <ArrowRight className="w-4 h-4" />
              </button>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Note: Google Sign-In is enabled by default. To use Email/Password accounts, enable the Email/Password provider in Firebase Console → Authentication → Sign-in method.
              </p>
            </form>
          )}
        </div>

        {/* Mobile public services preview */}
        {publicServices.length > 0 && (
          <div className="lg:hidden w-full max-w-md space-y-2.5">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <Store className="w-3.5 h-3.5 text-blue-600" />
              Available Services
            </p>
            <div className="grid grid-cols-1 gap-2">
              {publicServices.slice(0, 3).map((svc) => (
                <div
                  key={svc.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {svc.name}
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">{svc.category}</p>
                  </div>
                  <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100 shrink-0">
                    ${svc.defaultRateUsd.toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
