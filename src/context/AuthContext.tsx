import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  GoogleAuthProvider,
  isSignInWithEmailLink,
  linkWithCredential,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  sendSignInLinkToEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithEmailLink,
  signInWithPopup,
  signOut as firebaseSignOut,
  updatePassword,
  updateProfile,
  type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  auth,
  BOOTSTRAP_ADMIN_EMAIL,
  db,
  GOOGLE_WEB_CLIENT_ID,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../config/firebase';
import { clampStr, makeId, stripUndefined, writeAuditLog } from '../services/firestoreService';
import { notifyActivity } from '../services/notificationService';
import {
  consumePendingEmailSignInLink,
  isAndroidNativeShell,
  signInWithNativeGoogle,
} from '../utils/androidBridge';
import { sanitizeProfilePhotoInput } from '../utils/avatarImage';
import type { CrmUser, UserRole } from '../types/crm';

export const EMAIL_LINK_STORAGE_KEY = 'igdma_email_link_address';
const DEFAULT_EMAIL_LINK_REDIRECT_URL = 'https://igdma-agency-crm.ai.studio/?app=iclient';

function getEmailLinkRedirectUrl(): string {
  const configured = (import.meta.env.VITE_EMAIL_LINK_REDIRECT_URL || '').trim();
  if (configured) return configured;
  if (isAndroidNativeShell() || import.meta.env.VITE_CLIENT_ONLY === 'true') {
    return DEFAULT_EMAIL_LINK_REDIRECT_URL;
  }
  if (typeof window !== 'undefined' && window.location.origin.startsWith('https://')) {
    return `${window.location.origin}/`;
  }
  return DEFAULT_EMAIL_LINK_REDIRECT_URL;
}

function readSavedEmailForLink(): string {
  try {
    return (localStorage.getItem(EMAIL_LINK_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

function writeSavedEmailForLink(email: string): void {
  try {
    localStorage.setItem(EMAIL_LINK_STORAGE_KEY, email.trim().toLowerCase());
  } catch {
    // Ignore storage errors
  }
}

function clearSavedEmailForLink(): void {
  try {
    localStorage.removeItem(EMAIL_LINK_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

function cleanCurrentUrlAuthParams(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    ['apiKey', 'oobCode', 'mode', 'lang', 'continueUrl', 'tenantId', 'app'].forEach((k) =>
      url.searchParams.delete(k),
    );
    window.history.replaceState({}, document.title, url.pathname + url.search + url.hash);
  } catch {
    // Ignore history API errors
  }
}

interface AuthContextValue {
  firebaseUser: User | null;
  profile: CrmUser | null;
  loading: boolean;
  authReady: boolean;
  needsVerification: boolean;
  error: string | null;
  profileError: string | null;
  pendingEmailLinkUrl: string | null;
  emailLinkHandoffUrl: string | null;
  emailLinkSubmitting: boolean;
  clearError: () => void;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (name: string, email: string, password: string, whatsappNumber?: string) => Promise<void>;
  sendMagicSignInLink: (email: string) => Promise<void>;
  completeMagicSignInLink: (linkUrl: string, emailOverride?: string) => Promise<boolean>;
  continueMagicLinkInBrowser: () => Promise<void>;
  clearPendingEmailLink: () => void;
  resendVerificationEmail: () => Promise<void>;
  refreshVerificationStatus: () => Promise<boolean>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  retryLoadProfile: () => Promise<void>;
  ensureClientWorkspace: () => Promise<string | null>;
  setDesktopPassword: (newPassword: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function formatAuthError(err: unknown, fallback: string): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const raw = err instanceof Error ? err.message : fallback;

  if (code === 'auth/popup-blocked' || raw.includes('popup-blocked')) {
    return 'Google sign-in popup was blocked by your browser. Allow popups for this site and try again.';
  }
  if (code === 'auth/popup-closed-by-user' || raw.includes('popup-closed-by-user')) {
    return 'Google sign-in popup was closed before finishing. Click "Continue with Google" to try again.';
  }
  if (code === 'auth/cancelled-popup-request' || raw.includes('cancelled-popup-request')) {
    return 'Another sign-in window is already open. Finish or close it and try again.';
  }
  if (code === 'auth/unauthorized-domain' || raw.includes('unauthorized-domain')) {
    return `This domain (${window.location.hostname}) is not authorized in Firebase Authentication. Add it under Firebase Console → Authentication → Settings → Authorized domains.`;
  }
  if (code === 'auth/network-request-failed' || raw.includes('network-request-failed')) {
    return 'Network error during sign-in. Check your internet connection and try again.';
  }
  if (code === 'auth/operation-not-allowed' || raw.includes('operation-not-allowed')) {
    return 'Email link sign-in is not enabled yet. In Firebase Console → Authentication → Sign-in method → Email/Password, turn on "Email link (passwordless sign-in)".';
  }
  if (code === 'auth/invalid-action-code' || raw.includes('invalid-action-code')) {
    return 'This login link has already been used or is invalid. Request a new sign-in link.';
  }
  if (code === 'auth/expired-action-code' || raw.includes('expired-action-code')) {
    return 'This login link has expired. Enter your email to receive a fresh link.';
  }
  if (code === 'auth/invalid-email' || raw.includes('invalid-email')) {
    return 'Please enter a valid email address.';
  }
  if (code === 'auth/unauthorized-continue-uri' || raw.includes('unauthorized-continue-uri') || code === 'auth/invalid-continue-uri') {
    return 'The sign-in redirect domain is not allowlisted in Firebase Console. Add igdma-agency-crm.ai.studio under Authentication → Settings → Authorized domains.';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password') {
    return 'Incorrect email or password. If this email was registered with Google or a sign-in link, use Google below or click "Forgot password?" to set a password.';
  }
  if (code === 'auth/user-not-found') {
    return 'No account found with this email yet. Switch to "Create Account" above to register.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'An account already exists for this email. Switch to "Sign In" or use "Forgot password?".';
  }
  if (code === 'auth/weak-password') {
    return 'Please choose a stronger password with at least 6 characters.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many login attempts. Wait a minute before trying again, or reset your password.';
  }
  if (code === 'auth/user-disabled') {
    return 'This account has been disabled. Contact workspace support for assistance.';
  }
  return raw.replace('Firebase: ', '');
}

function isRetryableFirestoreError(err: unknown): boolean {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  return (
    code === 'permission-denied' ||
    code === 'unavailable' ||
    code === 'failed-precondition' ||
    msg.includes('permission') ||
    msg.includes('offline') ||
    msg.includes('unavailable')
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function ensurePersonalClientWorkspace(
  user: User,
  opts: { displayName?: string; companyName?: string; country?: string } = {}
): Promise<string | null> {
  const emailLower = (user.email || '').trim().toLowerCase();
  if (!emailLower || !user.emailVerified) return null;
  const personalId = `cli_${user.uid}`;
  const clientRef = doc(db, 'crm_clients', personalId);
  const existingClient = await getDoc(clientRef);
  if (!existingClient.exists()) {
    const label =
      opts.companyName?.trim() ||
      opts.displayName?.trim() ||
      user.displayName?.trim() ||
      emailLower.split('@')[0] ||
      'Client';
    const workspaceName = opts.companyName?.trim() ? label : `${label} Workspace`;
    await setDoc(clientRef, {
      id: personalId,
      name: clampStr(workspaceName, 140),
      primaryEmail: clampStr(emailLower, 200),
      country: clampStr(opts.country?.trim() || 'Global', 80),
      currency: 'USD',
      status: 'Active',
      totalRetainerUsd: 0,
      createdAt: serverTimestamp(),
    });
  }
  return personalId;
}

async function resolveAndSyncUserProfile(user: User): Promise<CrmUser> {
  // Ensure Firebase Auth ID token is ready before Firestore checks rules
  try {
    await user.getIdToken();
  } catch {
    // Proceed and let Firestore surface any real auth/network issue
  }

  const emailLower = (user.email || '').trim().toLowerCase();
  const isBootstrapOwner = emailLower === BOOTSTRAP_ADMIN_EMAIL;

  const userRef = doc(db, 'crm_users', user.uid);
  let existingSnap;
  try {
    existingSnap = await getDoc(userRef);
  } catch (err) {
    if (!isRetryableFirestoreError(err)) throw err;
    await sleep(450);
    try {
      await user.getIdToken(true);
    } catch {
      // ignore token force-refresh error; retry getDoc next
    }
    existingSnap = await getDoc(userRef);
  }

  let assignedRole: UserRole = isBootstrapOwner ? 'Owner' : 'Client';
  let assignedClientIds: string[] = [];

  if (!isBootstrapOwner && emailLower) {
    try {
      const roleSnap = await getDoc(doc(db, 'email_roles', emailLower));
      if (roleSnap.exists()) {
        const rd = roleSnap.data();
        if (typeof rd.role === 'string') assignedRole = rd.role as UserRole;
        if (Array.isArray(rd.clientIds)) {
          assignedClientIds = rd.clientIds.filter((x): x is string => typeof x === 'string').slice(0, 50);
        }
      }
    } catch {
      // No pre-assigned role doc; default to Client
    }
  }

  let finalProfile: CrmUser;

  if (!existingSnap.exists()) {
    let initialClientIds = isBootstrapOwner ? [] : assignedClientIds;
    if (assignedRole === 'Client' && initialClientIds.length === 0) {
      try {
        const personalId = await ensurePersonalClientWorkspace(user, {
          displayName: user.displayName || undefined,
        });
        if (personalId) initialClientIds = [personalId];
      } catch (err) {
        console.warn('Auto client workspace creation deferred:', err);
      }
    }
    let pendingWhatsapp = '';
    try {
      const saved = (localStorage.getItem('igdma_pending_whatsapp') || '').trim();
      if (saved) pendingWhatsapp = clampStr(saved, 40);
    } catch {
      // Ignore storage errors
    }
    const newProfile = {
      uid: user.uid,
      email: clampStr(emailLower || user.email || '', 200),
      displayName: clampStr(user.displayName || emailLower.split('@')[0] || 'IGDMA User', 120),
      photoURL: user.photoURL ? sanitizeProfilePhotoInput(user.photoURL) || undefined : undefined,
      phone: pendingWhatsapp || undefined,
      preferredContact: pendingWhatsapp ? ('WhatsApp' as const) : undefined,
      role: assignedRole,
      clientIds: initialClientIds,
      department: assignedRole === 'Client' ? 'Client' : 'Agency',
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(userRef, stripUndefined(newProfile));
      finalProfile = { ...newProfile, createdAt: null, updatedAt: null };
      if (pendingWhatsapp) {
        try {
          localStorage.removeItem('igdma_pending_whatsapp');
        } catch {
          // Ignore storage errors
        }
      }
    } catch (createErr) {
      if (!isRetryableFirestoreError(createErr)) throw createErr;
      await sleep(450);
      try {
        await user.getIdToken(true);
      } catch {
        // ignore
      }
      // Handle race where another tab/listener created the doc first
      const retrySnap = await getDoc(userRef);
      if (retrySnap.exists()) {
        const existingData = retrySnap.data() as CrmUser;
        finalProfile = {
          ...existingData,
          uid: user.uid,
          email: existingData.email || emailLower,
          role: isBootstrapOwner ? 'Owner' : existingData.role || assignedRole,
          clientIds: Array.isArray(existingData.clientIds) ? existingData.clientIds : [],
        };
      } else {
        await setDoc(userRef, stripUndefined(newProfile));
        finalProfile = { ...newProfile, createdAt: null, updatedAt: null };
      }
    }

    // Welcome notification in user's Notification Center + alert Owner/Admin
    try {
      const welcomeId = makeId('ntf');
      await setDoc(
        doc(db, 'crm_notifications', welcomeId),
        stripUndefined({
          id: welcomeId,
          recipientUid: user.uid,
          title: `Welcome to IGDMA Workspace`,
          body: `Your ${assignedRole} account (${emailLower || user.email}) is verified and active.`,
          read: false,
          linkTab: 'dashboard',
          category: 'team',
          priority: 'important',
          actorUid: user.uid,
          actorName: clampStr(finalProfile.displayName, 120),
          createdAt: serverTimestamp(),
        }),
      );
    } catch {
      // non-blocking
    }
    if (!isBootstrapOwner) {
      void notifyActivity({
        eventType: 'user_invited',
        category: 'team',
        priority: 'important',
        title: `New ${assignedRole} joined: ${finalProfile.displayName}`,
        body: `${finalProfile.displayName} (${emailLower || user.email}) verified their email and joined as ${assignedRole}.`,
        linkTab: 'team',
        actorUid: user.uid,
        actorName: finalProfile.displayName,
        notifyAgencyLeadership: true,
      });
    }
  } else {
    const existingData = existingSnap.data() as CrmUser;
    const effectiveRole: UserRole = isBootstrapOwner ? 'Owner' : existingData.role || assignedRole;
    let clientIds = Array.isArray(existingData.clientIds) ? existingData.clientIds : [];

    if (effectiveRole === 'Client' && clientIds.length === 0) {
      try {
        const personalId = await ensurePersonalClientWorkspace(user, {
          displayName: existingData.displayName,
          companyName: existingData.companyName,
          country: existingData.country,
        });
        if (personalId) {
          await updateDoc(userRef, {
            clientIds: [personalId],
            updatedAt: serverTimestamp(),
          });
          clientIds = [personalId];
          void writeAuditLog({
            action: 'CLIENT_AUTO_WORKSPACE',
            entityType: 'crm_clients',
            entityId: personalId,
            summary: `Auto-created personal workspace for client ${emailLower || user.uid}.`,
          });
        }
      } catch (err) {
        console.warn('Auto client workspace link deferred:', err);
      }
    }

    finalProfile = {
      ...existingData,
      uid: user.uid,
      email: existingData.email || emailLower,
      role: effectiveRole,
      clientIds,
    };
    if (isBootstrapOwner && existingData.role !== 'Owner') {
      try {
        await updateDoc(userRef, { role: 'Owner', updatedAt: serverTimestamp() });
      } catch {
        // non-blocking
      }
    }
  }

  // Upsert auth_links/{uid}
  try {
    await setDoc(doc(db, 'auth_links', user.uid), {
      email: clampStr(emailLower || user.email || '', 200),
      lastLoginAt: serverTimestamp(),
      role: finalProfile.role,
    });
  } catch {
    // non-blocking
  }

  // Upsert public non-PII staff record
  if (finalProfile.role !== 'Client') {
    try {
      await setDoc(
        doc(db, 'crm_staff_public', user.uid),
        stripUndefined({
          uid: user.uid,
          displayName: clampStr(finalProfile.displayName, 120),
          role: finalProfile.role,
          department: finalProfile.department ? clampStr(finalProfile.department, 80) : 'Agency',
          avatarUrl: finalProfile.photoURL ? sanitizeProfilePhotoInput(finalProfile.photoURL) || undefined : undefined,
        })
      );
    } catch {
      // non-blocking
    }
  }

  return finalProfile;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<CrmUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [authReady, setAuthReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [pendingEmailLinkUrl, setPendingEmailLinkUrl] = useState<string | null>(null);
  const [emailLinkHandoffUrl, setEmailLinkHandoffUrl] = useState<string | null>(null);
  const [emailLinkSubmitting, setEmailLinkSubmitting] = useState(false);
  const inFlightProfileLoad = React.useRef<{ uid: string; promise: Promise<void> } | null>(null);
  const handledEmailLinksRef = React.useRef<Set<string>>(new Set());

  const loadProfileForUser = useCallback(async (user: User | null) => {
    if (!user) {
      inFlightProfileLoad.current = null;
      setProfile(null);
      setProfileError(null);
      setLoading(false);
      setAuthReady(true);
      return;
    }
    if (!user.emailVerified) {
      inFlightProfileLoad.current = null;
      setProfile(null);
      setProfileError(null);
      setLoading(false);
      setAuthReady(true);
      return;
    }

    if (inFlightProfileLoad.current?.uid === user.uid) {
      await inFlightProfileLoad.current.promise;
      return;
    }

    setLoading(true);
    setProfileError(null);

    const run = (async () => {
      try {
        const resolved = await resolveAndSyncUserProfile(user);
        setProfile(resolved);
        setError(null);
        setProfileError(null);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to load workspace profile.';
        console.error('Failed to resolve user profile:', err);
        setProfile(null);
        setError(msg);
        setProfileError(msg);
        try {
          handleFirestoreError(err, OperationType.GET, `crm_users/${user.uid}`);
        } catch {
          // Already logged structured Firestore context; keep app in recoverable state
        }
      } finally {
        if (inFlightProfileLoad.current?.uid === user.uid) {
          inFlightProfileLoad.current = null;
        }
        setLoading(false);
        setAuthReady(true);
      }
    })();

    inFlightProfileLoad.current = { uid: user.uid, promise: run };
    await run;
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      void loadProfileForUser(user);
    });
    return unsub;
  }, [loadProfileForUser]);

  const completeMagicSignInLink = useCallback(
    async (linkUrl: string, emailOverride?: string): Promise<boolean> => {
      const cleanLink = (linkUrl || '').trim();
      if (!cleanLink || !isSignInWithEmailLink(auth, cleanLink)) {
        return false;
      }

      const candidateEmail = (emailOverride || readSavedEmailForLink()).trim().toLowerCase();
      if (!candidateEmail) {
        setPendingEmailLinkUrl(cleanLink);
        setEmailLinkHandoffUrl(null);
        setLoading(false);
        setAuthReady(true);
        return false;
      }

      if (handledEmailLinksRef.current.has(cleanLink)) {
        return false;
      }
      handledEmailLinksRef.current.add(cleanLink);
      setEmailLinkSubmitting(true);
      setError(null);
      setProfileError(null);

      try {
        const cred = await signInWithEmailLink(auth, candidateEmail, cleanLink);
        clearSavedEmailForLink();
        setPendingEmailLinkUrl(null);
        setEmailLinkHandoffUrl(null);
        cleanCurrentUrlAuthParams();
        setFirebaseUser(cred.user);
        await loadProfileForUser(cred.user);
        void writeAuditLog({
          action: 'LOGIN',
          entityType: 'auth',
          entityId: cred.user.uid,
          summary: `${cred.user.email || candidateEmail} signed in via Email Magic Link${isAndroidNativeShell() ? ' (iClient APK)' : ''}.`,
        });
        return true;
      } catch (err) {
        handledEmailLinksRef.current.delete(cleanLink);
        const msg = formatAuthError(err, 'Could not complete email link sign-in.');
        setError(msg);
        setPendingEmailLinkUrl(null);
        setEmailLinkHandoffUrl(null);
        cleanCurrentUrlAuthParams();
        throw new Error(msg);
      } finally {
        setEmailLinkSubmitting(false);
      }
    },
    [loadProfileForUser],
  );

  const sendMagicSignInLink = useCallback(async (email: string): Promise<void> => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      throw new Error('Please enter your email address first.');
    }
    setError(null);
    setProfileError(null);
    try {
      await sendSignInLinkToEmail(auth, cleanEmail, {
        url: getEmailLinkRedirectUrl(),
        handleCodeInApp: true,
      });
      writeSavedEmailForLink(cleanEmail);
    } catch (err) {
      const msg = formatAuthError(err, 'Could not send login link. Please try again.');
      setError(msg);
      throw new Error(msg);
    }
  }, []);

  const continueMagicLinkInBrowser = useCallback(async (): Promise<void> => {
    if (!emailLinkHandoffUrl) return;
    const link = emailLinkHandoffUrl;
    setEmailLinkHandoffUrl(null);
    try {
      await completeMagicSignInLink(link);
    } catch {
      // Error already surfaced via context
    }
  }, [completeMagicSignInLink, emailLinkHandoffUrl]);

  const clearPendingEmailLink = useCallback(() => {
    setPendingEmailLinkUrl(null);
    setEmailLinkHandoffUrl(null);
    cleanCurrentUrlAuthParams();
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    // 1. Register live callback for Android deep links arriving while app is already open
    window.__iClientEmailLinkCallback = (incomingLink: string) => {
      if (incomingLink && incomingLink.trim()) {
        void completeMagicSignInLink(incomingLink.trim()).catch(() => {
          // Error shown in UI
        });
        return 'consumed';
      }
      return undefined;
    };

    // 2. Cold start inside Android APK shell: consume queued intent link
    if (isAndroidNativeShell()) {
      const queuedLink = consumePendingEmailSignInLink();
      if (queuedLink) {
        void completeMagicSignInLink(queuedLink).catch(() => {
          // Error shown in UI
        });
      }
    } else {
      // 3. Regular browser: check current URL for Firebase email sign-in link
      const href = window.location.href;
      if (isSignInWithEmailLink(auth, href)) {
        try {
          const parsed = new URL(href);
          if (parsed.searchParams.get('app') === 'iclient') {
            // Do NOT consume single-use oobCode in the browser; hand off to iClient APK first!
            setEmailLinkHandoffUrl(href);
            return () => {
              window.__iClientEmailLinkCallback = undefined;
            };
          }
        } catch {
          // Fall through to standard web completion
        }
        void completeMagicSignInLink(href).catch(() => {
          // Error shown in UI
        });
      }
    }

    return () => {
      window.__iClientEmailLinkCallback = undefined;
    };
  }, [completeMagicSignInLink]);

  const clearError = () => {
    setError(null);
    setProfileError(null);
  };

  const signInWithGoogle = async () => {
    setError(null);
    setProfileError(null);
    try {
      const cred = isAndroidNativeShell()
        ? await signInWithCredential(
            auth,
            GoogleAuthProvider.credential(await signInWithNativeGoogle(GOOGLE_WEB_CLIENT_ID)),
          )
        : await signInWithPopup(auth, googleProvider);
      setFirebaseUser(cred.user);
      if (cred.user.emailVerified) {
        await loadProfileForUser(cred.user);
        void writeAuditLog({
          action: 'LOGIN',
          entityType: 'auth',
          entityId: cred.user.uid,
          summary: `${cred.user.email || cred.user.uid} signed in via Google${isAndroidNativeShell() ? ' (iClient APK)' : ''}.`,
        });
      } else {
        setLoading(false);
        setAuthReady(true);
      }
    } catch (err) {
      setError(formatAuthError(err, 'Google sign-in failed.'));
      throw err;
    }
  };

  const signInWithEmail = async (email: string, password: string) => {
    setError(null);
    setProfileError(null);
    const cleanEmail = email.trim().toLowerCase();
    try {
      const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
      try {
        await reload(cred.user);
      } catch {
        // Ignore reload network hiccup
      }
      const latestUser = auth.currentUser || cred.user;
      setFirebaseUser(latestUser);
      if (latestUser.emailVerified) {
        await loadProfileForUser(latestUser);
        void writeAuditLog({
          action: 'LOGIN',
          entityType: 'auth',
          entityId: latestUser.uid,
          summary: `${latestUser.email || cleanEmail} signed in via Email & Password.`,
        });
      } else {
        setLoading(false);
        setAuthReady(true);
      }
    } catch (err) {
      setError(formatAuthError(err, 'Email sign-in failed.'));
      throw err;
    }
  };

  const signUpWithEmail = async (
    name: string,
    email: string,
    password: string,
    whatsappNumber?: string,
  ) => {
    setError(null);
    setProfileError(null);
    const cleanEmail = email.trim().toLowerCase();
    try {
      const cleanWa = (whatsappNumber || '').trim().slice(0, 40);
      if (cleanWa) {
        try {
          localStorage.setItem('igdma_pending_whatsapp', cleanWa);
        } catch {
          // Ignore storage errors
        }
      }
      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
      if (name.trim()) {
        await updateProfile(cred.user, { displayName: name.trim().slice(0, 120) });
      }
      await sendEmailVerification(cred.user);
      setFirebaseUser(cred.user);
      setLoading(false);
      setAuthReady(true);
    } catch (err) {
      setError(formatAuthError(err, 'Account creation failed.'));
      throw err;
    }
  };

  const resendVerificationEmail = async () => {
    if (!auth.currentUser) return;
    await sendEmailVerification(auth.currentUser);
  };

  const refreshVerificationStatus = async (): Promise<boolean> => {
    if (!auth.currentUser) return false;
    await reload(auth.currentUser);
    const updated = auth.currentUser;
    setFirebaseUser(updated);
    if (updated.emailVerified) {
      await loadProfileForUser(updated);
      return true;
    }
    return false;
  };

  const signOut = async () => {
    setError(null);
    setProfileError(null);
    inFlightProfileLoad.current = null;
    await firebaseSignOut(auth);
    setProfile(null);
  };

  const refreshProfile = async () => {
    if (!auth.currentUser) return;
    await loadProfileForUser(auth.currentUser);
  };

  const retryLoadProfile = async () => {
    const user = auth.currentUser || firebaseUser;
    if (!user) return;
    inFlightProfileLoad.current = null;
    await loadProfileForUser(user);
  };

  const ensureClientWorkspace = useCallback(async (): Promise<string | null> => {
    const user = auth.currentUser;
    if (!user || !user.emailVerified || !profile) return null;
    if (profile.clientIds && profile.clientIds.length > 0) {
      return profile.clientIds[0];
    }
    if (profile.role !== 'Client') return null;

    const personalId = await ensurePersonalClientWorkspace(user, {
      displayName: profile.displayName,
      companyName: profile.companyName,
      country: profile.country,
    });
    if (!personalId) return null;

    await updateDoc(doc(db, 'crm_users', user.uid), {
      clientIds: [personalId],
      updatedAt: serverTimestamp(),
    });
    setProfile((prev) => (prev ? { ...prev, clientIds: [personalId] } : prev));
    void writeAuditLog({
      action: 'CLIENT_AUTO_WORKSPACE',
      entityType: 'crm_clients',
      entityId: personalId,
      summary: `Activated personal workspace for client ${profile.email || user.uid}.`,
    });
    return personalId;
  }, [profile]);

  const setDesktopPassword = useCallback(async (newPassword: string): Promise<void> => {
    const user = auth.currentUser;
    if (!user || !user.email) {
      throw new Error('You must be signed in to set a desktop tracker password.');
    }
    if (newPassword.length < 6) {
      throw new Error('Password must be at least 6 characters.');
    }

    const applyPassword = async (u: User) => {
      const hasPasswordProvider = u.providerData.some((p) => p.providerId === 'password');
      if (hasPasswordProvider) {
        await updatePassword(u, newPassword);
      } else {
        try {
          await linkWithCredential(u, EmailAuthProvider.credential(u.email!, newPassword));
        } catch (err) {
          const code =
            typeof err === 'object' && err !== null && 'code' in err
              ? String((err as { code?: unknown }).code || '')
              : '';
          if (code === 'auth/provider-already-linked' || code === 'auth/credential-already-in-use') {
            await updatePassword(u, newPassword);
          } else {
            throw err;
          }
        }
      }
    };

    try {
      await applyPassword(user);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      if (code === 'auth/requires-recent-login') {
        if (isAndroidNativeShell()) {
          const idToken = await signInWithNativeGoogle(GOOGLE_WEB_CLIENT_ID);
          await reauthenticateWithCredential(user, GoogleAuthProvider.credential(idToken));
        } else {
          await reauthenticateWithPopup(user, googleProvider);
        }
        await applyPassword(user);
      } else {
        throw new Error(formatAuthError(err, 'Unable to update password.'));
      }
    }

    void writeAuditLog({
      action: 'DESKTOP_PASSWORD_SET',
      entityType: 'auth',
      entityId: user.uid,
      summary: `${user.email} configured desktop tracker password directly in CRM.`,
    });
  }, []);

  const resetPassword = useCallback(async (email: string): Promise<void> => {
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      throw new Error('Enter your email address first.');
    }
    setError(null);
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
    } catch (err) {
      const msg = formatAuthError(err, 'Unable to send password reset email.');
      setError(msg);
      throw new Error(msg);
    }
  }, []);

  const needsVerification = Boolean(firebaseUser && !firebaseUser.emailVerified);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        loading,
        authReady,
        needsVerification,
        error,
        profileError,
        pendingEmailLinkUrl,
        emailLinkHandoffUrl,
        emailLinkSubmitting,
        clearError,
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
        sendMagicSignInLink,
        completeMagicSignInLink,
        continueMagicLinkInBrowser,
        clearPendingEmailLink,
        resendVerificationEmail,
        refreshVerificationStatus,
        signOut,
        refreshProfile,
        retryLoadProfile,
        ensureClientWorkspace,
        setDesktopPassword,
        resetPassword,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
