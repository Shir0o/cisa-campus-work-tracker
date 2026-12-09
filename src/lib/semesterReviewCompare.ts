// Lines up two terms' notes for the compare view: each note is cut into blocks
// at its headings, and blocks whose headings match sit on one row.

export interface CompareRow {
  /** Matching key: the heading folded to letters and digits; '' for the text before any heading. */
  key: string;
  /** The heading as the first term that has it wrote it; null for the leading text. */
  heading: string | null;
  /** The block's Markdown, or null when this term has no such block. */
  current: string | null;
  previous: string | null;
}

interface Block {
  key: string;
  heading: string | null;
  lines: string[];
}

/** The heading a line opens, or null: a Markdown heading, a bold-only line, or an unindented list item ending in ":". */
function headingOf(line: string): string | null {
  const hash = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
  const bold = /^\*\*(.+?)\*\*\s*:?\s*$/.exec(line);
  const item = /^[-*+]\s+(.+):\s*$/.exec(line);
  const raw = hash?.[1] ?? bold?.[1] ?? item?.[1];
  if (raw === undefined) return null;
  return raw.replace(/\*\*|__/g, '').replace(/:\s*$/, '').trim();
}

const foldKey = (heading: string) => heading.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

function toBlocks(markdown: string | undefined): Block[] {
  const blocks: Block[] = [];
  for (const line of (markdown ?? '').split('\n')) {
    const heading = headingOf(line);
    if (heading !== null) {
      const key = foldKey(heading);
      // A heading written twice in one term keeps to one block.
      const same = blocks.find((b) => b.heading !== null && b.key === key);
      if (same) same.lines.push(line);
      else blocks.push({ key, heading, lines: [line] });
    } else {
      if (!blocks.length) blocks.push({ key: '', heading: null, lines: [] });
      blocks[blocks.length - 1].lines.push(line);
    }
  }
  return blocks.filter((b) => b.lines.join('').trim() !== '');
}

const text = (b: Block | undefined) => (b ? b.lines.join('\n').trim() : null);

export function alignNotes(current: string | undefined, previous: string | undefined): CompareRow[] {
  const cur = toBlocks(current);
  const prev = toBlocks(previous);
  const prevByKey = new Map(prev.map((b, i) => [`${b.heading === null ? 'p' : 'h'}${b.key}`, i]));
  const emitted = new Set<number>();
  const rows: CompareRow[] = [];
  const idOf = (b: Block) => `${b.heading === null ? 'p' : 'h'}${b.key}`;

  for (const block of cur) {
    const at = prevByKey.get(idOf(block));
    if (at !== undefined) {
      // Previous-only blocks that sat before the match come first.
      for (let i = 0; i < at; i++) {
        if (emitted.has(i)) continue;
        emitted.add(i);
        rows.push({ key: prev[i].key, heading: prev[i].heading, current: null, previous: text(prev[i]) });
      }
      emitted.add(at);
    }
    rows.push({
      key: block.key,
      heading: block.heading ?? prev[at ?? -1]?.heading ?? null,
      current: text(block),
      previous: text(at === undefined ? undefined : prev[at]),
    });
  }
  prev.forEach((b, i) => {
    if (!emitted.has(i)) rows.push({ key: b.key, heading: b.heading, current: null, previous: text(b) });
  });
  return rows;
}
