import { act, renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import type { Contact, DayGoal, PersonalPrayer } from '@cisa/core';
import { publishWidgetFeed, type WidgetFeed } from './widgetFeed';
import { WIDGET_WRITE_DEBOUNCE_MS, useWidgetSnapshot } from './useWidgetSnapshot';
import { WIDGET_TEXT_MAX } from './widgetSnapshot';

const mockWidgetPrefs = { showText: false };
jest.mock('./widgetPrefs', () => ({
  useWidgetPrefs: () => ({
    prefs: { showText: mockWidgetPrefs.showText },
    setShowText: jest.fn(),
  }),
}));

type AuthState = {
  user: { uid: string } | null;
  uid: string | null;
  role: string | null;
  isApproved: boolean;
  isImpersonating: boolean;
  loading: boolean;
};

jest.mock('./AuthProvider', () => ({
  useAuth: () => (globalThis as unknown as { __widgetAuth: AuthState }).__widgetAuth,
}));

let mockGoalCb: ((goal: DayGoal) => void) | null = null;
let mockPrayersCb: ((prayers: PersonalPrayer[]) => void) | null = null;
jest.mock('./data/goal', () => ({
  subscribeDayGoal: (cb: (goal: DayGoal) => void) => {
    mockGoalCb = cb;
    return () => {};
  },
}));
jest.mock('./data/personalPrayers', () => ({
  subscribePersonalPrayers: (_uid: string, cb: (prayers: PersonalPrayer[]) => void) => {
    mockPrayersCb = cb;
    return () => {};
  },
}));
jest.mock('../../modules/widget-bridge', () => ({ setSnapshot: jest.fn(), clear: jest.fn() }));

import { setSnapshot } from '../../modules/widget-bridge';

const auth: AuthState = {
  user: null,
  uid: null,
  role: null,
  isApproved: false,
  isImpersonating: false,
  loading: false,
};
(globalThis as unknown as { __widgetAuth: AuthState }).__widgetAuth = auth;

const signIn = (uid: string, role = 'manager') =>
  Object.assign(auth, { user: { uid }, uid, role, isApproved: true, isImpersonating: false, loading: false });

const feed = (over: Partial<WidgetFeed> = {}): WidgetFeed => ({
  uid: 'me',
  onYouCount: 3,
  contacts: [],
  interactions: [],
  events: [],
  tasks: [],
  around: null,
  ...over,
});

const written = () => (setSnapshot as jest.Mock).mock.calls.map(([json]) => JSON.parse(json));
const lastWritten = () => written()[written().length - 1];

let appStateCb: ((state: AppStateStatus) => void) | null = null;

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  Object.assign(auth, {
    user: null,
    uid: null,
    role: null,
    isApproved: false,
    isImpersonating: false,
    loading: false,
  });
  publishWidgetFeed(null);
  mockGoalCb = null;
  mockPrayersCb = null;
  mockWidgetPrefs.showText = false;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event: string, cb: any) => {
    if (event === 'change') appStateCb = cb;
    return { remove: jest.fn() } as any;
  });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('useWidgetSnapshot', () => {
  it('writes the snapshot once the home has published, debounced', async () => {
    signIn('me');
    await renderHook(() => useWidgetSnapshot());

    await act(async () => publishWidgetFeed(feed({ onYouCount: 2 })));
    await act(async () => publishWidgetFeed(feed({ onYouCount: 3 })));
    expect(setSnapshot).not.toHaveBeenCalled();

    await act(async () => jest.advanceTimersByTime(WIDGET_WRITE_DEBOUNCE_MS));
    expect(setSnapshot).toHaveBeenCalledTimes(1);
    expect(lastWritten()).toMatchObject({ v: 2, signedIn: true, isFullTimer: false, onYou: { count: 3 } });
  });

  it('does not write again when nothing the widgets show has changed', async () => {
    signIn('me');
    await renderHook(() => useWidgetSnapshot());

    await act(async () => publishWidgetFeed(feed()));
    await act(async () => jest.advanceTimersByTime(WIDGET_WRITE_DEBOUNCE_MS));
    await act(async () => jest.advanceTimersByTime(60_000));
    await act(async () => publishWidgetFeed(feed()));
    await act(async () => jest.advanceTimersByTime(WIDGET_WRITE_DEBOUNCE_MS));

    expect(setSnapshot).toHaveBeenCalledTimes(1);
  });

  it('ignores a feed published for another identity', async () => {
    signIn('me');
    await renderHook(() => useWidgetSnapshot());

    await act(async () => publishWidgetFeed(feed({ uid: 'someone-else' })));
    await act(async () => jest.advanceTimersByTime(WIDGET_WRITE_DEBOUNCE_MS));

    expect(setSnapshot).not.toHaveBeenCalled();
  });

  it('writes straight away when the app goes to the background', async () => {
    signIn('me');
    await renderHook(() => useWidgetSnapshot());

    await act(async () => publishWidgetFeed(feed()));
    await act(async () => appStateCb?.('background'));

    expect(setSnapshot).toHaveBeenCalledTimes(1);
  });

  it('carries the day goal and the reader’s own prayers, and marks a Full-timer', async () => {
    signIn('me', 'admin');
    await renderHook(() => useWidgetSnapshot());

    await act(async () => {
      mockGoalCb?.({ on: true, count: 4, dayGoalUntil: '2999-12-31' });
      mockPrayersCb?.([{ id: 'p1', title: 'For the club', date: '2026-01-01', status: 'open' }]);
      publishWidgetFeed(feed({ contacts: [] as Contact[] }));
    });
    await act(async () => jest.advanceTimersByTime(WIDGET_WRITE_DEBOUNCE_MS));

    expect(lastWritten()).toMatchObject({
      isFullTimer: true,
      today: { dayGoal: { target: 4, added: 0 } },
      prayer: { id: 'p1' },
    });
    expect(lastWritten().prayer).toEqual({ id: 'p1' });
  });

  it('carries truncated titles and prayer text only when the reader opted in', async () => {
    mockWidgetPrefs.showText = true;
    signIn('me');
    await renderHook(() => useWidgetSnapshot());
    const longText = 'x'.repeat(WIDGET_TEXT_MAX + 10);
    const task = {
      id: 't1',
      title: longText,
      priority: 'medium',
      status: 'pending',
      assigneeId: 'me',
      dueDate: new Date().toISOString(),
    };

    await act(async () => {
      mockPrayersCb?.([{ id: 'p1', title: longText, date: '2026-01-01', status: 'open' }]);
      publishWidgetFeed(feed({ tasks: [task] as never }));
    });
    await act(async () => jest.advanceTimersByTime(WIDGET_WRITE_DEBOUNCE_MS));

    expect(lastWritten().prayer).toEqual({ id: 'p1', text: 'x'.repeat(WIDGET_TEXT_MAX) });
    expect(lastWritten().today.todos[0]).toMatchObject({
      id: 't1',
      title: 'x'.repeat(WIDGET_TEXT_MAX),
    });
  });

  it('keeps the day’s prayer when another open prayer arrives', async () => {
    signIn('me');
    await renderHook(() => useWidgetSnapshot());
    const prayerA: PersonalPrayer = {
      id: 'p1',
      title: 'For the club',
      date: '2026-01-01',
      status: 'open',
    };
    const prayerB: PersonalPrayer = {
      id: 'p0',
      title: 'For the team',
      date: '2025-12-01',
      status: 'open',
    };
    const prayerC: PersonalPrayer = {
      id: 'p00',
      title: 'For the semester',
      date: '2025-11-01',
      status: 'open',
    };

    await act(async () => {
      mockPrayersCb?.([prayerA]);
      publishWidgetFeed(feed());
    });
    await act(async () => jest.advanceTimersByTime(WIDGET_WRITE_DEBOUNCE_MS));
    expect(lastWritten().prayer).toEqual({ id: 'p1' });

    await act(async () => {
      mockPrayersCb?.([prayerB, prayerC, prayerA]);
      publishWidgetFeed(feed({ onYouCount: 1 }));
    });
    await act(async () => jest.advanceTimersByTime(WIDGET_WRITE_DEBOUNCE_MS));

    expect(setSnapshot).toHaveBeenCalledTimes(2);
    expect(lastWritten().prayer).toEqual({ id: 'p1' });
  });

  it('replaces everything with the signed-out snapshot on sign-out', async () => {
    signIn('me');
    const { rerender } = await renderHook(() => useWidgetSnapshot());
    await act(async () => publishWidgetFeed(feed({ onYouCount: 7 })));
    await act(async () => jest.advanceTimersByTime(WIDGET_WRITE_DEBOUNCE_MS));

    Object.assign(auth, { user: null, uid: null, role: null, isApproved: false });
    await rerender({});
    // A late snapshot from the signed-in session must not write their data back.
    await act(async () => jest.advanceTimersByTime(WIDGET_WRITE_DEBOUNCE_MS));

    expect(lastWritten()).toMatchObject({ signedIn: false, onYou: { count: 0 }, prayer: null });
    expect(JSON.stringify(lastWritten())).not.toContain('"count":7');
  });

  it('clears the widgets when the signed-in account loses its access', async () => {
    signIn('me');
    const { rerender } = await renderHook(() => useWidgetSnapshot());
    await act(async () => publishWidgetFeed(feed({ onYouCount: 7 })));
    await act(async () => jest.advanceTimersByTime(WIDGET_WRITE_DEBOUNCE_MS));
    expect(lastWritten()).toMatchObject({ signedIn: true, onYou: { count: 7 } });

    // Still signed in to Firebase, but no longer approved (revoked or unapproved).
    Object.assign(auth, { isApproved: false });
    await rerender({});
    await act(async () => jest.advanceTimersByTime(WIDGET_WRITE_DEBOUNCE_MS));

    expect(lastWritten()).toMatchObject({ signedIn: false, onYou: { count: 0 }, prayer: null });
    expect(JSON.stringify(lastWritten())).not.toContain('"count":7');
  });

  it('clears the widgets when the account’s role is taken away', async () => {
    signIn('me');
    const { rerender } = await renderHook(() => useWidgetSnapshot());
    await act(async () => publishWidgetFeed(feed({ onYouCount: 7 })));
    await act(async () => jest.advanceTimersByTime(WIDGET_WRITE_DEBOUNCE_MS));

    Object.assign(auth, { role: null });
    await rerender({});
    await act(async () => jest.advanceTimersByTime(WIDGET_WRITE_DEBOUNCE_MS));

    expect(lastWritten()).toMatchObject({ signedIn: false, onYou: { count: 0 } });
  });

  it('writes the empty snapshot for a signed-in account that is not approved yet', async () => {
    Object.assign(auth, { user: { uid: 'new' }, uid: 'new', role: 'manager', isApproved: false });
    await renderHook(() => useWidgetSnapshot());
    await act(async () => publishWidgetFeed(feed({ uid: 'new', onYouCount: 7 })));
    await act(async () => jest.advanceTimersByTime(WIDGET_WRITE_DEBOUNCE_MS));

    expect(written()).toHaveLength(1);
    expect(lastWritten()).toMatchObject({
      signedIn: false,
      onYou: { count: 0 },
      around: null,
      prayer: null,
      today: { dayGoal: null, todos: [] },
      todayWeek: [],
    });
  });

  it('clears the widgets, and writes no one’s data, while the owner sees the app as someone else', async () => {
    signIn('me');
    const { rerender } = await renderHook(() => useWidgetSnapshot());
    await act(async () => publishWidgetFeed(feed({ onYouCount: 7 })));
    await act(async () => jest.advanceTimersByTime(WIDGET_WRITE_DEBOUNCE_MS));

    // Impersonating: uid is now the other person's.
    Object.assign(auth, { uid: 'someone-else', isImpersonating: true });
    await rerender({});
    await act(async () => publishWidgetFeed(feed({ uid: 'someone-else', onYouCount: 9 })));
    await act(async () => jest.advanceTimersByTime(WIDGET_WRITE_DEBOUNCE_MS));

    expect(lastWritten()).toMatchObject({ signedIn: false, onYou: { count: 0 } });
    expect(written().some((snap) => snap.onYou.count === 9)).toBe(false);

    // Back to their own view: their own data again.
    Object.assign(auth, { uid: 'me', isImpersonating: false });
    await rerender({});
    await act(async () => publishWidgetFeed(feed({ onYouCount: 7 })));
    await act(async () => jest.advanceTimersByTime(WIDGET_WRITE_DEBOUNCE_MS));

    expect(lastWritten()).toMatchObject({ signedIn: true, onYou: { count: 7 } });
  });

  it('writes nothing while the session is still loading', async () => {
    Object.assign(auth, { loading: true });
    await renderHook(() => useWidgetSnapshot());
    await act(async () => jest.advanceTimersByTime(WIDGET_WRITE_DEBOUNCE_MS));

    expect(setSnapshot).not.toHaveBeenCalled();
  });
});
