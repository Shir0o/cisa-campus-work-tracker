import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import type { Task } from '@cisa/core';
import { ThemeProvider } from '../../theme/ThemeProvider';
import { setTodoDone } from '../../lib/data/todos';
import { publishWidgetFeed, type WidgetFeed } from '../../lib/widgetFeed';
import { requestWidgetTodoDone, takeWidgetTodoDoneRequests } from '../../lib/widgetTodoDone';
import { WIDGET_TODO_WAIT_MS, WIDGET_TODO_WRITE_WAIT_MS, WidgetTodoDoneHandler } from './WidgetTodoDoneHandler';

type AuthState = { uid: string | null; user: object | null; isImpersonating: boolean };
const mockAuth: AuthState = { uid: 'me', user: {}, isImpersonating: false };
jest.mock('../../lib/AuthProvider', () => ({ useAuth: () => mockAuth }));

jest.mock('../../lib/data/todos', () => ({ setTodoDone: jest.fn(() => Promise.resolve(true)) }));
const mockSetTodoDone = setTodoDone as jest.Mock;

const task = (id: string, over: Partial<Task> = {}): Task =>
  ({ id, title: `To-do ${id}`, priority: 'medium', status: 'pending', assigneeId: 'me', ...over }) as Task;

const feed = (tasks: Task[], uid = 'me'): WidgetFeed => ({
  uid,
  onYouCount: 0,
  contacts: [],
  interactions: [],
  events: [],
  tasks,
  around: null,
});

let clock = 1_000_000;
/** Each test's link arrives at a fresh time, so the dedupe window never spans tests. */
const tap = (id: string, uid = 'me') => requestWidgetTodoDone(id, uid, (clock += 60_000));

const renderHandler = () =>
  render(
    <ThemeProvider>
      <WidgetTodoDoneHandler />
    </ThemeProvider>,
  );

/** Let the handler's chain of awaits settle. */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

let alertSpy: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  // Confirm every dialog unless a test overrides it to cancel.
  alertSpy = jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
    const confirm = (buttons ?? []).find((button) => button.style !== 'cancel');
    confirm?.onPress?.();
  });
  Object.assign(mockAuth, { uid: 'me', user: {}, isImpersonating: false });
  takeWidgetTodoDoneRequests();
  publishWidgetFeed(null);
});

afterEach(() => {
  alertSpy.mockRestore();
});

describe('WidgetTodoDoneHandler', () => {
  it('marks the reader\'s open to-do done, confirms it, and offers Undo', async () => {
    publishWidgetFeed(feed([task('t1', { title: 'Call Sam' })]));
    const { getByText } = await renderHandler();

    await act(async () => void tap('t1'));
    await settle();

    expect(setTodoDone).toHaveBeenCalledTimes(1);
    expect(setTodoDone).toHaveBeenCalledWith('t1', true);
    getByText('Call Sam — done');

    await fireEvent.press(getByText('Undo'));
    expect(setTodoDone).toHaveBeenLastCalledWith('t1', false);
  });

  it('asks before writing, and writes only after confirmation', async () => {
    publishWidgetFeed(feed([task('t1', { title: 'Call Sam' })]));
    const { getByText } = await renderHandler();

    await act(async () => void tap('t1'));
    await settle();

    expect(alertSpy).toHaveBeenCalledWith(
      'Mark to-do done?',
      'Mark “Call Sam” done?',
      expect.any(Array),
      expect.objectContaining({ cancelable: true }),
    );
    expect(setTodoDone).toHaveBeenCalledWith('t1', true);
    getByText('Call Sam — done');
  });

  it('writes nothing when the confirmation is cancelled, and still handles the next link', async () => {
    alertSpy.mockImplementationOnce(
      (
        _title: string,
        _message: string | undefined,
        buttons?: Array<{ text?: string; style?: string; onPress?: () => void }>,
      ) => {
        const cancel = (buttons ?? []).find((button) => button.style === 'cancel');
        cancel?.onPress?.();
      },
    );
    publishWidgetFeed(
      feed([task('t1', { title: 'Call Sam' }), task('t2', { title: 'Book the room' })]),
    );
    const { getByText, queryByText } = await renderHandler();

    await act(async () => {
      tap('t1');
      tap('t2');
    });
    await settle();

    expect(setTodoDone).not.toHaveBeenCalledWith('t1', true);
    expect(queryByText('Call Sam — done')).toBeNull();
    expect(setTodoDone).toHaveBeenCalledWith('t2', true);
    getByText('Book the room — done');
  });

  it('handles a link that arrived before it mounted (a cold start)', async () => {
    publishWidgetFeed(feed([task('t1')]));
    tap('t1');
    await renderHandler();
    await settle();

    expect(setTodoDone).toHaveBeenCalledWith('t1', true);
  });

  it('writes once when the same link arrives twice', async () => {
    publishWidgetFeed(feed([task('t1')]));
    await renderHandler();

    await act(async () => {
      requestWidgetTodoDone('t1', 'me', (clock += 60_000));
      requestWidgetTodoDone('t1', 'me', clock + 10);
    });
    await settle();

    expect(setTodoDone).toHaveBeenCalledTimes(1);
  });

  it('says so, with no write, when the to-do is already done', async () => {
    publishWidgetFeed(feed([task('t1', { status: 'completed' })]));
    const { getByText } = await renderHandler();

    await act(async () => void tap('t1'));
    await settle();

    expect(setTodoDone).not.toHaveBeenCalled();
    getByText('That to-do is already done.');
  });

  it('never writes a to-do that is not the reader\'s, or that it cannot find', async () => {
    jest.useFakeTimers();
    try {
      publishWidgetFeed(feed([task('mine')]));
      const { getByText } = await renderHandler();

      await act(async () => void tap('someone-elses'));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(WIDGET_TODO_WAIT_MS);
      });

      expect(setTodoDone).not.toHaveBeenCalled();
      getByText('Couldn’t find that to-do. It may have changed — check My Day.');
    } finally {
      jest.useRealTimers();
    }
  });

  it('writes nothing while the owner is seeing the app as someone else', async () => {
    mockAuth.isImpersonating = true;
    publishWidgetFeed(feed([task('t1')]));
    const { getByText } = await renderHandler();

    await act(async () => void tap('t1'));
    await settle();

    expect(setTodoDone).not.toHaveBeenCalled();
    getByText('Switch back to your own view to mark this done.');
  });

  it('says the write failed, and never "done", when it did not go through', async () => {
    mockSetTodoDone.mockResolvedValueOnce(false);
    publishWidgetFeed(feed([task('t1', { title: 'Call Sam' })]));
    const { getByText, queryByText } = await renderHandler();

    await act(async () => void tap('t1'));
    await settle();

    expect(setTodoDone).toHaveBeenCalledWith('t1', true);
    getByText('Couldn’t mark Call Sam done. Try again from My Day.');
    expect(queryByText('Call Sam — done')).toBeNull();
    expect(queryByText('Undo')).toBeNull();
  });

  it('treats a write that throws as failed, and still handles the next link', async () => {
    mockSetTodoDone.mockRejectedValueOnce(new Error('boom'));
    publishWidgetFeed(feed([task('t1', { title: 'Call Sam' }), task('t2', { title: 'Book the room' })]));
    const { getByText } = await renderHandler();

    await act(async () => void tap('t1'));
    await settle();
    getByText('Couldn’t mark Call Sam done. Try again from My Day.');

    await act(async () => void tap('t2'));
    await settle();
    expect(setTodoDone).toHaveBeenLastCalledWith('t2', true);
    getByText('Book the room — done');
  });

  it('says so when Undo does not go through', async () => {
    publishWidgetFeed(feed([task('t1', { title: 'Call Sam' })]));
    const { getByText } = await renderHandler();
    await act(async () => void tap('t1'));
    await settle();

    mockSetTodoDone.mockResolvedValueOnce(false);
    await fireEvent.press(getByText('Undo'));
    await settle();

    getByText('Couldn’t undo that. Check My Day.');
  });

  it('offline: says it will sync, does not hold up the next link, and reports a write that later fails', async () => {
    jest.useFakeTimers();
    try {
      let failFirst: (ok: boolean) => void = () => {};
      mockSetTodoDone.mockImplementationOnce(
        () => new Promise<boolean>((resolve) => (failFirst = resolve)),
      );
      publishWidgetFeed(feed([task('t1', { title: 'Call Sam' }), task('t2', { title: 'Book the room' })]));
      const { getByText } = await renderHandler();

      await act(async () => void tap('t1'));
      await act(async () => void tap('t2'));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(WIDGET_TODO_WRITE_WAIT_MS);
      });

      // The first write is still waiting for the network; the second tap was handled anyway.
      expect(setTodoDone).toHaveBeenCalledWith('t2', true);
      getByText('Book the room — done');

      // When the held write finally fails, the reader is told.
      await act(async () => failFirst(false));
      getByText('Couldn’t mark Call Sam done. Try again from My Day.');
    } finally {
      jest.useRealTimers();
    }
  });

  it('offline: shows that the to-do is done on this phone and will sync', async () => {
    jest.useFakeTimers();
    try {
      mockSetTodoDone.mockImplementationOnce(() => new Promise<boolean>(() => {}));
      publishWidgetFeed(feed([task('t1', { title: 'Call Sam' })]));
      const { getByText } = await renderHandler();

      await act(async () => void tap('t1'));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(WIDGET_TODO_WRITE_WAIT_MS);
      });

      getByText('Call Sam — done on this phone. It will sync when you’re back online.');
      getByText('Undo');
    } finally {
      jest.useRealTimers();
    }
  });

  it('drops a link that arrived for someone who has since signed out', async () => {
    publishWidgetFeed(feed([task('t1', { assigneeId: 'earlier' })], 'earlier'));
    tap('t1', 'earlier');
    await renderHandler();
    await settle();

    expect(setTodoDone).not.toHaveBeenCalled();
  });
});
