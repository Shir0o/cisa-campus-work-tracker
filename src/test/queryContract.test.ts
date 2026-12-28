/**
 * Query-contract harness (#1474).
 *
 * The rules unit suite (`firestore.rules.test.ts`) pins rule *shapes*. It does
 * not catch the escapes that mattered most since 8-17: a rules change landing
 * without its call sites, or a client feature running a query/write the rules
 * deny. In every case the rules suite passed, because the bug sits *between*
 * the rules and the client's real query.
 *
 * This harness runs the app's REAL builders — the pure helpers and the
 * `db`-parameterised `packages/core/src/data/*` functions (or their `src/lib`
 * mirrors) — against the rules emulator, seeded with approved `/users` docs, and
 * asserts the query/write is allowed for the roles that run it and denied or
 * empty for the roles that must not. Each test names the escape row of the e2e
 * coverage audit (#1460) it pens.
 *
 * Runs only with the Firestore emulator ($FIRESTORE_EMULATOR_HOST), like the
 * rules suite:
 *   firebase emulators:exec --config firebase.rules-tests.json \
 *     --only firestore,database --project demo-campus-hub \
 *     "npx vitest run src/test/queryContract.test.ts"
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  arrayRemove,
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  where,
  Timestamp,
  updateDoc,
  type Firestore,
} from 'firebase/firestore';

// The app's real builders. `src/lib/contactQueries` is the web mirror the
// board, Directory, My Day and every contact picker spread into their query.
import { contactVisibilityConstraints } from '../lib/contactQueries';
import { boardDocsQuery } from '../lib/data/board';
import {
  allInteractionsQuery,
  allPrayersQuery,
  allThreadsQuery,
  createReviewMeeting,
  deleteReviewMeeting,
  freezeReviewToBoard,
  moveContactCarer,
  reviewMeetingsQuery,
  reviewNotesQuery,
  saveReviewList,
  saveReviewMeeting,
  saveReviewNote,
  saveReviewSection,
  saveReviewSectionNotes,
  subscribeOpenTodos,
  subscribeReviewMeetings,
  type ReviewMeeting,
} from '../lib/data/semesterReview';
import type { TodoRow } from '../lib/semesterReviewSections';
import {
  contactReadConstraints,
  subscribeTouches,
  updateContact,
  updateContactTags,
} from '../../packages/core/src/data/contacts';
import { addThreadMessage, subscribeAllThreads } from '../../packages/core/src/data/threads';
import {
  subscribeToAskNotepad,
  saveToAskNotepad,
  setToAskAskedAt,
  deleteToAskOverride,
  setToAskRewording,
  replaceToAskDrafted,
  dismissToAskLine,
  postToAskLineUpdate,
} from '../../packages/core/src/data/toAsk';
import type { ToAskNotepad } from '../../packages/core/src/toAsk';
import { subscribeFullTimers, subscribeUsers, type FullTimerSummary } from '../../packages/core/src/data/users';
import { activitiesPageQuery, countActivities } from '../../packages/core/src/data/activities';
import { saveSeasonSettings } from '../../packages/core/src/data/seasons';
import { markGotIt, postAnnouncement, subscribeAnnouncements } from '../../packages/core/src/data/announcements';
import type { Announcement } from '../../packages/core/src/announcements';
import { subscribeReviewedStackIds } from '../../packages/core/src/data/inboxState';
import { setTeamPrayer } from '../../packages/core/src/data/prayers';
import { submitSignUp } from '../../packages/core/src/data/signup';
import { subscribeAssignedTasks } from '../../packages/core/src/data/todos';
import { buildQueue } from '../../packages/core/src/queue';
import { traineeWaitingItems } from '../../packages/core/src/inbox';
import { applyRoster } from '../../packages/core/src/walking';
import type { Contact, AppUser, Task } from '../../packages/core/src/types';
import type { Touch } from '../../packages/core/src/myday';
import type { ThreadMessageWithContact } from '../../packages/core/src/threads';
import { nullEmailContact, noOwnerContact } from './fixtures/contacts';

const ADMIN = 'admin1';
const ADMIN_FRESH = 'admin2';
const TRAINEE = 'manager1';
const OTHER_TRAINEE = 'manager2';
const PENDING = 'pending1';

const ISO = '2026-10-01T00:00:00.000Z';

const describeRules = process.env.FIRESTORE_EMULATOR_HOST ? describe : describe.skip;

/** First value or error from a subscription, then unsubscribe. */
function awaitSnapshot<T>(
  subscribe: (cb: (v: T) => void, onError: (e: unknown) => void) => () => void,
  accept: (v: T) => boolean = () => true,
  timeout = 5000,
): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  return new Promise((resolve) => {
    let settled = false;
    let unsub: () => void = () => {};
    const done = (r: { ok: true; value: T } | { ok: false; error: unknown }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsub();
      resolve(r);
    };
    const timer = setTimeout(() => done({ ok: false, error: new Error('timeout') }), timeout);
    unsub = subscribe(
      (v) => {
        // A fan-out reader (e.g. the scoped touches read) publishes an empty
        // list once before its per-contact docs land; wait for the real one.
        if (accept(v)) done({ ok: true, value: v });
      },
      (e) => done({ ok: false, error: e }),
    );
  });
}

const contact = (id: string, over: Record<string, unknown>): Contact =>
  ({ id, name: id, email: `${id}@example.com`, stage: 'Lead', ...over }) as Contact;

const thread = (over: Partial<ThreadMessageWithContact>): ThreadMessageWithContact => ({
  id: 't',
  contactId: 'c-mine',
  interactionId: null,
  from: ADMIN,
  fromName: 'Admin',
  kind: 'nudge',
  body: 'hello',
  at: ISO,
  ...over,
});

function seedUser(db: Firestore, uid: string, over: Record<string, unknown>): Promise<void> {
  return setDoc(doc(db, 'users', uid), {
    email: `${uid}@example.com`,
    displayName: uid,
    photoURL: null,
    role: 'manager',
    approved: true,
    createdAt: ISO,
    updatedAt: ISO,
    ...over,
  });
}

function seedDoc(db: Firestore, path: string, data: object): Promise<void> {
  return setDoc(doc(db, path), data);
}

describeRules('query contracts against the rules emulator (#1474)', () => {
  let env: RulesTestEnvironment;

  beforeAll(async () => {
    env = await initializeTestEnvironment({
      projectId: 'demo-campus-hub',
      firestore: {
        rules: fs.readFileSync('firestore.rules', 'utf8'),
        host: 'localhost',
        port: 8080,
      },
    });

    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore() as unknown as Firestore;
      // Approved roster. manager = trainee (scoped); admin sees every person;
      // pending is approved:false.
      await seedUser(db, ADMIN, { role: 'admin', approved: true });
      await seedUser(db, ADMIN_FRESH, { role: 'admin', approved: true });
      await seedUser(db, TRAINEE, { role: 'manager', approved: true });
      await seedUser(db, OTHER_TRAINEE, { role: 'manager', approved: true });
      await seedUser(db, PENDING, { role: 'manager', approved: false });

      // Contacts: one the trainee is tied to, one they are not.
      await seedDoc(db, 'contacts/c-mine', contact('c-mine', {
        createdBy: TRAINEE, visibleTo: [TRAINEE],
      }));
      await seedDoc(db, 'contacts/c-theirs', contact('c-theirs', {
        createdBy: OTHER_TRAINEE, visibleTo: [OTHER_TRAINEE],
      }));
      // Legacy-shape docs from the shared fixtures: no `owner` key (row 17),
      // null email (row 20).
      const { id: noOwnerId, ...noOwner } = noOwnerContact;
      await seedDoc(db, `contacts/${noOwnerId}`, { ...noOwner, visibleTo: [ADMIN] });
      const { id: nullEmailId, ...nullEmail } = nullEmailContact;
      await seedDoc(db, `contacts/${nullEmailId}`, { ...nullEmail, visibleTo: [ADMIN] });

      // The team's record behind Looking back (#1828): three moments, so the
      // record count and the newest page can be told apart.
      for (const [id, day] of [
        ['a-newest', '2026-10-03'],
        ['a-middle', '2026-10-02'],
        ['a-oldest', '2026-10-01'],
      ] as const) {
        await seedDoc(db, `activities/${id}`, {
          userId: ADMIN,
          userName: 'Admin',
          action: 'created a new contact',
          targetType: 'contact',
          targetId: 'c-mine',
          type: 'create',
          targetName: 'c-mine',
          description: '',
          createdAt: `${day}T00:00:00.000Z`,
        });
      }

      // A prayer the Community saints facts read this term (#2149).
      await seedDoc(db, 'prayers/p-recover', {
        contactId: 'c-mine',
        date: '2026-09-20',
        burden: 'Recover',
        status: 'pending',
        updatedAt: '2026-09-20T09:00:00.000Z',
      });

      // Subcollections behind c-mine / c-theirs for the touches + threads reads.
      await seedDoc(db, 'contacts/c-mine/interactions/i-mine', {
        userId: TRAINEE, userName: 'Trainee', content: 'called', dateTime: ISO, createdAt: ISO,
      });
      await seedDoc(db, 'contacts/c-theirs/interactions/i-theirs', {
        userId: OTHER_TRAINEE, userName: 'Other', content: 'secret', dateTime: ISO, createdAt: ISO,
      });
      await seedDoc(db, 'contacts/c-mine/comments/cm-mine', { text: 'a comment', createdAt: ISO });
      // A trainee's own thread message and a Full-timers-only (`scope: team`)
      // one on the same person — the row-5 leak.
      await seedDoc(db, 'contacts/c-mine/threads/t-nudge', {
        from: ADMIN, fromName: 'Admin', kind: 'nudge', body: 'a nudge', at: ISO, interactionId: null,
      });
      await seedDoc(db, 'contacts/c-mine/threads/t-team', {
        from: ADMIN, fromName: 'Admin', kind: 'comment', body: 'team only', at: ISO, scope: 'team',
      });
      // Row 21: a Full-timer wrote on the trainee's person just now, so the
      // trainee's reply can answer a message they are not tied to (#1604).
      await seedDoc(db, 'contacts/c-mine/threads/t-recent', {
        from: ADMIN, fromName: 'Admin', kind: 'nudge', body: 'can someone text them?',
        at: new Date().toISOString(), interactionId: null,
      });
      await seedDoc(db, 'contacts/c-theirs/threads/t-secret', {
        from: OTHER_TRAINEE, fromName: 'Other', kind: 'comment', body: 'secret', at: ISO,
      });

      // The Full-timer's private To ask notepad (#1649).
      await seedDoc(db, 'toAskNotes/admin1', {
        lines: [{ id: 'n1', text: 'Ask Jae about Sam', group: 'jae', createdAt: ISO }],
      });

      // The Full-timer's Reviewed stamps, read by the mobile Around widget.
      await seedDoc(db, 'inboxState/admin1', {
        completed: { 'att:contact:c-reviewed': new Date().toISOString() },
      });

      // An announcement a Full-timer posted for the whole team (§20).
      await seedDoc(db, 'announcements/ann-1', {
        body: 'Retreat moves to Saturday',
        authorId: ADMIN,
        authorName: 'Admin',
        createdAt: Timestamp.fromMillis(Date.parse(ISO)),
        gotIt: {},
      });

      // Coordination pages: Full-timer-only since §19 — a Trainee reads none.
      await seedDoc(db, 'board_docs/board-open', {
        date: ISO.slice(0, 10),
        title: 'Open page',
        md: '# Open',
        audience: 'everyone',
      });
      await seedDoc(db, 'board_docs/board-team', {
        date: ISO.slice(0, 10),
        title: 'Team page',
        md: '# Team',
        audience: 'team',
      });

      // The to-dos Coordination reads live (#2142): one still open, one done,
      // so the query's pending filter and the section's live list can be told
      // apart.
      await seedDoc(db, 'tasks/t-pending', {
        title: 'Book the room',
        status: 'pending',
        priority: 'medium',
        dueDate: null,
        createdAt: ISO,
      });
      await seedDoc(db, 'tasks/t-done', {
        title: 'Filed the newsletter',
        status: 'completed',
        priority: 'medium',
        dueDate: null,
        createdAt: ISO,
      });
      // Tasks behind My Day (#2320): one general, one about a visible contact
      // and one about a contact this Trainee cannot see, all assigned to them.
      await seedDoc(db, 'tasks/t-mine-general', {
        title: 'General', status: 'pending', priority: 'medium', assigneeId: TRAINEE, contactId: null,
      });
      await seedDoc(db, 'tasks/t-mine-visible', {
        title: 'Visible', status: 'pending', priority: 'medium', assigneeId: TRAINEE,
        contactId: 'c-mine', contactName: 'c-mine',
      });
      await seedDoc(db, 'tasks/t-mine-hidden', {
        title: 'Hidden', status: 'pending', priority: 'medium', assigneeId: TRAINEE,
        contactId: 'c-theirs', contactName: 'c-theirs',
      });
    });

    // buildQueue / traineeWaitingItems read the roster from the walking module.
    applyRoster([
      { uid: ADMIN, role: 'admin', approved: true },
      { uid: TRAINEE, role: 'manager', approved: true },
      { uid: OTHER_TRAINEE, role: 'manager', approved: true },
    ]);
  });

  afterAll(async () => {
    await env.cleanup();
  });

  // rules-unit-testing types its Firestore from its own bundled `firebase`
  // namespace; the app's builders use the root `firebase/firestore` type. They
  // are the same instance at runtime, so normalize the type at this boundary.
  const dbFor = (uid: string) =>
    env.authenticatedContext(uid).firestore() as unknown as Firestore;

  // ── Row 1: phone People touches (#1411 / #1412) ───────────────────────────
  // The phone People screen calls the real `subscribeTouches` with a scope. If
  // it omits the scope, the reader falls through to the collection-group feed
  // the rules deny a Trainee, and People loads nothing ("Couldn't get touches").
  it('row 1 — a Trainee’s scoped touches read succeeds and only carries their person', async () => {
    const db = dbFor(TRAINEE);
    const res = await awaitSnapshot<Touch[]>(
      (cb, onError) => subscribeTouches(db, cb, onError, { role: 'manager', staffId: TRAINEE }),
      (v) => v.length > 0,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.length).toBeGreaterThan(0);
    expect(res.value.every((t) => t.contactId === 'c-mine')).toBe(true); // negative: no c-theirs
  });

  it('row 1 — the unscoped touches feed (the pre-#1412 phone call) is denied to a Trainee', async () => {
    const res = await awaitSnapshot<Touch[]>((cb, onError) => subscribeTouches(dbFor(TRAINEE), cb, onError));
    expect(res.ok).toBe(false);
  });

  // ── Row 2: the scoped contacts list does not load for trainees (#1218) ────
  // #1036 tightened the rules; People's contacts query had to carry the scope,
  // or the page is permission-denied. The real web builder is
  // `contactVisibilityConstraints`, which `Directory` spreads into its query.
  it('row 2 — People’s scoped contacts query returns the tied person and excludes the untied one', async () => {
    const db = dbFor(TRAINEE);
    const q = query(collection(db, 'contacts'), ...contactVisibilityConstraints('manager', TRAINEE));
    const snap = await getDocs(q);
    const ids = snap.docs.map((d) => d.id);
    expect(ids).toContain('c-mine');
    expect(ids).not.toContain('c-theirs'); // negative
  });

  it('row 2 — the same query without the scope (the pre-#1224 page) is denied', async () => {
    await assertFails(getDocs(query(collection(dbFor(TRAINEE), 'contacts'))));
  });

  // Rows 3 and 4 (the Questions for the team feed, #564 and #603) are retired:
  // the feature is cut (cut-or-keep §5), its builders are gone and the `asks`
  // collection is closed (src/test/firestore.rules.test.ts).

  // ── Row 5: Full-timers-only posts leaked onto the trainee phone home (#951)
  // `buildQueue` and `traineeWaitingItems` must drop `scope: "team"` messages.
  it('row 5 — buildQueue never turns a team-scope message into a card', () => {
    const mine = contact('c-mine', { createdBy: TRAINEE, visibleTo: [TRAINEE], lastSeen: ISO });
    const queue = buildQueue({
      uid: TRAINEE,
      fullTimers: [ADMIN],
      contacts: [mine],
      tasks: [],
      threads: [
        thread({ id: 't-team', contactId: 'c-mine', scope: 'team', kind: 'comment' }),
        thread({ id: 't-nudge', contactId: 'c-mine', kind: 'nudge' }),
      ],
      interactions: [],
      prayers: [],
      isRead: () => false,
      handled: {},
      later: {},
    });
    expect(queue.some((c) => c.msg?.id === 't-team')).toBe(false); // negative
    expect(queue.some((c) => c.msg?.id === 't-nudge')).toBe(true);
  });

  it('row 5 — traineeWaitingItems drops team-scope nudges', () => {
    const items = traineeWaitingItems(TRAINEE, [
      thread({ id: 'w-team', contactId: 'c-mine', scope: 'team', kind: 'nudge' }),
      thread({ id: 'w-nudge', contactId: 'c-mine', kind: 'nudge' }),
    ]);
    expect(items.map((i) => i.id)).not.toContain('thread:w-team'); // negative
    expect(items.map((i) => i.id)).toContain('thread:w-nudge');
  });

  // ── Row 6: phone home showed people not in the trainee's care (#1087) ─────
  // `traineeWaitingItems` takes the caller's allowed contact ids (the trainee's
  // own people) and must drop a message about anyone else.
  it('row 6 — traineeWaitingItems stays inside the trainee’s own people', () => {
    const items = traineeWaitingItems(
      TRAINEE,
      [
        thread({ id: 'w-in', contactId: 'c-mine', kind: 'nudge' }),
        thread({ id: 'w-out', contactId: 'c-theirs', kind: 'nudge' }),
      ],
      new Set(['c-mine']),
    );
    expect(items.map((i) => i.id)).toContain('thread:w-in');
    expect(items.map((i) => i.id)).not.toContain('thread:w-out'); // negative
  });

  // ── Row 7: "See as their view" scoping (#559 / #679) ─────────────────────
  // The Directory / attention feed must scope by the EFFECTIVE uid (the
  // persona), not the owner's own uid, or it shows people the trainee can't see.
  it('row 7 — the scoped Directory query applies to the impersonated trainee’s uid', async () => {
    const db = dbFor(ADMIN);
    const q = query(collection(db, 'contacts'), ...contactVisibilityConstraints('manager', TRAINEE));
    const snap = await getDocs(q);
    const ids = snap.docs.map((d) => d.id);
    expect(ids).toContain('c-mine');
    expect(ids).not.toContain('c-theirs'); // negative
  });

  // ── Row 11: public sign-ups invisible to Full-timers (#1071) ─────────────
  // The real public writer stamps no ties; a Full-timer's unscoped read still
  // returns the lead, a Trainee's scoped read does not.
  it('row 11 — a public sign-up is readable by a Full-timer and not by a Trainee', async () => {
    const form = {
      name: 'Public Lead', gender: 'F', year: 'Freshman', major: 'Biology',
      phone: '555', email: 'lead@example.com', spiritualBackground: '',
      interests: [], prayerRequest: '', notes: '',
    };
    const newId = await submitSignUp(env.unauthenticatedContext().firestore() as unknown as Firestore, form, []);

    const adminSnap = await getDocs(query(collection(dbFor(ADMIN), 'contacts')));
    expect(adminSnap.docs.map((d) => d.id)).toContain(newId);

    const traineeSnap = await getDocs(query(
      collection(dbFor(TRAINEE), 'contacts'),
      ...contactReadConstraints({ role: 'manager', staffId: TRAINEE }),
    ));
    expect(traineeSnap.docs.map((d) => d.id)).not.toContain(newId); // negative
  });

  // ── Row 12: the roster listener emptied on one denial (#1163) ────────────
  // The roster's queries must be allowed for the roles that run them, so the
  // listener never has to swallow a permission-denied.
  it('row 12 — the Full-timer roster query is allowed for a Trainee and an Admin', async () => {
    const asTrainee = await awaitSnapshot<FullTimerSummary[]>((cb, onError) => subscribeFullTimers(dbFor(TRAINEE), cb, onError));
    expect(asTrainee.ok).toBe(true);
    if (asTrainee.ok) expect(asTrainee.value.map((u) => u.uid)).toContain(ADMIN);

    const asAdmin = await awaitSnapshot<AppUser[]>((cb, onError) => subscribeUsers(dbFor(ADMIN), cb, onError));
    expect(asAdmin.ok).toBe(true);
  });

  it('row 12 — an unapproved user is denied the roster', async () => {
    const res = await awaitSnapshot<AppUser[]>((cb, onError) => subscribeUsers(dbFor(PENDING), cb, onError));
    expect(res.ok).toBe(false);
  });

  // ── Row 17: owner transfer threw on legacy no-owner docs (#802) ──────────
  // The real edit builder must still save a doc that predates the retired
  // `owner` field. A revert that makes the rules require `owner` goes red here.
  it('row 17 — updateContact saves a legacy no-owner contact', async () => {
    await expect(updateContact(dbFor(ADMIN), noOwnerContact.id, {
      name: noOwnerContact.name, initials: noOwnerContact.initials, email: noOwnerContact.email ?? '',
      phone: noOwnerContact.phone, stage: noOwnerContact.stage, tags: [],
      notes: 'followed up', spiritualBackground: '',
    }, { uid: ADMIN, name: 'Admin' })).resolves.toBeUndefined();
  });

  // ── Row 18: turning on the BFA intake flag was denied (#1111) ────────────
  it('row 18 — a manager can write the BFA season flag (real saveSeasonSettings)', async () => {
    await expect(saveSeasonSettings(dbFor(TRAINEE), { bfa: true })).resolves.toBeUndefined();
    await expect(saveSeasonSettings(dbFor(TRAINEE), { bfa: false })).resolves.toBeUndefined();
  });

  it('row 18 — an unapproved account may not write the season flag', async () => {
    await assertFails(saveSeasonSettings(dbFor(PENDING), { bfa: true }));
  });

  // ── Row 19: Add to story refused for everyone (#1328) ────────────────────
  // The client writes `storyMessageIds` as arrayUnion/arrayRemove
  // (ContactDetailsModal.toggleStoryMessage). Pin that exact shape: a tied
  // Trainee may add and remove, an untied one may not.
  it('row 19 — a tied Trainee can add a message to the story and take it back', async () => {
    const ref = doc(dbFor(TRAINEE), 'contacts', 'c-mine');
    await expect(updateDoc(ref, { storyMessageIds: arrayUnion('m1') })).resolves.toBeUndefined();
    await expect(updateDoc(ref, { storyMessageIds: arrayRemove('m1') })).resolves.toBeUndefined();
  });

  it('row 19 — a Trainee who cannot see the person is refused', async () => {
    await assertFails(updateDoc(doc(dbFor(TRAINEE), 'contacts', 'c-theirs'), { storyMessageIds: arrayUnion('m1') }));
  });

  // ── Row 20: updating a contact with no email was denied (#1251) ──────────
  // A tags-only edit leaves the stored `email: null` unchanged, which the old
  // rule rejected because it required a string email.
  it('row 20 — updateContactTags saves a legacy null-email contact', async () => {
    await expect(updateContactTags(dbFor(ADMIN), nullEmailContact.id, ['Fall 2026'], {
      uid: ADMIN, name: 'Admin',
    })).resolves.toBeUndefined();
  });

  // ── Row 21: a reply notifies nobody without an @mention (§28) ────────────
  // addThreadMessage still reads the stream's last 14 days to close an open
  // @mention a reply answers. A denial there leaves the ask open, never sends
  // a bell entry; only a picked @mention does.
  it('row 21 — a Trainee’s reply to the Full-timer who asked writes and notifies nobody', async () => {
    const onNotify = vi.fn();
    await expect(
      addThreadMessage(
        dbFor(TRAINEE),
        'c-mine',
        { parentId: 't-recent', from: TRAINEE, fromName: 'Trainee', kind: 'comment', body: 'I texted them.' },
        { contactName: 'Mine' },
        onNotify,
      ),
    ).resolves.toBeUndefined();
    expect(onNotify).not.toHaveBeenCalled();
  });

  // ── Rows 3/5 (db side): the collection-group thread feed ─────────────────
  // `subscribeAllThreads` is the Full-timer inbox read. The rules deny it to a
  // Trainee (their read is the nested per-contact one) and allow it to a
  // Full-timer.
  it('rows 3/5 — subscribeAllThreads is denied to a Trainee and allowed to a Full-timer', async () => {
    const trainee = await awaitSnapshot<ThreadMessageWithContact[]>((cb, onError) => subscribeAllThreads(dbFor(TRAINEE), cb, onError));
    expect(trainee.ok).toBe(false); // negative

    const admin = await awaitSnapshot<ThreadMessageWithContact[]>((cb, onError) => subscribeAllThreads(dbFor(ADMIN), cb, onError));
    expect(admin.ok).toBe(true);
    if (admin.ok) expect(admin.value.length).toBeGreaterThan(0);
  });

  // ── Row 22: the To ask notepad is private to its owning Full-timer (#1649) ─
  // The page, My Day pointer card and the contact overflow all run these exact
  // builders. If the write shape drifts from the rule, an empty-looking page
  // would silently reject the Full-timer's own ticks.
  it('row 22 — the owning Full-timer reads and writes their notepad', async () => {
    const read = await awaitSnapshot<ToAskNotepad>((cb, onError) =>
      subscribeToAskNotepad(dbFor(ADMIN), ADMIN, cb, onError),
    );
    expect(read.ok).toBe(true);
    await expect(saveToAskNotepad(dbFor(ADMIN), ADMIN, { lines: [] })).resolves.toBeUndefined();
  });

  it('row 22 — a Trainee and another Full-timer are denied the notepad (negative)', async () => {
    const trainee = await awaitSnapshot<ToAskNotepad>((cb, onError) =>
      subscribeToAskNotepad(dbFor(TRAINEE), ADMIN, cb, onError),
    );
    expect(trainee.ok).toBe(false);
    await expect(saveToAskNotepad(dbFor(TRAINEE), ADMIN, { lines: [] })).rejects.toBeTruthy();
  });

  // The mobile Around the team widget reads the Full-timer's own Reviewed
  // stamps (`inboxState/{uid}`) with this builder; rules: owner only.
  it('inboxState — a Full-timer reads their own Reviewed stamps', async () => {
    const res = await awaitSnapshot<Set<string>>((cb, onError) =>
      subscribeReviewedStackIds(dbFor(ADMIN), ADMIN, cb, onError),
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect([...res.value]).toEqual(['att:contact:c-reviewed']);
  });

  it('inboxState — another Full-timer, a Trainee and an unapproved user are denied (negative)', async () => {
    for (const uid of [ADMIN_FRESH, TRAINEE, PENDING]) {
      const res = await awaitSnapshot<Set<string>>((cb, onError) =>
        subscribeReviewedStackIds(dbFor(uid), ADMIN, cb, onError),
      );
      expect(res.ok, uid).toBe(false);
    }
  });

  // Row 22b: a merge write never removes a nested key, so Undo Asked and the
  // drafted write-back used to leave stale keys behind (#1649). Signal keys
  // contain `|`, so the targeted writes must address them by FieldPath.
  it('row 22 — the owner can set then clear a drafted line’s askedAt, and it is gone', async () => {
    const db = dbFor(ADMIN);
    const key = 'ask|c-mine|m1';
    const ref = doc(db, 'toAskNotes', ADMIN);
    await setToAskAskedAt(db, ADMIN, key, ISO);
    await setToAskRewording(db, ADMIN, 'notReached|c-mine', 'Did they reply?');
    expect((await getDoc(ref)).data()?.overrides?.[key]).toEqual({ askedAt: ISO });

    await setToAskAskedAt(db, ADMIN, key, null);
    expect((await getDoc(ref)).data()?.overrides?.[key]).toEqual({});
    await deleteToAskOverride(db, ADMIN, key);
    const overrides = (await getDoc(ref)).data()?.overrides ?? {};
    expect(key in overrides).toBe(false);
    expect(overrides['notReached|c-mine']).toEqual({ text: 'Did they reply?' });

    await replaceToAskDrafted(db, ADMIN, { [key]: { at: ISO }, 'notReached|c-mine': { at: ISO } });
    await replaceToAskDrafted(db, ADMIN, { 'notReached|c-mine': { at: ISO } });
    expect((await getDoc(ref)).data()?.drafted).toEqual({ 'notReached|c-mine': { at: ISO } });
  });

  it('row 22 — the targeted writes work before the notepad doc exists', async () => {
    const db = dbFor(ADMIN_FRESH);
    await setToAskAskedAt(db, ADMIN_FRESH, 'notReached|c-mine', ISO);
    await replaceToAskDrafted(db, ADMIN_FRESH, { 'notReached|c-mine': { at: ISO } });
    const data = (await getDoc(doc(db, 'toAskNotes', ADMIN_FRESH))).data();
    expect(data?.overrides?.['notReached|c-mine']).toEqual({ askedAt: ISO });
    expect(data?.drafted).toEqual({ 'notReached|c-mine': { at: ISO } });
  });

  it('row 22 — a Trainee and another Full-timer are denied the targeted writes (negative)', async () => {
    for (const uid of [TRAINEE, ADMIN_FRESH]) {
      const db = dbFor(uid);
      await expect(setToAskAskedAt(db, ADMIN, 'notReached|c-mine', ISO)).rejects.toBeTruthy();
      await expect(setToAskAskedAt(db, ADMIN, 'notReached|c-mine', null)).rejects.toBeTruthy();
      await expect(deleteToAskOverride(db, ADMIN, 'notReached|c-mine')).rejects.toBeTruthy();
      await expect(setToAskRewording(db, ADMIN, 'notReached|c-mine', 'x')).rejects.toBeTruthy();
      await expect(replaceToAskDrafted(db, ADMIN, {})).rejects.toBeTruthy();
    }
  });

  // Dismiss and Post an update: a drafted line's stamps are field-path writes
  // (Bring back must remove one), a hand-written line's live in `lines`.
  it('row 22 — the owner can dismiss, bring back and post updates on either kind of line', async () => {
    const db = dbFor(ADMIN_FRESH);
    const key = 'question|c-mine|q1';
    const ref = doc(db, 'toAskNotes', ADMIN_FRESH);
    const update = { id: 'u1', text: 'Coming Friday', at: ISO, dest: 'thread' as const };

    await dismissToAskLine(db, ADMIN_FRESH, {}, key, ISO);
    await postToAskLineUpdate(db, ADMIN_FRESH, {}, key, update, { askedAt: ISO });
    expect((await getDoc(ref)).data()?.overrides?.[key]).toEqual({ dismissedAt: ISO, askedAt: ISO, updates: [update] });
    await dismissToAskLine(db, ADMIN_FRESH, {}, key, null);
    expect((await getDoc(ref)).data()?.overrides?.[key]).toEqual({ askedAt: ISO, updates: [update] });

    const notepad: ToAskNotepad = { lines: [{ id: 'n1', text: 'Who drives?', group: 'jae', createdAt: ISO }] };
    await saveToAskNotepad(db, ADMIN_FRESH, notepad);
    await postToAskLineUpdate(db, ADMIN_FRESH, notepad, 'note:n1', { ...update, dest: 'line' });
    const withUpdate = (await getDoc(ref)).data() as ToAskNotepad;
    await dismissToAskLine(db, ADMIN_FRESH, withUpdate, 'note:n1', ISO);
    expect((await getDoc(ref)).data()?.lines).toEqual([
      { ...notepad.lines![0], updates: [{ ...update, dest: 'line' }], dismissedAt: ISO },
    ]);
  });

  it('row 22 — a Trainee and another Full-timer cannot dismiss or post updates (negative)', async () => {
    for (const uid of [TRAINEE, ADMIN_FRESH]) {
      const db = dbFor(uid);
      const update = { id: 'u1', text: 'x', at: ISO, dest: 'line' as const };
      await expect(dismissToAskLine(db, ADMIN, {}, 'notReached|c-mine', ISO)).rejects.toBeTruthy();
      await expect(postToAskLineUpdate(db, ADMIN, {}, 'notReached|c-mine', update)).rejects.toBeTruthy();
    }
  });

  // ── Announcements (cut-or-keep §20) ────────────────────────────────────────
  // The card on every home reads the newest announcements; a Full-timer posts
  // one and writes a bell entry per person; anyone approved says Got it for
  // themselves. The app's real builders, run for each role.
  it('row 23 — every approved Full-timer and Trainee reads the announcements; an unapproved user cannot', async () => {
    for (const uid of [ADMIN, ADMIN_FRESH, TRAINEE, OTHER_TRAINEE]) {
      const res = await awaitSnapshot<Announcement[]>((cb, onError) => subscribeAnnouncements(dbFor(uid), cb, onError));
      expect(res.ok, uid).toBe(true);
      if (res.ok) expect(res.value.map((a) => a.id)).toContain('ann-1');
    }
    const denied = await awaitSnapshot<Announcement[]>((cb, onError) => subscribeAnnouncements(dbFor(PENDING), cb, onError));
    expect(denied.ok).toBe(false);
  });

  it('row 23 — a Full-timer posts, and a Trainee and an unapproved user cannot', async () => {
    const notified: string[] = [];
    const id = await postAnnouncement(dbFor(ADMIN), { uid: ADMIN, name: 'Admin' }, 'New time', [TRAINEE, OTHER_TRAINEE], (n) => {
      notified.push(n.userId);
    });
    expect(id).toBeTruthy();
    expect(notified).toEqual([TRAINEE, OTHER_TRAINEE]);

    for (const uid of [TRAINEE, PENDING]) {
      const onNotify = vi.fn();
      await expect(postAnnouncement(dbFor(uid), { uid, name: 'X' }, 'Nope', [ADMIN], onNotify)).rejects.toBeTruthy();
      // A refused post writes no bell entry.
      expect(onNotify).not.toHaveBeenCalled();
    }
  });

  it('row 23 — each person says Got it for themselves only, and the poster sees it', async () => {
    await expect(markGotIt(dbFor(TRAINEE), 'ann-1', TRAINEE)).resolves.toBeUndefined();
    await expect(markGotIt(dbFor(ADMIN_FRESH), 'ann-1', ADMIN_FRESH)).resolves.toBeUndefined();
    // Negative: another person's name, a second Got it, and an unapproved user.
    await expect(markGotIt(dbFor(OTHER_TRAINEE), 'ann-1', TRAINEE)).rejects.toBeTruthy();
    await expect(markGotIt(dbFor(TRAINEE), 'ann-1', TRAINEE)).rejects.toBeTruthy();
    await expect(markGotIt(dbFor(PENDING), 'ann-1', PENDING)).rejects.toBeTruthy();

    const seen = await awaitSnapshot<Announcement[]>(
      (cb, onError) => subscribeAnnouncements(dbFor(ADMIN), cb, onError),
      (list) => Object.keys(list.find((a) => a.id === 'ann-1')?.gotIt ?? {}).length === 2,
    );
    expect(seen.ok).toBe(true);
    if (seen.ok) {
      expect(Object.keys(seen.value.find((a) => a.id === 'ann-1')!.gotIt).sort()).toEqual([ADMIN_FRESH, TRAINEE]);
    }
  });

  // ── #1828: Looking back counts the record, not the loaded page ─────────────
  // The header's "moments" is one aggregate over the whole record, and the
  // stream grows by pages of the same ordered read. Both are the team-wide
  // read the rules grant to the roles that see every person; a Trainee's
  // activity read stays pinned to a person's own history (Contact Detail), so
  // the collection-wide count must stay denied to them.
  it('row 24 — a Full-timer counts the whole record and pages it newest-first (#1828)', async () => {
    const db = dbFor(ADMIN);
    const total = await assertSucceeds(countActivities(db));
    expect(total).toBe(3);

    const page = await assertSucceeds(getDocs(activitiesPageQuery(db, 2)));
    expect(page.docs.map((d) => d.id)).toEqual(['a-newest', 'a-middle']);
  });

  it('row 24 — a Full-timer counts the whole record, and a Trainee may not (#1828)', async () => {
    for (const uid of [ADMIN, ADMIN_FRESH]) {
      const total = await assertSucceeds(countActivities(dbFor(uid)));
      expect(total).toBe(3);
    }

    // Negative: a Trainee's activity read stays pinned to a person's own
    // history, so neither the count nor the team-wide page is theirs.
    await assertFails(countActivities(dbFor(TRAINEE)));
    await assertFails(getDocs(activitiesPageQuery(dbFor(TRAINEE), 2)));
  });

  // ── Section 19: Trainee read access is cut ─────────────────────────────────
  // The pages list reads every page newest-first. The route is admin-only and
  // the rules now match: a Full-timer's list resolves, a Trainee's does not.
  it('board pages — a Full-timer reads every page, a Trainee reads none (§19)', async () => {
    for (const uid of [ADMIN, ADMIN_FRESH]) {
      const snap = await assertSucceeds(getDocs(boardDocsQuery(dbFor(uid))));
      expect(snap.docs.map((d) => d.id)).toEqual(['board-team', 'board-open']);
    }
    await assertFails(getDocs(boardDocsQuery(dbFor(TRAINEE))));
  });

  // ── Semester review (Full-timers only) ──
  // The page reads the whole interaction log, keeps a note per student per
  // term, and freezes into a Board page. A Full-timer may do all three; a
  // Trainee may do none.
  it('semester review — a Full-timer reads the log, saves a note and freezes a page', async () => {
    const db = dbFor(ADMIN);
    await assertSucceeds(getDocs(allInteractionsQuery(db)));
    // The Trainees section's To ask counts read the Thread across every person
    // (#2145); a Trainee may not list it.
    const threads = await assertSucceeds(getDocs(allThreadsQuery(db)));
    expect(threads.docs.map((d) => d.id)).toContain('t-nudge');
    // The Community saints facts read the prayers the team carries (#2149):
    // the same approved-user list the Prayer page makes.
    const prayers = await assertSucceeds(getDocs(allPrayersQuery(db)));
    expect(prayers.docs.map((d) => d.id)).toContain('p-recover');
    await expect(
      saveReviewNote(db, 'fall-2026', 'c-mine', { burden: 'Read John', howItWent: '' }, { uid: ADMIN, name: 'Admin' }),
    ).resolves.toBeUndefined();
    const notes = await assertSucceeds(getDocs(reviewNotesQuery(db, 'fall-2026')));
    expect(notes.docs.map((d) => d.id)).toContain('c-mine');
    const pageId = await freezeReviewToBoard(db, { date: '2026-12-07', title: "Semester review: Fall '26", md: '# Review\n' }, { uid: ADMIN, name: 'Admin' });
    expect((await getDoc(doc(db, 'board_docs', pageId))).data()?.audience).toBe('team');
  });

  it('semester review — a Trainee reads no log or note and saves nothing (negative)', async () => {
    const db = dbFor(TRAINEE);
    await assertFails(getDocs(allInteractionsQuery(db)));
    await assertFails(getDocs(allThreadsQuery(db)));
    await assertFails(getDocs(reviewNotesQuery(db, 'fall-2026')));
    await assertFails(saveReviewNote(db, 'fall-2026', 'c-mine', { burden: 'x', howItWent: '' }, { uid: TRAINEE, name: 'Tr' }));
    await assertFails(saveReviewList(db, 'fall-2026', { added: ['c-mine'], removed: [], ypAdded: [] }, { uid: TRAINEE, name: 'Tr' }));
  });

  it('semester review — a Full-timer keeps the list and team notes', async () => {
    const db = dbFor(ADMIN);
    const by = { uid: ADMIN, name: 'Admin' };
    await expect(saveReviewList(db, 'fall-2026', { added: ['c-mine'], removed: ['c-other'], ypAdded: ['c-mine'], steady: ['c-mine'] }, by)).resolves.toBeUndefined();
    await expect(
      saveReviewNote(db, 'fall-2026', 'c-mine', { burden: 'b', howItWent: 'h', teamNotes: 'said together', notes: 'needs a ride' }, by),
    ).resolves.toBeUndefined();
    const saved = await getDocs(reviewNotesQuery(db, 'fall-2026'));
    expect(saved.docs.find((d) => d.id === 'c-mine')?.data().notes).toBe('needs a ride');
  });

  it("semester review — the live editor saves a section's notes and keeps its pins", async () => {
    const db = dbFor(ADMIN);
    const by = { uid: ADMIN, name: 'Admin' };
    await expect(
      saveReviewSection(db, 'fall-2026', 'campus', { notes: '## Campus', pins: ['change:campus:Bible Study'] }, by),
    ).resolves.toBeUndefined();
    await expect(saveReviewSectionNotes(db, 'fall-2026', 'campus', '## Campus\n\nTyped live', by)).resolves.toBeUndefined();
    const saved = (await getDoc(doc(db, 'semester_reviews', 'fall-2026', 'sections', 'campus'))).data();
    expect(saved).toMatchObject({ notes: '## Campus\n\nTyped live', pins: ['change:campus:Bible Study'] });
    await assertFails(saveReviewSectionNotes(dbFor(TRAINEE), 'fall-2026', 'campus', 'x', { uid: TRAINEE, name: 'Tr' }));
  });

  it('semester review — a Full-timer adds, lists, edits and deletes meeting notes, oldest first', async () => {
    const db = dbFor(ADMIN);
    const by = { uid: ADMIN, name: 'Admin' };
    const later = await createReviewMeeting(db, 'fall-2026', { title: 'Team Review Dec 8, 2026 Tue AM', date: '2026-12-08' }, by);
    const earlier = await createReviewMeeting(db, 'fall-2026', { title: 'Kickoff', date: '2026-09-02' }, by);
    await expect(
      saveReviewMeeting(db, 'fall-2026', later, { notes: '## Gemini\n- Keep Tuesdays', sourceUrl: 'https://docs.google.com/document/d/abc' }, by),
    ).resolves.toBeUndefined();
    await expect(saveReviewMeeting(db, 'fall-2026', later, { sourceUrl: '' }, by)).resolves.toBeUndefined();

    const res = await awaitSnapshot<ReviewMeeting[]>(
      (cb, onError) => subscribeReviewMeetings(db, 'fall-2026', cb, onError),
      (meetings) => meetings.length >= 2,
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.map((m) => m.id)).toEqual([earlier, later]);
      expect(res.value[1]).toMatchObject({ title: 'Team Review Dec 8, 2026 Tue AM', notes: '## Gemini\n- Keep Tuesdays', sourceUrl: '' });
    }
    // Another term's meetings are another list.
    const other = await getDocs(reviewMeetingsQuery(db, 'spring-2027'));
    expect(other.empty).toBe(true);

    await assertSucceeds(deleteReviewMeeting(db, 'fall-2026', earlier));
    const left = await getDocs(reviewMeetingsQuery(db, 'fall-2026'));
    expect(left.docs.map((d) => d.id)).toEqual([later]);
  });

  it('semester review — a Trainee lists no meeting notes and writes none (negative)', async () => {
    const trainee = dbFor(TRAINEE);
    await assertFails(getDocs(reviewMeetingsQuery(trainee, 'fall-2025')));
    const res = await awaitSnapshot<ReviewMeeting[]>((cb, onError) => subscribeReviewMeetings(trainee, 'fall-2025', cb, onError));
    expect(res.ok).toBe(false);
    await assertFails(createReviewMeeting(trainee, 'fall-2025', { title: 'Mine', date: '2026-12-08' }, { uid: TRAINEE, name: 'Tr' }));
    const admin = dbFor(ADMIN);
    const id = await createReviewMeeting(admin, 'fall-2025', { title: 'Theirs', date: '2026-12-09' }, { uid: ADMIN, name: 'Admin' });
    await assertFails(saveReviewMeeting(trainee, 'fall-2025', id, { notes: 'x' }, { uid: TRAINEE, name: 'Tr' }));
    await assertFails(deleteReviewMeeting(trainee, 'fall-2025', id));
  });

  it('semester review — Coordination reads the open to-dos live, pending only (#2142)', async () => {
    const res = await awaitSnapshot<TodoRow[]>((cb, onError) => subscribeOpenTodos(dbFor(ADMIN), cb, onError));
    expect(res.ok).toBe(true);
    if (res.ok) {
      const ids = res.value.map((todo) => todo.id);
      expect(ids).toContain('t-pending');
      expect(ids).not.toContain('t-done'); // negative: a completed to-do is gone
    }
    // Negative: an unapproved member reads no tasks, so the review's list is
    // never theirs to load.
    const denied = await awaitSnapshot<TodoRow[]>((cb, onError) => subscribeOpenTodos(dbFor(PENDING), cb, onError));
    expect(denied.ok).toBe(false);
  });

  it('tasks — a Trainee My Day reads only general + visible-contact tasks (#2320)', async () => {
    const hasBoth = (tasks: Task[]) =>
      tasks.some((t) => t.id === 't-mine-general') && tasks.some((t) => t.id === 't-mine-visible');
    const res = await awaitSnapshot<Task[]>(
      (cb, onError) => subscribeAssignedTasks(dbFor(TRAINEE), TRAINEE, 'manager', cb, onError),
      hasBoth,
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      const ids = res.value.map((t) => t.id);
      expect(ids).toContain('t-mine-general');
      expect(ids).toContain('t-mine-visible');
      expect(ids).not.toContain('t-mine-hidden'); // negative
    }
    // The unscoped pre-#2320 query is denied.
    await assertFails(getDocs(query(collection(dbFor(TRAINEE), 'tasks'), where('assigneeId', '==', TRAINEE))));
    // Full-timers still read the whole assigned slice.
    const admin = await awaitSnapshot<Task[]>(
      (cb, onError) => subscribeAssignedTasks(dbFor(ADMIN), TRAINEE, 'admin', cb, onError),
      (tasks) => tasks.length >= 3,
    );
    expect(admin.ok).toBe(true);
    if (admin.ok) {
      const ids = admin.value.map((t) => t.id);
      expect(ids).toEqual(expect.arrayContaining(['t-mine-general', 't-mine-visible', 't-mine-hidden']));
    }
  });

  it('semester review — a Full-timer moves a student to another Full-timer', async () => {
    const db = dbFor(ADMIN);
    const before = await getDoc(doc(db, 'contacts', 'c-mine'));
    const student = { id: 'c-mine', ...before.data() } as Contact;
    await assertSucceeds(
      moveContactCarer(db, student, ADMIN_FRESH, new Set([ADMIN, ADMIN_FRESH]), { uid: ADMIN, name: 'Admin' }),
    );
    const after = await getDoc(doc(db, 'contacts', 'c-mine'));
    expect(after.data()?.carers).toContain(ADMIN_FRESH);

    await assertFails(
      moveContactCarer(dbFor(TRAINEE), { id: 'c-mine', ...after.data() } as Contact, ADMIN, new Set([ADMIN, ADMIN_FRESH]), {
        uid: TRAINEE,
        name: 'Tr',
      }),
    );
  });

  // ── Team prayer is per person: the contact's flag is written, not deleted ──
  // The contact prayer card's one-tap toggle (core `setTeamPrayer`, §21).
  // Bringing a person to the team is one contact write that also clears the
  // contact's `prayerListRemoved`. A tied Trainee may do either; an untied one
  // may not.
  it('team prayer — a tied Trainee puts a person on the team list (clearing the removal) and takes them off', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'contacts', 'c-mine'), {
        prayerListRemoved: { at: ISO, by: ADMIN, byName: 'Admin' },
      });
    });
    const by = { uid: TRAINEE, name: 'Tr' };
    await expect(setTeamPrayer(dbFor(TRAINEE), 'c-mine', true, by)).resolves.toBeUndefined();
    const onSnap = await getDoc(doc(dbFor(ADMIN), 'contacts', 'c-mine'));
    expect(onSnap.data()?.teamPrayer).toBe(true);
    expect(onSnap.data()).not.toHaveProperty('prayerListRemoved');

    await expect(setTeamPrayer(dbFor(TRAINEE), 'c-mine', false, by)).resolves.toBeUndefined();
    expect((await getDoc(doc(dbFor(ADMIN), 'contacts', 'c-mine'))).data()?.teamPrayer).toBe(false);
  });

  it('team prayer — an untied Trainee is refused (negative)', async () => {
    await assertFails(setTeamPrayer(dbFor(OTHER_TRAINEE), 'c-mine', true, { uid: OTHER_TRAINEE, name: 'T2' }));
  });
});
