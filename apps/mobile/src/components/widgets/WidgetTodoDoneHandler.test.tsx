import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import type { Task } from '@cisa/core';
import { ThemeProvider } from '../../theme/ThemeProvider';
import { setTodoDone } from '../../lib/data/todos';
import { publishWidgetFeed, type WidgetFeed } from '../../lib/widgetFeed';
import { requestWidgetTodoDone, takeWidgetTodoDoneRequests } from '../../lib/widgetTodoDone';
import { WIDGET_TODO_WAIT_MS, WidgetTodoDoneHandler } from './WidgetTodoDoneHandler';

type AuthState = { uid: string | null; user: object | null; isImpersonating: boolean };
const mockAuth: AuthState = { uid: 'me', user: {}, isImpersonating: false };
jest.mock('../../lib/AuthProvider', () => ({ useAuth: () => mockAuth }));

jest.mock('../../lib/data/todos', () => ({ setTodoDone: jest.fn(() => Promise.resolve()) }));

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

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(mockAuth, { uid: 'me', user: {}, isImpersonating: false });
  takeWidgetTodoDoneRequests();
  publishWidgetFeed(null);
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

  it('drops a link that arrived for someone who has since signed out', async () => {
    publishWidgetFeed(feed([task('t1', { assigneeId: 'earlier' })], 'earlier'));
    tap('t1', 'earlier');
    await renderHandler();
    await settle();

    expect(setTodoDone).not.toHaveBeenCalled();
  });
});
