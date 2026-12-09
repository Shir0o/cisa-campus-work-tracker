// Visits — gone to where someone lives, gathered into one stream (#2135).
//
// The page the cut-or-keep audit removed (ADR 0031, #2034) is back, reading the
// model that replaced it: a Visit is an interaction of kind `visit`, and one
// visit to several people writes one entry per person sharing a `groupId`. The
// page folds those entries back into the moment they were, newest first, in the
// Bento reading design. What stays cut is the Homes entity and the "who we
// haven't seen" reading — a visit is logged from a person's own page or from
// here, not from a household.
import React, { useEffect, useMemo, useState } from 'react';
import { collection, collectionGroup, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { House, Plus } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { bucketVisits, groupVisits, visitStats } from '../lib/visitLog';
import { useMediaQuery } from '../lib/useMediaQuery';
import type { Contact, Interaction } from '../types';
import PageContainer from '../components/layout/PageContainer';
import { DataLoadError } from '../components/ui/DataLoadError';
import LogInteractionModal from '../components/modals/LogInteractionModal';
import { VisitGroup } from '../components/visits/VisitCard';
import { useLanguage } from '../components/LanguageProvider';

/** How far back the page reads. Further back is a person's own story. */
const READ_LIMIT = 200;

export default function Visits() {
  const { t } = useLanguage();
  const isMobile = useMediaQuery('(max-width: 768px)');
  const [interactions, setInteractions] = useState<Interaction[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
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
  const groups = useMemo(() => bucketVisits(rows), [rows]);
  const stats = useMemo(() => visitStats(rows), [rows]);

  if (error) {
    return (
      <PageContainer variant="wide">
        <DataLoadError label={t('visits.data_label')} />
      </PageContainer>
    );
  }

  const deck =
    groups.thisWeek.length > 0 ? (
      <>
        {t('visits.weve_been_round_to')}{' '}
        <span className="text-on-surface font-semibold">
          {groups.thisWeek.length}{' '}
          {groups.thisWeek.length === 1 ? t('visits.visit_singular') : t('visits.visit_plural')}
        </span>{' '}
        {t('visits.this_week')}
        {groups.lastWeek.length > 0 && (
          <>
            , {groups.lastWeek.length} {t('visits.last_week')}
          </>
        )}
        .
      </>
    ) : (
      <>{t('visits.going_to_where')}</>
    );

  const statItems = [
    { n: stats.visits, l: t('visits.visits_count') },
    { n: stats.peopleSeen, l: t('visits.people_weve_sat_with') },
    { n: stats.wentOut, l: t('visits.of_us_have_gone_out') },
  ];

  const groupsBlock = (compact: boolean) => (
    <>
      <VisitGroup
        title={t('visits.this_week_group')}
        sub={t('visits.tap_a_visit')}
        list={groups.thisWeek}
        openId={openId}
        setOpenId={setOpenId}
        compact={compact}
      />
      <VisitGroup
        title={t('visits.last_week_group')}
        list={groups.lastWeek}
        openId={openId}
        setOpenId={setOpenId}
        compact={compact}
      />
      <VisitGroup
        title={t('visits.earlier')}
        list={groups.earlier}
        openId={openId}
        setOpenId={setOpenId}
        compact={compact}
      />
    </>
  );

  const modal = <LogInteractionModal isOpen={logOpen} onClose={() => setLogOpen(false)} initialType="visit" />;

  if (isMobile) {
    return (
      <div
        className="flex flex-col min-h-screen bg-surface-container-lowest pb-28 md-page md-mobile page visits visits--m"
        data-role="ft"
      >
        <header className="px-5 pt-8 pb-6 bg-surface border-b border-outline-variant/30">
          <div className="text-xs text-on-surface-variant/80 font-semibold mb-1">{t('visits.where_weve_been')}</div>
          <h1 className="font-serif text-[32px] leading-tight text-on-surface">{t('visits.title')}</h1>
          <p className="text-[15px] text-on-surface-variant/90 leading-relaxed mt-2">{deck}</p>
          <button
            type="button"
            onClick={() => setLogOpen(true)}
            className="mt-4 w-full inline-flex items-center justify-center gap-2 h-11 rounded-xl bg-primary text-on-primary text-sm font-semibold"
          >
            <Plus className="w-4 h-4" /> {t('visits.log_a_visit')}
          </button>
        </header>

        {loading ? (
          <div aria-busy="true" className="text-center py-16 text-on-surface-variant">
            {t('visits.gathering')}
          </div>
        ) : rows.length === 0 ? (
          <div className="mx-5 mt-8 p-6 rounded-3xl bg-surface border border-outline-variant text-center">
            <House className="w-6 h-6 text-on-surface-variant mx-auto mb-3" />
            <p className="text-sm text-on-surface-variant leading-relaxed">{t('visits.nothing_here_yet')}</p>
            <button
              type="button"
              onClick={() => setLogOpen(true)}
              className="mt-4 w-full inline-flex items-center justify-center gap-2 h-11 rounded-xl bg-primary text-on-primary text-sm font-semibold"
            >
              <Plus className="w-4 h-4" /> {t('visits.log_a_visit')}
            </button>
          </div>
        ) : (
          <>
            {groupsBlock(true)}
            <footer className="mx-5 mt-10 bg-surface rounded-3xl border border-outline-variant/60 px-5 py-4 flex flex-wrap gap-x-8 gap-y-4">
              {statItems.map((f) => (
                <div key={f.l} className="flex flex-col gap-0.5">
                  <span className="text-2xl leading-none text-on-surface">{f.n}</span>
                  <span className="text-xs text-on-surface-variant">{f.l}</span>
                </div>
              ))}
              <p className="basis-full text-[13px] italic text-on-surface-variant">{t('visits.counted_notice')}</p>
            </footer>
          </>
        )}

        {modal}
      </div>
    );
  }

  return (
    <PageContainer variant="wide">
      <header className="flex items-start gap-6 flex-wrap mb-2">
        <div className="min-w-0">
          <div className="font-sans text-[11px] text-on-surface-variant mb-2">{t('visits.where_weve_been')}</div>
          <h1 className="font-serif page-title text-on-surface">{t('visits.title')}</h1>
          <p className="text-base text-on-surface-variant leading-relaxed mt-2 max-w-2xl">{deck}</p>
        </div>
        <div className="ml-auto flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setLogOpen(true)}
            className="inline-flex items-center gap-2 px-5 h-10 rounded-full bg-primary text-on-primary text-sm font-medium shrink-0"
          >
            <Plus className="w-4 h-4" /> {t('visits.log_a_visit')}
          </button>
        </div>
      </header>

      {loading ? (
        <div aria-busy="true" className="text-center py-16 text-on-surface-variant">
          {t('visits.gathering')}
        </div>
      ) : rows.length === 0 ? (
        <div className="mt-10 p-8 rounded-3xl bg-surface border border-outline-variant text-center">
          <House className="w-7 h-7 text-on-surface-variant mx-auto mb-4" />
          <p className="text-base text-on-surface-variant leading-relaxed max-w-lg mx-auto">
            {t('visits.nothing_here_yet')}
          </p>
          <button
            type="button"
            onClick={() => setLogOpen(true)}
            className="mt-5 inline-flex items-center gap-2 px-5 h-10 rounded-full bg-primary text-on-primary text-sm font-medium"
          >
            <Plus className="w-4 h-4" /> {t('visits.log_a_visit')}
          </button>
        </div>
      ) : (
        <>
          {groupsBlock(false)}
          <footer className="mt-12 bg-surface rounded-3xl border border-outline-variant/60 px-6 py-5 flex items-end gap-10 flex-wrap">
            {statItems.map((f) => (
              <div key={f.l} className="flex flex-col gap-1">
                <span className="text-2xl leading-none text-on-surface">{f.n}</span>
                <span className="text-xs text-on-surface-variant">{f.l}</span>
              </div>
            ))}
            <span className="ml-auto text-sm italic text-on-surface-variant">{t('visits.counted_notice')}</span>
          </footer>
        </>
      )}

      {modal}
    </PageContainer>
  );
}
