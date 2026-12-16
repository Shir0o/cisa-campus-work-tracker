import { Extension, type Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { EditorState, TextSelection, type Command, type Transaction } from '@tiptap/pm/state';
import { liftListItem, sinkListItem } from '@tiptap/pm/schema-list';

// Tab and Shift-Tab for the notes editors (Board pages and Semester Review),
// working the way a code editor does on a selection: every line the selection
// touches moves in (or out) one step. A bullet, numbered or checklist item
// moves one list level; a plain line moves two spaces. Tables keep Tab for
// moving between cells.

const LISTS = new Set(['bulletList', 'orderedList', 'taskList']);
const isList = (node: PMNode) => LISTS.has(node.type.name);

/** A selection that starts or ends in a table cell leaves Tab to the table. */
function inTable(state: EditorState): boolean {
  const { $from, $to } = state.selection;
  for (const $pos of [$from, $to]) {
    for (let d = $pos.depth; d > 0; d--) {
      if ($pos.node(d).type.spec.tableRole === 'table') return true;
    }
  }
  return false;
}

/** A run of sibling items in one list: the first and last item's positions. */
interface ItemRun {
  first: number;
  last: number;
}

/** Whether a node's own content overlaps the selection [from, to]. A selection
 *  ending at the content's start (or starting at its end) touches nothing in it. */
function overlaps(node: PMNode, pos: number, from: number, to: number): boolean {
  return pos + 1 < to && pos + node.nodeSize - 1 > from;
}

/** Whether the selection touches the item's own text, not only a nested list. */
function itemContentTouched(item: PMNode, itemPos: number, from: number, to: number): boolean {
  let touched = false;
  item.forEach((child, offset) => {
    if (isList(child)) return;
    if (overlaps(child, itemPos + 1 + offset, from, to)) touched = true;
  });
  return touched;
}

/** The direct children of `list` (at `listPos`) whose own content the range [from, to] touches. */
function touchedItems(list: PMNode, listPos: number, from: number, to: number) {
  const items: { node: PMNode; pos: number; index: number }[] = [];
  list.forEach((node, offset, index) => {
    const pos = listPos + 1 + offset;
    if (itemContentTouched(node, pos, from, to)) items.push({ node, pos, index });
  });
  return items;
}

/** Runs `visit` on each nested list whose content overlaps the selection. */
function eachTouchedChildList(
  list: PMNode,
  listPos: number,
  from: number,
  to: number,
  visit: (node: PMNode, pos: number) => void,
) {
  list.forEach((item, offset) => {
    const pos = listPos + 1 + offset;
    for (const child of childLists(item, pos)) {
      if (overlaps(child.node, child.pos, from, to)) visit(child.node, child.pos);
    }
  });
}

/** Lists nested directly inside an item. */
function childLists(item: PMNode, itemPos: number) {
  const lists: { node: PMNode; pos: number }[] = [];
  item.forEach((node, offset) => {
    if (isList(node)) lists.push({ node, pos: itemPos + 1 + offset });
  });
  return lists;
}

/**
 * The items to move one level in. The first item of a list has nothing to
 * nest under, so it stays put and the rest of the selection nests under it;
 * when it is the only item touched, its own nested items move instead.
 */
function runsToIndent(list: PMNode, listPos: number, from: number, to: number, out: ItemRun[]) {
  const items = touchedItems(list, listPos, from, to);
  if (!items.length) {
    // The selection is inside a nested list: move that list's items, not this one's.
    eachTouchedChildList(list, listPos, from, to, (child, pos) => runsToIndent(child, pos, from, to, out));
    return;
  }
  const movable = items[0].index === 0 ? items.slice(1) : items;
  if (movable.length) {
    out.push({ first: movable[0].pos, last: movable[movable.length - 1].pos });
    return;
  }
  for (const child of childLists(items[0].node, items[0].pos)) {
    runsToIndent(child.node, child.pos, from, to, out);
  }
}

/**
 * The items to move one level out. A nested run moves out together (its own
 * children come along); a top-level item has no level to leave, so it keeps
 * its bullet and only its selected nested items move out.
 */
function runsToOutdent(
  list: PMNode,
  listPos: number,
  from: number,
  to: number,
  nested: boolean,
  out: ItemRun[],
) {
  if (nested) {
    const items = touchedItems(list, listPos, from, to);
    if (items.length) {
      out.push({ first: items[0].pos, last: items[items.length - 1].pos });
      return;
    }
  }
  // A top-level item has no level to leave (and a nested list may hold the
  // selection): descend into each nested list the selection touches.
  eachTouchedChildList(list, listPos, from, to, (child, pos) => runsToOutdent(child, pos, from, to, true, out));
}

/** Where each plain line in [from, to] starts: textblocks outside lists and tables, and each hard break. */
function lineStarts(doc: PMNode, from: number, to: number, lists: { node: PMNode; pos: number }[]): number[] {
  const starts: number[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (isList(node)) {
      lists.push({ node, pos });
      return false;
    }
    if (node.type.spec.tableRole === 'table') return false;
    if (!node.isTextblock) return true;
    const textStart = pos + 1;
    const end = pos + node.nodeSize - 1;
    const addLine = (start: number, lineEnd: number) => {
      if (start < to && lineEnd > from) starts.push(start);
    };
    let lineStart = textStart;
    node.descendants((child, childPos) => {
      if (child.type.name === 'hardBreak') {
        const breakPos = textStart + childPos;
        addLine(lineStart, breakPos);
        lineStart = breakPos + child.nodeSize;
      }
    });
    addLine(lineStart, end);
    return false;
  });
  return [...new Set(starts)];
}

/** Runs a list command over one run of items, adding its steps to `tr`. */
function applyToRun(tr: Transaction, run: ItemRun, command: (state: EditorState) => boolean | void) {
  const first = tr.mapping.map(run.first + 2, 1);
  const last = tr.mapping.map(run.last + 2, 1);
  const state = EditorState.create({
    doc: tr.doc,
    selection: TextSelection.between(tr.doc.resolve(first), tr.doc.resolve(last)),
  });
  command(state);
}

/**
 * Indent (or outdent) every line a non-empty selection touches. Returns false
 * for a collapsed caret or a selection in a table, leaving those keys to the
 * editor's other handlers.
 */
export function indentSelection(editor: Editor, { outdent = false } = {}): boolean {
  const { state } = editor;
  const { from, to, empty } = state.selection;
  if (empty || inTable(state)) return false;

  const lists: { node: PMNode; pos: number }[] = [];
  const starts = lineStarts(state.doc, from, to, lists);
  const runs: ItemRun[] = [];
  for (const list of lists) {
    if (outdent) runsToOutdent(list.node, list.pos, from, to, false, runs);
    else runsToIndent(list.node, list.pos, from, to, runs);
  }

  const tr = state.tr;
  // Back to front, so each run's positions still hold until it is moved.
  for (const run of [...runs].sort((a, b) => b.first - a.first)) {
    const itemType = state.doc.resolve(run.first).parent.firstChild!.type;
    const listCommand: Command = outdent ? liftListItem(itemType) : sinkListItem(itemType);
    applyToRun(tr, run, (s) => listCommand(s, (t) => t.steps.forEach((step) => tr.step(step))));
  }

  for (const start of starts.sort((a, b) => b - a)) {
    const at = tr.mapping.map(start);
    if (!outdent) {
      tr.insertText('  ', at);
      continue;
    }
    const text = tr.doc.textBetween(at, Math.min(at + 2, tr.doc.content.size));
    const remove = text.startsWith('  ') ? 2 : text.startsWith(' ') ? 1 : 0;
    if (remove > 0) tr.delete(at, at + remove);
  }

  // A selection keeps the Tab key even when nothing could move, so the caret
  // stays in the box rather than jumping to the next control.
  if (!tr.docChanged) return true;
  tr.setSelection(
    TextSelection.between(tr.doc.resolve(tr.mapping.map(from, 1)), tr.doc.resolve(tr.mapping.map(to, -1))),
  );
  editor.view.dispatch(tr);
  return true;
}

/** Shift-Tab at a caret in a plain line: take back up to two spaces before it. */
function outdentAtCaret(editor: Editor): boolean {
  const { state } = editor;
  const pos = state.selection.from;
  const $pos = state.doc.resolve(pos);
  const before = $pos.parent.textContent.slice(Math.max(0, $pos.parentOffset - 2), $pos.parentOffset);
  if (before === '  ') return editor.commands.deleteRange({ from: pos - 2, to: pos });
  if (before.endsWith(' ')) return editor.commands.deleteRange({ from: pos - 1, to: pos });
  return false;
}

export interface TabIndentOptions {
  /**
   * Whether Tab at a collapsed caret in a plain line types two spaces (and
   * Shift-Tab takes them back). Off, Tab at a caret moves on to the next
   * control as usual; a selection still indents.
   */
  spacesAtCaret: boolean;
}

export const TabIndent = Extension.create<TabIndentOptions>({
  name: 'tabIndent',
  // Ahead of the list items' own Tab, which nests only a run that does not
  // start at a list's first item and lifts top-level items out of the list.
  priority: 101,
  addOptions() {
    return { spacesAtCaret: true };
  },
  addKeyboardShortcuts() {
    const atCaret = (editor: Editor, outdent: boolean) => {
      if (!this.options.spacesAtCaret) return false;
      // Lists and tables keep their own caret behaviour (nest the item, move cells).
      if (editor.isActive('listItem') || editor.isActive('taskItem') || editor.isActive('table')) return false;
      return outdent ? outdentAtCaret(editor) : editor.commands.insertContent('  ');
    };
    return {
      Tab: ({ editor }) =>
        editor.state.selection.empty ? atCaret(editor, false) : indentSelection(editor),
      'Shift-Tab': ({ editor }) =>
        editor.state.selection.empty ? atCaret(editor, true) : indentSelection(editor, { outdent: true }),
    };
  },
});
