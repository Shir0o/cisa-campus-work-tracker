// Whether the Home and Lock Screen widgets may carry free-text to-do titles
// and prayer text in their snapshot (plugins/widgets/README.md, Privacy).
//
// DEVICE-LOCAL and OFF by default: the snapshot the app writes to Android
// SharedPreferences or the iOS App Group holds no personal text until the
// reader turns this on for this phone. Kept beside the queue prefs rather than
// in Firestore so the default needs no rules change or server round-trip.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

export interface WidgetPrefs {
  /** Show truncated to-do titles and prayer text on the widgets. */
  showText: boolean;
}

export const WIDGET_PREFS_DEFAULTS: WidgetPrefs = { showText: false };

const PREFS_PREFIX = 'cisa.widgets.prefs.';

type Listener = () => void;

const subs = new Set<Listener>();
const cache: Record<string, WidgetPrefs> = {};
const hydrated = new Set<string>();

const keyFor = (uid: string) => PREFS_PREFIX + uid;

const normalize = (raw: unknown): WidgetPrefs => ({
  showText: (raw as { showText?: unknown } | null)?.showText === true,
});

const emit = () =>
  subs.forEach((fn) => {
    try {
      fn();
    } catch {
      /* a broken listener shouldn't stop the others */
    }
  });

const save = (uid: string) => {
  AsyncStorage.setItem(keyFor(uid), JSON.stringify(cache[uid])).catch((e) => {
    console.warn('Could not save widget preferences; they will not survive a restart.', e);
  });
};

function hydrate(uid: string) {
  if (hydrated.has(uid)) return;
  hydrated.add(uid);
  AsyncStorage.getItem(keyFor(uid))
    .then((raw) => {
      if (!raw) return;
      cache[uid] = normalize(JSON.parse(raw));
      emit();
    })
    .catch((e) => {
      console.warn('Could not read saved widget preferences; using the defaults.', e);
    });
}

function get(uid: string): WidgetPrefs {
  hydrate(uid);
  return (cache[uid] ??= { ...WIDGET_PREFS_DEFAULTS });
}

export const WidgetPrefsStore = {
  for: (uid: string): WidgetPrefs => get(uid),

  set(uid: string, patch: Partial<WidgetPrefs>) {
    cache[uid] = normalize({ ...get(uid), ...patch });
    save(uid);
    emit();
  },

  subscribe(fn: Listener): () => void {
    subs.add(fn);
    return () => {
      subs.delete(fn);
    };
  },
};

/** Subscribe a component to the reader's widget text preference. Signed out,
 *  it reads the default (off) and saves nothing. */
export function useWidgetPrefs(uid: string | null): {
  prefs: WidgetPrefs;
  setShowText: (showText: boolean) => void;
} {
  const [, force] = useState(0);
  useEffect(() => WidgetPrefsStore.subscribe(() => force((n) => n + 1)), []);

  return {
    prefs: uid ? WidgetPrefsStore.for(uid) : WIDGET_PREFS_DEFAULTS,
    setShowText: (showText: boolean) => {
      if (uid) WidgetPrefsStore.set(uid, { showText });
    },
  };
}
