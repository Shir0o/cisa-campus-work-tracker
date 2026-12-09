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
import type { Insight, OneOffSection, SectionFacts, SectionKey, TodoRow } from '../../lib/semesterReviewSections';
import type { ReviewDetailContent } from './ReviewDetail';
import InsightCard from './InsightCard';
import SectionNotesEditor from './SectionNotesEditor';

// One section of the review doc after the students. The main column is the
// team's notes, with the insights the numbers hold above them and the ones the
// team pinned to the notes as live chips; the facts column holds what the app
// already knows for the section and the term before's notes, to read beside or
// start from. The Board page a review freezes into is written from the same
// numbers, pins and notes.

type By = { uid: string; name: string | null } | null;

/** Pinning (or unpinning) writes the insight's section doc; the page owns where. */
type PinAction = { (insight: Insight): Promise<void> };

/** Marks an open to-do done; the live read then drops it from the list. */
interface TodoDoneAction {
  (todo: TodoRow): Promise<void>;
}

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(String(value)), text);

export default function ReviewSection({
  sectionKey,
  term,
  lastTerm,
  facts,
  notes,
  pins,
  insights,
  lastNotes,
  by,
  onShow,
  onShowInsight,
  onPin,
  onUnpin,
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
  lastNotes: string | undefined;
  by: By;
  onShow: (detail: ReviewDetailContent) => void;
  onShowInsight: (insight: Insight) => void;
  onPin: PinAction;
  onUnpin: PinAction;
  /** Marks an open to-do done; the live read then drops it from the list. */
  onTodoDone: TodoDoneAction;
  /** Meeting mode folds last term's notes away until the team opens them. */
  foldLast?: boolean;
  /** Meeting mode reads the section: no notes editor, pins or to-dos (#2176). */
  presenting?: boolean;
}) {
  const { t, language } = useLanguage();
  const title = t(`semester_review.section_${sectionKey}`);
  // The last term's notes can sit beside the editor instead of in the facts
  // column, for reading one against the other.
  const [sideBySide, setSideBySide] = React.useState(false);
  const [pinState, setPinState] = React.useState<'idle' | 'failed'>('idle');
  const pinned = insights.filter((insight) => pins.includes(insight.id));

  const dayLabel = (day: string) =>
    new Date(`${day}T00:00:00Z`).toLocaleDateString(language, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const rowButton =
    'w-full text-left rounded-[12px] px-3 py-2 text-sm text-on-surface hover:bg-on-surface/[0.06] transition-colors';

  // Each regular campus event, with what its numbers add up to (#2143): a
  // Rhythm the term held with no attendance is a gap to flag, never zeros.
  const campusRows = () => {
    const list = facts.meetings.filter((m) => m.area === 'campus');
    if (!list.length) return <p className="text-sm text-on-surface-variant px-3">{t('semester_review.no_meetings')}</p>;
    return list.map((m) =>
      m.attendanceTaken ? (
        <button
          key={m.name}
          type="button"
          className={rowButton}
          onClick={() => onShow({ kind: 'meetings', title: m.name, subtitle: termLabel(term), meetings: m.meetings })}
        >
          {fill(t('semester_review.campus_meeting_line'), {
            name: m.name,
            n: m.meetings.length,
            avg: m.averagePerMeeting ?? 0,
            new: m.newPeople,
            returned: m.returned,
            regulars: m.regulars,
          })}
          {m.takeawayKey && (
            <span className="block text-xs text-on-surface-variant">{t(m.takeawayKey)}</span>
          )}
        </button>
      ) : (
        <p
          key={m.name}
          className="px-3 py-2 text-sm text-on-surface-variant"
          data-testid={`semester-meeting-gap-${m.name}`}
        >
          {fill(t('semester_review.meeting_no_attendance'), { name: m.name })}
        </p>
      ),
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

  const [todoState, setTodoState] = React.useState<'idle' | 'failed'>('idle');
  const markDone = async (todo: TodoRow) => {
    setTodoState('idle');
    try {
      await onTodoDone(todo);
    } catch {
      setTodoState('failed');
    }
  };

  // The term's pairs, each row's people by step, what the pair owes and how
  // fast it followed up (#2145). A stage cell opens exactly its people.
  const pairRows = () => {
    if (!facts.traineePairs.length) {
      return <p className="text-sm text-on-surface-variant px-3">{t('semester_review.no_trainee_pairs')}</p>;
    }
    return (
      <ul className="space-y-2 px-3" data-testid="semester-trainee-pairs">
        {facts.traineePairs.map((pair) => {
          const names = pair.names.join(' & ');
          const ask = pair.toAsk;
          const askParts = [
            ask.notReached ? fill(t('semester_review.trainee_toask_not_reached'), { n: ask.notReached }) : '',
            ask.ask ? fill(t('semester_review.trainee_toask_ask'), { n: ask.ask }) : '',
            ask.question ? fill(t('semester_review.trainee_toask_question'), { n: ask.question }) : '',
            ask.noReply ? fill(t('semester_review.trainee_toask_no_reply'), { n: ask.noReply }) : '',
          ].filter(Boolean);
          return (
            <li key={pair.id} className="rounded-[12px] bg-background/60 px-2.5 py-2" data-testid="semester-trainee-pair">
              <div className="text-sm font-medium text-on-surface">{names}</div>
              <div className="text-xs text-on-surface-variant">
                {fill(t('semester_review.trainee_pair_founded'), { people: pair.founded, contacts: pair.contacts })}
                {pair.sharePct !== null && ` · ${fill(t('semester_review.trainee_pair_share'), { pct: pair.sharePct })}`}
                {pair.followUpDays !== null &&
                  ` · ${fill(t('semester_review.trainee_pair_follow_up'), { days: pair.followUpDays })}`}
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {pair.stages.map((cell) => (
                  <button
                    key={cell.stageId}
                    type="button"
                    disabled={!cell.people.length}
                    aria-label={fill(t('semester_review.trainee_pair_cell'), {
                      names,
                      stage: cell.label,
                      n: cell.people.length,
                    })}
                    onClick={() =>
                      onShow({ kind: 'people', title: cell.label, subtitle: `${names} · ${termLabel(term)}`, people: cell.people })
                    }
                    className="inline-flex items-center gap-1 rounded-full border border-outline-variant px-2 py-0.5 text-[12px] text-on-surface disabled:opacity-50"
                  >
                    <span className="text-on-surface-variant">{cell.label}</span>
                    <span className="font-semibold tabular-nums">{cell.people.length}</span>
                  </button>
                ))}
                {pair.unplaced.length > 0 && (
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
                        subtitle: `${names} · ${termLabel(term)}`,
                        people: pair.unplaced,
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-full border border-outline-variant px-2 py-0.5 text-[12px] text-on-surface"
                  >
                    <span className="text-on-surface-variant">{t('semester_review.not_on_step')}</span>
                    <span className="font-semibold tabular-nums">{pair.unplaced.length}</span>
                  </button>
                )}
              </div>
              <div className="mt-1 text-xs text-on-surface-variant">
                {pair.stallStage && <span>{fill(t('semester_review.trainee_pair_stall'), { stage: pair.stallStage })}</span>}
                {pair.quiet.length > 0 && (
                  <span>{pair.stallStage ? ' · ' : ''}{fill(t('semester_review.trainee_pair_quiet'), { n: pair.quiet.length })}</span>
                )}
              </div>
              {askParts.length > 0 && (
                <div className="mt-1 text-xs text-on-surface" data-testid="semester-trainee-toask">
                  <span className="font-medium">{t('semester_review.trainee_toask_heading')}: </span>
                  {askParts.join(' · ')}
                  {ask.oldestDays !== null &&
                    ` · ${fill(t('semester_review.trainee_toask_oldest'), { days: ask.oldestDays })}`}
                </div>
              )}
            </li>
          );
        })}
      </ul>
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
          <ol className="mt-1 space-y-2 px-3" data-testid="semester-oneoff-timeline">
            {facts.oneOffs.map((ev) => (
              <li key={ev.id} className="flex gap-2 text-sm">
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
    // the team keeps (spring break trip, newsletter, the month's activities).
    known = oneOffRows('misc');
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
  const [seedState, setSeedState] = React.useState<'idle' | 'failed'>('idle');
  const startFromLast = async () => {
    if (!last) return;
    setSeedState('idle');
    try {
      await save(last);
    } catch {
      setSeedState('failed');
    }
  };

  return (
    <section
      className="break-inside-avoid"
      data-testid={`semester-section-${sectionKey}`}
      aria-labelledby={`semester-section-${sectionKey}`}
    >
      <h2 id={`semester-section-${sectionKey}`} className="text-xl font-semibold text-on-surface mb-3">
        {title}
      </h2>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
        <div className="min-w-0">
          {insights.length > 0 && (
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
          )}
          {pinState === 'failed' && (
            <p className="mb-2 text-[11px] text-error" role="alert">
              {t('semester_review.save_failed')}
            </p>
          )}
          <span className="block text-xs font-medium text-on-surface-variant mb-1">{t('semester_review.section_notes')}</span>
          {pinned.length > 0 && (
            <ul className="mb-2 flex flex-wrap gap-1.5" data-testid={`semester-pins-${sectionKey}`} aria-label={t('semester_review.insights_pinned_heading')}>
              {pinned.map((insight) => {
                const sentence = insightSentence(insight, t);
                return (
                  <li
                    key={insight.id}
                    className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-surface-variant px-2.5 py-1 text-[12px] text-on-surface"
                  >
                    <span className="truncate">{sentence}</span>
                    {!presenting && (
                      <button
                        type="button"
                        onClick={() => void setPin(insight, false)}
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
          <div className={cn('gap-4', !presenting && sideBySide && last && 'grid xl:grid-cols-2')}>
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
              <SectionNotesEditor
                value={notes ?? ''}
                onSave={save}
                label={title}
                placeholder={t('semester_review.section_placeholder')}
                testId={`semester-editor-${sectionKey}`}
              />
            )}
            {!presenting && sideBySide && last && (
              <div
                className="rounded-[14px] border border-outline-variant bg-surface-variant p-3 text-[13px]"
                data-testid={`semester-last-beside-${sectionKey}`}
              >
                <p className="text-xs font-semibold text-on-surface">{lastTitle}</p>
                <p className="mt-1 whitespace-pre-line text-on-surface">{last}</p>
              </div>
            )}
          </div>
          {seedState === 'failed' && (
            <p className="mt-2 text-[11px] text-error" role="alert">
              {t('semester_review.save_failed')}
            </p>
          )}
        </div>

        <aside className="space-y-3">
          <div className="rounded-[14px] bg-surface-variant p-3" data-testid={`semester-facts-${sectionKey}`}>
            <p className="px-1 text-[11px] font-semibold uppercase tracking-wide text-on-surface-variant">
              {t('semester_review.facts_heading')}
            </p>
            <div className="mt-1">
              {known ?? <p className="text-sm text-on-surface-variant px-3">{t('semester_review.facts_none')}</p>}
            </div>
          </div>

          {last && foldLast && (
            <details
              className="rounded-[14px] border border-outline-variant p-3 print:hidden"
              data-testid={`semester-last-${sectionKey}`}
            >
              <summary className="cursor-pointer select-none px-1 text-xs font-semibold text-on-surface">
                {lastTitle}
              </summary>
              <p className="mt-1 whitespace-pre-line px-1 text-[13px] text-on-surface-variant">{last}</p>
            </details>
          )}
          {last && !foldLast && (
            <div className="rounded-[14px] border border-outline-variant p-3 print:hidden" data-testid={`semester-last-${sectionKey}`}>
              <p className="px-1 text-xs font-semibold text-on-surface">{lastTitle}</p>
              {!sideBySide && (
                <p className="mt-1 whitespace-pre-line px-1 text-[13px] text-on-surface-variant">{last}</p>
              )}
              <div className="mt-2 flex flex-wrap gap-2">
                {!presenting && (
                  <button
                    type="button"
                    aria-pressed={sideBySide}
                    onClick={() => setSideBySide((on) => !on)}
                    className="h-8 px-3 rounded-[12px] border border-outline-variant text-[13px] font-medium text-on-surface hover:bg-surface-variant"
                  >
                    {t('semester_review.read_side_by_side')}
                  </button>
                )}
                {!presenting && !notes?.trim() && (
                  <button
                    type="button"
                    onClick={startFromLast}
                    className="h-8 px-3 rounded-[12px] bg-primary text-on-primary text-[13px] font-medium hover:opacity-90"
                  >
                    {t('semester_review.start_from_these')}
                  </button>
                )}
              </div>
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
