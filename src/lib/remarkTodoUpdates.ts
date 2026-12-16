// A quick update on a to-do in the notes (#todo-updates): an indented bullet
// under a checklist line that starts with "Answer:" or "Update:".
//
//   - [ ] Ask Grace whether she registered?
//     - Answer: one class, evenings
//
// It is plain Markdown, so typing it by hand, the editor's button and the
// connector all write the same thing. This file holds the rule for what counts
// as one and a remark plugin that marks it in the read-only notes; the editor
// marks it with `todoUpdate.ts`.

/** "Answer:" or "Update:" at the start of a line, any capitals. */
export const UPDATE_LABEL = /^(answer|update)\s*:/i;

/** Whether a line's text is a to-do update. */
export const isUpdateText = (text: string): boolean => UPDATE_LABEL.test(text);

/** The class on an update's line, and on its label. */
export const UPDATE_CLASS = 'todo-update';
export const UPDATE_LABEL_CLASS = 'todo-update-label';

interface MdNode {
  type: string;
  value?: string;
  checked?: boolean | null;
  children?: MdNode[];
  data?: { hName?: string; hProperties?: Record<string, unknown> };
}

/** Marks one bullet as an update when its text starts with the label. */
function markUpdate(item: MdNode) {
  const para = item.children?.[0];
  const first = para?.type === 'paragraph' ? para.children?.[0] : undefined;
  if (!para || first?.type !== 'text' || !first.value) return;
  const m = UPDATE_LABEL.exec(first.value);
  if (!m) return;
  item.data = { ...item.data, hProperties: { ...item.data?.hProperties, className: [UPDATE_CLASS] } };
  const label: MdNode = {
    type: 'todoUpdateLabel',
    data: { hName: 'span', hProperties: { className: [UPDATE_LABEL_CLASS] } },
    children: [{ type: 'text', value: m[0] }],
  };
  const rest = first.value.slice(m[0].length);
  para.children!.splice(0, 1, label, ...(rest ? [{ type: 'text', value: rest }] : []));
}

function walk(node: MdNode) {
  for (const child of node.children ?? []) {
    // A checklist line (GFM gives it `checked`); its plain bullets are updates.
    if (child.type === 'listItem' && typeof child.checked === 'boolean') {
      for (const list of child.children ?? []) {
        if (list.type !== 'list') continue;
        for (const item of list.children ?? []) {
          if (item.type === 'listItem' && typeof item.checked !== 'boolean') markUpdate(item);
        }
      }
    }
    walk(child);
  }
}

/** Remark plugin: marks each to-do update and its label for the reader. */
export function remarkTodoUpdates() {
  return (tree: MdNode) => walk(tree);
}
