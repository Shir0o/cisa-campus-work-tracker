import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import * as Sentry from '@sentry/react';
import {
  initSentry,
  isSentryActive,
  setSentryUser,
  captureFirestoreError,
  measureFirestore,
  wrapRoutesWithSentry,
  buildSentryOptions,
  shouldInitSentry,
  isNoisyRequest,
} from '../lib/sentry';

describe('sentry (web & pwa telemetry)', () => {
  describe('when VITE_SENTRY_DSN is unset (inert mode)', () => {
    it('is not active by default', () => {
      // In testing environment without DSN
      expect(isSentryActive()).toBe(false);
    });

    it('setSentryUser is safe and does not throw', () => {
      expect(() => setSentryUser('user-123')).not.toThrow();
      expect(() => setSentryUser(null)).not.toThrow();
    });

    it('captureFirestoreError is safe and does not throw', () => {
      expect(() =>
        captureFirestoreError({
          error: 'permission-denied',
          operationType: 'read',
          path: 'contacts/123',
        })
      ).not.toThrow();
    });

    it('measureFirestore transparently executes and returns result', async () => {
      const result = await measureFirestore('getDoc', 'contacts/123', async () => {
        return { id: '123', name: 'John Doe' };
      });
      expect(result).toEqual({ id: '123', name: 'John Doe' });
    });

    it('measureFirestore transparently propagates rejections', async () => {
      await expect(
        measureFirestore('getDoc', 'contacts/123', async () => {
          throw new Error('network-failed');
        })
      ).rejects.toThrow('network-failed');
    });

    it('wrapRoutesWithSentry returns original component when inactive', () => {
      const DummyRoutes: React.FC = () => React.createElement('div', null, 'routes');
      const Wrapped = wrapRoutesWithSentry(DummyRoutes);
      expect(Wrapped).toBe(DummyRoutes);
    });
  });

  describe('privacy & compliance (AGENTS.md Rule 6)', () => {
    it('constructs options with zero-PII and scrubbing hooks', () => {
      const options = buildSentryOptions(
        'https://public@sentry.example.com/1',
        'production',
        'v1.0.0'
      );

      expect(options.dsn).toBe('https://public@sentry.example.com/1');
      expect(options.tracesSampleRate).toBe(0.2);
      expect(options.release).toBe('v1.0.0');

      // Test beforeBreadcrumb input scrubbing
      if (options.beforeBreadcrumb) {
        const clickBreadcrumb = {
          category: 'ui.click',
          message: 'click on button[aria-label="jane@example.com"][title="Jane Doe"][alt="Jane"]',
          data: { value: 'secret-input', text: 'secret-name', other: 'kept' },
        };
        const scrubbed = options.beforeBreadcrumb(clickBreadcrumb, {});
        expect(scrubbed?.data?.value).toBeUndefined();
        expect(scrubbed?.data?.text).toBeUndefined();
        expect(scrubbed?.data?.other).toBe('kept');
        expect(scrubbed?.message).toBe('click on button');
        expect(scrubbed?.message).not.toContain('jane@example.com');
        expect(scrubbed?.message).not.toContain('Jane Doe');

        const keypressBreadcrumb = {
          category: 'ui.keypress',
          message: "keypress on input[title='Jane Doe']",
        };
        expect(options.beforeBreadcrumb(keypressBreadcrumb, {})?.message).toBe(
          'keypress on input'
        );

        const guestLinkBreadcrumb = {
          category: 'navigation',
          message: 'navigate jane@example.com',
          data: {
            url: 'https://example.com/guest-doc?key=secret#section',
            from: '/docs?key=secret',
            to: '/docs/guest?key=secret',
          },
        };
        const scrubbedLink = options.beforeBreadcrumb(guestLinkBreadcrumb, {});
        expect(scrubbedLink?.message).toBe('navigate [email]');
        expect(scrubbedLink?.data?.url).toBe('https://example.com/guest-doc');
        expect(scrubbedLink?.data?.from).toBe('/docs');
        expect(scrubbedLink?.data?.to).toBe('/docs/guest');
      }

      // Test beforeSend user PII stripping
      if (options.beforeSend) {
        const eventWithPii = {
          user: {
            id: 'opaque-uid-123',
            email: 'user@example.com',
            username: 'alice',
            ip_address: '1.2.3.4',
          },
          message: 'Could not save jane@example.com',
          exception: {
            values: [{ value: 'FirestoreError: jane@example.com denied' }],
          },
          extra: { contactEmail: 'jane@example.com', url: 'https://example.com/doc?key=abc' },
          contexts: { guest: { invitee: 'jane@example.com', link: 'https://example.com/g?key=abc' } },
          request: {
            url: 'https://example.com/guest-doc?key=secret#frag',
            headers: { cookie: 'session=abc', authorization: 'Bearer xyz', referer: 'jane@example.com' },
          },
          breadcrumbs: [
            {
              category: 'http',
              message: 'POST /invitations/jane@example.com',
              data: { url: 'https://example.com/?email=jane@example.com' },
            },
            {
              category: 'ui.click',
              message: 'click on button[aria-label="jane@example.com"][title="Jane Doe"]',
              data: { value: 'secret', text: 'jane@example.com', url: 'https://example.com/?key=abc' },
            },
          ],
        };
        const scrubbedEvent = options.beforeSend(eventWithPii as any, {}) as any;
        expect(scrubbedEvent?.user?.id).toBe('opaque-uid-123');
        expect(scrubbedEvent?.user?.email).toBeUndefined();
        expect(scrubbedEvent?.user?.username).toBeUndefined();
        expect(scrubbedEvent?.user?.ip_address).toBeUndefined();
        expect(scrubbedEvent?.message).toBe('Could not save [email]');
        expect(scrubbedEvent?.exception?.values?.[0]?.value).toBe(
          'FirestoreError: [email] denied'
        );
        expect(scrubbedEvent?.extra?.contactEmail).toBe('[email]');
        expect(scrubbedEvent?.extra?.url).toBe('https://example.com/doc');
        expect(scrubbedEvent?.contexts?.guest?.invitee).toBe('[email]');
        expect(scrubbedEvent?.request?.url).toBe('https://example.com/guest-doc');
        expect(scrubbedEvent?.request?.headers?.cookie).toBeUndefined();
        expect(scrubbedEvent?.request?.headers?.authorization).toBeUndefined();
        expect(scrubbedEvent?.request?.headers?.referer).toBe('[email]');
        expect(scrubbedEvent?.breadcrumbs?.[0]?.message).toBe('POST /invitations/[email]');
        expect(scrubbedEvent?.breadcrumbs?.[0]?.data?.url).toBe('https://example.com/');
        expect(scrubbedEvent?.breadcrumbs?.[1]?.message).toBe('click on button');
        expect(scrubbedEvent?.breadcrumbs?.[1]?.data?.value).toBeUndefined();
        expect(scrubbedEvent?.breadcrumbs?.[1]?.data?.url).toBe('https://example.com/');
      }
    });

    it('uses 100% traces sample rate in development environment', () => {
      const options = buildSentryOptions('https://public@sentry.example.com/1', 'development');
      expect(options.tracesSampleRate).toBe(1.0);
    });

    it('ignores only the Safari DB_TIMEOUT auth internal error', () => {
      const options = buildSentryOptions('https://public@sentry.example.com/1', 'production');
      const ignoreErrors = (options.ignoreErrors ?? []).map((pattern) =>
        pattern instanceof RegExp ? pattern : new RegExp(pattern)
      );
      const matches = (message: string) => ignoreErrors.some((pattern) => pattern.test(message));

      expect(
        matches(
          'FirebaseError: Firebase: An internal AuthError has occurred: DB_TIMEOUT (auth/internal-error).'
        )
      ).toBe(true);
      expect(matches('FirebaseError: Firebase: Error (auth/internal-error).')).toBe(false);
    });
  });

  describe('free-plan quota discipline', () => {
    it('initializes only in production builds with a DSN', () => {
      expect(shouldInitSentry('https://public@sentry.example.com/1', true)).toBe(true);
      // Local dev with a DSN in .env.local must not send errors or spans.
      expect(shouldInitSentry('https://public@sentry.example.com/1', false)).toBe(false);
      expect(shouldInitSentry(undefined, true)).toBe(false);
      expect(shouldInitSentry('', true)).toBe(false);
    });

    it('skips spans for Google background traffic only', () => {
      expect(isNoisyRequest('https://www.google.com/recaptcha/api2/clr')).toBe(true);
      expect(
        isNoisyRequest('https://firestore.googleapis.com/google.firestore.v1.Firestore/Listen/channel')
      ).toBe(true);
      expect(isNoisyRequest('/api/contacts')).toBe(false);
      expect(isNoisyRequest('https://example.com/google.com')).toBe(false);
      expect(isNoisyRequest('https://notgoogle.com/')).toBe(false);
    });
  });
});
