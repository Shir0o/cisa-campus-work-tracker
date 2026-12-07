import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Printer, Snowflake } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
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
  type StudentRow,
  type Term,
  type WeekLoad,
} from '../lib/semesterReview';
import {
  freezeReviewToBoard,
  loadReviewData,
  saveReviewNote,
  subscribeReviewNotes,
  type ReviewData,
} from '../lib/data/semesterReview';

// Semester review (Full-timers only): how the semester went with the
// students, from the tracker's own record, with a burden and a "how it went"
// per student, frozen to the Board when the team is done. Attendance here is
// Bible study only, by the team's rule.

const KIND_ORDER: (keyof Omit<WeekLoad, 'weekStart'>)[] = ['inPerson', 'messages', 'calls', 'other'];
// Ink shades, darkest first: the kinds are not people or steps, so they stay
// monochrome (Reserved Chroma).
const KIND_FILL: Record<(typeof KIND_ORDER)[number], string> = {
  inPerson: 'bg-primary',
  messages: 'bg-primary/55',
  calls: 'bg-primary/30',
  other: 'bg-outline-variant',
};
const KIND_KEY: Record<(typeof KIND_ORDER)[number], string> = {
  inPerson: 'semester_review.kind_in_person',
  messages: 'semester_review.kind_messages',
  calls: 'semester_review.kind_calls',
  other: 'semester_review.kind_other',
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
  const users = useTeamUsers(true);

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
    const input = { ...data, term, asOf: today, nameByUid };
    return { review: buildSemesterReview(input), before: semesterStats(input, previousTerm(term)) };
  }, [data, term, today, nameByUid]);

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

  const visibleGroups = review
    ? review.groups.filter((g) => filter === 'all' || g.label === filter)
    : [];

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

      {loadFailed && <DataLoadError label={t('semester_review.load_label')} onRetry={retry} />}
      {!loadFailed && !review && (
        <div className="text-center py-16 text-on-surface-variant">{t('semester_review.loading')}</div>
      )}

      {review && before && (
        <>
          <StatCards review={review} before={before} term={term} />

          <div className="grid gap-4 lg:grid-cols-3 mb-8">
            <StepsChart review={review} term={term} />
            <WeeklyChart review={review} />
            <BibleStudyChart review={review} />
          </div>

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
                        by={user ? { uid: user.uid, name: effectiveUserName } : null}
                      />
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </PageContainer>
  );
}

function StatCards({ review, before, term }: { review: Review; before: ReviewStats; term: Term }) {
  const { t } = useLanguage();
  const { stats } = review;
  const last = termLabel(previousTerm(term));
  const cards: { key: keyof ReviewStats; label: string; sub: string }[] = [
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
  ];
  return (
    <div className="grid gap-4 grid-cols-2 lg:grid-cols-4 mb-8">
      {cards.map((card) => (
        <div key={card.key} className="rounded-3xl bg-surface-variant p-5" data-testid={`semester-stat-${card.key}`}>
          <div className="text-sm font-medium text-on-surface-variant">{card.label}</div>
          <div className="text-3xl font-semibold text-on-surface mt-1">{stats[card.key]}</div>
          <div className="text-xs text-on-surface-variant mt-1">{card.sub}</div>
          <div className="text-xs text-on-surface-variant mt-3">
            {fill(t('semester_review.vs_last'), { term: last, n: String(before[card.key]) })}
          </div>
        </div>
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

function StepsChart({ review, term }: { review: Review; term: Term }) {
  const { t } = useLanguage();
  const max = Math.max(1, ...review.stageCounts.map((s) => s.count));
  return (
    <ChartCard title={fill(t('semester_review.chart_steps'), { tag: termTag(term) })}>
      <ul className="space-y-2">
        {review.stageCounts.map((stage) => (
          <li key={stage.label ?? 'none'} className="grid grid-cols-[minmax(0,8rem)_1fr_2rem] items-center gap-2 text-[13px]">
            <span className="truncate text-on-surface">{stage.label ?? t('semester_review.no_step')}</span>
            <span className="h-2.5 rounded-full bg-background overflow-hidden">
              <span className="block h-full rounded-full bg-primary" style={{ width: `${(stage.count / max) * 100}%` }} />
            </span>
            <span className="text-right tabular-nums text-on-surface-variant">{stage.count}</span>
          </li>
        ))}
      </ul>
    </ChartCard>
  );
}

function WeeklyChart({ review }: { review: Review }) {
  const { t, language } = useLanguage();
  const totals = review.weeks.map((w) => KIND_ORDER.reduce((sum, k) => sum + w[k], 0));
  const max = Math.max(1, ...totals);
  const first = review.weeks[0];
  const lastWeek = review.weeks[review.weeks.length - 1];
  return (
    <ChartCard title={t('semester_review.chart_weekly')}>
      <div className="flex items-end gap-[3px] h-32" role="img" aria-label={t('semester_review.chart_weekly')}>
        {review.weeks.map((week, index) => (
          <div
            key={week.weekStart}
            className="flex-1 flex flex-col-reverse rounded-t-[4px] overflow-hidden"
            style={{ height: `${(totals[index] / max) * 100}%` }}
            title={`${shortDate(week.weekStart, language)}: ${totals[index]}`}
          >
            {KIND_ORDER.map((kind) =>
              week[kind] ? (
                <span key={kind} className={KIND_FILL[kind]} style={{ height: `${(week[kind] / totals[index]) * 100}%` }} />
              ) : null,
            )}
          </div>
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
          <li key={kind} className="inline-flex items-center gap-1.5">
            <span className={cn('w-2.5 h-2.5 rounded-sm', KIND_FILL[kind])} />
            {t(KIND_KEY[kind])}
          </li>
        ))}
      </ul>
    </ChartCard>
  );
}

function BibleStudyChart({ review }: { review: Review }) {
  const { t, language } = useLanguage();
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
      <div className="flex items-end gap-1 h-32" role="img" aria-label={t('semester_review.chart_bible_study')}>
        {bibleStudy.weeks.map((week) => (
          <div
            key={week.weekStart}
            className="flex-1 rounded-t-[4px] bg-primary"
            style={{ height: `${(week.present / max) * 100}%` }}
            title={`${shortDate(week.weekStart, language)}: ${week.present}`}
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

function StudentCard({
  row,
  note,
  termKey,
  by,
}: {
  row: StudentRow;
  note: ReviewNote | undefined;
  termKey: string;
  by: { uid: string; name: string | null } | null;
}) {
  const { t, language } = useLanguage();
  // An unsaved edit; null shows the saved note, so a teammate's save comes in
  // live unless this person is mid-edit.
  const [draft, setDraft] = useState<ReviewNote | null>(null);
  const [state, setState] = useState<SaveState>('idle');
  const shown: ReviewNote = draft ?? { burden: note?.burden ?? '', howItWent: note?.howItWent ?? '' };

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
        value={shown[key]}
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
      </div>
      <p className="text-[13px] text-on-surface-variant mt-1">{facts.join(' · ')}</p>
      <div className="grid gap-3 sm:grid-cols-2 mt-3">
        {field('burden', t('semester_review.burden'), t('semester_review.burden_placeholder'))}
        {field('howItWent', t('semester_review.how_it_went'), t('semester_review.how_it_went_placeholder'))}
      </div>
      {state !== 'idle' && (
        <p className={cn('text-[11px] mt-1 print:hidden', state === 'failed' ? 'text-error' : 'text-on-surface-variant')} role="status">
          {state === 'saving' ? t('semester_review.saving') : state === 'saved' ? t('semester_review.saved') : t('semester_review.save_failed')}
        </p>
      )}
    </li>
  );
}
