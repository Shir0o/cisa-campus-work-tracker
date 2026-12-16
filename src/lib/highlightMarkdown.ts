// Text highlights in the Semester Review notes (#2284).
//
// The editor's `highlight` mark stores its color in Markdown with the
// `==...==` highlight syntax, and an optional `{color}` right after the
// opening `==` when it is not the default yellow:
//
//   ==yellow by default==   =={green}green==   =={blue}blue==
//
// The markdown-it plugin lets TipTap's Markdown parser read that back into
// <mark data-color="…">; the remark plugin gives the read-only notes the same
// <mark> so both views agree.

export const HIGHLIGHT_COLORS = ['yellow', 'green', 'blue', 'pink'] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];
export const DEFAULT_HIGHLIGHT_COLOR: HighlightColor = 'yellow';

export const isHighlightColor = (value: unknown): value is HighlightColor =>
  typeof value === 'string' && (HIGHLIGHT_COLORS as readonly string[]).includes(value);

export const normalizeHighlightColor = (value: unknown): HighlightColor =>
  isHighlightColor(value) ? value : DEFAULT_HIGHLIGHT_COLOR;

/** The shape of markdown-it's inline parser that the highlight rule needs. */
export interface MarkdownItLike {
  inline: {
    ruler: {
      before(name: string, ruleName: string, fn: (state: HighlightInlineState, silent: boolean) => boolean): void;
    };
    parse(src: string, md: MarkdownItLike, env: unknown, out: unknown[]): void;
  };
}

interface HighlightInlineState {
  src: string;
  pos: number;
  posMax: number;
  env: unknown;
  tokens: Array<{ attrSet(name: string, value: string): void; markup: string }>;
  push(type: string, tag: string, nesting: number): { attrSet(name: string, value: string): void; markup: string };
}

/** Adds `==…==` / `=={color}…==` to a markdown-it instance, once. */
export function highlightMarkdownPlugin(md: MarkdownItLike): void {
  if ((md as unknown as { __cisaHighlight?: boolean }).__cisaHighlight) return;
  (md as unknown as { __cisaHighlight?: boolean }).__cisaHighlight = true;

  md.inline.ruler.before('emphasis', 'highlight', (state, silent) => {
    const src = state.src;
    const start = state.pos;
    if (src.charCodeAt(start) !== 0x3d || src.charCodeAt(start + 1) !== 0x3d) return false;
    if (start > 0 && src[start - 1] === '\\') return false;

    let pos = start + 2;
    let color: HighlightColor = DEFAULT_HIGHLIGHT_COLOR;
    if (src[pos] === '{') {
      const end = src.indexOf('}', pos + 1);
      if (end === -1 || end >= state.posMax) return false;
      const name = src.slice(pos + 1, end).toLowerCase();
      if (!isHighlightColor(name)) return false;
      color = name;
      pos = end + 1;
    }

    let close = src.indexOf('==', pos);
    while (close !== -1 && close < state.posMax && src[close - 1] === '\\') {
      close = src.indexOf('==', close + 1);
    }
    if (close === -1 || close + 2 > state.posMax) return false;
    const content = src.slice(pos, close);
    if (!content.trim() || content.includes('\n')) return false;
    if (silent) return true;

    const open = state.push('highlight_open', 'mark', 1);
    open.attrSet('data-color', color);
    open.markup = '==';
    const inner: unknown[] = [];
    md.inline.parse(content, md, state.env, inner);
    for (const token of inner) state.tokens.push(token as HighlightInlineState['tokens'][number]);
    const closed = state.push('highlight_close', 'mark', -1);
    closed.markup = '==';
    state.pos = close + 2;
    return true;
  });
}

function findClose(text: string, from: number): number {
  let i = text.indexOf('==', from);
  while (i !== -1) {
    if (!(i > 0 && text[i - 1] === '\\')) return i;
    i = text.indexOf('==', i + 1);
  }
  return -1;
}

interface OpenMarker {
  index: number;
  length: number;
  color: HighlightColor;
}

function findOpen(text: string): OpenMarker | null {
  let i = text.indexOf('==');
  while (i !== -1) {
    if (i > 0 && text[i - 1] === '\\') {
      i = text.indexOf('==', i + 1);
      continue;
    }
    if (text[i + 2] === '{') {
      const end = text.indexOf('}', i + 3);
      if (end !== -1) {
        const name = text.slice(i + 3, end).toLowerCase();
        if (!isHighlightColor(name)) {
          i = text.indexOf('==', i + 1);
          continue;
        }
        return { index: i, length: end + 1 - i, color: name };
      }
    }
    return { index: i, length: 2, color: DEFAULT_HIGHLIGHT_COLOR };
  }
  return null;
}

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: { hName?: string; hProperties?: Record<string, unknown> };
}

const textNode = (value: string): MdNode => ({ type: 'text', value });

const highlightNode = (color: HighlightColor, children: MdNode[]): MdNode => ({
  type: 'highlight',
  data: { hName: 'mark', hProperties: { 'data-color': color } },
  children,
});

function transformChildren(children: MdNode[]): void {
  let i = 0;
  while (i < children.length) {
    const node = children[i];
    if (node.children) transformChildren(node.children);
    if (node.type !== 'text' || !node.value) {
      i++;
      continue;
    }
    const open = findOpen(node.value);
    if (!open) {
      i++;
      continue;
    }

    let closeIdx = -1;
    let closeAt = -1;
    for (let j = i; j < children.length; j++) {
      const candidate = children[j];
      if (candidate.type !== 'text' || !candidate.value) continue;
      const from = j === i ? open.index + open.length : 0;
      const at = findClose(candidate.value, from);
      if (at !== -1) {
        closeIdx = j;
        closeAt = at;
        break;
      }
    }
    if (closeIdx === -1) {
      i++;
      continue;
    }

    const first = node.value;
    const before = first.slice(0, open.index);
    const afterOpen = first.slice(open.index + open.length);
    const inner: MdNode[] = [];
    let after: string;
    if (closeIdx === i) {
      const closeWithin = closeAt - (open.index + open.length);
      const content = afterOpen.slice(0, closeWithin);
      if (content) inner.push(textNode(content));
      after = afterOpen.slice(closeWithin + 2);
    } else {
      if (afterOpen) inner.push(textNode(afterOpen));
      for (let k = i + 1; k < closeIdx; k++) inner.push(children[k]);
      const closing = children[closeIdx].value ?? '';
      const content = closing.slice(0, closeAt);
      if (content) inner.push(textNode(content));
      after = closing.slice(closeAt + 2);
    }

    if (!inner.some((n) => n.type !== 'text' || (n.value ?? '').trim())) {
      i++;
      continue;
    }
    transformChildren(inner);

    const replacement: MdNode[] = [];
    if (before) replacement.push(textNode(before));
    replacement.push(highlightNode(open.color, inner));
    if (after) replacement.push(textNode(after));
    children.splice(i, closeIdx - i + 1, ...replacement);
    // Leave a trailing text piece to be scanned; otherwise move past the mark.
    i += after ? replacement.length - 1 : replacement.length;
  }
}

/** Remark plugin: renders `==…==` / `=={color}…==` as <mark data-color>. */
export function remarkHighlight() {
  return (tree: MdNode) => {
    if (tree.children) transformChildren(tree.children);
  };
}
