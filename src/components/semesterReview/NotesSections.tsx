import React from 'react';
import { ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react';
import { useLanguage } from '../LanguageProvider';
import type * as Y from 'yjs';
import type { Awareness } from 'y-protocols/awareness';
import type { LiveUser } from '../../lib/reviewCollab';
import { composeNotesSections, copiedTitle, hasSectionTitle, parseNotesSections, type NotesSection } from '../../lib/notesSections';
import { bodyField, newItemId, readLiveItems, writeLiveItems } from '../../lib/liveNotesSections';
import SectionNotesEditor, { type SaveNotes } from './SectionNotesEditor';
import { registerPendingSave, trackSave } from '../../lib/pendingSaves';
import NotesMarkdown from './NotesMarkdown';

// A review section's team notes as sub-sections (the `## Title` blocks of its
// one Markdown text): this term's to add, edit and delete one at a time, and
// last term's to read and copy from.
//
// Live (with the section's live doc), the sub-sections are the doc's list, so
// a teammate's new card, rename or delete shows at once and a body is co-edited
// as it is typed; the page saves the whole notes back a moment after a change.
// Without one, they are kept here and every change writes the notes through.

export type NotesItem = NotesSection & { id: string };

const withIds = (list: NotesSection[]): NotesItem[] => list.map((section) => ({ ...section, id: newItemId() }));

const LIVE_SAVE_DELAY = 1200;

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(String(value)), text);

/** This term's sub-sections, kept locally while one is open for editing; every
 *  change writes the whole notes back through `save`. */
export function useNotesSections(notes: string, save: SaveNotes) {
  const [items, setItems] = React.useState<NotesItem[]>(() => withIds(parseNotesSections(notes)));
  const itemsRef = React.useRef(items);
  const [editing, setEditingState] = React.useState<string | null>(null);
  const editingRef = React.useRef<string | null>(null);
  const setEditing = (id: string | null) => {
    editingRef.current = id;
    setEditingState(id);
  };
  const set = (next: NotesItem[]) => {
    itemsRef.current = next;
    setItems(next);
  };
  // A teammate's save (or the echo of ours) arrives through the subscription:
  // show it unless a sub-section is open for editing.
  React.useEffect(() => {
    if (editingRef.current !== null) return;
    const parsed = parseNotesSections(notes);
    if (composeNotesSections(itemsRef.current) === composeNotesSections(parsed)) return;
    set(withIds(parsed));
  }, [notes]);
  const update = (change: (prev: NotesItem[]) => NotesItem[]) => {
    const next = change(itemsRef.current);
    set(next);
    return trackSave(save(composeNotesSections(next)));
  };
  const append = (sections: NotesSection[]) => update((prev) => [...prev, ...withIds(sections)]);
  return { items, itemsRef, editing, setEditing, set, update, append, doc: null as Y.Doc | null };
}

/** This term's sub-sections in the section's live doc (null: not live yet, and
 *  nothing here). `notes` is the stored copy, which `save` keeps in step. */
export function useLiveNotesSections(doc: Y.Doc | null, notes: string, save: SaveNotes) {
  const [items, setItems] = React.useState<NotesItem[]>([]);
  const itemsRef = React.useRef<NotesItem[]>([]);
  const [editing, setEditingState] = React.useState<string | null>(null);
  const setEditing = (id: string | null) => setEditingState(id);
  const notesRef = React.useRef(notes);
  const saveRef = React.useRef(save);
  React.useEffect(() => {
    notesRef.current = notes;
    saveRef.current = save;
  });
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Writes the live notes to the stored copy, unless it already says them.
  const persist = React.useCallback((): Promise<void> => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (!doc) return Promise.resolve();
    const md = composeNotesSections(readLiveItems(doc));
    if (md === notesRef.current) return Promise.resolve();
    return trackSave(saveRef.current(md));
  }, [doc]);
  const schedule = React.useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void persist().catch(() => undefined), LIVE_SAVE_DELAY);
  }, [persist]);

  React.useEffect(() => {
    if (!doc) return;
    const read = () => {
      const next = readLiveItems(doc);
      itemsRef.current = next;
      setItems(next);
    };
    // Every client with the section open saves the same merged text, so a
    // teammate's change is kept even if they close the page at once.
    const onUpdate = () => {
      read();
      schedule();
    };
    read();
    doc.on('update', onUpdate);
    return () => {
      doc.off('update', onUpdate);
      if (timer.current) void persist().catch(() => undefined);
    };
  }, [doc, schedule, persist]);

  // A reload or closing the tab sends the live text to the stored copy first.
  React.useEffect(
    () =>
      registerPendingSave({
        pending: () => timer.current !== null,
        flush: () => persist(),
      }),
    [persist],
  );

  // The stored copy fell behind the live text (a pin saved the notes as they
  // stood a moment ago, or an older copy of the app saved): put it right.
  React.useEffect(() => {
    if (doc && composeNotesSections(readLiveItems(doc)) !== notes) schedule();
  }, [doc, notes, schedule]);

  const set = (next: NotesItem[]) => {
    if (doc) writeLiveItems(doc, next);
  };
  const update = (change: (prev: NotesItem[]) => NotesItem[]) => {
    set(change(itemsRef.current));
    return persist();
  };
  const append = (sections: NotesSection[]) => update((prev) => [...prev, ...withIds(sections)]);
  return { items, itemsRef, editing, setEditing, set, update, append, doc };
}

type NotesState = ReturnType<typeof useNotesSections>;

export function CurrentNotes({
  state,
  notes,
  sectionKey,
  label,
  term,
  readOnly = false,
  presence,
  badge,
}: {
  state: NotesState;
  /** The saved notes, to tell whether closing a sub-section has anything to write. */
  notes: string;
  sectionKey: string;
  /** The review section's name, for the editor's toolbar. */
  label: string;
  term: string;
  /** While the live doc connects, the cards read without changes. */
  readOnly?: boolean;
  /** Who else is in the live doc, for carets in the open card. */
  presence?: { awareness: Awareness | null; user: LiveUser | null };
  /** The live sign, beside the heading. */
  badge?: React.ReactNode;
}) {
  const { t } = useLanguage();
  const { items, itemsRef, editing, setEditing, set, update } = state;
  const [draft, setDraft] = React.useState('');
  const [newId, setNewId] = React.useState<string | null>(null);
  const [removed, setRemoved] = React.useState<{ item: NotesItem; index: number } | null>(null);
  const [failed, setFailed] = React.useState(false);
  const untitled = t('semester_review.notes_untitled');
  const shown = (item: NotesSection) => item.title || t('semester_review.notes_fallback_title');

  const run = (write: Promise<void>) => {
    setFailed(false);
    write.catch(() => setFailed(true));
  };
  // A blank title takes the default, except on the untitled lead-in of notes
  // written before sub-sections, which stays untitled.
  const titled = (item: NotesItem) => ({ ...item, title: draft.trim() || (item.title === '' ? '' : untitled) });

  const finish = () => {
    const item = itemsRef.current.find((it) => it.id === editing);
    setEditing(null);
    setNewId(null);
    if (!item) return;
    const blankNew = item.id === newId && !draft.trim() && !item.body.trim();
    const next = blankNew
      ? itemsRef.current.filter((it) => it.id !== item.id)
      : itemsRef.current.map((it) => (it.id === item.id ? titled(it) : it));
    if (composeNotesSections(next) === composeNotesSections(parseNotesSections(notes))) set(next);
    else run(update(() => next));
  };
  const open = (item: NotesItem) => {
    if (editing !== null) finish();
    setDraft(item.title);
    setEditing(item.id);
  };
  const add = () => {
    if (editing !== null) finish();
    const [item] = withIds([{ title: untitled, body: '' }]);
    set([...itemsRef.current, item]);
    setDraft('');
    setNewId(item.id);
    setEditing(item.id);
  };
  const commitTitle = (item: NotesItem) => {
    const next = titled(item);
    if (next.title !== item.title) run(update((prev) => prev.map((it) => (it.id === item.id ? next : it))));
  };
  // A title typed but not yet left saves before a reload or on closing the tab.
  // Refreshed each render, so it always reads the title as typed now.
  const titleSave = React.useRef<() => (() => Promise<void>) | null>(() => null);
  React.useEffect(() => {
    titleSave.current = () => {
      const item = editing === null ? undefined : itemsRef.current.find((it) => it.id === editing);
      if (!item) return null;
      const next = titled(item);
      if (next.title === item.title) return null;
      return () => update((prev) => prev.map((it) => (it.id === item.id ? next : it)));
    };
  });
  React.useEffect(
    () =>
      registerPendingSave({
        pending: () => titleSave.current() !== null,
        flush: () => titleSave.current()?.(),
      }),
    [],
  );
  const remove = (item: NotesItem, index: number) => {
    setRemoved({ item, index });
    run(update((prev) => prev.filter((it) => it.id !== item.id)));
  };
  const undo = () => {
    if (!removed) return;
    setRemoved(null);
    run(
      update((prev) => {
        const next = prev.slice();
        next.splice(Math.min(removed.index, next.length), 0, removed.item);
        return next;
      }),
    );
  };

  const addButton = 'inline-flex items-center gap-1.5 rounded-[12px] text-[13px] font-medium text-on-surface';
  const iconButton =
    'h-9 w-9 inline-flex items-center justify-center rounded-[12px] text-on-surface-variant hover:bg-surface-variant hover:text-on-surface';

  return (
    <div data-testid={`semester-editor-${sectionKey}`}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-on-surface-variant">{fill(t('semester_review.notes_heading'), { term })}</span>
        {items.length > 0 && (
          <span className="text-[11px] text-on-surface-variant">
            {fill(t(items.length === 1 ? 'semester_review.notes_count_one' : 'semester_review.notes_count'), { n: items.length })}
          </span>
        )}
        {badge}
        {!readOnly && (
          <button type="button" onClick={add} className={`${addButton} ml-auto h-9 px-3 border border-outline-variant hover:bg-surface-variant`}>
            <Plus className="w-4 h-4" aria-hidden="true" />
            {t('semester_review.notes_add')}
          </button>
        )}
      </div>
      {removed && (
        <div
          role="status"
          className="mb-2 flex items-center gap-3 rounded-[14px] bg-surface-variant px-3 py-2 text-[13px] text-on-surface"
        >
          <span className="flex-1">{fill(t('semester_review.notes_deleted'), { title: shown(removed.item) })}</span>
          <button type="button" onClick={undo} className="h-8 px-3 rounded-[12px] font-medium text-on-surface hover:bg-on-surface/[0.06]">
            {t('semester_review.notes_undo')}
          </button>
        </div>
      )}
      {failed && (
        <p className="mb-2 text-[11px] text-error" role="alert">
          {t('semester_review.save_failed')}
        </p>
      )}
      <div className="space-y-2">
        {items.map((item, index) =>
          item.id === editing ? (
            <div key={item.id} className="space-y-2 rounded-[16px] border border-outline-variant bg-background p-3">
              <label className="block text-xs font-medium text-on-surface-variant" htmlFor={`notes-title-${sectionKey}-${item.id}`}>
                {t('semester_review.notes_title_label')}
              </label>
              <input
                id={`notes-title-${sectionKey}-${item.id}`}
                // Opening a sub-section is a request to write in it.
                autoFocus
                value={draft}
                placeholder={shown(item)}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={() => commitTitle(item)}
                className="h-9 w-full rounded-[12px] border border-outline-variant bg-background px-3 text-sm font-semibold text-on-surface outline-none focus:border-primary"
              />
              <SectionNotesEditor
                value={item.body}
                collab={
                  state.doc
                    ? { doc: state.doc, field: bodyField(item.id), awareness: presence?.awareness, user: presence?.user }
                    : undefined
                }
                onSave={(md) => update((prev) => prev.map((it) => (it.id === item.id ? { ...titled(it), body: md } : it)))}
                label={label}
                placeholder={t('semester_review.section_placeholder')}
                testId={`semester-notes-editor-${sectionKey}`}
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={finish}
                  className="h-9 px-4 rounded-[12px] bg-primary text-on-primary text-sm font-medium hover:opacity-90"
                >
                  {t('semester_review.notes_done')}
                </button>
              </div>
            </div>
          ) : (
            <article key={item.id} className="rounded-[16px] border border-outline-variant bg-background p-3 break-inside-avoid">
              <div className="flex items-start gap-1">
                <h3 className="flex-1 min-w-0 pt-1.5 text-[15px] font-semibold text-on-surface">{shown(item)}</h3>
                {!readOnly && (
                  <>
                    <button
                      type="button"
                      onClick={() => open(item)}
                      aria-label={fill(t('semester_review.notes_edit'), { title: shown(item) })}
                      className={iconButton}
                    >
                      <Pencil className="w-4 h-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => remove(item, index)}
                      aria-label={fill(t('semester_review.notes_delete'), { title: shown(item) })}
                      className={iconButton}
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </>
                )}
              </div>
              {item.body && (
                <div className="mt-1 text-sm text-on-surface">
                  <NotesMarkdown markdown={item.body} />
                </div>
              )}
            </article>
          ),
        )}
        {!readOnly && (
          <button
            type="button"
            onClick={add}
            className={`${addButton} w-full h-11 justify-center border border-dashed border-outline-variant text-on-surface-variant hover:bg-surface-variant hover:text-on-surface`}
          >
            {t('semester_review.notes_add_bottom')}
          </button>
        )}
      </div>
    </div>
  );
}

/** Last term's sub-sections, each foldable, to read beside this term's and copy
 *  from. Without `onCopy` (the meeting) the cards only read. */
export function LastNotes({
  sections,
  current,
  term,
  fromTerm,
  onCopy,
  showCopyAll = true,
}: {
  sections: readonly NotesSection[];
  /** This term's sub-sections, to mark the ones already copied. */
  current: readonly NotesSection[];
  term: string;
  /** The term the notes are copied from, for the copied title. */
  fromTerm: string;
  onCopy?: (sections: NotesSection[]) => void;
  /** False when the caller puts Copy all in its own header row. */
  showCopyAll?: boolean;
}) {
  const { t } = useLanguage();
  const shown = (section: NotesSection) => section.title || t('semester_review.notes_fallback_title');
  const copiedFromNote = fill(t('semester_review.notes_copied_from'), { term: fromTerm });
  const have = current.map((section) => shown(section));
  const isCopied = (section: NotesSection) => hasSectionTitle(have, shown(section), copiedFromNote);
  const copyOf = (section: NotesSection) => ({ title: copiedTitle(shown(section), copiedFromNote), body: section.body });
  const missing = sections.filter((section) => !isCopied(section));

  return (
    <>
      {onCopy && showCopyAll && missing.length > 0 && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => onCopy(missing.map(copyOf))}
            className="h-8 px-3 rounded-[12px] border border-outline-variant bg-background text-[13px] font-medium text-on-surface hover:bg-surface-variant"
          >
            {t('semester_review.notes_copy_all')}
          </button>
        </div>
      )}
      {sections.map((section, index) => {
        const copied = isCopied(section);
        return (
          <details key={index} open className="group rounded-[12px] bg-surface-variant px-3 py-2.5 break-inside-avoid">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 text-sm font-semibold text-on-surface [&::-webkit-details-marker]:hidden">
              <ChevronRight className="w-4 h-4 shrink-0 text-on-surface-variant transition-transform group-open:rotate-90" aria-hidden="true" />
              <span className="min-w-0 flex-1">{shown(section)}</span>
              {onCopy && copied && (
                <span className="shrink-0 text-[11px] font-medium text-on-surface-variant">{fill(t('semester_review.notes_copied'), { term })}</span>
              )}
            </summary>
            {section.body && (
              <div className="mt-1 text-[13px] text-on-surface-variant">
                <NotesMarkdown markdown={section.body} />
              </div>
            )}
            {onCopy && !copied && (
              <button
                type="button"
                onClick={() => onCopy([copyOf(section)])}
                className="mt-2 min-h-8 w-full rounded-[10px] border border-outline-variant bg-background px-3 py-1.5 text-left text-[12px] font-medium leading-tight text-on-surface hover:bg-surface-variant"
              >
                {fill(t('semester_review.notes_copy_one'), { term })}
              </button>
            )}
          </details>
        );
      })}
    </>
  );
}
