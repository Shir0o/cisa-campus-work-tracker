import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  User,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
  signInWithEmailAndPassword
} from 'firebase/auth';
import { doc, getDoc, setDoc, onSnapshot, serverTimestamp } from 'firebase/firestore';
import { auth, db, defaultFirestoreDatabaseId, setActiveFirestore } from '../lib/firebase';
import { isTestOrReviewerAccount } from '../lib/reviewerAccount';
import { registerWebPush, unregisterWebPush } from '../lib/webPush';
import { sleep } from '../lib/utils';

import { isAppOwner, canSimulateRole, getEffectiveRole, effectiveRole as appRoleOf, AppRole, roleLabel } from '../lib/permissions';
import { ImpersonateTarget } from '../types';
import { Impersonation, meIdFor, identityKey } from '../lib/impersonate';
import {
  extractMfaChallenge,
  resolveTotpSignIn,
  PendingMfaChallenge,
} from '../lib/mfa';
import { setSentryUser } from '../lib/sentry';

export interface AuthContextType {
  user: User | null;
  effectiveUserId: string | null;
  effectiveUserName: string | null;
  effectiveIdentityKey: string;
  isAdmin: boolean;
  isManager: boolean;
  role: string | null;
  actualRole: string | null;
  isApproved: boolean;
  loading: boolean;
  isOwner: boolean;
  isImpersonating: boolean;
  ownerViewRole: AppRole | null;
  setOwnerViewRole: (role: AppRole | null) => void;
  impersonateTarget: ImpersonateTarget | null;
  setImpersonateTarget: (target: ImpersonateTarget | null) => void;
  signIn: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  pendingMfa: PendingMfaChallenge | null;
  completeMfaSignIn: (otp: string) => Promise<void>;
  cancelMfa: () => void;
  logOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

const STORAGE_KEY_OWNER_VIEW = 'cisa_owner_view_role';

/**
 * The Board's live Yjs path is gated on a `role` claim in RTDB rules, which
 * cannot read Firestore. Ask the API to mint that claim from the user's doc
 * when the token disagrees, then refresh the ID token so RTDB reconnects with
 * it (#2054). A failure is non-fatal: the Board falls back to its Firestore
 * copy on a denied RTDB read, and the next load retries.
 */
async function syncRoleClaim(firebaseUser: User, desiredRole: string | null): Promise<void> {
  try {
    const token = await firebaseUser.getIdTokenResult();
    const currentRole = typeof token.claims.role === 'string' ? token.claims.role : null;
    if (currentRole === desiredRole) return;
    const idToken = await firebaseUser.getIdToken();
    const res = await fetch('/api/sync-claims', {
      method: 'POST',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!res.ok) return;
    await firebaseUser.getIdToken(true);
  } catch {
    // Non-fatal, as above.
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [actualRole, setActualRole] = useState<string | null>(null);
  const [impersonateTarget, setImpersonateTargetState] = useState<ImpersonateTarget | null>(() => {
    if (typeof window !== 'undefined') {
      return Impersonation.current();
    }
    return null;
  });
  const [ownerViewRole, setOwnerViewRoleState] = useState<AppRole | null>(() => {
    if (typeof window !== 'undefined') {
      const imp = Impersonation.current();
      if (imp) return imp.role;
      const saved = localStorage.getItem(STORAGE_KEY_OWNER_VIEW);
      const savedRole = appRoleOf(saved);
      if (savedRole) return savedRole;
    }
    return null;
  });
  const [isApproved, setIsApproved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pendingMfa, setPendingMfa] = useState<PendingMfaChallenge | null>(null);

  const isOwner = canSimulateRole(actualRole as AppRole, user?.email);
  const isImpersonating = isOwner && (ownerViewRole !== null || impersonateTarget !== null);

  const setOwnerViewRole = (nextRole: AppRole | null) => {
    setOwnerViewRoleState(nextRole);
    if (typeof window !== 'undefined') {
      if (nextRole) {
        localStorage.setItem(STORAGE_KEY_OWNER_VIEW, nextRole);
      } else {
        localStorage.removeItem(STORAGE_KEY_OWNER_VIEW);
      }
    }
  };

  const setImpersonateTarget = (target: ImpersonateTarget | null) => {
    setImpersonateTargetState(target);
    if (target) {
      Impersonation.set(target.key);
      setOwnerViewRole(target.role);
    } else {
      Impersonation.set(null);
      setOwnerViewRole(null);
    }
  };

  const effectiveRole = getEffectiveRole(user?.email, actualRole as AppRole, ownerViewRole);
  const isAdmin = effectiveRole === 'admin';
  const isManager = effectiveRole === 'admin' || effectiveRole === 'manager';

  const effectiveUserId = (isOwner && impersonateTarget)
    ? meIdFor(impersonateTarget.persona)
    : (isOwner && ownerViewRole === 'manager'
        ? 'cisa-trainee'
        : (user?.uid || null));

  const effectiveUserName = (isOwner && impersonateTarget)
    ? (impersonateTarget.name || impersonateTarget.persona?.name || 'Friend')
    : (isOwner && ownerViewRole
        ? roleLabel(ownerViewRole)
        : (user?.displayName || user?.email?.split('@')[0] || null));

  const effectiveIdentityKey = (isOwner && impersonateTarget)
    ? identityKey(impersonateTarget.persona, impersonateTarget.role)
    : (effectiveRole || null);

  useEffect(() => {
    if (!isOwner && (impersonateTarget || ownerViewRole)) {
      setImpersonateTargetState(null);
      setOwnerViewRoleState(null);
      Impersonation.set(null);
      if (typeof window !== 'undefined') {
        localStorage.removeItem(STORAGE_KEY_OWNER_VIEW);
      }
    }
  }, [isOwner, impersonateTarget, ownerViewRole]);

  useEffect(() => {
    let userDocUnsubscribe: (() => void) | null = null;

    const unsubscribe = onAuthStateChanged(auth, async (authUser) => {
      if (authUser && isTestOrReviewerAccount(authUser)) {
        setActiveFirestore?.('qa-db');
      } else {
        setActiveFirestore?.(defaultFirestoreDatabaseId ?? 'prod');
      }
      setLoading(true);
      setUser(authUser);
      setSentryUser(authUser ? authUser.uid : null);
      // Keep this browser's push subscription on the signed-in account. A
      // no-op until the user has granted notification permission.
      if (authUser) void registerWebPush(authUser.uid);

      if (userDocUnsubscribe) {
        userDocUnsubscribe();
        userDocUnsubscribe = null;
      }

      try {
        if (authUser) {
          const idTokenResult = await authUser.getIdTokenResult();
          const isAdminClaim = !!idTokenResult.claims.admin;
          const userEmail = authUser.email?.toLowerCase();
          if (!userEmail) {
            setLoading(false);
            return;
          }

          // Initial setup/check
          const userDocRef = doc(db, 'users', authUser.uid);
          const userDoc = await getDoc(userDocRef);
          
          if (!userDoc.exists()) {
            // Check for invitation
            const inviteRef = doc(db, 'invitations', userEmail);
            const inviteDoc = await getDoc(inviteRef);
            
            let initialRole: AppRole = isAdminClaim ? 'admin' : 'manager';
            let initialApproved = isAdminClaim;

            if (inviteDoc.exists()) {
              const inviteData = inviteDoc.data();
              // An invitation still naming a cut Student or Community role
              // lands as a pending Trainee, the same as the downgrade script.
              const invitedRole = appRoleOf(inviteData.role);
              initialRole = invitedRole ?? 'manager';
              initialApproved = invitedRole ? inviteData.approved : false;
            } else if (!isAdminClaim && !isAppOwner(userEmail)) {
              // Uninvited user attempting to log in: keep them signed in but
              // unapproved so the app renders the "Access Restricted" screen
              // (via ProtectedRoute) instead of a jarring browser alert, and
              // never provision a users doc for an identity the admin didn't
              // invite. No onSnapshot is set up, so isApproved stays false.
              setLoading(false);
              return;
            }

            // Email/password accounts have no displayName/photoURL; the Firestore
            // rules require displayName to be a non-null string, so fall back to
            // the local part of the email (or a default) when the provider has none.
            const fallbackName = authUser.email?.split('@')[0] || 'Member';
            const resolvedDisplayName = authUser.displayName || fallbackName;
            const resolvedPhotoURL = authUser.photoURL || '';
            const initialData = {
              email: authUser.email,
              displayName: resolvedDisplayName,
              photoURL: resolvedPhotoURL,
              approved: initialApproved,
              role: initialRole,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            };
            await setDoc(userDocRef, initialData);
            
            if (inviteDoc.exists()) {
              try {
                const { deleteDoc } = await import('firebase/firestore');
                await deleteDoc(inviteRef);
              } catch (error) {
                console.warn('Failed to delete invitation:', error);
              }
            }

            setIsApproved(initialApproved);
            setActualRole(initialRole);
            await syncRoleClaim(authUser, isAppOwner(userEmail) ? 'admin' : initialRole);
            if (!authUser.displayName) {
              setUser((prev) => (prev ? ({ ...prev, displayName: resolvedDisplayName, photoURL: resolvedPhotoURL || prev.photoURL } as User) : prev));
            }
          } else {
            // Document exists, set initial state before listener starts
            const data = userDoc.data();

            if (isAdminClaim && (data.role !== 'admin' || !data.approved)) {
              try {
                const { updateDoc } = await import('firebase/firestore');
                await updateDoc(userDocRef, {
                  role: 'admin',
                  approved: true
                });
              } catch(e) {
                console.error('Failed to auto-upgrade custom claim admin', e);
              }
            }

            // A legacy Student or Community role reads as no role, and no
            // role has nothing to be approved for.
            const effective = isAdminClaim ? 'admin' : appRoleOf(data.role ?? null);
            setIsApproved(!!effective && (data.approved || isAdminClaim));
            setActualRole(effective);
            await syncRoleClaim(authUser, isAppOwner(userEmail) ? 'admin' : effective);

            const resolvedDisplayName = authUser.displayName || data?.displayName || authUser.email?.split('@')[0] || 'Member';
            const resolvedPhotoURL = authUser.photoURL || data?.photoURL || '';
            if (!authUser.displayName || (data?.displayName && authUser.displayName !== data.displayName)) {
              setUser((prev) => (prev ? ({ ...prev, displayName: resolvedDisplayName, photoURL: resolvedPhotoURL || prev.photoURL } as User) : prev));
            }
          }

          // Listen for real-time changes to the user's record
          userDocUnsubscribe = onSnapshot(
            userDocRef,
            (doc) => {
              if (doc.exists()) {
                const data = doc.data();
                const effective = isAdminClaim ? 'admin' : appRoleOf(data.role ?? null);
                setIsApproved(!!effective && (data.approved || isAdminClaim));
                setActualRole(effective);
                void syncRoleClaim(authUser, isAppOwner(userEmail) ? 'admin' : effective);
                if (data?.displayName) {
                  setUser((prev) => (prev && prev.displayName !== data.displayName ? ({ ...prev, displayName: data.displayName, photoURL: data.photoURL || prev.photoURL } as User) : prev));
                }
              }
            },
            (error) => {
              console.warn('Failed to listen to user document changes:', error);
            }
          );

        } else {
          setActualRole(null);
          setIsApproved(false);
          setImpersonateTargetState(null);
          setOwnerViewRoleState(null);
          Impersonation.set(null);
          if (typeof window !== 'undefined') {
            localStorage.removeItem(STORAGE_KEY_OWNER_VIEW);
          }
        }
      } catch (err) {
        console.error('Error during authentication initialization:', err);
      } finally {
        setLoading(false);
      }
    });

    return () => {
      unsubscribe();
      if (userDocUnsubscribe) userDocUnsubscribe();
    };
  }, []);

  const signIn = async () => {
    const provider = new GoogleAuthProvider();
    try {
      await signInWithPopup(auth, provider);
    } catch (error: any) {
      // A user with a second factor enrolled: suspend the popup flow and hand
      // the resolver to the login screen so it can prompt for the TOTP code.
      if (extractMfaChallenge(auth, error)) {
        setPendingMfa(extractMfaChallenge(auth, error));
        return;
      }
      // Storage-partitioned browsers (Safari ITP, Chrome partitioned) can't read
      // the cross-origin auth helper's initial state, so the popup fails with
      // "Unable to process request due to missing initial state" even though the
      // popup itself opened. Surface that as an actionable message instead of a
      // silently dead popup; the same-origin __/auth proxy (#557) is the fix on
      // the deploy side. Email/password remains on the same screen.
      const code = error?.code ?? '';
      if (
        code === 'auth/missing-initial-state' ||
        /initial state|storage/.test(error?.message ?? '')
      ) {
        throw new Error(
          'Google sign-in could not complete in this browser (its storage is partitioned). Please use email/password below, or try a different browser.',
        );
      }
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        throw new Error('Sign-in was cancelled. Try again when you\'re ready.');
      }
      throw error;
    }
  };

  const signInWithEmail = async (email: string, password: string) => {
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (error) {
      const challenge = extractMfaChallenge(auth, error);
      if (challenge) {
        setPendingMfa(challenge);
        return;
      }
      throw error;
    }
  };

  const completeMfaSignIn = async (otp: string) => {
    if (!pendingMfa) throw new Error('No pending multi-factor sign-in.');
    const hints = pendingMfa.hints;
    const factor = hints.find((h) => h.factorId === 'totp') ?? hints[0];
    await resolveTotpSignIn(pendingMfa.resolver, factor.uid, otp);
    setPendingMfa(null);
  };

  const cancelMfa = () => {
    setPendingMfa(null);
  };

  const logOut = async () => {
    // Before signOut: the device doc is only deletable by its signed-in owner.
    if (user) await unregisterWebPush(user.uid);
    await signOut(auth);
    setImpersonateTargetState(null);
    setOwnerViewRoleState(null);
    Impersonation.set(null);
    if (typeof window !== 'undefined') {
      localStorage.removeItem(STORAGE_KEY_OWNER_VIEW);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        effectiveUserId,
        effectiveUserName,
        effectiveIdentityKey,
        isAdmin,
        isManager,
        role: effectiveRole,
        actualRole,
        isApproved,
        loading,
        isOwner,
        isImpersonating,
        ownerViewRole,
        setOwnerViewRole,
        impersonateTarget,
        setImpersonateTarget,
        signIn,
        signInWithEmail,
        pendingMfa,
        completeMfaSignIn,
        cancelMfa,
        logOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}

