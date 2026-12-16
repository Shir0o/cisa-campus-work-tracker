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

function cleanHeading(raw: string): string {
  return raw.replace(/\*\*|__/g, '').replace(/:\s*$/, '').trim();
}

function legacyHeadingOf(line: string): string | null {
  const hash = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
  const bold = /^\*\*(.+?)\*\*\s*:?\s*$/.exec(line);
  const item = /^[-*+]\s+(.+):\s*$/.exec(line);
  const raw = hash?.[1] ?? bold?.[1] ?? item?.[1];
  return raw === undefined ? null : cleanHeading(raw);
}

function numberedHeadingOf(line: string): string | null {
  const match = /^\d+\.\s+(.+)$/.exec(line);
  return match ? cleanHeading(match[1]) : null;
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

function splitByHeading(md: string, headingOf: (line: string) => string | null): NotesSection[] {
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
    const heading = inFence ? null : headingOf(line);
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

const splits = (sections: readonly NotesSection[]) =>
  sections.some((section) => section.title !== '' && section.body !== '');

/** A numbered outline wrapped in one top-level item (or a chain of them, like
 *  the Coordination notes' "Fellowship" > "Scheduled times" > the days) would
 *  be one card. Opens the wrappers until the items inside split, and keeps the
 *  wrappers' own lines as a lead-in card titled by the outermost one. */
function openWrappers(sections: NotesSection[]): NotesSection[] {
  const wrappers: string[] = [];
  let level = sections;
  while (level.length === 1 && level[0].title !== '') {
    const inner = splitByHeading(level[0].body, numberedHeadingOf);
    if (!splits(inner)) break;
    wrappers.push(level[0].title);
    level = inner;
  }
  if (!wrappers.length || level.length < 2) return sections;
  const untitledLead = level[0].title === '' ? level[0].body : null;
  const rest = untitledLead === null ? level : level.slice(1);
  const body = [...wrappers.slice(1), ...(untitledLead === null ? [] : [untitledLead])].join('\n\n');
  return body ? [{ title: wrappers[0], body }, ...rest] : rest;
}

/** The title a copied sub-section carries: the source's title with the
 *  localized "copied from ..." note after it. */
export function copiedTitle(title: string, copiedFromNote: string): string {
  return `${title} ${copiedFromNote}`;
}

/** Whether `current` (this term's titles) already has `title`, either as
 *  written or as the copied title a copy from another term carries. */
export function hasSectionTitle(current: readonly string[], title: string, copiedFromNote: string): boolean {
  const wanted = new Set([title.toLowerCase(), copiedTitle(title, copiedFromNote).toLowerCase()]);
  return current.some((existing) => wanted.has(existing.toLowerCase()));
}

/** Splits last term's notes into sub-sections: `## Title` notes keep their
 *  exact `##` boundaries, while legacy notes fall back to `#`/`###`, `**Bold**`,
 *  top-level `- Heading:` lines, or numbered outlines with nested bodies (an
 *  outline wrapped in a single top-level item splits by the items inside it). */
export function parseLastNotesSections(md: string): NotesSection[] {
  const parsed = parseNotesSections(md);
  if (parsed.some((section) => section.title !== '')) return parsed;

  const legacy = splitByHeading(md, legacyHeadingOf);
  if (legacy.some((section) => section.title !== '')) return legacy;

  const numbered = splitByHeading(md, numberedHeadingOf);
  if (splits(numbered)) return openWrappers(numbered);

  return parsed;
}
