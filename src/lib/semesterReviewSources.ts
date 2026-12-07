// What the semester review reads from outside its own record, kept pure so it
// can be tested without a network: a past "College students" review page on
// the Board, the shape the team wrote before the app kept burdens itself
// (## who serves, **Student**, then bullets with "- **Burden**:" lines), to
// bring last semester's burdens in.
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
