/**
 * @jest-environment ./test/timeZoneEnvironment.js
 */
import {
  aroundTeamToWorkThrough,
  type Contact,
  type DayGoal,
  type Event,
  type Interaction,
  type PersonalPrayer,
  type Task,
  type ThreadMessageWithContact,
} from '@cisa/core';
import { translate } from './i18n';
import {
  WIDGET_SNAPSHOT_VERSION,
  WIDGET_TODO_LIMIT,
  WIDGET_TEXT_MAX,
  buildWidgetSnapshot,
  emptySnapshot,
  type WidgetSnapshotInput,
} from './widgetSnapshot';

const t = (key: string, fallback?: string) => translate(key, 'en', fallback);
// A Wednesday afternoon, local time.
const NOW = new Date(2026, 11, 16, 14, 0, 0).getTime();
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
/** Run `fn` with the process in time zone `tz`, restoring it afterwards. */
const withTz = <T>(tz: string, fn: () => T): T => {
  const setTimeZone = (globalThis as unknown as {
    setTimeZone?: (timeZone: string | null) => string | undefined;
  }).setTimeZone;
  if (!setTimeZone) throw new Error('timeZoneEnvironment.js is not the Jest environment');
  const previous = setTimeZone(tz);
  try {
    return fn();
  } finally {
    setTimeZone(previous ?? null);
  }
};
/** `YYYY-MM-DD` for the local calendar day `ms` falls on. */
const localKey = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const person = (id: string, over: Partial<Contact> = {}): Contact =>
  ({ id, name: `Person ${id}`, createdBy: 'me', createdAt: iso(NOW - 2 * DAY), ...over }) as Contact;

const task = (id: string, over: Partial<Task> = {}): Task =>
  ({ id, title: `To-do ${id}`, priority: 'medium', status: 'pending', assigneeId: 'me', ...over }) as Task;

const prayer = (id: string, over: Partial<PersonalPrayer> = {}): PersonalPrayer => ({
  id,
  title: `Prayer ${id}`,
  date: iso(NOW - 10 * DAY),
  status: 'open',
  ...over,
});

function input(over: Partial<WidgetSnapshotInput> = {}): WidgetSnapshotInput {
  return {
    now: NOW,
    uid: 'me',
    isFullTimer: false,
    t,
    onYouCount: 0,
    contacts: [],
    interactions: [],
    events: [],
    tasks: [],
    around: null,
    dayGoal: null,
    personalPrayers: [],
    ...over,
  };
}

describe('emptySnapshot', () => {
  it('is signed out, holds no data, and still carries localized labels', () => {
    const snap = emptySnapshot(t, NOW);

    expect(snap).toEqual({
      v: WIDGET_SNAPSHOT_VERSION,
      updatedAt: iso(NOW),
      day: '2026-12-16',
      signedIn: false,
      isFullTimer: false,
      labels: expect.objectContaining({ quickAdd: 'Quick add', onYou: 'On you' }),
      onYou: { count: 0 },
      around: null,
      notReached: { count: 0 },
      today: { dayGoal: null, todos: [] },
      todayWeek: [],
      prayer: null,
      prayerWeek: [],
    });
  });
});

describe('buildWidgetSnapshot', () => {
  it('localizes every label so native code needs no strings of its own', () => {
    const { labels } = buildWidgetSnapshot(input());

    expect(labels).toEqual({
      quickAdd: 'Quick add',
      onYou: 'On you',
      around: 'To work through',
      notReached: 'Not reached yet',
      today: 'Today',
      dayGoal: 'New today',
      noTodos: 'Nothing due',
      prayer: 'Prayer',
      noPrayer: 'No prayer to show yet',
      todo: 'To-do',
      prayerHidden: 'Open the app to read today’s prayer',
      signedOut: 'Sign in to see this',
      forFullTimers: 'For Full-timers',
      markDone: 'Mark done',
    });
    for (const value of Object.values(labels)) expect(value).not.toMatch(/^mobile\./);
  });

  it('is plain JSON, signed in, and stamped with the build time', () => {
    const snap = buildWidgetSnapshot(input({ onYouCount: 4 }));

    expect(JSON.parse(JSON.stringify(snap))).toEqual(snap);
    expect(snap.v).toBe(2);
    expect(snap.signedIn).toBe(true);
    expect(snap.updatedAt).toBe(iso(NOW));
    expect(snap.onYou).toEqual({ count: 4 });
  });

  it('names the local day its counts and Today were worked out for, so widgets can tell a stale day', () => {
    expect(buildWidgetSnapshot(input()).day).toBe('2026-12-16');
    // Late in the evening is still that local day, whatever the UTC date is.
    expect(buildWidgetSnapshot(input({ now: new Date(2026, 11, 16, 23, 59).getTime() })).day).toBe('2026-12-16');
    expect(buildWidgetSnapshot(input({ now: new Date(2026, 11, 17, 0, 1).getTime() })).day).toBe('2026-12-17');
  });

  it('counts Not reached yet as the reader’s own Contacts added in the last 30 days that nobody reached', () => {
    const contacts = [
      person('waiting'),
      person('talkedTo'),
      person('cameToGathering'),
      person('stampedReached', { reachedAt: iso(NOW - DAY) } as Partial<Contact>),
      person('someoneElses', { createdBy: 'other' }),
      person('carried', { createdBy: 'other', carers: ['me'] }),
      person('tooOld', { createdAt: iso(NOW - 40 * DAY) }),
      person('localSaint', { inChurchLife: true }),
      person('unfollowed', { unfollowedBy: ['me'] } as Partial<Contact>),
    ];
    const interactions = [
      { id: 'i1', contactId: 'talkedTo', createdAt: iso(NOW - DAY), dateTime: iso(NOW - DAY) } as Interaction,
    ];
    const events = [
      { id: 'e1', date: iso(NOW - DAY), attendance: { present: ['cameToGathering'] } } as unknown as Event,
    ];

    const snap = buildWidgetSnapshot(input({ contacts, interactions, events }));

    expect(snap.notReached).toEqual({ count: 2 });
  });

  describe('Around the team', () => {
    const contacts = [person('mine'), person('theirs', { createdBy: 'other' }), person('alsoTheirs', { createdBy: 'other' })];
    const threads = [
      { id: 'm1', contactId: 'theirs', from: 'other', fromName: 'O', kind: 'comment', body: 'hi', at: iso(NOW - DAY), interactionId: null },
    ] as ThreadMessageWithContact[];

    it('is the shared to-work-through count for a Full-timer', () => {
      const reviewed = new Set(['att:contact:alsoTheirs']);
      const snap = buildWidgetSnapshot(
        input({ isFullTimer: true, contacts, around: { threads, personalContactIds: null, reviewed } }),
      );

      const oracle = aroundTeamToWorkThrough({ uid: 'me', contacts, interactions: [], threads }, reviewed);
      expect(oracle).toBe(1);
      expect(snap.isFullTimer).toBe(true);
      expect(snap.around).toEqual({ count: oracle });
    });

    it('leaves out legacy team-scope messages, as the server count does', () => {
      // A mention would make the card the reader's own (On you); a legacy
      // team-scope one must not.
      const teamScoped = [{ ...threads[0], id: 'm2', scope: 'team', mentionedUserIds: ['me'] }];
      const snap = buildWidgetSnapshot(
        input({
          isFullTimer: true,
          contacts,
          around: { threads: teamScoped as ThreadMessageWithContact[], personalContactIds: null, reviewed: new Set() },
        }),
      );

      expect(snap.around).toEqual({ count: 2 });
    });

    it('is null for a Trainee, and for a Full-timer whose Reviewed stamps are not known', () => {
      const around = { threads, personalContactIds: null, reviewed: new Set<string>() };
      expect(buildWidgetSnapshot(input({ contacts, around })).around).toBeNull();
      expect(buildWidgetSnapshot(input({ isFullTimer: true, contacts, around: null })).around).toBeNull();
    });
  });

  it('lists the next to-dos — owed today first, then later this week — capped for the widget', () => {
    const tasks = [
      task('nextWeek', { dueDate: iso(NOW + 3 * DAY) }),
      task('overdue', { dueDate: iso(NOW - 2 * DAY) }),
      task('today', { dueDate: iso(NOW) }),
      task('tomorrow', { dueDate: iso(NOW + DAY) }),
      task('done', { dueDate: iso(NOW), status: 'completed' }),
      task('undated'),
      task('notMine', { dueDate: iso(NOW), assigneeId: 'other' }),
    ];

    const { today } = buildWidgetSnapshot(input({ tasks }));

    expect(WIDGET_TODO_LIMIT).toBe(3);
    expect(today.todos).toEqual([
      { id: 'overdue', due: localKey(NOW - 2 * DAY) },
      { id: 'today', due: localKey(NOW) },
      { id: 'tomorrow', due: localKey(NOW + DAY) },
    ]);
  });

  it('keeps free text out of the snapshot by default, and truncates it when the reader opts in', () => {
    const tasks = [task('today', { dueDate: iso(NOW), title: 'x'.repeat(WIDGET_TEXT_MAX + 10) })];
    const prayers = [prayer('a', { title: 'y'.repeat(WIDGET_TEXT_MAX + 10) })];

    const off = buildWidgetSnapshot(input({ tasks, personalPrayers: prayers }));
    expect(off.today.todos[0]).toEqual({ id: 'today', due: localKey(NOW) });
    expect(off.prayer).toEqual({ id: 'a' });
    expect(off.prayerWeek.every((entry) => !('text' in entry))).toBe(true);
    expect(off.todayWeek.every((day) => day.todos.every((todo) => !('title' in todo)))).toBe(true);

    const on = buildWidgetSnapshot(input({ tasks, personalPrayers: prayers, showText: true }));
    expect(on.today.todos[0].title).toBe('x'.repeat(WIDGET_TEXT_MAX));
    expect(on.todayWeek[1].todos[0].title).toBe('x'.repeat(WIDGET_TEXT_MAX));
    expect(on.prayer).toEqual({ id: 'a', text: 'y'.repeat(WIDGET_TEXT_MAX) });
    expect(on.prayerWeek[0]).toEqual({
      date: localKey(NOW),
      id: 'a',
      text: 'y'.repeat(WIDGET_TEXT_MAX),
    });
  });

  it('gives each due date as its local calendar day, so a widget never shifts it through UTC', () => {
    const tasks = [
      // Stored as a bare date (the composer's presets): kept as that same day.
      task('bare', { dueDate: '2026-12-17' }),
      // Stored as an instant: the local day it falls on.
      task('instant', { dueDate: iso(new Date(2026, 11, 18, 0, 30).getTime()) }),
    ];

    const { today } = buildWidgetSnapshot(input({ tasks }));

    expect(today.todos.map((todo) => todo.due)).toEqual(['2026-12-17', '2026-12-18']);
  });

  describe('Today for the days ahead', () => {
    const goal: DayGoal = { on: true, count: 5, dayGoalUntil: '2026-12-18' };

    it('carries today and the next six local days, so the Today widget rolls over at midnight', () => {
      const snap = buildWidgetSnapshot(input({ now: new Date(2026, 11, 30, 22).getTime() }));

      expect(snap.todayWeek.map((d) => d.date)).toEqual([
        '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05',
      ]);
    });

    it('starts with exactly what Today shows now', () => {
      const snap = buildWidgetSnapshot(
        input({
          tasks: [task('t', { dueDate: '2026-12-16' })],
          contacts: [person('new', { createdAt: iso(NOW - 60_000) })],
          dayGoal: goal,
        }),
      );

      expect(snap.todayWeek[0]).toEqual({ date: '2026-12-16', ...snap.today });
    });

    it('works each day out as the app would on that day: to-dos come into the week, the goal starts from zero and ends on its last day', () => {
      const tasks = [
        task('soon', { dueDate: '2026-12-17' }),
        task('inAWeek', { dueDate: '2026-12-23' }),
      ];
      const contacts = [person('new', { createdAt: iso(NOW - 60_000) })];
      const { todayWeek } = buildWidgetSnapshot(input({ tasks, contacts, dayGoal: goal }));

      expect(todayWeek[0].dayGoal).toEqual({ target: 5, added: 1 });
      expect(todayWeek[0].todos.map((todo) => todo.id)).toEqual(['soon']);
      // Tomorrow: nobody added yet, and the to-do a week out is now within the week.
      expect(todayWeek[1].dayGoal).toEqual({ target: 5, added: 0 });
      expect(todayWeek[1].todos.map((todo) => todo.id)).toEqual(['soon', 'inAWeek']);
      // The goal's last day is the 18th.
      expect(todayWeek[2].dayGoal).toEqual({ target: 5, added: 0 });
      expect(todayWeek[3].dayGoal).toBeNull();
      todayWeek.forEach((day, i) => {
        const that = buildWidgetSnapshot(
          input({ now: new Date(2026, 11, 16 + i, 9).getTime(), tasks, contacts, dayGoal: goal }),
        );
        expect({ dayGoal: day.dayGoal, todos: day.todos }).toEqual(that.today);
      });
    });
  });

  describe('day goal', () => {
    const todayKey = (() => {
      const d = new Date(NOW);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    })();
    const goal: DayGoal = { on: true, count: 5, dayGoalUntil: todayKey };
    const contacts = [
      person('mineToday', { createdAt: iso(NOW - 60_000) }),
      person('theirsToday', { createdBy: 'other', createdAt: iso(NOW - 60_000) }),
      person('mineEarlier', { createdAt: iso(NOW - 3 * DAY) }),
    ];

    it('shows a Trainee their own new people today against the shared number', () => {
      const { today } = buildWidgetSnapshot(input({ contacts, dayGoal: goal }));
      expect(today.dayGoal).toEqual({ target: 5, added: 1 });
    });

    it('shows a Full-timer the whole team’s new people today', () => {
      const { today } = buildWidgetSnapshot(input({ isFullTimer: true, contacts, dayGoal: goal }));
      expect(today.dayGoal).toEqual({ target: 5, added: 2 });
    });

    it('is null when the goal is off, past its last day, or not loaded', () => {
      expect(buildWidgetSnapshot(input({ contacts, dayGoal: { ...goal, on: false } })).today.dayGoal).toBeNull();
      expect(
        buildWidgetSnapshot(input({ contacts, dayGoal: { ...goal, dayGoalUntil: '2020-01-01' } })).today.dayGoal,
      ).toBeNull();
      expect(buildWidgetSnapshot(input({ contacts, dayGoal: null })).today.dayGoal).toBeNull();
    });
  });

  describe('prayer of the day', () => {
    const prayers = [prayer('a'), prayer('b'), prayer('c'), prayer('answered', { status: 'answered' })];

    it('picks one of the reader’s own open prayers, the same one all day', () => {
      const morning = buildWidgetSnapshot(input({ now: new Date(2026, 11, 16, 7).getTime(), personalPrayers: prayers }));
      const evening = buildWidgetSnapshot(input({ now: new Date(2026, 11, 16, 22).getTime(), personalPrayers: prayers }));

      expect(morning.prayer).not.toBeNull();
      expect(['a', 'b', 'c']).toContain(morning.prayer!.id);
      expect(morning.prayer).toEqual({ id: morning.prayer!.id });
      expect(evening.prayer).toEqual(morning.prayer);
    });

    it('carries the prayer text only when the reader opted in to widget text', () => {
      const optIn = buildWidgetSnapshot(input({ personalPrayers: prayers, showText: true }));
      const picked = prayers.find((p) => p.id === optIn.prayer!.id)!;
      expect(optIn.prayer).toEqual({ id: picked.id, text: picked.title });
      expect(optIn.prayerWeek.every((day) => typeof day.text === 'string')).toBe(true);
    });

    it('moves on to another prayer the next day, whatever order the list arrived in', () => {
      const day1 = buildWidgetSnapshot(input({ personalPrayers: prayers })).prayer;
      const day2 = buildWidgetSnapshot(input({ now: NOW + DAY, personalPrayers: [...prayers].reverse() })).prayer;

      expect(day2!.id).not.toBe(day1!.id);
      expect(buildWidgetSnapshot(input({ personalPrayers: [...prayers].reverse() })).prayer).toEqual(day1);
    });

    it('keeps today’s pick when other prayers are added or removed during the day', () => {
      const opening = buildWidgetSnapshot(input({ personalPrayers: prayers }));
      const picked = opening.prayer!;
      const other = prayers.find((p) => p.id !== picked.id)!;

      // Another prayer is chosen and kept though the list gained and lost others.
      const listChanged = [...prayers, prayer('d')].filter((p) => p.id !== other.id);
      const kept = buildWidgetSnapshot(
        input({ personalPrayers: listChanged, previousPrayer: { day: opening.day, id: picked.id } }),
      );
      expect(kept.prayer).toEqual(picked);

      // Any open prayer from earlier today is kept, not only the default pick.
      const chosenOther = buildWidgetSnapshot(
        input({ personalPrayers: prayers, previousPrayer: { day: opening.day, id: other.id } }),
      );
      expect(chosenOther.prayer!.id).toBe(other.id);
    });

    it('picks again when the chosen prayer closes, and ignores another day’s pick', () => {
      const opening = buildWidgetSnapshot(input({ personalPrayers: prayers }));
      const picked = opening.prayer!;
      const closed = prayers.map((p) => (p.id === picked.id ? { ...p, status: 'answered' as const } : p));
      const next = buildWidgetSnapshot(
        input({ personalPrayers: closed, previousPrayer: { day: opening.day, id: picked.id } }),
      );
      expect(next.prayer!.id).not.toBe(picked.id);

      const other = prayers.find((p) => p.id !== picked.id)!;
      const tomorrow = buildWidgetSnapshot(
        input({
          now: NOW + DAY,
          personalPrayers: prayers,
          previousPrayer: { day: opening.day, id: other.id },
        }),
      );
      expect(tomorrow.prayer).toEqual(
        buildWidgetSnapshot(input({ now: NOW + DAY, personalPrayers: prayers })).prayer,
      );
    });

    it('carries a week of prayers by local date, starting with today’s pick, so widgets roll over at midnight', () => {
      const now = new Date(2026, 11, 30, 22).getTime();
      const snap = buildWidgetSnapshot(input({ now, personalPrayers: prayers }));

      expect(snap.prayerWeek.map((p) => p.date)).toEqual([
        '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05',
      ]);
      expect(snap.prayerWeek[0]).toEqual({ date: '2026-12-30', ...snap.prayer });
      snap.prayerWeek.forEach((day, i) => {
        const that = buildWidgetSnapshot(input({ now: new Date(2026, 11, 30 + i, 9).getTime(), personalPrayers: prayers }));
        expect({ id: day.id }).toEqual(that.prayer);
      });
    });

    it('has an empty week with no open prayer', () => {
      expect(buildWidgetSnapshot(input({ personalPrayers: [] })).prayerWeek).toEqual([]);
    });

    it('is null with no open prayer', () => {
      expect(buildWidgetSnapshot(input({ personalPrayers: [prayer('x', { status: 'archived' })] })).prayer).toBeNull();
    });
  });
});

describe('local days across time zones and DST', () => {
  const prayers = [prayer('a'), prayer('b')];

  it('steps through every local day across the spring-forward DST change', () => {
    withTz('America/New_York', () => {
      // 23:30 the night before the US spring-forward (2026-03-08 02:00).
      const snap = buildWidgetSnapshot(
        input({
          now: new Date(2026, 2, 7, 23, 30).getTime(),
          personalPrayers: prayers,
          tasks: [task('dst', { dueDate: '2026-03-08' })],
        }),
      );

      expect(snap.day).toBe('2026-03-07');
      expect(snap.todayWeek.map((d) => d.date)).toEqual([
        '2026-03-07',
        '2026-03-08',
        '2026-03-09',
        '2026-03-10',
        '2026-03-11',
        '2026-03-12',
        '2026-03-13',
      ]);
      expect(snap.prayerWeek.map((d) => d.date)).toEqual(snap.todayWeek.map((d) => d.date));
      expect(snap.todayWeek[1].todos.map((todo) => todo.due)).toContain('2026-03-08');

      const nextDay = buildWidgetSnapshot(
        input({ now: new Date(2026, 2, 8, 0, 30).getTime(), personalPrayers: prayers }),
      );
      expect(nextDay.day).toBe('2026-03-08');
      expect(nextDay.todayWeek[0].date).toBe('2026-03-08');
    });
  });

  it('walks across the autumn DST day without skipping or repeating a local date', () => {
    withTz('America/New_York', () => {
      // 23:30 before the US fall-back (2026-11-01 02:00), when the day has 25 hours.
      const snap = buildWidgetSnapshot(
        input({ now: new Date(2026, 9, 31, 23, 30).getTime(), personalPrayers: prayers }),
      );

      expect(snap.day).toBe('2026-10-31');
      expect(snap.todayWeek.map((d) => d.date)).toEqual([
        '2026-10-31',
        '2026-11-01',
        '2026-11-02',
        '2026-11-03',
        '2026-11-04',
        '2026-11-05',
        '2026-11-06',
      ]);
      expect(new Set(snap.todayWeek.map((d) => d.date)).size).toBe(7);
    });
  });

  it('names the phone’s local day behind and ahead of UTC, not the UTC date', () => {
    const behind = withTz('America/Los_Angeles', () =>
      buildWidgetSnapshot(
        input({
          // 22:00 PST is already the next day in UTC.
          now: new Date(2026, 11, 16, 22, 0).getTime(),
          personalPrayers: prayers,
          tasks: [task('today', { dueDate: '2026-12-16' })],
        }),
      ),
    );
    expect(behind.day).toBe('2026-12-16');
    expect(behind.updatedAt.slice(0, 10)).toBe('2026-12-17');
    expect(behind.today.todos.map((todo) => todo.due)).toContain('2026-12-16');

    const ahead = withTz('Pacific/Kiritimati', () =>
      buildWidgetSnapshot(
        input({ now: new Date(2026, 11, 16, 1, 0).getTime(), personalPrayers: prayers }),
      ),
    );
    expect(ahead.day).toBe('2026-12-16');
    expect(ahead.updatedAt.slice(0, 10)).toBe('2026-12-15');
    expect(ahead.todayWeek[0].date).toBe('2026-12-16');
  });
});
