import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  auth,
  BOOTSTRAP_ADMIN_EMAIL,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../config/firebase';
import { clampStr, makeId, stripUndefined, writeAuditLog } from '../services/firestoreService';
import { notifyActivity } from '../services/notificationService';
import type { CrmUser, UserRole } from '../types/crm';

interface AuthContextValue {
  firebaseUser: User | null;
  profile: CrmUser | null;
  loading: boolean;
  authReady: boolean;
  needsVerification: boolean;
  error: string | null;
  clearError: () => void;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (name: string, email: string, password: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshVerificationStatus: () => Promise<boolean>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  ensureClientWorkspace: () => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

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
  const emailLower = (user.email || '').trim().toLowerCase();
  const isBootstrapOwner = emailLower === BOOTSTRAP_ADMIN_EMAIL;

  const userRef = doc(db, 'crm_users', user.uid);
  const existingSnap = await getDoc(userRef);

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
    await setDoc(userRef, stripUndefined(newProfile));
    finalProfile = { ...newProfile, createdAt: null, updatedAt: null };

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
          actorName: clampStr(newProfile.displayName, 120),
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
        title: `New ${assignedRole} joined: ${newProfile.displayName}`,
        body: `${newProfile.displayName} (${emailLower || user.email}) verified their email and joined as ${assignedRole}.`,
        linkTab: 'team',
        actorUid: user.uid,
        actorName: newProfile.displayName,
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

  const loadProfileForUser = useCallback(async (user: User | null) => {
    if (!user) {
      setProfile(null);
      setLoading(false);
      setAuthReady(true);
      return;
    }
    if (!user.emailVerified) {
      setProfile(null);
      setLoading(false);
      setAuthReady(true);
      return;
    }
    try {
      const resolved = await resolveAndSyncUserProfile(user);
      setProfile(resolved);
      setError(null);
    } catch (err) {
      console.error('Failed to resolve user profile:', err);
      setError(err instanceof Error ? err.message : 'Unable to load workspace profile.');
      handleFirestoreError(err, OperationType.GET, `crm_users/${user.uid}`);
    } finally {
      setLoading(false);
      setAuthReady(true);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setLoading(true);
      void loadProfileForUser(user).catch(() => {
        setLoading(false);
        setAuthReady(true);
      });
    });
    return unsub;
  }, [loadProfileForUser]);

  const clearError = () => setError(null);

  const signInWithGoogle = async () => {
    setError(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      if (cred.user.emailVerified) {
        void writeAuditLog({
          action: 'LOGIN',
          entityType: 'auth',
          entityId: cred.user.uid,
          summary: `${cred.user.email || cred.user.uid} signed in via Google.`,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      setError(msg.replace('Firebase: ', ''));
      throw err;
    }
  };

  const signInWithEmail = async (email: string, password: string) => {
    setError(null);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Email sign-in failed.';
      if (raw.includes('operation-not-allowed')) {
        setError(
          'Email/Password sign-in is not yet enabled in Firebase Console. Use Google Sign-In or enable Email/Password under Authentication → Sign-in method.'
        );
      } else {
        setError(raw.replace('Firebase: ', ''));
      }
      throw err;
    }
  };

  const signUpWithEmail = async (name: string, email: string, password: string) => {
    setError(null);
    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      if (name.trim()) {
        await updateProfile(cred.user, { displayName: name.trim().slice(0, 120) });
      }
      await sendEmailVerification(cred.user);
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Account creation failed.';
      if (raw.includes('operation-not-allowed')) {
        setError(
          'Email/Password sign-up is not yet enabled in Firebase Console. Use Google Sign-In or enable Email/Password under Authentication → Sign-in method.'
        );
      } else {
        setError(raw.replace('Firebase: ', ''));
      }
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
    await firebaseSignOut(auth);
    setProfile(null);
  };

  const refreshProfile = async () => {
    if (!auth.currentUser) return;
    await loadProfileForUser(auth.currentUser);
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
        clearError,
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
        resendVerificationEmail,
        refreshVerificationStatus,
        signOut,
        refreshProfile,
        ensureClientWorkspace,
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
