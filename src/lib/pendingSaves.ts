// Text typed in a box that saves a moment later (Semester Review's notes) sits
// in memory until that save goes out, and the save itself is a request still in
// flight for a moment after. A page reload drops both: the app reloads itself
// after a release (lazyWithRetry, the "app was updated" screen), and Firestore
// keeps no unsent writes across a reload here.
//
// Each such box registers here while it has something waiting. Before the app
// reloads itself, it sends every waiting save and waits (briefly) for them and
// for saves already in flight. When the tab closes or refreshes with text still
// unsaved, the browser asks the person whether to leave.

export interface PendingSave {
  /** Whether the box holds text it hasn't sent yet. */
  pending: () => boolean;
  /** Sends that text now. */
  flush: () => Promise<unknown> | unknown;
}

const boxes = new Set<PendingSave>();
const inFlight = new Set<Promise<unknown>>();

/** Keeps a box's waiting save known until the returned function is called. */
export function registerPendingSave(box: PendingSave): () => void {
  boxes.add(box);
  return () => {
    boxes.delete(box);
  };
}

/** Counts a save that has gone out but not landed, so a reload waits for it. */
export function trackSave<T>(save: Promise<T>): Promise<T> {
  const settled = save.then(
    () => undefined,
    () => undefined,
  );
  inFlight.add(settled);
  void settled.then(() => inFlight.delete(settled));
  return save;
}

/** Whether any box has text that isn't saved yet, or a save still on its way. */
export function hasPendingSaves(): boolean {
  if (inFlight.size > 0) return true;
  for (const box of boxes) if (box.pending()) return true;
  return false;
}

/** Sends every waiting save, then waits for all saves in flight, at most `timeoutMs`. */
export async function flushPendingSaves(timeoutMs = 3000): Promise<void> {
  for (const box of [...boxes]) {
    if (!box.pending()) continue;
    try {
      const result = box.flush();
      if (result instanceof Promise) trackSave(result);
    } catch {
      // A box that can't save now keeps its text; the others still go.
    }
  }
  if (inFlight.size === 0) return;
  await Promise.race([
    Promise.all([...inFlight]),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}

/** Reloads the page once every waiting save has gone out (or the wait ran out). */
export async function reloadAfterSaving(timeoutMs?: number): Promise<void> {
  // Nothing waiting: reload at once, as before.
  if (hasPendingSaves()) await flushPendingSaves(timeoutMs);
  window.location.reload();
}

let guarding = false;

/** Saves on page close, and asks before leaving while text is still unsaved. */
export function installUnloadGuard(): void {
  if (guarding || typeof window === 'undefined') return;
  guarding = true;
  window.addEventListener('beforeunload', (event) => {
    if (!hasPendingSaves()) return;
    void flushPendingSaves();
    // The browser shows its own "Leave site?" question; its wording is its own.
    event.preventDefault();
    event.returnValue = '';
  });
  // iOS Safari and the mobile WebView skip `beforeunload`; `pagehide` is the
  // last chance there to send what is waiting.
  window.addEventListener('pagehide', () => {
    if (hasPendingSaves()) void flushPendingSaves();
  });
}

/** Test hook: forget every registered box and save. */
export function resetPendingSaves(): void {
  boxes.clear();
  inFlight.clear();
}
