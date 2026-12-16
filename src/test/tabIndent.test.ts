// Tab / Shift-Tab over a selection, on a *real* TipTap editor with the notes
// editors' schema: every line the selection touches moves one step, the way a
// code editor indents a block of lines.
import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TaskItem } from '@tiptap/extension-task-item';
import type { Node as PMNode } from '@tiptap/pm/model';
import { TightTaskList } from '../lib/tightTaskList';
import { TabIndent, indentSelection } from '../lib/tabIndent';

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

function make(content: string, spacesAtCaret = true) {
  editor = new Editor({
    element: document.createElement('div'),
    extensions: [
      StarterKit.configure({ undoRedo: false }),
      TightTaskList,
      TaskItem.configure({ nested: true }),
      TabIndent.configure({ spacesAtCaret }),
    ],
    content,
  });
  return editor;
}

/** The page as lines: list items as "- text" (or "[ ] text"), two spaces per level. */
function outline(ed: Editor): string[] {
  const lines: string[] = [];
  const walk = (node: PMNode, depth: number) => {
    node.forEach((child) => {
      const name = child.type.name;
      if (name === 'listItem' || name === 'taskItem') {
        const mark = name === 'taskItem' ? '[ ]' : '-';
        lines.push(`${'  '.repeat(depth)}${mark} ${child.firstChild?.textContent ?? ''}`);
        child.forEach((inner) => {
          if (inner.type.name.endsWith('List')) walk(inner, depth + 1);
        });
      } else if (name.endsWith('List')) {
        walk(child, depth);
      } else if (child.isTextblock) {
        lines.push(child.textContent);
      } else {
        walk(child, depth);
      }
    });
  };
  walk(ed.state.doc, 0);
  // The editor keeps an empty paragraph after a trailing list; it is not a line of the note.
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Where the text `s` starts in the document. */
function textPos(ed: Editor, s: string): number {
  let at = -1;
  ed.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text!.includes(s)) at = pos + node.text!.indexOf(s);
  });
  return at;
}

/** Selects from the start of the text `a` to the end of the text `b`. */
function select(ed: Editor, a: string, b: string) {
  let from = -1;
  let to = -1;
  ed.state.doc.descendants((node, pos) => {
    if (!node.isText) return;
    const at = node.text!.indexOf(a);
    if (from < 0 && at >= 0) from = pos + at;
    const bt = node.text!.indexOf(b);
    if (bt >= 0) to = pos + bt + b.length;
  });
  ed.commands.setTextSelection({ from, to });
}

function press(ed: Editor, shiftKey = false) {
  const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
  ed.view.dom.dispatchEvent(event);
  return event.defaultPrevented;
}

const ul = (...items: string[]) => `<ul>${items.join('')}</ul>`;
const li = (text: string, nested = '') => `<li><p>${text}</p>${nested}</li>`;

describe('Tab over a selection', () => {
  it('nests a whole selected list under its first item, which has nothing to nest under', () => {
    const ed = make(ul(li('one'), li('two'), li('three')));
    select(ed, 'one', 'three');
    expect(press(ed)).toBe(true);
    expect(outline(ed)).toEqual(['- one', '  - two', '  - three']);
  });

  it('moves each selected run of items one level in, children along', () => {
    const ed = make(ul(li('one'), li('two', ul(li('two-a'))), li('three')));
    select(ed, 'two', 'three');
    indentSelection(ed);
    expect(outline(ed)).toEqual(['- one', '  - two', '    - two-a', '  - three']);
  });

  it('indents the nested items when only a first item and its children are touched', () => {
    const ed = make(ul(li('one', ul(li('a'), li('b')))));
    select(ed, 'one', 'b');
    indentSelection(ed);
    expect(outline(ed)).toEqual(['- one', '  - a', '    - b']);
  });

  it('indents checklist items as checklist items', () => {
    const ed = make(
      '<ul data-type="taskList">' +
        '<li data-type="taskItem" data-checked="false"><p>call</p></li>' +
        '<li data-type="taskItem" data-checked="false"><p>text</p></li>' +
        '<li data-type="taskItem" data-checked="false"><p>visit</p></li>' +
        '</ul>',
    );
    select(ed, 'call', 'visit');
    expect(press(ed)).toBe(true);
    expect(outline(ed)).toEqual(['[ ] call', '  [ ] text', '  [ ] visit']);
    select(ed, 'call', 'visit');
    expect(press(ed, true)).toBe(true);
    expect(outline(ed)).toEqual(['[ ] call', '[ ] text', '[ ] visit']);
  });

  it('gives each plain line two spaces, hard-break lines included', () => {
    const ed = make('<p>first</p><p>second<br>third</p>');
    select(ed, 'first', 'third');
    expect(press(ed)).toBe(true);
    expect(ed.state.doc.textBetween(0, ed.state.doc.content.size, '|', '/')).toBe('  first|  second/  third');
  });

  it('handles plain lines and a list in one selection', () => {
    const ed = make(`<p>intro</p>${ul(li('one'), li('two'))}`);
    select(ed, 'intro', 'two');
    indentSelection(ed);
    expect(outline(ed)).toEqual(['  intro', '- one', '  - two']);
  });

  it('keeps the selection on the same text after moving it', () => {
    const ed = make(ul(li('one'), li('two'), li('three')));
    select(ed, 'two', 'three');
    indentSelection(ed);
    const { from, to } = ed.state.selection;
    expect(ed.state.doc.textBetween(from, to, '|')).toBe('two|three');
  });

  it('leaves the next block alone when the selection ends at its start', () => {
    const ed = make(ul(li('one'), li('two'), li('three')));
    let from = -1;
    let to = -1;
    ed.state.doc.descendants((node, pos) => {
      if (!node.isText) return;
      if (node.text === 'two') from = pos;
      if (node.text === 'three') to = pos;
    });
    ed.commands.setTextSelection({ from, to });
    indentSelection(ed);
    expect(outline(ed)).toEqual(['- one', '  - two', '- three']);
  });

  it('indents only the selected nested item, never its parent', () => {
    const ed = make(ul(li('one'), li('two', ul(li('two-a'), li('two-b'))), li('three')));
    select(ed, 'two-b', 'two-b');
    indentSelection(ed);
    expect(outline(ed)).toEqual(['- one', '- two', '  - two-a', '    - two-b', '- three']);
  });

  it('indents only the selected hard-break line', () => {
    const ed = make('<p>first<br>second<br>third</p>');
    select(ed, 'second', 'second');
    indentSelection(ed);
    expect(ed.state.doc.textBetween(0, ed.state.doc.content.size, '|', '/')).toBe('first/  second/third');
  });
});

describe('Shift-Tab over a selection', () => {
  it('moves nested items out one level and leaves top-level items as they are', () => {
    const ed = make(ul(li('one', ul(li('a'), li('b'))), li('two')));
    select(ed, 'one', 'two');
    expect(press(ed, true)).toBe(true);
    expect(outline(ed)).toEqual(['- one', '- a', '- b', '- two']);
  });

  it('keeps the key on a top-level selection with nothing to move out', () => {
    const ed = make(ul(li('one'), li('two')));
    select(ed, 'one', 'two');
    expect(press(ed, true)).toBe(true);
    expect(outline(ed)).toEqual(['- one', '- two']);
  });

  it('takes back up to two leading spaces from each plain line', () => {
    const ed = make('<p>first</p><p>second</p><p>third</p>');
    // HTML drops leading spaces, so type them in.
    ed.view.dispatch(ed.state.tr.insertText(' ', textPos(ed, 'second')).insertText('  ', textPos(ed, 'first')));
    expect(outline(ed)).toEqual(['  first', ' second', 'third']);
    select(ed, 'first', 'third');
    indentSelection(ed, { outdent: true });
    expect(outline(ed)).toEqual(['first', 'second', 'third']);
  });

  it('reverses a Tab', () => {
    const ed = make(ul(li('one'), li('two', ul(li('two-a'))), li('three')));
    select(ed, 'one', 'three');
    indentSelection(ed);
    select(ed, 'one', 'three');
    indentSelection(ed, { outdent: true });
    expect(outline(ed)).toEqual(['- one', '- two', '  - two-a', '- three']);
  });
});

describe('Tab at a caret', () => {
  it('types two spaces in a plain line when spacesAtCaret is on', () => {
    const ed = make('<p>note</p>');
    ed.commands.setTextSelection(1);
    expect(press(ed)).toBe(true);
    expect(outline(ed)).toEqual(['  note']);
    expect(press(ed, true)).toBe(true);
    expect(outline(ed)).toEqual(['note']);
  });

  it('lets Tab move on to the next control when spacesAtCaret is off', () => {
    const ed = make('<p>note</p>', false);
    ed.commands.setTextSelection(1);
    expect(press(ed)).toBe(false);
    expect(outline(ed)).toEqual(['note']);
  });

  it('leaves a caret in a list to the list item', () => {
    const ed = make(ul(li('one'), li('two')));
    ed.commands.setTextSelection(textPos(ed, 'two'));
    expect(indentSelection(ed)).toBe(false);
    expect(press(ed)).toBe(true);
    expect(outline(ed)).toEqual(['- one', '  - two']);
  });
});
