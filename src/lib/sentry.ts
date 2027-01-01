// Sentry Performance & Error Monitoring for Web & PWA
// Complies with AGENTS.md Rule 6:
// - Zero session recording / replay scripts (CIPA / Wiretapping compliance)
// - Zero PII: sendDefaultPii=false, opaque Firebase UID only, no emails/usernames/IPs
// - Inert in dev builds and when VITE_SENTRY_DSN is unset, so local work never
//   spends the free-plan quota or raises alerts

import * as Sentry from '@sentry/react';
import React from 'react';
import {
  createRoutesFromChildren,
  matchRoutes,
  useLocation,
  useNavigationType,
} from 'react-router-dom';

let isInitialized = false;

/** Only production builds with a DSN report; local dev stays silent. */
export function shouldInitSentry(dsn: string | undefined, isProd: boolean): boolean {
  return isProd && !!dsn;
}

// Background Google traffic (auth, Firestore long-poll) makes slow, noisy
// spans that tell us nothing about the app.
const NOISY_HOSTS = /(^|\.)google\.com$|(^|\.)googleapis\.com$/;

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

const scrubEmails = (value: string): string => value.replace(EMAIL_PATTERN, '[email]');

// Sentry UI breadcrumbs carry the element selector in `message`, which can
// include values from aria-label/title/alt (often a person's name or email).
const scrubUiBreadcrumbMessage = (message: string): string =>
  scrubEmails(
    message
      .replace(/\b(?:aria-label|title|alt)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s\]]+)/gi, '')
      .replace(/\[[^\]]*\]/g, '')
  );

// Guest-doc links carry `?key=`, so URLs must lose their query string and hash.
const stripQueryAndHash = (value: string): string => {
  const index = value.search(/[?#]/);
  return index === -1 ? value : value.slice(0, index);
};

const URL_KEYS = /^(?:url|uri|href|from|to|referrer|source|target)$/i;
const SENSITIVE_HEADER_KEYS = /^(?:cookie|set-cookie|authorization)$/i;

// Recursively scrub strings in event/breadcrumb data, with cycle protection.
const scrubValue = (value: unknown, seen = new WeakSet<object>()): unknown => {
  if (typeof value === 'string') return scrubEmails(value);
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      value[i] = scrubValue(value[i], seen);
    }
    return value;
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const entry = record[key];
    record[key] =
      typeof entry === 'string' && URL_KEYS.test(key)
        ? scrubEmails(stripQueryAndHash(entry))
        : scrubValue(entry, seen);
  }
  return record;
};

const scrubEventRequest = (request: {
  url?: string;
  headers?: Record<string, string>;
}): void => {
  if (typeof request.url === 'string') {
    request.url = scrubEmails(stripQueryAndHash(request.url));
  }
  if (request.headers) {
    for (const key of Object.keys(request.headers)) {
      if (SENSITIVE_HEADER_KEYS.test(key)) {
        delete request.headers[key];
      }
    }
    scrubValue(request.headers);
  }
};

export function isNoisyRequest(url: string): boolean {
  try {
    return NOISY_HOSTS.test(new URL(url, 'http://localhost').hostname);
  } catch {
    return false;
  }
}

/**
 * Build Sentry client options ensuring strict AGENTS.md compliance.
 */
export function buildSentryOptions(
  dsn: string,
  environment: string,
  release?: string
): Sentry.BrowserOptions {
  return {
    dsn,
    environment,
    release,

    // Performance Monitoring & React Router v7 Browser Tracing
    integrations: [
      Sentry.reactRouterV7BrowserTracingIntegration({
        useEffect: React.useEffect,
        useLocation,
        useNavigationType,
        createRoutesFromChildren,
        matchRoutes,
        shouldCreateSpanForRequest: (url) => !isNoisyRequest(url),
      }),
    ],

    // Sampling rate: 100% in development (with DSN), 20% in production for quota discipline
    tracesSampleRate: environment === 'development' ? 1.0 : 0.2,

    // Transient Safari/WebKit IndexedDB timeout inside @firebase/auth (no app frames)
    ignoreErrors: [/An internal AuthError has occurred: DB_TIMEOUT \(auth\/internal-error\)/],

    // PII Scrubbing Hooks
    beforeBreadcrumb(breadcrumb) {
      const isUiBreadcrumb =
        typeof breadcrumb.category === 'string' && breadcrumb.category.startsWith('ui.');
      if (isUiBreadcrumb) {
        // Strip sensitive user input values from UI click/input breadcrumbs
        if (breadcrumb.data) {
          delete breadcrumb.data.value;
          delete breadcrumb.data.text;
        }
        // UI breadcrumb selectors can leak aria-label/title/alt PII.
        if (typeof breadcrumb.message === 'string') {
          breadcrumb.message = scrubUiBreadcrumbMessage(breadcrumb.message);
        }
      } else if (typeof breadcrumb.message === 'string') {
        breadcrumb.message = scrubEmails(breadcrumb.message);
      }
      if (breadcrumb.data) {
        scrubValue(breadcrumb.data);
      }
      return breadcrumb;
    },

    beforeSend(event) {
      // Guarantee user context is limited to opaque UID (never emails or names)
      if (event.user) {
        delete event.user.email;
        delete event.user.username;
        delete event.user.ip_address;
      }
      if (typeof event.message === 'string') {
        event.message = scrubEmails(event.message);
      }
      if (event.exception?.values) {
        for (const exception of event.exception.values) {
          if (typeof exception.value === 'string') {
            exception.value = scrubEmails(exception.value);
          }
        }
      }
      if (event.extra) {
        scrubValue(event.extra);
      }
      if (event.contexts) {
        scrubValue(event.contexts);
      }
      if (event.request) {
        scrubEventRequest(event.request);
      }
      if (Array.isArray(event.breadcrumbs)) {
        for (const breadcrumb of event.breadcrumbs) {
          const isUiBreadcrumb =
            typeof breadcrumb.category === 'string' && breadcrumb.category.startsWith('ui.');
          if (isUiBreadcrumb) {
            if (breadcrumb.data) {
              delete breadcrumb.data.value;
              delete breadcrumb.data.text;
            }
            if (typeof breadcrumb.message === 'string') {
              breadcrumb.message = scrubUiBreadcrumbMessage(breadcrumb.message);
            }
          } else if (typeof breadcrumb.message === 'string') {
            breadcrumb.message = scrubEmails(breadcrumb.message);
          }
          if (breadcrumb.data) {
            scrubValue(breadcrumb.data);
          }
        }
      }
      return event;
    },
  };
}

/**
 * Initialize Sentry for Web & PWA.
 * Safe to call multiple times; no-op if VITE_SENTRY_DSN is unset.
 */
export function initSentry(): void {
  if (isInitialized) return;
  const dsn = import.meta.env.VITE_SENTRY_DSN;
  if (!shouldInitSentry(dsn, import.meta.env.PROD)) return;

  try {
    const options = buildSentryOptions(
      dsn,
      import.meta.env.MODE || 'production',
      import.meta.env.VITE_APP_VERSION
    );
    Sentry.init(options);
    isInitialized = true;
  } catch (err) {
    if (import.meta.env.DEV) {
      console.warn('Failed to initialize Sentry:', err);
    }
  }
}

/** Check if Sentry is currently active */
export function isSentryActive(): boolean {
  return isInitialized;
}

/**
 * Set current authenticated user in Sentry (opaque UID only).
 */
export function setSentryUser(uid: string | null | undefined): void {
  if (!isInitialized) return;
  if (uid) {
    Sentry.setUser({ id: uid });
  } else {
    Sentry.setUser(null);
  }
}

/**
 * Report a Firestore operation failure to Sentry.
 * Mirrors apps/mobile/src/lib/sentry.ts for cross-platform parity.
 */
export function captureFirestoreError(info: {
  error: string;
  operationType: string;
  path: string | null;
  userId?: string | null | undefined;
}): void {
  if (!isInitialized) return;
  Sentry.captureException(new Error(info.error), {
    tags: {
      operationType: info.operationType,
      path: info.path ?? '',
      userId: info.userId ?? '',
    },
  });
}

/**
 * Wraps an async Firestore query or mutation with a Sentry performance span.
 */
export async function measureFirestore<T>(
  operationType: string,
  pathOrQuery: string,
  fn: () =>
    Promise<T>
): Promise<T> {
  if (!isInitialized) {
    return fn();
  }

  return Sentry.startSpan(
    {
      name: `firestore.${operationType}`,
      op: 'db.firestore',
      attributes: {
        'db.operation': operationType,
        'db.collection': pathOrQuery,
      },
    },
    async () => fn()
  );
}

/**
 * Wraps React Router's Routes component with Sentry routing instrumentation.
 */
export function wrapRoutesWithSentry<P extends object>(
  RoutesComponent: React.ComponentType<P>
): React.ComponentType<P> {
  // If Sentry is not initialized, return original Routes without wrapping
  if (!isInitialized) {
    return RoutesComponent;
  }
  const routed = Sentry.withSentryReactRouterV7Routing(
    RoutesComponent as unknown as React.FC<Record<string, unknown>>
  );
  return routed as unknown as React.ComponentType<P>;
}
