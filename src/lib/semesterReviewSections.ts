// The rest of the team's semester review doc, beside the students: each
// section the doc has (Coordination, Campus, Trainees, Church life, Community
// saints, Miscellaneous, Report) gets the numbers the app already holds and
// one rich-text notes editor the team writes together.
//
// Pure: the page reads the data and hands it here, and the Board page a review
// freezes into is written from the same result.
import type { Contact, Gathering, Interaction, PrayerRecord, Rhythm, Stage } from '../types';
import { normalizeTag } from './tags';
import { contactKind as personKind } from './contactKind';
import { cleanPairings, type PartnerPairing } from './partnersModel';
import { computePipelineMetrics } from '../components/pipeline/pipelineLogic';
import { buildToAsk, type ToAskLine, type ToAskThreadMessage } from '../../packages/core/src/toAsk';
import { reachByContact } from '../../packages/core/src/reach';
import { parseMs } from '../../packages/core/src/myday';
import { groupVisits } from './visitLog';
import { demoteHeadings } from './notesSections';
import {
  contactKind,
  dayOf,
  reacherOf,
  reviewHeadMarkdown,
  ypMarkdown,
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
 *  like hall cleaning, or the team's own coordination meeting) is left out of
 *  both (#2173). */
export type MeetingArea = 'campus' | 'churchLife';

const CAMPUS = /bible\s*study|singing|gospel|club|campus|college\s*meeting/i;
const CHURCH_LIFE = /\bya\b|\byp\b|young (adults|people)|new believers|life lessons|prayer|small group|lord'?s (day|table)/i;

export function meetingArea(name: string): MeetingArea | null {
  if (CAMPUS.test(name)) return 'campus';
  if (CHURCH_LIFE.test(name)) return 'churchLife';
  return null;
}

/** A to-do still open, as Coordination shows it; the page reads these live. */
export interface TodoRow {
  id: string;
  title: string;
  /** ISO yyyy-mm-dd, or null when it has no due date. */
  dueDate: string | null;
  /** Who made it, so completing it can tell them. */
  createdById: string | null;
}

/** Where a one-off on the shared calendar belongs in the doc. */
export type OneOffSection = 'campus' | 'churchLife' | 'community' | 'misc';

/** A one-off as the calendar hands it over: a single event inside the term,
 *  with the team's tag still on its title. */
export interface OneOffInput {
  id: string;
  title: string;
  /** ISO yyyy-mm-dd. */
  day: string;
  location?: string;
}

/** A one-off placed in the doc. */
export interface OneOffRow extends OneOffInput {
  section: OneOffSection;
}

/** The tag the team opens a calendar event's title with, e.g. "[Campus] Club
 *  Rush"; the shared calendar has no field for the area, so the tag carries
 *  it. */
const ONE_OFF_TAG = /^\s*\[([^\]]+)\]/;

/** The section a tag means. The doc's own names come first, the team's
 *  shorthand after. */
const ONE_OFF_SECTIONS: Record<string, OneOffSection> = {
  campus: 'campus',
  church: 'churchLife',
  churchlife: 'churchLife',
  'church life': 'churchLife',
  community: 'community',
  'community saints': 'community',
  saints: 'community',
};

/** The title without its leading tag: the tag says where the event goes, not
 *  what it was. */
function oneOffTitle(title: string): string {
  return title.replace(ONE_OFF_TAG, '').trim() || title.trim();
}

/** Titles the team uses without a tag, which still name the campus: it runs
 *  these events, so an untagged one is a campus one-off rather than
 *  Miscellaneous. A tag stays the override (#2172). */
const ONE_OFF_CAMPUS_TITLE =
  /\b(?:club\s*rush|bfa|college\s+conference|tabling)\b|^\s*(?:church\s+)?gospel\s*$/i;

/** The section a one-off belongs in: its title's tag first, then a known
 *  untagged campus title; anything else is Miscellaneous. */
export function oneOffSection(title: string): OneOffSection {
  const tag = ONE_OFF_TAG.exec(title)?.[1];
  if (tag !== undefined) {
    const key = tag.trim().toLowerCase().replace(/\s+/g, ' ');
    return ONE_OFF_SECTIONS[key] ?? 'misc';
  }
  return ONE_OFF_CAMPUS_TITLE.test(title) ? 'campus' : 'misc';
}

export interface MeetingSummary {
  name: string;
  area: MeetingArea;
  meetings: MeetingDay[];
  /** Different people who came at least once. */
  attendees: number;
  averagePerMeeting: number | null;
  /** False for a campus Rhythm whose term this is, with no attendance
   *  recorded: a gap to flag, never a row of zeros (#2143). */
  attendanceTaken: boolean;
  /** People who came to this meeting for the first time this term. */
  newPeople: number;
  /** Of those, the ones who came back at least a second time. */
  returned: number;
  /** People who came to at least half the meetings after their first. */
  regulars: number;
  /** The one thing the numbers say, as the sentence's key, or null when there
   *  is too little to say it (#2143). */
  takeawayKey: string | null;
}

/** One day a meeting was held, with the gatherings behind it. */
export interface MeetingDay extends BibleStudyMeeting {
  ids: string[];
}

/** One person the app reached this term, for the insights that read people
 *  rather than meetings. */
export interface PersonFacts extends PersonRef {
  isStudent: boolean;
  inChurchLife: boolean;
  /** How we met is "Outreach", or they were tagged at a campus table (#2143,
   *  #2170). */
  metOnGospel: boolean;
  /** Distinct days contacted this term, oldest first. */
  days: string[];
  /** Days they came to a meeting the app counts. */
  attended: string[];
}

/** The gospel follow-through: people who met the team on the gospel — Outreach,
 *  or a campus table's tag — and whom the term reached, and how far each stage
 *  carried them (#2143, #2170). */
export interface GospelFunnel {
  met: PersonRef[];
  /** Contacted again on another day. */
  second: PersonRef[];
  /** Came to at least one counted meeting. */
  came: PersonRef[];
  /** Came to at least half the meetings after the first one they came to. */
  regular: PersonRef[];
}

/** One Club Rush day and the people who signed up at its table (#2144). A
 *  sign-up is a person tagged Club Rush, entered on the day the team was out or
 *  within the few days after while the cards were typed in: ADR 0042 has the
 *  staffer's device enter it, so the creation day is the link and `createdBy`
 *  says who worked the table (#2170). */
export interface ClubRushReport {
  /** ISO yyyy-mm-dd of the Club Rush. */
  day: string;
  /** Tagged Club Rush and entered that day, or up to three days after it. */
  signedUp: PersonRef[];
  /** Of those, the ones reached again on a later day this term. */
  second: PersonRef[];
  /** Of those, the ones who came to a counted meeting on a later day. */
  came: PersonRef[];
  /** Who entered the day's sign-ups, by name: the team at the table. */
  helped: string[];
}

/** A burden written for a student or a YP, carried into the term that follows
 *  so the next review can set it against the new term's activity. */
export interface BurdenRow extends PersonRef {
  section: 'students' | 'yp';
  burden: string;
}

export interface TraineeRow {
  uid: string;
  name: string;
  contacts: number;
  people: number;
  students: number;
  items: ContactItem[];
}

/** One teammate's contacts this term by the campus days, and their meet-ups,
 *  so a low count is read beside the appointments behind it. */
export interface TeammateDaysRow {
  uid: string;
  name: string;
  contacts: number;
  /** Contacts on a Tuesday, the team's day. */
  tuesday: number;
  /** Contacts on a Wednesday. */
  wednesday: number;
  /** In-person contacts; a visit written as one moment for several people is
   *  one meet-up. */
  meetups: number;
  /** Meet-ups that carry a length. */
  timedMeetups: number;
  /** The length logged on those meet-ups, in minutes. */
  meetupMinutes: number;
  items: ContactItem[];
}

/** How many To ask lines a pair's people have waiting, from the shared signals
 *  only — the notepad is private and never read (#2145). */
export interface PairToAsk {
  notReached: number;
  /** Follow-up asks still open, from the Thread. */
  ask: number;
  /** Questions with no reply, from the Thread. */
  question: number;
  /** Texts with nothing logged back for seven days. */
  noReply: number;
  /** Whole days the pair's oldest open line has waited; null when none. */
  oldestDays: number | null;
}

/** One stage of a pair's people this term. */
export interface PairStagePeople {
  stageId: string;
  label: string;
  people: PersonRef[];
}

/** A pair's people this term, by the step each stands at — the same derivation
 *  as People → Trainees by step (#1981): the founding set, the pairing that
 *  covered the founding day, and the term's window (#2145). */
export interface TraineePairRow {
  /** The pairing's id. */
  id: string;
  memberIds: string[];
  names: string[];
  /** Everyone this pair founded this term. */
  founded: number;
  /** The people at each step, in the steps' own order. */
  stages: PairStagePeople[];
  /** Founded, but on no step yet. */
  unplaced: PersonRef[];
  /** The step most of the pair's people are still at, when it is not the last
   *  one; null when nobody stalls. */
  stallStage: string | null;
  /** Contacts either member logged this term. */
  contacts: number;
  /** This pair's share of the term's Trainee contacts, when the term has
   *  enough contacts for a share to mean something. */
  sharePct: number | null;
  /** Median days from a person being added to the pair's first contact with
   *  them; null when nobody has been followed up. */
  followUpDays: number | null;
  /** Founded people nobody has reached in 30+ days. */
  quiet: PersonRef[];
  toAsk: PairToAsk;
}

/** The weekly checks the team used to keep in Coordination, moved to Trainees
 *  (#2145): what the Trainees logged, added, and never came back to. */
export interface TraineeWeeklyChecks {
  contacts: number;
  newPeople: number;
  addedNeverFollowedUp: number;
}

export interface CommunityRow extends PersonRef {
  contacts: number;
  inPerson: number;
  last: string;
  /** Who reached them, by name. */
  by: string[];
}

/** One visit this term, folded from the interaction log (#2149): one row per
 *  moment, however many local saints were seen. */
export interface CommunityVisitRow {
  /** The shared group, or the lone entry's id. */
  id: string;
  /** ISO yyyy-mm-dd. */
  day: string;
  /** The local saints who were seen. */
  people: PersonRef[];
  /** Who went: the visit's reacher, else whoever logged it. */
  by: string;
}

/** One prayer carried for a local saint this term, and how it was answered
 *  (#2149). A burden raised last term but answered this term is kept too: the
 *  answer is news of this term. */
export interface CommunityPrayerRow {
  id: string;
  contactId: string;
  name: string;
  burden: string;
  /** ISO yyyy-mm-dd when the burden was recorded, or ''. */
  day: string;
  raisedThisTerm: boolean;
  /** The day it was answered, or null. */
  answeredOn: string | null;
  answeredThisTerm: boolean;
  answer: string;
}

/** One listed student's Fridays in a small group (#2147). */
export interface SmallGroupStudent extends PersonRef {
  /** The group's meetings they came to this term. */
  came: number;
  /** The group's meetings held, with attendance taken, this term. */
  of: number;
}

/** One small group this term: its Fridays, and the listed students who came
 *  (#2147). A small group is a Rhythm the team named as one; services,
 *  prophesying and prayer meetings are the section's notes, not numbers. */
export interface SmallGroupRow {
  name: string;
  meetings: MeetingDay[];
  students: SmallGroupStudent[];
}

/** A small group by its name — the fallback for a Rhythm the team has not
 *  marked (#2173); anything else in the church life stays notes. */
const SMALL_GROUP = /small\s*group/i;

/** The names of the Rhythms the team marked as small groups (#2173). A group
 *  named after a household is one because the team said so, not because its
 *  name happens to say "small group". */
function markedSmallGroups(rhythms: Rhythm[]): Set<string> {
  return new Set(rhythms.filter((r) => r.kind === 'smallGroup').map((r) => r.name.trim()).filter(Boolean));
}

export interface SectionFacts {
  window: { start: string; end: string };
  /** The term as the review names it, e.g. "Fall '26". */
  term: string;
  meetings: MeetingSummary[];
  trainees: TraineeRow[];
  /** Each teammate who logged a contact this term, by the campus days and
   *  their meet-ups, most contacts first. */
  teamDays: TeammateDaysRow[];
  /** This term's pairs, their people by step, and what each pair owes (#2145). */
  traineePairs: TraineePairRow[];
  /** The weekly checks moved from Coordination (#2145). */
  traineeWeekly: TraineeWeeklyChecks;
  /** This term's small groups, with each listed student's Fridays (#2147). */
  smallGroups: SmallGroupRow[];
  /** Listed students who came to no small group this term (#2147). */
  studentsInNoGroup: PersonRef[];
  /** Distinct listed students who came to at least one small-group meeting. */
  smallGroupCame: PersonRef[];
  /** Listed students whose kind was set in the church life inside the term
   *  (#2147). */
  churchLifeJoins: PersonRef[];
  /** Students on this term's list who are in the church life. */
  churchStudents: PersonRef[];
  /** Saints in the church life who aren't students, reached this term. */
  community: CommunityRow[];
  communityItems: ContactItem[];
  /** This term's visits to local saints, newest first, and who went (#2149). */
  communityVisits: CommunityVisitRow[];
  /** Local saints with no visit logged this term (#2149). */
  saintsNotVisited: PersonRef[];
  /** Prayer burdens for local saints this term, and the answers seen (#2149). */
  communityPrayers: CommunityPrayerRow[];
  /** Everyone reached this term, and where they came. */
  people: PersonFacts[];
  /** The gospel follow-through for the Campus section (#2143). */
  gospel: GospelFunnel;
  /** Each Club Rush day this term, with its sign-ups and how far they went
   *  (#2144). Empty when the term held none. */
  clubRush: ClubRushReport[];
  /** Burdens written this term for the students and the YP. */
  burdens: BurdenRow[];
  /** This term's one-offs from the shared calendar, each in its section. */
  oneOffs: OneOffRow[];
  /** The to-dos still open, read live from the `tasks` collection. */
  openTodos: TodoRow[];
}

export interface SectionInput {
  window: { start: string; end: string };
  /** The term as the review names it, e.g. "Fall '26". */
  term: string;
  contacts: Contact[];
  interactions: Interaction[];
  gatherings: Gathering[];
  rhythms: Rhythm[];
  /** The Trainees, by uid. */
  trainees: { uid: string; name: string }[];
  /** The whole campus team, Full-timers and Trainees, by uid. */
  team?: { uid: string; name: string }[];
  /** The steps People → Trainees by step lays a person on, in order (#2145). */
  stages?: Stage[];
  /** The gospel-partner pairings, dated; the term's pairs are those that
   *  covered the term (#2145). */
  pairings?: PartnerPairing[];
  /** The Thread messages the To ask signals read, for the counts per pair
   *  (#2145). Never the Full-timer's private notepad. */
  threads?: ToAskThreadMessage[];
  /** The day the review runs to; defaults to the end of the term's window. */
  asOf?: string;
  nameByUid: Record<string, string | undefined>;
  /** The students on this term's list. */
  studentIds: ReadonlySet<string>;
  /** The burdens written this term, which the next term's review reads back. */
  burdens?: BurdenRow[];
  /** Every prayer the team carries, for the local saints' burdens and answers
   *  (#2149). The review reads the whole collection, like the Prayer page. */
  prayers?: PrayerRecord[];
  /** The shared calendar's one-offs; the term's window decides which count. */
  oneOffs?: OneOffInput[];
  /** The to-dos still open; completed ones are filtered out by the query. */
  openTodos?: TodoRow[];
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/** A Club Rush title, whether the shared calendar tagged it `[Campus] Club
 *  Rush` or a one-off gathering carries it as its name (#2144). The team names
 *  the real events after the campus ("Club Rush @ SAC"), so the title only has
 *  to open with it (#2170). */
const CLUB_RUSH = /^club\s*rush\b/i;

/** The team's day for an instant: sign-ups stamp a UTC time, so it is read
 *  back as the local day it landed on, the way `todayISO` names a day. */
function localDayOf(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The day a person was entered: the public form stamps `createdTime` and the
 *  in-app paths `createdAt`, either an ISO string or a Firestore timestamp. */
function createdDay(contact: Contact): string {
  const raw = (contact as { createdTime?: unknown }).createdTime ?? (contact as { createdAt?: unknown }).createdAt;
  if (typeof raw === 'string') {
    // A naive `yyyy-MM-ddTHH:mm` is already the team's day; an instant carries
    // its zone and is read as the local day it lands on.
    if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(raw)) {
      const at = new Date(raw);
      if (!Number.isNaN(at.getTime())) return localDayOf(at);
    }
    return dayOf(raw);
  }
  const stamp = raw as { toDate?: () => Date; seconds?: number } | null | undefined;
  if (typeof stamp?.toDate === 'function') return localDayOf(stamp.toDate());
  if (typeof stamp?.seconds === 'number') return localDayOf(new Date(stamp.seconds * 1000));
  return '';
}

/** Whether a person carries the Club Rush intake tag, however it was spelled. */
function signedUpAtClubRush(contact: Contact): boolean {
  return (contact.tags ?? []).some((tag) => normalizeTag(tag) === 'Club Rush');
}

/** The tags the team puts on a person it met on the gospel or at its own
 *  table. `normalizeTag` only fixes the spellings it knows, so the comparison
 *  is lower case. */
const GOSPEL_TAGS = new Set(['club rush', 'bfa', 'bibles for america', 'gospel', 'outreach', 'tabling']);

/** Whether a person was tagged at a campus table or gospel outreach, which
 *  records how they met the team even when "How we met" was never filled in (#2170). */
function metAtCampusEvent(contact: Contact): boolean {
  return (contact.tags ?? []).some((tag) => GOSPEL_TAGS.has(normalizeTag(tag).toLowerCase()));
}

/** Whether a person met the team on the gospel: they signed up at a table /
 *  gospel tag, are in this term's cohort without being in the church life, or
 *  legacy "How we met" says Outreach (#2143, #2170). */
function metOnTheGospel(contact: Contact | undefined, cohortTag?: string): boolean {
  if (!contact) return false;
  return (
    (contact.metVia ?? '').trim().toLowerCase() === 'outreach' ||
    metAtCampusEvent(contact) ||
    (Boolean(cohortTag) &&
      contact.inChurchLife !== true &&
      (contact.tags ?? []).some((tag) => normalizeTag(tag) === cohortTag))
  );
}

/** A sign-up entered this many days after a table still counts as that day's:
 *  the team types the cards in a day or two later (#2170). */
const CLUB_RUSH_GRACE_DAYS = 3;

const DAY_MS = 86_400_000;

/** The Club Rush day a person belongs to: the nearest table on or before the
 *  day they were entered, within the grace window; null when no table is. */
function clubRushDayOf(entered: string, rushDays: readonly string[]): string | null {
  if (!entered) return null;
  let best: string | null = null;
  for (const day of rushDays) {
    if (day > entered) continue;
    const gap = (Date.parse(`${entered}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / DAY_MS;
    if (gap <= CLUB_RUSH_GRACE_DAYS && (!best || day > best)) best = day;
  }
  return best;
}

/** A one-off Club Rush gathering is the report's own subject, never a regular
 *  campus event (#2144). */
function clubRushGathering(gathering: Gathering, name: string): boolean {
  return !gathering.rhythmId && CLUB_RUSH.test(name.trim());
}

/** The day of the week a YYYY-MM-DD day falls on, 0 = Sunday. */
function weekdayOf(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

/** A logged length in minutes ("45", "45 min"), or null when none is given. */
function minutesOf(duration: string | undefined): number | null {
  const minutes = Number.parseFloat(duration ?? '');
  return Number.isFinite(minutes) && minutes > 0 ? minutes : null;
}

/** Minutes as the review says them: "45m", "1h 45m". */
export function formatMinutes(total: number): string {
  const rounded = Math.round(total);
  const hours = Math.floor(rounded / 60);
  const minutes = rounded % 60;
  if (!hours) return `${minutes}m`;
  return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
}

/** Below this, a meeting has not been held enough times for a takeaway. */
const MIN_TAKEAWAY_MEETINGS = 3;

/** Whether someone came to at least half the meetings held after the first one
 *  they came to: the review's definition of a regular (#2143). One occasion
 *  alone is not a pattern. */
function cameRegularly(allDays: readonly string[], attended: readonly string[]): boolean {
  if (attended.length < 2) return false;
  const first = [...attended].sort()[0];
  const after = allDays.filter((day) => day > first).length;
  if (!after) return false;
  const came = attended.filter((day) => day > first).length;
  return came * 2 >= after;
}

/** What a meeting's numbers add up to, as the takeaway's sentence key, or null
 *  when there is too little to say (#2143). */
function takeawayOf(held: number, fresh: number, returned: number): string | null {
  if (held < MIN_TAKEAWAY_MEETINGS) return null;
  if (returned > 0) return 'semester_review.takeaway_new_returning';
  if (fresh > 0) return 'semester_review.takeaway_new_not_returning';
  return 'semester_review.takeaway_no_new';
}

/** Whether an ISO day falls between two others, both included. */
function between(day: string, from: string, to: string): boolean {
  if (day < from) return false;
  return day <= to;
}

/** The middle of a list of whole numbers, or null when it is empty. */
function medianOf(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/** The To ask signals this review counts per pair (#2145). Mentions and the
 *  Full-timer's own hand-written lines are not among them. */
const COUNTED_SIGNAL_KINDS = ['notReached', 'ask', 'question', 'noReply'] as const;
type CountedSignalKind = (typeof COUNTED_SIGNAL_KINDS)[number];

const isCountedSignal = (line: ToAskLine): line is ToAskLine & { kind: CountedSignalKind } =>
  (COUNTED_SIGNAL_KINDS as readonly string[]).includes(line.kind);

/** Each Trainee's open To ask lines, by line key, from the shared signals the
 *  derivation reads: the roster, the reach stamps, the Thread and the log. The
 *  Full-timer's private notepad is never passed, so nothing here is theirs
 *  alone (#2145). */
function toAskSignalsByTrainee(
  input: SectionInput,
  nowDay: string,
): Map<string, Map<string, { kind: CountedSignalKind; days: number }>> {
  const out = new Map<string, Map<string, { kind: CountedSignalKind; days: number }>>();
  if (!input.trainees.length || !input.contacts.length) return out;
  const nowMs = Date.parse(`${nowDay}T23:59:59`);
  if (Number.isNaN(nowMs)) return out;
  const people = input.contacts.map((c) => ({
    id: c.id,
    name: c.name,
    kind: personKind(c),
    createdAtMs: parseMs(c.createdAt),
    createdBy: c.createdBy ?? null,
    addedBy: c.addedBy ?? null,
    coCreators: c.coCreators ?? null,
    founders: c.founders ?? null,
    carers: c.carers ?? null,
    unfollowedBy: c.unfollowedBy ?? null,
  }));
  const reach = reachByContact({
    interactions: input.interactions.map((row) => ({
      contactId: row.contactId ?? '',
      ms: parseMs(row.dateTime || row.createdAt) ?? Number.NaN,
    })),
    gatherings: input.gatherings,
    contacts: input.contacts,
  });
  const view = buildToAsk({
    uid: 'semester-review',
    now: nowMs,
    people,
    reach,
    trainees: input.trainees.map((t) => ({ uid: t.uid, name: t.name })),
    messages: input.threads ?? [],
    interactions: input.interactions.map((row) => ({
      id: row.id,
      contactId: row.contactId ?? '',
      ms: parseMs(row.dateTime || row.createdAt) ?? Number.NaN,
      userId: row.reachedById ?? row.userId ?? null,
      userName: row.reachedByName ?? row.userName ?? null,
      type: row.type ?? null,
    })),
    notepad: null,
  });
  for (const group of view.groups) {
    if (group.kind !== 'trainee' || !group.traineeUid) continue;
    const lines = new Map<string, { kind: CountedSignalKind; days: number }>();
    for (const line of group.lines) {
      if (line.state !== 'open' || !isCountedSignal(line)) continue;
      lines.set(line.key, { kind: line.kind, days: line.signal?.days ?? 0 });
    }
    out.set(group.traineeUid, lines);
  }
  return out;
}

export function buildSectionFacts(input: SectionInput): SectionFacts {
  const { start, end } = input.window;
  const contactById = new Map(input.contacts.map((c) => [c.id, c]));
  const nameOf = (id: string) => contactById.get(id)?.name ?? (id.startsWith('sheet:') ? id.slice(6) : id);

  // ── Campus and church life: who came to each meeting ──
  const rhythmName = new Map(input.rhythms.map((r) => [r.id, r.name]));
  // A Rhythm the team marked as a small group is Church life whatever it is
  // called; everything else is placed by its name (#2173).
  const marked = markedSmallGroups(input.rhythms);
  const areaOf = (name: string): MeetingArea | null => (marked.has(name.trim()) ? 'churchLife' : meetingArea(name));
  const nameOfGathering = (g: Gathering) =>
    ((g.rhythmId && rhythmName.get(g.rhythmId)) || g.name || '').trim();
  // Who came to each meeting before this term, so they are not counted as new
  // this time (#2143).
  const beforeTerm = new Map<string, Set<string>>();
  for (const g of input.gatherings) {
    if (g.cancelled || g.attendance === undefined || g.date >= start) continue;
    const name = nameOfGathering(g);
    if (!name || !areaOf(name) || clubRushGathering(g, name)) continue;
    const seen = beforeTerm.get(name) ?? new Set<string>();
    for (const id of g.attendance.present ?? []) seen.add(id);
    beforeTerm.set(name, seen);
  }
  const byMeeting = new Map<string, Map<string, MeetingDay>>();
  for (const g of input.gatherings) {
    if (g.cancelled || g.attendance === undefined || g.date < start || g.date > end) continue;
    const name = nameOfGathering(g);
    if (!name || !areaOf(name) || clubRushGathering(g, name)) continue;
    const days = byMeeting.get(name) ?? new Map<string, MeetingDay>();
    const day = days.get(g.date) ?? { date: g.date, present: [], ids: [] };
    const seen = new Set(day.present.map((p) => p.id));
    const present = new Set((g.attendance.present ?? []).filter((id) => {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    }));
    day.present = [...day.present, ...[...present].map((id) => ({ id, name: nameOf(id) }))];
    day.present.sort(byName);
    day.ids.push(g.id);
    days.set(g.date, day);
    byMeeting.set(name, days);
  }
  const meetings: MeetingSummary[] = [...byMeeting.entries()]
    .map(([name, days]) => {
      const list = [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
      const total = list.reduce((sum, m) => sum + m.present.length, 0);
      const dayDates = list.map((m) => m.date);
      const ids = [...new Set(list.flatMap((m) => m.present.map((p) => p.id)))];
      const came = new Map<string, string[]>();
      for (const m of list) {
        for (const p of m.present) {
          const days = came.get(p.id) ?? [];
          if (!days.includes(m.date)) days.push(m.date);
          came.set(p.id, days);
        }
      }
      const known = beforeTerm.get(name) ?? new Set<string>();
      const fresh = ids.filter((id) => !known.has(id));
      const returned = fresh.filter((id) => (came.get(id) ?? []).length >= 2).length;
      return {
        name,
        area: areaOf(name)!,
        meetings: list,
        attendees: ids.length,
        averagePerMeeting: list.length ? Math.round((total / list.length) * 10) / 10 : null,
        attendanceTaken: true,
        newPeople: fresh.length,
        returned,
        regulars: ids.filter((id) => cameRegularly(dayDates, came.get(id) ?? [])).length,
        takeawayKey: takeawayOf(list.length, fresh.length, returned),
      };
    });

  // A campus Rhythm whose term this is, with no attendance recorded, is a gap
  // to flag, never a zero to average or count (#2143).
  const heldNames = new Set(meetings.map((m) => m.name));
  for (const r of input.rhythms) {
    const name = r.name.trim();
    if (!name || areaOf(name) !== 'campus' || heldNames.has(name)) continue;
    const overlaps = (!r.termStart || r.termStart <= end) && (!r.termEnd || r.termEnd >= start);
    if (!overlaps) continue;
    meetings.push({
      name,
      area: 'campus',
      meetings: [],
      attendees: 0,
      averagePerMeeting: null,
      attendanceTaken: false,
      newPeople: 0,
      returned: 0,
      regulars: 0,
      takeawayKey: null,
    });
    heldNames.add(name);
  }
  meetings.sort((a, b) => b.meetings.length - a.meetings.length || byName(a, b));

  // ── Church life: the small groups' Fridays, and each listed student's share
  //    of them (#2147). A service or a prayer meeting is the section's notes,
  //    never a row of numbers.
  const smallGroups: SmallGroupRow[] = meetings
    .filter((m) => m.area === 'churchLife' && (marked.has(m.name) || SMALL_GROUP.test(m.name)))
    .map((m) => {
      const came = new Map<string, number>();
      for (const day of m.meetings) {
        for (const p of day.present) {
          if (!input.studentIds.has(p.id)) continue;
          came.set(p.id, (came.get(p.id) ?? 0) + 1);
        }
      }
      return {
        name: m.name,
        meetings: m.meetings,
        students: [...came.entries()]
          .map(([id, count]) => ({ id, name: nameOf(id), came: count, of: m.meetings.length }))
          .sort(byName),
      };
    });
  const inAGroup = new Set(smallGroups.flatMap((g) => g.students.map((s) => s.id)));
  const smallGroupCame: PersonRef[] = [
    ...new Map(
      smallGroups
        .flatMap((group) => group.students)
        .map((student) => [student.id, { id: student.id, name: student.name }] as const),
    ).values(),
  ].sort(byName);
  const studentsInNoGroup: PersonRef[] = [...input.studentIds]
    .filter((id) => !inAGroup.has(id))
    .map((id) => ({ id, name: nameOf(id) }))
    .sort(byName);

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

  // ── The campus team: each teammate's contacts on Tuesday and Wednesday, and
  //    their meet-ups with the length logged on them ──
  const teamDays: TeammateDaysRow[] = (input.team ?? [])
    .map(({ uid, name }) => {
      const mine = inWindow.filter(({ row }) => reacherOf(row) === uid);
      const occasions = new Map<string, number | null>();
      for (const { row } of mine) {
        if (contactKind(row.type) !== 'inPerson') continue;
        const key = row.groupId ? `group:${row.groupId}` : row.id;
        const minutes = minutesOf(row.duration);
        const seen = occasions.get(key);
        occasions.set(key, seen == null ? minutes : Math.max(seen, minutes ?? 0));
      }
      const timed = [...occasions.values()].filter((m): m is number => m !== null);
      return {
        uid,
        name,
        contacts: mine.length,
        tuesday: mine.filter(({ day }) => weekdayOf(day) === 2).length,
        wednesday: mine.filter(({ day }) => weekdayOf(day) === 3).length,
        meetups: occasions.size,
        timedMeetups: timed.length,
        meetupMinutes: timed.reduce((sum, m) => sum + m, 0),
        items: mine.map(({ row, day }) => itemOf(row, day)),
      };
    })
    .filter((row) => row.contacts > 0)
    .sort((a, b) => b.contacts - a.contacts || byName(a, b));

  // ── Trainees: the term's pairs, their people by step, and the weekly checks
  //    the team used to keep in Coordination (#2145) ──
  const stages = [...(input.stages ?? [])].sort((a, b) => a.order - b.order);
  const personRef = (id: string): PersonRef => ({ id, name: nameOf(id) });
  const traineeUids = new Set(input.trainees.map((t) => t.uid));
  const traineeContacts = trainees.reduce((sum, row) => sum + row.contacts, 0);

  // Each contact's interaction days this term, for the follow-up speed and the
  // added-never-followed-up check.
  const interactionDays = new Map<string, string[]>();
  for (const { row, day } of inWindow) {
    const id = row.contactId ?? '';
    if (!id) continue;
    const days = interactionDays.get(id) ?? [];
    days.push(day);
    interactionDays.set(id, days);
  }

  const newPeople = input.contacts.filter((c) => {
    const day = createdDay(c);
    return day && between(day, start, end) && c.createdBy && traineeUids.has(c.createdBy);
  });
  const traineeWeekly: TraineeWeeklyChecks = {
    contacts: traineeContacts,
    newPeople: newPeople.length,
    addedNeverFollowedUp: newPeople.filter((c) => {
      const created = createdDay(c);
      return !(interactionDays.get(c.id) ?? []).some((day) => day > created);
    }).length,
  };

  // The open To ask signals per Trainee, from the shared data only: the
  // Full-timer's notepad is private and never passed in (#2145). Only the term
  // on screen (which has the pairings) reads them; the term before does not.
  const toAskByTrainee =
    input.pairings?.length && stages.length ? toAskSignalsByTrainee(input, dayOf(input.asOf) || end) : new Map<string, Map<string, { kind: CountedSignalKind; days: number }>>();

  const pairNames: Record<string, string> = {};
  for (const [uid, name] of Object.entries(input.nameByUid)) if (name) pairNames[uid] = name;
  const coveredDay = input.asOf && input.asOf < end ? input.asOf : end;
  const pipelineRows = stages.length
    ? computePipelineMetrics(cleanPairings(input.pairings ?? []), stages, input.contacts, pairNames, {
        today: coveredDay,
        since: start,
      })
    : [];
  const traineePairs: TraineePairRow[] = pipelineRows.map((row) => {
    const at = stages.map((stage) => ({
      stageId: stage.id,
      label: stage.label,
      people: (row.stageContactIds[stage.id] ?? []).map(personRef).sort(byName),
    }));
    // Where people stall: the step before the last that most of the pair's
    // people still stand at.
    const lastId = stages[stages.length - 1]?.id;
    const stalled = at
      .filter((cell) => cell.stageId !== lastId && cell.people.length > 0)
      .sort((a, b) => b.people.length - a.people.length)[0];
    const members = new Set(row.memberIds);
    const contacts = inWindow.filter(({ row: interaction }) => members.has(reacherOf(interaction))).length;
    // The pair's own first contact with each person it founded, for the speed.
    const memberDays = new Map<string, string[]>();
    for (const { row: interaction, day } of inWindow) {
      if (!members.has(reacherOf(interaction))) continue;
      const id = interaction.contactId ?? '';
      if (!id) continue;
      const days = memberDays.get(id) ?? [];
      days.push(day);
      memberDays.set(id, days);
    }
    const followedUp = (row.stageContactIds ? Object.values(row.stageContactIds).flat() : [])
      .concat(row.unplacedContactIds)
      .map((id) => {
        const contact = contactById.get(id);
        const created = contact ? createdDay(contact) : '';
        const first = (memberDays.get(id) ?? []).sort()[0];
        if (!created || !first || first < created) return null;
        return Math.round((Date.parse(`${first}T00:00:00Z`) - Date.parse(`${created}T00:00:00Z`)) / 86_400_000);
      })
      .filter((days): days is number => days !== null);
    const ask = { notReached: 0, ask: 0, question: 0, noReply: 0, oldestDays: null as number | null };
    const seenSignals = new Set<string>();
    for (const uid of row.memberIds) {
      for (const [key, signal] of toAskByTrainee.get(uid) ?? []) {
        if (seenSignals.has(key)) continue;
        seenSignals.add(key);
        ask[signal.kind] += 1;
        ask.oldestDays = Math.max(ask.oldestDays ?? 0, signal.days);
      }
    }
    return {
      id: row.pairingId,
      memberIds: row.memberIds,
      names: row.memberNames,
      founded: row.totalFoundedContacts,
      stages: at,
      unplaced: row.unplacedContactIds.map(personRef).sort(byName),
      stallStage: stalled?.label ?? null,
      contacts,
      sharePct:
        traineeContacts >= MIN_PEOPLE_FOR_SHARE && contacts
          ? Math.round((contacts / traineeContacts) * 100)
          : null,
      followUpDays: medianOf(followedUp),
      quiet: row.quietContactIds.map(personRef).sort(byName),
      toAsk: ask,
    };
  });

  const churchStudents = [...input.studentIds]
    .map((id) => contactById.get(id))
    .filter((c): c is Contact => Boolean(c?.inChurchLife))
    .map((c) => ({ id: c.id, name: c.name }))
    .sort(byName);

  // Who joined the church life this term (#2147): the kind stamp a Full-timer's
  // decision writes, or, for someone entered already in the church life, the
  // day they were entered. The app keeps no separate "joined" date.
  const churchLifeJoins: PersonRef[] = [...input.studentIds]
    .map((id) => contactById.get(id))
    .filter((c): c is Contact => c?.inChurchLife === true)
    .filter((c) => {
      const stamp = c.kindSetAt ? dayOf(c.kindSetAt) : createdDay(c);
      return Boolean(stamp) && between(stamp, start, end);
    })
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

  // ── Community saints: the term's visits, the saints not seen, and prayers
  //    (#2149). A local saint is in the church life and not a student; a visit
  //    is an interaction of kind `visit`, folded into one row per moment. ──
  const isLocalSaint = (person: Contact | undefined): person is Contact =>
    Boolean(person && person.inChurchLife === true && person.isStudent !== true);
  const localSaints = input.contacts.filter(isLocalSaint);

  // Who went: the reacher if one was named, else the logger. The log records
  // the one person, not the team, so a row names one teammate.
  const visitBy = (entries: readonly Interaction[]): string => {
    for (const entry of entries) {
      const name = ((entry.reachedById ? entry.reachedByName : entry.userName) || input.nameByUid[reacherOf(entry)] || '').trim();
      if (name) return name;
    }
    return '';
  };
  const visitNames = Object.fromEntries(input.contacts.map((c) => [c.id, c.name]));
  const communityVisits: CommunityVisitRow[] = groupVisits(
    inWindow.map(({ row }) => row),
    visitNames,
  )
    .map((row) => {
      const people = row.people.filter((p) => isLocalSaint(contactById.get(p.id)));
      return people.length
        ? { id: row.id, day: dayOf(row.dateTime), people, by: visitBy(row.entries) }
        : null;
    })
    .filter((row): row is CommunityVisitRow => row !== null);

  const visitedIds = new Set(communityVisits.flatMap((row) => row.people.map((p) => p.id)));
  const saintsNotVisited: PersonRef[] = localSaints
    .filter((c) => !visitedIds.has(c.id))
    .map((c) => ({ id: c.id, name: c.name }))
    .sort(byName);

  const communityPrayers: CommunityPrayerRow[] = (input.prayers ?? [])
    .map((prayer) => {
      const person = contactById.get(prayer.contactId);
      if (!isLocalSaint(person)) return null;
      const day = dayOf(prayer.date);
      const answeredOn = dayOf(prayer.answeredAt) || null;
      const raisedThisTerm = Boolean(day) && between(day, start, end);
      const answeredThisTerm = answeredOn !== null && between(answeredOn, start, end);
      // A burden outside the term with no answer inside it is last term's news.
      if (!raisedThisTerm && !answeredThisTerm) return null;
      return {
        id: prayer.id,
        contactId: person.id,
        name: person.name,
        burden: (prayer.burden ?? '').trim(),
        day,
        raisedThisTerm,
        answeredOn,
        answeredThisTerm,
        answer: (prayer.answer ?? '').trim(),
      };
    })
    .filter((row): row is CommunityPrayerRow => row !== null)
    .sort((a, b) => b.day.localeCompare(a.day) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

  // ── Everyone reached this term, and the meetings they came to ──
  const attendedBy = new Map<string, string[]>();
  for (const m of meetings) {
    for (const day of m.meetings) {
      for (const p of day.present) {
        const list = attendedBy.get(p.id) ?? [];
        if (!list.includes(day.date)) list.push(day.date);
        attendedBy.set(p.id, list);
      }
    }
  }
  const cohortTag = normalizeTag(input.term);
  const peopleById = new Map<string, PersonFacts>();
  const personOf = (id: string): PersonFacts =>
    peopleById.get(id) ?? {
      id,
      name: nameOf(id),
      isStudent: contactById.get(id)?.isStudent === true,
      inChurchLife: contactById.get(id)?.inChurchLife === true,
      metOnGospel: metOnTheGospel(contactById.get(id), cohortTag),
      days: [],
      attended: [],
    };
  for (const { row, day } of inWindow) {
    const id = row.contactId ?? '';
    if (!id) continue;
    const person = personOf(id);
    if (!person.days.includes(day)) person.days.push(day);
    peopleById.set(id, person);
  }
  for (const id of attendedBy.keys()) peopleById.set(id, personOf(id));
  // Someone tagged at a campus table or in this term's non-church-life cohort
  // met the team on the gospel even before anyone logged a contact this term,
  // so the gospel funnel counts them (#2170). For table sign-ups, the table is
  // also their first contact day: one follow-up after it is a second contact,
  // the way the Club Rush report reads it (#2186).
  const tableDayById = new Map<string, string>();
  for (const c of input.contacts) {
    if (metAtCampusEvent(c)) {
      const entered = createdDay(c);
      if (entered && between(entered, start, end)) {
        tableDayById.set(c.id, entered);
        if (!peopleById.has(c.id)) peopleById.set(c.id, personOf(c.id));
      }
      continue;
    }
    if (cohortTag && c.inChurchLife !== true && (c.tags ?? []).some((tag) => normalizeTag(tag) === cohortTag)) {
      if (!peopleById.has(c.id)) peopleById.set(c.id, personOf(c.id));
    }
  }
  const people = [...peopleById.values()]
    .map((p) => ({ ...p, attended: (attendedBy.get(p.id) ?? []).sort() }))
    .sort(byName);

  // ── Gospel follow-through: met, second contact, an event, regular (#2143) ──
  const allMeetingDays = [...new Set(meetings.flatMap((m) => m.meetings.map((day) => day.date)))].sort();
  const refOf = (p: PersonFacts): PersonRef => ({ id: p.id, name: p.name });
  const onGospel = people.filter((p) => p.metOnGospel);
  // Their logged contacts, plus the day they signed up at a campus table.
  const contactDays = (p: PersonFacts): string[] => {
    const tableDay = tableDayById.get(p.id);
    return tableDay && !p.days.includes(tableDay) ? [...p.days, tableDay] : p.days;
  };
  const gospel: GospelFunnel = {
    met: onGospel.map(refOf),
    second: onGospel.filter((p) => contactDays(p).length >= 2).map(refOf),
    came: onGospel.filter((p) => p.attended.length > 0).map(refOf),
    regular: onGospel.filter((p) => cameRegularly(allMeetingDays, p.attended)).map(refOf),
  };

  // ── One-offs: the shared calendar's single events, by their title's tag ──
  const oneOffs: OneOffRow[] = (input.oneOffs ?? [])
    .filter((ev) => between(ev.day, start, end))
    .map((ev) => ({
      id: ev.id,
      title: oneOffTitle(ev.title),
      day: ev.day,
      location: ev.location ?? '',
      section: oneOffSection(ev.title),
    }))
    .sort((a, b) => a.day.localeCompare(b.day) || a.title.localeCompare(b.title));

  // ── Club Rush: one table per day, and how far its sign-ups went (#2144) ──
  const clubRushDays = new Set<string>();
  for (const g of input.gatherings) {
    if (g.cancelled || g.date < start || g.date > end) continue;
    const name = nameOfGathering(g);
    if (name && clubRushGathering(g, name)) clubRushDays.add(g.date);
  }
  for (const ev of oneOffs) {
    // A real table is often on the calendar untagged ("Club Rush @ SAC"), so
    // its title decides, not its section tag (#2170).
    if (CLUB_RUSH.test(ev.title)) clubRushDays.add(ev.day);
  }
  const rushDays = [...clubRushDays].sort();
  const personById = new Map(people.map((p) => [p.id, p]));
  const clubRush: ClubRushReport[] = rushDays.map((day) => {
    // Signed up at this day's table: tagged Club Rush and entered on the day,
    // or within the few days after it while the team typed the cards in.
    const signUps = input.contacts.filter(
      (c) => signedUpAtClubRush(c) && clubRushDayOf(createdDay(c), rushDays) === day,
    );
    const signedUp = signUps.map((c) => ({ id: c.id, name: c.name })).sort(byName);
    const after = (days: readonly string[]) => days.some((d) => d > day);
    const helped = [
      ...new Set(
        signUps
          .map((c) => (c.createdByName ?? '').trim() || input.nameByUid[c.createdBy ?? ''] || '')
          .filter(Boolean),
      ),
    ].sort();
    return {
      day,
      signedUp,
      second: signedUp.filter((p) => after(personById.get(p.id)?.days ?? [])),
      came: signedUp.filter((p) => after(personById.get(p.id)?.attended ?? [])),
      helped,
    };
  });

  // ── Coordination: the to-dos still open, soonest due first ──
  const openTodos: TodoRow[] = [...(input.openTodos ?? [])].sort(
    (a, b) => (a.dueDate ?? '9999-12-31').localeCompare(b.dueDate ?? '9999-12-31') || a.title.localeCompare(b.title),
  );

  return {
    window: { start, end },
    term: input.term,
    meetings,
    trainees,
    teamDays,
    traineePairs,
    traineeWeekly,
    smallGroups,
    smallGroupCame,
    studentsInNoGroup,
    churchLifeJoins,
    churchStudents,
    community,
    communityItems,
    communityVisits,
    saintsNotVisited,
    communityPrayers,
    people,
    gospel,
    clubRush,
    burdens: input.burdens ?? [],
    oneOffs,
    openTodos,
  };
}

// ── Insights: what the numbers say, for the facts column and the Report ──

export type InsightKind = 'change' | 'trend' | 'dropOff' | 'effort' | 'concentration' | 'stall' | 'speed' | 'quiet' | 'burden';

/** The students and YP have no SectionKey of their own yet (#2146), but the
 *  burden check belongs to them. */
export type InsightSection = SectionKey | 'students' | 'yp';

export interface Insight {
  /** Stable for React keys and for the report's tick boxes. */
  id: string;
  section: InsightSection;
  kind: InsightKind;
  /** The page's sentence, e.g. "semester_review.insight_change_up". */
  key: string;
  values: Record<string, string | number>;
  /** The rows behind it: gathering, interaction or person ids. */
  evidence: string[];
  /** How big the change is, in the insight's own unit: people, a delta, or a
   *  count of meetings. Says what the card reports, not what ranks it. */
  size: number;
  /** How big the change is as a share of where it started, so kinds that
   *  count different things can be ranked against each other (#2171). */
  score: number;
}

/** Three a section is a page, not a spreadsheet; the top three overall lead. */
const MAX_INSIGHTS_PER_SECTION = 3;
/** The page's lead shows at most this many, one a section (#2184). */
const MAX_TOP_INSIGHTS = 3;
/** Under five people the page counts, it never gives percentages. */
const MIN_PEOPLE_FOR_SHARE = 5;
/** A funnel drawn from one or two people says nothing. */
const MIN_FUNNEL_PEOPLE = 3;
/** Smaller movements are noise, not an insight. */
const MIN_AVERAGE_CHANGE = 1;
const MIN_TREND_CHANGE = 1;
/** A trend needs a meeting or more in each half to be a trend. */
const MIN_TREND_MEETINGS = 2;
/** Held fewer times than this, a meeting has not tried hard enough to say. */
const MIN_EFFORT_MEETINGS = 3;
/** A meeting count that moved less than a quarter says the schedule held. */
const MIN_EFFORT_CHANGE = 0.25;
/** Three contacts and someone is a regular. */
const REGULAR_CONTACTS = 3;
/** Below half, the spread is not concentrated enough to name one person. */
const MIN_CONCENTRATION_SHARE = 0.5;

const round1 = (n: number) => Math.round(n * 10) / 10;

function midpointOf(window: { start: string; end: string }): string {
  const start = Date.parse(`${window.start}T00:00:00Z`);
  const end = Date.parse(`${window.end}T00:00:00Z`);
  return new Date(start + (end - start) / 2).toISOString().slice(0, 10);
}

function onOrBefore(day: string, edge: string): boolean {
  return day <= edge;
}

function averageOf(days: MeetingDay[]): number {
  return round1(days.reduce((sum, day) => sum + day.present.length, 0) / days.length);
}

/** A movement as a share of where it started: the one yardstick every kind
 *  can be set against, whatever unit it counts in (#2171). */
function relativeChange(delta: number, base: number): number {
  if (base > 0) return Math.abs(delta) / base;
  return delta === 0 ? 0 : 1;
}

/** What the term's numbers say, strongest first: each insight carries the
 *  sentence to say, the rows behind it, and how far it moved. Kinds count
 *  different things, so they are ranked by the `score` share rather than the
 *  raw `size` (#2171); equal shares fall back to the bigger `size`, then the
 *  id (#2184). Every kind is derived from the two terms' facts, so an
 *  edit in the tracker moves them at once. Uncapped: a pinned chip resolves
 *  against the whole list (#2169), so a pin outlives its place in a section's
 *  top three. */
export function allInsights(facts: SectionFacts, lastFacts: SectionFacts | null): Insight[] {
  const found: Insight[] = [];
  const mid = midpointOf(facts.window);
  const lastTerm = lastFacts?.term ?? '';
  const dayIds = (m: MeetingSummary) => m.meetings.flatMap((day) => day.ids);
  const lastMeeting = (name: string) => lastFacts?.meetings.find((m) => m.name === name) ?? null;

  // Change: a meeting's average this term against the term before. A term
  // with no attendance taken is a gap, never a zero to compare against.
  // The evidence is this term's meetings only: the panel shows this term's
  // rows, so the term before's ids would link to nothing (#2174).
  for (const m of facts.meetings) {
    const before = lastMeeting(m.name);
    if (m.averagePerMeeting === null || !before || before.averagePerMeeting === null) continue;
    const delta = round1(m.averagePerMeeting - before.averagePerMeeting);
    if (Math.abs(delta) < MIN_AVERAGE_CHANGE) continue;
    found.push({
      id: `change:${m.area}:${m.name}`,
      section: m.area,
      kind: 'change',
      key: delta > 0 ? 'semester_review.insight_change_up' : 'semester_review.insight_change_down',
      values: { name: m.name, avg: m.averagePerMeeting, last: before.averagePerMeeting, term: lastTerm },
      evidence: dayIds(m),
      size: Math.abs(delta),
      score: relativeChange(delta, before.averagePerMeeting),
    });
  }

  // In-term trend: the first half of the term against the second.
  for (const m of facts.meetings) {
    const first = m.meetings.filter((day) => onOrBefore(day.date, mid));
    const second = m.meetings.filter((day) => day.date > mid);
    if (first.length < MIN_TREND_MEETINGS || second.length < MIN_TREND_MEETINGS) continue;
    const firstAvg = averageOf(first);
    const secondAvg = averageOf(second);
    const delta = round1(secondAvg - firstAvg);
    if (Math.abs(delta) < MIN_TREND_CHANGE) continue;
    found.push({
      id: `trend:${m.area}:${m.name}`,
      section: m.area,
      kind: 'trend',
      key: delta < 0 ? 'semester_review.insight_trend_down' : 'semester_review.insight_trend_up',
      values: { name: m.name, first: firstAvg, second: secondAvg },
      evidence: dayIds(m),
      size: Math.abs(delta),
      score: relativeChange(delta, firstAvg),
    });
  }

  // Drop-off: the gospel funnel — met, a second contact, a counted meeting,
  // then regular — and only the step that lost the most, so the page names
  // where people actually fell away rather than the narrowest stage (#2143,
  // #2171, #2185). The stages are each filtered from everyone met, so someone
  // can attend with no second contact logged; a step counts only those who
  // reached the stage before it, or "of 10, 6 came" could count people outside
  // the 10 (#2185).
  const met = facts.gospel.met;
  if (met.length >= MIN_FUNNEL_PEOPLE) {
    const reached = (from: PersonRef[], to: PersonRef[]) => {
      const earlier = new Set(from.map((p) => p.id));
      return to.filter((p) => earlier.has(p.id));
    };
    const steps = [
      { stage: 'second', from: facts.gospel.met, to: reached(facts.gospel.met, facts.gospel.second) },
      { stage: 'came', from: facts.gospel.second, to: reached(facts.gospel.second, facts.gospel.came) },
      { stage: 'regular', from: facts.gospel.came, to: reached(facts.gospel.came, facts.gospel.regular) },
    ] as const;
    const worst = steps.reduce((a, b) =>
      b.from.length - b.to.length > a.from.length - a.to.length ? b : a,
    );
    const lost = worst.from.length - worst.to.length;
    if (lost > 0) {
      found.push({
        // The step stays out of the id: it moves with the data, and a pin
        // saved on one step must still find this insight on another (#2169).
        id: 'dropOff:campus',
        section: 'campus',
        kind: 'dropOff',
        key: `semester_review.insight_dropoff_${worst.stage}`,
        values: { from: worst.from.length, n: worst.to.length },
        evidence: worst.to.map((p) => p.id),
        size: lost,
        score: relativeChange(lost, worst.from.length),
      });
    }
  }

  // Effort vs return: how often a meeting was held, and the new people who
  // came back a second time. "New" needs the term before to mean anything,
  // and so does a change in how often it met (#2171).
  if (lastFacts) {
    for (const m of facts.meetings) {
      const before = lastMeeting(m.name);
      // A term with no attendance taken is a gap, not a baseline to compare
      // against (#2143).
      if (!before || !before.meetings.length || m.meetings.length < MIN_EFFORT_MEETINGS) continue;
      const held = (m.meetings.length - before.meetings.length) / before.meetings.length;
      if (Math.abs(held) < MIN_EFFORT_CHANGE) continue;
      const seen = new Set(before.meetings.flatMap((day) => day.present.map((p) => p.id)));
      const counts = new Map<string, number>();
      for (const day of m.meetings) for (const p of day.present) counts.set(p.id, (counts.get(p.id) ?? 0) + 1);
      const fresh = [...counts.keys()].filter((id) => !seen.has(id));
      const returned = fresh.filter((id) => (counts.get(id) ?? 0) >= 2);
      found.push({
        id: `effort:${m.area}:${m.name}`,
        section: m.area,
        kind: 'effort',
        key: returned.length ? 'semester_review.insight_effort_some' : 'semester_review.insight_effort_none',
        values: returned.length
          ? { name: m.name, n: m.meetings.length, people: returned.length }
          : { name: m.name, n: m.meetings.length },
        evidence: [...dayIds(m), ...returned],
        size: m.meetings.length,
        score: Math.abs(held),
      });
    }
  }

  // Concentration: one Trainee or one saint carrying the section's contacts.
  // With fewer than five people behind it the page counts, never gives a share.
  const concentration = (section: InsightSection, rows: { id: string; name: string; contacts: number }[], share: string, count: string) => {
    const total = rows.reduce((sum, row) => sum + row.contacts, 0);
    const top = [...rows].sort((a, b) => b.contacts - a.contacts || byName(a, b))[0];
    if (!top || !top.contacts) return;
    const people = rows.filter((row) => row.contacts > 0).length;
    const part = top.contacts / total;
    if (people < 2 || part < MIN_CONCENTRATION_SHARE) return;
    const shared = people >= MIN_PEOPLE_FOR_SHARE;
    found.push({
      id: `concentration:${section}`,
      section,
      kind: 'concentration',
      key: shared ? share : count,
      values: shared ? { pct: Math.round(part * 100), total } : { n: top.contacts, total },
      evidence: [top.id],
      size: top.contacts,
      score: part,
    });
  };
  concentration(
    'trainees',
    facts.trainees.map((row) => ({ id: row.uid, name: row.name, contacts: row.contacts })),
    'semester_review.insight_concentration_trainees',
    'semester_review.insight_concentration_trainees_count',
  );
  concentration(
    'community',
    facts.community.map((row) => ({ id: row.id, name: row.name, contacts: row.contacts })),
    'semester_review.insight_concentration_community',
    'semester_review.insight_concentration_community_count',
  );

  // Trainees: where each pair's people stall, how fast the pair followed up,
  // and the people it founded who have since gone quiet (#2145).
  for (const pair of facts.traineePairs) {
    const names = pair.names.join(' & ');
    const stalled = pair.stallStage ? pair.stages.find((cell) => cell.label === pair.stallStage) : undefined;
    if (stalled && pair.founded >= MIN_FUNNEL_PEOPLE && stalled.people.length >= 2) {
      found.push({
        id: `stall:trainees:${pair.id}`,
        section: 'trainees',
        kind: 'stall',
        key: 'semester_review.insight_stall_pair',
        values: { pair: names, n: stalled.people.length, m: pair.founded, stage: stalled.label },
        evidence: stalled.people.map((p) => p.id),
        size: stalled.people.length,
        score: stalled.people.length / pair.founded,
      });
    }
    if (pair.followUpDays !== null && pair.founded >= MIN_FUNNEL_PEOPLE) {
      found.push({
        id: `speed:trainees:${pair.id}`,
        section: 'trainees',
        kind: 'speed',
        key: 'semester_review.insight_speed_pair',
        values: { pair: names, days: pair.followUpDays },
        evidence: [
          ...pair.stages.flatMap((cell) => cell.people.map((p) => p.id)),
          ...pair.unplaced.map((p) => p.id),
        ],
        size: pair.founded,
        // Days have no natural zero, so a same-day follow-up scores 1 and a
        // week's wait about an eighth.
        score: 1 / (1 + pair.followUpDays),
      });
    }
    if (pair.quiet.length >= 2) {
      found.push({
        id: `quiet:trainees:${pair.id}`,
        section: 'trainees',
        kind: 'quiet',
        key: 'semester_review.insight_quiet_pair',
        values: { pair: names, n: pair.quiet.length },
        evidence: pair.quiet.map((p) => p.id),
        size: pair.quiet.length,
        score: pair.quiet.length / pair.founded,
      });
    }
  }

  // Went quiet: students who were regulars through the first half of the term
  // and have had nothing since midterms.
  const quiet = facts.people.filter(
    (p) =>
      p.isStudent &&
      p.days.filter((day) => onOrBefore(day, mid)).length >= REGULAR_CONTACTS &&
      !p.days.some((day) => day > mid),
  );
  if (quiet.length) {
    const students = facts.people.filter((p) => p.isStudent && p.days.length > 0).length;
    found.push({
      id: 'quiet:students',
      section: 'students',
      kind: 'quiet',
      key: 'semester_review.insight_quiet',
      values: { n: quiet.length },
      evidence: quiet.map((p) => p.id),
      size: quiet.length,
      score: students ? quiet.length / students : 1,
    });
  }

  // Burden check: what last term asked for each student and YP, against what
  // this term actually saw. A burden nobody came back to is the first thing.
  for (const burden of lastFacts?.burdens ?? []) {
    const person = facts.people.find((p) => p.id === burden.id);
    const came = person?.attended.length ?? 0;
    if (came > 0) continue;
    found.push({
      id: `burden:${burden.section}:${burden.id}`,
      section: burden.section,
      kind: 'burden',
      key: 'semester_review.insight_burden',
      values: { burden: burden.burden, n: came },
      evidence: [burden.id],
      size: person && person.days.length ? 1 : 2,
      // Never reached at all is worse than reached and never brought along.
      score: person && person.days.length ? 0.5 : 1,
    });
  }

  // A score tie is a real tie only if the movements are the same size; the
  // bigger raw change leads, then the id keeps the order stable (#2184).
  return found.sort((a, b) => b.score - a.score || b.size - a.size || a.id.localeCompare(b.id));
}

/** The page's cards: the three biggest in each section, strongest first. */
export function buildInsights(facts: SectionFacts, lastFacts: SectionFacts | null): Insight[] {
  const perSection = new Map<InsightSection, number>();
  return allInsights(facts, lastFacts).filter((insight) => {
    const used = perSection.get(insight.section) ?? 0;
    if (used >= MAX_INSIGHTS_PER_SECTION) return false;
    perSection.set(insight.section, used + 1);
    return true;
  });
}

/** The three that lead the page: the strongest insight from each section, so
 *  one loud section cannot say the same thing three times. A burden is left
 *  out — it is personal, and it belongs in the Students and YP cards (#2184). */
export function overallTopInsights(ranked: readonly Insight[]): Insight[] {
  const top: Insight[] = [];
  const taken = new Set<InsightSection>();
  for (const insight of ranked) {
    if (insight.kind === 'burden' || taken.has(insight.section)) continue;
    taken.add(insight.section);
    top.push(insight);
    if (top.length === MAX_TOP_INSIGHTS) break;
  }
  return top;
}

/** The sections as Board markdown, each under its own heading: the numbers the
 *  app has, the insights the team pinned to the notes, then the notes. */
export function sectionMarkdown(
  key: SectionKey,
  facts: SectionFacts,
  notes: string | undefined,
  t: (key: string) => string,
  pinned: readonly string[] = [],
): string[] {
  const fill = (k: string, values: Record<string, string | number>) =>
    Object.entries(values).reduce((out, [n, v]) => out.split(`{${n}}`).join(String(v)), t(k));
  const lines = [`## ${t(`semester_review.section_${key}`)}`, ''];
  const add = (line: string) => lines.push(`- ${line}`);
  if (key === 'coordination') {
    // A schedule review: every one-off the calendar gave the term, whichever
    // section it belongs to, then the to-dos still open. No Rhythms.
    for (const ev of facts.oneOffs) {
      add([ev.title, ev.day, t(`semester_review.section_${ev.section}`), ev.location].filter(Boolean).join(' · '));
    }
    for (const todo of facts.openTodos) {
      const line = fill('semester_review.todo_line', { title: todo.title });
      add(todo.dueDate ? `${line} · ${fill('semester_review.todo_due', { date: todo.dueDate })}` : line);
    }
  }
  if (key === 'campus') {
    // Each regular campus event: its numbers, what they add up to, and a gap
    // flagged rather than shown as zero; then the gospel follow-through.
    for (const m of facts.meetings.filter((x) => x.area === 'campus')) {
      if (!m.attendanceTaken) {
        add(fill('semester_review.meeting_no_attendance', { name: m.name }));
        continue;
      }
      add(
        fill('semester_review.campus_meeting_line', {
          name: m.name,
          n: m.meetings.length,
          avg: m.averagePerMeeting ?? 0,
          new: m.newPeople,
          returned: m.returned,
          regulars: m.regulars,
        }),
      );
      if (m.takeawayKey) add(t(m.takeawayKey));
    }
    for (const rush of facts.clubRush) {
      add(
        fill('semester_review.club_rush_line', {
          date: rush.day,
          signed: rush.signedUp.length,
          second: rush.second.length,
          came: rush.came.length,
          helped: rush.helped.join(', ') || '—',
        }),
      );
    }
    for (const r of facts.teamDays) {
      const line = fill('semester_review.team_days_line', {
        name: r.name,
        n: r.contacts,
        tue: r.tuesday,
        wed: r.wednesday,
        meetups: r.meetups,
      });
      add(
        r.timedMeetups
          ? `${line} ${fill('semester_review.team_days_time', { time: formatMinutes(r.meetupMinutes), n: r.timedMeetups })}`
          : line,
      );
    }
    if (facts.gospel.met.length) {
      add(
        fill('semester_review.gospel_line', {
          met: facts.gospel.met.length,
          second: facts.gospel.second.length,
          came: facts.gospel.came.length,
          regular: facts.gospel.regular.length,
        }),
      );
    }
  }
  if (key === 'churchLife') {
    // Each small group's Fridays, then each student's share of them; then the
    // two lists the section exists for — who is in no group, and who joined the
    // church life this term (#2147).
    if (facts.smallGroupCame.length) {
      add(fill('semester_review.small_group_came', { n: facts.smallGroupCame.length }));
    }
    for (const group of facts.smallGroups) {
      add(
        fill('semester_review.small_group_line', {
          name: group.name,
          n: group.meetings.length,
          students: group.students.length,
        }),
      );
      for (const student of group.students) {
        lines.push(
          `  - ${fill('semester_review.small_group_student_line', { name: student.name, came: student.came, of: student.of })}`,
        );
      }
    }
    if (facts.smallGroups.length && facts.studentsInNoGroup.length) {
      add(fill('semester_review.church_no_group', { n: facts.studentsInNoGroup.length }));
    }
    if (facts.churchLifeJoins.length) {
      add(fill('semester_review.church_joined', { n: facts.churchLifeJoins.length }));
    }
  }
  if (key === 'churchLife' && facts.churchStudents.length) {
    add(`${t('semester_review.church_students')}: ${facts.churchStudents.map((p) => p.name).join(', ')}`);
  }
  if (key === 'trainees') {
    for (const r of facts.trainees) {
      add(fill('semester_review.trainee_line', { name: r.name, n: r.contacts, people: r.people, students: r.students }));
    }
    for (const pair of facts.traineePairs) {
      add(
        fill('semester_review.trainee_pair_line', {
          names: pair.names.join(' & '),
          people: pair.founded,
          contacts: pair.contacts,
        }),
      );
      const seats = pair.stages
        .filter((cell) => cell.people.length > 0)
        .map((cell) => `${cell.label} ${cell.people.length}`)
        .join(', ');
      if (seats) add(`${pair.names.join(' & ')}: ${seats}`);
    }
    if (facts.trainees.length) {
      add(fill('semester_review.trainee_weekly_contacts', { n: facts.traineeWeekly.contacts }));
      add(fill('semester_review.trainee_weekly_new', { n: facts.traineeWeekly.newPeople }));
      add(fill('semester_review.trainee_weekly_never', { n: facts.traineeWeekly.addedNeverFollowedUp }));
    }
  }
  if (key === 'community') {
    // The term's visits and the saints not seen (#2149), then the contacts.
    const visited = new Set(facts.communityVisits.flatMap((row) => row.people.map((p) => p.id)));
    const whoWent = [...new Set(facts.communityVisits.map((row) => row.by).filter(Boolean))];
    if (facts.communityVisits.length) {
      add(fill('semester_review.community_visits', { n: facts.communityVisits.length, people: visited.size }));
      if (whoWent.length) add(fill('semester_review.community_visits_by', { by: whoWent.join(', ') }));
    }
    if (facts.saintsNotVisited.length) {
      add(fill('semester_review.community_not_visited', { n: facts.saintsNotVisited.length }));
    }
    for (const r of facts.community) {
      add(fill('semester_review.community_line', { name: r.name, n: r.contacts, by: r.by.join(', ') || '-' }));
    }
    // The burdens carried for them this term, and the answers seen (#2149).
    const raised = facts.communityPrayers.filter((prayer) => prayer.raisedThisTerm);
    const answered = facts.communityPrayers.filter((prayer) => prayer.answeredThisTerm);
    if (raised.length) {
      add(fill('semester_review.community_prayers', { n: raised.length, people: new Set(raised.map((prayer) => prayer.contactId)).size }));
    }
    if (answered.length) add(fill('semester_review.community_prayers_answered', { n: answered.length }));
    for (const prayer of facts.communityPrayers) {
      add(
        prayer.answeredOn
          ? fill('semester_review.community_prayer_answered_line', {
              name: prayer.name,
              burden: prayer.burden,
              day: prayer.answeredOn,
            })
          : fill('semester_review.community_prayer_line', { name: prayer.name, burden: prayer.burden }),
      );
      if (prayer.answer) lines.push(`  - ${prayer.answer}`);
    }
  }
  // The one-offs the calendar gave this section, above its notes.
  for (const ev of facts.oneOffs.filter((row) => row.section === key)) {
    add([ev.title, ev.day, ev.location].filter(Boolean).join(' · '));
  }
  if (lines.length > 2 || pinned.length > 0) {
    // A pinned insight freezes as the sentence it read when the review was
    // frozen, beside the numbers it came from.
    for (const sentence of pinned) add(sentence);
    lines.push('');
  }
  // The notes' own `## ` sub-sections nest under the section's heading.
  const text = notes?.trim();
  if (text) lines.push(demoteHeadings(text), '');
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
  pinned: Partial<Record<SectionKey, readonly string[]>> = {},
): string {
  const [title, ...students] = reviewHeadMarkdown(review, studentNotes, t).join('\n').trimEnd().split('\n');
  const levelUp = (lines: string[]) => lines.map((line) => (/^#+ /.test(line) ? `#${line}` : line));
  const lines = [title, ''];
  lines.push(...sectionMarkdown('coordination', facts, sectionNotes.coordination, t, pinned.coordination));
  lines.push(`## ${t('semester_review.students')}`);
  lines.push(...levelUp(students), '');
  // The young people sit straight after the students, before the doc's other
  // sections (#2146).
  const yp = ypMarkdown(review, studentNotes, t);
  if (yp.length) lines.push(...levelUp(yp), '');
  for (const key of SECTION_KEYS) {
    if (key === 'coordination') continue;
    lines.push(...sectionMarkdown(key, facts, sectionNotes[key], t, pinned[key]));
  }
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}
