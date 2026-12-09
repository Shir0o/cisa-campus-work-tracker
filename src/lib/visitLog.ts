// The Visits page's reading of the interaction log (#2135).
//
// A Visit is an interaction of kind `visit` (#2034), and one visit to several
// people writes one entry per person sharing a `groupId`. The page reads across
// everyone, so this folds those entries back into the one moment they were: a
// row per visit, newest first, naming everyone who was seen.
import type { Interaction } from '../types';

export interface VisitPerson {
  id: string;
  name: string;
}

export interface VisitRow {
  /** The shared group, or the lone entry's id — a stable key for React. */
  id: string;
  /** The day it happened, as stored (`yyyy-MM-dd` or an ISO datetime). */
  dateTime: string;
  groupId?: string;
  /** Who was seen, in the order the entries were written. */
  people: VisitPerson[];
  /** The entries this row folds, kept for the content and the logger. */
  entries: Interaction[];
  /** The teammate who reached them, else whoever logged it. */
  byName: string;
}

/** The day part, so a `yyyy-MM-dd` and an ISO datetime still compare. */
const dayOf = (value: string | null | undefined): string => (value ?? '').trim().slice(0, 10);

function personOf(entry: Interaction, names: Record<string, string>): VisitPerson {
  const id = entry.contactId ?? '';
  // The roster wins over the name written onto the entry: a visit logged before
  // the page was cut stored no name, and a person may have been renamed since.
  const name = (names[id] ?? entry.contactName ?? '').trim() || 'Unknown';
  return { id, name };
}

/** The teammate to name on the row: the reacher if one was named. */
function byNameOf(entries: Interaction[]): string {
  const reacher = entries.find((entry) => (entry.reachedByName ?? '').trim() !== '');
  if (reacher) return (reacher.reachedByName ?? '').trim();
  const logger = entries.find((entry) => (entry.userName ?? '').trim() !== '');
  return (logger?.userName ?? '').trim();
}

/**
 * Folds an interaction log into visit rows: entries sharing a `groupId` are one
 * visit, a lone entry is its own, and rows read newest first. Anything that is
 * not a Visit is ignored, so a caller may hand over a wider read.
 *
 * `names` is the roster by contact id; without it a row falls back to the name
 * written onto the entry.
 */
export function groupVisits(interactions: Interaction[], names: Record<string, string> = {}): VisitRow[] {
  const rows = new Map<string, VisitRow>();

  for (const entry of interactions) {
    if (entry.type !== 'visit') continue;
    const groupId = (entry.groupId ?? '').trim() || undefined;
    const key = groupId ?? entry.id;
    const existing = rows.get(key);
    if (existing) {
      existing.entries.push(entry);
      const person = personOf(entry, names);
      if (!existing.people.some((p) => p.id === person.id)) existing.people.push(person);
      continue;
    }
    rows.set(key, {
      id: key,
      dateTime: entry.dateTime,
      ...(groupId ? { groupId } : {}),
      people: [personOf(entry, names)],
      entries: [entry],
      byName: '',
    });
  }

  const list = Array.from(rows.values());
  for (const row of list) row.byName = byNameOf(row.entries);
  // Stable sort: entries already arrive newest first, so rows keep the position
  // of their newest entry when two visits share a day.
  return list.sort((left, right) => dayOf(right.dateTime).localeCompare(dayOf(left.dateTime)));
}

/**
 * What was written about the visit. One visit to several people writes the same
 * words to each entry, so repeats are dropped; a connector that logged each
 * person separately keeps every distinct note.
 */
export function visitContent(row: VisitRow): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const entry of row.entries) {
    const text = (entry.content ?? '').trim();
    if (text && !seen.has(text)) {
      seen.add(text);
      parts.push(text);
    }
  }
  return parts.join('\n');
}

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `Nov 2`, with the year only when it is not this one. A stored day is local
 * midnight, not UTC — a UTC midnight is the previous day west of Greenwich.
 */
export function formatVisitDay(dateTime: string, now: Date = new Date()): string {
  const raw = (dateTime ?? '').trim();
  if (!raw) return '';
  const date = DAY_ONLY.test(raw) ? new Date(`${raw}T00:00:00`) : new Date(raw);
  if (isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  }).format(date);
}

/** `No visits`, `1 visit`, `4 visits` — the header's count. */
export function visitCountLabel(count: number): string {
  if (count <= 0) return 'No visits';
  return count === 1 ? '1 visit' : `${count} visits`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

const noonOf = (d: Date): Date => {
  const n = new Date(d);
  n.setHours(12, 0, 0, 0);
  return n;
};

/** Parse a `yyyy-MM-dd` or ISO datetime's day part at local noon. */
function visitDate(dateTime: string): Date {
  return new Date(`${dayOf(dateTime)}T12:00:00`);
}

/** Monday of the week a date falls in, at local noon. */
const mondayOf = (d: Date): Date => {
  const m = noonOf(d);
  m.setDate(m.getDate() - ((m.getDay() + 6) % 7));
  return m;
};

export function visitDayNum(dateTime: string): number {
  const d = visitDate(dateTime);
  return isNaN(d.getTime()) ? 0 : d.getDate();
}

export function visitMonth(dateTime: string): string {
  const d = visitDate(dateTime);
  return isNaN(d.getTime()) ? '' : MONTHS[d.getMonth()];
}

function visitDaysAgo(dateTime: string, now: Date = new Date()): number {
  return Math.round((noonOf(now).getTime() - visitDate(dateTime).getTime()) / DAY_MS);
}

function visitWeeksAgo(dateTime: string, now: Date = new Date()): number {
  return Math.max(0, Math.round((mondayOf(now).getTime() - mondayOf(visitDate(dateTime)).getTime()) / WEEK_MS));
}

/** How a person would say when it was: today, yesterday, a weekday inside the
 *  last week, or a date beyond that. */
export function visitWhen(dateTime: string, now: Date = new Date()): string {
  const d = visitDate(dateTime);
  if (isNaN(d.getTime())) return '';
  const n = visitDaysAgo(dateTime, now);
  if (n <= 0) return 'today';
  if (n === 1) return 'yesterday';
  if (n < 7) return DAYS[d.getDay()];
  return formatVisitDay(dateTime, now);
}

export interface GroupedVisits {
  thisWeek: VisitRow[];
  lastWeek: VisitRow[];
  earlier: VisitRow[];
}

/** The page's three sections (Monday-start weeks), each keeping newest-first order. */
export function bucketVisits(rows: VisitRow[], now: Date = new Date()): GroupedVisits {
  return {
    thisWeek: rows.filter((r) => visitWeeksAgo(r.dateTime, now) === 0),
    lastWeek: rows.filter((r) => visitWeeksAgo(r.dateTime, now) === 1),
    earlier: rows.filter((r) => visitWeeksAgo(r.dateTime, now) > 1),
  };
}

/** The quiet figures in the page footer. */
export function visitStats(rows: VisitRow[]): { visits: number; peopleSeen: number; wentOut: number } {
  const seen = new Set<string>();
  const went = new Set<string>();
  for (const row of rows) {
    for (const person of row.people) {
      if (person.id) seen.add(person.id);
    }
    if (row.byName.trim()) went.add(row.byName.trim());
  }
  return { visits: rows.length, peopleSeen: seen.size, wentOut: went.size };
}

/** "Ama", "Ama and Kofi", "Ama, Kofi and Esi". */
export function andList(names: string[]): string {
  if (names.length <= 1) return names[0] || '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** Two letters for an avatar, falling back to '?' when empty. */
export function initialsOf(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}
