// A plain text box bound to a Y.Text, for the Semester Review's student notes:
// the box's own edits become the smallest Y.Text change that makes them, so a
// teammate typing elsewhere in the same box keeps their words, and a
// teammate's change moves this box's caret along with the text around it.

import type * as Y from 'yjs';

/** The edit that turns `prev` into `next`: the span of `prev` it replaces and
 *  what replaces it. */
export function textEdit(prev: string, next: string): { start: number; removed: number; inserted: string } {
  let start = 0;
  while (start < prev.length && start < next.length && prev[start] === next[start]) start++;
  let endPrev = prev.length;
  let endNext = next.length;
  while (endPrev > start && endNext > start && prev[endPrev - 1] === next[endNext - 1]) {
    endPrev--;
    endNext--;
  }
  return { start, removed: endPrev - start, inserted: next.slice(start, endNext) };
}

/** Applies the box's change from `prev` to `next` to `text`. Positions past
 *  the live text's end (it changed under the box) land at its end. */
export function applyTextEdit(text: Y.Text, prev: string, next: string): void {
  const { start, removed, inserted } = textEdit(prev, next);
  if (!removed && !inserted) return;
  const run = () => {
    const at = Math.min(start, text.length);
    const cut = Math.min(removed, text.length - at);
    if (cut > 0) text.delete(at, cut);
    if (inserted) text.insert(at, inserted);
  };
  if (text.doc) text.doc.transact(run);
  else run();
}

/** Where a caret at `index` lands after a change described by a Y.Text delta
 *  (retain / insert / delete over the old text). */
export function mapIndex(
  delta: ReadonlyArray<{ retain?: number; insert?: unknown; delete?: number }>,
  index: number,
): number {
  let old = 0;
  let shift = 0;
  for (const op of delta) {
    if (old > index) break;
    if (op.retain) {
      old += op.retain;
    } else if (op.insert !== undefined) {
      // Text typed at or before the caret pushes it along.
      if (old <= index) shift += typeof op.insert === 'string' ? op.insert.length : 1;
    } else if (op.delete) {
      shift -= Math.min(op.delete, Math.max(0, index - old));
      old += op.delete;
    }
  }
  return Math.max(0, index + shift);
}
