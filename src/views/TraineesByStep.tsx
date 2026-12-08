import React, { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, orderBy, query } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useAuth } from '../components/AuthProvider';
import { useLanguage } from '../components/LanguageProvider';
import { useLayout } from '../App';
import PageContainer from '../components/layout/PageContainer';
import { Skeleton } from '../components/ui/Skeleton';
import { DataLoadError } from '../components/ui/DataLoadError';
import TraineesByStepBoard from '../components/pipeline/TraineesByStepBoard';
import { contactVisibilityConstraints } from '../lib/contactQueries';
import { useTeamUsers } from '../lib/announcements';
import { dayKey, partnersTermKey, termBounds } from '../lib/partnersModel';
import type { Contact, Stage } from '../types';

/**
 * Trainees by step (People → second tab, Full-timers only). The pair-by-step
 * table from the old People Journey board (#1981, removed in #2035), brought
 * back by request with a by-trainee view, This term / All time, totals and
 * quiet flags.
 */
const TraineesByStep: React.FC = () => {
  const { t } = useLanguage();
  const { user, role, effectiveUserId } = useAuth();
  const { setSelectedContact } = useLayout();
  const users = useTeamUsers(true);
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [stages, setStages] = useState<Stage[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const onError = (e: unknown, path: string) => {
      setFailed(true);
      try {
        handleFirestoreError(e, OperationType.LIST, path);
      } catch {
        // handleFirestoreError rethrows after logging; the page shows its own error.
      }
    };
    const unsubContacts = onSnapshot(
      query(collection(db, 'contacts'), ...contactVisibilityConstraints(role, effectiveUserId || user?.uid), orderBy('name', 'asc')),
      (snap) => setContacts(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Contact)),
      (e) => onError(e, 'contacts'),
    );
    const unsubStages = onSnapshot(
      query(collection(db, 'stages'), orderBy('order', 'asc')),
      (snap) => setStages(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Stage)),
      (e) => onError(e, 'stages'),
    );
    return () => {
      unsubContacts();
      unsubStages();
    };
  }, [role, effectiveUserId, user?.uid]);

  const names = useMemo(
    () => Object.fromEntries(users.map((u) => [u.uid, (u.displayName || u.email || '').split(' ')[0] || 'Unknown'])),
    [users],
  );
  const traineeIds = useMemo(
    () =>
      users
        .filter((u) => u.role === 'manager' && u.approved !== false)
        .sort((a, b) => (a.displayName || '').localeCompare(b.displayName || ''))
        .map((u) => u.uid),
    [users],
  );
  const today = dayKey();
  const termStart = termBounds(partnersTermKey())?.start ?? null;

  return (
    <PageContainer variant="wide">
      <header className="mb-6">
        <h1 className="font-serif page-title text-on-surface">{t('trainees_by_step.title', 'Trainees by step')}</h1>
        <p className="text-base text-on-surface-variant leading-relaxed mt-2 max-w-2xl">
          {t('trainees_by_step.subtitle', 'Each trainee, the people they founded, and the step each person needs next.')}
        </p>
      </header>
      {failed ? (
        <DataLoadError label={t('trainees_by_step.load_label', 'the trainee counts')} />
      ) : !contacts || !stages ? (
        <div className="space-y-3">
          <Skeleton className="h-24 w-full rounded-3xl" />
          <Skeleton className="h-64 w-full rounded-3xl" />
        </div>
      ) : (
        <TraineesByStepBoard
          stages={stages}
          contacts={contacts}
          names={names}
          traineeIds={traineeIds}
          today={today}
          termStart={termStart}
          onOpenContact={(c) => setSelectedContact(c)}
        />
      )}
    </PageContainer>
  );
};

export default TraineesByStep;
