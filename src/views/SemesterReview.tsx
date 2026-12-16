import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getDocs } from 'firebase/firestore';
import { ChevronLeft, ChevronRight, Plus, Printer, Snowflake, X } from 'lucide-react';
import type * as Y from 'yjs';
import { db, rtdb, handleFirestoreError, OperationType } from '../lib/firebase';
import { reviewLiveDocId, useLiveReviewDoc } from '../lib/reviewCollab';
import { registerPendingSave, trackSave } from '../lib/pendingSaves';
import LiveBadge from '../components/semesterReview/LiveBadge';
import { applyTextEdit, mapIndex } from '../lib/liveText';
import { useAuth } from '../components/AuthProvider';
import { useLanguage } from '../components/LanguageProvider';
import { DataLoadError } from '../components/ui/DataLoadError';
import MenuSelect from '../components/ui/MenuSelect';
import { useTeamUsers } from '../lib/announcements';
import { boardDocHref, todayISO, type BoardDoc } from '../lib/board';
import { boardDocsQuery } from '../lib/data/board';
import { calOneOffs, useCalendarSync } from '../lib/calendar/calendarSync';
import { cn } from '../lib/utils';
import {
  buildSemesterReview,
  burdenSectionOf,
  previousTerm,
  recentTerms,
  reviewMarkdown,
  semesterStats,
  termId,
  termLabel,
  termTag,
  termWindow,
  ypGradeOf,
  type ReviewNote,
  type ReviewStats,
  type SemesterReview as Review,
  type StatKey,
  type StudentRow,
  type Term,
  type WeekLoad,
} from '../lib/semesterReview';
import {
  createReviewMeeting,
  freezeReviewToBoard,
  loadReviewData,
  moveContactCarer,
  saveReviewList,
  saveReviewNote,
  saveReviewSection,
  subscribeOpenTodos,
  subscribeReviewList,
  subscribeReviewMeetings,
  subscribeReviewNotes,
  subscribeReviewSections,
  type ReviewData,
  type ReviewList,
  type ReviewMeeting,
  type SectionNotes,
} from '../lib/data/semesterReview';
import {
  allInsights,
  buildInsights,
  buildSectionFacts,
  fullReviewMarkdown,
  isSectionKey,
  overallTopInsights,
  SECTION_KEYS,
  type BurdenRow,
  type Insight,
  type SectionKey,
  type TodoRow,
} from '../lib/semesterReviewSections';
import { setTodoDone } from '../lib/todos';
import { usePartners } from '../lib/partners';
import { insightDetailKind, insightSentence, isPinned, pinnedSentences, togglePin } from '../lib/semesterReviewInsights';
import {
  normalizeName,
  pastReviewNotes,
  studentHistory,
  type BoardReviewNote,
  type HistoryEntry,
} from '../lib/semesterReviewSources';
import ReviewDetail, { KIND_KEY, type DetailPerson, type ReviewDetailContent } from '../components/semesterReview/ReviewDetail';
import ReviewSection from '../components/semesterReview/ReviewSection';
import MeetingNotes, { AddMeeting } from '../components/semesterReview/MeetingNotes';
import InsightCard from '../components/semesterReview/InsightCard';

// Semester review (Full-timers only): how the semester went with the
// students, from the tracker's own record, with a burden and a "how it went"
// per student, frozen to the Board when the team is done. Attendance here is
// Bible study only, by the team's rule, read from the tracker's own gatherings
// (marked in the app or through the connector).
//
// The flow it serves, every semester: each Full-timer fills in their own
// students beforehand, reading each student's history beside them; then the
// team goes over each student together and writes what was said in Team
// notes. This term's notes are next term's history, so it carries on by
// itself. Everything is on the page; printing prints all of it.
//
// The doc's other sections (Coordination, Campus, Trainees, Church life,
// Community saints, Misc, the Report) sit after the students, each with the
// numbers the app holds and one rich-text notes box like Coordination notes;
// trainee numbers are also on People → Trainees by step.

/** How many terms back a student's history reaches. */
const HISTORY_TERMS = 2;

/** The rail's sections, in doc order: the review's own four (the students, then
 *  the YP), then the team's. */
type MeetingPosition = `meeting:${string}`;
type Position = 'numbers' | 'students' | 'yp' | 'notOnList' | SectionKey | MeetingPosition;
/** The review's own sections: what the written count and the Board page freeze
 *  count. The term's meeting notes follow them in the rail, Present and Print,
 *  but are not sections of the review. */
const POSITIONS: Exclude<Position, MeetingPosition>[] = ['numbers', 'students', 'yp', 'notOnList', ...SECTION_KEYS];
const meetingPosition = (meetingId: string): MeetingPosition => `meeting:${meetingId}`;
const isMeetingPosition = (position: Position): position is MeetingPosition => position.startsWith('meeting:');

const KIND_ORDER: (keyof Omit<WeekLoad, 'weekStart'>)[] = ['inPerson', 'messages', 'calls', 'other'];
// Ink shades, darkest first: the kinds are not people or steps, so they stay
// monochrome (Reserved Chroma).
const KIND_FILL: Record<(typeof KIND_ORDER)[number], string> = {
  inPerson: 'bg-primary',
  messages: 'bg-primary/55',
  calls: 'bg-primary/30',
  other: 'bg-outline-variant',
};

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(String(value)), text);

const shortDate = (day: string, language: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(language, { month: 'short', day: 'numeric', timeZone: 'UTC' });

const weekdayShort = (weekday: number, language: string) =>
  // 4 Jan 2026 is a Sunday, so 4 + weekday lands on the day wanted.
  new Date(Date.UTC(2026, 0, 4 + weekday)).toLocaleDateString(language, { weekday: 'short', timeZone: 'UTC' });

/** "S26", "F25": how the team writes a term in a line. */
const termShort = (term: Term) => `${term.season === 'fall' ? 'F' : 'S'}${String(term.year).slice(2)}`;

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '±0');

const written = (note: ReviewNote | undefined) =>
  !!(note?.burden?.trim() || note?.howItWent?.trim() || note?.notes?.trim());

export default function SemesterReview() {
  const { user, effectiveUserName } = useAuth();
  const { t, language } = useLanguage();
  const today = todayISO();
  const navigate = useNavigate();
  // Which section the rail has open; the page shows one at a time.
  const [activePosition, setActivePosition] = useState<Position>('numbers');
  // Meeting mode (design B), opened from Present: one section at a time in
  // large type for going over the review together. It holds its own position,
  // so leaving lands the page back on the section it opened on.
  const [presenting, setPresenting] = useState(false);
  const [presentAt, setPresentAt] = useState<Position>('numbers');
  // The rail's column is what scrolls; a new section starts at its top.
  const column = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (column.current) column.current.scrollTop = 0;
  }, [activePosition]);
  // Present is its own full screen; the global feedback FAB sits above the
  // review page but must not sit over the Present controls.
  useEffect(() => {
    document.body.classList.toggle('semester-present-open', presenting);
    return () => document.body.classList.remove('semester-present-open');
  }, [presenting]);
  // The semester now and the one before, so it rolls forward on its own: Spring
  // and Fall '26 this year, Spring '27 and Fall '26 from January.
  const terms = useMemo(() => recentTerms(today, 2), [today]);
  const [term, setTerm] = useState<Term>(terms[0]);
  const [data, setData] = useState<ReviewData | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadKey, setLoadKey] = useState(0);
  const [notesFor, setNotesFor] = useState<{ termId: string; notes: Record<string, ReviewNote> } | null>(null);
  const [freezeState, setFreezeState] = useState<'idle' | 'confirm' | 'working' | { docId: string }>('idle');
  const [detail, setDetail] = useState<ReviewDetailContent | null>(null);
  const [listFor, setListFor] = useState<{ termId: string; list: ReviewList } | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [pastNotes, setPastNotes] = useState<Record<string, Record<string, ReviewNote>>>({});
  const [sections, setSections] = useState<Record<string, Partial<Record<SectionKey, SectionNotes>>>>({});
  const [boardPages, setBoardPages] = useState<BoardDoc[]>([]);
  const [meetingsFor, setMeetingsFor] = useState<{ termId: string; meetings: ReviewMeeting[] } | null>(null);
  const [adding, setAdding] = useState(false);
  const [addingYp, setAddingYp] = useState(false);
  const [adminFilter, setAdminFilter] = useState('all');
  const [foldedGroups, setFoldedGroups] = useState<Record<string, boolean>>({});
  const users = useTeamUsers(true);
  const by = user ? { uid: user.uid, name: effectiveUserName } : null;

  useEffect(() => {
    let live = true;
    loadReviewData(db)
      .then((loaded) => live && setData(loaded))
      .catch((e) => {
        if (!live) return;
        setLoadFailed(true);
        try {
          handleFirestoreError(e, OperationType.LIST, 'semester review');
        } catch {
          // reported; the page shows its own retry
        }
      });
    return () => {
      live = false;
    };
  }, [loadKey]);
  const retry = useCallback(() => {
    setLoadFailed(false);
    setData(null);
    setLoadKey((k) => k + 1);
  }, []);

  // The team's review pages on the Board, read once: the history before the
  // app kept notes comes from them, matched by name, with no button.
  useEffect(() => {
    let live = true;
    getDocs(boardDocsQuery(db))
      .then((snap) => live && setBoardPages(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as BoardDoc)))
      .catch(() => live && setBoardPages([]));
    return () => {
      live = false;
    };
  }, []);

  const print = () => window.print();

  const id = termId(term);
  useEffect(
    () =>
      subscribeReviewNotes(
        db,
        id,
        (notes) => setNotesFor({ termId: id, notes }),
        () => setNotesFor({ termId: id, notes: {} }),
      ),
    [id],
  );
  const notes = useMemo(() => (notesFor?.termId === id ? notesFor.notes : {}), [notesFor, id]);

  useEffect(
    () =>
      subscribeReviewList(
        db,
        id,
        (list) => setListFor({ termId: id, list }),
        () => setListFor({ termId: id, list: { added: [], removed: [], ypAdded: [] } }),
      ),
    [id],
  );
  const list = useMemo(
    () => (listFor?.termId === id ? listFor.list : { added: [], removed: [], ypAdded: [] }),
    [listFor, id],
  );

  // The term before this one: its section notes read beside this term's.
  const lastTerm = useMemo(() => previousTerm(term), [term]);
  const lastTermKey = termId(lastTerm);
  useEffect(() => {
    const stops = [id, lastTermKey].map((key) =>
      subscribeReviewSections(
        db,
        key,
        (got) => setSections((current) => ({ ...current, [key]: got })),
        () => setSections((current) => ({ ...current, [key]: {} })),
      ),
    );
    return () => stops.forEach((stop) => stop());
  }, [id, lastTermKey]);
  const sectionNotes = sections[id] ?? {};

  // The term's meeting notes, oldest first (the query orders them).
  useEffect(
    () =>
      subscribeReviewMeetings(
        db,
        id,
        (meetings) => setMeetingsFor({ termId: id, meetings }),
        () => setMeetingsFor({ termId: id, meetings: [] }),
      ),
    [id],
  );
  const meetings = useMemo(() => (meetingsFor?.termId === id ? meetingsFor.meetings : []), [meetingsFor, id]);
  const positions = useMemo<Position[]>(
    () => [...POSITIONS, ...meetings.map((meeting) => meetingPosition(meeting.id))],
    [meetings],
  );
  // A meeting that is gone (deleted here or by a teammate, or on the other
  // term) leaves the page on the numbers rather than on an empty pane.
  const shown = positions.includes(activePosition) ? activePosition : 'numbers';

  // The terms before this one, newest first, each with the app's saved notes.
  const historyTerms = useMemo(() => {
    const out: Term[] = [];
    let at = term;
    for (let i = 0; i < HISTORY_TERMS; i += 1) {
      at = previousTerm(at);
      out.push(at);
    }
    return out;
  }, [term]);
  const historyKey = historyTerms.map(termId).join(',');
  useEffect(() => {
    const stops = historyKey.split(',').map((key) =>
      subscribeReviewNotes(
        db,
        key,
        (got) => setPastNotes((current) => ({ ...current, [key]: got })),
        () => setPastNotes((current) => ({ ...current, [key]: {} })),
      ),
    );
    return () => stops.forEach((stop) => stop());
  }, [historyKey]);

  const boardNotes: Record<string, Record<string, BoardReviewNote>> = useMemo(
    () => (data ? pastReviewNotes(boardPages, data.contacts) : {}),
    [boardPages, data],
  );
  const historyOf = useCallback(
    (contactId: string) => studentHistory(contactId, historyTerms, pastNotes, boardNotes),
    [historyTerms, pastNotes, boardNotes],
  );

  const fullTimers = useMemo(
    () => new Set(users.filter((u) => u.role === 'admin' && u.approved !== false).map((u) => u.uid)),
    [users],
  );
  const moveTargets = useMemo(
    () =>
      users
        .filter((u) => u.role === 'admin' && u.approved !== false && u.displayName?.trim())
        .map((u) => ({ uid: u.uid, name: u.displayName.trim() }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [users],
  );
  const traineeUsers = useMemo(
    () =>
      users
        .filter((u) => u.role === 'manager' && u.approved !== false)
        .map((u) => ({ uid: u.uid, name: u.displayName || u.email || u.uid })),
    [users],
  );
  const trainees = traineeUsers.length;
  // The campus team the By teammate table reads: Full-timers and Trainees.
  const teamUsers = useMemo(
    () =>
      users
        .filter((u) => (u.role === 'admin' || u.role === 'manager') && u.approved !== false)
        .map((u) => ({ uid: u.uid, name: u.displayName || u.email || u.uid })),
    [users],
  );

  const nameByUid = useMemo(() => {
    const map: Record<string, string> = {};
    for (const u of users) if (u.displayName) map[u.uid] = u.displayName;
    for (const i of data?.interactions ?? []) {
      if (i.userId && i.userName) map[i.userId] ??= i.userName;
      if (i.reachedById && i.reachedByName) map[i.reachedById] ??= i.reachedByName;
    }
    return map;
  }, [users, data]);

  const { review, before } = useMemo(() => {
    if (!data) return { review: null, before: null };
    // The students' attendance counts only Bible study.
    const input = {
      ...data,
      term,
      asOf: today,
      nameByUid,
      fullTimers: fullTimers.size ? fullTimers : undefined,
      manual: list,
    };
    return { review: buildSemesterReview(input), before: semesterStats(input, previousTerm(term)) };
  }, [data, term, today, nameByUid, fullTimers, list]);

  const changeList = async (next: ReviewList) => {
    if (!by) return;
    setListFailed(false);
    try {
      await saveReviewList(db, id, next, by);
    } catch {
      setListFailed(true);
    }
  };
  const addStudent = (contactId: string) =>
    changeList({
      added: [...list.added.filter((x) => x !== contactId), contactId],
      removed: list.removed.filter((x) => x !== contactId),
      // Adding them as a student takes them back out of the YP list.
      ypAdded: list.ypAdded.filter((x) => x !== contactId),
      ...(list.steady ? { steady: list.steady } : {}),
      ...(list.sharedHeadings ? { sharedHeadings: list.sharedHeadings } : {}),
    });
  const addYp = (contactId: string) =>
    changeList({
      added: list.added.filter((x) => x !== contactId),
      removed: list.removed.filter((x) => x !== contactId),
      ypAdded: [...list.ypAdded.filter((x) => x !== contactId), contactId],
      ...(list.steady ? { steady: list.steady } : {}),
      ...(list.sharedHeadings ? { sharedHeadings: list.sharedHeadings } : {}),
    });
  const removeStudent = (contactId: string) =>
    changeList({
      added: list.added.filter((x) => x !== contactId),
      removed: [...list.removed.filter((x) => x !== contactId), contactId],
      // `ypAdded` stays, so Put back returns a hand-added young person to YP.
      ypAdded: list.ypAdded,
      ...(list.steady ? { steady: list.steady } : {}),
      ...(list.sharedHeadings ? { sharedHeadings: list.sharedHeadings } : {}),
    });
  const putBack = (contactId: string) =>
    changeList({
      added: list.added,
      removed: list.removed.filter((x) => x !== contactId),
      ypAdded: list.ypAdded,
      ...(list.steady ? { steady: list.steady } : {}),
      ...(list.sharedHeadings ? { sharedHeadings: list.sharedHeadings } : {}),
    });

  // One heading for Full-timers who serve together: the heading's own
  // Full-timers plus the one picked, each in one shared heading at most.
  const shareHeading = (uids: string[], targetUid: string) => {
    const members = [...new Set([...uids, targetUid])];
    changeList({
      ...list,
      sharedHeadings: [
        ...(list.sharedHeadings ?? []).filter((h) => !h.members.some((uid) => members.includes(uid))),
        { members },
      ],
    });
  };
  const splitHeading = (uids: string[]) =>
    changeList({
      ...list,
      sharedHeadings: (list.sharedHeadings ?? []).filter((h) => !h.members.some((uid) => uids.includes(uid))),
    });
  const sharedUids = useMemo(
    () => new Set((list.sharedHeadings ?? []).flatMap((h) => h.members)),
    [list.sharedHeadings],
  );

  const moveStudent = async (contactId: string, targetUid: string) => {
    if (!by) throw new Error('No signed-in Full-timer');
    const contact = data?.contacts.find((c) => c.id === contactId);
    if (!contact) throw new Error('Student not found');
    if (!fullTimers.has(targetUid)) throw new Error('That person is not a Full-timer');
    const moved = await moveContactCarer(db, contact, targetUid, fullTimers, by);
    setData((current) =>
      current
        ? {
            ...current,
            contacts: current.contacts.map((c) =>
              c.id === contactId ? { ...c, carers: moved.carers, visibleTo: moved.visibleTo } : c,
            ),
          }
        : current,
    );
  };

  const listedIds = useMemo(
    () => new Set(review?.groups.flatMap((g) => g.rows.map((r) => r.id)) ?? []),
    [review],
  );

  // Everyone in People the Students picker may add: not a young person by
  // `year`, and not on the YP list by hand (#2215).
  const studentsPicker = useMemo(
    () => (data?.contacts ?? []).filter((c) => !ypGradeOf(c) && !list.ypAdded.includes(c.id)),
    [data, list],
  );

  // The numbers the doc's other sections are about, from the same review data.
  // The burdens the team writes for a term are carried by the next term's
  // review, so they are read back here as facts rather than as notes.
  const { rawEvents: calendarEvents } = useCalendarSync();
  // Recurring calendar events that are not Rhythms are expanded over this and
  // last term, the two the sections read.
  const oneOffs = useMemo(
    () =>
      calOneOffs(calendarEvents, data?.rhythms.map((r) => r.name) ?? [], {
        from: new Date(`${termWindow(lastTerm).start}T00:00:00`),
        to: new Date(`${termWindow(term).end}T23:59:59`),
      }),
    [calendarEvents, data, lastTerm, term],
  );

  // The to-dos still open, live: ticking one writes it completed and the
  // subscription drops it from Coordination (#2142).
  const [openTodos, setOpenTodos] = useState<TodoRow[]>([]);
  useEffect(() => subscribeOpenTodos(db, setOpenTodos, () => setOpenTodos([])), []);
  const completeTodo = useCallback(
    (todo: TodoRow) =>
      setTodoDone(todo.id, true, {
        createdById: todo.createdById,
        title: todo.title,
        completerName: effectiveUserName ?? undefined,
        completerUid: user?.uid,
      }),
    [effectiveUserName, user?.uid],
  );

  const burdensOf = useCallback(
    (written: Record<string, ReviewNote> | undefined): BurdenRow[] => {
      const onYpList = new Set(review?.ypGroups.flatMap((group) => group.rows.map((row) => row.id)) ?? []);
      return Object.entries(written ?? {}).flatMap(([id, note]) => {
        const burden = note.burden?.trim();
        if (!burden) return [];
        const contact = data?.contacts.find((c) => c.id === id);
        return [
          {
            id,
            name: contact?.name ?? id,
            section: contact ? burdenSectionOf(contact, onYpList.has(id)) : 'students',
            burden,
          },
        ];
      });
    },
    [data, review],
  );

  // The gospel-partner pairings, live, so the Trainees facts read the same
  // dated history People → Trainees by step does (#2145).
  const pairings = usePartners();

  const facts = useMemo(() => {
    if (!data || !review) return null;
    return buildSectionFacts({
      window: review.window,
      term: termLabel(term),
      contacts: data.contacts,
      interactions: data.interactions,
      gatherings: data.gatherings,
      rhythms: data.rhythms,
      trainees: traineeUsers,
      team: teamUsers,
      stages: data.stages,
      pairings,
      threads: data.threads,
      asOf: today,
      nameByUid,
      studentIds: listedIds,
      burdens: burdensOf(notes),
      prayers: data.prayers,
      oneOffs,
      openTodos,
    });
  }, [data, review, term, traineeUsers, teamUsers, pairings, today, nameByUid, listedIds, notes, burdensOf, oneOffs, openTodos]);

  // The term before, on the same data: the insights that compare two terms need
  // its numbers, and the burden check reads the burdens written then. The
  // students' list is this term's (the last term's figures do not use it).
  const lastFacts = useMemo(() => {
    if (!data) return null;
    return buildSectionFacts({
      window: termWindow(lastTerm),
      term: termLabel(lastTerm),
      contacts: data.contacts,
      interactions: data.interactions,
      gatherings: data.gatherings,
      rhythms: data.rhythms,
      trainees: traineeUsers,
      nameByUid,
      studentIds: listedIds,
      burdens: burdensOf(pastNotes[lastTermKey]),
      oneOffs,
    });
  }, [data, lastTerm, lastTermKey, traineeUsers, nameByUid, listedIds, pastNotes, burdensOf, oneOffs]);

  const insights = useMemo(() => (facts ? buildInsights(facts, lastFacts) : []), [facts, lastFacts]);
  // A pin keeps its sentence while its fact exists, even once it slips out of
  // its section's top three, so pins resolve against the uncapped list (#2169).
  const everyInsight = useMemo(() => (facts ? allInsights(facts, lastFacts) : []), [facts, lastFacts]);
  // The three that lead the page: the strongest from each section, never a
  // burden, so the lead is not three personal cards (#2184).
  const topInsights = useMemo(() => overallTopInsights(everyInsight), [everyInsight]);

  const freeze = async () => {
    if (!review || !user) return;
    setFreezeState('working');
    try {
      const md = facts
        ? fullReviewMarkdown(
            review,
            notes,
            facts,
            notesBySection(),
            (key) => t(key),
            pinnedBySection(),
          )
        : reviewMarkdown(review, notes, (key) => t(key));
      const title = fill(t('semester_review.board_title'), { term: termLabel(term) });
      const docId = await freezeReviewToBoard(db, { date: today, title, md }, { uid: user.uid, name: effectiveUserName });
      setFreezeState({ docId });
    } catch (e) {
      setFreezeState('idle');
      handleFirestoreError(e, OperationType.CREATE, 'board_docs');
    }
  };

  // Who a number counts, with each person's step and last contact, under who
  // serves them, so the list reads without opening anyone.
  const describePeople = useCallback(
    (people: { id: string; name: string }[]): DetailPerson[] => {
      if (!review || !data) return people;
      const rows = new Map<string, { row: StudentRow; group: string }>();
      for (const group of review.groups) {
        for (const row of group.rows) rows.set(row.id, { row, group: group.label ?? t('semester_review.nobody_yet') });
      }
      for (const group of review.ypGroups) {
        const label = t(`semester_review.yp_grade_${group.grade}`);
        for (const row of group.rows) rows.set(row.id, { row, group: label });
      }
      const stageOf = new Map(data.contacts.map((c) => [c.id, c.stage]));
      return people.map((person) => {
        const found = rows.get(person.id);
        if (!found) {
          return {
            ...person,
            stage: stageOf.get(person.id) || undefined,
            group: t('semester_review.others_group'),
          };
        }
        const { row, group } = found;
        const line = [
          row.lastContact
            ? fill(t('semester_review.last_contact'), { date: shortDate(row.lastContact, language) })
            : t('semester_review.no_contact'),
          fill(t('semester_review.n_contacts'), { n: row.contacts }),
        ].join(' · ');
        return { ...person, stage: row.stage || undefined, line, group };
      });
    },
    [review, data, t, language],
  );

  const showDetail = (content: ReviewDetailContent) => setDetail(content);

  // One section's notes and pins, as the page last read them.
  const sectionDoc = (key: SectionKey): SectionNotes => sectionNotes[key] ?? { notes: '', pins: [] };
  // Each section into its own row, for the writers below. The explicit loops
  // (rather than Object.fromEntries) keep the generic off one line, which the
  // i18n diff guard reads as visible text.
  const perSection = <T,>(make: (key: SectionKey) => T) => {
    const rows: Partial<Record<SectionKey, T>> = {};
    for (const key of SECTION_KEYS) rows[key] = make(key);
    return rows;
  };
  const notesBySection = () => perSection((key) => sectionDoc(key).notes);
  // The Board page is a snapshot: each pin freezes as the sentence it reads
  // now, so the frozen text never changes after the review is frozen.
  const pinnedBySection = () => perSection((key) => pinnedSentences(sectionDoc(key).pins, everyInsight, t));

  // The page's own alert if a pin's save fails; a section's card shows its own.
  const [pinsFailed, setPinsFailed] = useState(false);
  // Where a pin from the numbers pane landed, so the pane can say so: a pin
  // from a section's own card already sits in view (#2177). It reads only
  // while that insight is still pinned, wherever it was unpinned from.
  const [pinnedNote, setPinnedNote] = useState<{ id: string; section: SectionKey } | null>(null);
  // A pin writes the section it belongs to, not the one on screen: the top
  // three lead the page across sections. The card offers Pin or Unpin by
  // whether the insight is already in that section, so one toggle serves both.
  const togglePinned = async (key: SectionKey, pinId: string) => {
    if (!by) return;
    setPinsFailed(false);
    try {
      await saveReviewSection(
        db,
        id,
        key,
        { notes: sectionDoc(key).notes, pins: togglePin(sectionDoc(key).pins, pinId) },
        by,
      );
    } catch (e) {
      setPinsFailed(true);
      throw e;
    }
  };
  const setPinned = async (insight: Insight) => {
    const key = isSectionKey(insight.section) ? insight.section : null;
    if (key) await togglePinned(key, insight.id);
  };
  const pinInsight = (insight: Insight) => setPinned(insight);
  const unpinInsight = (insight: Insight) => setPinned(insight);

  // The rows behind an insight, in the detail panel it belongs in: a meeting
  // insight opens its meetings, a people insight its people, a share the
  // contacts it is a share of.
  const showInsight = useCallback(
    (insight: Insight) => {
      if (!facts) return;
      const title = insightSentence(insight, t);
      const subtitle = termLabel(term);
      const ids = new Set(insight.evidence);
      const kind = insightDetailKind(insight);
      if (kind === 'meetings') {
        const meetings = facts.meetings
          .flatMap((meeting) => meeting.meetings)
          .filter((day) => day.ids.some((gatheringId) => ids.has(gatheringId)));
        setDetail({ kind: 'meetings', title, subtitle, meetings });
        return;
      }
      if (kind === 'people') {
        // A pair's people can be founded this term without being reached, so
        // they may not be among `facts.people`; the roster still names them.
        const people = describePeople(
          [...ids]
            .map((id) => {
              const person = facts.people.find((row) => row.id === id);
              if (person) return { id: person.id, name: person.name };
              const contact = data?.contacts.find((row) => row.id === id);
              return contact ? { id: contact.id, name: contact.name } : null;
            })
            .filter((person): person is { id: string; name: string } => person !== null),
        );
        setDetail({ kind: 'people', title, subtitle, people });
        return;
      }
      const items =
        insight.section === 'trainees'
          ? facts.trainees.filter((row) => ids.has(row.uid)).flatMap((row) => row.items)
          : facts.communityItems.filter((item) => ids.has(item.contactId));
      setDetail({ kind: 'contacts', title, subtitle, items });
    },
    [facts, t, term, describePeople, data],
  );

  // The doc's other sections, each with its numbers, insights and team notes.
  // Meeting mode folds last term's notes away until the team opens them, and
  // reads the section: no editors, pins or to-dos on the wall (#2176).
  const section = (
    key: SectionKey,
    { foldLast = false, presenting = false, active = true }: { foldLast?: boolean; presenting?: boolean; active?: boolean } = {},
  ) =>
    review && facts ? (
      <ReviewSection
        key={key}
        sectionKey={key}
        term={term}
        lastTerm={lastTerm}
        facts={facts}
        notes={sectionNotes[key]?.notes}
        externalEditAt={sectionNotes[key]?.externalEditAt}
        pins={sectionNotes[key]?.pins ?? []}
        insights={insights.filter((insight) => insight.section === key)}
        pinnable={everyInsight.filter((insight) => insight.section === key)}
        lastNotes={sections[lastTermKey]?.[key]?.notes}
        by={by}
        onShow={showDetail}
        onShowInsight={showInsight}
        onPin={pinInsight}
        onUnpin={unpinInsight}
        onUnpinId={(pinId) => togglePinned(key, pinId)}
        onTodoDone={completeTodo}
        foldLast={foldLast}
        presenting={presenting}
        active={active}
      />
    ) : null;

  // A meeting's pane: its notes beside the sections', read-only in meeting mode.
  const meetingPane = (
    position: MeetingPosition,
    { presenting = false, active = true }: { presenting?: boolean; active?: boolean } = {},
  ) => {
    const meeting = meetings.find((row) => meetingPosition(row.id) === position);
    return meeting ? (
      <MeetingNotes
        key={meeting.id}
        termId={id}
        meeting={meeting}
        by={by}
        onDeleted={() => setActivePosition('numbers')}
        presenting={presenting}
        active={active}
      />
    ) : null;
  };
  const addMeeting = async (fields: { title: string; date: string }) => {
    if (!by) throw new Error('not signed in');
    const meetingId = await createReviewMeeting(db, id, fields, by);
    setActivePosition(meetingPosition(meetingId));
  };

  const adminLabels = review
    ? review.groups.flatMap((group) => (group.label ? [group.label] : []))
    : [];
  const visibleGroups = review
    ? adminFilter === 'all'
      ? review.groups
      : review.groups.filter((group) => group.label === adminFilter)
    : [];
  const visibleStudentCount = visibleGroups.reduce((n, group) => n + group.rows.length, 0);
  const visibleWrittenCount = visibleGroups.reduce(
    (n, group) => n + group.rows.filter((r) => written(notes[r.id])).length,
    0,
  );

  // Whether each section has something in it yet: the app's own two are always
  // written, Students and YP once every card is, and a team section once the
  // team has written in it. The rail's dots and the top bar's count both read
  // this.
  const everyRowWritten = (groups: { rows: StudentRow[] }[]) =>
    groups.every((group) => group.rows.every((row) => written(notes[row.id])));
  const writtenStates: Record<Position, boolean> = {
    numbers: Boolean(review),
    students: Boolean(review) && everyRowWritten(review?.groups ?? []),
    yp: Boolean(review) && everyRowWritten(review?.ypGroups ?? []),
    notOnList: Boolean(review),
  } as Record<Position, boolean>;
  for (const key of SECTION_KEYS) {
    writtenStates[key] = Boolean(sectionNotes[key]?.notes.trim());
  }
  // Meeting notes show their dot too, but are not counted below.
  for (const meeting of meetings) {
    writtenStates[meetingPosition(meeting.id)] = Boolean(meeting.notes.trim());
  }
  const writtenCount = POSITIONS.filter((position) => writtenStates[position]).length;

  const positionLabel = (position: Position) =>
    isMeetingPosition(position)
      ? meetingLabel(meetings.find((meeting) => meetingPosition(meeting.id) === position))
      : position === 'numbers'
      ? t('semester_review.numbers')
      : position === 'students'
        ? t('semester_review.students')
        : position === 'yp'
          ? t('semester_review.yp')
          : position === 'notOnList'
            ? t('semester_review.not_on_list')
            : t(`semester_review.section_${position}`);

  const meetingLabel = (meeting: ReviewMeeting | undefined) =>
    meeting
      ? `${meeting.title || t('semester_review.meeting_untitled')} · ${shortDate(meeting.date, language)}`
      : '';

  const railItem = (position: Position) => {
    const here = position === shown;
    const done = writtenStates[position];
    return (
      <li key={position}>
        <button
          type="button"
          onClick={() => setActivePosition(position)}
          aria-current={here ? 'page' : undefined}
          className={cn(
            'flex w-full shrink-0 items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-sm transition-colors',
            here ? 'bg-primary text-on-primary' : 'text-on-surface hover:bg-surface-variant',
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'h-2 w-2 shrink-0 rounded-full border',
              done ? 'border-primary bg-primary' : 'border-on-surface-variant bg-transparent',
              here && (done ? 'border-on-primary bg-on-primary' : 'border-on-primary'),
            )}
          />
          <span className="truncate">{positionLabel(position)}</span>{' '}
          <span className="sr-only">{done ? t('semester_review.written') : t('semester_review.not_written')}</span>
        </button>
      </li>
    );
  };

  const numbersBody = (
    <section className="mb-8" data-testid="semester-section-numbers">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl font-semibold text-on-surface">{t('semester_review.numbers_title')}</h2>
        <p className="text-sm text-on-surface-variant">
          {[
            `${review?.stats.reached ?? 0} ${t('semester_review.stat_reached').toLowerCase()}`,
            `${review?.stats.followedUp ?? 0} ${t('semester_review.stat_followed_up').toLowerCase()}`,
            `${review?.stats.steady ?? 0} ${t('semester_review.stat_steady').toLowerCase()}`,
            `${review?.stats.quiet ?? 0} ${t('semester_review.quiet_short')}`,
            `${review?.stats.meetsInPerson ?? 0} ${t('semester_review.in_person_short')}`,
          ].join(' · ')}
        </p>
      </div>
      {topInsights.length > 0 && (
        <div className="mb-4" data-testid="semester-top-insights">
          <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">
            {t('semester_review.insights_top_heading')}
          </h3>
          <div className="grid gap-2 md:grid-cols-3">
            {topInsights.map((insight) => {
              const key = isSectionKey(insight.section) ? insight.section : null;
              return (
                <InsightCard
                  key={insight.id}
                  insight={insight}
                  canPin={!presenting && Boolean(key)}
                  pinned={key ? isPinned(sectionDoc(key).pins, insight.id) : false}
                  onShow={() => showInsight(insight)}
                  onPin={() => {
                    if (!key) return;
                    setPinnedNote(null);
                    void pinInsight(insight)
                      .then(() => setPinnedNote({ id: insight.id, section: key }))
                      .catch(() => undefined);
                  }}
                  onUnpin={() => {
                    setPinnedNote(null);
                    void unpinInsight(insight).catch(() => undefined);
                  }}
                />
              );
            })}
          </div>
          {pinnedNote && isPinned(sectionDoc(pinnedNote.section).pins, pinnedNote.id) && (
            <p role="status" aria-live="polite" data-testid="semester-pin-feedback" className="mt-2 text-[11px] text-on-surface-variant print:hidden">
              <button
                type="button"
                onClick={() => {
                  setActivePosition(pinnedNote.section);
                  setPinnedNote(null);
                }}
                className="font-medium text-on-surface underline decoration-dotted underline-offset-2 hover:text-primary"
              >
                {fill(t('semester_review.insight_pinned_to'), { section: t(`semester_review.section_${pinnedNote.section}`) })}
              </button>
            </p>
          )}
          {pinsFailed && (
            <p className="mt-2 text-[11px] text-error" role="alert">
              {t('semester_review.save_failed')}
            </p>
          )}
        </div>
      )}
      {review && before && <StatCards review={review} before={before} term={term} onShow={showDetail} describe={describePeople} />}
      {review && before && (
        <p className="text-sm text-on-surface-variant mb-2" data-testid="semester-report">
          <span className="font-medium text-on-surface">{t('semester_review.report_title')}: </span>
          {fill(t('semester_review.report_line'), {
            students: review.report.students,
            brothers: review.report.brothers,
            sisters: review.report.sisters,
            church: review.report.inChurchLife,
            newer: review.report.newer,
            inPerson: review.report.inPersonContacts,
            trainees,
            fullTimers: fullTimers.size,
          })}
        </p>
      )}
      {review && before && <ReportNumbers review={review} before={before} term={term} />}
      {review && (
        <div className="grid gap-4 lg:grid-cols-3">
          <StepsChart review={review} term={term} onShow={showDetail} />
          <WeeklyChart review={review} onShow={showDetail} />
          <BibleStudyChart review={review} onShow={showDetail} />
        </div>
      )}
    </section>
  );

  const studentsBody = (
    <section className="mb-8" data-testid="semester-section-students">
      <div className="mb-3 flex flex-nowrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold text-on-surface">{t('semester_review.students')}</h2>
          <p className="text-sm text-on-surface-variant">
            {fill(t('semester_review.students_summary'), { n: visibleStudentCount, written: visibleWrittenCount })}
          </p>
        </div>
        {!presenting && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="h-9 shrink-0 whitespace-nowrap px-4 rounded-[14px] bg-primary text-on-primary text-sm font-medium hover:opacity-90 inline-flex items-center gap-1.5 print:hidden"
          >
            <Plus className="w-4 h-4" />
            {t('semester_review.add_student')}
          </button>
        )}
      </div>
      {adminLabels.length > 0 && !presenting && (
        <div
          className="mb-4 flex flex-wrap items-center gap-2"
          role="group"
          aria-label={t('semester_review.filter_by_admin', 'Filter by Full-timer')}
        >
          <span className="mr-1 text-xs font-medium text-on-surface-variant">
            {t('semester_review.filter_by_admin', 'Filter by Full-timer')}
          </span>
          {[{ key: 'all', label: t('semester_review.all', 'All') }, ...adminLabels.map((label) => ({ key: label, label }))].map(
            (option) => (
              <button
                key={option.key}
                type="button"
                aria-pressed={adminFilter === option.key}
                onClick={() => setAdminFilter(option.key)}
                className={cn(
                  'h-8 rounded-full border px-3 text-[13px] font-medium transition-colors',
                  adminFilter === option.key
                    ? 'border-primary bg-primary text-on-primary'
                    : 'border-outline-variant text-on-surface hover:bg-surface-variant',
                )}
              >
                {option.label}
              </button>
            ),
          )}
        </div>
      )}
      {adding && !presenting && (
        <AddStudent
          contacts={studentsPicker}
          listed={listedIds}
          onAdd={addStudent}
          onClose={() => setAdding(false)}
        />
      )}
      {listFailed && (
        <p className="text-sm text-error mb-3" role="alert">
          {t('semester_review.list_failed')}
        </p>
      )}
      {visibleGroups.length === 0 && (
        <p className="text-sm text-on-surface-variant">{t('semester_review.no_students')}</p>
      )}
      <PeopleGroups
        groups={visibleGroups.map((group) => ({
          key: group.label ?? '',
          label: group.label ?? t('semester_review.nobody_yet'),
          rows: group.rows,
          uids: group.uids,
        }))}
        foldPrefix="semester"
        folded={foldedGroups}
        onToggle={(key, open) => setFoldedGroups((groups) => ({ ...groups, [key]: open }))}
        notes={notes}
        termKey={id}
        term={term}
        by={by}
        historyOf={historyOf}
        onRemove={(contactId) => removeStudent(contactId)}
        moveTargets={moveTargets}
        onMove={(contactId, targetUid) => moveStudent(contactId, targetUid)}
        sharedUids={sharedUids}
        onShareHeading={shareHeading}
        onSplitHeading={splitHeading}
        presenting={presenting}
      />
    </section>
  );

  const ypListed = useMemo(
    () => new Set(review?.ypGroups.flatMap((group) => group.rows.map((row) => row.id)) ?? []),
    [review],
  );
  // Everyone in People who is not on the YP list yet, so a Full-timer can put a
  // young person on it by hand even when their school year was never recorded
  // (#2215).
  const ypCandidates = useMemo(
    () => (data?.contacts ?? []).filter((contact) => !ypListed.has(contact.id)),
    [data, ypListed],
  );

  // The YP pane: the same cards as the students, grouped by grade from `year`.
  // A person leaves or joins the term's list by hand, just as a student does.
  const ypBody = (
    <section className="mb-8" data-testid="semester-section-yp">
      <div className="mb-3 flex flex-nowrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold text-on-surface">{t('semester_review.yp')}</h2>
          <p className="text-sm text-on-surface-variant">
            {fill(t('semester_review.yp_summary'), {
              n: review?.ypGroups.reduce((sum, group) => sum + group.rows.length, 0) ?? 0,
              written:
                review?.ypGroups.reduce((sum, group) => sum + group.rows.filter((row) => written(notes[row.id])).length, 0) ?? 0,
            })}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setAddingYp(true)}
          className="h-9 shrink-0 whitespace-nowrap px-4 rounded-[14px] bg-primary text-on-primary text-sm font-medium hover:opacity-90 inline-flex items-center gap-1.5 print:hidden"
        >
          <Plus className="w-4 h-4" />
          {t('semester_review.add_yp')}
        </button>
      </div>
      {addingYp && (
        <AddStudent
          contacts={ypCandidates}
          listed={ypListed}
          testId="semester-add-yp"
          onAdd={(contactId) => {
            addYp(contactId);
            setAddingYp(false);
          }}
          onClose={() => setAddingYp(false)}
        />
      )}
      {(review?.ypGroups.length ?? 0) === 0 && (
        <p className="text-sm text-on-surface-variant">{t('semester_review.no_yp')}</p>
      )}
      <PeopleGroups
        groups={(review?.ypGroups ?? []).map((group) => ({
          key: group.grade,
          label: t(`semester_review.yp_grade_${group.grade}`),
          rows: group.rows,
        }))}
        foldPrefix="yp"
        folded={foldedGroups}
        onToggle={(key, open) => setFoldedGroups((groups) => ({ ...groups, [key]: open }))}
        notes={notes}
        termKey={id}
        term={term}
        by={by}
        historyOf={historyOf}
        onRemove={(contactId) => removeStudent(contactId)}
        presenting={presenting}
      />
    </section>
  );

  const notOnListBody = (
    <section className="mb-3" data-testid="semester-section-aside">
      <div className="mb-4">
        <h2 className="text-xl font-semibold text-on-surface">{t('semester_review.not_on_list')}</h2>
        <p className="text-sm text-on-surface-variant">
          {fill(t('semester_review.not_on_list_summary'), {
            removed: review?.removed.length ?? 0,
            others: review?.servedByOthers.length ?? 0,
          })}
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <PeopleAside
          title={fill(t('semester_review.removed_title'), { n: review?.removed.length ?? 0 })}
          people={review?.removed ?? []}
          action={t('semester_review.put_back')}
          onAction={putBack}
          presenting={presenting}
        />
        <PeopleAside
          title={fill(t('semester_review.others_title'), { n: review?.servedByOthers.length ?? 0 })}
          sub={t('semester_review.others_sub')}
          people={review?.servedByOthers ?? []}
          action={t('semester_review.add')}
          onAction={addStudent}
          presenting={presenting}
        />
      </div>
    </section>
  );

  const order = Math.max(0, positions.indexOf(shown));
  const previous = order > 0 ? positions[order - 1] : null;
  const next = order < positions.length - 1 ? positions[order + 1] : null;

  // Meeting mode: open on the section the page is on, step with the footer or
  // the arrow keys, and Esc or Exit returns the page to where it opened. The
  // page's own position never moves while presenting, so leaving is just
  // closing the overlay.
  const present = () => {
    setPresentAt(shown);
    setPresenting(true);
  };
  const exitPresent = () => setPresenting(false);
  // The meeting takes the keyboard: focus moves into it, so a screen reader
  // reads the section on the wall rather than the page behind it.
  const presentFrame = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (presenting) presentFrame.current?.focus();
  }, [presenting]);
  useEffect(() => {
    if (!presenting) return;
    const onKey = (e: KeyboardEvent) => {
      // Esc leaves from anywhere, even with the caret in a notes box.
      if (e.key === 'Escape') {
        setPresenting(false);
        return;
      }
      const el = e.target as HTMLElement | null;
      // A notes box keeps the arrow keys for moving the caret.
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      const at = positions.indexOf(presentAt);
      if (e.key === 'ArrowRight' && at < positions.length - 1) {
        e.preventDefault();
        setPresentAt(positions[at + 1]);
      } else if (e.key === 'ArrowLeft' && at > 0) {
        e.preventDefault();
        setPresentAt(positions[at - 1]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [presenting, presentAt, positions]);
  const presentOrder = positions.indexOf(presentAt);
  const presentPrevious = presentOrder > 0 ? positions[presentOrder - 1] : null;
  const presentNext = presentOrder < positions.length - 1 ? positions[presentOrder + 1] : null;
  const presentBody =
    presentAt === 'numbers'
      ? numbersBody
      : presentAt === 'students'
        ? studentsBody
        : presentAt === 'yp'
          ? ypBody
          : presentAt === 'notOnList'
            ? notOnListBody
            : isMeetingPosition(presentAt)
              ? meetingPane(presentAt, { presenting: true })
              : section(presentAt, { foldLast: true, presenting: true });

  return (
    <div
      className="fixed inset-0 z-[60] flex flex-col bg-background print:static print:z-auto print:h-auto print:overflow-visible"
      data-testid="semester-review-overlay"
    >
      <header className="flex flex-wrap items-center gap-2 border-b border-outline-variant px-3 py-2 sm:px-4 print:hidden">
        <button
          type="button"
          onClick={() => navigate(-1)}
          aria-label={t('semester_review.close')}
          className="inline-flex h-9 w-9 items-center justify-center rounded-full text-on-surface-variant transition-colors hover:bg-surface-variant hover:text-on-surface"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
        <h1 className="font-serif text-lg font-semibold text-on-surface">{t('semester_review.title')}</h1>
        <div className="flex flex-wrap gap-1" role="group" aria-label={t('semester_review.semester')}>
          {terms.map((option) => {
            const active = termId(option) === id;
            return (
              <button
                key={termId(option)}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setTerm(option);
                  setFreezeState('idle');
                  setAdminFilter('all');
                  setFoldedGroups({});
                }}
                className={cn(
                  'h-8 px-3 rounded-full text-[13px] font-medium border transition-colors',
                  active
                    ? 'bg-primary text-on-primary border-primary'
                    : 'border-outline-variant text-on-surface hover:bg-surface-variant',
                )}
              >
                {termLabel(option)}
              </button>
            );
          })}
        </div>
        <p
          className="ml-auto text-sm tabular-nums text-on-surface-variant"
          role="status"
          data-testid="semester-written-count"
        >
          {fill(t('semester_review.sections_written'), { n: writtenCount, m: POSITIONS.length })}
        </p>
        <button
          type="button"
          disabled={!review}
          onClick={present}
          className="h-9 px-3 rounded-[12px] border border-outline-variant text-sm font-medium text-on-surface hover:bg-surface-variant transition-colors inline-flex items-center gap-1.5"
        >
          {t('semester_review.present')}
        </button>
        <button
          type="button"
          onClick={print}
          className="h-9 px-3 rounded-[12px] border border-outline-variant text-sm font-medium text-on-surface hover:bg-surface-variant transition-colors inline-flex items-center gap-1.5"
        >
          <Printer className="w-4 h-4" aria-hidden="true" />
          {t('semester_review.print')}
        </button>
        <button
          type="button"
          disabled={!review}
          onClick={() => setFreezeState('confirm')}
          className="h-9 px-4 rounded-[12px] bg-primary text-on-primary text-sm font-medium hover:opacity-90 disabled:opacity-40 transition-opacity inline-flex items-center gap-1.5"
        >
          <Snowflake className="w-4 h-4" aria-hidden="true" />
          {t('semester_review.freeze')}
        </button>
      </header>

      {freezeState === 'confirm' && (
        <div className="flex flex-wrap items-center gap-3 border-b border-outline-variant bg-surface-variant px-4 py-3 print:hidden" role="alertdialog" aria-label={t('semester_review.freeze')}>
          <p className="text-sm text-on-surface flex-1 min-w-[220px]">{t('semester_review.freeze_confirm')}</p>
          <button type="button" onClick={() => setFreezeState('idle')} className="h-9 px-4 rounded-[14px] text-sm font-medium text-on-surface-variant hover:bg-on-surface/[0.08]">
            {t('semester_review.cancel')}
          </button>
          <button type="button" onClick={freeze} className="h-9 px-4 rounded-[14px] bg-primary text-on-primary text-sm font-medium hover:opacity-90">
            {t('semester_review.freeze_yes')}
          </button>
        </div>
      )}
      {freezeState === 'working' && (
        <p className="border-b border-outline-variant px-4 py-2 text-sm text-on-surface-variant print:hidden">{t('semester_review.freezing')}</p>
      )}
      {typeof freezeState === 'object' && (
        <p className="border-b border-outline-variant px-4 py-2 text-sm text-on-surface print:hidden" role="status">
          {t('semester_review.frozen')}{' '}
          <Link to={boardDocHref(freezeState.docId)} className="underline font-medium">
            {t('semester_review.open_page')}
          </Link>
        </p>
      )}

      {/* Meeting mode covers the page, so the page itself steps aside: one
          section in the document at a time, and no duplicate notes boxes. */}
      {!presenting && (
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <nav
          aria-label={t('semester_review.rail_label')}
          className="flex shrink-0 gap-2 overflow-x-auto border-b border-outline-variant p-2 md:w-64 md:flex-col md:gap-4 md:overflow-visible md:border-b-0 md:border-r md:p-3 print:hidden"
        >
          <div className="min-w-0">
            <p className="hidden px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant md:block">
              {t('semester_review.review_group')}
            </p>
            <ul className="flex gap-1 md:flex-col md:gap-0.5">
              {(['numbers', 'students', 'yp', 'notOnList'] as const).map(railItem)}
            </ul>
          </div>
          <div className="min-w-0">
            <p className="hidden px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant md:block">
              {t('semester_review.team_group')}
            </p>
            <ul className="flex gap-1 md:flex-col md:gap-0.5">{SECTION_KEYS.map(railItem)}</ul>
          </div>
          <div className="min-w-0">
            <p className="hidden px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant md:block">
              {t('semester_review.meeting_group')}
            </p>
            <ul className="flex gap-1 md:flex-col md:gap-0.5">
              {meetings.map((meeting) => railItem(meetingPosition(meeting.id)))}
              <li>
                <AddMeeting onAdd={addMeeting} />
              </li>
            </ul>
          </div>
          <p
            className="hidden px-2 text-xs text-on-surface-variant md:mt-auto md:block print:hidden"
            data-testid="semester-moved-note"
          >
            {t('semester_review.moved_note_before')}{' '}
            <Link to="/coordination" className="underline font-medium text-on-surface">
              {t('semester_review.moved_note_coordination')}
            </Link>
            {t('semester_review.moved_note_middle')}{' '}
            <Link to="/trainees" className="underline font-medium text-on-surface">
              {t('semester_review.moved_note_trainees')}
            </Link>
            .
          </p>
        </nav>

        <div ref={column} className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 lg:px-8 print:overflow-visible">
          {loadFailed && <DataLoadError label={t('semester_review.load_label')} onRetry={retry} />}
          {!loadFailed && !review && (
            <div className="text-center py-16 text-on-surface-variant">{t('semester_review.loading')}</div>
          )}

          {review && before && (
            <>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 print:hidden">
                <p className="text-xs font-medium uppercase tracking-wide text-on-surface-variant">
                  {fill(t('semester_review.position_of'), { n: order + 1, m: positions.length })}
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!previous}
                    onClick={() => previous && setActivePosition(previous)}
                    className="h-8 px-3 rounded-[12px] border border-outline-variant text-[13px] font-medium text-on-surface hover:bg-surface-variant disabled:opacity-40 inline-flex items-center gap-1"
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                    {t('semester_review.previous')}
                  </button>
                  <button
                    type="button"
                    disabled={!next}
                    onClick={() => next && setActivePosition(next)}
                    className="h-8 px-3 rounded-[12px] border border-outline-variant text-[13px] font-medium text-on-surface hover:bg-surface-variant disabled:opacity-40 inline-flex items-center gap-1"
                  >
                    {t('semester_review.next')}
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* One section at a time; printing shows them all, in doc order. */}
              {positions.map((position) => (
                <div
                  key={position}
                  hidden={position !== shown}
                  // `!` overrides the `hidden` attribute Tailwind makes !important, so
                  // every section still prints.
                  className="print:block!"
                  data-testid={`semester-pane-${position}`}
                >
                  {position === 'numbers'
                    ? numbersBody
                    : position === 'students'
                      ? studentsBody
                      : position === 'yp'
                        ? ypBody
                        : position === 'notOnList'
                          ? notOnListBody
                          : isMeetingPosition(position)
                            ? meetingPane(position, { active: shown === position })
                            : section(position, { active: shown === position })}
                </div>
              ))}
            </>
          )}
        </div>
      </div>
      )}

      {presenting && (
        <div
          ref={presentFrame}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label={t('semester_review.present')}
          className="absolute inset-0 z-[70] flex flex-col bg-background outline-none"
          data-testid="semester-present"
        >
          <header className="flex flex-wrap items-center gap-2 border-b border-outline-variant px-3 py-2 sm:px-4">
            <button
              type="button"
              onClick={exitPresent}
              className="h-9 px-3 rounded-[12px] border border-outline-variant text-sm font-medium text-on-surface hover:bg-surface-variant transition-colors"
            >
              {t('semester_review.exit')}
            </button>
            <p className="ml-auto text-sm font-medium text-on-surface-variant">
              {t('semester_review.title')} · {termLabel(term)}
            </p>
          </header>
          <nav
            aria-label={t('semester_review.present_stepper')}
            className="flex flex-wrap items-center gap-1 border-b border-outline-variant px-3 py-2 sm:px-4"
          >
            {positions.map((position) => {
              const here = position === presentAt;
              const done = writtenStates[position];
              return (
                <button
                  key={position}
                  type="button"
                  onClick={() => setPresentAt(position)}
                  aria-current={here ? 'page' : undefined}
                  className={cn(
                    'flex items-center gap-1.5 rounded-[10px] px-2 py-1 text-[13px] transition-colors',
                    here ? 'bg-primary text-on-primary' : 'text-on-surface hover:bg-surface-variant',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'h-2 w-2 shrink-0 rounded-full border',
                      done ? 'border-primary bg-primary' : 'border-on-surface-variant bg-transparent',
                      here && 'border-on-primary',
                    )}
                  />
                  {positionLabel(position)}{' '}
                  <span className="sr-only">{done ? t('semester_review.written') : t('semester_review.not_written')}</span>
                </button>
              );
            })}
          </nav>
          {/* One section at a time, in the meeting's larger type. The sections
              size their own text, so `data-present` scales those utilities
              (see index.css) rather than a wrapper class they override. */}
          <div
            data-present="true"
            className="min-h-0 flex-1 overflow-y-auto px-4 py-4 text-lg leading-relaxed sm:px-8 [&_h2]:text-3xl [&_h3]:text-xl"
          >
            {presentBody}
          </div>
          <footer className="flex items-center justify-between gap-2 border-t border-outline-variant px-3 py-2 sm:px-4">
            <button
              type="button"
              disabled={!presentPrevious}
              onClick={() => presentPrevious && setPresentAt(presentPrevious)}
              className="h-9 px-3 rounded-[12px] border border-outline-variant text-sm font-medium text-on-surface hover:bg-surface-variant disabled:opacity-40 inline-flex items-center gap-1"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              {t('semester_review.previous')}
            </button>
            <p className="text-sm tabular-nums text-on-surface-variant" role="status" data-testid="semester-present-progress">
              {fill(t('semester_review.position_of'), { n: presentOrder + 1, m: positions.length })}
            </p>
            <button
              type="button"
              disabled={!presentNext}
              onClick={() => presentNext && setPresentAt(presentNext)}
              className="h-9 px-3 rounded-[12px] border border-outline-variant text-sm font-medium text-on-surface hover:bg-surface-variant disabled:opacity-40 inline-flex items-center gap-1"
            >
              {t('semester_review.next')}
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </footer>
        </div>
      )}

      <ReviewDetail detail={detail} onClose={() => setDetail(null)} />
    </div>
  );
}

function StatCards({
  review,
  before,
  term,
  onShow,
  describe,
}: {
  review: Review;
  before: ReviewStats;
  term: Term;
  onShow: (detail: ReviewDetailContent) => void;
  describe: (people: { id: string; name: string }[]) => DetailPerson[];
}) {
  const { t } = useLanguage();
  const { stats } = review;
  const lastTerm = previousTerm(term);
  const last = termLabel(lastTerm);
  const cards: { key: StatKey & keyof ReviewStats; label: string; sub: string; of: number }[] = [
    {
      key: 'reached',
      label: t('semester_review.stat_reached'),
      sub: fill(t('semester_review.stat_reached_sub'), { n: stats.cohort, tag: termTag(term) }),
      of: stats.cohort,
    },
    {
      key: 'followedUp',
      label: t('semester_review.stat_followed_up'),
      sub:
        stats.followUpMedianDays === null
          ? t('semester_review.stat_followed_up_sub_none')
          : fill(t('semester_review.stat_followed_up_sub'), { n: stats.followUpMedianDays }),
      of: stats.reached,
    },
    { key: 'steady', label: t('semester_review.stat_steady'), sub: t('semester_review.stat_steady_sub'), of: stats.reached },
    { key: 'quiet', label: t('semester_review.stat_quiet'), sub: t('semester_review.stat_quiet_sub'), of: stats.cohort },
    {
      key: 'meetsInPerson',
      label: t('semester_review.stat_meets_in_person'),
      sub: t('semester_review.stat_meets_in_person_sub'),
      of: stats.reached,
    },
  ];
  return (
    <div className="grid gap-3 grid-cols-2 lg:grid-cols-5 mb-4">
      {cards.map((card) => {
        const value = stats[card.key];
        const pct = card.of ? Math.min(100, Math.round((value / card.of) * 100)) : 0;
        const delta = fill(t('semester_review.vs_last_delta'), { delta: signed(value - before[card.key]), term: termShort(lastTerm) });
        return (
          <button
            key={card.key}
            type="button"
            onClick={() =>
              onShow({
                kind: 'people',
                title: card.label,
                subtitle: termLabel(term),
                people: describe(review.statPeople[card.key]),
                summary: {
                  value,
                  note: card.sub,
                  delta: fill(t('semester_review.vs_last_full'), {
                    delta: signed(value - before[card.key]),
                    term: last,
                    n: before[card.key],
                  }),
                },
              })
            }
            className="group text-left rounded-[20px] bg-background p-4 hover:bg-on-surface/[0.04] transition-colors flex flex-col"
            data-testid={`semester-stat-${card.key}`}
          >
            <span className="text-sm font-medium text-on-surface-variant">{card.label}</span>
            <span className="mt-1 flex items-baseline gap-2">
              <span className="font-serif text-3xl font-semibold text-on-surface tabular-nums">{value}</span>
              <span className="text-xs font-medium text-on-surface-variant tabular-nums">{delta}</span>
            </span>
            <span className="mt-3 block h-1.5 rounded-full bg-surface-variant overflow-hidden" aria-hidden>
              <span className="block h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
            </span>
            <span className="text-xs text-on-surface-variant mt-2">{card.sub}</span>
            <span className="text-xs font-medium text-on-surface mt-3 underline-offset-2 group-hover:underline print:hidden">
              {t('semester_review.see_who')}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** The report's own measures, worked out from the app's data so they keep
 *  themselves current: students contacted and consistent appointments beside
 *  last term, Bible study for each day it meets, and the team prayer list as
 *  it stands. */
function ReportNumbers({ review, before, term }: { review: Review; before: ReviewStats; term: Term }) {
  const { t } = useLanguage();
  const last = termShort(previousTerm(term));
  const { prayerList } = review;
  const lines = [
    fill(t('semester_review.report_students'), { n: review.stats.cohort, tag: termTag(term), last, m: before.cohort }),
    fill(t('semester_review.report_appointments'), { n: review.stats.meetsInPerson, last, m: before.meetsInPerson }),
    ...review.bibleStudy.byDay.map((day) =>
      fill(t('semester_review.report_bible_study_line'), {
        day: fill(t('semester_review.report_bible_study_day'), { day: t(`semester_review.weekday_${day.weekday}`) }),
        meetings: day.meetings,
        people: day.attendees,
        avg: day.averagePerMeeting ?? 0,
      }),
    ),
    fill(t('semester_review.report_prayer_line'), {
      n: prayerList.total,
      brothers: prayerList.brothers,
      sisters: prayerList.sisters,
      unmarked: prayerList.unmarked,
      church: prayerList.inChurchLife,
      newer: prayerList.newer,
    }),
  ];
  return (
    <ul className="text-sm text-on-surface-variant mb-6 list-disc pl-5 space-y-1" data-testid="semester-report-numbers">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

function ChartCard({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-[20px] bg-background p-5 break-inside-avoid">
      <h2 className="text-base font-semibold text-on-surface">{title}</h2>
      {sub && <p className="text-xs text-on-surface-variant mt-1">{sub}</p>}
      <div className="mt-4">{children}</div>
    </div>
  );
}

function StepsChart({
  review,
  term,
  onShow,
}: {
  review: Review;
  term: Term;
  onShow: (detail: ReviewDetailContent) => void;
}) {
  const { t } = useLanguage();
  const max = Math.max(1, ...review.stageCounts.map((s) => s.count));
  const title = fill(t('semester_review.chart_steps'), { tag: termTag(term) });
  return (
    <ChartCard title={title} sub={t('semester_review.chart_hint')}>
      <ul className="space-y-1">
        {review.stageCounts.map((stage) => {
          const label = stage.label ?? t('semester_review.no_step');
          return (
            <li key={stage.label ?? 'none'}>
              <button
                type="button"
                onClick={() => onShow({ kind: 'people', title: label, subtitle: title, people: stage.people })}
                className="w-full grid grid-cols-[minmax(0,8rem)_1fr_2rem] items-center gap-2 text-[13px] rounded-[8px] px-1 py-0.5 hover:bg-on-surface/[0.08]"
              >
                <span className="truncate text-left text-on-surface">{label}</span>
                <span className="h-2.5 rounded-full bg-background overflow-hidden">
                  <span className="block h-full rounded-full bg-primary" style={{ width: `${(stage.count / max) * 100}%` }} />
                </span>
                <span className="text-right tabular-nums text-on-surface-variant">{stage.count}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </ChartCard>
  );
}

function WeeklyChart({ review, onShow }: { review: Review; onShow: (detail: ReviewDetailContent) => void }) {
  const { t, language } = useLanguage();
  const weekOf = (weekStart: string) => {
    const end = new Date(Date.parse(`${weekStart}T00:00:00Z`) + 6 * 86400000).toISOString().slice(0, 10);
    return review.contacts.filter((c) => c.day >= weekStart).filter((c) => end >= c.day);
  };
  const totals = review.weeks.map((w) => KIND_ORDER.reduce((sum, k) => sum + w[k], 0));
  const max = Math.max(1, ...totals);
  const first = review.weeks[0];
  const lastWeek = review.weeks[review.weeks.length - 1];
  return (
    <ChartCard title={t('semester_review.chart_weekly')} sub={t('semester_review.chart_hint')}>
      <div className="flex items-end gap-[3px] h-32" role="group" aria-label={t('semester_review.chart_weekly')}>
        {review.weeks.map((week, index) => (
          <button
            type="button"
            key={week.weekStart}
            className="flex-1 flex flex-col-reverse rounded-t-[4px] overflow-hidden hover:opacity-80"
            style={{ height: `${(totals[index] / max) * 100}%` }}
            title={`${shortDate(week.weekStart, language)}: ${totals[index]}`}
            aria-label={`${fill(t('semester_review.detail_week'), { date: shortDate(week.weekStart, language) })}: ${totals[index]}`}
            onClick={() =>
              onShow({
                kind: 'contacts',
                title: fill(t('semester_review.detail_week'), { date: shortDate(week.weekStart, language) }),
                subtitle: t('semester_review.chart_weekly'),
                items: weekOf(week.weekStart),
              })
            }
          >
            {KIND_ORDER.map((kind) =>
              week[kind] ? (
                <span key={kind} className={KIND_FILL[kind]} style={{ height: `${(week[kind] / totals[index]) * 100}%` }} />
              ) : null,
            )}
          </button>
        ))}
      </div>
      {first && lastWeek && (
        <div className="flex justify-between text-[11px] text-on-surface-variant mt-2">
          <span>{shortDate(first.weekStart, language)}</span>
          <span>{shortDate(lastWeek.weekStart, language)}</span>
        </div>
      )}
      <ul className="flex flex-wrap gap-x-3 gap-y-1 mt-3 text-[11px] text-on-surface-variant">
        {KIND_ORDER.map((kind) => (
          <li key={kind}>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 hover:text-on-surface hover:underline"
              onClick={() =>
                onShow({
                  kind: 'contacts',
                  title: t(KIND_KEY[kind]),
                  subtitle: t('semester_review.chart_weekly'),
                  items: review.contacts.filter((c) => c.kind === kind),
                })
              }
            >
              <span className={cn('w-2.5 h-2.5 rounded-sm', KIND_FILL[kind])} />
              {t(KIND_KEY[kind])}
            </button>
          </li>
        ))}
      </ul>
    </ChartCard>
  );
}

function BibleStudyChart({ review, onShow }: { review: Review; onShow: (detail: ReviewDetailContent) => void }) {
  const { t, language } = useLanguage();
  const meetingsOf = (weekStart: string) => {
    const end = new Date(Date.parse(`${weekStart}T00:00:00Z`) + 6 * 86400000).toISOString().slice(0, 10);
    return bibleStudy.list.filter((m) => m.date >= weekStart).filter((m) => end >= m.date);
  };
  const { bibleStudy } = review;
  const max = Math.max(1, ...bibleStudy.weeks.map((w) => w.present));
  const first = bibleStudy.weeks[0];
  const last = bibleStudy.weeks[bibleStudy.weeks.length - 1];
  return (
    <ChartCard
      title={t('semester_review.chart_bible_study')}
      sub={
        bibleStudy.meetings
          ? fill(t('semester_review.bible_study_summary'), {
              meetings: bibleStudy.meetings,
              people: bibleStudy.attendees,
              avg: bibleStudy.averagePerMeeting ?? 0,
            })
          : t('semester_review.bible_study_none')
      }
    >
      <div className="flex items-end gap-1 h-32" role="group" aria-label={t('semester_review.chart_bible_study')}>
        {bibleStudy.weeks.map((week) => (
          <button
            type="button"
            key={week.weekStart}
            className="flex-1 rounded-t-[4px] bg-primary hover:opacity-80"
            style={{ height: `${(week.present / max) * 100}%` }}
            title={`${shortDate(week.weekStart, language)}: ${week.present}`}
            aria-label={`${fill(t('semester_review.detail_week'), { date: shortDate(week.weekStart, language) })}: ${week.present}`}
            onClick={() =>
              onShow({
                kind: 'meetings',
                title: fill(t('semester_review.detail_week'), { date: shortDate(week.weekStart, language) }),
                subtitle: t('semester_review.chart_bible_study'),
                meetings: meetingsOf(week.weekStart),
              })
            }
          />
        ))}
      </div>
      {first && last && (
        <div className="flex justify-between text-[11px] text-on-surface-variant mt-2">
          <span>{shortDate(first.weekStart, language)}</span>
          <span>{shortDate(last.weekStart, language)}</span>
        </div>
      )}
    </ChartCard>
  );
}

type SaveState = 'idle' | 'saving' | 'saved' | 'failed';
type SaveResult = Promise<boolean>;
type MoveHandler = (targetUid: string) => unknown;

const emptyNote = (note: ReviewNote | undefined): ReviewNote => ({
  burden: note?.burden ?? '',
  howItWent: note?.howItWent ?? '',
  teamNotes: note?.teamNotes ?? '',
  notes: note?.notes ?? '',
});

/** A student's four boxes, each a Y.Text in the student's live doc. */
const NOTE_FIELDS = ['howItWent', 'burden', 'notes', 'teamNotes'] as const;
const NOTE_MAX = 4000;

const readLiveNote = (doc: Y.Doc): ReviewNote => ({
  burden: doc.getText('burden').toString().slice(0, NOTE_MAX),
  howItWent: doc.getText('howItWent').toString().slice(0, NOTE_MAX),
  teamNotes: doc.getText('teamNotes').toString().slice(0, NOTE_MAX),
  notes: doc.getText('notes').toString().slice(0, NOTE_MAX),
});

/** Makes the live doc's boxes say `note`: the first live open of a card. */
const writeLiveNote = (doc: Y.Doc, note: ReviewNote) =>
  doc.transact(() => {
    for (const key of NOTE_FIELDS) {
      const text = doc.getText(key);
      applyTextEdit(text, text.toString(), note[key] ?? '');
    }
  });

const sameNote = (a: ReviewNote, b: ReviewNote) => NOTE_FIELDS.every((key) => (a[key] ?? '') === (b[key] ?? ''));

/** A foldable group of people cards: the students under who serves them, and
 *  the young people under their grade (#2146). */
function PeopleGroups({
  groups,
  foldPrefix,
  folded,
  onToggle,
  notes,
  termKey,
  term,
  by,
  historyOf,
  onRemove,
  moveTargets,
  onMove,
  sharedUids,
  onShareHeading,
  onSplitHeading,
  presenting = false,
}: {
  groups: { key: string; label: string; rows: StudentRow[]; uids?: string[] }[];
  foldPrefix: string;
  folded: Record<string, boolean>;
  onToggle: (key: string, fold: boolean) => void;
  notes: Record<string, ReviewNote | undefined>;
  termKey: string;
  term: Term;
  by: { uid: string; name: string | null } | null;
  historyOf: (contactId: string) => HistoryEntry[];
  onRemove?: (contactId: string) => void;
  moveTargets?: { uid: string; name: string }[];
  onMove?: (contactId: string, targetUid: string) => unknown;
  /** Full-timers already in a shared heading this term. */
  sharedUids?: ReadonlySet<string>;
  /** Show this heading's students and the picked Full-timer's under one heading. */
  onShareHeading?: (uids: string[], targetUid: string) => unknown;
  onSplitHeading?: (uids: string[]) => unknown;
  /** Meeting mode reads the cards; it does not edit, move or remove people. */
  presenting?: boolean;
}) {
  const { t } = useLanguage();
  return (
    <div className="space-y-4">
      {groups.map((group) => {
        const foldKey = `${foldPrefix}:${group.key}`;
        const listId = `${foldPrefix}-group-${group.key || 'nobody'}`;
        const done = group.rows.filter((row) => written(notes[row.id])).length;
        const open = !folded[foldKey];
        return (
          <div key={foldKey} className="rounded-[20px] bg-surface-variant break-inside-avoid" data-testid="semester-group">
            <div className="flex items-center gap-2 rounded-[20px] px-4 py-3">
              <button
                type="button"
                aria-expanded={open}
                aria-controls={listId}
                onClick={() => onToggle(foldKey, open)}
                className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 rounded-[20px] text-left transition-colors hover:bg-on-surface/[0.04]"
              >
                <ChevronRight
                  className={cn('h-4 w-4 shrink-0 text-on-surface-variant transition-transform', open && 'rotate-90')}
                  aria-hidden="true"
                />
                <h3 className="text-base font-semibold text-on-surface">{group.label}</h3>
                <span className="text-sm text-on-surface-variant">
                  {fill(t('semester_review.n_students'), { n: group.rows.length })}
                </span>
                <span className="ml-auto flex items-center gap-2 text-xs text-on-surface-variant">
                  {fill(t('semester_review.n_written'), { n: done, m: group.rows.length })}
                  <span className="h-1.5 w-16 overflow-hidden rounded-full bg-background" aria-hidden>
                    <span
                      className="block h-full rounded-full bg-primary"
                      style={{ width: `${group.rows.length ? Math.round((done / group.rows.length) * 100) : 0}%` }}
                    />
                  </span>
                </span>
              </button>
              {open && !presenting && by && group.uids?.length === 1 && onShareHeading && !sharedUids?.has(group.uids[0]) && (
                <div className="shrink-0 print:hidden">
                  <MenuSelect
                    value=""
                    options={(moveTargets ?? [])
                      .filter((target) => !group.uids!.includes(target.uid) && !sharedUids?.has(target.uid))
                      .map((target) => ({ value: target.uid, label: target.name }))}
                    onChange={(targetUid) => void onShareHeading(group.uids!, targetUid)}
                    ariaLabel={fill(t('semester_review.share_heading_aria', "Show {name}'s students under one heading with another Full-timer"), { name: group.label })}
                    placeholder={t('semester_review.share_heading', 'Share heading with…')}
                    buttonClassName="h-8 w-auto px-2.5 text-xs rounded-full"
                  />
                </div>
              )}
              {open && !presenting && by && onSplitHeading && group.uids?.some((uid) => sharedUids?.has(uid)) && (
                <button
                  type="button"
                  onClick={() => void onSplitHeading(group.uids!)}
                  className="shrink-0 text-[12px] text-on-surface-variant hover:text-on-surface print:hidden"
                >
                  {t('semester_review.split_heading', 'Split heading')}
                </button>
              )}
            </div>
            {open && (
              <ul id={listId} className="space-y-1 px-2 pb-2">
                {group.rows.map((row) => (
                  <StudentCard
                    key={row.id}
                    row={row}
                    note={notes[row.id]}
                    termKey={termKey}
                    term={term}
                    by={by}
                    history={historyOf(row.id)}
                    onRemove={onRemove ? () => onRemove(row.id) : undefined}
                    moveTargets={moveTargets}
                    onMove={onMove ? (targetUid) => onMove(row.id, targetUid) : undefined}
                    presenting={presenting}
                  />
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** A review textarea that grows with its content, so a long note never sits
 *  behind an inner scrollbar. The card, not the field, is what scrolls. */
function AutoGrowTextarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const lastWidthRef = useRef(0);

  const resize = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    // When the pane is hidden (`display: none`), scrollHeight and clientHeight
    // are both 0; leaving height as 'auto' avoids pinning the box at 0px before
    // the pane opens. Only set an explicit height when content overflows the
    // default `rows` box, adding vertical border so `border-box` doesn't clip.
    if (el.scrollHeight > el.clientHeight) {
      el.style.height = `${el.scrollHeight + (el.offsetHeight - el.clientHeight)}px`;
    }
  }, []);

  useLayoutEffect(() => {
    resize();
  }, [props.value, resize]);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const width = el.clientWidth;
      if (width === lastWidthRef.current) return;
      lastWidthRef.current = width;
      if (width > 0) resize();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [resize]);

  return <textarea ref={ref} rows={2} {...props} />;
}

/** A student's notes box bound to its Y.Text: this box's typing goes in as the
 *  smallest change, and a teammate's typing moves this box's caret with the
 *  text around it rather than to the end. */
function LiveTextarea({
  text,
  ...props
}: { text: Y.Text } & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'>) {
  const [value, setValue] = useState(() => text.toString());
  const wrap = useRef<HTMLSpanElement>(null);
  const caret = useRef<[number, number] | null>(null);
  useEffect(() => {
    const observe = (event: Y.YTextEvent, tr: Y.Transaction) => {
      const el = wrap.current?.querySelector('textarea');
      if (!tr.local && el && document.activeElement === el) {
        caret.current = [mapIndex(event.delta, el.selectionStart), mapIndex(event.delta, el.selectionEnd)];
      }
      setValue(text.toString());
    };
    setValue(text.toString());
    text.observe(observe);
    return () => text.unobserve(observe);
  }, [text]);
  useLayoutEffect(() => {
    const el = wrap.current?.querySelector('textarea');
    if (caret.current && el) el.setSelectionRange(caret.current[0], caret.current[1]);
    caret.current = null;
  }, [value]);
  return (
    <span ref={wrap} className="contents">
      <AutoGrowTextarea {...props} value={value} onChange={(e) => applyTextEdit(text, value, e.target.value)} />
    </span>
  );
}

function StudentCard({
  row,
  note,
  termKey,
  term,
  by,
  history,
  onRemove,
  moveTargets,
  onMove,
  presenting = false,
}: {
  row: StudentRow;
  note: ReviewNote | undefined;
  termKey: string;
  term: Term;
  by: { uid: string; name: string | null } | null;
  history: HistoryEntry[];
  /** A young person's list is read from `year`: no moving or removing (#2146). */
  onRemove?: () => void;
  moveTargets?: { uid: string; name: string }[];
  onMove?: MoveHandler;
  /** Meeting mode reads the card; its notes are text, not boxes (#2176). */
  presenting?: boolean;
}) {
  const { t, language } = useLanguage();
  // An unsaved edit; null shows the saved note, so a teammate's save comes in
  // live unless this person is mid-edit.
  const [draft, setDraft] = useState<ReviewNote | null>(null);
  const [state, setState] = useState<SaveState>('idle');
  const [moveState, setMoveState] = useState<'idle' | 'moving' | 'failed'>('idle');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const shown: ReviewNote = draft ?? emptyNote(note);
  const draftRef = useRef(draft);
  const noteRef = useRef(note);
  useEffect(() => {
    draftRef.current = draft;
    noteRef.current = note;
  });

  // Live co-editing: the card joins its live doc the first time someone puts
  // the cursor in one of its boxes, so a page of students opens nothing until
  // it is written in. From then on the boxes are the live text, saved back to
  // the stored note a moment after each change.
  const [liveOn, setLiveOn] = useState(false);
  const live = useLiveReviewDoc({
    rtdb,
    docId: liveOn && by && !presenting ? reviewLiveDocId(termKey, 'note', row.id) : null,
    seed: (doc) => writeLiveNote(doc, emptyNote(noteRef.current)),
    reseed: (doc) => writeLiveNote(doc, emptyNote(noteRef.current)),
    storedEmpty: !written(note) && !note?.teamNotes?.trim(),
    me: by,
  });
  const liveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveLive = async (): SaveResult => {
    if (liveTimer.current) {
      clearTimeout(liveTimer.current);
      liveTimer.current = null;
    }
    const doc = live.doc;
    if (!doc || !by) return false;
    const next = readLiveNote(doc);
    if (sameNote(next, emptyNote(noteRef.current))) return true;
    setState('saving');
    try {
      await trackSave(saveReviewNote(db, termKey, row.id, next, by));
      setState('saved');
      return true;
    } catch {
      setState('failed');
      return false;
    }
  };
  const saveLiveRef = useRef(saveLive);
  useEffect(() => {
    saveLiveRef.current = saveLive;
  });
  const scheduleLive = useCallback(() => {
    if (liveTimer.current) clearTimeout(liveTimer.current);
    liveTimer.current = setTimeout(() => void saveLiveRef.current(), 1200);
  }, []);
  useEffect(() => {
    const doc = live.doc;
    if (!doc) return;
    // Typing done while the card connected goes into the live text, as the
    // change it made to what the box showed.
    const pending = draftRef.current;
    if (pending) {
      const base = emptyNote(noteRef.current);
      doc.transact(() => {
        for (const key of NOTE_FIELDS) applyTextEdit(doc.getText(key), base[key] ?? '', pending[key] ?? '');
      });
      setDraft(null);
    }
    // Every client with the card open saves the same merged text.
    doc.on('update', scheduleLive);
    return () => {
      doc.off('update', scheduleLive);
      if (liveTimer.current) void saveLiveRef.current();
    };
  }, [live.doc, scheduleLive]);
  // The stored note fell behind the live text (an older copy of the app saved):
  // put it right.
  useEffect(() => {
    if (live.doc && !sameNote(readLiveNote(live.doc), emptyNote(note))) scheduleLive();
  }, [live.doc, note, scheduleLive]);

  const save = async (): SaveResult => {
    if (live.doc) return saveLive();
    // While the card connects, its typing waits to go into the live text.
    if (live.state === 'connecting') return false;
    if (!draft) return true;
    if (!by) return false;
    setState('saving');
    try {
      await trackSave(saveReviewNote(db, termKey, row.id, draft, by));
      setDraft(null);
      setState('saved');
      return true;
    } catch {
      setState('failed');
      return false;
    }
  };

  // The live doc couldn't be reached: typing kept while it tried saves the old way.
  const saveRef = useRef<() => SaveResult>(async () => true);
  useEffect(() => {
    if (live.state === 'single' && liveOn && draftRef.current) void saveRef.current();
  }, [live.state, liveOn]);

  useEffect(() => {
    saveRef.current = save;
  });
  // A reload (the app picking up a release) or closing the tab sends the
  // card's unsaved typing first, instead of dropping it.
  useEffect(
    () =>
      registerPendingSave({
        pending: () => draftRef.current !== null || liveTimer.current !== null,
        flush: () => saveRef.current(),
      }),
    [],
  );

  const moveTo = async (targetUid: string) => {
    const move = onMove;
    if (!move) return;
    setMoveState('moving');
    if (!(await save())) {
      setMoveState('failed');
      return;
    }
    try {
      await move(targetUid);
      setMoveState('idle');
    } catch {
      setMoveState('failed');
    }
  };

  const facts: string[] = [];
  facts.push(fill(t('semester_review.n_contacts_term'), { n: row.contacts }));
  facts.push(
    row.lastContact
      ? fill(t('semester_review.last_contact'), { date: shortDate(row.lastContact, language) })
      : t('semester_review.no_contact'),
  );
  for (const bs of row.bibleStudy) {
    facts.push(
      fill(t('semester_review.bs_count'), { day: weekdayShort(bs.weekday, language), n: bs.attended, m: bs.of }),
    );
  }

  const boxClass =
    'mt-1 w-full rounded-[10px] border border-outline-variant bg-background px-3 py-2 text-base text-on-surface resize-none overflow-hidden print:border-0 print:p-0';
  const field = (key: (typeof NOTE_FIELDS)[number], label: string, placeholder: string) => (
    <label className="block">
      <span className="text-xs font-medium text-on-surface-variant">{label}</span>
      {live.doc ? (
        <LiveTextarea
          text={live.doc.getText(key)}
          maxLength={NOTE_MAX}
          rows={2}
          placeholder={placeholder}
          onBlur={() => void saveLive()}
          className={boxClass}
        />
      ) : (
        <AutoGrowTextarea
          value={shown[key] ?? ''}
          maxLength={NOTE_MAX}
          rows={2}
          placeholder={placeholder}
          onFocus={() => {
            if (by && rtdb) setLiveOn(true);
          }}
          onChange={(e) => {
            setDraft({ ...shown, [key]: e.target.value });
            setState('idle');
          }}
          onBlur={save}
          className={boxClass}
        />
      )}
    </label>
  );

  // Meeting mode reads what the team wrote; an empty field is no line at all.
  const readField = (key: keyof ReviewNote, label: string) => {
    const value = (shown[key] ?? '').trim();
    if (!value) return null;
    return (
      <p className="whitespace-pre-line">
        <span className="text-xs font-medium text-on-surface-variant">{label}: </span>
        <span className="text-on-surface">{value}</span>
      </p>
    );
  };

  return (
    <li className="rounded-[20px] border border-outline-variant bg-background p-4 my-1 break-inside-avoid" data-testid="semester-student">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Link to={`/people/${row.id}`} className="text-[15px] font-semibold text-on-surface hover:underline">
          {row.name}
        </Link>
        {row.stage && (
          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-surface-variant text-on-surface">{row.stage}</span>
        )}
        {row.steady && (
          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-primary text-on-primary">
            {t('semester_review.steady')}
          </span>
        )}
        {row.quietDays !== null && (
          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full border border-outline-variant text-on-surface-variant">
            {fill(t('semester_review.quiet_days'), { n: row.quietDays })}
          </span>
        )}
        {row.addedByHand && (
          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full border border-outline-variant text-on-surface-variant">
            {t('semester_review.added_by_hand')}
          </span>
        )}
        {(onRemove || onMove) && !presenting && (
          <div className="ml-auto flex items-center gap-2 print:hidden">
            {onMove && (
              <MenuSelect
                value=""
                options={(moveTargets ?? []).map((target) => ({ value: target.uid, label: target.name }))}
                onChange={(targetUid) => void moveTo(targetUid)}
                ariaLabel={fill(t('semester_review.move_aria'), { name: row.name })}
                placeholder={t('semester_review.move_to')}
                disabled={!by || !moveTargets?.length || moveState === 'moving'}
                buttonClassName="h-8 w-auto px-2.5 text-xs rounded-full"
              />
            )}
            {onRemove && (
              <button
                type="button"
                aria-expanded={confirmRemove}
                onClick={() => setConfirmRemove(true)}
                className="inline-flex items-center gap-1 text-[12px] text-on-surface-variant hover:text-on-surface"
              >
                <X className="w-3.5 h-3.5" />
                {t('semester_review.remove')}
              </button>
            )}
          </div>
        )}
      </div>
      <p className="text-[13px] text-on-surface-variant mt-1">{facts.join(' · ')}</p>
      {confirmRemove && !presenting && (
        <div
          className="mt-2 flex flex-wrap items-center gap-2 rounded-[12px] bg-surface-variant px-3 py-2 print:hidden"
          role="alertdialog"
          aria-label={t('semester_review.remove')}
        >
          <p className="text-[13px] text-on-surface min-w-[180px] flex-1">
            {fill(t('semester_review.remove_confirm'), { name: row.name })}
          </p>
          <button
            type="button"
            onClick={() => setConfirmRemove(false)}
            className="h-7 rounded-full px-3 text-xs font-medium text-on-surface-variant hover:bg-on-surface/[0.08]"
          >
            {t('semester_review.cancel')}
          </button>
          <button
            type="button"
            onClick={() => {
              setConfirmRemove(false);
              onRemove();
            }}
            className="h-7 rounded-full bg-primary px-3 text-xs font-medium text-on-primary hover:opacity-90"
          >
            {t('semester_review.remove_yes')}
          </button>
        </div>
      )}
      {moveState !== 'idle' && (
        <p className={cn('text-[11px] mt-1 print:hidden', moveState === 'failed' ? 'text-error' : 'text-on-surface-variant')} role="status">
          {moveState === 'moving'
            ? t('semester_review.moving')
            : t('semester_review.move_failed')}
        </p>
      )}

      <div className="mt-3 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]">
        <div>
          {presenting ? (
            <div className="space-y-1.5">
              {readField('howItWent', t('semester_review.how_it_went'))}
              {readField('burden', t('semester_review.burden'))}
              {readField('notes', t('semester_review.notes'))}
              {readField('teamNotes', t('semester_review.team_notes'))}
            </div>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                {field('howItWent', t('semester_review.how_it_went'), t('semester_review.how_it_went_placeholder'))}
                {field('burden', t('semester_review.burden'), t('semester_review.burden_placeholder'))}
              </div>
              <div className="mt-3">
                {field('notes', t('semester_review.notes'), t('semester_review.notes_placeholder'))}
              </div>
              <div className="mt-3">
                {field('teamNotes', t('semester_review.team_notes'), t('semester_review.team_notes_placeholder'))}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                <p
                  className={cn('text-[11px] print:hidden', state === 'failed' ? 'text-error' : 'text-on-surface-variant')}
                  role="status"
                >
                  {state === 'saving'
                    ? t('semester_review.saving')
                    : state === 'saved'
                      ? t('semester_review.saved')
                      : state === 'failed'
                        ? t('semester_review.save_failed')
                        : live.doc
                          ? t('semester_review.saved_live')
                          : t('semester_review.saved_on_blur')}
                </p>
                <LiveBadge state={live.state} awareness={live.awareness} meUid={by?.uid} testId={`semester-note-live-${row.id}`} />
              </div>
            </>
          )}
        </div>
        <StudentHistory history={history} term={term} />
      </div>
    </li>
  );
}

/** Every earlier term's burden and how it went, newest first, gathered from
 *  the app's own notes and the team's review pages on the Board. */
function StudentHistory({ history, term }: { history: HistoryEntry[]; term: Term }) {
  const { t } = useLanguage();
  return (
    <div className="rounded-[14px] bg-surface-variant p-3 text-[13px]" data-testid="semester-history">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-semibold text-on-surface">{t('semester_review.history_title')}</span>
        <span className="text-[11px] text-on-surface-variant">{t('semester_review.history_sub')}</span>
      </div>
      {history.length === 0 ? (
        <p className="mt-2 text-on-surface-variant">
          {fill(t('semester_review.history_none'), { term: termLabel(previousTerm(term)) })}
        </p>
      ) : (
        <ol className="mt-2 space-y-3">
          {history.map((entry) => (
            <li key={`${entry.termKey}-${entry.source}`} className="grid grid-cols-[12px_minmax(0,1fr)] gap-x-2">
              <span className="mt-1 w-2.5 h-2.5 rounded-full border-2 border-on-surface-variant" aria-hidden />
              <div className="min-w-0">
                <div className="text-xs">
                  <span className="font-semibold text-on-surface">{termLabel(entry.term)}</span>
                  <span className="text-on-surface-variant">
                    {' · '}
                    {entry.source === 'board' && entry.pageId ? (
                      <Link to={boardDocHref(entry.pageId)} className="underline">
                        {fill(t('semester_review.history_from_board'), { title: entry.pageTitle ?? '' })}
                      </Link>
                    ) : (
                      t('semester_review.history_from_app')
                    )}
                  </span>
                </div>
                {entry.howItWent && (
                  <p className="whitespace-pre-line text-on-surface-variant mt-0.5">{entry.howItWent}</p>
                )}
                {entry.burden && (
                  <p className="whitespace-pre-line text-on-surface mt-0.5">
                    <span className="font-medium">{t('semester_review.burden')}: </span>
                    {entry.burden}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function AddStudent({
  contacts,
  listed,
  onAdd,
  onClose,
  testId = 'semester-add-student',
}: {
  contacts: { id: string; name: string; stage?: string }[];
  listed: ReadonlySet<string>;
  onAdd: (contactId: string) => void;
  onClose: () => void;
  testId?: string;
}) {
  const { t } = useLanguage();
  const [query, setQuery] = useState('');
  const wanted = normalizeName(query);
  const matches = wanted
    ? contacts
        .filter((c) => !listed.has(c.id) && normalizeName(c.name ?? '').includes(wanted))
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, 8)
    : [];

  return (
    <div className="mb-4 rounded-[20px] bg-background p-4 print:hidden" data-testid={testId}>
      <div className="flex items-center gap-2">
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('semester_review.add_student_search')}
          aria-label={t('semester_review.add_student_search')}
          className="flex-1 h-10 rounded-[10px] border border-outline-variant bg-background px-3 text-sm text-on-surface"
        />
        <button
          type="button"
          onClick={onClose}
          className="h-10 px-3 rounded-[10px] text-sm text-on-surface-variant hover:bg-on-surface/[0.08]"
        >
          {t('semester_review.cancel')}
        </button>
      </div>
      {wanted && matches.length === 0 && (
        <p className="text-sm text-on-surface-variant mt-2">{t('semester_review.add_student_none')}</p>
      )}
      {matches.length > 0 && (
        <ul className="mt-2 divide-y divide-outline-variant">
          {matches.map((person) => (
            <li key={person.id} className="flex items-center justify-between gap-2 py-1.5">
              <span className="min-w-0">
                <span className="block text-sm text-on-surface truncate">{person.name}</span>
                {person.stage && <span className="block text-xs text-on-surface-variant">{person.stage}</span>}
              </span>
              <button
                type="button"
                onClick={() => {
                  onAdd(person.id);
                  setQuery('');
                }}
                className="h-8 px-3 rounded-[10px] bg-primary text-on-primary text-[13px] font-medium hover:opacity-90"
              >
                {t('semester_review.add')}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-on-surface-variant mt-2">{t('semester_review.add_student_hint')}</p>
    </div>
  );
}

function PeopleAside({
  title,
  sub,
  people,
  action,
  onAction,
  presenting = false,
}: {
  title: string;
  sub?: string;
  people: { id: string; name: string }[];
  action: string;
  onAction: (contactId: string) => void;
  /** Meeting mode reads the names; it does not put people back or add them. */
  presenting?: boolean;
}) {
  const { t } = useLanguage();
  return (
    <div className="rounded-[20px] bg-background p-4" data-testid="semester-aside">
      <h3 className="text-sm font-semibold text-on-surface">{title}</h3>
      {sub && <p className="text-xs text-on-surface-variant mt-1">{sub}</p>}
      {people.length === 0 ? (
        <p className="text-sm text-on-surface-variant mt-2">{t('semester_review.detail_none')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-outline-variant">
          {people.map((person) => (
            <li key={person.id} className="flex items-center justify-between gap-2 py-1.5">
              <Link to={`/people/${person.id}`} className="text-sm text-on-surface hover:underline">
                {person.name}
              </Link>
              {!presenting && (
                <button
                  type="button"
                  onClick={() => onAction(person.id)}
                  className="h-8 px-3 rounded-[10px] border border-outline-variant text-[13px] font-medium text-on-surface hover:bg-surface-variant"
                >
                  {action}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
