// What the role homes hand the widget writer (useWidgetSnapshot), so the
// widgets reuse the subscriptions those screens already hold instead of
// opening queries of their own. Module-level and outside React on purpose: the
// writer lives in the root navigator, and a state update there on every
// Firestore snapshot would re-render the whole app shell.
import type { Contact, Event, Interaction, Task, ThreadMessageWithContact } from '@cisa/core';

export interface WidgetFeed {
  /** Whose data this is — the writer drops a feed from another identity. */
  uid: string;
  /** The role home's own "waiting on you" number. */
  onYouCount: number;
  contacts: Contact[];
  interactions: Interaction[];
  events: Event[];
  tasks: Task[];
  /** Full-timers' Around the team inputs; null for a Trainee. `reviewed` (the
   *  Reviewed stamps in `inboxState/{uid}`) is null until that doc arrives, and
   *  the Around count stays null until then. */
  around: {
    threads: ThreadMessageWithContact[];
    personalContactIds: string[] | null;
    reviewed: ReadonlySet<string> | null;
  } | null;
}

let current: WidgetFeed | null = null;
const listeners = new Set<() => void>();

export function publishWidgetFeed(feed: WidgetFeed | null): void {
  current = feed;
  listeners.forEach((listener) => listener());
}

export function getWidgetFeed(): WidgetFeed | null {
  return current;
}

export function subscribeWidgetFeed(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
