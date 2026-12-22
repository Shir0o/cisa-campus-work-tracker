// The data the Home and Lock Screen widgets draw (plugins/widgets/README.md).
//
// The app writes one versioned JSON snapshot to the App Group (iOS) or shared
// preferences (Android) through modules/widget-bridge, and every widget reads
// it. Widgets run without the app, Firestore or i18n, so the snapshot carries
// finished numbers and already-localized words. Each value comes from the same
// @cisa/core derivation the app's own screens use for it, so a widget can
// never disagree with the app.
//
// Free text is minimized by default: to-do titles and prayer text stay out of
// the stored snapshot unless the reader opts in (Settings), and even then only
// a short prefix is written.
//
// Pure: plain data and a clock in, the snapshot out.
import {
  aroundTeamToWorkThrough,
  ftTodos,
  goalCountFor,
  goalNewToday,
  isDayGoalShowing,
  reachByContact,
  splitPrayers,
  toLocalDate,
  unreachedContacts,
  type Contact,
  type DayGoal,
  type Event,
  type Interaction,
  type PersonalPrayer,
  type Task,
  type ThreadMessageWithContact,
} from '@cisa/core';
import type { TranslateFunction } from './LanguageProvider';
import { interactionMs, toAskPeopleOf } from './toAskView';

/** Bump when a field changes meaning or shape; native readers check it. */
export const WIDGET_SNAPSHOT_VERSION = 2;
/** The "Today" widget's to-do rows. */
export const WIDGET_TODO_LIMIT = 3;
/** The longest title or prayer text the snapshot may carry when the reader
 *  opts in to widget text; the rest stays in the app. */
export const WIDGET_TEXT_MAX = 40;

const DAY_MS = 86_400_000;

export interface WidgetLabels {
  quickAdd: string;
  onYou: string;
  around: string;
  notReached: string;
  today: string;
  dayGoal: string;
  noTodos: string;
  prayer: string;
  noPrayer: string;
  /** Stands in for a to-do's title when widget text is off. */
  todo: string;
  /** Stands in for today's prayer text when widget text is off. */
  prayerHidden: string;
  signedOut: string;
  /** Shown by the Full-timers-only widgets to everyone else. */
  forFullTimers: string;
  /** The Today widget's per-row button (its accessibility label). */
  markDone: string;
}

export interface WidgetTodo {
  id: string;
  /** Only when the reader opted in to widget text; already truncated. */
  title?: string;
  /** The local calendar day the to-do is due (`YYYY-MM-DD`), or null. A bare
   *  day, so a widget never shifts it through UTC. */
  due: string | null;
}

/** What the Today widget shows for one local day. */
export interface WidgetToday {
  /** That day's new people against the team's number; null when no goal shows. */
  dayGoal: { target: number; added: number } | null;
  todos: WidgetTodo[];
}

export interface WidgetSnapshot {
  v: typeof WIDGET_SNAPSHOT_VERSION;
  /** ISO time the snapshot was built. */
  updatedAt: string;
  /**
   * The local calendar day (`YYYY-MM-DD`) the day-relative figures were worked
   * out for: the counts and `today`. On a later day a widget hides the counts
   * and draws Today from `todayWeek`, until the app writes again.
   */
  day: string;
  signedIn: boolean;
  isFullTimer: boolean;
  labels: WidgetLabels;
  onYou: { count: number };
  /** Full-timers only: the Around the team cards still to work through. */
  around: { count: number } | null;
  notReached: { count: number };
  today: WidgetToday;
  /**
   * Today and each of the next six local days (`YYYY-MM-DD`), each worked out
   * as the app would on that day, so the Today widget rolls over at midnight
   * while the app is closed. Empty when signed out.
   */
  todayWeek: ({ date: string } & WidgetToday)[];
  /** One of the reader's own open prayers, the same one all day. `text` is
   *  present only when the reader opted in to widget text. */
  prayer: { id: string; text?: string } | null;
  /**
   * The prayer for today and each of the next six local days (`YYYY-MM-DD`), so
   * a widget can roll over at midnight while the app is closed. Empty with no
   * open prayer. `text` is present only when the reader opted in.
   */
  prayerWeek: { date: string; id: string; text?: string }[];
}

export interface WidgetSnapshotInput {
  now: number;
  uid: string;
  isFullTimer: boolean;
  t: TranslateFunction;
  /** The role home's own "waiting on you" number (see widgetFeed.ts). */
  onYouCount: number;
  contacts: Contact[];
  interactions: Interaction[];
  events: Event[];
  tasks: Task[];
  /** A Full-timer's Around the team inputs; null until all of them are known. */
  around: {
    threads: ThreadMessageWithContact[];
    personalContactIds: string[] | null;
    reviewed: ReadonlySet<string>;
  } | null;
  dayGoal: DayGoal | null;
  personalPrayers: PersonalPrayer[];
  /** The prayer this day showed before, kept while it is still open. */
  previousPrayer?: { day: string; id: string } | null;
  /** Carry truncated titles and prayer text in the snapshot. Off by default. */
  showText?: boolean;
}

function labelsFor(t: TranslateFunction): WidgetLabels {
  return {
    quickAdd: t('mobile.widgets.quick_add'),
    onYou: t('mobile.widgets.on_you'),
    around: t('mobile.widgets.around'),
    notReached: t('mobile.widgets.not_reached'),
    today: t('mobile.widgets.today'),
    dayGoal: t('mobile.widgets.day_goal'),
    noTodos: t('mobile.widgets.no_todos'),
    prayer: t('mobile.widgets.prayer'),
    noPrayer: t('mobile.widgets.no_prayer'),
    todo: t('mobile.widgets.todo'),
    prayerHidden: t('mobile.widgets.prayer_hidden'),
    signedOut: t('mobile.widgets.signed_out'),
    forFullTimers: t('mobile.widgets.for_full_timers'),
    markDone: t('mobile.widgets.mark_done'),
  };
}

/** `YYYY-MM-DD` for the local calendar day of `d`. */
const localDateKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** What the widgets show when there is no approved user of their own (signed
 *  out, not approved, or impersonating): no one's data at all. */
export function emptySnapshot(t: TranslateFunction, now: number = Date.now()): WidgetSnapshot {
  return {
    v: WIDGET_SNAPSHOT_VERSION,
    updatedAt: new Date(now).toISOString(),
    day: localDateKey(new Date(now)),
    signedIn: false,
    isFullTimer: false,
    labels: labelsFor(t),
    onYou: { count: 0 },
    around: null,
    notReached: { count: 0 },
    today: { dayGoal: null, todos: [] },
    todayWeek: [],
    prayer: null,
    prayerWeek: [],
  };
}

/** How many local days, from today, `todayWeek` and `prayerWeek` cover. */
const WEEK_DAYS = 7;

/** The local calendar day `now` falls on, as a whole day number. */
const localDayNumber = (now: number) => {
  const d = new Date(now);
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
};

export function buildWidgetSnapshot(input: WidgetSnapshotInput): WidgetSnapshot {
  const { now, uid, isFullTimer, contacts, interactions, events } = input;
  const showText = input.showText === true;
  const truncate = (value: string) => value.slice(0, WIDGET_TEXT_MAX);

  // Not reached yet: the My Day card's rule, narrowed to the reader's ties.
  const reach = reachByContact({
    interactions: interactions.map((i) => ({ contactId: i.contactId ?? '', ms: interactionMs(i) })),
    gatherings: events,
    contacts,
  });
  const notReached = unreachedContacts(toAskPeopleOf(contacts), reach, {
    scope: 'yours',
    viewerUid: uid,
    nowMs: now,
  }).length;

  // Around the team: the shared to-work-through count; legacy team-scope
  // messages are left out, as the server's count leaves them out.
  const around =
    isFullTimer && input.around
      ? {
          count: aroundTeamToWorkThrough(
            {
              uid,
              contacts,
              interactions,
              threads: input.around.threads.filter((m) => m.scope !== 'team'),
              personalContactIds: input.around.personalContactIds
                ? new Set(input.around.personalContactIds)
                : null,
            },
            input.around.reviewed,
          ),
        }
      : null;

  // What the Today widget shows on the local day `at` falls on.
  const goal = input.dayGoal;
  const todayAt = (at: number): WidgetToday => {
    const todos = ftTodos(input.tasks, uid, at);
    return {
      dayGoal:
        goal && goal.on && isDayGoalShowing(goal.dayGoalUntil, at)
          ? {
              target: goal.count,
              added: isFullTimer ? goalNewToday(contacts, at) : goalCountFor(contacts, uid, at),
            }
          : null,
      todos: [...todos.today, ...todos.laterThisWeek].slice(0, WIDGET_TODO_LIMIT).map((task) => {
        const due = toLocalDate(task.dueDate);
        const todo: WidgetTodo = { id: task.id, due: due ? localDateKey(due) : null };
        if (showText) todo.title = truncate(task.title);
        return todo;
      }),
    };
  };
  // Now, then the same time of day on each of the next six local days.
  const week = Array.from({ length: WEEK_DAYS }, (_, i) => {
    const day = new Date(now);
    day.setDate(day.getDate() + i);
    return day;
  });

  // Prayer of the day: a stable order, stepped through one prayer a day. Today's
  // pick from an earlier snapshot is kept while it is still open, so adding or
  // removing another prayer does not reshuffle the widget mid-day.
  const open = splitPrayers([], new Set(), input.personalPrayers).activePersonalPrayers
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const todayKey = localDateKey(new Date(now));
  const kept =
    input.previousPrayer?.day === todayKey
      ? (open.find((p) => p.id === input.previousPrayer!.id) ?? null)
      : null;
  const pickFor = (at: number) => {
    if (!open.length) return null;
    if (kept && localDateKey(new Date(at)) === todayKey) return kept;
    return open[localDayNumber(at) % open.length];
  };
  const picked = pickFor(now);
  const prayerWeek = open.length
    ? week.map((day) => {
        const p = pickFor(day.getTime())!;
        return {
          date: localDateKey(day),
          id: p.id,
          ...(showText ? { text: truncate(p.title) } : {}),
        };
      })
    : [];

  return {
    ...emptySnapshot(input.t, now),
    signedIn: true,
    isFullTimer,
    onYou: { count: input.onYouCount },
    around,
    notReached: { count: notReached },
    today: todayAt(now),
    todayWeek: week.map((day) => ({ date: localDateKey(day), ...todayAt(day.getTime()) })),
    prayer: picked ? { id: picked.id, ...(showText ? { text: truncate(picked.title) } : {}) } : null,
    prayerWeek,
  };
}
