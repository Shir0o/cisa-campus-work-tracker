import React, { useEffect, useMemo, useState } from 'react';
import { collection, doc, onSnapshot, orderBy, query, updateDoc } from 'firebase/firestore';
import { GripVertical, Kanban, Plus, Search } from 'lucide-react';
import { db, handleFirestoreError, logActivity, OperationType } from '../lib/firebase';
import { useAuth } from '../components/AuthProvider';
import { useLanguage } from '../components/LanguageProvider';
import { useLayout } from '../App';
import PageContainer from '../components/layout/PageContainer';
import { DataLoadError } from '../components/ui/DataLoadError';
import { Skeleton } from '../components/ui/Skeleton';
import { contactVisibilityConstraints } from '../lib/contactQueries';
import { cn } from '../lib/utils';
import type { Contact, Stage } from '../types';

const UNASSIGNED = '__unassigned__';

function initials(contact: Contact) {
  return contact.initials || contact.name.split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase();
}

function Avatar({ contact }: { contact: Contact }) {
  if (contact.avatar) {
    return <img src={contact.avatar} alt="" className="w-9 h-9 rounded-full object-cover shrink-0" />;
  }
  return (
    <span className="w-9 h-9 rounded-full bg-primary-container text-on-primary-container text-xs font-semibold flex items-center justify-center shrink-0">
      {initials(contact)}
    </span>
  );
}

function lastContact(contact: Contact) {
  const value = contact.lastContactedDate || contact.lastSeen;
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/**
 * The desktop stage board: one column per step, contacts as cards, drag a card
 * to another column to move that person's step. The steps themselves are
 * managed in Settings; this page is the view the team asked to bring back.
 */
const StageBoard: React.FC = () => {
  const { t } = useLanguage();
  const { user, role, effectiveUserId } = useAuth();
  const { openNewContact, setSelectedContact } = useLayout();
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [stages, setStages] = useState<Stage[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [dragging, setDragging] = useState<string | null>(null);
  const [overColumn, setOverColumn] = useState<string | null>(null);

  useEffect(() => {
    const onError = (e: unknown, path: string) => {
      setFailed(true);
      try {
        handleFirestoreError(e, OperationType.LIST, path);
      } catch {
        // reported above; the page renders its own retry state
      }
    };
    const unsubContacts = onSnapshot(
      query(
        collection(db, 'contacts'),
        ...contactVisibilityConstraints(role, effectiveUserId || user?.uid),
        orderBy('name', 'asc'),
      ),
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

  const sortedStages = useMemo(() => [...(stages ?? [])].sort((a, b) => a.order - b.order), [stages]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return contacts ?? [];
    return (contacts ?? []).filter((contact) => (contact.name || '').toLowerCase().includes(needle));
  }, [contacts, search]);

  const columns = useMemo(() => {
    const byStage = new Map<string, Contact[]>(sortedStages.map((stage) => [stage.label, []]));
    const unassigned: Contact[] = [];
    for (const contact of filtered) {
      const list = byStage.get(contact.stage);
      if (list) list.push(contact);
      else unassigned.push(contact);
    }
    return [
      ...sortedStages.map((stage) => ({
        key: stage.id,
        label: stage.label,
        color: stage.color,
        contacts: byStage.get(stage.label) ?? [],
        testId: `stage-column-${stage.id}`,
      })),
      ...(unassigned.length > 0
        ? [{ key: UNASSIGNED, label: t('stage_board.unassigned', 'Unassigned'), color: '', contacts: unassigned, testId: 'stage-column-unassigned' }]
        : []),
    ];
  }, [filtered, sortedStages, t]);

  const moveContact = async (contactId: string, stageLabel: string) => {
    const contact = contacts?.find((item) => item.id === contactId);
    if (!contact || contact.stage === stageLabel) return;
    const oldStage = contact.stage;
    setContacts((current) => current?.map((item) => (item.id === contactId ? { ...item, stage: stageLabel } : item)) ?? current);
    try {
      await updateDoc(doc(db, 'contacts', contactId), {
        stage: stageLabel,
        updatedAt: new Date().toISOString(),
        updatedBy: user?.uid,
        updatedByName: user?.displayName || user?.email?.split('@')[0] || 'Unknown User',
      });
      if (oldStage && oldStage !== stageLabel) {
        logActivity({
          action: `moved contact to stage "${stageLabel}"`,
          targetId: contactId,
          targetName: contact.name || 'Contact',
          targetType: 'contact',
          type: 'edit',
          description: `Changed stage from ${oldStage} to ${stageLabel}`,
          userName: user?.displayName || user?.email?.split('@')[0] || 'Unknown User',
        } as never);
      }
    } catch (e) {
      setContacts((current) => current?.map((item) => (item.id === contactId ? { ...item, stage: oldStage } : item)) ?? current);
      handleFirestoreError(e, OperationType.UPDATE, 'contacts');
    }
  };

  if (failed) return <DataLoadError label={t('stage_board.load_label', 'the stage board')} />;

  return (
    <PageContainer variant="full">
      <div className="flex h-full min-h-0 flex-col">
        <header className="flex flex-wrap items-end justify-between gap-4 px-6 pb-4 pt-6 lg:px-8">
          <div>
            <h1 className="flex items-center gap-2 font-serif page-title text-on-surface">
              <Kanban className="h-6 w-6 text-on-surface-variant" aria-hidden="true" />
              {t('stage_board.title', 'Stage board')}
            </h1>
            <p className="mt-1 max-w-xl text-sm text-on-surface-variant">
              {t('stage_board.subtitle', 'Everyone in the journey, grouped by the step they are on. Drag a card to move them.')}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-on-surface-variant" aria-hidden="true" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t('stage_board.search', 'Search people')}
                aria-label={t('stage_board.search', 'Search people')}
                className="h-11 w-64 rounded-full border border-outline-variant bg-background pl-9 pr-4 text-sm text-on-surface outline-none focus:border-primary"
              />
            </label>
            <button
              type="button"
              onClick={() => openNewContact()}
              className="inline-flex h-11 items-center gap-2 rounded-full bg-primary px-4 text-sm font-medium text-on-primary hover:opacity-90"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('stage_board.add_person', 'Add someone')}
            </button>
          </div>
        </header>

        {!contacts || !stages ? (
          <div className="flex gap-4 overflow-hidden px-6 pb-6 lg:px-8">
            {[0, 1, 2, 3].map((key) => (
              <div key={key} className="w-80 shrink-0 rounded-3xl bg-surface-variant p-4">
                <Skeleton className="h-6 w-32" />
                <div className="mt-4 space-y-3">
                  <Skeleton className="h-20 w-full rounded-2xl" />
                  <Skeleton className="h-20 w-full rounded-2xl" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex-1 overflow-x-auto overflow-y-hidden px-6 pb-6 lg:px-8" data-testid="stage-board">
            <div className="flex min-h-full items-start gap-4">
              {columns.map((column) => (
                <section
                  key={column.key}
                  data-testid={column.testId}
                  aria-label={column.label}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setOverColumn(column.label);
                  }}
                  onDragLeave={() => setOverColumn((current) => (current === column.label ? null : current))}
                  onDrop={(event) => {
                    event.preventDefault();
                    const id = event.dataTransfer.getData('text/plain') || dragging;
                    const target = column.testId === 'stage-column-unassigned' ? '' : column.label;
                    setOverColumn(null);
                    setDragging(null);
                    if (id) void moveContact(id, target);
                  }}
                  className={cn(
                    'flex w-80 shrink-0 flex-col rounded-3xl border bg-surface-variant/70 transition-colors',
                    overColumn === column.label ? 'border-primary bg-primary/5' : 'border-outline-variant',
                  )}
                >
                  <div className="flex items-center gap-2 px-4 pb-2 pt-4">
                    <span className={cn('h-2.5 w-2.5 rounded-full bg-primary', column.color)} aria-hidden="true" />
                    <h2 className="text-sm font-semibold text-on-surface">{column.label}</h2>
                    <span className="ml-auto text-xs tabular-nums text-on-surface-variant">{column.contacts.length}</span>
                  </div>
                  <div className="flex-1 space-y-2 overflow-y-auto px-2 pb-2">
                    {column.contacts.map((contact) => (
                      <button
                        key={contact.id}
                        type="button"
                        draggable
                        data-testid={`stage-card-${contact.id}`}
                        onDragStart={(event) => {
                          setDragging(contact.id);
                          event.dataTransfer.effectAllowed = 'move';
                          event.dataTransfer.setData('text/plain', contact.id);
                        }}
                        onDragEnd={() => {
                          setDragging(null);
                          setOverColumn(null);
                        }}
                        onClick={() => {
                          if (!dragging) setSelectedContact(contact);
                        }}
                        className="group w-full cursor-grab rounded-2xl border border-outline-variant bg-background p-3 text-left transition-colors hover:border-primary/50 active:cursor-grabbing"
                      >
                        <div className="flex items-start gap-2.5">
                          <Avatar contact={contact} />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium text-on-surface">{contact.name}</div>
                            <div className="mt-0.5 truncate text-xs text-on-surface-variant">
                              {lastContact(contact)
                                ? t('stage_board.last_contact', 'Last connected {date}').replace('{date}', lastContact(contact) as string)
                                : t('stage_board.no_contact', 'No contact logged')}
                            </div>
                          </div>
                          <GripVertical className="h-4 w-4 shrink-0 text-on-surface-variant/40 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
                        </div>
                        {(contact.tags ?? []).length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1">
                            {(contact.tags ?? []).slice(0, 3).map((tag) => (
                              <span key={tag} className="rounded-full bg-surface-variant px-2 py-0.5 text-[11px] text-on-surface-variant">
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </button>
                    ))}
                    {column.contacts.length === 0 && (
                      <p className="rounded-2xl border border-dashed border-outline-variant px-3 py-6 text-center text-xs text-on-surface-variant">
                        {t('stage_board.empty_column', 'Drop someone here')}
                      </p>
                    )}
                  </div>
                  {column.testId !== 'stage-column-unassigned' && (
                    <button
                      type="button"
                      onClick={() => openNewContact(column.label)}
                      className="m-2 inline-flex h-9 items-center justify-center gap-1.5 rounded-[12px] text-xs font-medium text-on-surface-variant hover:bg-background hover:text-on-surface"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('stage_board.add_to_stage', 'Add to {stage}').replace('{stage}', column.label)}
                    </button>
                  )}
                </section>
              ))}
            </div>
          </div>
        )}
      </div>
    </PageContainer>
  );
};

export default StageBoard;
