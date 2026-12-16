import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SectionNotesEditor from '../components/semesterReview/SectionNotesEditor';

// A functional TipTap seam: the editor itself is mocked, but the component's
// own config callbacks run, so what it does with the editor's Markdown (and
// when it saves it) is what these tests assert.
const h = vi.hoisted(() => ({
  config: null as any,
  md: '',
  empty: false,
  editor: null as any,
  inTodo: false,
}));

vi.mock('../components/LanguageProvider', () => ({
  LanguageProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useLanguage: () => ({
    language: 'en',
    t: (key: string, fallback?: string) => fallback ?? key.replace('semester_review.', ''),
  }),
}));

vi.mock('../lib/data/semesterReview', () => ({ SECTION_NOTES_MAX: 20000 }));

vi.mock('@tiptap/react', () => ({
  useEditor: (config: any) => {
    h.config = config;
    if (!h.editor) {
      const chain: any = {};
      ['focus', 'setParagraph', 'toggleHeading', 'toggleBold', 'toggleItalic', 'toggleStrike', 'toggleHighlight', 'toggleBulletList', 'toggleOrderedList', 'toggleTaskList', 'toggleBlockquote', 'addTodoUpdate', 'run'].forEach(
        (name) => (chain[name] = vi.fn(() => chain)),
      );
      h.editor = {
        isEmpty: h.empty,
        isFocused: false,
        isActive: () => false,
        can: () => ({ addTodoUpdate: () => h.inTodo }),
        on: () => {},
        off: () => {},
        commands: { setContent: vi.fn() },
        chain: () => chain,
        storage: { markdown: { getMarkdown: () => h.md } },
      };
      config.onCreate?.({ editor: h.editor });
    }
    return h.editor;
  },
  EditorContent: () => <div data-testid="section-notes-editor" />,
}));

vi.mock('@tiptap/starter-kit', () => ({ StarterKit: {} }));
vi.mock('@tiptap/extension-task-item', () => ({ TaskItem: { configure: () => ({}) } }));
vi.mock('@tiptap/extension-placeholder', () => ({ Placeholder: { configure: () => ({}) } }));
vi.mock('tiptap-markdown', () => ({ Markdown: { configure: () => ({}) } }));
vi.mock('../lib/tightTaskList', () => ({ TightTaskList: {} }));
vi.mock('@tiptap/extension-collaboration', () => ({ Collaboration: { configure: () => ({}) } }));
vi.mock('../lib/liveMarkdown', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/liveMarkdown')>()),
  notesExtensions: () => [],
}));

function renderEditor(onSave = vi.fn().mockResolvedValue(undefined), value = '') {
  return render(
    <SectionNotesEditor value={value} onSave={onSave} label="Campus" placeholder="What the team learned…" testId="campus-editor" />,
  );
}

/** What TipTap does on every document change. */
function type(markdown: string, { empty = false } = {}) {
  h.md = markdown;
  h.editor.isEmpty = empty;
  act(() => {
    h.config.onUpdate({ editor: h.editor, transaction: { docChanged: true } });
  });
}

describe('SectionNotesEditor', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    h.md = '';
    h.empty = false;
    h.editor = null;
    h.config = null;
    h.inTodo = false;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders the Coordination notes formatting controls and the editable area', () => {
    renderEditor();
    for (const name of [
      'bold',
      'italic',
      'strikethrough',
      'highlight_yellow',
      'highlight_green',
      'highlight_blue',
      'highlight_pink',
      'bulleted_list',
      'numbered_list',
      'checklist',
      'quote',
      'heading',
      'body',
    ]) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(screen.getByTestId('section-notes-editor')).toBeInTheDocument();
  });

  it('applies a highlight color from the toolbar', () => {
    renderEditor();
    fireEvent.click(screen.getByRole('button', { name: 'highlight_green' }));
    expect(h.editor.chain().toggleHighlight).toHaveBeenCalledWith({ color: 'green' });
  });

  it('saves what was written as its Markdown, once typing pauses', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderEditor(onSave);

    type('- **Gospel night** grew\n- More follow-up');
    expect(onSave).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(1200);
    });
    expect(onSave).toHaveBeenCalledWith('- **Gospel night** grew\n- More follow-up');
  });

  it('does not write when the Markdown did not change', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderEditor(onSave, 'Already saved');

    type('Already saved');
    await act(async () => {
      vi.advanceTimersByTime(1200);
    });
    expect(onSave).not.toHaveBeenCalled();
  });

  it('clears the note when the editor is emptied', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderEditor(onSave, 'Old note');

    type('\n', { empty: true });
    await act(async () => {
      vi.advanceTimersByTime(1200);
    });
    expect(onSave).toHaveBeenCalledWith('');
  });

  it('shows the save state as it goes', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderEditor(onSave);

    type('Kept');
    await act(async () => {
      vi.advanceTimersByTime(1200);
    });
    expect(screen.getByRole('status')).toHaveTextContent('saved');
  });

  it('indents a selection with Tab but leaves Tab at a caret to move on', () => {
    renderEditor();
    const tab = h.config.extensions.find((e: any) => e?.name === 'tabIndent');
    expect(tab?.options.spacesAtCaret).toBe(false);
  });

  it('indents a selection the same way in a live box', () => {
    render(
      <SectionNotesEditor
        value=""
        onSave={vi.fn().mockResolvedValue(undefined)}
        label="Campus"
        placeholder="What the team learned…"
        testId="campus-editor"
        collab={{ doc: {} as any, field: 'campus' }}
      />,
    );
    const tab = h.config.extensions.find((e: any) => e?.name === 'tabIndent');
    expect(tab?.options.spacesAtCaret).toBe(false);
  });

  it('registers the highlight mark in a plain box', () => {
    renderEditor();
    expect(h.config.extensions.some((e: any) => e?.name === 'highlight')).toBe(true);
  });

  it('stamps the day a to-do is ticked, in a plain box and a live one', () => {
    renderEditor();
    expect(h.config.extensions.some((e: any) => e?.name === 'taskDoneDate')).toBe(true);
    h.editor = null;
    render(
      <SectionNotesEditor
        value=""
        onSave={vi.fn().mockResolvedValue(undefined)}
        label="Campus"
        placeholder="What the team learned…"
        collab={{ doc: {} as any, field: 'campus' }}
      />,
    );
    expect(h.config.extensions.some((e: any) => e?.name === 'taskDoneDate')).toBe(true);
  });

  it('adds a to-do update in a plain box and a live one', () => {
    renderEditor();
    expect(h.config.extensions.some((e: any) => e?.name === 'todoUpdate')).toBe(true);
    h.editor = null;
    render(
      <SectionNotesEditor
        value=""
        onSave={vi.fn().mockResolvedValue(undefined)}
        label="Campus"
        placeholder="What the team learned…"
        collab={{ doc: {} as any, field: 'campus' }}
      />,
    );
    expect(h.config.extensions.some((e: any) => e?.name === 'todoUpdate')).toBe(true);
  });

  it('offers the update button only inside a to-do', () => {
    h.inTodo = false;
    const { unmount } = renderEditor();
    const off = screen.getByRole('button', { name: 'add_todo_update' });
    expect(off).toBeDisabled();
    unmount();
    h.editor = null;
    h.inTodo = true;
    renderEditor();
    const on = screen.getByRole('button', { name: 'add_todo_update' });
    expect(on).toBeEnabled();
    fireEvent.click(on);
    expect(h.editor.chain().addTodoUpdate).toHaveBeenCalled();
  });

  it('seeds the saved note into the editor when the term loads it', () => {
    h.empty = true;
    renderEditor(vi.fn().mockResolvedValue(undefined), '**From last term**');
    expect(h.editor.commands.setContent).toHaveBeenCalledWith('**From last term**');
  });
});
