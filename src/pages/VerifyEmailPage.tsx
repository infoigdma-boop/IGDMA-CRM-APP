import React, { useState } from 'react';
import { LogOut, MailCheck, RefreshCw } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/ui/Toast';
import { DEFAULT_LOGO_URL } from '../types/crm';

export const VerifyEmailPage: React.FC = () => {
  const { firebaseUser, resendVerificationEmail, refreshVerificationStatus, signOut } = useAuth();
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);

  const handleResend = async () => {
    setBusy(true);
    try {
      await resendVerificationEmail();
      showToast('Verification email sent', 'success', 'Check your inbox and spam folder.');
    } catch (err) {
      showToast('Could not send email', 'error', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleRefresh = async () => {
    setBusy(true);
    try {
      const ok = await refreshVerificationStatus();
      if (!ok) {
        showToast('Not verified yet', 'info', 'Click the link in your email first, then refresh.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 text-center">
        <img
          src={DEFAULT_LOGO_URL}
          alt="IGDMA"
          className="h-12 w-auto max-w-[72px] object-contain mx-auto mb-3"
        />
        <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto mb-4">
          <MailCheck className="w-5 h-5" />
        </div>
        <h1 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
          Verify your email address
        </h1>
        <p className="text-xs text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
          Access to IGDMA CRM &amp; iChat is blocked until{' '}
          <span className="font-medium text-slate-900 dark:text-slate-100">
            {firebaseUser?.email}
          </span>{' '}
          is verified.
        </p>

        <div className="mt-6 space-y-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRefresh()}
            className="w-full h-10 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
          >
            <RefreshCw className="w-4 h-4" />
            I&apos;ve Verified — Enter Workspace
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleResend()}
            className="w-full h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 text-sm font-medium transition-colors disabled:opacity-60"
          >
            Resend Verification Email
          </button>
          <button
            type="button"
            onClick={() => void signOut()}
            className="w-full h-9 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 flex items-center justify-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
};
