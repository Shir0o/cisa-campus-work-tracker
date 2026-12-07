// The rest of the team's semester review doc, beside the students: each
// section the doc has (Coordination, Campus, Trainees, Church life, Community
// saints, Miscellaneous, Report) gets the numbers the app already holds and
// one notes box the team writes together.
//
// Pure: the page reads the data and hands it here, and the Board page a review
// freezes into is written from the same result.
import type { Contact, Gathering, Interaction, Rhythm } from '../types';
import {
  contactKind,
  dayOf,
  reacherOf,
  reviewMarkdown,
  termLabel,
  type BibleStudyMeeting,
  type ContactItem,
  type PersonRef,
  type ReviewNote,
  type SemesterReview,
} from './semesterReview';

/** The doc's sections after the students, in the doc's order. */
export const SECTION_KEYS = ['coordination', 'campus', 'trainees', 'churchLife', 'community', 'misc', 'report'] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];

export function isSectionKey(value: string): value is SectionKey {
  return (SECTION_KEYS as readonly string[]).includes(value);
}

/** Where a meeting belongs in the doc, by its name. Anything else (a service
 *  like hall cleaning) is left out of both. */
export type MeetingArea = 'campus' | 'churchLife';

const CAMPUS = /bible\s*study|singing|gospel|club|campus/i;
const CHURCH_LIFE = /\bya\b|\byp\b|young (adults|people)|new believers|life lessons|prayer|small group|lord'?s (day|table)/i;

export function meetingArea(name: string): MeetingArea | null {
  if (CAMPUS.test(name)) return 'campus';
  if (CHURCH_LIFE.test(name)) return 'churchLife';
  return null;
}

export interface ScheduleItem {
  id: string;
  name: string;
  /** 0 = Sunday … 6 = Saturday, for a weekly rhythm. */
  days: number[];
  monthly: boolean;
  location: string;
}

export interface MeetingSummary {
  name: string;
  area: MeetingArea;
  meetings: BibleStudyMeeting[];
  /** Different people who came at least once. */
  attendees: number;
  averagePerMeeting: number | null;
}

export interface TraineeRow {
  uid: string;
  name: string;
  contacts: number;
  people: number;
  students: number;
  items: ContactItem[];
}

export interface CommunityRow extends PersonRef {
  contacts: number;
  inPerson: number;
  last: string;
  /** Who reached them, by name. */
  by: string[];
}

export interface SectionFacts {
  schedule: ScheduleItem[];
  meetings: MeetingSummary[];
  trainees: TraineeRow[];
  /** Students on this term's list who are in the church life. */
  churchStudents: PersonRef[];
  /** Saints in the church life who aren't students, reached this term. */
  community: CommunityRow[];
  communityItems: ContactItem[];
}

export interface SectionInput {
  window: { start: string; end: string };
  contacts: Contact[];
  interactions: Interaction[];
  gatherings: Gathering[];
  rhythms: Rhythm[];
  /** The Trainees, by uid. */
  trainees: { uid: string; name: string }[];
  nameByUid: Record<string, string | undefined>;
  /** The students on this term's list. */
  studentIds: ReadonlySet<string>;
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/** Whether an ISO day falls between two others, both included. */
function between(day: string, from: string, to: string): boolean {
  if (day < from) return false;
  return day <= to;
}

export function buildSectionFacts(input: SectionInput): SectionFacts {
  const { start, end } = input.window;
  const contactById = new Map(input.contacts.map((c) => [c.id, c]));
  const nameOf = (id: string) => contactById.get(id)?.name ?? (id.startsWith('sheet:') ? id.slice(6) : id);

  // ── Coordination: the rhythms running this term ──
  const schedule: ScheduleItem[] = input.rhythms
    .filter((r) => {
      const startsInTime = !r.termStart || r.termStart <= end;
      return startsInTime && (!r.termEnd || r.termEnd >= start);
    })
    .map((r) => ({
      id: r.id,
      name: r.name,
      days: [...(r.cadence?.days ?? [])].sort((a, b) => a - b),
      monthly: r.cadence?.type === 'monthly',
      location: r.location ?? '',
    }))
    .sort((a, b) => Number(a.monthly) - Number(b.monthly) || (a.days[0] ?? 7) - (b.days[0] ?? 7) || byName(a, b));

  // ── Campus and church life: who came to each meeting ──
  const rhythmName = new Map(input.rhythms.map((r) => [r.id, r.name]));
  const byMeeting = new Map<string, Map<string, Set<string>>>();
  for (const g of input.gatherings) {
    if (g.cancelled || g.attendance === undefined || g.date < start || g.date > end) continue;
    const name = ((g.rhythmId && rhythmName.get(g.rhythmId)) || g.name || '').trim();
    if (!name || !meetingArea(name)) continue;
    const days = byMeeting.get(name) ?? new Map<string, Set<string>>();
    const present = days.get(g.date) ?? new Set<string>();
    for (const id of g.attendance.present ?? []) present.add(id);
    days.set(g.date, present);
    byMeeting.set(name, days);
  }
  const meetings: MeetingSummary[] = [...byMeeting.entries()]
    .map(([name, days]) => {
      const list = [...days.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, present]) => ({
          date,
          present: [...present].map((id) => ({ id, name: nameOf(id) })).sort(byName),
        }));
      const total = list.reduce((sum, m) => sum + m.present.length, 0);
      return {
        name,
        area: meetingArea(name)!,
        meetings: list,
        attendees: new Set(list.flatMap((m) => m.present.map((p) => p.id))).size,
        averagePerMeeting: list.length ? Math.round((total / list.length) * 10) / 10 : null,
      };
    })
    .sort((a, b) => b.meetings.length - a.meetings.length || byName(a, b));

  // ── Contacts this term, for the Trainees and the community saints ──
  const inWindow = input.interactions
    .map((row) => ({ row, day: dayOf(row.dateTime) }))
    .filter(({ day }) => Boolean(day) && between(day, start, end))
    .sort((a, b) => a.day.localeCompare(b.day));
  const itemOf = (row: Interaction, day: string): ContactItem => ({
    id: row.id,
    contactId: row.contactId ?? '',
    name: nameOf(row.contactId ?? ''),
    day,
    type: row.type ?? '',
    kind: contactKind(row.type),
    by: (row.reachedById ? row.reachedByName : row.userName) || input.nameByUid[reacherOf(row)] || '',
  });

  const trainees: TraineeRow[] = input.trainees
    .map(({ uid, name }) => {
      const items = inWindow.filter(({ row }) => reacherOf(row) === uid).map(({ row, day }) => itemOf(row, day));
      const people = new Set(items.map((i) => i.contactId).filter(Boolean));
      const students = [...people].filter((id) => contactById.get(id)?.isStudent);
      return { uid, name, contacts: items.length, people: people.size, students: students.length, items };
    })
    .sort((a, b) => b.contacts - a.contacts || byName(a, b));

  const churchStudents = [...input.studentIds]
    .map((id) => contactById.get(id))
    .filter((c): c is Contact => Boolean(c?.inChurchLife))
    .map((c) => ({ id: c.id, name: c.name }))
    .sort(byName);

  const communityById = new Map<string, CommunityRow>();
  const communityItems: ContactItem[] = [];
  for (const { row, day } of inWindow) {
    const person = contactById.get(row.contactId ?? '');
    if (!person || person.isStudent || !person.inChurchLife) continue;
    const item = itemOf(row, day);
    communityItems.push(item);
    const entry = communityById.get(person.id) ?? {
      id: person.id,
      name: person.name,
      contacts: 0,
      inPerson: 0,
      last: '',
      by: [],
    };
    entry.contacts++;
    if (item.kind === 'inPerson') entry.inPerson++;
    if (day > entry.last) entry.last = day;
    if (item.by && !entry.by.includes(item.by)) entry.by.push(item.by);
    communityById.set(person.id, entry);
  }
  const community = [...communityById.values()].sort((a, b) => b.contacts - a.contacts || byName(a, b));

  return { schedule, meetings, trainees, churchStudents, community, communityItems };
}

/** The doc's sections from a review page the team wrote on the Board, by its
 *  top-level numbered headings ("1. **Coordination**"). Sections the app
 *  doesn't keep (the students, the statistics) are left out. */
export function parsePastSections(md: string): Partial<Record<SectionKey, string>> {
  const out: Partial<Record<SectionKey, string>> = {};
  const lines = (md ?? '').replace(/\r\n/g, '\n').split('\n');
  let key: SectionKey | null = null;
  let body: string[] = [];
  const flush = () => {
    if (!key) return;
    const text = dedent(body).trim();
    if (text) out[key] = out[key] ? `${out[key]}\n\n${text}` : text;
  };
  for (const line of lines) {
    const heading = /^(?:\d+\.|#{1,2})\s+(?:\*\*)?([^*:]+)(?:\*\*)?\s*:?(?:\*\*)?\s*(.*)$/.exec(line);
    const found = heading ? sectionOf(heading[1]) : undefined;
    if (heading && found !== undefined) {
      flush();
      key = found;
      body = heading[2] ? [heading[2]] : [];
      continue;
    }
    if (key) body.push(line);
  }
  flush();
  return out;
}

/** Which section a heading names; null for a heading of the doc the app keeps
 *  elsewhere, undefined for anything else. */
function sectionOf(title: string): SectionKey | null | undefined {
  const text = title.trim().toLowerCase();
  if (/^coordination\b/.test(text)) return 'coordination';
  if (/^campus\b/.test(text)) return 'campus';
  if (/^trainees?\b/.test(text)) return 'trainees';
  if (/^church\s*life\b/.test(text)) return 'churchLife';
  if (/^community\b/.test(text)) return 'community';
  if (/^misc/.test(text)) return 'misc';
  if (/^report\b/.test(text)) return 'report';
  if (/^(college\s+students|students|statistics)\b/.test(text)) return null;
  return undefined;
}

function dedent(lines: string[]): string {
  const indents = lines.filter((l) => l.trim()).map((l) => /^ */.exec(l)![0].length);
  const cut = indents.length ? Math.min(...indents) : 0;
  return lines.map((l) => l.slice(Math.min(cut, /^ */.exec(l)![0].length))).join('\n');
}

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** A first draft of the report to the church, in the order past reports gave
 *  it, from this term's numbers. The team edits it before it goes anywhere. */
export function reportDraft(
  review: SemesterReview,
  facts: SectionFacts,
  team: { fullTimers: number; trainees: number },
  t: (key: string) => string,
): string {
  const fill = (key: string, values: Record<string, string | number>) =>
    Object.entries(values).reduce((out, [k, v]) => out.split(`{${k}}`).join(String(v)), t(key));
  const { stats, report } = review;
  const lines = [
    fill('semester_review.draft_intro', { term: termLabel(review.term) }),
    '',
    `- ${fill('semester_review.draft_team', team)}`,
    `- ${fill('semester_review.draft_students', {
      students: report.students,
      brothers: report.brothers,
      sisters: report.sisters,
      church: report.inChurchLife,
      newer: report.newer,
    })}`,
    `- ${fill('semester_review.draft_contacts', {
      reached: stats.reached,
      cohort: stats.cohort,
      followed: stats.followedUp,
      regular: stats.meetsInPerson,
    })}`,
  ];
  for (const meeting of facts.meetings) {
    lines.push(
      `- ${fill('semester_review.draft_meeting', {
        name: meeting.name,
        n: meeting.meetings.length,
        people: meeting.attendees,
        avg: meeting.averagePerMeeting ?? 0,
      })}`,
    );
  }
  const traineeContacts = facts.trainees.reduce((sum, r) => sum + r.contacts, 0);
  if (traineeContacts) lines.push(`- ${fill('semester_review.draft_trainees', { n: traineeContacts })}`);
  if (facts.community.length) lines.push(`- ${fill('semester_review.draft_community', { n: facts.community.length })}`);
  lines.push('', t('semester_review.draft_fellowship'), '', t('semester_review.draft_prayer'));
  return lines.join('\n');
}

/** The sections as Board markdown, each under its own heading: the numbers the
 *  app has, then the team's notes. */
export function sectionMarkdown(
  key: SectionKey,
  facts: SectionFacts,
  notes: string | undefined,
  t: (key: string) => string,
): string[] {
  const fill = (k: string, values: Record<string, string | number>) =>
    Object.entries(values).reduce((out, [n, v]) => out.split(`{${n}}`).join(String(v)), t(k));
  const lines = [`## ${t(`semester_review.section_${key}`)}`, ''];
  const add = (line: string) => lines.push(`- ${line}`);
  if (key === 'coordination') {
    for (const item of facts.schedule) {
      const when = item.monthly ? t('semester_review.monthly') : item.days.map((d) => WEEKDAY[d]).join(', ');
      add([item.name, when, item.location].filter(Boolean).join(' · '));
    }
  }
  if (key === 'campus' || key === 'churchLife') {
    for (const m of facts.meetings.filter((x) => x.area === key)) {
      add(fill('semester_review.meeting_line', { name: m.name, n: m.meetings.length, people: m.attendees, avg: m.averagePerMeeting ?? 0 }));
    }
  }
  if (key === 'churchLife' && facts.churchStudents.length) {
    add(`${t('semester_review.church_students')}: ${facts.churchStudents.map((p) => p.name).join(', ')}`);
  }
  if (key === 'trainees') {
    for (const r of facts.trainees) {
      add(fill('semester_review.trainee_line', { name: r.name, n: r.contacts, people: r.people, students: r.students }));
    }
  }
  if (key === 'community') {
    for (const r of facts.community) {
      add(fill('semester_review.community_line', { name: r.name, n: r.contacts, by: r.by.join(', ') || '-' }));
    }
  }
  if (lines.length > 2) lines.push('');
  const text = notes?.trim();
  if (text) lines.push(text, '');
  return lines;
}

/** The whole review as one Board page in the doc's order: Coordination, the
 *  students (the numbers, then each student), then the other sections. */
export function fullReviewMarkdown(
  review: SemesterReview,
  studentNotes: Record<string, ReviewNote | undefined>,
  facts: SectionFacts,
  sectionNotes: Partial<Record<SectionKey, string>>,
  t: (key: string) => string,
): string {
  const [title, ...students] = reviewMarkdown(review, studentNotes, t).trimEnd().split('\n');
  const lines = [title, ''];
  lines.push(...sectionMarkdown('coordination', facts, sectionNotes.coordination, t));
  lines.push(`## ${t('semester_review.students')}`);
  lines.push(...students.map((line) => (line.startsWith('## ') ? `#${line}` : line)), '');
  for (const key of SECTION_KEYS) {
    if (key === 'coordination') continue;
    lines.push(...sectionMarkdown(key, facts, sectionNotes[key], t));
  }
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}
