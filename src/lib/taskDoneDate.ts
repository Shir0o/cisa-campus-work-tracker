// A to-do in the notes remembers the day it was done: ticking a checklist
// line's box adds " ✅ YYYY-MM-DD" to the end of its text, and unticking it
// takes that off again. The stamp is plain text in the line, so it is stored
// in the Markdown, read by the connector and kept by a live doc like any word.
//
// Only a tick of the box counts (TipTap's task item flips `checked` with one
// setNodeMarkup step). Lines that arrive already ticked — loaded Markdown, a
// connector edit, a teammate's change coming through the live doc — are left
// as they are, so a teammate's editor never stamps a line a second time.

import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { ReplaceAroundStep } from '@tiptap/pm/transform';
import { todayISO } from './board';

/** The stamp a line gets on the day `iso` (yyyy-MM-dd). */
export const doneTag = (iso: string): string => ` ✅ ${iso}`;

/** A stamp at the end of a line's text, with the space before it. */
const DONE_TAG_AT_END = /\s*✅ \d{4}-\d{2}-\d{2}$/u;

/** A change from a teammate, applied by the live doc's sync plugin. */
const fromLiveDoc = (tr: Transaction) => {
  const meta = tr.getMeta('y-sync$') as { isChangeOrigin?: boolean } | undefined;
  return !!meta?.isChangeOrigin;
};

/** The task items whose box this transaction ticked or unticked: where each
 *  sits after the transaction, and its new state. */
function toggled(tr: Transaction): { pos: number; checked: boolean }[] {
  const out: { pos: number; checked: boolean }[] = [];
  tr.steps.forEach((step, i) => {
    if (!(step instanceof ReplaceAroundStep)) return;
    const { from, to, gapFrom, gapTo, slice, insert } = step as unknown as {
      from: number;
      to: number;
      gapFrom: number;
      gapTo: number;
      slice: { content: { childCount: number; firstChild: { type: { name: string }; attrs: Record<string, unknown> } | null } };
      insert: number;
    };
    // setNodeMarkup: the same node, wrapped anew around its own content.
    if (gapFrom !== from + 1 || gapTo !== to - 1 || insert !== 1 || slice.content.childCount !== 1) return;
    const before = tr.docs[i].nodeAt(from);
    const after = slice.content.firstChild;
    if (before?.type.name !== 'taskItem' || after?.type.name !== 'taskItem') return;
    if (!!before.attrs.checked === !!after.attrs.checked) return;
    out.push({ pos: tr.mapping.slice(i + 1).map(from), checked: !!after.attrs.checked });
  });
  return out;
}

export interface TaskDoneDateOptions {
  /** Today's date as yyyy-MM-dd, on this device's clock. */
  today: () => string;
}

export const TaskDoneDate = Extension.create<TaskDoneDateOptions>({
  name: 'taskDoneDate',

  addOptions() {
    return { today: todayISO };
  },

  addProseMirrorPlugins() {
    const { today } = this.options;
    return [
      new Plugin({
        key: new PluginKey('taskDoneDate'),
        appendTransaction: (transactions, _old, state) => {
          let found: { pos: number; checked: boolean }[] = [];
          transactions.forEach((tr, k) => {
            if (fromLiveDoc(tr)) return;
            const later = transactions.slice(k + 1);
            for (const t of toggled(tr)) {
              const pos = later.reduce((p, next) => next.mapping.map(p), t.pos);
              found = found.filter((f) => f.pos !== pos).concat({ pos, checked: t.checked });
            }
          });
          if (!found.length) return null;

          const tr = state.tr;
          // From the bottom up, so a stamp doesn't move the lines still to do.
          for (const { pos, checked } of found.sort((x, y) => y.pos - x.pos)) {
            const item = state.doc.nodeAt(pos);
            if (item?.type.name !== 'taskItem' || !!item.attrs.checked !== checked) continue;
            const line = item.firstChild;
            if (!line?.isTextblock || !line.textContent.trim()) continue;
            const end = pos + 2 + line.content.size;
            const last = line.lastChild;
            const old = last?.isText ? DONE_TAG_AT_END.exec(last.text ?? '') : null;
            // Strip an old stamp first; the text before it is what the line says.
            if (old && old[0].length < line.textContent.length) tr.delete(end - old[0].length, end);
            if (checked) tr.insert(tr.mapping.map(end), state.schema.text(doneTag(today())));
          }
          return tr.docChanged ? tr : null;
        },
      }),
    ];
  },
});
