// Markdown in and out of a Yjs fragment that a live (collaborative) TipTap
// editor binds to. A section's sub-sections and a meeting's notes are each a
// Y.XmlFragment in a live doc; filling one from the stored Markdown (the first
// live open, or a connector edit) runs it through the same editor schema the
// page's editor uses, mounted on a detached element, so the fragment holds
// exactly what typing it would have produced.

import { Editor, type Extensions } from '@tiptap/core';
import { StarterKit } from '@tiptap/starter-kit';
import { TaskItem } from '@tiptap/extension-task-item';
import { Collaboration } from '@tiptap/extension-collaboration';
import { Markdown } from 'tiptap-markdown';
import type * as Y from 'yjs';
import { TightTaskList } from './tightTaskList';
import { Highlight } from './highlight';

/** The notes editor's schema, shared by the page's editor and the helper here. */
export const notesExtensions = (): Extensions => [
  StarterKit.configure({ undoRedo: false }),
  Markdown.configure({ html: false, tightLists: true, linkify: true, transformPastedText: true }),
  TightTaskList,
  TaskItem.configure({ nested: true }),
  Highlight,
];

export const editorMarkdown = (ed: Editor): string =>
  (ed.storage as unknown as { markdown: { getMarkdown: () => string } }).markdown.getMarkdown();

/** Replaces what the fragment `field` of `doc` holds with `md`. */
export function setFragmentMarkdown(doc: Y.Doc, field: string, md: string): void {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: [...notesExtensions(), Collaboration.configure({ document: doc, field })],
  });
  try {
    editor.commands.setContent(md);
  } finally {
    editor.destroy();
  }
}

/** The Markdown the fragment `field` of `doc` holds. */
export function fragmentMarkdown(doc: Y.Doc, field: string): string {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: [...notesExtensions(), Collaboration.configure({ document: doc, field })],
  });
  try {
    return editor.isEmpty ? '' : editorMarkdown(editor);
  } finally {
    editor.destroy();
  }
}
