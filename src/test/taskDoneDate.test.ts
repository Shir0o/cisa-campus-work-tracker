// To-dos in the Semester Review notes stamp the day they were ticked (#todo-dates):
// ticking a checklist line adds " ✅ YYYY-MM-DD" to its end, unticking takes it
// off. These run a real TipTap editor (and two live ones on synced Yjs docs),
// because what matters is the Markdown that gets stored and what a teammate sees.
import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { Collaboration } from '@tiptap/extension-collaboration';
import * as Y from 'yjs';
import { editorMarkdown, fragmentMarkdown, notesExtensions, setFragmentMarkdown } from '../lib/liveMarkdown';
import { TaskDoneDate, doneTag } from '../lib/taskDoneDate';

const TODAY = '2026-12-16';
const editors: Editor[] = [];

function make(content?: string, extra: Editor['options']['extensions'] = []) {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: [...notesExtensions(), TaskDoneDate.configure({ today: () => TODAY }), ...extra],
    ...(content !== undefined ? { content } : {}),
  });
  editors.push(editor);
  return editor;
}

/** The task items' positions, in document order. */
function taskItems(editor: Editor): number[] {
  const out: number[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'taskItem') out.push(pos);
  });
  return out;
}

/** Ticks or unticks the `n`th checkbox the way its box does: by clicking it. */
function click(editor: Editor, n: number) {
  const box = editor.view.dom.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[n];
  box.checked = !box.checked;
  box.dispatchEvent(new Event('change', { bubbles: true }));
}

afterEach(() => {
  while (editors.length) editors.pop()!.destroy();
});

describe('doneTag', () => {
  it('is the ✅ mark and the ISO day, after a space', () => {
    expect(doneTag('2026-12-16')).toBe(' ✅ 2026-12-16');
  });
});

describe('ticking a to-do in the notes', () => {
  it('adds the day it was ticked to the end of the line', () => {
    const editor = make('- [ ] Call Abel\n- [ ] Book tours');
    click(editor, 0);
    expect(editorMarkdown(editor)).toBe(`- [x] Call Abel ✅ ${TODAY}\n- [ ] Book tours`);
  });

  it('takes the day off again when unticked', () => {
    const editor = make('- [ ] Call Abel');
    click(editor, 0);
    click(editor, 0);
    expect(editorMarkdown(editor)).toBe('- [ ] Call Abel');
  });

  it('unticking a line stamped earlier removes that stamp', () => {
    const editor = make('- [x] Call Abel ✅ 2026-12-08');
    click(editor, 0);
    expect(editorMarkdown(editor)).toBe('- [ ] Call Abel');
  });

  it('re-ticking a line that kept an old stamp writes only today', () => {
    const editor = make('- [ ] Call Abel ✅ 2026-12-08');
    click(editor, 0);
    expect(editorMarkdown(editor)).toBe(`- [x] Call Abel ✅ ${TODAY}`);
  });

  it('leaves the stamp out of a bold ending', () => {
    const editor = make('- [ ] Call **Abel**');
    click(editor, 0);
    expect(editorMarkdown(editor)).toBe(`- [x] Call **Abel** ✅ ${TODAY}`);
  });

  it('stamps a nested to-do on its own line only', () => {
    const editor = make('- [ ] Visits\n  - [ ] Book UCI');
    click(editor, 1);
    expect(editorMarkdown(editor)).toBe(`- [ ] Visits\n  - [x] Book UCI ✅ ${TODAY}`);
  });

  it('does not stamp an empty to-do', () => {
    const editor = make();
    editor.commands.setContent({
      type: 'doc',
      content: [
        { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph' }] }] },
      ],
    });
    expect(taskItems(editor)).toHaveLength(1);
    click(editor, 0);
    expect(editor.state.doc.firstChild!.firstChild!.attrs.checked).toBe(true);
    expect(editor.state.doc.textContent).toBe('');
  });

  it('does not stamp lines that arrive already ticked', () => {
    const editor = make('- [ ] Call Abel');
    editor.commands.setContent('- [x] Call Abel\n- [x] Book tours');
    expect(editorMarkdown(editor)).toBe('- [x] Call Abel\n- [x] Book tours');
  });
});

describe('live co-editing', () => {
  it('a teammate sees one stamp, not one from each editor', () => {
    const a = new Y.Doc();
    const b = new Y.Doc();
    a.on('update', (u: Uint8Array, origin: unknown) => origin !== 'remote' && Y.applyUpdate(b, u, 'remote'));
    b.on('update', (u: Uint8Array, origin: unknown) => origin !== 'remote' && Y.applyUpdate(a, u, 'remote'));
    setFragmentMarkdown(a, 'notes', '- [ ] Call Abel');

    const mine = make(undefined, [Collaboration.configure({ document: a, field: 'notes' })]);
    const theirs = make(undefined, [Collaboration.configure({ document: b, field: 'notes' })]);
    expect(editorMarkdown(theirs)).toBe('- [ ] Call Abel');

    click(mine, 0);
    expect(editorMarkdown(mine)).toBe(`- [x] Call Abel ✅ ${TODAY}`);
    expect(editorMarkdown(theirs)).toBe(`- [x] Call Abel ✅ ${TODAY}`);
    expect(fragmentMarkdown(b, 'notes')).toBe(`- [x] Call Abel ✅ ${TODAY}`);
  });

  it('a connector edit with a stamped line lands in the live doc as written', () => {
    const doc = new Y.Doc();
    const md = `## To-dos\n\n- [x] Call Abel ✅ 2026-12-08\n- [ ] Book tours`;
    setFragmentMarkdown(doc, 'notes', md);
    expect(fragmentMarkdown(doc, 'notes')).toBe(md);
  });
});
