import { useEffect, useState } from 'react';
import { collection, onSnapshot, orderBy, query } from 'firebase/firestore';
import { db } from '../lib/firebase';
import type { Contact, Gathering, PrayerRecord, Rhythm } from '../types';

export interface WeeklyDigestFirestoreState {
  gatherings: Gathering[];
  rhythms: Rhythm[];
  prayers: PrayerRecord[];
  contacts: Contact[];
  loading: boolean;
  error: string | null;
}

/**
 * Live Firestore subscription for the Newsletter Preview view.
 * Reads `events`, `rhythms`, `prayers`, and `contacts` using the same
 * `onSnapshot` conventions as `Attendance.tsx` and `AnsweredList.tsx`.
 */
export function useWeeklyDigestData(): WeeklyDigestFirestoreState {
  const [gatherings, setGatherings] = useState<Gathering[]>([]);
  const [rhythms, setRhythms] = useState<Rhythm[]>([]);
  const [prayers, setPrayers] = useState<PrayerRecord[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loaded, setLoaded] = useState({
    events: false,
    rhythms: false,
    prayers: false,
    contacts: false,
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onErr = (err: Error) => {
      setError(err.message || 'Failed to load newsletter data from Firestore.');
    };

    const unsubEvents = onSnapshot(
      query(collection(db, 'events'), orderBy('date', 'asc'), orderBy('order', 'asc')),
      (snap) => {
        setGatherings(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Gathering)));
        setLoaded((prev) => ({ ...prev, events: true }));
      },
      onErr
    );

    const unsubRhythms = onSnapshot(
      query(collection(db, 'rhythms')),
      (snap) => {
        setRhythms(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Rhythm)));
        setLoaded((prev) => ({ ...prev, rhythms: true }));
      },
      onErr
    );

    const unsubPrayers = onSnapshot(
      query(collection(db, 'prayers')),
      (snap) => {
        setPrayers(snap.docs.map((d) => ({ id: d.id, ...d.data() } as PrayerRecord)));
        setLoaded((prev) => ({ ...prev, prayers: true }));
      },
      onErr
    );

    const unsubContacts = onSnapshot(
      query(collection(db, 'contacts'), orderBy('name', 'asc')),
      (snap) => {
        setContacts(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Contact)));
        setLoaded((prev) => ({ ...prev, contacts: true }));
      },
      onErr
    );

    return () => {
      unsubEvents();
      unsubRhythms();
      unsubPrayers();
      unsubContacts();
    };
  }, []);

  const loading = !(loaded.events && loaded.rhythms && loaded.prayers && loaded.contacts);

  return { gatherings, rhythms, prayers, contacts, loading, error };
}
