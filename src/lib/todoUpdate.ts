// Quick updates on to-dos in the notes editor (#todo-updates). An update is an
// indented bullet under a checklist line that starts with "Answer:" or
// "Update:" (the rule lives in `remarkTodoUpdates.ts`, which the read-only notes
// use). This extension gives the editor two things:
//
// - `addTodoUpdate()`: adds an update under the to-do the caret is in, labelled
//   "Answer:" when the to-do asks a question and "Update:" otherwise, and puts
//   the caret after the label.
// - A look: each update line and its label get a class, so they read as notes
//   on the to-do, not as more to-dos, and a ticked to-do's updates stay legible.
//
// Both write or style plain Markdown nodes only, so a live doc, the connector and
// someone typing the same words by hand all end up with the same notes.

import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { UPDATE_CLASS, UPDATE_LABEL, UPDATE_LABEL_CLASS } from './remarkTodoUpdates';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    todoUpdate: {
      /** Adds an update under the to-do the caret is in. */
      addTodoUpdate: () => ReturnType;
    };
  }
}

/** A ticked line's day stamp, which does not change what the line asks. */
const DONE_TAG_AT_END = /\s*✅ \d{4}-\d{2}-\d{2}$/u;

/** "Answer" for a to-do that asks a question, "Update" for any other. */
export const updateLabelFor = (todoText: string): 'Answer' | 'Update' =>
  todoText.replace(DONE_TAG_AT_END, '').trim().endsWith('?') ? 'Answer' : 'Update';

function decorate(doc: PMNode): DecorationSet {
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== 'taskItem') return true;
    node.forEach((child, offset) => {
      if (child.type.name !== 'bulletList') return;
      const listPos = pos + 1 + offset;
      child.forEach((li, liOffset) => {
        const para = li.firstChild;
        if (!para || para.type.name !== 'paragraph') return;
        const m = UPDATE_LABEL.exec(para.textContent);
        if (!m) return;
        const liPos = listPos + 1 + liOffset;
        decos.push(Decoration.node(liPos, liPos + li.nodeSize, { class: UPDATE_CLASS }));
        const textStart = liPos + 2;
        decos.push(Decoration.inline(textStart, textStart + m[0].length, { class: UPDATE_LABEL_CLASS }));
      });
    });
    return true;
  });
  return DecorationSet.create(doc, decos);
}

const key = new PluginKey<DecorationSet>('todoUpdate');

export const TodoUpdate = Extension.create({
  name: 'todoUpdate',

  addCommands() {
    return {
      addTodoUpdate:
        () =>
        ({ state, tr, dispatch }) => {
          const { $from } = state.selection;
          let depth = -1;
          for (let d = $from.depth; d > 0; d--) {
            if ($from.node(d).type.name === 'taskItem') {
              depth = d;
              break;
            }
          }
          if (depth < 0) return false;
          const { bulletList, listItem, paragraph } = state.schema.nodes;
          if (!bulletList || !listItem || !paragraph) return false;

          const todo = $from.node(depth);
          const todoPos = $from.before(depth);
          const text = `${updateLabelFor(todo.firstChild?.textContent ?? '')}: `;
          const item = listItem.create(null, paragraph.create(null, state.schema.text(text)));
          const end = todoPos + 1 + todo.content.size; // just inside the to-do's close

          let at: number;
          let node: PMNode;
          if (todo.lastChild?.type === bulletList) {
            at = end - 1; // just inside the updates list's close
            node = item;
          } else {
            at = end;
            node = bulletList.create(null, item);
          }
          if (!dispatch) return true;
          tr.insert(at, node);
          // Past the list's open (when new), the item's and the paragraph's, then the label.
          const caret = at + (node === item ? 0 : 1) + 2 + text.length;
          tr.setSelection(TextSelection.create(tr.doc, caret));
          dispatch(tr.scrollIntoView());
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_, state) => decorate(state.doc),
          apply: (tr, old) => (tr.docChanged ? decorate(tr.doc) : old),
        },
        props: {
          decorations: (state) => key.getState(state),
        },
      }),
    ];
  },
});
