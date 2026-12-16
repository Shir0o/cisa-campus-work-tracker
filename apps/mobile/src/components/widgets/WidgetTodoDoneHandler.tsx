// Completes the to-dos the Today widget's "Mark done" button asks for
// (src/lib/widgetTodoDone.ts). Mounted once in the root navigator, only while
// an approved teammate is signed in, so it never writes for nobody.
//
// The write is the same one My Day makes (`setTodoDone`), so the home's own
// subscription sees the change, republishes the widget feed, and the widget
// snapshot drops the row. The toast says what really happened: done, failed,
// or (offline) done on this phone and waiting to sync.
import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../lib/AuthProvider';
import { useLanguage } from '../../lib/LanguageProvider';
import { setTodoDone } from '../../lib/data/todos';
import {
  decideTodoDone,
  subscribeWidgetTodoDone,
  takeWidgetTodoDoneRequests,
  waitForWidgetTask,
  type TodoDoneRequest,
} from '../../lib/widgetTodoDone';
import { Snackbar } from '../ui';

/** How long a cold start waits for the home to load the reader's to-dos. */
export const WIDGET_TODO_WAIT_MS = 8_000;
/** How long to wait for the write before saying it will sync. Offline,
 *  Firestore holds the write until it is back online; the next link is not
 *  held up behind it. */
export const WIDGET_TODO_WRITE_WAIT_MS = 4_000;

/** `write`'s result, or 'pending' if it has not settled within `ms`. */
function settleWithin(
  write: Promise<boolean>,
  ms: number,
): Promise<boolean | 'pending'> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve('pending'), ms);
    void write.then((ok) => {
      clearTimeout(timer);
      resolve(ok);
    });
  });
}

export function WidgetTodoDoneHandler() {
  const { uid, isImpersonating } = useAuth();
  const { t } = useLanguage();
  // `n` remounts the snackbar per toast so each gets its full time on screen.
  const [toast, setToast] = useState<{ message: string; undo?: () => void; n: number } | null>(null);
  // The handler below outlives renders; it reads who is signed in now.
  const latest = useRef({ uid, isImpersonating, t });
  useEffect(() => {
    latest.current = { uid, isImpersonating, t };
  });

  useEffect(() => {
    let alive = true;
    let chain = Promise.resolve();
    const show = (message: string, undo?: () => void) => {
      if (alive) setToast((prev) => ({ message, undo, n: (prev?.n ?? 0) + 1 }));
    };

    const handle = async ({ id, uid: requestedBy }: TodoDoneRequest) => {
      if (requestedBy !== latest.current.uid) return;
      const canWrite = !latest.current.isImpersonating;
      const task = canWrite ? await waitForWidgetTask(id, requestedBy, WIDGET_TODO_WAIT_MS) : undefined;
      if (!alive || latest.current.uid !== requestedBy) return;
      const tr = latest.current.t;
      const decision = decideTodoDone(task, { uid: requestedBy, canWrite });
      // Only tell the person who tapped, while they are still signed in.
      const stillHere = () => alive && latest.current.uid === requestedBy;
      switch (decision.kind) {
        case 'complete': {
          const { title } = decision.task;
          const failed = () => {
            if (stillHere()) show(latest.current.t('mobile.widgets.todo_failed').replace('{title}', title));
          };
          const undo = () => {
            if (alive) setToast(null);
            void setTodoDone(id, false)
              .catch(() => false)
              .then((ok) => {
                if (!ok && stillHere()) show(latest.current.t('mobile.widgets.todo_undo_failed'));
              });
          };
          const write = setTodoDone(id, true).catch(() => false);
          const result = await settleWithin(write, WIDGET_TODO_WRITE_WAIT_MS);
          if (!stillHere()) return;
          if (result === false) {
            failed();
          } else if (result === true) {
            show(tr('mobile.widgets.todo_done').replace('{title}', title), undo);
          } else {
            // Offline: done on this phone, and it syncs later. Should it fail
            // then, say so.
            show(tr('mobile.widgets.todo_done_offline').replace('{title}', title), undo);
            void write.then((ok) => {
              if (!ok) failed();
            });
          }
          return;
        }
        case 'already_done':
          show(tr('mobile.widgets.todo_already_done'));
          return;
        case 'unavailable':
          show(tr('mobile.widgets.todo_unavailable'));
          return;
        case 'not_allowed':
          show(tr('mobile.widgets.todo_not_allowed'));
          return;
      }
    };

    // One at a time, in the order the links arrived.
    const drain = () => {
      for (const request of takeWidgetTodoDoneRequests()) {
        // A link that fails must not stop the ones after it.
        chain = chain
          .then(() => handle(request))
          .catch((error) => console.warn('Widget Mark done failed:', error));
      }
    };
    const unsubscribe = subscribeWidgetTodoDone(drain);
    drain();
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  if (!toast) return null;
  return (
    <Snackbar
      key={toast.n}
      message={toast.message}
      actionLabel={toast.undo ? t('mobile.queue.undo') : undefined}
      onAction={toast.undo}
      onDismiss={() => setToast(null)}
    />
  );
}
