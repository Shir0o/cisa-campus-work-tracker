// Completes the to-dos the Today widget's "Mark done" button asks for
// (src/lib/widgetTodoDone.ts). Mounted once in the root navigator, only while
// an approved teammate is signed in, so it never writes for nobody.
//
// The write is the same one My Day makes (`setTodoDone`), so the home's own
// subscription sees the change, republishes the widget feed, and the widget
// snapshot drops the row.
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
      switch (decision.kind) {
        case 'complete':
          await setTodoDone(id, true);
          show(tr('mobile.widgets.todo_done').replace('{title}', decision.task.title), () => {
            void setTodoDone(id, false);
            if (alive) setToast(null);
          });
          return;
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
      for (const request of takeWidgetTodoDoneRequests()) chain = chain.then(() => handle(request));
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
