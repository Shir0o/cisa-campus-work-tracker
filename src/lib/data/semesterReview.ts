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
  doc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import type { Contact, Gathering, Interaction, Rhythm, Stage } from '../../types';
import type { ReviewNote } from '../semesterReview';
import { isSectionKey, type SectionKey } from '../semesterReviewSections';

/** The most a section's notes may hold; the rules allow the same. */
export const SECTION_NOTES_MAX = 20000;

/** Every interaction across every person, each with its `contactId`. */
export function allInteractionsQuery(database: Firestore) {
  return query(collectionGroup(database, 'interactions'));
}

export function reviewNotesQuery(database: Firestore, termId: string) {
  return collection(database, 'semester_reviews', termId, 'notes');
}

export interface ReviewData {
  contacts: Contact[];
  interactions: Interaction[];
  gatherings: Gathering[];
  rhythms: Rhythm[];
  stages: Stage[];
}

/** One read of everything the review is computed from. A report is read
 *  once per visit rather than held live: the whole log is a big listener. */
export async function loadReviewData(database: Firestore): Promise<ReviewData> {
  const [contacts, interactions, gatherings, rhythms, stages] = await Promise.all([
    getDocs(collection(database, 'contacts')),
    getDocs(allInteractionsQuery(database)),
    getDocs(collection(database, 'events')),
    getDocs(collection(database, 'rhythms')),
    getDocs(query(collection(database, 'stages'), orderBy('order', 'asc'))),
  ]);
  return {
    contacts: contacts.docs.map((d) => ({ id: d.id, ...d.data() }) as Contact),
    interactions: interactions.docs.map(
      (d) => ({ id: d.id, ...d.data(), contactId: d.ref.path.split('/')[1] }) as Interaction,
    ),
    gatherings: gatherings.docs.map((d) => ({ id: d.id, ...d.data() }) as Gathering),
    rhythms: rhythms.docs.map((d) => ({ id: d.id, ...d.data() }) as Rhythm),
    stages: stages.docs.map((d) => ({ id: d.id, ...d.data() }) as Stage),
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
        };
      }
      cb(notes);
    },
    (e) => (onError ? onError(e) : console.error('semester review notes subscription error', e)),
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

/** Brings burdens and notes from an older review into a term, one note per
 *  person. The caller passes only people with no note there yet, so nothing
 *  the team already wrote is overwritten. */
export async function importReviewNotes(
  database: Firestore,
  termId: string,
  entries: { contactId: string; note: ReviewNote }[],
  by: { uid: string; name?: string | null },
): Promise<void> {
  for (let i = 0; i < entries.length; i += 400) {
    const batch = writeBatch(database);
    for (const { contactId, note } of entries.slice(i, i + 400)) {
      batch.set(doc(database, 'semester_reviews', termId, 'notes', contactId), {
        burden: note.burden.slice(0, 4000),
        howItWent: note.howItWent.slice(0, 4000),
        teamNotes: (note.teamNotes ?? '').slice(0, 4000),
        updatedAt: serverTimestamp(),
        updatedBy: by.uid,
        ...(by.name ? { updatedByName: by.name.slice(0, 128) } : {}),
      });
    }
    await batch.commit();
  }
}

export interface ReviewList {
  added: string[];
  removed: string[];
}

/** The students a Full-timer added to or took off a term's list by hand,
 *  live. */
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
      cb({ added: ids(data.added), removed: ids(data.removed) });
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
    updatedAt: serverTimestamp(),
    updatedBy: by.uid,
    ...(by.name ? { updatedByName: by.name.slice(0, 128) } : {}),
  });
}

/** The team's notes on the doc's other sections for one term, keyed by
 *  section, live. */
export function subscribeReviewSections(
  database: Firestore,
  termId: string,
  cb: (sections: Partial<Record<SectionKey, string>>) => void,
  onError?: (e: unknown) => void,
): () => void {
  return onSnapshot(
    collection(database, 'semester_reviews', termId, 'sections'),
    (snap) => {
      const sections: Partial<Record<SectionKey, string>> = {};
      for (const d of snap.docs) {
        if (isSectionKey(d.id)) sections[d.id] = String(d.data().notes ?? '');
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
  notes: string,
  by: { uid: string; name?: string | null },
): Promise<void> {
  await setDoc(doc(database, 'semester_reviews', termId, 'sections', key), {
    notes: notes.slice(0, SECTION_NOTES_MAX),
    updatedAt: serverTimestamp(),
    updatedBy: by.uid,
    ...(by.name ? { updatedByName: by.name.slice(0, 128) } : {}),
  });
}

/** Brings an older review page's sections into a term. The caller passes only
 *  sections the term has no notes for yet. */
export async function importReviewSections(
  database: Firestore,
  termId: string,
  sections: Partial<Record<SectionKey, string>>,
  by: { uid: string; name?: string | null },
): Promise<void> {
  const batch = writeBatch(database);
  for (const [key, notes] of Object.entries(sections)) {
    if (!isSectionKey(key) || !notes?.trim()) continue;
    batch.set(doc(database, 'semester_reviews', termId, 'sections', key), {
      notes: notes.slice(0, SECTION_NOTES_MAX),
      updatedAt: serverTimestamp(),
      updatedBy: by.uid,
      ...(by.name ? { updatedByName: by.name.slice(0, 128) } : {}),
    });
  }
  await batch.commit();
}
