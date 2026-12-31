// The nightly clean-up of what test accounts leave behind (ADR 0056). A test
// account is the store reviewer's login or one a Full-timer marked; nothing
// here ever goes by a name.
//
// It clears only what a test account itself made, a day or more ago, and after
// it was marked. Anything a real person has since built on is held for a
// Full-timer instead. A copy of each document is kept for 30 days in
// `testCleanup`, so a mistake can be put back (scripts/restore-test-cleanup.ts).
import {
  REVIEWER_ACCOUNT_UID,
  isMarkedTestAccount,
} from "../../packages/core/src/testAccounts";
import type { Firestore } from "firebase-admin/firestore";

const DAY_MS = 86_400_000;

/** A reviewer still in the app keeps what they just added until the visit is over. */
export const CLEANUP_MIN_AGE_MS = DAY_MS;
/** How long a removed document's copy is kept. */
export const CLEANUP_KEEP_COPY_MS = 30 * DAY_MS;
/** More than this in one night is not a test account's leftovers: the run
 *  removes nothing and says so in the log. */
export const CLEANUP_MAX_REMOVALS = 200;
/** What the reviewer's login left before this clean-up existed is a
 *  Full-timer's to look through and clear by hand. */
export const REVIEWER_CLEANUP_FROM = "2027-01-01T08:00:00.000Z";

export interface CleanupDoc {
  path: string;
  data: Record<string, any>;
}

export interface CleanupInput {
  now: number;
  users: CleanupDoc[];
  announcements: CleanupDoc[];
  tasks: CleanupDoc[];
  activities: CleanupDoc[];
  contacts: CleanupDoc[];
  interactions: CleanupDoc[];
  threads: CleanupDoc[];
  comments: CleanupDoc[];
  prayers: CleanupDoc[];
  /** Gatherings and Rhythms: read only to see who they name. */
  events: CleanupDoc[];
  rhythms: CleanupDoc[];
  /** Paths someone put back after an earlier run; they stay. */
  restored: ReadonlySet<string>;
}

export interface CleanupPlan {
  remove: CleanupDoc[];
  held: { path: string; reason: string }[];
}

const idOf = (path: string) => path.split("/").pop() ?? "";

function toMs(value: unknown): number | null {
  const v = value as { toMillis?: () => number } | string | null | undefined;
  if (v && typeof v === "object" && typeof v.toMillis === "function") return v.toMillis();
  if (typeof v !== "string") return null;
  const parsed = Date.parse(v);
  return Number.isFinite(parsed) ? parsed : null;
}

const madeAt = (d: CleanupDoc) => toMs(d.data.createdAt) ?? toMs(d.data.at) ?? toMs(d.data.serverCreatedAt);

/** Test account uid → the moment its things start being cleared. */
export function testAccountsFrom(users: CleanupDoc[]): Map<string, number> {
  const out = new Map<string, number>([[REVIEWER_ACCOUNT_UID, Date.parse(REVIEWER_CLEANUP_FROM)]]);
  for (const u of users) {
    const uid = idOf(u.path);
    if (uid === REVIEWER_ACCOUNT_UID || !isMarkedTestAccount({ uid, testAccountSince: u.data.testAccountSince })) continue;
    const since = toMs(u.data.testAccountSince);
    if (since != null) out.set(uid, since);
  }
  return out;
}

/** What tonight's run removes, and what it leaves for a person to look at. */
export function planTestCleanup(input: CleanupInput): CleanupPlan {
  const accounts = testAccountsFrom(input.users);
  const isTest = (uid: unknown) => typeof uid === "string" && accounts.has(uid);
  /** Someone other than a test account, named on a document. */
  const isReal = (uid: unknown) => typeof uid === "string" && uid !== "" && !accounts.has(uid);

  const authorOf = {
    announcement: (d: CleanupDoc) => d.data.authorId,
    task: (d: CleanupDoc) => d.data.createdById,
    activity: (d: CleanupDoc) => d.data.userId,
    contact: (d: CleanupDoc) => d.data.createdBy,
    interaction: (d: CleanupDoc) => d.data.userId ?? d.data.createdById,
    thread: (d: CleanupDoc) => d.data.from,
    comment: (d: CleanupDoc) => d.data.userId,
  };

  /** A test account's own, made since it was marked and at least a day ago. */
  const due = (d: CleanupDoc, author: unknown) => {
    if (!isTest(author) || input.restored.has(d.path)) return false;
    const at = madeAt(d);
    return at != null && at >= accounts.get(author as string)! && input.now - at >= CLEANUP_MIN_AGE_MS;
  };

  const remove = new Map<string, CleanupDoc>();
  const held: CleanupPlan["held"] = [];
  const take = (d: CleanupDoc) => remove.set(d.path, d);

  const nested = [
    ...input.interactions.map((d) => ({ d, by: authorOf.interaction(d) })),
    ...input.threads.map((d) => ({ d, by: authorOf.thread(d) })),
    ...input.comments.map((d) => ({ d, by: authorOf.comment(d) })),
  ];

  // People a test account added. One a real person has touched in any way is
  // theirs now, and stays whole.
  const gatherings = [...input.events, ...input.rhythms].map((d) => JSON.stringify(d.data));
  for (const c of input.contacts) {
    if (!due(c, authorOf.contact(c))) continue;
    const id = idOf(c.path);
    const own = nested.filter((n) => n.d.path.startsWith(`${c.path}/`));
    const prayers = input.prayers.filter((p) => p.data.contactId === id);
    const ties = [
      c.data.updatedBy,
      c.data.addedBy,
      c.data.lastContactedById,
      ...(c.data.founders ?? []),
      ...(c.data.carers ?? []),
      ...(c.data.coCreators ?? []),
    ];
    const reason =
      ties.some(isReal) ? "a teammate has edited or is tied to this person"
      : own.some((n) => !isTest(n.by)) ? "a teammate has written on this person"
      : prayers.some((p) => !isTest(p.data.updatedBy)) ? "a teammate is praying for this person"
      : input.tasks.some((t) => t.data.contactId === id && !isTest(t.data.createdById)) ? "a teammate has a to-do about this person"
      : gatherings.some((g) => g.includes(id)) ? "this person is on a gathering"
      : null;
    if (reason) {
      held.push({ path: c.path, reason });
      continue;
    }
    // Something added in the last day: wait and take the person whole.
    if (own.some((n) => !due(n.d, n.by))) continue;
    take(c);
    own.forEach((n) => take(n.d));
    prayers.forEach(take);
  }

  for (const d of input.announcements) if (due(d, authorOf.announcement(d))) take(d);
  for (const d of input.activities) if (due(d, authorOf.activity(d))) take(d);

  for (const d of input.tasks) {
    if (!due(d, authorOf.task(d))) continue;
    if (d.data.status === "completed" && isReal(d.data.assigneeId)) {
      held.push({ path: d.path, reason: "a teammate's to-do that has been done" });
    } else take(d);
  }

  for (const { d, by } of nested) {
    if (remove.has(d.path) || !due(d, by)) continue;
    const id = idOf(d.path);
    const answered =
      nested.some((n) => !isTest(n.by) && (n.d.data.parentId === id || n.d.data.interactionId === id)) ||
      input.tasks.some((t) => t.data.sourceInteractionId === id && !isTest(t.data.createdById));
    if (answered) held.push({ path: d.path, reason: "a teammate has replied to it" });
    else take(d);
  }

  return { remove: [...remove.values()], held };
}

export interface CleanupDeps {
  read(): Promise<CleanupInput>;
  /** Keep a copy of each document and delete it, both or neither. */
  removeWithCopy(docs: CleanupDoc[]): Promise<void>;
  /** Drop copies older than this; ones that were put back stay on record. */
  dropCopiesBefore(cutoffMs: number): Promise<number>;
}

export interface CleanupResult {
  removed: number;
  held: number;
  /** Set when the run found too much and removed nothing. */
  tooMany?: number;
}

export async function runTestCleanup(deps: CleanupDeps): Promise<CleanupResult> {
  const input = await deps.read();
  const plan = planTestCleanup(input);
  for (const h of plan.held) console.log(`[TestCleanup] left ${h.path}: ${h.reason}`);
  await deps.dropCopiesBefore(input.now - CLEANUP_KEEP_COPY_MS);
  if (plan.remove.length > CLEANUP_MAX_REMOVALS) {
    console.error(`[TestCleanup] found ${plan.remove.length} items, more than ${CLEANUP_MAX_REMOVALS}; removed nothing`);
    return { removed: 0, held: plan.held.length, tooMany: plan.remove.length };
  }
  if (plan.remove.length > 0) await deps.removeWithCopy(plan.remove);
  return { removed: plan.remove.length, held: plan.held.length };
}

/** The copies' collection. No client rule matches it, so only the server and
 *  the restore script can read it. */
export const CLEANUP_COPIES = "testCleanup";

export function firestoreCleanupDeps(db: Firestore): CleanupDeps {
  const toDocs = (snap: { docs: { ref: { path: string }; data(): any }[] }): CleanupDoc[] =>
    snap.docs.map((d) => ({ path: d.ref.path, data: d.data() }));
  const all = async (name: string) => toDocs(await db.collection(name).get());
  // Only what hangs off a contact: `comments` and `threads` have other parents.
  const onContacts = async (name: string) =>
    toDocs(await db.collectionGroup(name).get()).filter((d) => d.path.startsWith("contacts/"));
  return {
    async read() {
      const [users, announcements, tasks, activities, contacts, interactions, threads, comments, prayers, events, rhythms, copies] =
        await Promise.all([
          all("users"),
          all("announcements"),
          all("tasks"),
          all("activities"),
          all("contacts"),
          onContacts("interactions"),
          onContacts("threads"),
          onContacts("comments"),
          all("prayers"),
          all("events"),
          all("rhythms"),
          all(CLEANUP_COPIES),
        ]);
      return {
        now: Date.now(),
        users, announcements, tasks, activities, contacts, interactions, threads, comments, prayers, events, rhythms,
        restored: new Set(copies.filter((c) => c.data.restoredAt != null).map((c) => String(c.data.path))),
      };
    },
    async removeWithCopy(docs) {
      // CLEANUP_MAX_REMOVALS keeps this under Firestore's 500 writes a batch,
      // so the whole night is one atomic write.
      const batch = db.batch();
      const removedAt = new Date().toISOString();
      for (const d of docs) {
        batch.set(db.collection(CLEANUP_COPIES).doc(), { path: d.path, data: d.data, removedAt });
        batch.delete(db.doc(d.path));
      }
      await batch.commit();
    },
    async dropCopiesBefore(cutoffMs) {
      const snap = await db
        .collection(CLEANUP_COPIES)
        .where("removedAt", "<", new Date(cutoffMs).toISOString())
        .limit(400)
        .get();
      const old = snap.docs.filter((d) => d.data().restoredAt == null);
      if (old.length === 0) return 0;
      const batch = db.batch();
      for (const d of old) batch.delete(d.ref);
      await batch.commit();
      return old.length;
    },
  };
}
