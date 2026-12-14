// Semester review — the team's end-of-term look back, computed from what the
// app already holds: the people tagged with the term's cohort tag ("Fall
// 2026"), the interaction log, and the Bible study Gatherings.
//
// Pure: the page reads the data and hands it here, and the Board snapshot is
// written from the same result, so the page and the frozen page agree.
//
// Definitions match the connector's `interaction_stats` (mcp/src/tools.ts):
// a day is the YYYY-MM-DD part of an interaction's dateTime; "followed up" is
// a second contact on a later day for someone first contacted this term;
// "steady" is two or more contacts with no gap over three weeks, through the
// end; "quiet" is someone reached before with no contact for over 30 days.
// Attendance is Bible study only, by the team's own rule.
import type { Contact, Gathering, Interaction, Rhythm, Stage } from '../types';
import { normalizeTag } from './tags';
import { isOnTeamPrayer } from './teamPrayer';

export type TermSeason = 'spring' | 'fall';
export interface Term {
  season: TermSeason;
  year: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const STEADY_MAX_GAP_DAYS = 21;
const QUIET_DAYS = 30;
const IN_PERSON_REGULAR_DAYS = 3;

const SEASON_TAG: Record<TermSeason, string> = { spring: 'Spring', fall: 'Fall' };

/** Jan to Jul belong to the spring semester, Aug to Dec to the fall one. */
export function termForDay(day: string): Term {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  return { season: month >= 8 ? 'fall' : 'spring', year };
}

/** The cohort tag a new person is stamped with that term, e.g. "Fall 2026". */
export function termTag(term: Term): string {
  return `${SEASON_TAG[term.season]} ${term.year}`;
}

/** A Firestore-safe id, e.g. "fall-2026". */
export function termId(term: Term): string {
  return `${term.season}-${term.year}`;
}

/** The short label the team says, e.g. "Fall '26". */
export function termLabel(term: Term): string {
  return `${SEASON_TAG[term.season]} '${String(term.year).slice(2)}`;
}

export function termWindow(term: Term): { start: string; end: string } {
  return term.season === 'fall'
    ? { start: `${term.year}-08-01`, end: `${term.year}-12-31` }
    : { start: `${term.year}-01-01`, end: `${term.year}-05-31` };
}

export function previousTerm(term: Term): Term {
  return term.season === 'fall' ? { season: 'spring', year: term.year } : { season: 'fall', year: term.year - 1 };
}

/** The term `day` falls in and the `count - 1` before it, newest first. */
export function recentTerms(day: string, count: number): Term[] {
  const terms: Term[] = [termForDay(day)];
  while (terms.length < count) terms.push(previousTerm(terms[terms.length - 1]));
  return terms;
}

function localDayOf(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function dayOf(value: unknown): string {
  if (typeof value !== 'string') return '';
  if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(value)) {
    const at = new Date(value);
    if (!Number.isNaN(at.getTime())) return localDayOf(at);
  }
  const day = value.slice(0, 10);
  return DAY_PATTERN.test(day) ? day : '';
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The Monday of the week `day` falls in. */
function weekStartOf(day: string): string {
  const offset = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(day, -offset);
}

function weekdayOf(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const BIBLE_STUDY = /bible\s*study/i;

/** Whether an occasion is a Bible study: a Rhythm occasion by its Rhythm's
 *  name, a one-off by its own. */
export function isBibleStudy(gathering: Gathering, rhythms: Pick<Rhythm, 'id' | 'name'>[]): boolean {
  if (gathering.rhythmId) {
    const rhythm = rhythms.find((r) => r.id === gathering.rhythmId);
    if (rhythm) return BIBLE_STUDY.test(rhythm.name);
  }
  return BIBLE_STUDY.test(gathering.name ?? '');
}

export type ContactKind = 'inPerson' | 'messages' | 'calls' | 'other';

// The composer's types, plus the older ones still in the log from before it
// was narrowed (text, phone, meet, appointment, gathering).
const KIND_BY_TYPE: Record<string, ContactKind> = {
  meeting: 'inPerson',
  visit: 'inPerson',
  meet: 'inPerson',
  appointment: 'inPerson',
  gathering: 'inPerson',
  chat: 'messages',
  email: 'messages',
  text: 'messages',
  call: 'calls',
  phone: 'calls',
};

/** How the review counts a contact of this type. */
export function contactKind(type: string | undefined): ContactKind {
  return KIND_BY_TYPE[type ?? ''] ?? 'other';
}

export interface ReviewInput {
  term: Term;
  /** Today, YYYY-MM-DD. A past term is measured at its own end. */
  asOf: string;
  contacts: Contact[];
  /** Every interaction, each carrying its `contactId`. */
  interactions: Interaction[];
  gatherings: Gathering[];
  rhythms: Pick<Rhythm, 'id' | 'name'>[];
  stages: Stage[];
  nameByUid: Record<string, string | undefined>;
  /** The Full-timers' uids. When given, only a Full-timer's claim or contact
   *  decides who serves a student, and a student served only by someone else
   *  (a Trainee) is left off the list; the numbers still count everyone. */
  fullTimers?: ReadonlySet<string>;
  /** Students a Full-timer added to or took off this term's list by hand, and
   *  the young people they put on the YP list by hand (#2215), plus students
   *  they count as Steady by hand when the contact pattern falls just outside
   *  the rule. */
  manual?: { added: string[]; removed: string[]; ypAdded?: string[]; steady?: string[]; sharedHeadings?: SharedHeading[] };
}

/** Full-timers who share one heading on this term's Students list, in the
 *  order their names are shown, joined with "/". */
export interface SharedHeading {
  members: string[];
}

/** A person as the review names them: a tracker id, or a sheet-only name. */
export interface PersonRef {
  id: string;
  name: string;
}

/** One logged contact, for the detail behind a chart or a number. */
export interface ContactItem {
  id: string;
  contactId: string;
  name: string;
  day: string;
  type: string;
  kind: ContactKind;
  by: string;
}

export type StatKey = 'cohort' | 'reached' | 'followedUp' | 'steady' | 'quiet' | 'meetsInPerson';

export interface ReviewStats {
  cohort: number;
  reached: number;
  followedUp: number;
  followUpMedianDays: number | null;
  steady: number;
  quiet: number;
  /** Met in person on three or more days this term: the reports' "consistent
   *  appointments". */
  meetsInPerson: number;
}

export interface WeekLoad {
  weekStart: string;
  inPerson: number;
  messages: number;
  calls: number;
  other: number;
}

export interface BibleStudyWeek {
  weekStart: string;
  present: number;
  meetings: number;
}

/** One day's Bible study across the term, as the report gives it. */
export interface BibleStudyDay {
  /** 0 = Sunday … 6 = Saturday. */
  weekday: number;
  meetings: number;
  /** Different people who came. */
  attendees: number;
  averagePerMeeting: number | null;
}

/** The team prayer list ("On our hearts") as it stands now; it keeps no
 *  history, so it is the same whichever term is open. */
export interface PrayerListCounts {
  total: number;
  brothers: number;
  sisters: number;
  /** Not marked brother or sister. */
  unmarked: number;
  inChurchLife: number;
  newer: number;
  people: PersonRef[];
}

export interface BibleStudyMeeting {
  date: string;
  present: PersonRef[];
}

/** One person's attendance across a meeting's days this term: how often they
 *  came, and, per day it meets, how many of that day's meetings. */
export interface PersonAttendance extends PersonRef {
  came: number;
  /** The days they came, oldest first. */
  days: string[];
  /** Each day of the week the meeting met, Sunday first: how many of that
   *  day's meetings they came to. Only days they came on. */
  byWeekday: StudentBibleStudy[];
}

/** Who came to a meeting and how often, most often first, from the same days
 *  its history lists. Counted per day of the week, so a Thursday regular is
 *  not read against the Wednesday meetings (#2143). */
export function attendanceByPerson(meetings: BibleStudyMeeting[]): PersonAttendance[] {
  const heldByWeekday = new Map<number, Set<string>>();
  const byPerson = new Map<string, { person: PersonRef; days: Set<string> }>();
  for (const meeting of meetings) {
    const weekday = weekdayOf(meeting.date);
    const held = heldByWeekday.get(weekday) ?? new Set<string>();
    held.add(meeting.date);
    heldByWeekday.set(weekday, held);
    for (const person of meeting.present) {
      const entry = byPerson.get(person.id) ?? { person, days: new Set<string>() };
      entry.days.add(meeting.date);
      byPerson.set(person.id, entry);
    }
  }
  return [...byPerson.values()]
    .map(({ person, days }) => {
      const sorted = [...days].sort();
      const byWeekday: StudentBibleStudy[] = [...heldByWeekday.entries()]
        .map(([weekday, held]) => ({
          weekday,
          attended: sorted.filter((day) => weekdayOf(day) === weekday).length,
          of: held.size,
        }))
        .filter((w) => w.attended > 0)
        .sort((a, b) => a.weekday - b.weekday);
      return { id: person.id, name: person.name, came: sorted.length, days: sorted, byWeekday };
    })
    .sort((a, b) => b.came - a.came || a.name.localeCompare(b.name));
}

/** The counts the team's report to the church gives, for the students on
 *  this term's list. */
export interface ReportCounts {
  students: number;
  brothers: number;
  sisters: number;
  inChurchLife: number;
  newer: number;
  inPersonContacts: number;
}

export interface StudentBibleStudy {
  /** 0 = Sunday … 6 = Saturday, the day that study meets. */
  weekday: number;
  attended: number;
  of: number;
}

export interface StudentRow {
  id: string;
  name: string;
  stage: string;
  contacts: number;
  lastContact: string | null;
  steady: boolean;
  /** Days since the last contact, when over 30. */
  quietDays: number | null;
  bibleStudy: StudentBibleStudy[];
  /** Put on this term's list by hand. */
  addedByHand: boolean;
}

/** The grade bands the YP pane groups young people by, oldest first (#2146). */
export type YpGrade = 'seniors' | 'juniors' | 'younger';

/** The bands in the order the pane shows them: seniors, juniors, younger. */
export const YP_GRADES: readonly YpGrade[] = ['seniors', 'juniors', 'younger'];

/** A band in the YP pane: a grade from `year`, or the people a Full-timer put
 *  on the list by hand before a school year was recorded (#2215). */
export type YpBand = YpGrade | 'ungraded';

/** Every band the pane shows, in order; the hand-added ones come last. */
export const YP_BANDS: readonly YpBand[] = [...YP_GRADES, 'ungraded'];

/** A school year below college, however the free-text "Other" year spells it. */
const SCHOOL_YEAR = /high\s*school|\bhs\b|middle\s*school|junior\s*high|elementary|\b(6|7|8|9|10|11|12)(st|nd|rd|th)?\s*grade\b/i;

/** The grade band a person's `year` puts them in for the YP pane, or null when
 *  they are not a young person (#2146). A high-school year is YP whatever
 *  `isStudent` says; college years stay out of the YP pane. */
export function ypGradeOf(person: Pick<Contact, 'year' | 'isStudent'>): YpGrade | null {
  const year = (person.year ?? '').trim();
  if (!year) return null;
  if (/^high school senior$/i.test(year)) return 'seniors';
  if (/^high school junior$/i.test(year)) return 'juniors';
  return SCHOOL_YEAR.test(year) ? 'younger' : null;
}

/** Which pane a burden belongs to: YP for a young person, the students
 *  otherwise (#2146). A person a Full-timer put on the YP list by hand is a
 *  young person whatever their `year` says (#2215). */
export function burdenSectionOf(person: Pick<Contact, 'year' | 'isStudent'>, onYpList = false): 'students' | 'yp' {
  return ypGradeOf(person) || onYpList ? 'yp' : 'students';
}

/** One grade of the YP pane (#2146). */
export interface YpGradeGroup {
  grade: YpBand;
  rows: StudentRow[];
}

export interface ServingGroup {
  /** Who serves these students: whoever claims them, else whoever has logged
   *  the most contact with them. Null when no one has done either. */
  label: string | null;
  /** The Full-timers the heading names, in its order. */
  uids: string[];
  rows: StudentRow[];
}

export interface SemesterReview {
  term: Term;
  window: { start: string; end: string };
  stats: ReviewStats;
  /** Who each number counts, for its detail. */
  statPeople: Record<StatKey, PersonRef[]>;
  stageCounts: { label: string | null; count: number; people: PersonRef[] }[];
  weeks: WeekLoad[];
  /** Every contact the whole team logged this term, oldest first. */
  contacts: ContactItem[];
  bibleStudy: {
    meetings: number;
    attendees: number;
    averagePerMeeting: number | null;
    weeks: BibleStudyWeek[];
    list: BibleStudyMeeting[];
    /** Each day it meets, Sunday first. */
    byDay: BibleStudyDay[];
  };
  groups: ServingGroup[];
  /** The young people on this term's list, by grade: the same rows as the
   *  students, grouped from `year` (#2146). */
  ypGroups: YpGradeGroup[];
  report: ReportCounts;
  prayerList: PrayerListCounts;
  /** Students left off because only someone other than a Full-timer serves
   *  them; a Full-timer can add any of them back by hand. */
  servedByOthers: PersonRef[];
  /** Students taken off this term's list by hand, so they can be put back. */
  removed: PersonRef[];
}

/** Who reached the person: the named reacher when a Full-timer logged it on
 *  their behalf, else the logger. */
export function reacherOf(row: Interaction): string {
  return row.reachedById || row.userId || '';
}

/** Per person, how many contacts each teammate logged with them up to `end`,
 *  and the day of their latest one. */
function contactsByReacher(input: ReviewInput, end: string): Map<string, Map<string, { count: number; last: string }>> {
  const byContact = new Map<string, Map<string, { count: number; last: string }>>();
  for (const row of input.interactions) {
    const day = dayOf(row.dateTime);
    const uid = reacherOf(row);
    if (!row.contactId || !uid || !day || day > end) continue;
    const reachers = byContact.get(row.contactId) ?? new Map<string, { count: number; last: string }>();
    const entry = reachers.get(uid) ?? { count: 0, last: '' };
    entry.count++;
    if (day > entry.last) entry.last = day;
    reachers.set(uid, entry);
    byContact.set(row.contactId, reachers);
  }
  return byContact;
}

/** Who serves a student, by the team's rule: whoever has claimed them as their
 *  own (every claimer, when several have); if no one has, the teammate who has
 *  logged the most contact with them, ties going to the latest contact. Who
 *  first added the person does not count. */
function servingLabel(
  contact: Contact,
  reachers: Map<string, { count: number; last: string }> | undefined,
  nameByUid: Record<string, string | undefined>,
  fullTimers?: ReadonlySet<string>,
  sharedHeadings?: readonly SharedHeading[],
): { label: string | null; uids: string[]; others: boolean } {
  const counts = (uid: string) => !fullTimers || fullTimers.has(uid);
  const named = (uid: string) => Boolean(nameByUid[uid]?.trim());
  // Full-timers who share one heading this term show under it, whichever of
  // them serves the student.
  const shared = (uids: string[]) => {
    const heading = sharedHeadings?.find((h) => uids.every((uid) => h.members.includes(uid)));
    if (!heading) return null;
    const label = heading.members.filter(named).map((uid) => nameByUid[uid]!.trim()).join('/');
    return label ? { label, uids: heading.members.filter(named), others: false } : null;
  };
  const allCarers = contact.carers ?? [];
  const carerUids = [...new Set(allCarers.filter(counts).filter(named))].sort((a, b) =>
    nameByUid[a]!.trim().localeCompare(nameByUid[b]!.trim()),
  );
  const carers = [...new Set(carerUids.map((uid) => nameByUid[uid]!.trim()))];
  if (carers.length) return shared(carerUids) ?? { label: carers.join(' & '), uids: carerUids, others: false };
  const all = [...(reachers ?? new Map()).entries()];
  const ranked = all
    .filter(([uid]) => counts(uid))
    .map(([uid, entry]) => ({ uid, name: nameByUid[uid]?.trim() ?? '', ...entry }))
    .filter((r) => r.name)
    .sort((a, b) => b.count - a.count || b.last.localeCompare(a.last) || a.name.localeCompare(b.name));
  if (ranked[0]) return shared([ranked[0].uid]) ?? { label: ranked[0].name, uids: [ranked[0].uid], others: false };
  // Someone else claims or has reached them, but no Full-timer has.
  const touched = [...allCarers, ...all.map(([uid]) => uid)];
  const others = Boolean(fullTimers) && touched.length > 0 && !touched.some((uid) => fullTimers!.has(uid));
  return { label: null, uids: [], others };
}

function hasTag(contact: Contact, tag: string): boolean {
  return (contact.tags ?? []).some((t) => normalizeTag(t) === tag);
}

/** The numbers at the top, for one term. Split out so the page can compare
 *  the term before without building its rows. */
function termStats(
  input: ReviewInput,
  daysByContact: Map<string, string[]>,
  start: string,
  end: string,
  tag: string,
  inPersonDays: Map<string, Set<string>>,
) {
  const steadyByHand = new Set(input.manual?.steady ?? []);
  const cohort = input.contacts.filter((c) => hasTag(c, tag) || steadyByHand.has(c.id));
  const people: Record<StatKey, PersonRef[]> = {
    cohort: [],
    reached: [],
    followedUp: [],
    steady: [],
    quiet: [],
    meetsInPerson: [],
  };
  const followUps: number[] = [];
  for (const person of cohort) {
    const ref = { id: person.id, name: person.name };
    people.cohort.push(ref);
    const all = (daysByContact.get(person.id) ?? []).filter((d) => d <= end);
    const inWindow = all.filter((d) => d >= start);
    if (inWindow.length) people.reached.push(ref);

    const first = all[0];
    if (first && first >= start) {
      const next = all.find((d) => d > first);
      if (next) {
        followUps.push(daysBetween(first, next));
        people.followedUp.push(ref);
      }
    }

    const uniqueInWindow = [...new Set(inWindow)];
    if (steadyByHand.has(person.id)) {
      people.steady.push(ref);
    } else if (uniqueInWindow.length >= 2) {
      let gap = daysBetween(uniqueInWindow[uniqueInWindow.length - 1], end);
      for (let i = 1; i < uniqueInWindow.length; i++) gap = Math.max(gap, daysBetween(uniqueInWindow[i - 1], uniqueInWindow[i]));
      if (gap <= STEADY_MAX_GAP_DAYS) people.steady.push(ref);
    }

    const last = all[all.length - 1];
    if (last && daysBetween(last, end) > QUIET_DAYS) people.quiet.push(ref);

    const met = [...(inPersonDays.get(person.id) ?? [])].filter((d) => d >= start).filter((d) => end >= d);
    if (met.length >= IN_PERSON_REGULAR_DAYS) people.meetsInPerson.push(ref);
  }
  for (const list of Object.values(people)) list.sort((a, b) => a.name.localeCompare(b.name));
  return {
    cohort,
    people,
    stats: {
      cohort: cohort.length,
      reached: people.reached.length,
      followedUp: followUps.length,
      followUpMedianDays: median(followUps),
      steady: people.steady.length,
      quiet: people.quiet.length,
      meetsInPerson: people.meetsInPerson.length,
    } satisfies ReviewStats,
  };
}

/** Per person, the days they were met in person. */
function inPersonDaysOf(input: ReviewInput, asOf: string): Map<string, Set<string>> {
  const days = new Map<string, Set<string>>();
  for (const row of input.interactions) {
    const day = dayOf(row.dateTime);
    if (!row.contactId || !day || day > asOf) continue;
    if ((KIND_BY_TYPE[row.type ?? ''] ?? 'other') !== 'inPerson') continue;
    const set = days.get(row.contactId) ?? new Set<string>();
    set.add(day);
    days.set(row.contactId, set);
  }
  return days;
}

function contactDays(input: ReviewInput, asOf: string): Map<string, string[]> {
  const days = new Map<string, string[]>();
  for (const row of input.interactions) {
    const day = dayOf(row.dateTime);
    if (!row.contactId || !day || day > asOf) continue;
    const list = days.get(row.contactId) ?? [];
    list.push(day);
    days.set(row.contactId, list);
  }
  for (const list of days.values()) list.sort();
  return days;
}

/** Where a term is measured: its own end, or today while it is still running. */
function measuredEnd(term: Term, asOf: string): string {
  const { end } = termWindow(term);
  return asOf < end ? asOf : end;
}

/** The numbers at the top for any term, e.g. the one before, to compare. */
export function semesterStats(input: ReviewInput, term: Term): ReviewStats {
  const days = contactDays(input, input.asOf);
  return termStats(
    input,
    days,
    termWindow(term).start,
    measuredEnd(term, input.asOf),
    termTag(term),
    inPersonDaysOf(input, input.asOf),
  ).stats;
}

export function buildSemesterReview(input: ReviewInput): SemesterReview {
  const { term, asOf } = input;
  const { start } = termWindow(term);
  const end = measuredEnd(term, asOf);
  const tag = termTag(term);
  const daysByContact = contactDays(input, asOf);
  const { cohort, stats, people: statPeople } = termStats(
    input,
    daysByContact,
    start,
    end,
    tag,
    inPersonDaysOf(input, asOf),
  );
  const personName = new Map(input.contacts.map((c) => [c.id, c.name]));

  // ── Steps ──
  const byStage = new Map<string, PersonRef[]>();
  const noStage: PersonRef[] = [];
  for (const person of cohort) {
    const stage = person.stage?.trim();
    const ref = { id: person.id, name: person.name };
    if (stage) byStage.set(stage, [...(byStage.get(stage) ?? []), ref]);
    else noStage.push(ref);
  }
  const ordered = [...input.stages].sort((a, b) => a.order - b.order).map((s) => s.label);
  const byName = (a: PersonRef, b: PersonRef) => a.name.localeCompare(b.name);
  const stageCounts: SemesterReview['stageCounts'] = ordered
    .filter((label) => byStage.has(label))
    .map((label) => ({ label, count: byStage.get(label)!.length, people: byStage.get(label)!.sort(byName) }));
  for (const [label, people] of byStage) {
    if (!ordered.includes(label)) stageCounts.push({ label, count: people.length, people: people.sort(byName) });
  }
  if (noStage.length) stageCounts.push({ label: null, count: noStage.length, people: noStage.sort(byName) });

  // ── Contacts by week and kind, the whole team's ──
  const weeks: WeekLoad[] = [];
  const weekIndex = new Map<string, WeekLoad>();
  for (let week = weekStartOf(start); week <= end; week = addDays(week, 7)) {
    const entry = { weekStart: week, inPerson: 0, messages: 0, calls: 0, other: 0 };
    weeks.push(entry);
    weekIndex.set(week, entry);
  }
  const contactItems: ContactItem[] = [];
  for (const row of input.interactions) {
    const day = dayOf(row.dateTime);
    if (!day || day < start || day > end) continue;
    const kind = KIND_BY_TYPE[row.type ?? ''] ?? 'other';
    const entry = weekIndex.get(weekStartOf(day));
    if (entry) entry[kind]++;
    const reacher = reacherOf(row);
    contactItems.push({
      id: row.id,
      contactId: row.contactId ?? '',
      name: personName.get(row.contactId ?? '') ?? '',
      day,
      type: row.type ?? '',
      kind,
      by: (row.reachedById ? row.reachedByName : row.userName) || input.nameByUid[reacher] || '',
    });
  }
  contactItems.sort((a, b) => a.day.localeCompare(b.day) || a.name.localeCompare(b.name));

  // ── Bible study ──
  const studies = input.gatherings
    .filter((g) => !g.cancelled && g.attendance !== undefined)
    .filter((g) => g.date >= start)
    .filter((g) => end >= g.date)
    .filter((g) => isBibleStudy(g, input.rhythms))
    .sort((a, b) => a.date.localeCompare(b.date));
  const attendees = new Set<string>();
  const bsWeeks = new Map<string, BibleStudyWeek>();
  const meetingsBySeries = new Map<string, { weekday: number; ids: string[] }>();
  for (const g of studies) {
    const present = g.attendance?.present ?? [];
    present.forEach((id) => attendees.add(id));
    const week = weekStartOf(g.date);
    const entry = bsWeeks.get(week) ?? { weekStart: week, present: 0, meetings: 0 };
    entry.present += present.length;
    entry.meetings++;
    bsWeeks.set(week, entry);
    const key = g.rhythmId ?? `once-${weekdayOf(g.date)}`;
    const series = meetingsBySeries.get(key) ?? { weekday: weekdayOf(g.date), ids: [] };
    series.ids.push(g.id);
    meetingsBySeries.set(key, series);
  }
  const presentTotal = studies.reduce((sum, g) => sum + (g.attendance?.present.length ?? 0), 0);
  const presentAt = new Map<string, Set<string>>();
  for (const g of studies) {
    for (const id of g.attendance?.present ?? []) {
      const set = presentAt.get(id) ?? new Set<string>();
      set.add(g.id);
      presentAt.set(id, set);
    }
  }

  const byWeekday = new Map<number, { meetings: number; present: number; people: Set<string> }>();
  for (const g of studies) {
    const day = byWeekday.get(weekdayOf(g.date)) ?? { meetings: 0, present: 0, people: new Set<string>() };
    const present = g.attendance?.present ?? [];
    day.meetings++;
    day.present += present.length;
    present.forEach((id) => day.people.add(id));
    byWeekday.set(weekdayOf(g.date), day);
  }
  const byDay: BibleStudyDay[] = [...byWeekday.entries()]
    .sort(([a], [b]) => a - b)
    .map(([weekday, day]) => ({
      weekday,
      meetings: day.meetings,
      attendees: day.people.size,
      averagePerMeeting: Math.round((day.present / day.meetings) * 10) / 10,
    }));

  // ── Students, by who serves them ──
  const reachersByContact = contactsByReacher(input, end);
  const groupMap = new Map<string | null, StudentRow[]>();
  const uidsByLabel = new Map<string | null, string[]>();
  const ypMap = new Map<YpBand, StudentRow[]>();
  const added = new Set(input.manual?.added ?? []);
  const steadyByHand = new Set(input.manual?.steady ?? []);
  const ypByHand = new Set(input.manual?.ypAdded ?? []);
  const removedIds = new Set(input.manual?.removed ?? []);
  const removed: PersonRef[] = [];
  const servedByOthers: PersonRef[] = [];
  const listed: Contact[] = [];

  /** One person's row, the same for a student and a young person. */
  const rowOf = (person: Contact, byHand: boolean, all: string[], inWindow: string[]): StudentRow => {
    const went = presentAt.get(person.id);
    const uniqueInWindow = [...new Set(inWindow)];
    let steady = steadyByHand.has(person.id);
    if (!steady && uniqueInWindow.length >= 2) {
      let gap = daysBetween(uniqueInWindow[uniqueInWindow.length - 1], end);
      for (let i = 1; i < uniqueInWindow.length; i++) gap = Math.max(gap, daysBetween(uniqueInWindow[i - 1], uniqueInWindow[i]));
      steady = gap <= STEADY_MAX_GAP_DAYS;
    }
    const last = all[all.length - 1] ?? null;
    const since = last ? daysBetween(last, end) : null;
    const bibleStudy: StudentBibleStudy[] = [];
    if (went) {
      for (const series of meetingsBySeries.values()) {
        const attended = series.ids.filter((id) => went.has(id)).length;
        if (attended) bibleStudy.push({ weekday: series.weekday, attended, of: series.ids.length });
      }
      bibleStudy.sort((a, b) => a.weekday - b.weekday);
    }
    return {
      id: person.id,
      name: person.name,
      stage: person.stage ?? '',
      contacts: inWindow.length,
      lastContact: last,
      steady,
      quietDays: since !== null && since > QUIET_DAYS ? since : null,
      bibleStudy,
      addedByHand: byHand,
    };
  };

  for (const person of input.contacts) {
    // A young person is on the YP list by their year, or because a Full-timer
    // put them there by hand when no school year was recorded (#2215); the YP
    // list is never filtered by who serves them.
    const grade = ypGradeOf(person);
    const asYp = grade !== null || ypByHand.has(person.id);
    const byHand = added.has(person.id) || ypByHand.has(person.id);
    if (!asYp && person.isStudent !== true && !byHand) continue;
    const all = (daysByContact.get(person.id) ?? []).filter((d) => d <= end);
    const inWindow = all.filter((d) => d >= start);
    const went = presentAt.get(person.id);
    const tagged = hasTag(person, tag);
    if (!byHand && !tagged && !inWindow.length && !went) continue;
    if (removedIds.has(person.id)) {
      removed.push({ id: person.id, name: person.name });
      continue;
    }
    if (asYp) {
      const band: YpBand = grade ?? 'ungraded';
      ypMap.set(band, [...(ypMap.get(band) ?? []), rowOf(person, byHand, all, inWindow)]);
      continue;
    }
    const serving = servingLabel(
      person,
      reachersByContact.get(person.id),
      input.nameByUid,
      input.fullTimers,
      input.manual?.sharedHeadings,
    );
    if (serving.others && !byHand) {
      servedByOthers.push({ id: person.id, name: person.name });
      continue;
    }
    listed.push(person);

    const label = serving.label;
    const rows = groupMap.get(label) ?? [];
    rows.push(rowOf(person, byHand, all, inWindow));
    groupMap.set(label, rows);
    if (!uidsByLabel.has(label)) uidsByLabel.set(label, serving.uids);
  }
  const groups: ServingGroup[] = [...groupMap.entries()]
    .map(([label, rows]) => ({
      label,
      uids: uidsByLabel.get(label) ?? [],
      rows: rows.sort((a, b) => b.contacts - a.contacts || a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => {
      if (a.label === null) return 1;
      if (b.label === null) return -1;
      return b.rows.length - a.rows.length || a.label.localeCompare(b.label);
    });
  const ypGroups: YpGradeGroup[] = YP_BANDS.filter((grade) => ypMap.has(grade)).map((grade) => ({
    grade,
    rows: (ypMap.get(grade) ?? []).sort((a, b) => b.contacts - a.contacts || a.name.localeCompare(b.name)),
  }));

  const nameOf = (id: string) => personName.get(id) ?? (id.startsWith('sheet:') ? id.slice(6) : '');
  const byNameRef = (a: PersonRef, b: PersonRef) => a.name.localeCompare(b.name);
  const gender = (c: Contact) => (c.gender ?? '').trim().toLowerCase();
  const isBrother = (c: Contact) => ['m', 'male', 'brother'].includes(gender(c));
  const isSister = (c: Contact) => ['f', 'female', 'sister'].includes(gender(c));
  const praying = input.contacts.filter((c) => isOnTeamPrayer(c));
  const listedIds = new Set(listed.map((c) => c.id));
  return {
    term,
    window: { start, end },
    stats,
    statPeople,
    stageCounts,
    weeks,
    contacts: contactItems,
    bibleStudy: {
      meetings: studies.length,
      attendees: attendees.size,
      averagePerMeeting: studies.length ? Math.round((presentTotal / studies.length) * 10) / 10 : null,
      weeks: [...bsWeeks.values()],
      list: studies.map((g) => ({
        date: g.date,
        present: (g.attendance?.present ?? []).map((id) => ({ id, name: nameOf(id) })).sort(byNameRef),
      })),
      byDay,
    },
    groups,
    ypGroups,
    report: {
      students: listed.length,
      brothers: listed.filter(isBrother).length,
      sisters: listed.filter(isSister).length,
      inChurchLife: listed.filter((c) => c.inChurchLife === true).length,
      newer: listed.filter((c) => c.inChurchLife !== true).length,
      inPersonContacts: contactItems.filter((c) => c.kind === 'inPerson' && listedIds.has(c.contactId)).length,
    },
    prayerList: {
      total: praying.length,
      brothers: praying.filter(isBrother).length,
      sisters: praying.filter(isSister).length,
      unmarked: praying.filter((c) => !isBrother(c) && !isSister(c)).length,
      inChurchLife: praying.filter((c) => c.inChurchLife === true).length,
      newer: praying.filter((c) => c.inChurchLife !== true).length,
      people: praying.map((c) => ({ id: c.id, name: c.name })).sort(byNameRef),
    },
    servedByOthers: servedByOthers.sort(byNameRef),
    removed: removed.sort(byNameRef),
  };
}

export interface ReviewNote {
  burden: string;
  howItWent: string;
  /** What the team said when they went over this student together. */
  teamNotes?: string;
  /** Free-form notes about this person; optional for older saved reviews. */
  notes?: string;
}

/** One person's block on the Board page: their facts, then what the team said
 *  about them. */
function personMarkdown(
  row: StudentRow,
  note: ReviewNote | undefined,
  t: (key: string) => string,
): string[] {
  const facts = [row.stage, `${t('semester_review.contacts')}: ${row.contacts}`];
  for (const bs of row.bibleStudy) facts.push(`${t('semester_review.bible_study')}: ${bs.attended}/${bs.of}`);
  const lines = [`**${row.name}** · ${facts.filter(Boolean).join(' · ')}`, ''];
  const said = [
    [t('semester_review.burden'), note?.burden],
    [t('semester_review.how_it_went'), note?.howItWent],
    [t('semester_review.team_notes'), note?.teamNotes],
    [t('semester_review.notes'), note?.notes],
  ].filter(([, text]) => text?.trim());
  for (const [label, text] of said) lines.push(`- ${label}: ${text!.trim()}`);
  if (said.length) lines.push('');
  return lines;
}

/** The students under who serves them (#2146: the YP pane reuses the same
 *  per-person block). */
function studentGroupsMarkdown(
  review: SemesterReview,
  notes: Record<string, ReviewNote | undefined>,
  t: (key: string) => string,
): string[] {
  const lines: string[] = [];
  for (const group of review.groups) {
    lines.push(`## ${group.label ?? t('semester_review.nobody_yet')}`, '');
    for (const row of group.rows) lines.push(...personMarkdown(row, notes[row.id], t));
  }
  return lines;
}

/** The YP pane as Board markdown: a heading per grade, then each person. Empty
 *  when the term has no young people (#2146). */
export function ypMarkdown(
  review: SemesterReview,
  notes: Record<string, ReviewNote | undefined>,
  t: (key: string) => string,
): string[] {
  if (!review.ypGroups.length) return [];
  const lines: string[] = [`## ${t('semester_review.yp')}`, ''];
  for (const group of review.ypGroups) {
    lines.push(`### ${t(`semester_review.yp_grade_${group.grade}`)}`, '');
    for (const row of group.rows) lines.push(...personMarkdown(row, notes[row.id], t));
  }
  return lines;
}

/** The numbers at the top and the students, before the YP pane: what the full
 *  review keeps under its Students heading. */
export function reviewHeadMarkdown(
  review: SemesterReview,
  notes: Record<string, ReviewNote | undefined>,
  t: (key: string) => string,
): string[] {
  const { stats } = review;
  const label = termLabel(review.term);
  const lines: string[] = [
    `# ${t('semester_review.board_title').replace('{term}', label)}`,
    '',
    `- ${t('semester_review.stat_reached')}: ${stats.reached} / ${stats.cohort}`,
    `- ${t('semester_review.stat_followed_up')}: ${stats.followedUp}`,
    `- ${t('semester_review.stat_steady')}: ${stats.steady}`,
    `- ${t('semester_review.stat_quiet')}: ${stats.quiet}`,
    `- ${t('semester_review.stat_meets_in_person')}: ${stats.meetsInPerson}`,
    `- ${t('semester_review.bible_study')}: ${review.bibleStudy.meetings} · ${review.bibleStudy.attendees}`,
    ...review.bibleStudy.byDay.map(
      (day) =>
        `- ${t('semester_review.report_bible_study_day').replace('{day}', t(`semester_review.weekday_${day.weekday}`))}: ${day.meetings} · ${day.attendees}`,
    ),
    `- ${t('semester_review.report_prayer')}: ${review.prayerList.total}`,
    '',
  ];
  lines.push(...studentGroupsMarkdown(review, notes, t));
  return lines;
}

/** The Board page a review freezes into: the numbers, then each student under
 *  who serves them, then the young people by grade. `t` resolves the page's
 *  words, so the snapshot reads in the app's language. */
export function reviewMarkdown(
  review: SemesterReview,
  notes: Record<string, ReviewNote | undefined>,
  t: (key: string) => string,
): string {
  const lines = reviewHeadMarkdown(review, notes, t);
  lines.push(...ypMarkdown(review, notes, t));
  return `${lines.join('\n').trimEnd()}\n`;
}
