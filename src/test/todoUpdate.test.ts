// A to-do in the Semester Review notes can carry a quick update under it: an
// indented bullet that starts with "Answer:" or "Update:" (#todo-updates).
//
//   - [ ] Ask Grace whether she registered?
//     - Answer: one class, evenings
//
// It is plain Markdown, so the connector and a teammate typing by hand write it
// the same way the editor's button does. These run a real TipTap editor.
import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import * as Y from 'yjs';
import { editorMarkdown, fragmentMarkdown, notesExtensions, setFragmentMarkdown } from '../lib/liveMarkdown';
import { TaskDoneDate } from '../lib/taskDoneDate';
import { TodoUpdate, updateLabelFor } from '../lib/todoUpdate';
import { isUpdateText } from '../lib/remarkTodoUpdates';

const TODAY = '2026-12-16';
const editors: Editor[] = [];

function make(content: string) {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: [...notesExtensions(), TaskDoneDate.configure({ today: () => TODAY }), TodoUpdate],
    content,
  });
  editors.push(editor);
  return editor;
}

/** Puts the caret at the end of the first text that contains `text`. */
function caretAfter(editor: Editor, text: string) {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text!.includes(text)) at = pos + node.text!.indexOf(text) + text.length;
  });
  if (at < 0) throw new Error(`no "${text}" in the doc`);
  editor.commands.setTextSelection(at);
}

afterEach(() => {
  while (editors.length) editors.pop()!.destroy();
});

describe('the update label', () => {
  it('is "Answer" for a to-do that asks a question, "Update" for any other', () => {
    expect(updateLabelFor('Ask Grace whether she registered?')).toBe('Answer');
    expect(updateLabelFor(`Ask Grace whether she registered? ✅ ${TODAY}`)).toBe('Answer');
    expect(updateLabelFor('Submit the room paperwork')).toBe('Update');
  });

  it('is recognised however it is capitalised, with the colon', () => {
    expect(isUpdateText('Answer: one class')).toBe(true);
    expect(isUpdateText('update: sent Dec 16')).toBe(true);
    expect(isUpdateText('ANSWER:yes')).toBe(true);
    expect(isUpdateText('Answered the call')).toBe(false);
    expect(isUpdateText('Updates to the plan')).toBe(false);
  });
});

describe('an update under a to-do, as Markdown', () => {
  const md = '- [ ] Ask Grace whether she registered?\n  - Answer: one class, evenings\n- [ ] Book tours';

  it('loads and saves unchanged in the editor', () => {
    expect(editorMarkdown(make(md))).toBe(md);
  });

  it('survives the connector write path (stored Markdown into the live doc and back)', () => {
    const doc = new Y.Doc();
    setFragmentMarkdown(doc, 'notes', md);
    expect(fragmentMarkdown(doc, 'notes')).toBe(md);
  });
});

describe('adding an update with the button', () => {
  it('adds "Answer: " under a question and leaves the caret after it', () => {
    const editor = make('- [ ] Ask Grace whether she registered?\n- [ ] Book tours');
    caretAfter(editor, 'registered');
    expect(editor.commands.addTodoUpdate()).toBe(true);
    editor.commands.insertContent('one class');
    expect(editorMarkdown(editor)).toBe(
      '- [ ] Ask Grace whether she registered?\n  - Answer: one class\n- [ ] Book tours',
    );
  });

  it('adds "Update: " under any other to-do', () => {
    const editor = make('- [ ] Submit the room paperwork');
    caretAfter(editor, 'room');
    editor.commands.addTodoUpdate();
    editor.commands.insertContent('sent to Edgar');
    expect(editorMarkdown(editor)).toBe('- [ ] Submit the room paperwork\n  - Update: sent to Edgar');
  });

  it('adds a later update after the earlier ones', () => {
    const editor = make('- [ ] Submit the room paperwork\n  - Update: sent to Edgar');
    caretAfter(editor, 'room');
    editor.commands.addTodoUpdate();
    editor.commands.insertContent('approved');
    expect(editorMarkdown(editor)).toBe(
      '- [ ] Submit the room paperwork\n  - Update: sent to Edgar\n  - Update: approved',
    );
  });

  it('works from inside an earlier update too, adding to the same to-do', () => {
    const editor = make('- [ ] Ask Grace?\n  - Answer: maybe');
    caretAfter(editor, 'maybe');
    editor.commands.addTodoUpdate();
    editor.commands.insertContent('yes, one class');
    expect(editorMarkdown(editor)).toBe('- [ ] Ask Grace?\n  - Answer: maybe\n  - Answer: yes, one class');
  });

  it('does nothing outside a to-do', () => {
    const editor = make('Just a line\n\n- a bullet');
    caretAfter(editor, 'Just');
    expect(editor.commands.addTodoUpdate()).toBe(false);
    expect(editorMarkdown(editor)).toBe('Just a line\n\n- a bullet');
  });
});

describe('how an update reads in the editor', () => {
  it('marks the update line and its label', () => {
    const editor = make('- [ ] Ask Grace?\n  - Answer: one class');
    const li = editor.view.dom.querySelector('li.todo-update');
    expect(li).not.toBeNull();
    expect(li!.querySelector('.todo-update-label')?.textContent).toBe('Answer:');
  });

  it('leaves an "Update:" bullet that is not under a to-do alone', () => {
    const editor = make('- Update: the plan changed');
    expect(editor.view.dom.querySelector('.todo-update')).toBeNull();
  });

  it('ticking the to-do stamps its own line, not the update', () => {
    const editor = make('- [ ] Ask Grace?\n  - Answer: one class');
    const box = editor.view.dom.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    expect(editorMarkdown(editor)).toBe(`- [x] Ask Grace? ✅ ${TODAY}\n  - Answer: one class`);
  });
});
