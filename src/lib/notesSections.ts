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
