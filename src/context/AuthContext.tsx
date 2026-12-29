import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  GoogleAuthProvider,
  linkWithCredential,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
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
import { isAndroidNativeShell, signInWithNativeGoogle } from '../utils/androidBridge';
import type { CrmUser, UserRole } from '../types/crm';

interface AuthContextValue {
  firebaseUser: User | null;
  profile: CrmUser | null;
  loading: boolean;
  authReady: boolean;
  needsVerification: boolean;
  error: string | null;
  profileError: string | null;
  clearError: () => void;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (name: string, email: string, password: string) => Promise<void>;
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
    return 'This sign-in method is not enabled in Firebase Console → Authentication → Sign-in method.';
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
    const newProfile = {
      uid: user.uid,
      email: clampStr(emailLower || user.email || '', 200),
      displayName: clampStr(user.displayName || emailLower.split('@')[0] || 'IGDMA User', 120),
      photoURL: user.photoURL ? clampStr(user.photoURL, 500) : undefined,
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
          avatarUrl: finalProfile.photoURL ? clampStr(finalProfile.photoURL, 500) : undefined,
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
  const inFlightProfileLoad = React.useRef<{ uid: string; promise: Promise<void> } | null>(null);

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
    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      setFirebaseUser(cred.user);
      if (cred.user.emailVerified) {
        await loadProfileForUser(cred.user);
      }
    } catch (err) {
      setError(formatAuthError(err, 'Email sign-in failed.'));
      throw err;
    }
  };

  const signUpWithEmail = async (name: string, email: string, password: string) => {
    setError(null);
    setProfileError(null);
    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      if (name.trim()) {
        await updateProfile(cred.user, { displayName: name.trim().slice(0, 120) });
      }
      await sendEmailVerification(cred.user);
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
        clearError,
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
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
