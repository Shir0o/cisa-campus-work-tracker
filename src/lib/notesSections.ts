// A semester review section's team notes are one Markdown text; its
// sub-sections are the `## Title` blocks inside it. Text before the first
// heading (legacy notes written before sub-sections) is an untitled leading
// sub-section.

export interface NotesSection {
  title: string;
  body: string;
}

const HEADING = /^## (.+)$/;
const FENCE = /^\s*(```|~~~)/;

/** Splits notes into their `## Title` sub-sections, ignoring `##` inside code
 *  fences. */
export function parseNotesSections(md: string): NotesSection[] {
  const sections: NotesSection[] = [];
  let title: string | null = null;
  let body: string[] = [];
  let inFence = false;
  const flush = () => {
    const text = body.join('\n').trim();
    if (title !== null) sections.push({ title, body: text });
    else if (text) sections.push({ title: '', body: text });
  };
  for (const line of md.split('\n')) {
    if (FENCE.test(line)) inFence = !inFence;
    const heading = inFence ? null : HEADING.exec(line);
    if (heading) {
      flush();
      title = heading[1].trim();
      body = [];
    } else {
      body.push(line);
    }
  }
  flush();
  return sections;
}

/** Writes sub-sections back as notes; a leading untitled one has no heading. */
export function composeNotesSections(sections: readonly NotesSection[]): string {
  return sections
    .map(({ title, body }) => {
      const text = body.trim();
      if (!title) return text;
      return text ? `## ${title}\n\n${text}` : `## ${title}`;
    })
    .filter(Boolean)
    .join('\n\n');
}

/** Moves the notes' own headings one level down (outside code fences), so they
 *  nest under the heading the notes are written beneath. */
export function demoteHeadings(md: string): string {
  let inFence = false;
  return md
    .split('\n')
    .map((line) => {
      if (FENCE.test(line)) inFence = !inFence;
      return !inFence && /^#{1,5} /.test(line) ? `#${line}` : line;
    })
    .join('\n');
}

function legacyHeadingOf(line: string): string | null {
  const hash = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
  const bold = /^\*\*(.+?)\*\*\s*:?\s*$/.exec(line);
  const item = /^[-*+]\s+(.+):\s*$/.exec(line);
  const raw = hash?.[1] ?? bold?.[1] ?? item?.[1];
  if (raw === undefined) return null;
  return raw.replace(/\*\*|__/g, '').replace(/:\s*$/, '').trim();
}

function dedent(lines: readonly string[]): string {
  const nonEmpty = lines.filter((line) => line.trim() !== '');
  if (!nonEmpty.length) return '';
  const indent = Math.min(...nonEmpty.map((line) => /^ */.exec(line)?.[0].length ?? 0));
  return lines
    .map((line) => line.slice(indent))
    .join('\n')
    .trim();
}

/** Splits last term's notes into sub-sections: `## Title` notes keep their
 *  exact `##` boundaries, while legacy notes fall back to `#`/`###`, `**Bold**`,
 *  or top-level `- Heading:` lines. */
export function parseLastNotesSections(md: string): NotesSection[] {
  const parsed = parseNotesSections(md);
  if (parsed.some((section) => section.title !== '')) return parsed;

  const sections: NotesSection[] = [];
  let title: string | null = null;
  let body: string[] = [];
  let inFence = false;
  const flush = () => {
    const text = title !== null ? dedent(body) : body.join('\n').trim();
    if (title !== null) sections.push({ title, body: text });
    else if (text) sections.push({ title: '', body: text });
  };
  for (const line of md.split('\n')) {
    if (FENCE.test(line)) inFence = !inFence;
    const heading = inFence ? null : legacyHeadingOf(line);
    if (heading !== null) {
      flush();
      title = heading;
      body = [];
    } else {
      body.push(line);
    }
  }
  flush();
  return sections;
}
