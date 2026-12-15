// "Mark done" on the Today widget (plugins/widgets/README.md). The widget holds
// no credentials, so its button only opens `<scheme>://todo-done?id=<todoId>`;
// app/todo-done.tsx queues the id here and WidgetTodoDoneHandler (mounted in
// the root navigator) completes it through the app's own data layer.
//
// The to-do is looked up in the role home's existing tasks subscription (the
// widget feed, `assigneeId == uid`), so this adds no Firestore read of its own.
import type { Task } from '@cisa/core';
import { getWidgetFeed, subscribeWidgetFeed } from './widgetFeed';

/** The deep link's path: `<scheme>://todo-done?id=<todoId>`. */
export const TODO_DONE_PATH = 'todo-done';
/** A second copy of the same link inside this window is the same tap. */
export const TODO_DONE_DEDUPE_MS = 5_000;

/** The to-do id a "Mark done" link carries, or null when it is not a single
 *  Firestore document id. */
export function todoDoneIdFrom(param: unknown): string | null {
  const raw = Array.isArray(param) ? param[0] : param;
  if (typeof raw !== 'string') return null;
  const id = raw.trim();
  if (!id || id.length > 128 || id.includes('/') || id === '.' || id === '..') return null;
  return id;
}

export type TodoDoneDecision =
  | { kind: 'complete'; task: Task }
  | { kind: 'already_done' }
  /** Unknown, deleted, or not assigned to the reader — told apart from nothing. */
  | { kind: 'unavailable' }
  /** The owner is seeing the app as someone else (see ContactScreen's canWrite). */
  | { kind: 'not_allowed' };

/**
 * Whether the reader may complete `task` from the widget. The same rule My Day
 * uses to offer "Done": a to-do assigned to the reader that is still open
 * (@cisa/core `buildQueue` and `ftTodos`), and no writes while impersonating.
 */
export function decideTodoDone(
  task: Task | undefined,
  viewer: { uid: string; canWrite: boolean },
): TodoDoneDecision {
  if (!viewer.canWrite) return { kind: 'not_allowed' };
  if (!task || task.assigneeId !== viewer.uid) return { kind: 'unavailable' };
  if (task.status === 'completed' || task.status === 'canceled') return { kind: 'already_done' };
  return { kind: 'complete', task };
}

export interface TodoDoneRequest {
  id: string;
  /** Who was signed in when the link arrived; a request for anyone else is dropped. */
  uid: string;
}

let pending: TodoDoneRequest[] = [];
const lastSeen = new Map<string, number>();
const listeners = new Set<() => void>();

/** Queue a link's to-do for the handler. False when the same link already
 *  arrived within TODO_DONE_DEDUPE_MS (a cold start can deliver it twice). */
export function requestWidgetTodoDone(id: string, uid: string, now: number = Date.now()): boolean {
  const key = `${uid}\n${id}`;
  const seen = lastSeen.get(key);
  if (seen !== undefined && now - seen < TODO_DONE_DEDUPE_MS) return false;
  lastSeen.set(key, now);
  pending.push({ id, uid });
  listeners.forEach((listener) => listener());
  return true;
}

/** Every queued request, oldest first; the queue is emptied. */
export function takeWidgetTodoDoneRequests(): TodoDoneRequest[] {
  const taken = pending;
  pending = [];
  return taken;
}

export function subscribeWidgetTodoDone(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The to-do `id` from `uid`'s home feed, waiting up to `timeoutMs` for the
 *  home to publish it (it may still be loading after a cold start). */
export function waitForWidgetTask(id: string, uid: string, timeoutMs: number): Promise<Task | undefined> {
  const find = () => {
    const feed = getWidgetFeed();
    return feed?.uid === uid ? feed.tasks.find((t) => t.id === id) : undefined;
  };
  return new Promise((resolve) => {
    const now = find();
    if (now) {
      resolve(now);
      return;
    }
    let unsubscribe = () => {};
    const timer = setTimeout(() => {
      unsubscribe();
      resolve(find());
    }, timeoutMs);
    unsubscribe = subscribeWidgetFeed(() => {
      const found = find();
      if (!found) return;
      clearTimeout(timer);
      unsubscribe();
      resolve(found);
    });
  });
}
