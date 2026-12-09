import React from 'react';
import { Check, X } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { db } from '../../lib/firebase';
import { useLanguage } from '../LanguageProvider';
import { saveReviewSection } from '../../lib/data/semesterReview';
import { termId, termLabel, type Term } from '../../lib/semesterReview';
import { cn } from '../../lib/utils';
import { insightSentence } from '../../lib/semesterReviewInsights';
import type { Insight, OneOffRow, OneOffSection, SectionFacts, SectionKey, TodoRow, TraineePairRow } from '../../lib/semesterReviewSections';
import type { ReviewDetailContent } from './ReviewDetail';
import InsightCard from './InsightCard';
import { CurrentNotes, LastNotes, useNotesSections } from './NotesSections';
import { parseNotesSections } from '../../lib/notesSections';
import CompareView from './CompareView';

// One section of the review doc after the students. The main column is the
// team's notes, as sub-sections, with the insights the numbers hold above them
// and the ones the team pinned to the notes as live chips; the side column holds
// what the app already knows for the section and the term before's notes, as
// sub-sections to read beside this term's or copy from. The Board page a review freezes into is written from the same
// numbers, pins and notes.

type By = { uid: string; name: string | null } | null;

/** Pinning (or unpinning) writes the insight's section doc; the page owns where. */
type PinAction = { (insight: Insight): Promise<void> };
type UnpinIdAction = { (id: string): Promise<void> };

/** Marks an open to-do done; the live read then drops it from the list. */
interface TodoDoneAction {
  (todo: TodoRow): Promise<void>;
}

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(String(value)), text);

// Sections whose numbers read as a table or a matrix lead with them full width:
// insights, then the facts, then the notes (#2175). The rest keep the facts in
// the side column.
const FACTS_FIRST: ReadonlySet<SectionKey> = new Set<SectionKey>(['campus', 'trainees', 'churchLife', 'community']);

/** The Coordination timeline reads this many rows before it folds. */
const ONE_OFF_LIMIT = 10;

/** A table's column heading, shared by the Campus table and the pairs matrix. */
const TABLE_HEAD = 'px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant';

export default function ReviewSection({
  sectionKey,
  term,
  lastTerm,
  facts,
  notes,
  pins,
  insights,
  pinnable,
  lastNotes,
  by,
  onShow,
  onShowInsight,
  onPin,
  onUnpin,
  onUnpinId,
  onTodoDone,
  foldLast = false,
  presenting = false,
}: {
  sectionKey: SectionKey;
  term: Term;
  lastTerm: Term;
  facts: SectionFacts;
  notes: string | undefined;
  /** The ids of the insights pinned to this section's notes. */
  pins: readonly string[];
  /** The insights this section's numbers hold, strongest first. */
  insights: readonly Insight[];
  /** Every insight the section holds, uncapped, so a pin keeps its chip after
   *  it slips out of the cards' top three (#2183). */
  pinnable: readonly Insight[];
  lastNotes: string | undefined;
  by: By;
  onShow: (detail: ReviewDetailContent) => void;
  onShowInsight: (insight: Insight) => void;
  onPin: PinAction;
  onUnpin: PinAction;
  /** Drops a pin by its id, for one whose insight is gone and so has nothing
   *  to hand to onUnpin (#2169). */
  onUnpinId: UnpinIdAction;
  /** Marks an open to-do done; the live read then drops it from the list. */
  onTodoDone: TodoDoneAction;
  /** Meeting mode folds last term's notes away until the team opens them. */
  foldLast?: boolean;
  /** Meeting mode reads the section: no notes editor, pins or to-dos (#2176). */
  presenting?: boolean;
}) {
  const { t, language } = useLanguage();
  const title = t(`semester_review.section_${sectionKey}`);
  // The side column shows the facts or last term's notes, one tab at a time.
  const [besideTab, setBesideTab] = React.useState<'facts' | 'last'>('facts');
  const [comparing, setComparing] = React.useState(false);
  const [pinState, setPinState] = React.useState<'idle' | 'failed'>('idle');
  // The Coordination timeline folds after ten rows until the team asks (#2175).
  const [showAllOneOffs, setShowAllOneOffs] = React.useState(false);
  // The chips read in the order the team pinned them, not the cards' ranking,
  // so the strip and the frozen page say the same thing (#2177). They resolve
  // against the section's whole list, so a pin outlives its place in the top
  // three (#2183).
  const pinned = pins.map((id) => ({ id, insight: pinnable.find((insight) => insight.id === id) }));
  // A pin whose insight is gone (its fact fell below a threshold) still holds
  // one of the twelve slots, so it stays on the strip to be unpinned (#2169).
  const unpinById = async (id: string) => {
    if (!by) return;
    setPinState('idle');
    try {
      await onUnpinId(id);
    } catch {
      setPinState('failed');
    }
  };

  const dayLabel = (day: string) =>
    new Date(`${day}T00:00:00Z`).toLocaleDateString(language, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const monthLabel = (day: string) =>
    new Date(`${day}T00:00:00Z`).toLocaleDateString(language, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const rowButton =
    'w-full text-left rounded-[12px] px-3 py-2 text-sm text-on-surface hover:bg-on-surface/[0.06] transition-colors';

  // Each regular campus event, with what its numbers add up to, as a table row
  // (#2143, #2175): held, average, new and came back, regulars line up down a
  // column, and a Rhythm the term held with no attendance is a flagged row,
  // never zeros.
  const campusRows = () => {
    const list = facts.meetings.filter((m) => m.area === 'campus');
    if (!list.length) return <p className="text-sm text-on-surface-variant px-3">{t('semester_review.no_meetings')}</p>;
    const head = TABLE_HEAD;
    const numCell = 'px-2 py-2 text-right tabular-nums';
    return (
      <div className="overflow-x-auto">
        <table className="w-full min-w-[28rem] text-sm" data-testid="semester-campus-table">
          <thead>
            <tr className="text-left">
              <th scope="col" className={cn(head, 'pl-3')}>{t('semester_review.campus_table_event')}</th>
              <th scope="col" className={cn(head, 'text-right')}>{t('semester_review.campus_table_held')}</th>
              <th scope="col" className={cn(head, 'text-right')}>{t('semester_review.campus_table_average')}</th>
              <th scope="col" className={cn(head, 'text-right')}>{t('semester_review.campus_table_new')}</th>
              <th scope="col" className={cn(head, 'text-right')}>{t('semester_review.campus_table_returned')}</th>
              <th scope="col" className={cn(head, 'pr-3 text-right')}>{t('semester_review.campus_table_regulars')}</th>
            </tr>
          </thead>
          <tbody>
            {list.map((m) =>
              m.attendanceTaken ? (
                <tr key={m.name} className="border-t border-outline-variant/60">
                  <td className="py-2 pl-3 pr-2 align-top">
                    <button
                      type="button"
                      className="text-left font-medium text-on-surface hover:underline"
                      onClick={() =>
                        onShow({ kind: 'meetings', title: m.name, subtitle: termLabel(term), meetings: m.meetings })
                      }
                    >
                      {m.name}
                    </button>
                    {m.takeawayKey && (
                      <span className="block text-xs font-normal text-on-surface-variant">{t(m.takeawayKey)}</span>
                    )}
                  </td>
                  <td className={numCell}>{m.meetings.length}</td>
                  <td className={numCell}>{m.averagePerMeeting ?? '—'}</td>
                  <td className={numCell}>{m.newPeople}</td>
                  <td className={numCell}>{m.returned}</td>
                  <td className={cn(numCell, 'pr-3')}>{m.regulars}</td>
                </tr>
              ) : (
                <tr key={m.name} className="border-t border-outline-variant/60">
                  <td
                    colSpan={6}
                    className="px-3 py-2 text-on-surface-variant"
                    data-testid={`semester-meeting-gap-${m.name}`}
                  >
                    {fill(t('semester_review.meeting_no_attendance'), { name: m.name })}
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
    );
  };

  // The gospel follow-through, each stage opening the people behind it (#2143).
  const gospelRows = () => {
    if (!facts.gospel.met.length) return null;
    const stages = [
      ['met', t('semester_review.gospel_met')],
      ['second', t('semester_review.gospel_second')],
      ['came', t('semester_review.gospel_came')],
      ['regular', t('semester_review.gospel_regular')],
    ] as const;
    return (
      <>
        <p className="mt-3 px-3 text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">
          {t('semester_review.gospel_heading')}
        </p>
        <ul className="mt-1 px-3" data-testid="semester-gospel-funnel">
          {stages.map(([stage, label]) => {
            const people = facts.gospel[stage];
            return (
              <li key={stage}>
                <button
                  type="button"
                  className={rowButton}
                  onClick={() => onShow({ kind: 'people', title: label, subtitle: termLabel(term), people })}
                >
                  {fill(label, { n: people.length })}
                </button>
              </li>
            );
          })}
        </ul>
      </>
    );
  };

  // The one-offs the shared calendar gave this section this term, by the tag
  // on their titles; nothing when the calendar had none.
  const oneOffRows = (section: OneOffSection) => {
    const list = facts.oneOffs.filter((ev) => ev.section === section);
    if (!list.length) return null;
    return (
      <ul className="text-sm text-on-surface px-3 space-y-1" data-testid={`semester-oneoffs-${section}`}>
        {list.map((ev) => (
          <li key={ev.id}>
            <span className="font-medium">{ev.title}</span>
            <span className="text-on-surface-variant">
              {' · '}
              {new Date(`${ev.day}T00:00:00`).toLocaleDateString(language, { month: 'short', day: 'numeric' })}
              {ev.location ? ` · ${ev.location}` : ''}
            </span>
          </li>
        ))}
      </ul>
    );
  };

  // Each Club Rush day this term: the sign-ups its table brought, how far they
  // went, and who worked it (#2144). Nothing when the term held none, so no
  // zero row stands in for a day that never happened.
  const clubRushRows = () => {
    if (!facts.clubRush.length) return null;
    return (
      <>
        <p className="mt-3 px-3 text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">
          {t('semester_review.club_rush_heading')}
        </p>
        <ul className="mt-1 space-y-1 px-3" data-testid="semester-club-rush">
          {facts.clubRush.map((rush) => (
            <li key={rush.day} className="text-sm text-on-surface">
              <span className="font-medium">{fill(t('semester_review.club_rush_day'), { date: dayLabel(rush.day) })}</span>
              <span className="text-on-surface-variant">
                {' · '}
                {fill(t('semester_review.club_rush_counts'), {
                  signed: rush.signedUp.length,
                  second: rush.second.length,
                  came: rush.came.length,
                })}
              </span>
              {rush.helped.length > 0 && (
                <span className="block text-xs text-on-surface-variant">
                  {fill(t('semester_review.club_rush_helped'), { names: rush.helped.join(', ') })}
                </span>
              )}
            </li>
          ))}
        </ul>
      </>
    );
  };

  // One-offs grouped by the month they fell in, folded after ten rows (#2175):
  // a schedule review reads months, not one long list. Coordination reads
  // every section's, Misc only its own.
  const oneOffTimeline = (rows: readonly OneOffRow[]) => {
    const shown = showAllOneOffs ? rows : rows.slice(0, ONE_OFF_LIMIT);
    const months = new Map<string, OneOffRow[]>();
    for (const ev of shown) {
      const key = ev.day.slice(0, 7);
      const list = months.get(key);
      if (list) list.push(ev);
      else months.set(key, [ev]);
    }
    return (
      <>
        <ol className="mt-1 space-y-3 px-3" data-testid="semester-oneoff-timeline">
          {[...months].map(([key, events]) => (
            <li key={key}>
              <p
                className="text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant"
                data-testid="semester-oneoff-month"
              >
                {monthLabel(events[0].day)}
              </p>
              <ol className="mt-1 space-y-2">
                {events.map((ev) => (
                  <li key={ev.id} className="flex gap-2 text-sm" data-testid="semester-oneoff-row">
                    <span className="w-12 shrink-0 pt-0.5 text-xs text-on-surface-variant">{dayLabel(ev.day)}</span>
                    <span className="min-w-0">
                      <span className="font-medium text-on-surface">{ev.title}</span>
                      <span className="block text-xs text-on-surface-variant">
                        {t(`semester_review.section_${ev.section}`)}
                        {ev.location ? ` · ${ev.location}` : ''}
                      </span>
                    </span>
                  </li>
                ))}
              </ol>
            </li>
          ))}
        </ol>
        {rows.length > ONE_OFF_LIMIT && (
          <button
            type="button"
            aria-expanded={showAllOneOffs}
            onClick={() => setShowAllOneOffs((on) => !on)}
            className="ml-3 mt-2 h-8 rounded-[10px] border border-outline-variant px-3 text-[12px] font-medium text-on-surface hover:bg-surface-variant print:hidden"
          >
            {showAllOneOffs
              ? t('semester_review.oneoffs_show_less')
              : fill(t('semester_review.oneoffs_show_all'), { n: rows.length })}
          </button>
        )}
      </>
    );
  };

  const [todoState, setTodoState] = React.useState<'idle' | 'failed'>('idle');
  const markDone = async (todo: TodoRow) => {
    setTodoState('idle');
    try {
      await onTodoDone(todo);
    } catch {
      setTodoState('failed');
    }
  };

  // What a pair's people have waiting, as the To ask sentence's parts (#2145).
  const toAskParts = (pair: TraineePairRow) => {
    const ask = pair.toAsk;
    const parts = [
      ask.notReached ? fill(t('semester_review.trainee_toask_not_reached'), { n: ask.notReached }) : '',
      ask.ask ? fill(t('semester_review.trainee_toask_ask'), { n: ask.ask }) : '',
      ask.question ? fill(t('semester_review.trainee_toask_question'), { n: ask.question }) : '',
      ask.noReply ? fill(t('semester_review.trainee_toask_no_reply'), { n: ask.noReply }) : '',
    ].filter(Boolean);
    if (ask.oldestDays !== null) parts.push(fill(t('semester_review.trainee_toask_oldest'), { days: ask.oldestDays }));
    return parts;
  };

  // The term's pairs as a matrix (#2145, #2175): a row per pair and a column
  // per step, so pairs compare down a stage column. A stage cell opens exactly
  // its people.
  const pairRows = () => {
    if (!facts.traineePairs.length) {
      return <p className="text-sm text-on-surface-variant px-3">{t('semester_review.no_trainee_pairs')}</p>;
    }
    // Every step any pair carries becomes a column, in the order the steps
    // first appear, so no pair's people are hidden by another pair's stage
    // list (#2175).
    const columns = [
      ...new Map(facts.traineePairs.flatMap((pair) => pair.stages.map((cell) => [cell.stageId, cell.label] as const))),
    ].map(([stageId, label]) => ({ stageId, label }));
    const head = TABLE_HEAD;
    const numCell = 'px-2 py-2 text-center align-top';
    const cellButton =
      'inline-flex min-w-[1.75rem] items-center justify-center rounded-[8px] border border-outline-variant px-1.5 py-0.5 text-[12px] font-semibold tabular-nums text-on-surface hover:bg-on-surface/[0.06]';
    const toAskRows = facts.traineePairs
      .map((pair) => ({ pair, parts: toAskParts(pair) }))
      .filter(({ parts }) => parts.length > 0);
    return (
      <>
        <p className="mt-1 px-3 text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">
          {t('semester_review.pairs_by_stage_heading')}
        </p>
        <div className="overflow-x-auto px-3">
          <table className="mt-1 w-full min-w-[34rem] text-sm" data-testid="semester-trainee-pairs">
            <thead>
              <tr className="text-left">
                <th scope="col" className={head}>{t('semester_review.pair_matrix_pair')}</th>
                {columns.map((column) => (
                  <th key={column.stageId} scope="col" className={cn(head, 'text-center')}>{column.label}</th>
                ))}
                <th scope="col" className={cn(head, 'text-center')}>{t('semester_review.not_on_step')}</th>
              </tr>
            </thead>
            <tbody>
              {facts.traineePairs.map((pair) => {
                const names = pair.names.join(' & ');
                const subtitle = `${names} · ${termLabel(term)}`;
                return (
                  <tr key={pair.id} className="border-t border-outline-variant/60" data-testid="semester-trainee-pair">
                    <td className="py-2 pr-2 align-top">
                      <div className="font-medium text-on-surface">{names}</div>
                      <div className="text-xs text-on-surface-variant">
                        {fill(t('semester_review.trainee_pair_founded'), { people: pair.founded, contacts: pair.contacts })}
                        {pair.sharePct !== null && ` · ${fill(t('semester_review.trainee_pair_share'), { pct: pair.sharePct })}`}
                        {pair.followUpDays !== null &&
                          ` · ${fill(t('semester_review.trainee_pair_follow_up'), { days: pair.followUpDays })}`}
                      </div>
                      {(pair.stallStage || pair.quiet.length > 0) && (
                        <div className="mt-1 text-xs text-on-surface-variant">
                          {pair.stallStage && (
                            <span>{fill(t('semester_review.trainee_pair_stall'), { stage: pair.stallStage })}</span>
                          )}
                          {pair.quiet.length > 0 && (
                            <span>
                              {pair.stallStage ? ' · ' : ''}
                              {fill(t('semester_review.trainee_pair_quiet'), { n: pair.quiet.length })}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    {columns.map((column) => {
                      const people = pair.stages.find((cell) => cell.stageId === column.stageId)?.people ?? [];
                      return (
                        <td key={column.stageId} className={numCell}>
                          {people.length ? (
                            <button
                              type="button"
                              aria-label={fill(t('semester_review.trainee_pair_cell'), {
                                names,
                                stage: column.label,
                                n: people.length,
                              })}
                              onClick={() => onShow({ kind: 'people', title: column.label, subtitle, people })}
                              className={cellButton}
                            >
                              {people.length}
                            </button>
                          ) : (
                            <span className="text-on-surface-variant">—</span>
                          )}
                        </td>
                      );
                    })}
                    <td className={numCell}>
                      {pair.unplaced.length > 0 ? (
                        <button
                          type="button"
                          aria-label={fill(t('semester_review.trainee_pair_cell'), {
                            names,
                            stage: t('semester_review.not_on_step'),
                            n: pair.unplaced.length,
                          })}
                          onClick={() =>
                            onShow({
                              kind: 'people',
                              title: t('semester_review.not_on_step'),
                              subtitle,
                              people: pair.unplaced,
                            })
                          }
                          className={cellButton}
                        >
                          {pair.unplaced.length}
                        </button>
                      ) : (
                        <span className="text-on-surface-variant">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {toAskRows.length > 0 && (
          <div className="mt-3 px-3" data-testid="semester-trainee-toask">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">
              {t('semester_review.trainee_toask_heading')}
            </p>
            <ul className="mt-1 space-y-0.5 text-xs text-on-surface">
              {toAskRows.map(({ pair, parts }) => (
                <li key={pair.id}>
                  <span className="font-medium">{pair.names.join(' & ')}</span>
                  {': '}
                  {parts.join(' · ')}
                </li>
              ))}
            </ul>
          </div>
        )}
      </>
    );
  };

  // The weekly checks moved from Coordination (#2145): what the Trainees
  // logged, added, and never came back to.
  const weeklyRows = () => (
    <div className="mt-3 px-3" data-testid="semester-trainee-weekly">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">
        {t('semester_review.trainee_weekly_heading')}
      </p>
      <ul className="mt-1 space-y-0.5 text-sm text-on-surface">
        <li>{fill(t('semester_review.trainee_weekly_contacts'), { n: facts.traineeWeekly.contacts })}</li>
        <li>{fill(t('semester_review.trainee_weekly_new'), { n: facts.traineeWeekly.newPeople })}</li>
        <li>{fill(t('semester_review.trainee_weekly_never'), { n: facts.traineeWeekly.addedNeverFollowedUp })}</li>
      </ul>
    </div>
  );

  let known: React.ReactNode = null;
  if (sectionKey === 'coordination') {
    // A schedule review: the term's one-offs from the shared calendar across
    // every section, then the to-dos still open. No Rhythms.
    known = (
      <>
        <p className="px-3 text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">
          {t('semester_review.coordination_oneoffs')}
        </p>
        {facts.oneOffs.length ? (
          oneOffTimeline(facts.oneOffs)
        ) : (
          <p className="px-3 text-sm text-on-surface-variant">{t('semester_review.coordination_oneoffs_none')}</p>
        )}
        <p className="mt-3 px-3 text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">
          {t('semester_review.coordination_todos')}
        </p>
        {facts.openTodos.length ? (
          <ul className="mt-1 space-y-1.5 px-3" data-testid="semester-open-todos">
            {facts.openTodos.map((todo) => (
              <li key={todo.id} className="flex items-start gap-2 text-sm">
                {!presenting && (
                  <button
                    type="button"
                    aria-label={fill(t('semester_review.todo_done'), { title: todo.title })}
                    onClick={() => void markDone(todo)}
                    className="mt-0.5 shrink-0 rounded-[6px] border border-outline-variant p-1 text-on-surface-variant hover:bg-on-surface/[0.06] print:hidden"
                  >
                    <Check className="h-3 w-3" aria-hidden="true" />
                  </button>
                )}
                <span className="min-w-0">
                  <span className="font-medium text-on-surface">{todo.title}</span>
                  {todo.dueDate && (
                    <span className="block text-xs text-on-surface-variant">
                      {fill(t('semester_review.todo_due'), { date: dayLabel(todo.dueDate) })}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-3 text-sm text-on-surface-variant">{t('semester_review.coordination_todos_none')}</p>
        )}
        {todoState === 'failed' && (
          <p className="mt-2 px-3 text-[11px] text-error" role="alert">
            {t('semester_review.save_failed')}
          </p>
        )}
      </>
    );
  } else if (sectionKey === 'campus') {
    known = (
      <>
        {campusRows()}
        {clubRushRows()}
        {gospelRows()}
        {oneOffRows('campus')}
      </>
    );
  } else if (sectionKey === 'churchLife') {
    // The small groups' Fridays and each listed student's share of them, then
    // who is in no group and who joined the church life this term (#2147).
    // Services, prophesying and prayer meetings are the section's notes.
    known = (
      <>
        <p className="px-3 text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">
          {t('semester_review.small_groups_heading')}
        </p>
        {facts.smallGroups.length ? (
          facts.smallGroups.map((group) => (
            <div key={group.name} className="py-0.5" data-testid="semester-small-group">
              <button
                type="button"
                className={rowButton}
                onClick={() =>
                  onShow({ kind: 'meetings', title: group.name, subtitle: termLabel(term), meetings: group.meetings })
                }
              >
                {fill(t('semester_review.small_group_line'), {
                  name: group.name,
                  n: group.meetings.length,
                  students: group.students.length,
                })}
              </button>
              {group.students.length > 0 && (
                <ul className="space-y-0.5 px-3 text-xs text-on-surface-variant">
                  {group.students.map((student) => (
                    <li key={student.id}>
                      {fill(t('semester_review.small_group_student_line'), {
                        name: student.name,
                        came: student.came,
                        of: student.of,
                      })}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))
        ) : (
          <p className="px-3 text-sm text-on-surface-variant">{t('semester_review.no_small_groups')}</p>
        )}
        {facts.smallGroups.length > 0 && (
          <button
            type="button"
            className={rowButton}
            onClick={() =>
              onShow({
                kind: 'people',
                title: t('semester_review.church_no_group'),
                subtitle: termLabel(term),
                people: facts.studentsInNoGroup,
              })
            }
          >
            {fill(t('semester_review.church_no_group'), { n: facts.studentsInNoGroup.length })}
          </button>
        )}
        <button
          type="button"
          className={rowButton}
          onClick={() =>
            onShow({
              kind: 'people',
              title: t('semester_review.church_joined'),
              subtitle: termLabel(term),
              people: facts.churchLifeJoins,
            })
          }
        >
          {fill(t('semester_review.church_joined'), { n: facts.churchLifeJoins.length })}
        </button>
        {oneOffRows('churchLife')}
        <button
          type="button"
          className={rowButton}
          onClick={() =>
            onShow({ kind: 'people', title: t('semester_review.church_students'), subtitle: termLabel(term), people: facts.churchStudents })
          }
        >
          {fill(t('semester_review.church_students_row'), { n: facts.churchStudents.length })}
        </button>
      </>
    );
  } else if (sectionKey === 'trainees') {
    known = (
      <>
        {pairRows()}
        {weeklyRows()}
        {facts.trainees.some((r) => r.contacts) ? (
          facts.trainees.map((r) => (
            <button
              key={r.uid}
              type="button"
              className={rowButton}
              onClick={() => onShow({ kind: 'contacts', title: r.name, subtitle: termLabel(term), items: r.items })}
            >
              {fill(t('semester_review.trainee_line'), { name: r.name, n: r.contacts, people: r.people, students: r.students })}
            </button>
          ))
        ) : (
          <p className="text-sm text-on-surface-variant px-3">{t('semester_review.no_trainee_contacts')}</p>
        )}
      </>
    );
  } else if (sectionKey === 'community') {
    // The local saints' visits, the ones not seen, the contacts, and the
    // prayers carried for them (#2149).
    const visitedPeople = [
      ...new Map(facts.communityVisits.flatMap((visit) => visit.people.map((p) => [p.id, p] as const))).values(),
    ];
    const whoWent = [...new Set(facts.communityVisits.map((visit) => visit.by).filter(Boolean))];
    const raisedPrayers = facts.communityPrayers.filter((prayer) => prayer.raisedThisTerm);
    const answeredPrayers = facts.communityPrayers.filter((prayer) => prayer.answeredThisTerm);
    const prayingFor = new Set(raisedPrayers.map((prayer) => prayer.contactId)).size;
    const hasCommunity =
      facts.community.length > 0 ||
      facts.communityVisits.length > 0 ||
      facts.saintsNotVisited.length > 0 ||
      facts.communityPrayers.length > 0;
    known = hasCommunity ? (
      <>
        {facts.communityVisits.length > 0 && (
          <button
            type="button"
            className={rowButton}
            onClick={() =>
              onShow({ kind: 'people', title: t('semester_review.community_visits'), subtitle: termLabel(term), people: visitedPeople })
            }
          >
            {fill(t('semester_review.community_visits'), {
              n: facts.communityVisits.length,
              people: visitedPeople.length,
            })}
            {whoWent.length > 0 && (
              <span className="block text-xs text-on-surface-variant">
                {fill(t('semester_review.community_visits_by'), { by: whoWent.join(', ') })}
              </span>
            )}
          </button>
        )}
        {facts.saintsNotVisited.length > 0 && (
          <button
            type="button"
            className={rowButton}
            onClick={() =>
              onShow({
                kind: 'people',
                title: t('semester_review.community_not_visited'),
                subtitle: termLabel(term),
                people: facts.saintsNotVisited,
              })
            }
          >
            {fill(t('semester_review.community_not_visited'), { n: facts.saintsNotVisited.length })}
          </button>
        )}
        {facts.community.length > 0 && (
          <button
            type="button"
            className={rowButton}
            onClick={() => onShow({ kind: 'contacts', title, subtitle: termLabel(term), items: facts.communityItems })}
          >
            {fill(t('semester_review.community_row'), { n: facts.community.length })}
            <span className="block text-xs text-on-surface-variant">
              {facts.community
                .slice(0, 8)
                .map((r) => `${r.name} (${r.contacts})`)
                .join(', ')}
            </span>
          </button>
        )}
        {facts.communityPrayers.length > 0 && (
          <div className="px-3 py-2" data-testid="semester-community-prayers">
            {raisedPrayers.length > 0 && (
              <p className="text-sm text-on-surface">
                {fill(t('semester_review.community_prayers'), { n: raisedPrayers.length, people: prayingFor })}
              </p>
            )}
            {answeredPrayers.length > 0 && (
              <p className="text-xs text-on-surface-variant">
                {fill(t('semester_review.community_prayers_answered'), { n: answeredPrayers.length })}
              </p>
            )}
            <ul className="mt-1 space-y-1">
              {facts.communityPrayers.map((prayer) => (
                <li key={prayer.id} className="text-xs text-on-surface-variant">
                  <span className="text-on-surface">
                    {fill(t('semester_review.community_prayer_line'), { name: prayer.name, burden: prayer.burden })}
                  </span>
                  {prayer.answeredOn && (
                    <span className="block">
                      {fill(t('semester_review.community_prayer_answered'), { day: dayLabel(prayer.answeredOn) })}
                    </span>
                  )}
                  {prayer.answer && <span className="block italic">{prayer.answer}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {oneOffRows('community')}
      </>
    ) : (
      <p className="text-sm text-on-surface-variant px-3">{t('semester_review.no_community')}</p>
    );
  } else if (sectionKey === 'misc') {
    // The calendar's one-offs that belong to no other section, above the notes
    // the team keeps (spring break trip, newsletter, the month's activities),
    // grouped by month and folded like Coordination's (#2175).
    const miscRows = facts.oneOffs.filter((ev) => ev.section === 'misc');
    known = miscRows.length ? <div data-testid="semester-oneoffs-misc">{oneOffTimeline(miscRows)}</div> : null;
  }

  const last = lastNotes?.trim();
  const lastTitle = fill(t('semester_review.section_last'), { term: termLabel(lastTerm) });
  const save = (markdown: string) =>
    by ? saveReviewSection(db, termId(term), sectionKey, { notes: markdown, pins }, by) : Promise.resolve();
  // A pin is the other half of the same section doc, so it writes the notes as
  // they stand: the document is never left with one without the other.
  const setPin = async (insight: Insight, pin: boolean) => {
    if (!by) return;
    setPinState('idle');
    try {
      await (pin ? onPin(insight) : onUnpin(insight));
    } catch {
      setPinState('failed');
    }
  };
  const notesState = useNotesSections(notes ?? '', save);
  const lastSections = React.useMemo(() => parseNotesSections(last ?? ''), [last]);
  const [copyState, setCopyState] = React.useState<'idle' | 'failed'>('idle');
  const copyFromLast = (sections: Parameters<typeof notesState.append>[0]) => {
    setCopyState('idle');
    notesState.append(sections).catch(() => setCopyState('failed'));
  };

  const factsFirst = FACTS_FIRST.has(sectionKey);
  const insightsBlock = insights.length > 0 && (
    <div className="mb-4" data-testid={`semester-insights-${sectionKey}`}>
      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">
        {t('semester_review.insights_heading')}
      </p>
      <div className="space-y-2">
        {insights.map((insight) => (
          <InsightCard
            key={insight.id}
            insight={insight}
            canPin={!presenting}
            pinned={pins.includes(insight.id)}
            onShow={() => onShowInsight(insight)}
            onPin={() => void setPin(insight, true)}
            onUnpin={() => void setPin(insight, false)}
          />
        ))}
      </div>
    </div>
  );

  const notesBlock = (
    <>
      {pinState === 'failed' && (
        <p className="mb-2 text-[11px] text-error" role="alert">
          {t('semester_review.save_failed')}
        </p>
      )}
      {presenting && (
        <span className="block text-xs font-medium text-on-surface-variant mb-1">{t('semester_review.section_notes')}</span>
      )}
      {pinned.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-1.5" data-testid={`semester-pins-${sectionKey}`} aria-label={t('semester_review.insights_pinned_heading')}>
          {pinned.map(({ id, insight }, index) => {
            const sentence = insight ? insightSentence(insight, t) : t('semester_review.insight_pin_stale');
            return (
              <li
                key={id}
                title={sentence}
                className={cn(
                  'inline-flex max-w-full items-center gap-1.5 rounded-full bg-surface-variant px-2.5 py-1 text-[12px]',
                  insight ? 'text-on-surface' : 'text-on-surface-variant italic',
                )}
              >
                <span className="shrink-0 text-[11px] font-semibold tabular-nums text-on-surface-variant" aria-hidden="true">
                  {index + 1}
                </span>
                <span className="line-clamp-2 min-w-0">{sentence}</span>
                {!presenting && (
                  <button
                    type="button"
                    onClick={() => void (insight ? setPin(insight, false) : unpinById(id))}
                    aria-label={`${t('semester_review.insight_unpin')}: ${sentence}`}
                    className="shrink-0 rounded-full p-0.5 text-on-surface-variant hover:bg-on-surface/10 hover:text-on-surface print:hidden"
                  >
                    <X className="w-3 h-3" aria-hidden="true" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {presenting ? (
        <div
          className="bdoc-prose-viewer rounded-[14px] border border-outline-variant bg-background px-3 py-2"
          data-testid={`semester-notes-${sectionKey}`}
        >
          {notes?.trim() ? (
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{notes}</ReactMarkdown>
          ) : (
            <p className="text-on-surface-variant">{t('semester_review.section_notes_none')}</p>
          )}
        </div>
      ) : (
        <CurrentNotes state={notesState} notes={notes ?? ''} sectionKey={sectionKey} label={title} term={termLabel(term)} />
      )}
    </>
  );

  const factsBlock = (
    <div className="rounded-[14px] bg-surface-variant p-3" data-testid={`semester-facts-${sectionKey}`}>
      <p className="px-1 text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">
        {t('semester_review.facts_heading')}
      </p>
      <div className="mt-1">
        {known ?? <p className="text-sm text-on-surface-variant px-3">{t('semester_review.facts_none')}</p>}
      </div>
    </div>
  );

  // Last term's notes, as sub-sections. The meeting folds them away until the
  // team opens them, and only reads them.
  const lastCards = (
    <LastNotes
      sections={lastSections}
      current={notesState.items}
      term={termLabel(term)}
      onCopy={presenting ? undefined : copyFromLast}
    />
  );
  const lastBlock = !last ? null : foldLast ? (
    <details className="rounded-[14px] border border-outline-variant p-3 print:hidden" data-testid={`semester-last-${sectionKey}`}>
      <summary className="cursor-pointer select-none px-1 text-xs font-semibold text-on-surface">{lastTitle}</summary>
      <div className="mt-2 space-y-2">{lastCards}</div>
    </details>
  ) : (
    <section
      className="space-y-2 rounded-[16px] border border-outline-variant p-3"
      aria-label={lastTitle}
      data-testid={`semester-last-${sectionKey}`}
    >
      <div className="flex items-start justify-between gap-2 px-1">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-on-surface">{lastTitle}</p>
          <p className="text-[11px] text-on-surface-variant">{t('semester_review.section_last_sub')}</p>
        </div>
        {!presenting && (
          <button
            type="button"
            onClick={() => setComparing(true)}
            className="h-8 shrink-0 px-3 rounded-[12px] border border-outline-variant text-[13px] font-medium text-on-surface hover:bg-surface-variant"
          >
            {t('semester_review.compare')}
          </button>
        )}
      </div>
      {copyState === 'failed' && (
        <p className="text-[11px] text-error" role="alert">
          {t('semester_review.save_failed')}
        </p>
      )}
      {lastCards}
    </section>
  );

  // Beside the notes in the default layout: the facts and last term's notes as
  // two tabs, the facts first. Printing shows both.
  const tabs = [
    { key: 'facts' as const, label: t('semester_review.facts_heading'), body: factsBlock },
    {
      key: 'last' as const,
      label: fill(t('semester_review.section_last_count'), { term: termLabel(lastTerm), n: lastSections.length }),
      body: lastBlock,
    },
  ];
  const tabId = (key: string) => `semester-beside-${sectionKey}-${key}`;
  const besideTabs = (
    <>
      <div
        role="tablist"
        aria-label={t('semester_review.beside_notes')}
        className="grid grid-cols-2 gap-1 rounded-[14px] bg-surface-variant p-1 print:hidden"
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          const next = besideTab === 'facts' ? 'last' : 'facts';
          setBesideTab(next);
          document.getElementById(`${tabId(next)}-tab`)?.focus();
        }}
      >
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            id={`${tabId(tab.key)}-tab`}
            aria-selected={besideTab === tab.key}
            aria-controls={`${tabId(tab.key)}-panel`}
            tabIndex={besideTab === tab.key ? 0 : -1}
            onClick={() => setBesideTab(tab.key)}
            className={cn(
              'min-h-9 rounded-[10px] px-2 py-1.5 text-[13px] font-medium transition-colors',
              besideTab === tab.key ? 'bg-background text-on-surface shadow-sm' : 'text-on-surface-variant hover:text-on-surface',
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {tabs.map((tab) => (
        <div
          key={tab.key}
          role="tabpanel"
          id={`${tabId(tab.key)}-panel`}
          aria-labelledby={`${tabId(tab.key)}-tab`}
          hidden={besideTab !== tab.key}
          // `!` overrides the `hidden` attribute Tailwind makes !important.
          className="print:block!"
        >
          {tab.body}
        </div>
      ))}
    </>
  );

  if (comparing && last && !presenting) {
    return (
      <CompareView
        sectionTitle={title}
        currentLabel={termLabel(term)}
        previousLabel={termLabel(lastTerm)}
        current={notes}
        previous={last}
        onCopy={save}
        onBack={() => setComparing(false)}
      />
    );
  }

  return (
    <section
      className="break-inside-avoid"
      data-testid={`semester-section-${sectionKey}`}
      aria-labelledby={`semester-section-${sectionKey}`}
    >
      <h2 id={`semester-section-${sectionKey}`} className="text-xl font-semibold text-on-surface mb-3">
        {title}
      </h2>
      {factsFirst ? (
        <>
          {insightsBlock}
          <div className="mb-5">{factsBlock}</div>
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
            <div className="min-w-0">{notesBlock}</div>
            <aside className="min-w-0 space-y-3">{lastBlock}</aside>
          </div>
        </>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
          <div className="min-w-0">
            {insightsBlock}
            {notesBlock}
          </div>
          <aside className="min-w-0 space-y-3">
            {last && !foldLast ? (
              besideTabs
            ) : (
              <>
                {factsBlock}
                {lastBlock}
              </>
            )}
          </aside>
        </div>
      )}
    </section>
  );
}
