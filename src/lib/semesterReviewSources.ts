// What the semester review reads from outside its own record, kept pure so it
// can be tested without a network:
//
// - a past "College students" review page on the Board, the shape the team
//   wrote before the app kept burdens itself (## who serves, **Student**, then
//   bullets with "- **Burden**:" lines), to bring last semester's burdens in;
// - the Attendance sheet's clean log (date, event, member, present), which is
//   the team's source of truth for who came to Bible study.
//
// Both name people the way the team writes them ("Ana C", "Jeremy B."), so a
// name is matched to a person here, and an unmatched name is left for a
// Full-timer to pick rather than guessed.
import type { Contact, Gathering } from '../types';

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

const SHEET_EPOCH = Date.UTC(1899, 11, 30);
const DAY_MS = 24 * 60 * 60 * 1000;

/** A sheet date cell as YYYY-MM-DD: a serial number (unformatted read) or a
 *  written date like 12/2/2026 or 2026-12-02. */
export function sheetDay(cell: string): string {
  const value = (cell ?? '').trim();
  if (/^\d+(\.\d+)?$/.test(value)) {
    return new Date(SHEET_EPOCH + Math.floor(Number(value)) * DAY_MS).toISOString().slice(0, 10);
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (us) return `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
  return '';
}

export interface SheetAttendance {
  /** One occasion per event per date, shaped like the tracker's own, so the
   *  review counts them the same way. A member matched to a person is their
   *  id; anyone else is `sheet:<name>` and still counts toward the totals. */
  gatherings: Gathering[];
  /** Names that came but match no one in the tracker. */
  unmatched: string[];
}

/** Attendance from the Attendance sheet's clean log, whose first row is the
 *  header (Meeting Date, Event, Member, Present): one occasion per event per
 *  date, named for the event. A member marked present on any of their rows
 *  for that event that day counts once. `only` keeps the events it matches. */
export function sheetGatherings(
  rows: string[][],
  people: Pick<Contact, 'id' | 'name' | 'isStudent'>[],
  only?: RegExp | ((event: string) => boolean),
): SheetAttendance {
  const keep = (event: string) => !only || (typeof only === 'function' ? only(event) : only.test(event));
  const header = (rows[0] ?? []).map((h) => normalizeName(String(h)));
  const col = (name: string, fallback: number) => {
    const index = header.indexOf(name);
    return index >= 0 ? index : fallback;
  };
  const dateCol = col('meeting date', 0);
  const eventCol = col('event', 1);
  const memberCol = col('member', 2);
  const presentCol = col('present', 3);

  const byOccasion = new Map<string, { event: string; day: string; present: Set<string> }>();
  const unmatched = new Set<string>();
  const idByName = new Map<string, string>();
  for (const row of rows.slice(1)) {
    const event = String(row[eventCol] ?? '').trim();
    if (!event || !keep(event)) continue;
    const day = sheetDay(String(row[dateCol] ?? ''));
    if (!day) continue;
    const key = `${event.toLowerCase()}|${day}`;
    const occasion = byOccasion.get(key) ?? { event, day, present: new Set<string>() };
    byOccasion.set(key, occasion);
    const mark = String(row[presentCol] ?? '').trim().toLowerCase();
    if (!['1', 'true', 'yes', 'x', 'present'].includes(mark)) continue;
    const member = String(row[memberCol] ?? '').trim();
    const nameKey = normalizeName(member);
    if (!nameKey) continue;
    if (!idByName.has(nameKey)) {
      const id = matchPerson(member, people);
      idByName.set(nameKey, id ?? `sheet:${member}`);
      if (!id) unmatched.add(member);
    }
    occasion.present.add(idByName.get(nameKey)!);
  }

  const gatherings = [...byOccasion.values()]
    .sort((a, b) => a.day.localeCompare(b.day) || a.event.localeCompare(b.event))
    .map(
      ({ event, day, present }, order) =>
        ({
          id: `sheet-${event.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${day}`,
          name: event,
          date: day,
          order,
          createdAt: day,
          attendance: { present: [...present] },
        }) as unknown as Gathering,
    );
  return { gatherings, unmatched: [...unmatched].sort() };
}

/** Bible study attendance alone, by the team's rule for the students. */
export function sheetBibleStudies(
  rows: string[][],
  people: Pick<Contact, 'id' | 'name' | 'isStudent'>[],
): SheetAttendance {
  return sheetGatherings(rows, people, /bible\s*study/i);
}
