import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { ref, get, set, update, remove } from 'firebase/database';
import { describe, it, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';

let testEnv: RulesTestEnvironment;
const PROJECT_ID = 'campus-hub-rtdb-security-test';

// These tests need the Realtime Database emulator on port 9000. They run only
// when FIREBASE_DATABASE_EMULATOR_HOST is set — which `firebase emulators:exec`
// does for its child process (see .github/workflows/deploy-database-rules.yml).
// Without an emulator (plain `npm test`, coverage, local runs) they stay
// skipped, mirroring firestore.rules.test.ts.
const describeRules = process.env.FIREBASE_DATABASE_EMULATOR_HOST
  ? describe
  : describe.skip;

// The meetings realtime path (ADR 0012 §2) and the Board pages path it mirrors.
const MEETING_DOC = 'bible_study_meetings_rtdb/meeting-123';
const BOARD_DOC = 'board_docs_rtdb/board-doc-123';
const OTHER_BOARD_DOC = 'board_docs_rtdb/board-doc-456';
// Semester Review's live boxes: Full-timers only, like the review itself.
const REVIEW_DOC = 'semester_review_rtdb/fall-2026~section~campus';

// The `role` claim the API mints from users/{uid} (see `POST /api/sync-claims`).
// RTDB rules cannot read Firestore, so these are the only role signal they see.
const FULL_TIMER = { role: 'admin' };
const TRAINEE = { role: 'manager' };
const PENDING_TRAINEE = { role: 'manager', approved: false };

describeRules('Realtime Database Security Rules', () => {
  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      database: {
        rules: fs.readFileSync('database.rules.json', 'utf8'),
        host: '127.0.0.1',
        port: 9000,
      },
    });
  });

  afterAll(async () => {
    await testEnv.cleanup();
  });

  const getRtdb = (uid?: string, claims: Record<string, unknown> = {}) => {
    const context = uid
      ? testEnv.authenticatedContext(uid, claims)
      : testEnv.unauthenticatedContext();
    return context.database();
  };

  it('denies unauthenticated reads on the meetings realtime path', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await set(
        ref(context.database(), `${MEETING_DOC}/updates/push1`),
        'base64update',
      );
    });
    await assertFails(get(ref(getRtdb(), MEETING_DOC)));
  });

  it('denies unauthenticated writes on the meetings realtime path', async () => {
    await assertFails(set(ref(getRtdb(), `${MEETING_DOC}/updates/push1`), 'base64update'));
    await assertFails(set(ref(getRtdb(), `${MEETING_DOC}/seeded`), true));
  });

  it('denies unauthenticated updates and deletes on the meetings realtime path', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      await set(ref(context.database(), `${MEETING_DOC}/updates/push1`), 'base64update');
    });
    await assertFails(update(ref(getRtdb(), `${MEETING_DOC}/updates/push1`), { v2: 'x' }));
    await assertFails(remove(ref(getRtdb(), MEETING_DOC)));
  });

  it('allows a Full-timer reads and writes on the meetings realtime path', async () => {
    const db = getRtdb('fulltimer-1', FULL_TIMER);
    await assertSucceeds(set(ref(db, `${MEETING_DOC}/updates/push1`), 'base64update'));
    await assertSucceeds(set(ref(db, `${MEETING_DOC}/seeded`), true));
    await assertSucceeds(get(ref(db, MEETING_DOC)));
    await assertSucceeds(remove(ref(db, `${MEETING_DOC}/updates/push1`)));
  });

  it('denies a signed-in account with no role claim on both realtime paths', async () => {
    const db = getRtdb('unclaimed-1');
    await assertFails(get(ref(db, BOARD_DOC)));
    await assertFails(set(ref(db, `${BOARD_DOC}/updates/push1`), 'base64update'));
    await assertFails(get(ref(db, MEETING_DOC)));
    await assertFails(set(ref(db, `${MEETING_DOC}/updates/push1`), 'base64update'));
  });

  it('denies an approved Trainee every live Board and meeting doc (#2054)', async () => {
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.database();
      await set(ref(db, `${BOARD_DOC}/updates/push1`), 'base64update');
      await set(ref(db, `${MEETING_DOC}/updates/push1`), 'base64update');
    });
    const db = getRtdb('trainee-1', TRAINEE);
    await assertFails(get(ref(db, BOARD_DOC)));
    await assertFails(set(ref(db, `${BOARD_DOC}/updates/push1`), 'base64update'));
    await assertFails(remove(ref(db, BOARD_DOC)));
    await assertFails(get(ref(db, MEETING_DOC)));
    await assertFails(set(ref(db, `${MEETING_DOC}/updates/push1`), 'base64update'));
    await assertFails(remove(ref(db, MEETING_DOC)));
  });

  it('denies a pending (unapproved) Trainee every live Board doc (#2054)', async () => {
    const db = getRtdb('pending-1', PENDING_TRAINEE);
    await assertFails(get(ref(db, BOARD_DOC)));
    await assertFails(set(ref(db, `${BOARD_DOC}/updates/push1`), 'base64update'));
    await assertFails(get(ref(db, MEETING_DOC)));
  });

  it('allows a Full-timer to read and write the live Board doc', async () => {
    const db = getRtdb('fulltimer-1', FULL_TIMER);
    await assertSucceeds(set(ref(db, `${BOARD_DOC}/updates/push1`), 'base64update'));
    await assertSucceeds(get(ref(db, BOARD_DOC)));
    await assertSucceeds(remove(ref(db, `${BOARD_DOC}/updates/push1`)));
  });

  it('keeps a guest token scoped to its one Board doc (ADR 0053)', async () => {
    const db = getRtdb('guest-1', { guest: true, guestDoc: 'board-doc-123' });
    await assertSucceeds(set(ref(db, `${BOARD_DOC}/updates/push1`), 'base64update'));
    await assertSucceeds(get(ref(db, BOARD_DOC)));
    await assertFails(get(ref(db, OTHER_BOARD_DOC)));
    await assertFails(set(ref(db, `${OTHER_BOARD_DOC}/updates/push1`), 'base64update'));
    await assertFails(get(ref(db, MEETING_DOC)));
  });

  it('keeps Semester Review live boxes to Full-timers', async () => {
    const db = getRtdb('fulltimer-1', FULL_TIMER);
    await assertSucceeds(set(ref(db, `${REVIEW_DOC}/updates/push1`), 'base64update'));
    await assertSucceeds(set(ref(db, `${REVIEW_DOC}/seeded`), true));
    await assertSucceeds(get(ref(db, REVIEW_DOC)));
    for (const other of [getRtdb(), getRtdb('unclaimed-1'), getRtdb('trainee-1', TRAINEE)]) {
      await assertFails(get(ref(other, REVIEW_DOC)));
      await assertFails(set(ref(other, `${REVIEW_DOC}/updates/push2`), 'base64update'));
    }
    const guest = getRtdb('guest-1', { guest: true, guestDoc: 'fall-2026~section~campus', role: 'admin' });
    await assertFails(get(ref(guest, REVIEW_DOC)));
  });

  it('denies access everywhere outside the documented collab paths', async () => {
    await assertFails(get(ref(getRtdb('someone', FULL_TIMER), 'other/path')));
    await assertFails(set(ref(getRtdb('someone', FULL_TIMER), 'other/path'), { x: 1 }));
  });
});
