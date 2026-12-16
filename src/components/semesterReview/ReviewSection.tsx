import React from 'react';
import { Check, X } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { db, rtdb } from '../../lib/firebase';
import { useLanguage } from '../LanguageProvider';
import { saveReviewSection, saveReviewSectionNotes } from '../../lib/data/semesterReview';
import { liveUserFor, reviewLiveDocId, useLiveReviewDoc } from '../../lib/reviewCollab';
import { seedLiveItems } from '../../lib/liveNotesSections';
import { termId, termLabel, type Term } from '../../lib/semesterReview';
import { cn } from '../../lib/utils';
import { insightSentence } from '../../lib/semesterReviewInsights';
import { remarkHighlight } from '../../lib/highlightMarkdown';
import { formatMinutes } from '../../lib/semesterReviewSections';
import type { Insight, OneOffRow, OneOffSection, SectionFacts, SectionKey, TodoRow, TraineePairRow } from '../../lib/semesterReviewSections';
import type { ReviewDetailContent } from './ReviewDetail';
import InsightCard from './InsightCard';
import LiveBadge from './LiveBadge';
import { CurrentNotes, LastNotes, useLiveNotesSections, useNotesSections } from './NotesSections';
import { copiedTitle, hasSectionTitle, parseLastNotesSections, type NotesSection } from '../../lib/notesSections';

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

/** The Coordination timeline reads this many rows before it folds. */
const ONE_OFF_LIMIT = 10;

/** A table's column heading, shared by the Campus table and the pairs matrix. */
const TABLE_HEAD = 'px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant';

/** A group of facts in the panel: a small uppercase heading over its content. */
function FactGroup({ heading, children }: { heading: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mt-5 first:mt-0">
      <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">{heading}</h4>
      {children}
    </div>
  );
}

/** A count that needs the team's attention wears the amber stage tone, which
 *  holds in light and dark. */
const ATTENTION_RING = 'ring-[1.5px] ring-inset ring-stage-amber';

/** A big tabular number over a short label, on a white card. A tile that opens
 *  the people behind it is a real button; `attention` outlines one that needs
 *  action. */
function StatTile({
  value,
  label,
  onClick,
  ariaLabel,
  attention = false,
}: {
  value: number;
  label: string;
  onClick?: () => void;
  ariaLabel?: string;
  attention?: boolean;
}) {
  const className = cn(
    'min-w-0 rounded-[12px] bg-background px-3 py-2.5 text-left',
    attention && ATTENTION_RING,
    onClick && 'transition-shadow hover:shadow-md',
  );
  const body = (
    <>
      <span
        className={cn(
          'block font-serif text-2xl font-bold leading-tight tabular-nums',
          attention ? 'text-stage-amber' : 'text-on-surface',
        )}
      >
        {value}
      </span>
      <span className="block text-xs leading-snug text-on-surface-variant">{label}</span>
    </>
  );
  return onClick ? (
    <button type="button" aria-label={ariaLabel} onClick={onClick} className={className}>
      {body}
    </button>
  ) : (
    <div className={className}>{body}</div>
  );
}

/** A horizontal bar for `value` of `max`, drawn beside its label and number. */
function FactBar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-2 rounded-full bg-on-surface/10" aria-hidden="true">
      <div className="h-2 rounded-full bg-on-surface" style={{ width: `${pct}%` }} />
    </div>
  );
}

export default function ReviewSection({
  sectionKey,
  term,
  lastTerm,
  facts,
  notes,
  externalEditAt,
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
  active = true,
}: {
  sectionKey: SectionKey;
  term: Term;
  lastTerm: Term;
  facts: SectionFacts;
  notes: string | undefined;
  /** The stored notes' token of the connector's last edit, if any. */
  externalEditAt?: string;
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
  /** Whether this section is the one on screen, for presence (#2278). */
  active?: boolean;
}) {
  const { t, language } = useLanguage();
  const title = t(`semester_review.section_${sectionKey}`);
  // The side column shows the facts or last term's notes, one tab at a time.
  const [besideTab, setBesideTab] = React.useState<'facts' | 'last'>('facts');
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
      <div className="quiet-x-scroll rounded-[12px] bg-background">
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
    // Each step is a row (label, a bar against the first step, the number);
    // the button's name keeps the whole sentence.
    const stages = [
      ['met', t('semester_review.gospel_step_met'), t('semester_review.gospel_met')],
      ['second', t('semester_review.gospel_step_second'), t('semester_review.gospel_second')],
      ['came', t('semester_review.gospel_step_came'), t('semester_review.gospel_came')],
      ['regular', t('semester_review.gospel_step_regular'), t('semester_review.gospel_regular')],
    ] as const;
    return (
      <FactGroup heading={t('semester_review.gospel_heading')}>
        <ul className="space-y-0.5" data-testid="semester-gospel-funnel">
          {stages.map(([stage, label, sentence]) => {
            const people = facts.gospel[stage];
            return (
              <li key={stage}>
                <button
                  type="button"
                  aria-label={fill(sentence, { n: people.length })}
                  className="grid w-full grid-cols-[minmax(0,8rem)_minmax(0,1fr)_1.75rem] items-center gap-2 rounded-[8px] px-1 py-1 text-left text-sm text-on-surface transition-colors hover:bg-on-surface/[0.06]"
                  onClick={() => onShow({ kind: 'people', title: label, subtitle: termLabel(term), people })}
                >
                  <span>{label}</span>
                  <FactBar value={people.length} max={facts.gospel.met.length} />
                  <span className="text-right font-semibold tabular-nums">{people.length}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </FactGroup>
    );
  };

  // The one-offs the shared calendar gave this section this term, by the tag
  // on their titles; nothing when the calendar had none.
  const oneOffRows = (section: OneOffSection) => {
    const list = facts.oneOffs.filter((ev) => ev.section === section);
    if (!list.length) return null;
    return (
      <FactGroup heading={t('semester_review.oneoffs_heading')}>
        <ul
          className="divide-y divide-outline-variant/60 rounded-[12px] bg-background text-sm"
          data-testid={`semester-oneoffs-${section}`}
        >
          {list.map((ev) => (
            <li key={ev.id} className="flex items-baseline gap-2.5 px-3 py-2">
              <span className="w-12 shrink-0 text-xs font-semibold text-on-surface-variant">{dayLabel(ev.day)}</span>
              <span className="min-w-0 flex-1 font-medium text-on-surface">{ev.title}</span>
              {ev.location && <span className="min-w-0 truncate text-xs text-on-surface-variant">{ev.location}</span>}
            </li>
          ))}
        </ul>
      </FactGroup>
    );
  };

  // Each Club Rush day this term: the sign-ups its table brought, how far they
  // went, and who worked it (#2144). Nothing when the term held none, so no
  // zero row stands in for a day that never happened.
  const clubRushRows = () => {
    if (!facts.clubRush.length) return null;
    return (
      <ul className="mt-5 space-y-5" data-testid="semester-club-rush">
        {facts.clubRush.map((rush) => (
          <li key={rush.day}>
            <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">
              {fill(t('semester_review.club_rush_day'), { date: dayLabel(rush.day) })}
            </h4>
            <div className="grid grid-cols-3 gap-2">
              <StatTile value={rush.signedUp.length} label={t('semester_review.club_rush_tile_signed')} />
              <StatTile value={rush.second.length} label={t('semester_review.club_rush_tile_second')} />
              <StatTile value={rush.came.length} label={t('semester_review.club_rush_tile_came')} />
            </div>
            {rush.helped.length > 0 && (
              <p className="mt-1.5 text-xs text-on-surface-variant">
                {fill(t('semester_review.club_rush_helped'), { names: rush.helped.join(', ') })}
              </p>
            )}
          </li>
        ))}
      </ul>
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
            className="ml-3 mt-2 h-8 rounded-[10px] border border-outline-variant px-3 text-[12px] font-medium text-on-surface hover:bg-surface-variant"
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

  // The term's pairs, one card each (#2145, #2175): who they are and what they
  // founded, a tile per step with its count (a tile opens exactly its people),
  // and what is waiting to be asked. Every step any pair carries is a tile on
  // every card, so pairs compare step by step.
  const pairRows = () => {
    if (!facts.traineePairs.length) {
      return <p className="text-sm text-on-surface-variant">{t('semester_review.no_trainee_pairs')}</p>;
    }
    // The steps in the order they first appear, so no pair's people are hidden
    // by another pair's stage list (#2175).
    const columns = [
      ...new Map(facts.traineePairs.flatMap((pair) => pair.stages.map((cell) => [cell.stageId, cell.label] as const))),
    ].map(([stageId, label]) => ({ stageId, label }));
    return (
      <FactGroup heading={t('semester_review.pairs_by_stage_heading')}>
        <div className="space-y-2" data-testid="semester-trainee-pairs">
          {facts.traineePairs.map((pair) => {
            const names = pair.names.join(' & ');
            const subtitle = `${names} · ${termLabel(term)}`;
            const toAsk = toAskParts(pair);
            const tiles = [
              ...columns.map((column) => ({
                key: column.stageId,
                label: column.label,
                people: pair.stages.find((cell) => cell.stageId === column.stageId)?.people ?? [],
              })),
              { key: 'unplaced', label: t('semester_review.not_on_step'), people: pair.unplaced },
            ];
            return (
              <article key={pair.id} className="rounded-[12px] bg-background p-3" data-testid="semester-trainee-pair">
                <div className="flex items-baseline justify-between gap-2">
                  <h5 className="min-w-0 text-sm font-semibold text-on-surface">{names}</h5>
                  {pair.sharePct !== null && (
                    <span className="shrink-0 text-xs text-on-surface-variant">
                      {fill(t('semester_review.trainee_pair_share'), { pct: pair.sharePct })}
                    </span>
                  )}
                </div>
                <p className="mb-2.5 mt-0.5 text-xs text-on-surface-variant">
                  {fill(t('semester_review.trainee_pair_founded'), { people: pair.founded, contacts: pair.contacts })}
                  {pair.followUpDays !== null &&
                    ` · ${fill(t('semester_review.trainee_pair_follow_up'), { days: pair.followUpDays })}`}
                </p>
                <div className="grid grid-cols-[repeat(auto-fit,minmax(4.75rem,1fr))] gap-1">
                  {tiles.map((tile) => {
                    const stalled = tile.label === pair.stallStage;
                    const className = cn(
                      'min-w-0 rounded-[8px] px-2 py-1.5 text-left',
                      stalled ? 'bg-on-surface text-background' : 'bg-surface-variant text-on-surface',
                    );
                    const body = (
                      <>
                        <span className="block text-base font-semibold tabular-nums">{tile.people.length}</span>
                        <span
                          className={cn(
                            'block break-words text-[11px] leading-tight',
                            stalled ? 'text-background' : 'text-on-surface-variant',
                          )}
                        >
                          {tile.label}
                        </span>
                      </>
                    );
                    return tile.people.length ? (
                      <button
                        key={tile.key}
                        type="button"
                        aria-label={fill(t('semester_review.trainee_pair_cell'), {
                          names,
                          stage: tile.label,
                          n: tile.people.length,
                        })}
                        onClick={() => onShow({ kind: 'people', title: tile.label, subtitle, people: tile.people })}
                        className={cn(className, 'transition-shadow hover:shadow-md')}
                      >
                        {body}
                      </button>
                    ) : (
                      <div key={tile.key} className={className}>
                        {body}
                      </div>
                    );
                  })}
                </div>
                {(pair.stallStage || pair.quiet.length > 0) && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5 text-xs">
                    {pair.stallStage && (
                      <span className="rounded-full bg-surface-variant px-2.5 py-0.5 text-on-surface">
                        {fill(t('semester_review.trainee_pair_stall'), { stage: pair.stallStage })}
                      </span>
                    )}
                    {pair.quiet.length > 0 && (
                      <span className="rounded-full bg-stage-amber-soft px-2.5 py-0.5 font-medium text-stage-amber">
                        {fill(t('semester_review.trainee_pair_quiet'), { n: pair.quiet.length })}
                      </span>
                    )}
                  </div>
                )}
                {toAsk.length > 0 && (
                  <p
                    className="mt-2.5 border-t border-outline-variant/60 pt-2 text-xs text-on-surface"
                    data-testid="semester-trainee-toask"
                  >
                    <span className="font-semibold">{t('semester_review.trainee_toask_heading')}</span>
                    {': '}
                    {toAsk.join(' · ')}
                  </p>
                )}
              </article>
            );
          })}
        </div>
      </FactGroup>
    );
  };

  // The weekly checks moved from Coordination (#2145): what the Trainees
  // logged, added, and never came back to. The last one needs action.
  const weeklyRows = () => (
    <FactGroup heading={t('semester_review.trainee_weekly_heading')}>
      <div className="grid grid-cols-3 gap-2" data-testid="semester-trainee-weekly">
        <StatTile value={facts.traineeWeekly.contacts} label={t('semester_review.trainee_weekly_tile_contacts')} />
        <StatTile value={facts.traineeWeekly.newPeople} label={t('semester_review.trainee_weekly_tile_new')} />
        <StatTile
          value={facts.traineeWeekly.addedNeverFollowedUp}
          label={t('semester_review.trainee_weekly_tile_never')}
          attention={facts.traineeWeekly.addedNeverFollowedUp > 0}
        />
      </div>
    </FactGroup>
  );

  // Each Trainee's contacts as a small table; a name opens their contacts.
  const traineeTable = () => (
    <FactGroup heading={t('semester_review.trainees_by_heading')}>
      {facts.trainees.some((r) => r.contacts) ? (
        <div className="quiet-x-scroll rounded-[12px] bg-background">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                <th scope="col" className={cn(TABLE_HEAD, 'pl-3')}>{t('semester_review.trainee_table_trainee')}</th>
                <th scope="col" className={cn(TABLE_HEAD, 'text-right')}>{t('semester_review.trainee_table_contacts')}</th>
                <th scope="col" className={cn(TABLE_HEAD, 'text-right')}>{t('semester_review.trainee_table_people')}</th>
                <th scope="col" className={cn(TABLE_HEAD, 'pr-3 text-right')}>{t('semester_review.trainee_table_students')}</th>
              </tr>
            </thead>
            <tbody>
              {facts.trainees.map((r) => (
                <tr key={r.uid} className="border-t border-outline-variant/60">
                  <th scope="row" className="py-2 pl-3 pr-2 text-left font-medium">
                    <button
                      type="button"
                      className="text-left text-on-surface hover:underline"
                      onClick={() => onShow({ kind: 'contacts', title: r.name, subtitle: termLabel(term), items: r.items })}
                    >
                      {r.name}
                    </button>
                  </th>
                  <td className="px-2 py-2 text-right font-semibold tabular-nums">{r.contacts}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{r.people}</td>
                  <td className="py-2 pl-2 pr-3 text-right tabular-nums">{r.students}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-on-surface-variant">{t('semester_review.no_trainee_contacts')}</p>
      )}
    </FactGroup>
  );

  // Each teammate's contacts on the campus days, and their meet-ups, so a low
  // count is read beside the appointments behind it. Time shows only where a
  // meet-up carries a length.
  const teamDaysTable = () => {
    const timed = facts.teamDays.some((r) => r.timedMeetups > 0);
    return (
      <FactGroup heading={t('semester_review.team_days_heading')}>
        {facts.teamDays.length ? (
          <>
            <div className="quiet-x-scroll rounded-[12px] bg-background" data-testid="semester-team-days">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left">
                    <th scope="col" className={cn(TABLE_HEAD, 'pl-3')}>{t('semester_review.team_days_teammate')}</th>
                    <th scope="col" className={cn(TABLE_HEAD, 'text-right')}>{t('semester_review.team_days_contacts')}</th>
                    <th scope="col" className={cn(TABLE_HEAD, 'text-right')}>{t('semester_review.team_days_tue')}</th>
                    <th scope="col" className={cn(TABLE_HEAD, 'text-right')}>{t('semester_review.team_days_wed')}</th>
                    <th scope="col" className={cn(TABLE_HEAD, timed ? 'text-right' : 'pr-3 text-right')}>
                      {t('semester_review.team_days_meetups')}
                    </th>
                    {timed && (
                      <th scope="col" className={cn(TABLE_HEAD, 'pr-3 text-right')}>{t('semester_review.team_days_time_col')}</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {facts.teamDays.map((r) => (
                    <tr key={r.uid} className="border-t border-outline-variant/60">
                      <th scope="row" className="py-2 pl-3 pr-2 text-left font-medium">
                        <button
                          type="button"
                          className="text-left text-on-surface hover:underline"
                          onClick={() => onShow({ kind: 'contacts', title: r.name, subtitle: termLabel(term), items: r.items })}
                        >
                          {r.name}
                        </button>
                      </th>
                      <td className="px-2 py-2 text-right font-semibold tabular-nums">{r.contacts}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{r.tuesday}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{r.wednesday}</td>
                      <td className={cn('py-2 pl-2 text-right tabular-nums', timed ? 'pr-2' : 'pr-3')}>{r.meetups}</td>
                      {timed && (
                        <td className="py-2 pl-2 pr-3 text-right tabular-nums">
                          {r.timedMeetups
                            ? fill(t('semester_review.team_days_time_of'), {
                                time: formatMinutes(r.meetupMinutes),
                                n: r.timedMeetups,
                              })
                            : '—'}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!timed && <p className="mt-1.5 text-xs text-on-surface-variant">{t('semester_review.team_days_no_time')}</p>}
          </>
        ) : (
          <p className="text-sm text-on-surface-variant">{t('semester_review.no_team_contacts')}</p>
        )}
      </FactGroup>
    );
  };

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
                    className="mt-0.5 shrink-0 rounded-[6px] border border-outline-variant p-1 text-on-surface-variant hover:bg-on-surface/[0.06]"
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
        <FactGroup heading={t('semester_review.campus_meetings_heading')}>{campusRows()}</FactGroup>
        {teamDaysTable()}
        {clubRushRows()}
        {gospelRows()}
        {oneOffRows('campus')}
      </>
    );
  } else if (sectionKey === 'churchLife') {
    // The students the church life counts and who is in no group, then the
    // small groups' Fridays and each listed student's share of them (#2147).
    // Services, prophesying and prayer meetings are the section's notes.
    const showPeople = (label: string, people: typeof facts.churchStudents) =>
      onShow({ kind: 'people', title: label, subtitle: termLabel(term), people });
    known = (
      <>
        <FactGroup heading={t('semester_review.church_students_heading')}>
          <div className="grid grid-cols-2 gap-2">
            <StatTile
              value={facts.churchStudents.length}
              label={t('semester_review.church_tile_students')}
              ariaLabel={fill(t('semester_review.church_students_row'), { n: facts.churchStudents.length })}
              onClick={() => showPeople(t('semester_review.church_students'), facts.churchStudents)}
            />
            {facts.smallGroups.length > 0 && (
              <StatTile
                value={facts.smallGroupCame.length}
                label={t('semester_review.church_tile_came')}
                ariaLabel={fill(t('semester_review.small_group_came'), { n: facts.smallGroupCame.length })}
                onClick={() => showPeople(t('semester_review.church_tile_came'), facts.smallGroupCame)}
              />
            )}
            <StatTile
              value={facts.churchLifeJoins.length}
              label={t('semester_review.church_tile_joined')}
              ariaLabel={fill(t('semester_review.church_joined'), { n: facts.churchLifeJoins.length })}
              onClick={() => showPeople(t('semester_review.church_tile_joined'), facts.churchLifeJoins)}
            />
            {facts.smallGroups.length > 0 && (
              <StatTile
                value={facts.studentsInNoGroup.length}
                label={t('semester_review.church_tile_no_group')}
                ariaLabel={fill(t('semester_review.church_no_group'), { n: facts.studentsInNoGroup.length })}
                attention={facts.studentsInNoGroup.length > 0}
                onClick={() => showPeople(t('semester_review.church_tile_no_group'), facts.studentsInNoGroup)}
              />
            )}
          </div>
        </FactGroup>
        <FactGroup heading={t('semester_review.small_groups_heading')}>
          {facts.smallGroups.length ? (
            <div className="space-y-2">
              {facts.smallGroups.map((group) => (
                <article key={group.name} className="rounded-[12px] bg-background p-3" data-testid="semester-small-group">
                  <button
                    type="button"
                    aria-label={fill(t('semester_review.small_group_line'), {
                      name: group.name,
                      n: group.meetings.length,
                      students: group.students.length,
                    })}
                    className="flex w-full items-baseline justify-between gap-2 text-left"
                    onClick={() =>
                      onShow({ kind: 'meetings', title: group.name, subtitle: termLabel(term), meetings: group.meetings })
                    }
                  >
                    <span className="min-w-0 text-sm font-semibold text-on-surface hover:underline">{group.name}</span>
                    <span className="shrink-0 text-xs text-on-surface-variant">
                      {fill(t('semester_review.small_group_meta'), {
                        n: group.meetings.length,
                        students: group.students.length,
                      })}
                    </span>
                  </button>
                  {group.students.length > 0 && (
                    <ul className="mt-2.5 space-y-1.5 text-sm">
                      {group.students.map((student) => (
                        <li
                          key={student.id}
                          className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)_3.25rem] items-center gap-2"
                        >
                          <span className="truncate text-on-surface">{student.name}</span>
                          <FactBar value={student.came} max={student.of} />
                          <span className="text-right text-xs tabular-nums text-on-surface-variant">
                            {fill(t('semester_review.small_group_attendance'), { came: student.came, of: student.of })}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </article>
              ))}
            </div>
          ) : (
            <p className="text-sm text-on-surface-variant">{t('semester_review.no_small_groups')}</p>
          )}
        </FactGroup>
        {oneOffRows('churchLife')}
      </>
    );
  } else if (sectionKey === 'trainees') {
    known = (
      <>
        {weeklyRows()}
        {pairRows()}
        {traineeTable()}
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
    const reached = facts.community.slice(0, 8);
    const mostContacts = Math.max(0, ...facts.community.map((r) => r.contacts));
    const hasCommunity =
      facts.community.length > 0 ||
      facts.communityVisits.length > 0 ||
      facts.saintsNotVisited.length > 0 ||
      facts.communityPrayers.length > 0;
    known = hasCommunity ? (
      <>
        {(facts.communityVisits.length > 0 || facts.saintsNotVisited.length > 0) && (
          <FactGroup heading={t('semester_review.community_visits_heading')}>
            <div className="grid grid-cols-3 gap-2">
              {facts.communityVisits.length > 0 && (
                <>
                  <StatTile value={facts.communityVisits.length} label={t('semester_review.community_tile_visits')} />
                  <StatTile
                    value={visitedPeople.length}
                    label={t('semester_review.community_tile_visited')}
                    ariaLabel={fill(t('semester_review.community_visits'), {
                      n: facts.communityVisits.length,
                      people: visitedPeople.length,
                    })}
                    onClick={() =>
                      onShow({
                        kind: 'people',
                        title: t('semester_review.community_tile_visited'),
                        subtitle: termLabel(term),
                        people: visitedPeople,
                      })
                    }
                  />
                </>
              )}
              {facts.saintsNotVisited.length > 0 && (
                <StatTile
                  value={facts.saintsNotVisited.length}
                  label={t('semester_review.community_tile_not_visited')}
                  ariaLabel={fill(t('semester_review.community_not_visited'), { n: facts.saintsNotVisited.length })}
                  attention
                  onClick={() =>
                    onShow({
                      kind: 'people',
                      title: t('semester_review.community_tile_not_visited'),
                      subtitle: termLabel(term),
                      people: facts.saintsNotVisited,
                    })
                  }
                />
              )}
            </div>
            {whoWent.length > 0 && (
              <p className="mt-1.5 text-xs text-on-surface-variant">
                {fill(t('semester_review.community_visits_by'), { by: whoWent.join(', ') })}
              </p>
            )}
          </FactGroup>
        )}
        {facts.community.length > 0 && (
          <FactGroup heading={fill(t('semester_review.community_reached_heading'), { n: facts.community.length })}>
            <div className="rounded-[12px] bg-background p-3 text-sm">
              <ul className="space-y-1.5">
                {reached.map((r) => (
                  <li key={r.id} className="grid grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)_1.5rem] items-center gap-2">
                    <span className="truncate text-on-surface">{r.name}</span>
                    <FactBar value={r.contacts} max={mostContacts} />
                    <span className="text-right font-semibold tabular-nums text-on-surface">{r.contacts}</span>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="mt-2 py-1 text-xs font-medium text-on-surface-variant underline hover:text-on-surface"
                onClick={() => onShow({ kind: 'contacts', title, subtitle: termLabel(term), items: facts.communityItems })}
              >
                {fill(t('semester_review.community_see_all'), { n: facts.community.length })}
              </button>
            </div>
          </FactGroup>
        )}
        {facts.communityPrayers.length > 0 && (
          <FactGroup heading={t('semester_review.community_prayers_heading')}>
            <div data-testid="semester-community-prayers">
              {raisedPrayers.length > 0 && (
                <p className="mb-2 text-sm text-on-surface">
                  {fill(t('semester_review.community_prayers'), { n: raisedPrayers.length, people: prayingFor })}
                  {answeredPrayers.length > 0 && (
                    <>
                      {' · '}
                      <span className="font-semibold">
                        {fill(t('semester_review.community_prayers_answered'), { n: answeredPrayers.length })}
                      </span>
                    </>
                  )}
                </p>
              )}
              {raisedPrayers.length === 0 && answeredPrayers.length > 0 && (
                <p className="mb-2 text-sm font-semibold text-on-surface">
                  {fill(t('semester_review.community_prayers_answered'), { n: answeredPrayers.length })}
                </p>
              )}
              <ul className="space-y-1.5">
                {facts.communityPrayers.map((prayer) => (
                  <li key={prayer.id} className="rounded-[12px] bg-background px-3 py-2.5">
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 text-sm font-semibold text-on-surface">{prayer.name}</span>
                      <span
                        className={cn(
                          'shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold',
                          prayer.answeredOn
                            ? 'bg-stage-teal-soft text-stage-teal'
                            : 'bg-surface-variant text-on-surface-variant',
                        )}
                      >
                        {prayer.answeredOn
                          ? fill(t('semester_review.community_prayer_answered_chip'), { day: dayLabel(prayer.answeredOn) })
                          : t('semester_review.community_prayer_open')}
                      </span>
                    </div>
                    <p className="mt-0.5 text-sm text-on-surface">{prayer.burden}</p>
                    {prayer.answer && <p className="mt-1 text-xs italic text-on-surface-variant">{prayer.answer}</p>}
                  </li>
                ))}
              </ul>
            </div>
          </FactGroup>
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
  // Live co-editing: the section's notes are a live doc that every Full-timer
  // with the page open writes in together, saved back to the stored copy.
  const live = useLiveReviewDoc({
    rtdb,
    docId: by && !presenting ? reviewLiveDocId(termId(term), 'section', sectionKey) : null,
    seed: (doc) => seedLiveItems(doc, notes ?? ''),
    reseed: (doc) => seedLiveItems(doc, notes ?? ''),
    externalEditAt,
    storedEmpty: !notes?.trim(),
    me: by,
    active,
  });
  const byUid = by?.uid;
  const byName = by?.name ?? null;
  const liveUser = React.useMemo(() => (byUid ? liveUserFor({ uid: byUid, name: byName }) : null), [byUid, byName]);
  const saveLive = (markdown: string) =>
    by ? saveReviewSectionNotes(db, termId(term), sectionKey, markdown, by) : Promise.resolve();
  const singleState = useNotesSections(notes ?? '', save);
  const liveState = useLiveNotesSections(live.doc, notes ?? '', saveLive);
  const notesState = live.doc ? liveState : singleState;
  const lastSections = React.useMemo(() => parseLastNotesSections(last ?? ''), [last]);
  const [copyState, setCopyState] = React.useState<'idle' | 'failed'>('idle');
  const copyFromLast = (sections: Parameters<typeof notesState.append>[0]) => {
    setCopyState('idle');
    notesState.append(sections).catch(() => setCopyState('failed'));
  };
  const shownLast = (section: NotesSection) =>
    section.title || t('semester_review.notes_fallback_title');
  const lastCopiedFromNote = fill(t('semester_review.notes_copied_from'), { term: termLabel(lastTerm) });
  const haveLast = notesState.items.map((section) => shownLast(section));
  const missingLast = lastSections.filter((section) => !hasSectionTitle(haveLast, shownLast(section), lastCopiedFromNote));
  const copyAllLast = (!presenting && missingLast.length > 0) ? (
    <button
      type="button"
      onClick={() => copyFromLast(missingLast.map((section) => ({ title: copiedTitle(shownLast(section), lastCopiedFromNote), body: section.body })))}
      className="h-8 shrink-0 whitespace-nowrap rounded-[12px] border border-outline-variant bg-background px-3 text-[12px] font-medium text-on-surface hover:bg-surface-variant"
    >
      {t('semester_review.notes_copy_all')}
    </button>
  ) : null;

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
                    className="shrink-0 rounded-full p-0.5 text-on-surface-variant hover:bg-on-surface/10 hover:text-on-surface"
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
            <ReactMarkdown remarkPlugins={[remarkGfm, remarkHighlight]}>{notes}</ReactMarkdown>
          ) : (
            <p className="text-on-surface-variant">{t('semester_review.section_notes_none')}</p>
          )}
        </div>
      ) : (
        <CurrentNotes
          state={notesState}
          notes={notes ?? ''}
          sectionKey={sectionKey}
          label={title}
          term={termLabel(term)}
          readOnly={live.state === 'connecting'}
          presence={{ awareness: live.awareness, user: liveUser }}
          badge={<LiveBadge state={live.state} awareness={live.awareness} meUid={by?.uid} testId={`semester-live-${sectionKey}`} />}
        />
      )}
    </>
  );

  const factsBlock = (
    <div className="rounded-[14px] bg-surface-variant p-3" data-testid={`semester-facts-${sectionKey}`}>
      <h3 className="px-1 text-base font-semibold text-on-surface">{t('semester_review.facts_heading')}</h3>
      <p className="px-1 text-[13px] text-on-surface-variant">
        {fill(t('semester_review.facts_caption'), { term: termLabel(term) })}
      </p>
      <div className="mt-3">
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
      fromTerm={termLabel(lastTerm)}
      onCopy={presenting || live.state === 'connecting' ? undefined : copyFromLast}
      showCopyAll={foldLast}
    />
  );
  const lastBlock = !last ? null : foldLast ? (
    <details className="rounded-[14px] border border-outline-variant p-3" data-testid={`semester-last-${sectionKey}`}>
      <summary className="cursor-pointer select-none px-1 text-xs font-semibold text-on-surface">{lastTitle}</summary>
      <div className="mt-2 space-y-2">{lastCards}</div>
    </details>
  ) : (
    <section
      className="space-y-2 rounded-[16px] border border-outline-variant p-3"
      aria-label={lastTitle}
      data-testid={`semester-last-${sectionKey}`}
    >
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-on-surface">{lastTitle}</p>
          <p className="text-[11px] text-on-surface-variant">{t('semester_review.section_last_sub')}</p>
        </div>
        {copyAllLast}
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
  // two tabs, the facts first.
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
        className="grid grid-cols-2 gap-1 rounded-[14px] bg-surface-variant p-1"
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
        >
          {tab.body}
        </div>
      ))}
    </>
  );

  return (
    <section
      className="break-inside-avoid"
      data-testid={`semester-section-${sectionKey}`}
      aria-labelledby={`semester-section-${sectionKey}`}
    >
      <h2 id={`semester-section-${sectionKey}`} className="text-xl font-semibold text-on-surface mb-3">
        {title}
      </h2>
      {/* The notes, with the insights above them, and beside them the facts
          and last term's notes; the side column widens to the design's
          ~440px where the screen allows. */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] xl:grid-cols-[minmax(0,1fr)_minmax(0,27.5rem)]">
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
    </section>
  );
}
