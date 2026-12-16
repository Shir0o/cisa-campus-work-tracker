import type { Task } from '@cisa/core';
import { publishWidgetFeed, type WidgetFeed } from './widgetFeed';
import {
  TODO_DONE_DEDUPE_MS,
  decideTodoDone,
  requestWidgetTodoDone,
  takeWidgetTodoDoneRequests,
  todoDoneIdFrom,
  waitForWidgetTask,
} from './widgetTodoDone';

const task = (id: string, over: Partial<Task> = {}): Task =>
  ({ id, title: `To-do ${id}`, priority: 'medium', status: 'pending', assigneeId: 'me', ...over }) as Task;

const feed = (over: Partial<WidgetFeed> = {}): WidgetFeed => ({
  uid: 'me',
  onYouCount: 0,
  contacts: [],
  interactions: [],
  events: [],
  tasks: [],
  around: null,
  ...over,
});

describe('todoDoneIdFrom', () => {
  it('reads the id a "Mark done" link carries', () => {
    expect(todoDoneIdFrom('abc123')).toBe('abc123');
    expect(todoDoneIdFrom(['abc123', 'other'])).toBe('abc123');
    expect(todoDoneIdFrom('  abc123 ')).toBe('abc123');
  });

  it('refuses anything that is not a single Firestore document id', () => {
    for (const bad of [undefined, null, 42, '', '   ', 'tasks/abc', '.', '..', 'x'.repeat(129), []]) {
      expect(todoDoneIdFrom(bad)).toBeNull();
    }
  });
});

describe('decideTodoDone', () => {
  const me = { uid: 'me', canWrite: true };

  it('completes an open to-do assigned to the reader', () => {
    const t = task('t1');
    expect(decideTodoDone(t, me)).toEqual({ kind: 'complete', task: t });
  });

  it('says so, without a write, when the to-do is already done or closed', () => {
    expect(decideTodoDone(task('t1', { status: 'completed' }), me)).toEqual({ kind: 'already_done' });
    expect(decideTodoDone(task('t1', { status: 'canceled' }), me)).toEqual({ kind: 'already_done' });
  });

  it('treats an unknown or someone else\'s to-do alike, so it never writes one', () => {
    expect(decideTodoDone(undefined, me)).toEqual({ kind: 'unavailable' });
    expect(decideTodoDone(task('t1', { assigneeId: 'someone-else' }), me)).toEqual({ kind: 'unavailable' });
    expect(decideTodoDone(task('t1', { assigneeId: null }), me)).toEqual({ kind: 'unavailable' });
  });

  it('writes nothing while the owner is seeing the app as someone else', () => {
    expect(decideTodoDone(task('t1'), { uid: 'me', canWrite: false })).toEqual({ kind: 'not_allowed' });
  });
});

describe('requestWidgetTodoDone', () => {
  beforeEach(() => {
    takeWidgetTodoDoneRequests();
  });

  it('queues a request until the handler takes it', () => {
    expect(requestWidgetTodoDone('t1', 'me', 1_000)).toBe(true);
    expect(takeWidgetTodoDoneRequests()).toEqual([{ id: 't1', uid: 'me' }]);
    expect(takeWidgetTodoDoneRequests()).toEqual([]);
  });

  it('ignores the same link arriving twice (cold start plus the URL event)', () => {
    expect(requestWidgetTodoDone('t2', 'me', 10_000)).toBe(true);
    expect(requestWidgetTodoDone('t2', 'me', 10_000 + TODO_DONE_DEDUPE_MS - 1)).toBe(false);
    expect(takeWidgetTodoDoneRequests()).toEqual([{ id: 't2', uid: 'me' }]);
  });

  it('accepts the same to-do again once the window has passed (after an Undo)', () => {
    expect(requestWidgetTodoDone('t3', 'me', 20_000)).toBe(true);
    expect(requestWidgetTodoDone('t3', 'me', 20_000 + TODO_DONE_DEDUPE_MS)).toBe(true);
    expect(takeWidgetTodoDoneRequests()).toHaveLength(2);
  });
});

describe('waitForWidgetTask', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    publishWidgetFeed(null);
  });
  afterEach(() => jest.useRealTimers());

  it('finds the to-do in the home\'s feed straight away', async () => {
    publishWidgetFeed(feed({ tasks: [task('t1')] }));
    await expect(waitForWidgetTask('t1', 'me', 5_000)).resolves.toEqual(task('t1'));
  });

  it('waits for the home to publish its feed (a cold start)', async () => {
    const found = waitForWidgetTask('t1', 'me', 5_000);
    publishWidgetFeed(feed({ tasks: [] }));
    publishWidgetFeed(feed({ tasks: [task('t1')] }));
    await expect(found).resolves.toEqual(task('t1'));
  });

  it('never reads another identity\'s feed', async () => {
    const found = waitForWidgetTask('t1', 'me', 5_000);
    publishWidgetFeed(feed({ uid: 'someone-else', tasks: [task('t1', { assigneeId: 'someone-else' })] }));
    jest.advanceTimersByTime(5_000);
    await expect(found).resolves.toBeUndefined();
  });

  it('gives up after the timeout when the to-do never turns up', async () => {
    publishWidgetFeed(feed({ tasks: [task('other')] }));
    const found = waitForWidgetTask('t1', 'me', 5_000);
    jest.advanceTimersByTime(5_000);
    await expect(found).resolves.toBeUndefined();
  });
});
