// What the semester review reads from outside its own record, kept pure so it
// can be tested without a network: a past "College students" review page on
// the Board, the shape the team wrote before the app kept burdens itself
// (## who serves, **Student**, then bullets with "- **Burden**:" lines), to
// bring last semester's burdens in. Older pages are one long numbered outline
// (College Students > who serves > **Student** > notes > **BURDEN: ...**),
// and those are read too.
//
// It names people the way the team writes them ("Ana C", "Jeremy B."), so a
// name is matched to a person here, and an unmatched name is left for a
// Full-timer to pick rather than guessed.
import type { Contact } from '../types';

export interface PastStudent {
  /** The heading the student sat under, e.g. who served them. */
  servedBy: string;
  name: string;
  burdens: string[];
  notes: string[];
}

const BURDEN_LINE = /^\*\*\s*burden\s*\*\*\s*:?\s*(.*)$/i;

/** The students on a past review page, in page order. A bold line on its own
 *  starts a student; a bullet under it is a note, or a burden when it opens
 *  with a bold "Burden". Empty burdens are dropped. */
export function parsePastReview(md: string): PastStudent[] {
  const students: PastStudent[] = [];
  let servedBy = '';
  let current: PastStudent | null = null;
  for (const raw of md.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const heading = /^##\s+(.+)$/.exec(line);
    if (heading && !line.startsWith('###')) {
      servedBy = heading[1].trim();
      current = null;
      continue;
    }
    const bold = /^\*\*([^*]+)\*\*\s*$/.exec(line);
    if (bold) {
      current = { servedBy, name: bold[1].trim(), burdens: [], notes: [] };
      students.push(current);
      continue;
    }
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    if (bullet && current) {
      const text = bullet[1].trim();
      const burden = BURDEN_LINE.exec(text);
      if (burden) {
        if (burden[1].trim()) current.burdens.push(burden[1].trim());
      } else if (text) {
        current.notes.push(text);
      }
    }
  }
  return students;
}

// ── The outline shape: one numbered list, students nested in it ──

interface OutlineItem {
  depth: number;
  text: string;
  parent: OutlineItem | null;
  children: OutlineItem[];
}

/** A numbered or bulleted markdown list as a tree, by indent. */
function outlineTree(md: string): OutlineItem[] {
  const roots: OutlineItem[] = [];
  const stack: OutlineItem[] = [];
  for (const raw of md.split('\n')) {
    const match = /^(\s*)(?:\d+\.|[-*])\s+(.*)$/.exec(raw);
    if (!match) continue;
    const depth = match[1].replace(/\t/g, '    ').length;
    while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
    const parent = stack[stack.length - 1] ?? null;
    const item: OutlineItem = { depth, text: match[2].trim(), parent, children: [] };
    (parent ? parent.children : roots).push(item);
    stack.push(item);
  }
  return roots;
}

const plain = (text: string) => text.replace(/\*\*/g, '').replace(/\\/g, '').trim();

/** The burden an outline line states ("**BURDEN: x**", "**Burden**: x"),
 *  '' for an empty one, or null when the line isn't a burden. */
function outlineBurden(text: string): string | null {
  if (!/^\*\*\s*burden\b/i.test(text)) return null;
  return plain(text).replace(/^burden\s*:?\s*/i, '').trim();
}

/** The name a line opens with when it is a bold name ("**Ana C**", or
 *  "**Edgar Flores**1. Part of ASG" written on one line), with what follows. */
function outlineName(text: string): { name: string; rest: string } | null {
  const match = /^\*\*([^*:]{1,40})\*\*(.*)$/.exec(text);
  if (!match) return null;
  const name = match[1].replace(/\([^)]*\)/g, '').trim();
  if (!name || name.split(/\s+/).length > 4) return null;
  return { name, rest: match[2].replace(/^\s*\d+\.\s*/, '').trim() };
}

function walk(items: OutlineItem[], visit: (item: OutlineItem) => void) {
  for (const item of items) {
    visit(item);
    walk(item.children, visit);
  }
}

/** The students in an outline-shaped review page. A student is a bold name
 *  with a burden somewhere under it, or a bold name beside such a student
 *  under the same heading; what sits under them is their notes. */
export function parseOutlineReview(md: string): PastStudent[] {
  const roots = outlineTree(md);
  const studentItems = new Set<OutlineItem>();
  walk(roots, (item) => {
    if (outlineBurden(item.text) === null) return;
    for (let up = item.parent; up; up = up.parent) {
      if (outlineName(up.text)) {
        studentItems.add(up);
        break;
      }
    }
  });
  for (const found of [...studentItems]) {
    const siblings = found.parent ? found.parent.children : roots;
    for (const sibling of siblings) if (outlineName(sibling.text)) studentItems.add(sibling);
  }
  const students: PastStudent[] = [];
  walk(roots, (item) => {
    if (!studentItems.has(item)) return;
    const named = outlineName(item.text)!;
    const student: PastStudent = {
      servedBy: item.parent ? plain(item.parent.text) : '',
      name: named.name,
      burdens: [],
      notes: [],
    };
    if (named.rest) student.notes.push(plain(named.rest));
    const collect = (items: OutlineItem[]) => {
      for (const child of items) {
        const burden = outlineBurden(child.text);
        if (burden !== null) {
          const more = child.children.map((c) => plain(c.text)).filter(Boolean);
          const full = [burden, ...more].filter(Boolean).join('; ');
          if (full) student.burdens.push(full);
          continue;
        }
        const text = plain(child.text);
        if (text) student.notes.push(text);
        collect(child.children);
      }
    };
    collect(item.children);
    students.push(student);
  });
  return students;
}

/** Lower case, accents and punctuation off, single spaces. */
export function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The one person a written name means, or null when none or several fit.
 *  A full name matches exactly first; then a first name with an initial or a
 *  start of a later name ("Ana C", "Jeremy B."). Students are preferred when
 *  more than one person fits. */
export function matchPerson(name: string, people: Pick<Contact, 'id' | 'name' | 'isStudent'>[]): string | null {
  const wanted = normalizeName(name);
  if (!wanted) return null;
  const pick = (fits: Pick<Contact, 'id' | 'isStudent'>[]): string | null => {
    const ids = [...new Set(fits.map((p) => p.id))];
    if (ids.length === 1) return ids[0];
    const students = [...new Set(fits.filter((p) => p.isStudent === true).map((p) => p.id))];
    return students.length === 1 ? students[0] : null;
  };
  const exact = people.filter((p) => normalizeName(p.name ?? '') === wanted);
  if (exact.length) return pick(exact);

  const [first, ...rest] = wanted.split(' ');
  const fits = people.filter((p) => {
    const [pFirst, ...pRest] = normalizeName(p.name ?? '').split(' ');
    if (pFirst !== first) return false;
    if (!rest.length) return true;
    return rest.every((part, index) => {
      const later = pRest.slice(index);
      return later.some((word) => word.startsWith(part));
    });
  });
  return fits.length ? pick(fits) : null;
}

// ── History: every past term's notes for a student, gathered by themselves ──
//
// The app's own saved notes carry each term from the one it started keeping
// them. Before that the team wrote a review page per term on the Board; those
// pages are read here too, matched to people by name, so a student's history
// reaches back without anyone bringing a page in by hand.

export interface PastTerm {
  season: 'spring' | 'fall';
  year: number;
}

export interface PastNote {
  burden: string;
  howItWent: string;
}

export interface BoardReviewNote extends PastNote {
  /** The Board page it came from, so the history can say where. */
  pageId: string;
  pageTitle: string;
}

export interface HistoryEntry extends PastNote {
  termKey: string;
  term: PastTerm;
  source: 'app' | 'board';
  pageId?: string;
  pageTitle?: string;
}

const pastTermKey = (term: PastTerm) => `${term.season}-${term.year}`;

/** The term a review page is about, read from its title ("S26", "F25",
 *  "Spring '26", "Fall 2025"), or from the day it was written when the title
 *  names none (Aug–Dec is fall, Jan–Jul spring). Null with neither. */
export function termFromReviewTitle(title: string, date?: string | null): PastTerm | null {
  const short = /\b([SF])\s?'?(\d{2})\b/.exec(title || '');
  if (short) return { season: short[1] === 'F' ? 'fall' : 'spring', year: 2000 + Number(short[2]) };
  const long = /\b(spring|fall)\s+'?(\d{4}|\d{2})\b/i.exec(title || '');
  if (long) {
    const year = long[2].length === 2 ? 2000 + Number(long[2]) : Number(long[2]);
    return { season: long[1].toLowerCase() === 'fall' ? 'fall' : 'spring', year };
  }
  if (date && /^\d{4}-\d{2}-\d{2}/.test(date)) {
    const month = Number(date.slice(5, 7));
    return { season: month >= 8 ? 'fall' : 'spring', year: Number(date.slice(0, 4)) };
  }
  return null;
}

/** Whether a Board page is one of the team's student review pages. */
export function isReviewPage(page: { md?: string | null; deletedAt?: unknown }): boolean {
  return !page.deletedAt && /\*\*\s*burden\b/i.test(page.md ?? '');
}

/** Every student a past review page names that matches exactly one person,
 *  by term: termKey → contactId → what the page said. A newer page's words
 *  come first when two pages cover the same term. */
export function pastReviewNotes(
  pages: { id: string; title: string; date?: string | null; md?: string | null; deletedAt?: unknown }[],
  people: Pick<Contact, 'id' | 'name' | 'isStudent'>[],
): Record<string, Record<string, BoardReviewNote>> {
  const out: Record<string, Record<string, BoardReviewNote>> = {};
  const newestFirst = [...pages].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
  for (const page of newestFirst) {
    if (!isReviewPage(page)) continue;
    const term = termFromReviewTitle(page.title, page.date);
    if (!term) continue;
    const key = pastTermKey(term);
    const byPerson = (out[key] ??= {});
    const flat = parsePastReview(page.md ?? '').filter((s) => s.burdens.length || s.notes.length);
    const seen = new Set(flat.map((s) => normalizeName(s.name)));
    const nested = parseOutlineReview(page.md ?? '').filter((s) => !seen.has(normalizeName(s.name)));
    for (const student of [...flat, ...nested]) {
      const id = matchPerson(student.name, people);
      if (!id || byPerson[id]) continue;
      const burden = student.burdens.join('\n');
      const howItWent = student.notes.map((n) => `- ${n}`).join('\n');
      if (!burden && !howItWent) continue;
      byPerson[id] = { burden, howItWent, pageId: page.id, pageTitle: page.title };
    }
  }
  return out;
}

/** One student's past terms, newest first, one entry per term. A term the team
 *  wrote up on the Board uses that review page; the app's saved note fills a
 *  term the Board has no page or no words for. */
export function studentHistory(
  contactId: string,
  terms: PastTerm[],
  appNotes: Record<string, Record<string, Partial<PastNote> | undefined> | undefined>,
  boardNotes: Record<string, Record<string, BoardReviewNote>>,
): HistoryEntry[] {
  const entries: HistoryEntry[] = [];
  for (const term of terms) {
    const key = pastTermKey(term);
    const board = boardNotes[key]?.[contactId];
    if (board) {
      entries.push({ termKey: key, term, source: 'board', ...board });
      continue;
    }
    const app = appNotes[key]?.[contactId];
    const burden = app?.burden?.trim() ?? '';
    const howItWent = app?.howItWent?.trim() ?? '';
    if (burden || howItWent) {
      entries.push({ termKey: key, term, source: 'app', burden, howItWent });
    }
  }
  return entries;
}
