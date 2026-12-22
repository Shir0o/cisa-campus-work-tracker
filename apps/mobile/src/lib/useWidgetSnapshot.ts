// Keeps the Home and Lock Screen widgets' snapshot current (see
// widgetSnapshot.ts and plugins/widgets/README.md). Mounted once, in the root
// navigator: it rebuilds the snapshot whenever the role home publishes new
// data (widgetFeed.ts), debounced, writes straight away when the app leaves the
// foreground, and replaces everything with the signed-out snapshot whenever
// there is no approved user of their own: signed out, not approved (yet or any
// more), without a role, or the owner seeing the app as someone else.
//
// Its own reads are the two the homes do not hold for every role, through the
// app's existing subscriptions: the team's day goal and the reader's own
// prayers.
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import type { DayGoal, PersonalPrayer } from '@cisa/core';
import { setSnapshot } from '../../modules/widget-bridge';
import { useAuth } from './AuthProvider';
import { useLanguage } from './LanguageProvider';
import { subscribeDayGoal } from './data/goal';
import { subscribePersonalPrayers } from './data/personalPrayers';
import { getWidgetFeed, subscribeWidgetFeed } from './widgetFeed';
import { buildWidgetSnapshot, emptySnapshot } from './widgetSnapshot';
import { useWidgetPrefs } from './widgetPrefs';

export const WIDGET_WRITE_DEBOUNCE_MS = 1500;

const quiet = () => {};

export function useWidgetSnapshot(): void {
  const { user, uid, role, isApproved, isImpersonating, loading } = useAuth();
  const { t } = useLanguage();
  const signedInUid = !loading && user && role && isApproved && !isImpersonating ? uid : null;
  // Off unless the reader opted in on this phone (widgetPrefs.ts).
  const { prefs: widgetPrefs } = useWidgetPrefs(signedInUid);
  const showText = widgetPrefs.showText;
  // Once the session has resolved, anything short of that shows no one's data.
  const cleared = !loading && !signedInUid;
  const isFullTimer = role === 'admin';
  // What was last written, minus its timestamp, so an unchanged rebuild does
  // not spend a widget reload.
  const lastKey = useRef<string | null>(null);
  // The prayer this day showed, so a change to the open list does not reshuffle it.
  const lastPrayer = useRef<{ day: string; id: string } | null>(null);

  useEffect(() => {
    lastPrayer.current = null;
  }, [signedInUid]);

  useEffect(() => {
    if (!signedInUid) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let dayGoal: DayGoal | null = null;
    let personalPrayers: PersonalPrayer[] = [];

    const flush = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      const feed = getWidgetFeed();
      if (!feed || feed.uid !== signedInUid) return;
      const reviewed = feed.around?.reviewed;
      const snapshot = buildWidgetSnapshot({
        now: Date.now(),
        uid: signedInUid,
        isFullTimer,
        t,
        onYouCount: feed.onYouCount,
        contacts: feed.contacts,
        interactions: feed.interactions,
        events: feed.events,
        tasks: feed.tasks,
        around: feed.around && reviewed ? { ...feed.around, reviewed } : null,
        dayGoal,
        personalPrayers,
        previousPrayer: lastPrayer.current,
        showText,
      });
      lastPrayer.current = snapshot.prayer
        ? { day: snapshot.day, id: snapshot.prayer.id }
        : null;
      const key = JSON.stringify({ ...snapshot, updatedAt: null });
      if (key === lastKey.current) return;
      lastKey.current = key;
      setSnapshot(JSON.stringify(snapshot));
    };
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, WIDGET_WRITE_DEBOUNCE_MS);
    };

    const unsubscribes = [
      subscribeWidgetFeed(schedule),
      subscribeDayGoal((goal) => {
        dayGoal = goal;
        schedule();
      }, quiet),
      subscribePersonalPrayers(
        signedInUid,
        (prayers) => {
          personalPrayers = prayers;
          schedule();
        },
        quiet,
      ),
    ];
    const appState = AppState.addEventListener('change', (state) => {
      if (state !== 'active') flush();
    });
    schedule();

    return () => {
      if (timer) clearTimeout(timer);
      unsubscribes.forEach((unsubscribe) => unsubscribe());
      appState.remove();
    };
  }, [signedInUid, isFullTimer, t, showText]);

  useEffect(() => {
    if (!cleared) return;
    lastKey.current = null;
    lastPrayer.current = null;
    setSnapshot(JSON.stringify(emptySnapshot(t)));
  }, [cleared, t]);
}
