import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Link } from 'react-router-dom';
import { getDocs } from 'firebase/firestore';
import { ChevronRight, Plus, Printer, Snowflake, X } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useAuth } from '../components/AuthProvider';
import { useLanguage } from '../components/LanguageProvider';
import PageContainer from '../components/layout/PageContainer';
import { DataLoadError } from '../components/ui/DataLoadError';
import { useTeamUsers } from '../lib/announcements';
import { boardDocHref, todayISO, type BoardDoc } from '../lib/board';
import { boardDocsQuery } from '../lib/data/board';
import { cn } from '../lib/utils';
import {
  buildSemesterReview,
  previousTerm,
  recentTerms,
  reviewMarkdown,
  semesterStats,
  termId,
  termLabel,
  termTag,
  type ReviewNote,
  type ReviewStats,
  type SemesterReview as Review,
  type StatKey,
  type StudentRow,
  type Term,
  type WeekLoad,
} from '../lib/semesterReview';
import {
  freezeReviewToBoard,
  loadReviewData,
  saveReviewList,
  saveReviewNote,
  subscribeReviewList,
  subscribeReviewNotes,
  type ReviewData,
  type ReviewList,
} from '../lib/data/semesterReview';
import {
  normalizeName,
  pastReviewNotes,
  studentHistory,
  type BoardReviewNote,
  type HistoryEntry,
} from '../lib/semesterReviewSources';
import ReviewDetail, { KIND_KEY, type DetailPerson, type ReviewDetailContent } from '../components/semesterReview/ReviewDetail';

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
// itself. Every part starts folded so the page opens short; Open all unfolds
// it, and printing prints all of it.
//
// The doc's other sections (Coordination, Campus, Trainees, Church life,
// Community saints, Misc, the Report) are written on Coordination notes, and
// trainee numbers are on People → Trainees by step.

/** How many terms back a student's history reaches. */
const HISTORY_TERMS = 4;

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

const written = (note: ReviewNote | undefined) => !!(note?.burden?.trim() || note?.howItWent?.trim());

type FoldKey = 'numbers' | 'students' | 'aside';

export default function SemesterReview() {
  const { user, effectiveUserName } = useAuth();
  const { t, language } = useLanguage();
  const today = todayISO();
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
  const [boardPages, setBoardPages] = useState<BoardDoc[]>([]);
  // Everything starts folded; a group or a student opens on its own.
  const [open, setOpen] = useState<Record<FoldKey, boolean>>({ numbers: false, students: false, aside: false });
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [openStudents, setOpenStudents] = useState<Record<string, boolean>>({});
  const [adding, setAdding] = useState(false);
  const [printing, setPrinting] = useState(false);
  const sectionRefs = useRef<Partial<Record<FoldKey, HTMLElement | null>>>({});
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

  // Printing prints everything, folded or not.
  useEffect(() => {
    const before = () => setPrinting(true);
    const after = () => setPrinting(false);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);
  const print = () => {
    flushSync(() => setPrinting(true));
    window.print();
    setPrinting(false);
  };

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
        () => setListFor({ termId: id, list: { added: [], removed: [] } }),
      ),
    [id],
  );
  const list = useMemo(
    () => (listFor?.termId === id ? listFor.list : { added: [], removed: [] }),
    [listFor, id],
  );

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
  const trainees = useMemo(
    () => users.filter((u) => u.role === 'manager' && u.approved !== false).length,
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
    });
  const removeStudent = (contactId: string) =>
    changeList({
      added: list.added.filter((x) => x !== contactId),
      removed: [...list.removed.filter((x) => x !== contactId), contactId],
    });
  const putBack = (contactId: string) =>
    changeList({ added: list.added, removed: list.removed.filter((x) => x !== contactId) });

  const listedIds = useMemo(
    () => new Set(review?.groups.flatMap((g) => g.rows.map((r) => r.id)) ?? []),
    [review],
  );

  const freeze = async () => {
    if (!review || !user) return;
    setFreezeState('working');
    try {
      const md = reviewMarkdown(review, notes, (key) => t(key));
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
  const isOpen = (key: FoldKey) => printing || open[key];
  const toggle = (key: FoldKey) => setOpen((o) => ({ ...o, [key]: !o[key] }));
  const anyOpen = open.numbers || open.students || open.aside || Object.values(openGroups).some(Boolean);
  const toggleAll = () => {
    if (anyOpen) {
      setOpen({ numbers: false, students: false, aside: false });
      setOpenGroups({});
      return;
    }
    setOpen({ numbers: true, students: true, aside: true });
    setOpenGroups(Object.fromEntries((review?.groups ?? []).map((g) => [g.label ?? '', true])));
  };
  const jump = (key: FoldKey) => {
    setOpen((o) => ({ ...o, [key]: true }));
    requestAnimationFrame(() => sectionRefs.current[key]?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }));
  };

  const studentCount = review ? review.groups.reduce((n, g) => n + g.rows.length, 0) : 0;
  const writtenCount = review
    ? review.groups.reduce((n, g) => n + g.rows.filter((r) => written(notes[r.id])).length, 0)
    : 0;
  const asideCount = review ? review.removed.length + review.servedByOthers.length : 0;

  return (
    <PageContainer>
      <header className="flex flex-wrap items-end justify-between gap-4 mb-6">
        <div>
          <h1 className="font-serif page-title text-on-surface">{t('semester_review.title')}</h1>
          <p className="text-base text-on-surface-variant leading-relaxed mt-2 max-w-2xl">{t('semester_review.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <button
            type="button"
            onClick={print}
            className="h-11 px-4 rounded-[14px] border border-outline-variant text-sm font-medium text-on-surface hover:bg-surface-variant transition-colors inline-flex items-center gap-2"
          >
            <Printer className="w-4 h-4" />
            {t('semester_review.print')}
          </button>
          <button
            type="button"
            disabled={!review}
            onClick={() => setFreezeState('confirm')}
            className="h-11 px-[22px] rounded-[14px] bg-primary text-on-primary text-sm font-medium hover:opacity-90 disabled:opacity-40 transition-opacity inline-flex items-center gap-2"
          >
            <Snowflake className="w-4 h-4" />
            {t('semester_review.freeze')}
          </button>
        </div>
      </header>

      <div className="flex flex-wrap gap-2 mb-6 print:hidden" role="group" aria-label={t('semester_review.semester')}>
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
                setOpenStudents({});
              }}
              className={cn(
                'h-9 px-4 rounded-full text-sm font-medium border transition-colors',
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

      {freezeState === 'confirm' && (
        <div className="mb-6 rounded-[14px] bg-surface-variant p-4 flex flex-wrap items-center gap-3 print:hidden" role="alertdialog" aria-label={t('semester_review.freeze')}>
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
        <p className="mb-6 text-sm text-on-surface-variant print:hidden">{t('semester_review.freezing')}</p>
      )}
      {typeof freezeState === 'object' && (
        <p className="mb-6 text-sm text-on-surface print:hidden" role="status">
          {t('semester_review.frozen')}{' '}
          <Link to={boardDocHref(freezeState.docId)} className="underline font-medium">
            {t('semester_review.open_page')}
          </Link>
        </p>
      )}

      {loadFailed && <DataLoadError label={t('semester_review.load_label')} onRetry={retry} />}
      {!loadFailed && !review && (
        <div className="text-center py-16 text-on-surface-variant">{t('semester_review.loading')}</div>
      )}

      {review && before && (
        <>
          <nav
            className="flex flex-wrap items-center gap-2 mb-4 print:hidden"
            aria-label={t('semester_review.jump_to')}
            data-testid="semester-jump"
          >
            <span className="text-xs font-medium text-on-surface-variant mr-1">{t('semester_review.jump_to')}</span>
            {(
              [
                ['numbers', t('semester_review.numbers')],
                ['students', `${t('semester_review.students')} · ${studentCount}`],
                ['aside', `${t('semester_review.not_on_list')} · ${asideCount}`],
              ] as [FoldKey, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => jump(key)}
                className="h-8 px-3 rounded-full text-[13px] font-medium border border-outline-variant text-on-surface hover:bg-surface-variant transition-colors"
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              onClick={toggleAll}
              className="ml-auto h-8 px-3 rounded-[10px] text-[13px] font-medium text-on-surface hover:bg-surface-variant transition-colors"
            >
              {anyOpen ? t('semester_review.fold_all') : t('semester_review.open_all')}
            </button>
          </nav>

          <div className="space-y-3">
            <Fold
              id="numbers"
              refFn={(el) => (sectionRefs.current.numbers = el)}
              title={t('semester_review.numbers_title')}
              summary={[
                `${review.stats.reached} ${t('semester_review.stat_reached').toLowerCase()}`,
                `${review.stats.followedUp} ${t('semester_review.stat_followed_up').toLowerCase()}`,
                `${review.stats.steady} ${t('semester_review.stat_steady').toLowerCase()}`,
                `${review.stats.quiet} ${t('semester_review.quiet_short')}`,
                `${review.stats.meetsInPerson} ${t('semester_review.in_person_short')}`,
              ].join(' · ')}
              open={isOpen('numbers')}
              onToggle={() => toggle('numbers')}
            >
              <StatCards review={review} before={before} term={term} onShow={showDetail} describe={describePeople} />
              <p className="text-sm text-on-surface-variant mb-6" data-testid="semester-report">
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
              <div className="grid gap-4 lg:grid-cols-3">
                <StepsChart review={review} term={term} onShow={showDetail} />
                <WeeklyChart review={review} onShow={showDetail} />
                <BibleStudyChart review={review} onShow={showDetail} />
              </div>
            </Fold>

            <Fold
              id="students"
              refFn={(el) => (sectionRefs.current.students = el)}
              title={t('semester_review.students')}
              summary={fill(t('semester_review.students_summary'), { n: studentCount, written: writtenCount })}
              open={isOpen('students')}
              onToggle={() => toggle('students')}
              action={
                <button
                  type="button"
                  onClick={() => {
                    setAdding(true);
                    setOpen((o) => ({ ...o, students: true }));
                  }}
                  className="h-9 px-4 rounded-[14px] bg-primary text-on-primary text-sm font-medium hover:opacity-90 inline-flex items-center gap-1.5 print:hidden"
                >
                  <Plus className="w-4 h-4" />
                  {t('semester_review.add_student')}
                </button>
              }
            >
              {adding && (
                <AddStudent
                  contacts={data?.contacts ?? []}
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
              {review.groups.length === 0 && (
                <p className="text-sm text-on-surface-variant">{t('semester_review.no_students')}</p>
              )}
              <div className="space-y-3">
                {review.groups.map((group) => {
                  const key = group.label ?? '';
                  const label = group.label ?? t('semester_review.nobody_yet');
                  const done = group.rows.filter((r) => written(notes[r.id])).length;
                  const groupOpen = printing || !!openGroups[key];
                  return (
                    <div key={key || 'nobody'} className="rounded-[20px] bg-background break-inside-avoid" data-testid="semester-group">
                      <button
                        type="button"
                        aria-expanded={groupOpen}
                        onClick={() => setOpenGroups((g) => ({ ...g, [key]: !g[key] }))}
                        className="w-full flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left rounded-[20px] hover:bg-on-surface/[0.04] transition-colors"
                      >
                        <ChevronRight className={cn('w-4 h-4 text-on-surface-variant transition-transform', groupOpen && 'rotate-90')} />
                        <h3 className="text-base font-semibold text-on-surface">{label}</h3>
                        <span className="text-sm text-on-surface-variant">
                          {fill(t('semester_review.n_students'), { n: group.rows.length })}
                        </span>
                        <span className="ml-auto flex items-center gap-2 text-xs text-on-surface-variant">
                          {fill(t('semester_review.n_written'), { n: done, m: group.rows.length })}
                          <span className="w-16 h-1.5 rounded-full bg-surface-variant overflow-hidden" aria-hidden>
                            <span
                              className="block h-full rounded-full bg-primary"
                              style={{ width: `${group.rows.length ? Math.round((done / group.rows.length) * 100) : 0}%` }}
                            />
                          </span>
                        </span>
                      </button>
                      {groupOpen && (
                        <ul className="px-2 pb-2 space-y-1">
                          {group.rows.map((row) => {
                            const studentOpen = printing || !!openStudents[row.id];
                            const history = historyOf(row.id);
                            return studentOpen ? (
                              <StudentCard
                                key={row.id}
                                row={row}
                                note={notes[row.id]}
                                termKey={id}
                                term={term}
                                by={by}
                                history={history}
                                onRemove={() => removeStudent(row.id)}
                                onFold={() => setOpenStudents((s) => ({ ...s, [row.id]: false }))}
                              />
                            ) : (
                              <StudentLine
                                key={row.id}
                                row={row}
                                note={notes[row.id]}
                                history={history}
                                onOpen={() => setOpenStudents((s) => ({ ...s, [row.id]: true }))}
                              />
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            </Fold>

            <Fold
              id="aside"
              refFn={(el) => (sectionRefs.current.aside = el)}
              title={t('semester_review.not_on_list')}
              summary={fill(t('semester_review.not_on_list_summary'), {
                removed: review.removed.length,
                others: review.servedByOthers.length,
              })}
              open={isOpen('aside')}
              onToggle={() => toggle('aside')}
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <PeopleAside
                  title={fill(t('semester_review.removed_title'), { n: review.removed.length })}
                  people={review.removed}
                  action={t('semester_review.put_back')}
                  onAction={putBack}
                />
                <PeopleAside
                  title={fill(t('semester_review.others_title'), { n: review.servedByOthers.length })}
                  sub={t('semester_review.others_sub')}
                  people={review.servedByOthers}
                  action={t('semester_review.add')}
                  onAction={addStudent}
                />
              </div>
            </Fold>
          </div>

          <p className="mt-6 text-sm text-on-surface-variant print:hidden" data-testid="semester-moved-note">
            {t('semester_review.moved_note_before')}{' '}
            <Link to="/coordination" className="underline font-medium text-on-surface">
              {t('semester_review.moved_note_coordination')}
            </Link>
            {t('semester_review.moved_note_middle')}{' '}
            <Link to="/directory/trainees" className="underline font-medium text-on-surface">
              {t('semester_review.moved_note_trainees')}
            </Link>
            .
          </p>
        </>
      )}
      <ReviewDetail detail={detail} onClose={() => setDetail(null)} />
    </PageContainer>
  );
}

function Fold({
  id,
  refFn,
  title,
  summary,
  open,
  onToggle,
  action,
  children,
}: {
  id: string;
  refFn: (el: HTMLElement | null) => void;
  title: string;
  summary: string;
  open: boolean;
  onToggle: () => void;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const bodyId = `semester-fold-${id}`;
  return (
    <section ref={refFn} className="rounded-3xl bg-surface-variant scroll-mt-4" data-testid={`semester-fold-${id}`}>
      <div className="flex flex-wrap items-center gap-3 pr-4">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
          className="flex-1 min-w-0 flex items-center gap-3 px-5 py-4 text-left rounded-3xl hover:bg-on-surface/[0.04] transition-colors"
        >
          <ChevronRight className={cn('w-5 h-5 text-on-surface-variant transition-transform shrink-0', open && 'rotate-90')} />
          <span className="min-w-0">
            <span className="block text-lg font-semibold text-on-surface">{title}</span>
            <span className="block text-sm text-on-surface-variant truncate">{summary}</span>
          </span>
        </button>
        {action}
      </div>
      {open && (
        <div id={bodyId} className="px-4 sm:px-5 pb-5">
          {children}
        </div>
      )}
    </section>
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
    { key: 'quiet', label: t('semester_review.stat_quiet'), sub: t('semester_review.stat_quiet_sub'), of: stats.reached },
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

const emptyNote = (note: ReviewNote | undefined): ReviewNote => ({
  burden: note?.burden ?? '',
  howItWent: note?.howItWent ?? '',
  teamNotes: note?.teamNotes ?? '',
});

/** A student folded to one line: their step, contacts, last contact and the
 *  newest thing written about them before. Tapping it opens the full card. */
function StudentLine({
  row,
  note,
  history,
  onOpen,
}: {
  row: StudentRow;
  note: ReviewNote | undefined;
  history: HistoryEntry[];
  onOpen: () => void;
}) {
  const { t, language } = useLanguage();
  const latest = history[0];
  const latestText = latest ? (latest.burden || latest.howItWent).split('\n')[0].replace(/^-\s*/, '') : '';
  return (
    <li data-testid="semester-student-line">
      <button
        type="button"
        onClick={onOpen}
        aria-expanded={false}
        className="w-full grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,12rem)_minmax(0,9rem)_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-3 py-2 rounded-[14px] text-left hover:bg-surface-variant transition-colors"
      >
        <span className="text-sm font-medium text-on-surface truncate">{row.name}</span>
        <span className="hidden sm:block text-xs text-on-surface-variant truncate">{row.stage || t('semester_review.no_step')}</span>
        <span className="col-span-2 sm:col-span-1 text-xs text-on-surface-variant truncate order-last sm:order-none">
          {latest
            ? `${termShort(latest.term)}: ${latestText}`
            : t('semester_review.history_none_short')}
        </span>
        <span className="flex items-center gap-2 text-xs text-on-surface-variant tabular-nums">
          {fill(t('semester_review.n_contacts'), { n: row.contacts })}
          {row.lastContact && <span className="hidden md:inline">· {shortDate(row.lastContact, language)}</span>}
          <span
            className={cn('w-2 h-2 rounded-full', written(note) ? 'bg-primary' : 'border border-outline-variant')}
            title={written(note) ? t('semester_review.written') : t('semester_review.not_written')}
            aria-label={written(note) ? t('semester_review.written') : t('semester_review.not_written')}
          />
        </span>
      </button>
    </li>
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
  onFold,
}: {
  row: StudentRow;
  note: ReviewNote | undefined;
  termKey: string;
  term: Term;
  by: { uid: string; name: string | null } | null;
  history: HistoryEntry[];
  onRemove: () => void;
  onFold: () => void;
}) {
  const { t, language } = useLanguage();
  // An unsaved edit; null shows the saved note, so a teammate's save comes in
  // live unless this person is mid-edit.
  const [draft, setDraft] = useState<ReviewNote | null>(null);
  const [state, setState] = useState<SaveState>('idle');
  const shown: ReviewNote = draft ?? emptyNote(note);

  const save = async () => {
    if (!draft || !by) return;
    setState('saving');
    try {
      await saveReviewNote(db, termKey, row.id, draft, by);
      setDraft(null);
      setState('saved');
    } catch {
      setState('failed');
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

  const field = (key: keyof ReviewNote, label: string, placeholder: string) => (
    <label className="block">
      <span className="text-xs font-medium text-on-surface-variant">{label}</span>
      <textarea
        value={shown[key] ?? ''}
        maxLength={4000}
        rows={2}
        placeholder={placeholder}
        onChange={(e) => {
          setDraft({ ...shown, [key]: e.target.value });
          setState('idle');
        }}
        onBlur={save}
        className="mt-1 w-full rounded-[10px] border border-outline-variant bg-background px-3 py-2 text-sm text-on-surface resize-y print:border-0 print:p-0"
      />
    </label>
  );

  return (
    <li className="rounded-[20px] border border-outline-variant bg-background p-4 my-1 break-inside-avoid" data-testid="semester-student">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <button
          type="button"
          onClick={onFold}
          aria-expanded
          aria-label={fill(t('semester_review.fold_student'), { name: row.name })}
          className="p-1 -ml-1 rounded-full text-on-surface-variant hover:bg-surface-variant print:hidden"
        >
          <ChevronRight className="w-4 h-4 rotate-90" />
        </button>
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
        <button
          type="button"
          onClick={onRemove}
          className="ml-auto inline-flex items-center gap-1 text-[12px] text-on-surface-variant hover:text-on-surface print:hidden"
        >
          <X className="w-3.5 h-3.5" />
          {t('semester_review.remove')}
        </button>
      </div>
      <p className="text-[13px] text-on-surface-variant mt-1">{facts.join(' · ')}</p>

      <div className="mt-3 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]">
        <div>
          <div className="grid gap-3 sm:grid-cols-2">
            {field('howItWent', t('semester_review.how_it_went'), t('semester_review.how_it_went_placeholder'))}
            {field('burden', t('semester_review.burden'), t('semester_review.burden_placeholder'))}
          </div>
          <div className="mt-3">
            {field('teamNotes', t('semester_review.team_notes'), t('semester_review.team_notes_placeholder'))}
          </div>
          <p
            className={cn('text-[11px] mt-1 print:hidden', state === 'failed' ? 'text-error' : 'text-on-surface-variant')}
            role="status"
          >
            {state === 'saving'
              ? t('semester_review.saving')
              : state === 'saved'
                ? t('semester_review.saved')
                : state === 'failed'
                  ? t('semester_review.save_failed')
                  : t('semester_review.saved_on_blur')}
          </p>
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
            <li key={entry.termKey} className="grid grid-cols-[12px_minmax(0,1fr)] gap-x-2">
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
                {entry.burden && (
                  <p className="whitespace-pre-line text-on-surface mt-0.5">
                    <span className="font-medium">{t('semester_review.burden')}: </span>
                    {entry.burden}
                  </p>
                )}
                {entry.howItWent && (
                  <p className="whitespace-pre-line text-on-surface-variant mt-0.5">{entry.howItWent}</p>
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
}: {
  contacts: { id: string; name: string; stage?: string }[];
  listed: ReadonlySet<string>;
  onAdd: (contactId: string) => void;
  onClose: () => void;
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
    <div className="mb-4 rounded-[20px] bg-background p-4 print:hidden" data-testid="semester-add-student">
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
}: {
  title: string;
  sub?: string;
  people: { id: string; name: string }[];
  action: string;
  onAction: (contactId: string) => void;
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
              <button
                type="button"
                onClick={() => onAction(person.id)}
                className="h-8 px-3 rounded-[10px] border border-outline-variant text-[13px] font-medium text-on-surface hover:bg-surface-variant"
              >
                {action}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
