import React, { useEffect, useRef, useState } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import { TaskItem } from '@tiptap/extension-task-item';
import { Placeholder } from '@tiptap/extension-placeholder';
import { Collaboration } from '@tiptap/extension-collaboration';
import { CollaborationCaret } from '@tiptap/extension-collaboration-caret';
import type { Awareness } from 'y-protocols/awareness';
import { Markdown } from 'tiptap-markdown';
import type * as Y from 'yjs';
import { Bold, CornerDownRight, Italic, List, ListChecks, ListOrdered, Quote, Strikethrough, Type } from 'lucide-react';
import { Highlight, HIGHLIGHT_COLORS } from '../../lib/highlight';
import { useLanguage } from '../LanguageProvider';
import { cn } from '../../lib/utils';
import { TightTaskList } from '../../lib/tightTaskList';
import { TabIndent } from '../../lib/tabIndent';
import { TaskDoneDate } from '../../lib/taskDoneDate';
import { TodoUpdate } from '../../lib/todoUpdate';
import { SECTION_NOTES_MAX } from '../../lib/data/semesterReview';
import { editorMarkdown, notesExtensions } from '../../lib/liveMarkdown';
import { registerPendingSave, trackSave } from '../../lib/pendingSaves';
import type { LiveUser } from '../../lib/reviewCollab';

// One section's team notes, written the way Coordination notes are: a rich-text
// (TipTap) editor whose own Markdown is what the app stores. A section with no
// notes yet starts blank; the page shows the last term's notes beside it.
//
// Saving is debounced while typing and flushed on leave, so a note is not lost
// by navigating away a moment after writing it.
//
// Given a live doc (`collab`), the editor binds to that doc's fragment, so
// teammates typing in the same box see each other's words as they go and
// nothing is lost when two write at once; `onSave` then keeps the stored copy
// in step with the live text, and `value` is only what that copy says.

const SAVE_DELAY = 1200;

/** Writes a section's Markdown; the page owns where it goes. */
export interface SaveNotes {
  (markdown: string): Promise<void>;
}

function ToolBtn({
  onClick,
  on,
  disabled,
  title,
  children,
}: {
  onClick: () => void;
  on?: boolean;
  disabled?: boolean;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={!!on}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn(
        'h-[30px] min-w-[30px] px-1.5 rounded-md inline-flex items-center justify-center transition-colors disabled:opacity-40 disabled:pointer-events-none',
        on ? 'bg-stage-accent-soft text-stage-accent' : 'text-on-surface-variant hover:bg-surface-variant hover:text-on-surface',
      )}
    >
      {children}
    </button>
  );
}

export default function SectionNotesEditor({
  value,
  onSave,
  placeholder,
  label,
  testId,
  max = SECTION_NOTES_MAX,
  collab,
}: {
  /** The saved Markdown for this term's section. */
  value: string;
  onSave: SaveNotes;
  placeholder: string;
  /** What the editor writes: the section's name, for the toolbar's controls. */
  label: string;
  testId?: string;
  /** The longest Markdown the page may save; a meeting's notes run longer than
   *  a section's. */
  max?: number;
  /** The live doc and the fragment in it this box writes, for co-editing;
   *  with `awareness` and `user`, teammates' carets show in it as on The Board. */
  collab?: { doc: Y.Doc; field: string; awareness?: Awareness | null; user?: LiveUser | null };
}) {
  const { t } = useLanguage();
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const [, force] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<string | null>(null);
  const saved = useRef(value);
  const onSaveRef = useRef(onSave);
  useEffect(() => {
    onSaveRef.current = onSave;
  });

  const save = (md: string): Promise<void> | undefined => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    pending.current = null;
    if (md === saved.current) return;
    setState('saving');
    return trackSave(onSaveRef.current(md))
      .then(() => {
        saved.current = md;
        setState('saved');
      })
      .catch(() => {
        // Keep the draft: leaving the box (or the page) tries once more with
        // whatever the editor holds, unless newer typing already replaced it.
        if (pending.current === null) pending.current = md;
        setState('failed');
      });
  };

  const schedule = (md: string) => {
    pending.current = md;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => save(md), SAVE_DELAY);
  };

  const editor = useEditor(
    {
      extensions: collab
        ? [
            // Yjs owns undo in a live box, as on The Board.
            ...notesExtensions(),
            // A selection indents; Tab at a caret still moves on to the next box.
            TabIndent.configure({ spacesAtCaret: false }),
            // Ticking a to-do stamps the day it was done.
            TaskDoneDate,
            // "Answer:" / "Update:" lines under a to-do.
            TodoUpdate,
            Placeholder.configure({ placeholder }),
            Collaboration.configure({ document: collab.doc, field: collab.field }),
            // Several boxes can share one doc (a section's cards), each on its
            // own fragment; a caret placed in another fragment never shows here.
            ...(collab.awareness && collab.user
              ? [CollaborationCaret.configure({ provider: { awareness: collab.awareness }, user: collab.user })]
              : []),
          ]
        : [
            StarterKit,
            Markdown.configure({ html: false, tightLists: true, linkify: true, transformPastedText: true }),
            TightTaskList,
            TaskItem.configure({ nested: true }),
            Highlight,
            TabIndent.configure({ spacesAtCaret: false }),
            TaskDoneDate,
            TodoUpdate,
            Placeholder.configure({ placeholder }),
          ],
      editorProps: {
        attributes: { class: 'bdoc-prose bdoc-prose-section outline-none', spellcheck: 'false' },
        handleDOMEvents: {
          blur: () => {
            if (pending.current !== null) save(pending.current);
            return false;
          },
        },
      },
      onCreate: ({ editor: ed }) => {
        // A live box opens on what its doc holds; the page seeded it.
        if (!collab && ed.isEmpty && value) ed.commands.setContent(value);
      },
      onUpdate: ({ editor: ed, transaction }) => {
        if (!transaction.docChanged) return;
        const md = editorMarkdown(ed);
        // Markdown's own parsers may pad; an empty document is no note at all.
        schedule(ed.isEmpty ? '' : md.slice(0, max));
      },
    },
    [collab?.doc, collab?.field],
  );

  // Toolbar buttons read the selection's marks, so follow every transaction.
  useEffect(() => {
    if (!editor) return;
    const f = () => force((n) => n + 1);
    editor.on('transaction', f);
    return () => {
      editor.off('transaction', f);
    };
  }, [editor]);

  // A teammate's save (or a term change) arrives through the subscription: show
  // it unless this editor is where the typing is happening. Nothing pending from
  // the old text may be written afterwards into what is now shown.
  useEffect(() => {
    if (!editor || value === saved.current) return;
    // A live box shows the live text; the stored copy follows it, not the other way.
    if (collab) {
      saved.current = value;
      return;
    }
    if (editor.isFocused) return;
    saved.current = value;
    pending.current = null;
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (editorMarkdown(editor) !== value) editor.commands.setContent(value);
  }, [editor, value, collab]);

  // Leaving the page saves whatever is still waiting.
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (pending.current !== null) void trackSave(onSaveRef.current(pending.current)).catch(() => undefined);
    },
    [],
  );

  // A reload (the app picking up a release) or closing the tab sends the
  // waiting text first, instead of dropping it.
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  useEffect(
    () =>
      registerPendingSave({
        pending: () => pending.current !== null,
        flush: () => (pending.current !== null ? saveRef.current(pending.current) : undefined),
      }),
    [],
  );

  const chain = () => editor!.chain().focus();

  return (
    <div className="rounded-[14px] border border-outline-variant bg-background" data-testid={testId}>
      <div
        className="flex flex-wrap items-center gap-0.5 border-b border-outline-variant px-1.5 py-1"
        role="toolbar"
        aria-label={label}
      >
        {editor && (
          <>
            <ToolBtn title={t('semester_review.body')} on={editor.isActive('paragraph')} onClick={() => chain().setParagraph().run()}>
              <Type className="w-4 h-4" />
            </ToolBtn>
            {/* `## ` starts a sub-section of the notes, so a heading inside one is H3. */}
            <ToolBtn title={t('semester_review.heading')} on={editor.isActive('heading', { level: 3 })} onClick={() => chain().toggleHeading({ level: 3 }).run()}>
              <span className="text-xs font-semibold">H3</span>
            </ToolBtn>
            <span className="w-px h-5 bg-outline-variant mx-1.5" />
            <ToolBtn title={t('semester_review.bold')} on={editor.isActive('bold')} onClick={() => chain().toggleBold().run()}>
              <Bold className="w-4 h-4" />
            </ToolBtn>
            <ToolBtn title={t('semester_review.italic')} on={editor.isActive('italic')} onClick={() => chain().toggleItalic().run()}>
              <Italic className="w-4 h-4" />
            </ToolBtn>
            <ToolBtn title={t('semester_review.strikethrough')} on={editor.isActive('strike')} onClick={() => chain().toggleStrike().run()}>
              <Strikethrough className="w-4 h-4" />
            </ToolBtn>
            {HIGHLIGHT_COLORS.map((color) => (
              <ToolBtn
                key={color}
                title={t(`semester_review.highlight_${color}`)}
                on={editor.isActive('highlight', { color })}
                onClick={() => chain().toggleHighlight({ color }).run()}
              >
                <span className="hl-swatch" data-color={color} aria-hidden="true" />
              </ToolBtn>
            ))}
            <span className="w-px h-5 bg-outline-variant mx-1.5" />
            <ToolBtn title={t('semester_review.bulleted_list')} on={editor.isActive('bulletList')} onClick={() => chain().toggleBulletList().run()}>
              <List className="w-4 h-4" />
            </ToolBtn>
            <ToolBtn title={t('semester_review.numbered_list')} on={editor.isActive('orderedList')} onClick={() => chain().toggleOrderedList().run()}>
              <ListOrdered className="w-4 h-4" />
            </ToolBtn>
            <ToolBtn title={t('semester_review.checklist')} on={editor.isActive('taskList')} onClick={() => chain().toggleTaskList().run()}>
              <ListChecks className="w-4 h-4" />
            </ToolBtn>
            {/* Under the to-do the caret is in: "Answer: " for a question, else "Update: ". */}
            <ToolBtn
              title={t('semester_review.add_todo_update')}
              disabled={!editor.can().addTodoUpdate()}
              onClick={() => chain().addTodoUpdate().run()}
            >
              <CornerDownRight className="w-4 h-4" />
            </ToolBtn>
            <ToolBtn title={t('semester_review.quote')} on={editor.isActive('blockquote')} onClick={() => chain().toggleBlockquote().run()}>
              <Quote className="w-4 h-4" />
            </ToolBtn>
          </>
        )}
        {state !== 'idle' && (
          <span
            role="status"
            aria-live="polite"
            className={cn(
              'ml-auto text-[11px] whitespace-nowrap',
              state === 'failed' ? 'text-error' : 'text-on-surface-variant',
            )}
          >
            {state === 'saving'
              ? t('semester_review.saving')
              : state === 'saved'
                ? t('semester_review.saved')
                : t('semester_review.save_failed')}
          </span>
        )}
      </div>
      <EditorContent editor={editor} className="px-3 py-2 text-sm" />
    </div>
  );
}
