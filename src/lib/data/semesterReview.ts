// Semester review reads and writes, behind an injected `db` so the query
// contracts run the same builders against the rules emulator.
//
// The review is Full-timer-only: it reads every person and the whole
// interaction log (the collection-group list the rules allow only to roles
// that see every person), and its notes live at
// semester_reviews/{termId}/notes/{contactId}.
import {
  collection,
  collectionGroup,
  deleteDoc,
  deleteField,
  doc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Firestore,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import type { Contact, Gathering, Interaction, PrayerRecord, Rhythm, Stage } from '../../types';
import type { ToAskThreadMessage } from '../../../packages/core/src/toAsk';
import type { ReviewNote } from '../semesterReview';
import { isSectionKey, type SectionKey, type TodoRow } from '../semesterReviewSections';
import { INSIGHT_PIN_MAX } from '../semesterReviewInsights';
import { visibleToOf } from '../contactTies';

/** The most a section's notes may hold; the rules allow the same. Markdown from
 *  the rich-text editor, so it is generous. */
export const SECTION_NOTES_MAX = 20000;

/** Every interaction across every person, each with its `contactId`. */
export function allInteractionsQuery(database: Firestore) {
  return query(collectionGroup(database, 'interactions'));
}

/** Every Thread message across every person, read once per review: the To ask
 *  signals behind the Trainees section's counts per pair (#2145). The rules let
 *  the roles that see every person list them. */
export function allThreadsQuery(database: Firestore) {
  return query(collectionGroup(database, 'threads'));
}

/** Every prayer, read once per review for the Community saints section's
 *  burdens and answers (#2149). The same approved-user list the Prayer page
 *  makes; only a Full-timer opens the review. */
export function allPrayersQuery(database: Firestore) {
  return query(collection(database, 'prayers'));
}

export function reviewNotesQuery(database: Firestore, termId: string) {
  return collection(database, 'semester_reviews', termId, 'notes');
}

/** The to-dos still open, which Coordination reads live: a completed one
 *  leaves this query the moment it is ticked, and the section drops it. */
export function openTodosQuery(database: Firestore) {
  return query(collection(database, 'tasks'), where('status', '==', 'pending'));
}

export interface ReviewData {
  contacts: Contact[];
  interactions: Interaction[];
  gatherings: Gathering[];
  rhythms: Rhythm[];
  stages: Stage[];
  /** Every Thread message, for the To ask signals the Trainees facts count
   *  (#2145). Team-scope messages are left out; the discussion stream is not a
   *  signal about a person. */
  threads: ToAskThreadMessage[];
  /** Every prayer, for the Community saints section's burdens and answers
   *  (#2149). */
  prayers: PrayerRecord[];
}

/** One Thread message as the To ask derivation reads it. A message's contact is
 *  the `contacts/{id}` segment of its own path. */
function threadMessageOf(doc: QueryDocumentSnapshot): ToAskThreadMessage {
  const data = doc.data() as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return {
    id: doc.id,
    contactId: doc.ref.path.split('/')[1] ?? '',
    interactionId: typeof data.interactionId === 'string' ? data.interactionId : null,
    from: text(data.from),
    fromName: text(data.fromName) || null,
    kind: text(data.kind),
    body: text(data.body),
    at: text(data.at),
    closedAt: text(data.closedAt) || null,
    closedByName: text(data.closedByName) || null,
    parentId: text(data.parentId) || null,
    scope: null,
    mentionedUserIds: Array.isArray(data.mentionedUserIds)
      ? data.mentionedUserIds.filter((id): id is string => typeof id === 'string')
      : null,
  };
}

/** One read of everything the review is computed from. A report is read
 *  once per visit rather than held live: the whole log is a big listener. */
export async function loadReviewData(database: Firestore): Promise<ReviewData> {
  const [contacts, interactions, gatherings, rhythms, stages, threads, prayers] = await Promise.all([
    getDocs(collection(database, 'contacts')),
    getDocs(allInteractionsQuery(database)),
    getDocs(collection(database, 'events')),
    getDocs(collection(database, 'rhythms')),
    getDocs(query(collection(database, 'stages'), orderBy('order', 'asc'))),
    getDocs(allThreadsQuery(database)),
    getDocs(allPrayersQuery(database)),
  ]);
  return {
    contacts: contacts.docs.map((d) => ({ id: d.id, ...d.data() }) as Contact),
    interactions: interactions.docs.map(
      (d) => ({ id: d.id, ...d.data(), contactId: d.ref.path.split('/')[1] }) as Interaction,
    ),
    gatherings: gatherings.docs.map((d) => ({ id: d.id, ...d.data() }) as Gathering),
    rhythms: rhythms.docs.map((d) => ({ id: d.id, ...d.data() }) as Rhythm),
    stages: stages.docs.map((d) => ({ id: d.id, ...d.data() }) as Stage),
    // The Discussion stream is not a signal about a person, so it stays out of
    // the To ask counts, the same way the To ask page leaves it out (#2145).
    threads: threads.docs.filter((d) => d.data().scope !== 'team').map(threadMessageOf),
    prayers: prayers.docs.map((d) => ({ id: d.id, ...d.data() }) as PrayerRecord),
  };
}

/** Live notes for one term, keyed by contact id. */
export function subscribeReviewNotes(
  database: Firestore,
  termId: string,
  cb: (notes: Record<string, ReviewNote>) => void,
  onError?: (e: unknown) => void,
): () => void {
  return onSnapshot(
    reviewNotesQuery(database, termId),
    (snap) => {
      const notes: Record<string, ReviewNote> = {};
      for (const d of snap.docs) {
        const data = d.data();
        notes[d.id] = {
          burden: String(data.burden ?? ''),
          howItWent: String(data.howItWent ?? ''),
          teamNotes: String(data.teamNotes ?? ''),
          notes: String(data.notes ?? ''),
        };
      }
      cb(notes);
    },
    (e) => (onError ? onError(e) : console.error('semester review notes subscription error', e)),
  );
}

/** The open to-dos, live, for Coordination. A tick leaves the query at once. */
export function subscribeOpenTodos(
  database: Firestore,
  cb: (todos: TodoRow[]) => void,
  onError?: (e: unknown) => void,
): () => void {
  return onSnapshot(
    openTodosQuery(database),
    (snap) => {
      cb(
        snap.docs.map((d) => {
          const row = d.data() as { title?: unknown; dueDate?: unknown; createdById?: unknown };
          return {
            id: d.id,
            title: typeof row.title === 'string' ? row.title : '',
            dueDate: typeof row.dueDate === 'string' ? row.dueDate : null,
            createdById: typeof row.createdById === 'string' ? row.createdById : null,
          };
        }),
      );
    },
    (e) => (onError ? onError(e) : console.error('semester review to-dos subscription error', e)),
  );
}

export async function saveReviewNote(
  database: Firestore,
  termId: string,
  contactId: string,
  note: ReviewNote,
  by: { uid: string; name?: string | null },
): Promise<void> {
  await setDoc(doc(database, 'semester_reviews', termId, 'notes', contactId), {
    burden: note.burden,
    howItWent: note.howItWent,
    teamNotes: note.teamNotes ?? '',
    notes: note.notes ?? '',
    updatedAt: serverTimestamp(),
    updatedBy: by.uid,
    ...(by.name ? { updatedByName: by.name.slice(0, 128) } : {}),
  });
}

/** Freezes a review into a new Board page, private to the team. Returns the
 *  page's id. */
export async function freezeReviewToBoard(
  database: Firestore,
  page: { date: string; title: string; md: string },
  by: { uid: string; name?: string | null },
): Promise<string> {
  const ref = doc(collection(database, 'board_docs'));
  await setDoc(ref, {
    date: page.date,
    title: page.title.slice(0, 200),
    md: page.md,
    audience: 'team',
    facilitatorId: by.uid,
    createdAt: serverTimestamp(),
    createdBy: by.uid,
    createdByName: by.name ?? '',
    updatedAt: serverTimestamp(),
    updatedBy: by.uid,
    updatedByName: by.name ?? '',
  });
  return ref.id;
}

export interface ReviewList {
  added: string[];
  removed: string[];
  /** Young people a Full-timer put on the YP list by hand, whatever their
   *  `year` says (#2215). Kept through a removal, so "Put back" restores the
   *  right pane. */
  ypAdded: string[];
  /** Students a Full-timer counts as Steady by hand, when the contact pattern
   *  falls just outside the rule. Optional so existing review-list documents
   *  keep their shape. */
  steady?: string[];
  /** Full-timers who share one heading on the Students list this term.
   *  Optional so existing review-list documents keep their shape. */
  sharedHeadings?: { members: string[] }[];
}

/** The shared headings as stored: two or more distinct Full-timer uids each,
 *  a Full-timer in one heading at most. */
function cleanSharedHeadings(value: unknown): { members: string[] }[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: { members: string[] }[] = [];
  for (const item of value) {
    const raw = (item as { members?: unknown } | null)?.members;
    if (!Array.isArray(raw)) continue;
    const members = [...new Set(raw.filter((v): v is string => typeof v === 'string' && v.length > 0))].filter(
      (uid) => !seen.has(uid),
    );
    if (members.length < 2) continue;
    members.forEach((uid) => seen.add(uid));
    out.push({ members: members.slice(0, 10) });
  }
  return out.slice(0, 20);
}

/** Move a student from whoever serves them to another Full-timer. The target
 *  becomes the contact's only Full-timer carer; carers who are not Full-timers
 *  stay as they were. Only the carers/visibility/audit fields are patched, so
 *  the review notes and every other contact field are left alone. */
export async function moveContactCarer(
  database: Firestore,
  contact: Contact,
  targetUid: string,
  fullTimers: ReadonlySet<string>,
  by: { uid: string; name?: string | null },
): Promise<{ carers: string[]; visibleTo: string[] }> {
  const carers = [...new Set([...(contact.carers ?? []).filter((uid) => !fullTimers.has(uid)), targetUid])];
  const visibleTo = visibleToOf({ ...contact, carers });
  await updateDoc(doc(database, 'contacts', contact.id), {
    carers,
    visibleTo,
    updatedAt: serverTimestamp(),
    updatedBy: by.uid,
    ...(by.name ? { updatedByName: by.name.slice(0, 128) } : {}),
  });
  return { carers, visibleTo };
}

/** The students a Full-timer added to or took off a term's list by hand, and
 *  the young people they put on the YP list by hand, live. */
export function subscribeReviewList(
  database: Firestore,
  termId: string,
  cb: (list: ReviewList) => void,
  onError?: (e: unknown) => void,
): () => void {
  return onSnapshot(
    doc(database, 'semester_reviews', termId),
    (snap) => {
      const data = snap.data() ?? {};
      const ids = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
      const steady = data.steady === undefined ? undefined : ids(data.steady);
      const sharedHeadings = data.sharedHeadings === undefined ? undefined : cleanSharedHeadings(data.sharedHeadings);
      cb({
        added: ids(data.added),
        removed: ids(data.removed),
        ypAdded: ids(data.ypAdded),
        ...(steady ? { steady } : {}),
        ...(sharedHeadings ? { sharedHeadings } : {}),
      });
    },
    (e) => (onError ? onError(e) : console.error('semester review list subscription error', e)),
  );
}

export async function saveReviewList(
  database: Firestore,
  termId: string,
  list: ReviewList,
  by: { uid: string; name?: string | null },
): Promise<void> {
  await setDoc(doc(database, 'semester_reviews', termId), {
    added: [...new Set(list.added)].slice(0, 500),
    removed: [...new Set(list.removed)].slice(0, 500),
    ypAdded: [...new Set(list.ypAdded)].slice(0, 500),
    ...(list.steady ? { steady: [...new Set(list.steady)].slice(0, 500) } : {}),
    ...(list.sharedHeadings ? { sharedHeadings: cleanSharedHeadings(list.sharedHeadings) } : {}),
    updatedAt: serverTimestamp(),
    updatedBy: by.uid,
    ...(by.name ? { updatedByName: by.name.slice(0, 128) } : {}),
  });
}

/** One section's notes for a term: the team's Markdown, and the ids of the
 *  insights pinned to it. A pin is an id, not text, so the page can render the
 *  insight's sentence as it stands today. */
export interface SectionNotes {
  notes: string;
  pins: string[];
  /** Set when the connector last replaced the notes, so the live editor
   *  applies that edit instead of saving its own copy over it. */
  externalEditAt?: string;
}

/** The team's notes on the doc's other sections for one term, keyed by section,
 *  live. Each is Markdown from the rich-text editor, with the insights the team
 *  pinned to it. */
export function subscribeReviewSections(
  database: Firestore,
  termId: string,
  cb: (sections: Partial<Record<SectionKey, SectionNotes>>) => void,
  onError?: (e: unknown) => void,
): () => void {
  return onSnapshot(
    collection(database, 'semester_reviews', termId, 'sections'),
    (snap) => {
      const sections: Partial<Record<SectionKey, SectionNotes>> = {};
      for (const d of snap.docs) {
        if (!isSectionKey(d.id)) continue;
        const data = d.data();
        sections[d.id] = {
          notes: String(data.notes ?? ''),
          pins: Array.isArray(data.pins) ? data.pins.filter((pin: unknown): pin is string => typeof pin === 'string') : [],
          ...(typeof data.externalEditAt === 'string' ? { externalEditAt: data.externalEditAt } : {}),
        };
      }
      cb(sections);
    },
    (e) => (onError ? onError(e) : console.error('semester review sections subscription error', e)),
  );
}

export async function saveReviewSection(
  database: Firestore,
  termId: string,
  key: SectionKey,
  section: { notes: string; pins: readonly string[] },
  by: { uid: string; name?: string | null },
): Promise<void> {
  await setDoc(doc(database, 'semester_reviews', termId, 'sections', key), {
    notes: section.notes.slice(0, SECTION_NOTES_MAX),
    pins: [...new Set(section.pins)].slice(0, INSIGHT_PIN_MAX),
    updatedAt: serverTimestamp(),
    updatedBy: by.uid,
    ...(by.name ? { updatedByName: by.name.slice(0, 128) } : {}),
  });
}

/** Saves a section's notes from its live editor, leaving the pins (and the
 *  connector's edit token) as they stand: the live text is the notes, while a
 *  pin is toggled on its own. */
export async function saveReviewSectionNotes(
  database: Firestore,
  termId: string,
  key: SectionKey,
  notes: string,
  by: { uid: string; name?: string | null },
): Promise<void> {
  await setDoc(
    doc(database, 'semester_reviews', termId, 'sections', key),
    {
      notes: notes.slice(0, SECTION_NOTES_MAX),
      updatedAt: serverTimestamp(),
      updatedBy: by.uid,
      ...(by.name ? { updatedByName: by.name.slice(0, 128) } : {}),
    },
    { merge: true },
  );
}

/** The most a meeting's notes may hold. Gemini's notes for a long meeting run
 *  past a section's box, so this matches the Board page's `md` ceiling, which
 *  the rules allow the same. */
export const MEETING_NOTES_MAX = 100000;
export const MEETING_TITLE_MAX = 200;
export const MEETING_SOURCE_MAX = 2000;

/** One meeting's notes for a term (Google Meet / Gemini, pasted or written):
 *  what the "Meeting notes" rail group lists. */
export interface ReviewMeeting {
  id: string;
  title: string;
  /** yyyy-MM-dd. */
  date: string;
  notes: string;
  /** Where the notes came from, e.g. the Google Doc; empty when none. */
  sourceUrl: string;
  /** Set when the connector last replaced the notes (see SectionNotes). */
  externalEditAt?: string;
}

/** A term's meetings, oldest first. `date` is a required field of every meeting
 *  the rules accept, so ordering on it drops none. */
export function reviewMeetingsQuery(database: Firestore, termId: string) {
  return query(collection(database, 'semester_reviews', termId, 'meetings'), orderBy('date', 'asc'));
}

/** The term's meetings, live. */
export function subscribeReviewMeetings(
  database: Firestore,
  termId: string,
  cb: (meetings: ReviewMeeting[]) => void,
  onError?: (e: unknown) => void,
): () => void {
  return onSnapshot(
    reviewMeetingsQuery(database, termId),
    (snap) => {
      cb(
        snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            title: String(data.title ?? ''),
            date: String(data.date ?? ''),
            notes: String(data.notes ?? ''),
            sourceUrl: String(data.sourceUrl ?? ''),
            ...(typeof data.externalEditAt === 'string' ? { externalEditAt: data.externalEditAt } : {}),
          };
        }),
      );
    },
    (e) => (onError ? onError(e) : console.error('semester review meetings subscription error', e)),
  );
}

/** Adds an empty meeting and returns its id. */
export async function createReviewMeeting(
  database: Firestore,
  termId: string,
  meeting: { title: string; date: string },
  by: { uid: string; name?: string | null },
): Promise<string> {
  const ref = doc(collection(database, 'semester_reviews', termId, 'meetings'));
  await setDoc(ref, {
    title: meeting.title.slice(0, MEETING_TITLE_MAX),
    date: meeting.date,
    notes: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    updatedBy: by.uid,
    ...(by.name ? { updatedByName: by.name.slice(0, 128) } : {}),
  });
  return ref.id;
}

/** Changes only the fields given, so the title, the date, the link and the
 *  notes each save on their own without carrying the others' stale values. An
 *  empty `sourceUrl` removes the link. */
export async function saveReviewMeeting(
  database: Firestore,
  termId: string,
  meetingId: string,
  patch: Partial<Pick<ReviewMeeting, 'title' | 'date' | 'notes' | 'sourceUrl'>>,
  by: { uid: string; name?: string | null },
): Promise<void> {
  await updateDoc(doc(database, 'semester_reviews', termId, 'meetings', meetingId), {
    ...(patch.title !== undefined ? { title: patch.title.slice(0, MEETING_TITLE_MAX) } : {}),
    ...(patch.date !== undefined ? { date: patch.date } : {}),
    ...(patch.notes !== undefined ? { notes: patch.notes.slice(0, MEETING_NOTES_MAX) } : {}),
    ...(patch.sourceUrl !== undefined
      ? { sourceUrl: patch.sourceUrl ? patch.sourceUrl.slice(0, MEETING_SOURCE_MAX) : deleteField() }
      : {}),
    updatedAt: serverTimestamp(),
    updatedBy: by.uid,
    ...(by.name ? { updatedByName: by.name.slice(0, 128) } : {}),
  });
}

export async function deleteReviewMeeting(database: Firestore, termId: string, meetingId: string): Promise<void> {
  await deleteDoc(doc(database, 'semester_reviews', termId, 'meetings', meetingId));
}
