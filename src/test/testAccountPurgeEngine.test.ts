import { describe, it, expect, vi } from 'vitest';

vi.mock('firebase-admin/firestore', () => ({ FieldValue: { delete: () => ({ __delete: true }) } }));

import {
  TestAccountPurgeEngine,
  purgePlanFingerprint,
  type PurgeAuth,
  type PurgeDb,
} from '../server/testAccountPurgeEngine';
import { REVIEWER_ACCOUNT_EMAIL, REVIEWER_ACCOUNT_UID } from '../lib/reviewerAccount';

const OWNER = 'owner@example.com';

// In-memory Firestore double: documents keyed by full path.
function createFakeDb(seed: Record<string, Record<string, any>>, failOn: string[] = []) {
  const docs = new Map(Object.entries(seed));
  const snap = (match: (path: string) => boolean) => ({
    docs: [...docs.entries()]
      .filter(([path]) => match(path))
      .map(([path, data]) => ({ id: path.split('/').pop()!, ref: { path }, data: () => data })),
  });
  const db: PurgeDb = {
    collection: (name) => ({
      get: async () => snap((p) => p.split('/').length === name.split('/').length + 1 && p.startsWith(`${name}/`)),
    }),
    collectionGroup: (id) => ({
      get: async () => snap((p) => { const s = p.split('/'); return s.length % 2 === 0 && s[s.length - 2] === id; }),
    }),
    doc: (path) => ({
      path,
      update: async (fields: Record<string, unknown>) => {
        if (failOn.includes(path)) throw new Error('boom');
        const data = docs.get(path) ?? {};
        for (const [key, value] of Object.entries(fields)) {
          const parts = key.split('.');
          if (parts.length === 1) {
            if ((value as { __delete?: boolean } | null)?.__delete) delete data[key];
            else data[key] = value;
            continue;
          }
          const map = data[parts[0]] as Record<string, unknown>;
          if ((value as { __delete?: boolean } | null)?.__delete) delete map[parts[1]];
          else map[parts[1]] = value;
        }
        docs.set(path, data);
      },
    }),
    recursiveDelete: async (ref: any) => {
      if (failOn.includes(ref.path)) throw new Error('boom');
      for (const p of [...docs.keys()]) if (p === ref.path || p.startsWith(`${ref.path}/`)) docs.delete(p);
    },
  };
  return { db, docs };
}

function createFakeAuth(users: { uid: string; email?: string; displayName?: string }[]) {
  const live = new Map(users.map((u) => [u.uid, u]));
  const auth: PurgeAuth = {
    listUsers: async () => ({ users: [...live.values()] }),
    deleteUsers: async (uids) => {
      uids.forEach((u) => live.delete(u));
      return { errors: [] };
    },
  };
  return { auth, live };
}

const user = (email: string, displayName: string) => ({ email, displayName, role: 'operator', approved: true });

function seed() {
  return {
    'users/me': user('cisa-admin@cisa.campus', 'cisa-admin'),
    'users/real': user('sarah@campus.edu', 'Sarah Lee'),
    [`users/${REVIEWER_ACCOUNT_UID}`]: user(REVIEWER_ACCOUNT_EMAIL, 'App Store Reviewer'),
    [`userPreferences/${REVIEWER_ACCOUNT_UID}`]: { theme: 'light' },
    'users/rev': user('reviewer@gmail.com', 'App Store Reviewer'),
    'users/rev/personalPrayers/p1': { text: 'x' },
    'users/rev/pushDevices/d1': { token: 't' },
    'users/real/personalPrayers/p2': { text: 'y' },
    'userPreferences/rev': { theme: 'dark' },
    'userPreferences/real': { theme: 'light' },
    'events/e1/rsvps/rev': { at: 1 },
    'events/e1/rsvps/real': { at: 1 },
    'invitations/reviewer2@gmail.com': { email: 'reviewer2@gmail.com' },
    'invitations/cisa-admin@cisa.campus': { email: 'cisa-admin@cisa.campus' },
    'invitations/bob@campus.edu': { email: 'bob@campus.edu' },
    'contacts/cReal': { name: 'Real', createdBy: 'real' },
    'contacts/cReal/interactions/i1': { userId: 'rev' },
    'contacts/cReal/interactions/i2': { userId: 'real' },
    'contacts/cReal/interactions/i3': { createdById: 'rev' },
    'contacts/cReal/comments/m1': { userId: 'rev' },
    'contacts/cReal/threads/t1': { from: 'rev' },
    'contacts/cTest': { name: 'Test', createdBy: 'rev' },
    'contacts/cTest/interactions/i4': { userId: 'real' },
    'chatRooms/rTest': { memberIds: ['rev', 'authOnly'] },
    'chatRooms/rTest/messages/x': { senderId: 'rev' },
    'chatRooms/rMixed': { memberIds: ['rev', 'real'], createdById: 'rev' },
    'chatRooms/rMixed/messages/a': { senderId: 'rev' },
    'chatRooms/rMixed/messages/b': { senderId: 'real' },
    'notifications/n1': { userId: 'rev' },
    'notifications/n2': { userId: 'real' },
    'activities/a1': { userId: 'rev' },
    'asks/k1': { from: 'rev', owner: 'real' },
    'asks/k2': { from: 'real', owner: 'real' },
    'prayerRequests/q1': { uid: 'rev' },
    'feedback/f1': { userId: 'rev' },
    'feedback/f1/replies/r1': { body: 'hi' },
    // Announcements: one a test account posted, one a real Full-timer posted
    // that a test account said Got it to, and one with only real Got its.
    'announcements/an-test': { authorId: 'rev', body: 'test post', gotIt: { rev: 't' } },
    'announcements/an-real': { authorId: 'real', body: 'real post', gotIt: { rev: 't', real2: 't' } },
    'announcements/an-real2': { authorId: 'real', body: 'another', gotIt: { real2: 't' } },
  };
}

const authUsers = [
  { uid: 'me', email: 'cisa-admin@cisa.campus' },
  { uid: 'real', email: 'sarah@campus.edu' },
  { uid: REVIEWER_ACCOUNT_UID, email: REVIEWER_ACCOUNT_EMAIL, displayName: 'App Store Reviewer' },
  { uid: 'rev', email: 'reviewer@gmail.com' },
  { uid: 'authOnly', email: 'cisa-ghost@gmail.com' },
  { uid: 'owner', email: OWNER, displayName: 'cisa-owner' },
];

describe('TestAccountPurgeEngine', () => {
  it('plans every trace of the test accounts and nothing of real people', async () => {
    const { db } = createFakeDb(seed());
    const { auth } = createFakeAuth(authUsers);
    const plan = await new TestAccountPurgeEngine({ db, auth, ownerEmail: OWNER }).scan('me');

    expect(plan.accounts).toEqual(['users/rev']);
    expect(plan.logins.sort()).toEqual(['authOnly', 'rev']);
    expect(plan.invitations).toEqual(['invitations/reviewer2@gmail.com']);
    expect(plan.personal.sort()).toEqual(['events/e1/rsvps/rev', 'userPreferences/rev']);
    expect(plan.interactions.sort()).toEqual(['contacts/cReal/interactions/i1', 'contacts/cReal/interactions/i3']);
    expect(plan.notes.sort()).toEqual(['contacts/cReal/comments/m1', 'contacts/cReal/threads/t1']);
    // The all-test room goes whole; in the mixed room only the test message goes.
    expect(plan.chats.sort()).toEqual(['chatRooms/rMixed/messages/a', 'chatRooms/rTest']);
    expect(plan.activity.sort()).toEqual(['activities/a1', 'notifications/n1']);
    expect(plan.asks.sort()).toEqual(['asks/k1', 'prayerRequests/q1']);
    expect(plan.feedback).toEqual(['feedback/f1']);
    expect(plan.contacts).toEqual(['contacts/cTest']);
    // A test account's post goes; a real post it said Got it to stays, minus its stamp.
    expect(plan.announcements).toEqual(['announcements/an-test']);
    expect(plan.announcementGotIt).toEqual(['announcements/an-real']);
    expect(plan.keptSelf).toEqual(['cisa-admin@cisa.campus']);
    expect(plan.accountLabels).toEqual(['reviewer@gmail.com']);
    // The store-review fixture is protected, even though it matches reviewer*.
    expect(plan.accounts).not.toContain(`users/${REVIEWER_ACCOUNT_UID}`);
    expect(plan.logins).not.toContain(REVIEWER_ACCOUNT_UID);
    expect(plan.personal).not.toContain(`userPreferences/${REVIEWER_ACCOUNT_UID}`);
  });

  it('never deletes the protected store-review account, even from an injected plan', async () => {
    const { db, docs } = createFakeDb(seed());
    const { auth, live } = createFakeAuth(authUsers);
    const engine = new TestAccountPurgeEngine({ db, auth, ownerEmail: OWNER });
    const plan = await engine.scan('me');
    plan.accounts.push(`users/${REVIEWER_ACCOUNT_UID}`);
    plan.logins.push(REVIEWER_ACCOUNT_UID);
    plan.personal.push(`userPreferences/${REVIEWER_ACCOUNT_UID}`);

    const res = await engine.purge(plan, { deleteTestContacts: false });

    expect(res.failed).toEqual([]);
    expect(docs.has(`users/${REVIEWER_ACCOUNT_UID}`)).toBe(true);
    expect(docs.has(`userPreferences/${REVIEWER_ACCOUNT_UID}`)).toBe(true);
    expect(live.has(REVIEWER_ACCOUNT_UID)).toBe(true);
  });

  it('fingerprints what a plan deletes, so a changed scan can be told apart (Nov 2026)', async () => {
    const { db, docs } = createFakeDb(seed());
    const { auth } = createFakeAuth(authUsers);
    const engine = new TestAccountPurgeEngine({ db, auth, ownerEmail: OWNER });
    const first = await engine.scan('me');
    const same = await engine.scan('me');
    expect(purgePlanFingerprint(same)).toBe(purgePlanFingerprint(first));

    // Order inside a group does not matter.
    const shuffled = { ...first, logins: [...first.logins].reverse() };
    expect(purgePlanFingerprint(shuffled)).toBe(purgePlanFingerprint(first));

    // A new test account after the preview changes it.
    docs.set('users/rev2', user('reviewer3@gmail.com', 'Reviewer Three'));
    const later = await engine.scan('me');
    expect(purgePlanFingerprint(later)).not.toBe(purgePlanFingerprint(first));
  });

  it('never deletes the account running the purge, even when it looks like a test account', async () => {
    const { db, docs } = createFakeDb(seed());
    const { auth, live } = createFakeAuth(authUsers);
    const engine = new TestAccountPurgeEngine({ db, auth, ownerEmail: OWNER });
    const res = await engine.purge(await engine.scan('me'), { deleteTestContacts: false });

    expect(res.failed).toEqual([]);
    expect(docs.has('users/me')).toBe(true);
    expect(docs.has('invitations/cisa-admin@cisa.campus')).toBe(true);
    expect(live.has('me')).toBe(true);
    expect(live.has('owner')).toBe(true);
  });

  it('removes the test traces, with what is nested under them, and keeps real data', async () => {
    const { db, docs } = createFakeDb(seed());
    const { auth, live } = createFakeAuth(authUsers);
    const engine = new TestAccountPurgeEngine({ db, auth, ownerEmail: OWNER });
    const res = await engine.purge(await engine.scan('me'), { deleteTestContacts: false });

    for (const gone of [
      'users/rev',
      'users/rev/personalPrayers/p1',
      'users/rev/pushDevices/d1',
      'chatRooms/rTest/messages/x',
      'feedback/f1/replies/r1',
      'announcements/an-test',
    ]) {
      expect(docs.has(gone), gone).toBe(false);
    }
    // A real Full-timer's post survives, with the deleted account's Got it gone.
    expect(docs.get('announcements/an-real')).toEqual({ authorId: 'real', body: 'real post', gotIt: { real2: 't' } });
    expect(docs.get('announcements/an-real2')).toEqual({ authorId: 'real', body: 'another', gotIt: { real2: 't' } });
    for (const kept of [
      'users/real/personalPrayers/p2',
      'userPreferences/real',
      'contacts/cReal/interactions/i2',
      'chatRooms/rMixed',
      'chatRooms/rMixed/messages/b',
      'asks/k2',
      'contacts/cTest',
    ]) {
      expect(docs.has(kept), kept).toBe(true);
    }
    expect([...live.keys()].sort()).toEqual(['me', 'owner', 'real', REVIEWER_ACCOUNT_UID].sort());
    // 16 docs (contacts not chosen) + 2 logins. The stripped Got it is an
    // update, not a document removed, so it is not counted here.
    expect(res.deletedCount).toBe(18);
  });

  it('deletes an opted-in contact with everything logged on it', async () => {
    const { db, docs } = createFakeDb(seed());
    const { auth } = createFakeAuth(authUsers);
    const engine = new TestAccountPurgeEngine({ db, auth, ownerEmail: OWNER });
    await engine.purge(await engine.scan('me'), { deleteTestContacts: true });

    expect(docs.has('contacts/cTest')).toBe(false);
    expect(docs.has('contacts/cTest/interactions/i4')).toBe(false);
  });

  it('keeps going past a target that fails and reports it', async () => {
    const { db, docs } = createFakeDb(seed(), ['notifications/n1']);
    const { auth, live } = createFakeAuth(authUsers);
    const engine = new TestAccountPurgeEngine({ db, auth, ownerEmail: OWNER });
    const res = await engine.purge(await engine.scan('me'), { deleteTestContacts: false });

    expect(res.failed).toEqual([{ target: 'notifications/n1', error: 'boom' }]);
    expect(docs.has('users/rev')).toBe(false);
    expect(live.has('rev')).toBe(false);
  });
});
