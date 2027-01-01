// Sentry crash/error & performance telemetry for Mobile (Android & iOS).
// Wired but inert without a DSN: no EXPO_PUBLIC_SENTRY_DSN means nothing
// initializes and nothing is reported, so the app keeps working (and the test
// suite stays green) before a Sentry project exists.
//
// Complies with AGENTS.md Rule 6:
// - Zero session replay / video recording (CIPA / Wiretapping compliance)
// - Zero PII: sendDefaultPii=false, opaque Firebase UID only, no emails/usernames/IPs
// - Lazy require('@sentry/react-native') so importing never pulls native SDK in Jest or DSN-less runs
import type * as SentryModule from '@sentry/react-native';
import React from 'react';

let Sentry: typeof SentryModule | null = null;
let routingIntegrationInstance: any = null;

/** Only non-development builds with a DSN report; dev builds stay silent. */
export function shouldInitMobileSentry(dsn: string | undefined, isDev: boolean): boolean {
  return !isDev && !!dsn;
}

// Mirrors src/lib/sentry.ts scrubbers for cross-platform privacy parity.
const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

const scrubEmails = (value: string): string => value.replace(EMAIL_PATTERN, '[email]');

const scrubUiBreadcrumbMessage = (message: string): string =>
  scrubEmails(
    message
      .replace(/\b(?:aria-label|title|alt)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s\]]+)/gi, '')
      .replace(/\[[^\]]*\]/g, '')
  );

const stripQueryAndHash = (value: string): string => {
  const index = value.search(/[?#]/);
  return index === -1 ? value : value.slice(0, index);
};

const URL_KEYS = /^(?:url|uri|href|from|to|referrer|source|target)$/i;
const SENSITIVE_HEADER_KEYS = /^(?:cookie|set-cookie|authorization)$/i;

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

export interface MobileSentryOptions {
  dsn: string;
  environment: string;
  tracesSampleRate: number;
  enableAppStartTracking: boolean;
  enableNativeFramesTracking: boolean;
  enableStallTracking: boolean;
  enableUserInteractionTracking: boolean;
  sendDefaultPii: boolean;
  integrations?: any[];
  beforeBreadcrumb?: (breadcrumb: any, hint?: any) => any;
  beforeSend?: (event: any, hint?: any) => any;
}

/**
 * Pure builder for mobile Sentry configuration options.
 */
export function buildMobileSentryOptions(
  dsn: string,
  environment: string,
  isDev: boolean = false
): MobileSentryOptions {
  return {
    dsn,
    environment,
    tracesSampleRate: isDev ? 1.0 : 0.2,

    // App Start & Native Frame Tracking (TTID, Slow & Frozen frames, Hermes stall)
    enableAppStartTracking: true,
    enableNativeFramesTracking: true,
    enableStallTracking: true,
    enableUserInteractionTracking: true,

    // Privacy & compliance (AGENTS.md Rule 6)
    sendDefaultPii: false,

    beforeBreadcrumb(breadcrumb) {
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
      return breadcrumb;
    },

    beforeSend(event) {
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

/** Call once at app start, before anything that could throw. */
export function initSentry(): void {
  if (Sentry) return;
  const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN;
  const isDev = process.env.NODE_ENV === 'development';
  if (!dsn || !shouldInitMobileSentry(dsn, isDev)) return;

  try {
    const mod = require('@sentry/react-native') as typeof SentryModule;
    const env = process.env.EXPO_PUBLIC_APP_ENV || 'production';
    const options = buildMobileSentryOptions(dsn, env, isDev);

    if (typeof mod.reactNavigationIntegration === 'function') {
      routingIntegrationInstance = mod.reactNavigationIntegration({
        enableTimeToInitialDisplay: true,
      });
      options.integrations = [routingIntegrationInstance];
    }

    mod.init(options as any);
    Sentry = mod;
  } catch {
    Sentry = null;
    routingIntegrationInstance = null;
  }
}

/**
 * Register navigation container ref with Sentry for automatic screen transition transactions.
 */
export function registerNavigationRef(ref: any): void {
  if (routingIntegrationInstance && ref && typeof routingIntegrationInstance.registerNavigationContainer === 'function') {
    routingIntegrationInstance.registerNavigationContainer(ref);
  }
}

/**
 * Safe root layout wrapper.
 * Completes cold/warm app start tracing (app.start.cold) when Sentry is active.
 * Acts as a pure identity passthrough (Component => Component) when Sentry is inactive.
 */
export function wrapRootLayout<P extends object>(
  Component: React.ComponentType<P>
): React.ComponentType<P> {
  if (!Sentry) return Component;
  return Sentry.wrap(Component as any) as any;
}

/** Check if Sentry is currently active */
export function isSentryActive(): boolean {
  return Sentry !== null;
}

/** Set current authenticated user in Sentry (opaque UID only). */
export function setSentryUser(uid: string | null | undefined): void {
  if (!Sentry) return;
  if (uid) {
    Sentry.setUser({ id: uid });
  } else {
    Sentry.setUser(null);
  }
}

/** Report a Firestore operation failure that would otherwise only hit console. */
export function captureFirestoreError(info: {
  error: string;
  operationType: string;
  path: string | null;
  userId?: string | null | undefined;
  email?: string | null | undefined;
}): void {
  if (!Sentry) return;
  Sentry.captureException(new Error(info.error), {
    tags: {
      operationType: info.operationType,
      path: info.path ?? '',
      userId: info.userId ?? '',
    },
  });
}

/**
 * Wraps an async Firestore query or mutation with a Sentry performance span on mobile.
 */
export async function measureFirestore<T>(
  operationType: string,
  pathOrQuery: string,
  fn: () =>
    Promise<T>
): Promise<T> {
  if (!Sentry) {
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
