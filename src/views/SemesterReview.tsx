import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Printer, Snowflake, X } from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useAuth } from '../components/AuthProvider';
import { useLanguage } from '../components/LanguageProvider';
import PageContainer from '../components/layout/PageContainer';
import { DataLoadError } from '../components/ui/DataLoadError';
import { useTeamUsers } from '../lib/announcements';
import { boardDocHref, todayISO } from '../lib/board';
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
  readSheetTab,
  requestSheetsToken,
  saveReviewList,
  saveReviewNote,
  saveReviewSettings,
  subscribeReviewList,
  subscribeReviewNotes,
  subscribeReviewSections,
  subscribeReviewSettings,
  type ReviewData,
  type ReviewList,
  type ReviewSettings,
} from '../lib/data/semesterReview';
import { normalizeName, sheetGatherings } from '../lib/semesterReviewSources';
import {
  buildSectionFacts,
  fullReviewMarkdown,
  meetingArea,
  SECTION_KEYS,
  type SectionKey,
} from '../lib/semesterReviewSections';
import { ImportPastSections, ReviewSection } from '../components/semesterReview/ReviewSections';
import ReviewDetail, { KIND_KEY, type ReviewDetailContent } from '../components/semesterReview/ReviewDetail';
import AttendanceSource, { type SheetState } from '../components/semesterReview/AttendanceSource';
import ImportPastReview from '../components/semesterReview/ImportPastReview';
import type { Gathering } from '../types';

// Semester review (Full-timers only): how the semester went with the
// students, from the tracker's own record, with a burden and a "how it went"
// per student, frozen to the Board when the team is done. Attendance here is
// Bible study only, by the team's rule, read from the team's Attendance sheet.
//
// The flow it serves, every semester: each Full-timer fills in their own
// students beforehand, reading last semester's burden beside them; then the
// team goes over each student together and writes what was said in Team
// notes. This term's burden is next term's "last semester", so it carries on
// by itself.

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

export default function SemesterReview() {
  const { user, effectiveUserName } = useAuth();
  const { t } = useLanguage();
  const today = todayISO();
  // The semester now and the one before, so it rolls forward on its own: Spring
  // and Fall '26 this year, Spring '27 and Fall '26 from January.
  const terms = useMemo(() => recentTerms(today, 2), [today]);
  const [term, setTerm] = useState<Term>(terms[0]);
  const [data, setData] = useState<ReviewData | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadKey, setLoadKey] = useState(0);
  const [notesFor, setNotesFor] = useState<{ termId: string; notes: Record<string, ReviewNote> } | null>(null);
  const [filter, setFilter] = useState<string | null | 'all'>('all');
  const [freezeState, setFreezeState] = useState<'idle' | 'confirm' | 'working' | { docId: string }>('idle');
  const [detail, setDetail] = useState<ReviewDetailContent | null>(null);
  const [settings, setSettings] = useState<ReviewSettings | null>(null);
  const [sheetState, setSheetState] = useState<SheetState>({ status: 'idle' });
  const [sheetStudies, setSheetStudies] = useState<Gathering[] | null>(null);
  const [listFor, setListFor] = useState<{ termId: string; list: ReviewList } | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [pastNotes, setPastNotes] = useState<Record<string, Record<string, ReviewNote>>>({});
  const [sections, setSections] = useState<Record<string, Partial<Record<SectionKey, string>>>>({});
  const users = useTeamUsers(true);
  const by = user ? { uid: user.uid, name: effectiveUserName } : null;

  useEffect(() => subscribeReviewSettings(db, setSettings, () => setSettings(null)), []);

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

  // Last semester's notes and the one before, shown beside each student.
  const lastTerm = useMemo(() => previousTerm(term), [term]);
  const termBefore = useMemo(() => previousTerm(lastTerm), [lastTerm]);
  useEffect(() => {
    const keys = [termId(lastTerm), termId(termBefore)];
    const stops = keys.map((key) =>
      subscribeReviewNotes(
        db,
        key,
        (got) => setPastNotes((current) => ({ ...current, [key]: got })),
        () => setPastNotes((current) => ({ ...current, [key]: {} })),
      ),
    );
    return () => stops.forEach((stop) => stop());
  }, [lastTerm, termBefore]);

  // The doc's other sections, this term's and last term's beside them.
  useEffect(() => {
    const keys = [id, termId(lastTerm), termId(termBefore)];
    const stops = keys.map((key) =>
      subscribeReviewSections(
        db,
        key,
        (got) => setSections((current) => ({ ...current, [key]: got })),
        () => setSections((current) => ({ ...current, [key]: {} })),
      ),
    );
    return () => stops.forEach((stop) => stop());
  }, [id, lastTerm, termBefore]);

  const fullTimers = useMemo(
    () => new Set(users.filter((u) => u.role === 'admin' && u.approved !== false).map((u) => u.uid)),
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
    // The sheet stands in for the tracker's gatherings once it has been read;
    // the students' attendance counts only Bible study from either.
    const gatherings = sheetStudies ?? data.gatherings;
    const input = {
      ...data,
      gatherings,
      term,
      asOf: today,
      nameByUid,
      fullTimers: fullTimers.size ? fullTimers : undefined,
      manual: list,
    };
    return { review: buildSemesterReview(input), before: semesterStats(input, previousTerm(term)) };
  }, [data, sheetStudies, term, today, nameByUid, fullTimers, list]);

  const readSheet = async () => {
    if (!settings?.attendanceSheet || !data) return;
    setSheetState({ status: 'reading' });
    try {
      const token = await requestSheetsToken(auth);
      const rows = await readSheetTab(settings.attendanceSheet, settings.attendanceTab, token);
      // Every campus and church life meeting, for the sections below; hall
      // cleaning and the other services stay out.
      const read = sheetGatherings(rows, data.contacts, (event) => meetingArea(event) !== null);
      setSheetStudies(read.gatherings);
      setSheetState({ status: 'read', at: new Date(), unmatched: read.unmatched });
    } catch (e) {
      setSheetState({ status: 'failed', reason: e instanceof Error ? e.message : String(e) });
    }
  };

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

  const facts = useMemo(() => {
    if (!data || !review) return null;
    return buildSectionFacts({
      window: review.window,
      contacts: data.contacts,
      interactions: data.interactions,
      gatherings: sheetStudies ?? data.gatherings,
      rhythms: data.rhythms,
      trainees: traineeUsers,
      nameByUid,
      studentIds: listedIds,
    });
  }, [data, review, sheetStudies, traineeUsers, nameByUid, listedIds]);
  const sectionNotes = sections[id] ?? {};

  const freeze = async () => {
    if (!review || !user) return;
    setFreezeState('working');
    try {
      const md = facts
        ? fullReviewMarkdown(review, notes, facts, sectionNotes, (key) => t(key))
        : reviewMarkdown(review, notes, (key) => t(key));
      const title = fill(t('semester_review.board_title'), { term: termLabel(term) });
      const docId = await freezeReviewToBoard(db, { date: today, title, md }, { uid: user.uid, name: effectiveUserName });
      setFreezeState({ docId });
    } catch (e) {
      setFreezeState('idle');
      handleFirestoreError(e, OperationType.CREATE, 'board_docs');
    }
  };

  const visibleGroups = review
    ? review.groups.filter((g) => filter === 'all' || g.label === filter)
    : [];
  const showDetail = (content: ReviewDetailContent) => setDetail(content);
  const section = (key: SectionKey) =>
    review &&
    facts && (
      <ReviewSection
        key={key}
        sectionKey={key}
        term={term}
        lastTerm={lastTerm}
        facts={facts}
        review={review}
        notes={sectionNotes[key]}
        lastNotes={sections[termId(lastTerm)]?.[key]}
        team={{ fullTimers: fullTimers.size, trainees }}
        by={by}
        onShow={showDetail}
      />
    );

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
            onClick={() => window.print()}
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
                setFilter('all');
                setFreezeState('idle');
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

      <AttendanceSource
        settings={settings}
        state={sheetState}
        onRead={readSheet}
        onSave={async (next) => {
          if (!user) return;
          try {
            await saveReviewSettings(db, next, { uid: user.uid });
          } catch (e) {
            handleFirestoreError(e, OperationType.WRITE, 'settings/semester_review');
          }
        }}
      />

      {loadFailed && <DataLoadError label={t('semester_review.load_label')} onRetry={retry} />}
      {!loadFailed && !review && (
        <div className="text-center py-16 text-on-surface-variant">{t('semester_review.loading')}</div>
      )}

      {review && before && (
        <>
          <StatCards review={review} before={before} term={term} onShow={showDetail} />
          <p className="text-sm text-on-surface-variant mb-8" data-testid="semester-report">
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

          <div className="grid gap-4 lg:grid-cols-3 mb-8">
            <StepsChart review={review} term={term} onShow={showDetail} />
            <WeeklyChart review={review} onShow={showDetail} />
            <BibleStudyChart review={review} onShow={showDetail} />
          </div>

          <div className="mb-8">{section('coordination')}</div>

          <section aria-labelledby="semester-review-students">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h2 id="semester-review-students" className="text-xl font-semibold text-on-surface">
                {t('semester_review.students')}
              </h2>
              <div className="flex flex-wrap gap-2 print:hidden">
                {[{ key: 'all' as const, label: t('semester_review.all') }, ...review.groups.map((g) => ({ key: g.label, label: g.label ?? t('semester_review.nobody_yet') }))].map(
                  (chip) => (
                    <button
                      key={chip.key ?? 'nobody'}
                      type="button"
                      aria-pressed={filter === chip.key}
                      onClick={() => setFilter(chip.key)}
                      className={cn(
                        'h-8 px-3 rounded-full text-[13px] font-medium border transition-colors',
                        filter === chip.key
                          ? 'bg-primary text-on-primary border-primary'
                          : 'border-outline-variant text-on-surface hover:bg-surface-variant',
                      )}
                    >
                      {chip.label}
                    </button>
                  ),
                )}
              </div>
            </div>

            {review.groups.length === 0 && (
              <p className="text-sm text-on-surface-variant">{t('semester_review.no_students')}</p>
            )}

            <div className="space-y-6">
              {visibleGroups.map((group) => (
                <div key={group.label ?? 'nobody'} className="rounded-3xl bg-surface-variant p-4 sm:p-5 break-inside-avoid">
                  <div className="flex items-baseline justify-between gap-3 mb-3">
                    <h3 className="text-lg font-semibold text-on-surface">{group.label ?? t('semester_review.nobody_yet')}</h3>
                    <span className="text-sm text-on-surface-variant">
                      {fill(t('semester_review.n_students'), { n: group.rows.length })}
                    </span>
                  </div>
                  <ul className="space-y-3">
                    {group.rows.map((row) => (
                      <StudentCard
                        key={row.id}
                        row={row}
                        note={notes[row.id]}
                        termKey={id}
                        by={by}
                        last={{ term: lastTerm, note: pastNotes[termId(lastTerm)]?.[row.id] }}
                        before={{ term: termBefore, note: pastNotes[termId(termBefore)]?.[row.id] }}
                        onRemove={() => removeStudent(row.id)}
                      />
                    ))}
                  </ul>
                </div>
              ))}
            </div>

            {listFailed && (
              <p className="text-sm text-error mt-4" role="alert">
                {t('semester_review.list_failed')}
              </p>
            )}

            <AddStudent
              contacts={data?.contacts ?? []}
              listed={listedIds}
              onAdd={addStudent}
            />

            {review.removed.length > 0 && (
              <PeopleAside
                title={fill(t('semester_review.removed_title'), { n: review.removed.length })}
                people={review.removed}
                action={t('semester_review.put_back')}
                onAction={putBack}
              />
            )}
            {review.servedByOthers.length > 0 && (
              <PeopleAside
                title={fill(t('semester_review.others_title'), { n: review.servedByOthers.length })}
                sub={t('semester_review.others_sub')}
                people={review.servedByOthers}
                action={t('semester_review.add')}
                onAction={addStudent}
              />
            )}
          </section>

          <div className="mt-8 space-y-6">{SECTION_KEYS.filter((key) => key !== 'coordination').map(section)}</div>

          <ImportPastReview
            terms={[lastTerm, termBefore, term]}
            contacts={data?.contacts ?? []}
            notesFor={(key) => (key === id ? notes : pastNotes[key] ?? null)}
            by={by}
          />
          <ImportPastSections
            terms={[lastTerm, termBefore, term]}
            notesFor={(key) => sections[key] ?? null}
            by={by}
          />
        </>
      )}
      <ReviewDetail detail={detail} onClose={() => setDetail(null)} />
    </PageContainer>
  );
}

function StatCards({
  review,
  before,
  term,
  onShow,
}: {
  review: Review;
  before: ReviewStats;
  term: Term;
  onShow: (detail: ReviewDetailContent) => void;
}) {
  const { t } = useLanguage();
  const { stats } = review;
  const last = termLabel(previousTerm(term));
  const cards: { key: StatKey & keyof ReviewStats; label: string; sub: string }[] = [
    {
      key: 'reached',
      label: t('semester_review.stat_reached'),
      sub: fill(t('semester_review.stat_reached_sub'), { n: stats.cohort, tag: termTag(term) }),
    },
    {
      key: 'followedUp',
      label: t('semester_review.stat_followed_up'),
      sub:
        stats.followUpMedianDays === null
          ? t('semester_review.stat_followed_up_sub_none')
          : fill(t('semester_review.stat_followed_up_sub'), { n: stats.followUpMedianDays }),
    },
    { key: 'steady', label: t('semester_review.stat_steady'), sub: t('semester_review.stat_steady_sub') },
    { key: 'quiet', label: t('semester_review.stat_quiet'), sub: t('semester_review.stat_quiet_sub') },
    {
      key: 'meetsInPerson',
      label: t('semester_review.stat_meets_in_person'),
      sub: t('semester_review.stat_meets_in_person_sub'),
    },
  ];
  return (
    <div className="grid gap-4 grid-cols-2 lg:grid-cols-5 mb-4">
      {cards.map((card) => (
        <button
          key={card.key}
          type="button"
          onClick={() =>
            onShow({ kind: 'people', title: card.label, subtitle: termLabel(term), people: review.statPeople[card.key] })
          }
          className="text-left rounded-3xl bg-surface-variant p-5 hover:bg-on-surface/[0.08] transition-colors"
          data-testid={`semester-stat-${card.key}`}
        >
          <div className="text-sm font-medium text-on-surface-variant">{card.label}</div>
          <div className="text-3xl font-semibold text-on-surface mt-1">{stats[card.key]}</div>
          <div className="text-xs text-on-surface-variant mt-1">{card.sub}</div>
          <div className="text-xs text-on-surface-variant mt-3">
            {fill(t('semester_review.vs_last'), { term: last, n: String(before[card.key]) })}
          </div>
        </button>
      ))}
    </div>
  );
}

function ChartCard({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-3xl bg-surface-variant p-5 break-inside-avoid">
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

function StudentCard({
  row,
  note,
  termKey,
  by,
  last,
  before,
  onRemove,
}: {
  row: StudentRow;
  note: ReviewNote | undefined;
  termKey: string;
  by: { uid: string; name: string | null } | null;
  last: { term: Term; note: ReviewNote | undefined };
  before: { term: Term; note: ReviewNote | undefined };
  onRemove: () => void;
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
  if (row.stage) facts.push(row.stage);
  facts.push(`${t('semester_review.contacts')} ${row.contacts}`);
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

  const lastBurden = last.note?.burden.trim();
  const lastWent = last.note?.howItWent.trim();
  const beforeBurden = before.note?.burden.trim();

  return (
    <li className="rounded-[20px] bg-background p-4 break-inside-avoid" data-testid="semester-student">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Link to={`/people/${row.id}`} className="text-[15px] font-semibold text-on-surface hover:underline">
          {row.name}
        </Link>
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

      <div className="mt-3 rounded-[14px] bg-surface-variant px-3 py-2 text-[13px]" data-testid="semester-previous">
        {lastBurden || lastWent ? (
          <>
            {lastBurden && (
              <p className="whitespace-pre-line text-on-surface">
                <span className="font-medium">{fill(t('semester_review.previous_burden'), { term: termLabel(last.term) })}: </span>
                {lastBurden}
              </p>
            )}
            {lastWent && (
              <p className="whitespace-pre-line text-on-surface-variant mt-1">
                <span className="font-medium">{fill(t('semester_review.previous_how_it_went'), { term: termLabel(last.term) })}: </span>
                {lastWent}
              </p>
            )}
          </>
        ) : (
          <p className="text-on-surface-variant">{fill(t('semester_review.previous_none'), { term: termLabel(last.term) })}</p>
        )}
        {beforeBurden && (
          <details className="mt-1">
            <summary className="cursor-pointer text-on-surface-variant">
              {fill(t('semester_review.history'), { term: termLabel(before.term) })}
            </summary>
            <p className="whitespace-pre-line text-on-surface-variant mt-1">{beforeBurden}</p>
          </details>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 mt-3">
        {field('howItWent', t('semester_review.how_it_went'), t('semester_review.how_it_went_placeholder'))}
        {field('burden', t('semester_review.burden'), t('semester_review.burden_placeholder'))}
      </div>
      <div className="mt-3">
        {field('teamNotes', t('semester_review.team_notes'), t('semester_review.team_notes_placeholder'))}
      </div>
      {state !== 'idle' && (
        <p className={cn('text-[11px] mt-1 print:hidden', state === 'failed' ? 'text-error' : 'text-on-surface-variant')} role="status">
          {state === 'saving' ? t('semester_review.saving') : state === 'saved' ? t('semester_review.saved') : t('semester_review.save_failed')}
        </p>
      )}
    </li>
  );
}

function AddStudent({
  contacts,
  listed,
  onAdd,
}: {
  contacts: { id: string; name: string }[];
  listed: ReadonlySet<string>;
  onAdd: (contactId: string) => void;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wanted = normalizeName(query);
  const matches = wanted
    ? contacts
        .filter((c) => !listed.has(c.id) && normalizeName(c.name ?? '').includes(wanted))
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, 8)
    : [];

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-4 h-10 px-4 rounded-[14px] border border-outline-variant text-sm font-medium text-on-surface hover:bg-surface-variant inline-flex items-center gap-2 print:hidden"
      >
        <Plus className="w-4 h-4" />
        {t('semester_review.add_student')}
      </button>
    );
  }
  return (
    <div className="mt-4 rounded-[14px] border border-outline-variant p-3 max-w-md print:hidden" data-testid="semester-add-student">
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
          onClick={() => {
            setOpen(false);
            setQuery('');
          }}
          className="h-10 px-3 rounded-[10px] text-sm text-on-surface-variant hover:bg-on-surface/[0.08]"
        >
          {t('semester_review.cancel')}
        </button>
      </div>
      {wanted && matches.length === 0 && (
        <p className="text-sm text-on-surface-variant mt-2">{t('semester_review.add_student_none')}</p>
      )}
      <ul className="mt-2">
        {matches.map((person) => (
          <li key={person.id} className="flex items-center justify-between gap-2 py-1">
            <span className="text-sm text-on-surface">{person.name}</span>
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
  return (
    <details className="mt-4 rounded-[14px] border border-outline-variant p-3 print:hidden">
      <summary className="cursor-pointer text-sm font-medium text-on-surface">{title}</summary>
      {sub && <p className="text-xs text-on-surface-variant mt-1">{sub}</p>}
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
    </details>
  );
}
