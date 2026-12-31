import { initializeApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword, connectAuthEmulator } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import { getDatabase, type Database } from 'firebase/database';
import { getStorage } from 'firebase/storage';
import {
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  CustomProvider,
  type AppCheck,
} from 'firebase/app-check';
import firebaseConfig from '../../firebase-applet-config.json';

const finalConfig = { ...firebaseConfig };
if (!finalConfig.apiKey) {
  finalConfig.apiKey = import.meta.env.VITE_FIREBASE_API_KEY || 'mock-api-key';
}
if (import.meta.env.VITE_FIREBASE_API_KEY) {
  finalConfig.apiKey = import.meta.env.VITE_FIREBASE_API_KEY;
}
if (import.meta.env.VITE_FIREBASE_PROJECT_ID) {
  finalConfig.projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
}
// The auth helper domain can be overridden per environment. Issue #557: this
// app runs on Cloudflare Pages (NOT Firebase Hosting), and storage-partitioned
// Chrome/Safari can't read the cross-origin auth helper's initial state, so
// sign-in fails with "Unable to process request due to missing initial state".
// The fix is a same-origin `__/auth/*` reverse proxy (functions/__/auth) with
// `authDomain` pointed at the app's own domain. Override it here per host;
// the proxy + Google OAuth redirect URI are documented in CLOUDFLARE_DEPLOYMENT.md.
if (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN) {
  finalConfig.authDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN;
}
if (import.meta.env.VITE_FIREBASE_FIRESTORE_DB_ID) {
  (finalConfig as any).firestoreDatabaseId = import.meta.env.VITE_FIREBASE_FIRESTORE_DB_ID;
}

const app = initializeApp(finalConfig);

// Firebase App Check: validates requests come from genuine instances.
// Uses ReCaptchaEnterpriseProvider in production browser environments,
// and debug token in local development / E2E / emulator environments.
function initAppCheck(): AppCheck | null {
  if (typeof window === 'undefined') return null;

  // ADR 0028: emulator runs use a debug CustomProvider so they never depend
  // on reCAPTCHA. Without a fallback token the SDK calls Google's reCAPTCHA
  // script, gets 400s on the emulator, and throttles token retrieval — which
  // can delay the auth shell past the E2E timeout.
  const localRuntime = import.meta.env.VITE_USE_FIREBASE_EMULATOR === 'true';

  const explicitDebugToken =
    import.meta.env.VITE_APP_CHECK_DEBUG_TOKEN ||
    ((import.meta.env.DEV || import.meta.env.VITE_E2E_MODE === 'true') &&
    typeof (self as any).FIREBASE_APPCHECK_DEBUG_TOKEN === 'string'
      ? (self as any).FIREBASE_APPCHECK_DEBUG_TOKEN
      : undefined);

  const debugToken =
    explicitDebugToken || (localRuntime ? '00000000-0000-4000-8000-000000000000' : undefined);

  // Only the explicit debug-token flow sets the SDK's global; the automatic
  // emulator token is served directly by CustomProvider with no token exchange.
  if (explicitDebugToken) {
    (self as any).FIREBASE_APPCHECK_DEBUG_TOKEN = explicitDebugToken;
  }

  const recaptchaKey =
    import.meta.env.VITE_RECAPTCHA_ENTERPRISE_KEY || '6LdAgcQtAAAAAKW1RwR4gKTt0S6W0M72h73jv-hr';

  try {
    const provider = debugToken
      ? new CustomProvider({
          getToken: async () => ({
            token: debugToken,
            expireTimeMillis: Date.now() + 60 * 60 * 1000,
          }),
        })
      : new ReCaptchaEnterpriseProvider(recaptchaKey);

    return initializeAppCheck(app, {
      provider,
      isTokenAutoRefreshEnabled: true,
    });
  } catch (err) {
    if (import.meta.env.DEV) {
      console.warn('App Check initialization failed:', err);
    }
    return null;
  }
}

export const appCheck: AppCheck | null = initAppCheck();

export const defaultFirestoreDatabaseId: string =
  (finalConfig as any).firestoreDatabaseId || 'prod';

export let activeFirestoreDatabaseId: string = defaultFirestoreDatabaseId;

export let db =
  import.meta.env.VITE_USE_FIREBASE_EMULATOR === 'true'
    ? getFirestore(app)
    : getFirestore(app, defaultFirestoreDatabaseId);

/**
 * Switches the active Firestore database (e.g. isolating reviewer/test accounts
 * to `qa-db` even in production builds). No-op when running against the local emulator.
 */
export function setActiveFirestore(databaseId: string): void {
  if (import.meta.env.VITE_USE_FIREBASE_EMULATOR === 'true') return;
  const target = databaseId || defaultFirestoreDatabaseId;
  if (target === activeFirestoreDatabaseId) return;
  db = getFirestore(app, target);
  activeFirestoreDatabaseId = target;
}
export const auth = getAuth(app);

if (import.meta.env.VITE_USE_FIREBASE_EMULATOR === 'true') {
  const emulatorHost = import.meta.env.VITE_FIREBASE_EMULATOR_HOST || '127.0.0.1';
  connectAuthEmulator(auth, `http://${emulatorHost}:9099`, { disableWarnings: true });
  connectFirestoreEmulator(db, emulatorHost, 8080);
}

// Cloud Storage — only visit photos live here (see storage.rules). The bucket
// name comes from firebase-applet-config.json.
export const storage = getStorage(app);

// Realtime Database — the live transport for The Board's collaborative editor.
// Opt-in: only initialized when a database URL is configured (env or config),
// so the app builds and runs even before RTDB is enabled on the project. When
// it's null, The Board falls back to Firestore-only ("Tier 0") editing.
export const databaseURL =
  (import.meta.env.VITE_FIREBASE_DATABASE_URL as string | undefined) ||
  ((finalConfig as Record<string, unknown>).databaseURL as string | undefined) ||
  undefined;
export const rtdb: Database | null = databaseURL ? getDatabase(app, databaseURL) : null;

// E2E-only email/password sign-in helper. Exposed on window ONLY when
// VITE_E2E_MODE=true so it never ships in the production bundle. Lets
// Playwright authenticate as the real test users (Full-timer / Trainee /
// Student / Community) without going through the Google OAuth popup.
if (import.meta.env.VITE_E2E_MODE === 'true' && typeof window !== 'undefined') {
  (window as any).__e2eSignIn = (email: string, password: string) =>
    signInWithEmailAndPassword(auth, email, password);
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  }
}

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const scrubEmails = (value: string): string => value.replace(EMAIL_PATTERN, '[email]');

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const rawError = error instanceof Error ? error.message : String(error);
  const errInfo: FirestoreErrorInfo = {
    error: scrubEmails(rawError),
    // No email addresses: this message reaches the console, Sentry
    // breadcrumbs and Sentry error titles. The uid is enough to look someone up.
    authInfo: {
      userId: auth.currentUser?.uid,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
      })) || []
    },
    operationType,
    path: path === null ? null : scrubEmails(path)
  }
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

import { doc, getDocFromServer, collection, addDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { SystemActivity, Notification } from '../types';

export async function logActivity(activity: Omit<SystemActivity, 'id' | 'createdAt' | 'userId' | 'userName' | 'userPhoto'>) {
  if (!auth.currentUser) return;

  try {
    const activityData = {
      ...activity,
      userId: auth.currentUser.uid,
      userName: auth.currentUser.displayName || 'Anonymous',
      userPhoto: auth.currentUser.photoURL || '',
      createdAt: new Date().toISOString(),
    };
    await addDoc(collection(db, 'activities'), activityData);
  } catch (error) {
    console.error('Failed to log activity:', error);
  }
}

export async function sendNotification(notification: Omit<Notification, 'id' | 'createdAt' | 'read'>) {
  try {
    const targetRef = doc(collection(db, 'notifications'));
    await setDoc(targetRef, {
      ...notification,
      read: false,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    console.error('Failed to send notification:', error);
  }
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if(error instanceof Error && error.message.includes('the client is offline')) {
      console.error("Please check your Firebase configuration. Firestore might be offline or project settings misconfigured.");
    }
  }
}
testConnection();

