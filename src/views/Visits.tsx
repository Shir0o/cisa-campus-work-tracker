// Visits — gone to where someone lives, gathered into one stream (#2135).
//
// The page the cut-or-keep audit removed (ADR 0031, #2034) is back, reading the
// model that replaced it: a Visit is an interaction of kind `visit`, and one
// visit to several people writes one entry per person sharing a `groupId`. The
// page folds those entries back into the moment they were, newest first. What
// stays cut is the Homes entity and the "who we haven't seen" reading — a visit
// is logged from a person's own page or from here, not from a household.
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, collectionGroup, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { House, Plus } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { formatVisitDay, groupVisits, visitContent, visitCountLabel } from '../lib/visitLog';
import type { Contact, Interaction } from '../types';
import PageContainer from '../components/layout/PageContainer';
import { DataLoadError } from '../components/ui/DataLoadError';
import LogInteractionModal from '../components/modals/LogInteractionModal';
import { useLanguage } from '../components/LanguageProvider';

/** How far back the page reads. Further back is a person's own story. */
const READ_LIMIT = 200;

export default function Visits() {
  const { t } = useLanguage();
  const [interactions, setInteractions] = useState<Interaction[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [logOpen, setLogOpen] = useState(false);

  useEffect(() => {
    // Across everyone: firestore.rules allows a collection-group list of
    // interactions only to the roles that see every person, which is why the
    // route is Full-timers only.
    const visitsQuery = query(
      collectionGroup(db, 'interactions'),
      where('type', '==', 'visit'),
      orderBy('dateTime', 'desc'),
      limit(READ_LIMIT),
    );

    const unsubscribeVisits = onSnapshot(
      visitsQuery,
      (snapshot) => {
        setInteractions(
          snapshot.docs.map((d) => {
            const data = d.data() as Interaction;
            // A visit logged before the page was cut stored no `contactId`; the
            // path is the only link to the person it mirrored onto.
            return { ...data, id: d.id, contactId: data.contactId ?? d.ref.path.split('/')[1] };
          }),
        );
        setLoading(false);
      },
      (e) => {
        // Clear first: handleFirestoreError throws, and a stuck skeleton would
        // hide the failure behind a loading state.
        setError(true);
        setLoading(false);
        handleFirestoreError(e, OperationType.LIST, 'interactions');
      },
    );

    // The roster is what a person reads by now: an entry written before the page
    // was cut carries no name, and people are renamed.
    const unsubscribeContacts = onSnapshot(
      query(collection(db, 'contacts')),
      (snapshot) => setContacts(snapshot.docs.map((d) => ({ id: d.id, ...d.data() })) as Contact[]),
      () => {
        // A row falls back to the name written onto the entry; the visits
        // themselves are what the page is for, so its failure is not fatal.
      },
    );

    return () => {
      unsubscribeVisits();
      unsubscribeContacts();
    };
  }, []);

  const names = useMemo(
    () => Object.fromEntries(contacts.map((contact) => [contact.id, contact.name])),
    [contacts],
  );
  const rows = useMemo(() => groupVisits(interactions, names), [interactions, names]);
  const byLabel = (name: string) => `${t('visits.by', 'By')} ${name}`;

  const logButton = (
    <button
      type="button"
      onClick={() => setLogOpen(true)}
      className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 font-medium text-on-primary transition-all active:scale-95"
    >
      <Plus className="h-4 w-4" />
      {t('visits.log', 'Log a visit')}
    </button>
  );

  if (error) {
    return (
      <PageContainer variant="reading">
        <DataLoadError label={t('visits.data_label', 'visits')} />
      </PageContainer>
    );
  }

  return (
    <PageContainer variant="reading">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-on-surface">{t('visits.title', 'Visits')}</h1>
          <p className="mt-1 text-sm text-on-surface-variant">
            {loading ? t('common.loading', 'Loading...') : visitCountLabel(rows.length)}
          </p>
        </div>
        {logButton}
      </header>

      {loading ? (
        <div aria-busy="true" className="space-y-3">
          {[0, 1, 2].map((key) => (
            <div key={key} className="h-24 animate-pulse rounded-2xl bg-surface-variant/40" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-2xl border border-outline-variant bg-surface px-6 py-14 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-surface-variant/60 text-on-surface-variant">
            <House className="h-6 w-6" />
          </div>
          <h2 className="text-lg font-semibold text-on-surface">{t('visits.empty_title', 'No visits yet')}</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-on-surface-variant">
            {t('visits.empty_body', "Log a visit from a person's page, or log one here.")}
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => (
            <li key={row.id} className="rounded-2xl border border-outline-variant bg-surface p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-base font-medium text-on-surface">
                  {row.people.map((person, index) => (
                    <React.Fragment key={`${person.id}-${index}`}>
                      {index > 0 && <span className="text-on-surface-variant">, </span>}
                      {person.id ? (
                        <Link to={`/people/${person.id}`} className="text-accent underline underline-offset-2">
                          {person.name}
                        </Link>
                      ) : (
                        <span>{person.name}</span>
                      )}
                    </React.Fragment>
                  ))}
                </h2>
                <time className="text-xs text-on-surface-variant" dateTime={row.dateTime}>
                  {formatVisitDay(row.dateTime)}
                </time>
              </div>
              <p className="mt-2 whitespace-pre-line text-sm text-on-surface">{visitContent(row)}</p>
              {row.byName && <p className="mt-2 text-xs text-on-surface-variant">{byLabel(row.byName)}</p>}
            </li>
          ))}
        </ul>
      )}

      <LogInteractionModal isOpen={logOpen} onClose={() => setLogOpen(false)} initialType="visit" />
    </PageContainer>
  );
}
