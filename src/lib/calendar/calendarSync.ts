// ============================================================
// THE SHARED CALENDAR, READ INTO THIS APP
// Source: github.com/Shir0o/shared-calendar
//
// One-way: Calendar → app. NOTHING here ever writes back: the calendar has no
// attendees field ("events have NO attendees"), so a roster could not go back
// even if we wanted it to. The calendar owns *when and where*; this app owns
// *who was there and what it did for them*.
//
// Everything synced is FULL-TIMER / ADMIN / MANAGER ONLY.
// ============================================================

import { useEffect, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { signInAnonymously, onAuthStateChanged } from 'firebase/auth';
import { calDb, calAuth } from './firebase';
import { oneOffSection } from '../semesterReviewSections';

export interface CalCategory {
  id: string;
  label: string;
  dot: string;
}

export const CAL_CATEGORIES: CalCategory[] = [
  { id: 'product', label: 'Product', dot: '#705335' },
  { id: 'meeting', label: 'Meeting', dot: '#63599e' },
  { id: 'social', label: 'Social', dot: '#486349' },
  { id: 'workshop', label: 'Workshop', dot: '#8f485d' },
  { id: 'deadline', label: 'Deadline', dot: '#944a38' },
  { id: 'travel', label: 'Travel', dot: '#2c636f' },
  { id: 'holiday', label: 'Holiday', dot: '#725c10' },
];

export const CAL_CAT_BY_ID: Record<string, CalCategory> = Object.fromEntries(
  CAL_CATEGORIES.map((c) => [c.id, c]),
);

export interface CalRRule {
  freq: 'daily' | 'weekly' | 'monthly' | 'yearly';
  interval?: number;
  byday?: string[];
  until?: string;
  count?: number;
  exdates?: string[];
}

export interface CalRawEvent {
  id: string;
  title: string;
  cat: string;
  start: Date;
  end?: Date;
  dur?: number;
  allDay?: boolean;
  loc?: string;
  notes?: string;
  rrule?: CalRRule;
  __seriesId?: string;
  __instanceDate?: string;
}

export interface CalAwayItem {
  id: string;
  who: { name: string; id?: string } | null;
  title: string;
  from: Date;
  to: Date;
  synced: true;
}

export interface CalContextItem {
  id: string;
  title: string;
  date: Date;
  to: Date;
  allDay: boolean;
  cat: string;
  catLabel: string;
  time: string;
  synced: true;
}

const CAL_MS_DAY = 24 * 60 * 60 * 1000;
const CAL_BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

export function calStartOfDay(d: Date | string | number): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function calAddDays(d: Date | string | number, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

export function calStartOfWeek(d: Date | string | number): Date {
  const x = calStartOfDay(d);
  x.setDate(x.getDate() - x.getDay());
  return x;
}

export function calISO(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function calTimeLabel(d: Date): string {
  let h = d.getHours();
  const m = d.getMinutes();
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${String(m).padStart(2, '0')} ${ap}`;
}

export function calEventEnd(ev: { start: Date; end?: Date; dur?: number; allDay?: boolean }): Date {
  if (ev.end) return new Date(ev.end);
  if (ev.allDay) return calAddDays(ev.start, 1);
  return new Date(ev.start.getTime() + (ev.dur || 30) * 60000);
}

// Recurrence expansion ported faithfully from calendar pure functions
const CAL_BYDAY_PARSED: Record<string, { ord: number | null; dow: number } | null> = {};
function calParseByday(code: string) {
  if (code in CAL_BYDAY_PARSED) return CAL_BYDAY_PARSED[code];
  const m = /^(-?\d+)?([A-Z]{2})$/.exec(code);
  if (!m) return (CAL_BYDAY_PARSED[code] = null);
  const dow = CAL_BYDAY.indexOf(m[2]);
  if (dow < 0) return (CAL_BYDAY_PARSED[code] = null);
  return (CAL_BYDAY_PARSED[code] = { ord: m[1] ? parseInt(m[1], 10) : null, dow });
}

function calMatchesMonthlyByday(cur: Date, code: string): boolean {
  const p = calParseByday(code);
  if (!p || cur.getDay() !== p.dow) return false;
  if (p.ord === null) return true;
  const lastDay = new Date(cur.getFullYear(), cur.getMonth() + 1, 0).getDate();
  if (p.ord > 0) return Math.floor((cur.getDate() - 1) / 7) + 1 === p.ord;
  return Math.floor((lastDay - cur.getDate()) / 7) + 1 === -p.ord;
}

export function expandCalEvent(ev: CalRawEvent, rangeStart: Date, rangeEnd: Date): CalRawEvent[] {
  if (!ev.rrule) {
    if (calEventEnd(ev) >= rangeStart && rangeEnd > ev.start) return [ev];
    return [];
  }
  const r = ev.rrule;
  const out: CalRawEvent[] = [];
  const exdates = new Set(r.exdates || []);
  const interval = Math.max(1, r.interval || 1);
  const until = (() => {
    if (!r.until) return null;
    let d: Date;
    if (typeof (r.until as any)?.toDate === 'function') {
      d = (r.until as any).toDate();
    } else if (typeof r.until === 'string') {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(r.until.trim());
      if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      d = new Date(r.until);
    } else {
      d = new Date(r.until as any);
    }
    if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0) {
      return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    }
    return d;
  })();
  const dur = ev.dur || 60;
  const seriesStart = calStartOfDay(ev.start);
  let cur = calStartOfDay(rangeStart < seriesStart ? seriesStart : rangeStart);
  const stop = until && until < rangeEnd ? calAddDays(calStartOfDay(until), 1) : rangeEnd;
  let produced = 0;
  let safety = 1000;
  const cap = r.count || 9999;

  while (cur < stop && produced < cap && safety-- > 0) {
    let include = false;
    if (r.freq === 'daily') {
      const diff = Math.floor((cur.getTime() - seriesStart.getTime()) / CAL_MS_DAY);
      include = diff >= 0 && diff % interval === 0;
    } else if (r.freq === 'weekly') {
      const weeks = Math.floor(
        (calStartOfWeek(cur).getTime() - calStartOfWeek(seriesStart).getTime()) / (7 * CAL_MS_DAY),
      );
      if (weeks >= 0 && weeks % interval === 0) {
        include = r.byday && r.byday.length
          ? r.byday.includes(CAL_BYDAY[cur.getDay()])
          : cur.getDay() === seriesStart.getDay();
      }
    } else if (r.freq === 'monthly') {
      const months =
        (cur.getFullYear() - seriesStart.getFullYear()) * 12 +
        (cur.getMonth() - seriesStart.getMonth());
      if (months >= 0 && months % interval === 0) {
        if (r.byday && r.byday.length) {
          include = r.byday.some((c) => calMatchesMonthlyByday(cur, c));
        } else {
          const lastDay = new Date(cur.getFullYear(), cur.getMonth() + 1, 0).getDate();
          include = cur.getDate() === Math.min(seriesStart.getDate(), lastDay);
        }
      }
    } else if (r.freq === 'yearly') {
      const years = cur.getFullYear() - seriesStart.getFullYear();
      if (years >= 0 && years % interval === 0 && cur.getMonth() === seriesStart.getMonth()) {
        const lastDay = new Date(cur.getFullYear(), cur.getMonth() + 1, 0).getDate();
        include = cur.getDate() === Math.min(seriesStart.getDate(), lastDay);
      }
    }

    if (include) {
      const iso = calISO(cur);
      if (!exdates.has(iso)) {
        const inst = new Date(cur);
        inst.setHours(ev.start.getHours(), ev.start.getMinutes(), 0, 0);
        out.push({
          ...ev,
          id: `${ev.id}#${iso}`,
          start: inst,
          dur,
          __seriesId: ev.id,
          __instanceDate: iso,
        });
        produced++;
      }
    }
    cur = calAddDays(cur, 1);
  }
  return out;
}

export function expandCalEvents(events: CalRawEvent[], from: Date, to: Date): CalRawEvent[] {
  const out: CalRawEvent[] = [];
  for (const ev of events) {
    for (const inst of expandCalEvent(ev, from, to)) {
      out.push(inst);
    }
  }
  return out;
}

// ── Feed toggle store ──
export const CAL_SYNC_LS = 'cisa.calsync.v1';
export const CalFeed = (() => {
  const subs = new Set<() => void>();
  let on = (() => {
    try {
      const v = typeof localStorage !== 'undefined' ? localStorage.getItem(CAL_SYNC_LS) : null;
      return v === null ? true : v === '1';
    } catch {
      return true;
    }
  })();
  const notify = () => subs.forEach((f) => f());
  return {
    enabled: () => on,
    setEnabled(v: boolean) {
      on = !!v;
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(CAL_SYNC_LS, on ? '1' : '0');
        }
      } catch {}
      notify();
    },
    subscribe(f: () => void) {
      subs.add(f);
      return () => subs.delete(f);
    },
  };
})();

// Staff first name matcher for travel events
export function calAwayWho(
  ev: { title?: string; notes?: string },
  staffList: Array<{ name: string; id?: string }>,
): { name: string; id?: string } | null {
  const hay = `${ev.title || ''} ${ev.notes || ''}`.toLowerCase();
  return (
    staffList.find((s) => {
      const firstName = (s.name || '').split(' ')[0].toLowerCase();
      return firstName.length >= 2 && hay.includes(firstName);
    }) || null
  );
}

/** A one-off on the shared calendar: a single event, not a series and not
 *  someone's travel, with the day it falls on and where it was. */
export interface CalOneOff {
  id: string;
  title: string;
  /** ISO yyyy-mm-dd. */
  day: string;
  location: string;
}

/** The day an event files under. An all-day event is stored at midnight UTC,
 *  so its day is the UTC date; read with local getters it lands on the day
 *  before in the Americas (#2172). */
function calEventDay(ev: { start: Date; allDay?: boolean }): string {
  if (!ev.allDay) return calISO(ev.start);
  const d = new Date(ev.start);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Event ids from the imported college academic calendar (Google-calendar
 *  feed): term dates, holidays and grade deadlines, none of them the team's. */
const CAL_ACADEMIC_FEED_ID_PREFIX = 'gcal_34412bc0fb4dda9f_';

/** A college registrar date (registration, drop deadlines, finals), a term
 *  boundary, a campus closure or another team's admin meeting: all sit on the
 *  shared calendar, but none is one of the team's own events, so the review
 *  does not report them (#2172). */
const CAL_NOT_A_TEAM_EVENT = new RegExp(
  [
    String.raw`\bregistrar\b`,
    String.raw`\bregistration\b`,
    String.raw`\b(?:add|drop|withdraw(?:al)?)\s+(?:period|deadline)\b`,
    String.raw`\blast day to (?:add|drop|withdraw|register)\b`,
    String.raw`\bcensus date\b`,
    String.raw`\bfinal(?:s|['\u2019]s)?\s+week\b`,
    String.raw`\bgrades?\b.*\bdue\b`,
    String.raw`\b(?:us teams|itero|scpmm)\b`,
    String.raw`\(campus closed\)`,
    String.raw`^\s*holiday:`,
    String.raw`\bfirst day of (?:weekday )?classes\b`,
    String.raw`\binstruction\s+(?:begins|ends)\b`,
    String.raw`\b(?:official )?term start\b`,
    String.raw`\bsemester close\b`,
    String.raw`\bend of \w+ semester\b`,
    String.raw`\b\d+-week\s+session\s+(?:begins|ends)\b`,
    String.raw`^\s*sac begins\b`,
  ].join('|'),
  'i',
);

/** The calendar's one-offs, for the term's sections to report. Travel is away
 *  rather than an event, and an academic-calendar entry, holiday, registrar
 *  date or other team's admin meeting is noise (#2172).
 *
 *  A recurring series is a Rhythm in this app (ADR 0016), so it is left out
 *  when a Rhythm of the same name exists (`rhythmNames`, case-insensitive).
 *  Otherwise it is a standing campus table (e.g. the weekly BFA table), kept
 *  once per occurrence in `range`, or once on its first date with no range.
 *  Only a series whose title names a section (a tag or a known campus title)
 *  is kept: other repeating items ("Gardening", "Message") would only land in
 *  Miscellaneous. */
export function calOneOffs(
  events: CalRawEvent[],
  rhythmNames: Iterable<string> = [],
  range?: { from: Date; to: Date },
): CalOneOff[] {
  const rhythms = new Set([...rhythmNames].map((n) => n.trim().toLowerCase()));
  return events
    .filter(
      (ev) =>
        !ev.id.startsWith(CAL_ACADEMIC_FEED_ID_PREFIX) &&
        ev.cat !== 'travel' &&
        ev.cat !== 'holiday' &&
        !CAL_NOT_A_TEAM_EVENT.test(ev.title) &&
        (!ev.rrule || (!rhythms.has(ev.title.trim().toLowerCase()) && oneOffSection(ev.title) !== 'misc')),
    )
    .flatMap((ev) => (ev.rrule && range ? expandCalEvent(ev, range.from, range.to) : [ev]))
    .map((ev) => ({
      id: ev.id,
      title: ev.title,
      day: ev.__instanceDate ?? calEventDay(ev),
      location: ev.loc ?? '',
    }));
}

// Only context/away items come from the calendar now — the calendar→Gathering
// merge (ADR 0016 decision 2) is gone: nothing here becomes a Gathering
// anymore, since the kind taxonomy it depended on is retired too.
export function calItemsBetween(
  events: CalRawEvent[],
  from: Date,
  to: Date,
  staffList: Array<{ name: string; id?: string }> = [],
): {
  away: CalAwayItem[];
  context: CalContextItem[];
} {
  const away: CalAwayItem[] = [];
  const context: CalContextItem[] = [];

  const expanded = expandCalEvents(events, from, to).sort(
    (a, b) => a.start.getTime() - b.start.getTime(),
  );

  for (const ev of expanded) {
    if (ev.cat === 'travel') {
      const who = calAwayWho(ev, staffList);
      away.push({
        id: ev.id,
        who,
        title: ev.title,
        from: ev.start,
        to: calEventEnd(ev),
        synced: true,
      });
    } else {
      context.push({
        id: ev.id,
        title: ev.title,
        date: ev.start,
        to: calEventEnd(ev),
        allDay: !!ev.allDay,
        cat: ev.cat,
        catLabel: (CAL_CAT_BY_ID[ev.cat] || {}).label || ev.cat,
        time: ev.allDay ? 'All day' : calTimeLabel(ev.start),
        synced: true,
      });
    }
  }

  return { away, context };
}

export function calAwaySentence(away: CalAwayItem[]): string {
  if (!away.length) return '';
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const span = (a: CalAwayItem) => {
    const last = calAddDays(a.to, -1);
    return calISO(a.from) === calISO(last)
      ? dow[a.from.getDay()]
      : `${dow[a.from.getDay()]}–${dow[last.getDay()]}`;
  };

  const parts = away.map(
    (a) => `${a.who ? a.who.name.split(' ')[0] : a.title} is away ${span(a)}`,
  );
  if (parts.length === 1) return `${parts[0]}.`;
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}.`;
}

export const canSeeCalendarSync = (role?: string | null): boolean =>
  role === 'admin' || role === 'manager' || role === 'owner' || role === 'ft';

export const CAL_APP_URL = 'https://shared-calendar-6u6.pages.dev/';

// ── Resilient Firestore subscription (no crash or console spam on permission denial) ──
export function subscribeLiveCalendarEvents(
  onEvents: (events: CalRawEvent[]) => void,
): () => void {
  try {
    if (!calDb) {
      onEvents([]);
      return () => {};
    }

    let unsubSnapshot: (() => void) | null = null;
    let unsubAuth: (() => void) | null = null;
    let isDisposed = false;

    const startSnapshotListener = () => {
      if (isDisposed) return;
      if (unsubSnapshot) {
        unsubSnapshot();
        unsubSnapshot = null;
      }
      unsubSnapshot = onSnapshot(
        collection(calDb, 'events'),
        (snapshot) => {
          const list: CalRawEvent[] = [];
          snapshot.forEach((doc) => {
            const d = doc.data();
            const start = d.start?.toDate ? d.start.toDate() : d.start ? new Date(d.start) : new Date();
            const end = d.end?.toDate ? d.end.toDate() : d.end ? new Date(d.end) : undefined;
            let rrule = d.rrule;
            if (rrule && rrule.until && typeof (rrule.until as any)?.toDate === 'function') {
              rrule = { ...rrule, until: calISO((rrule.until as any).toDate()) };
            }
            list.push({
              id: doc.id,
              title: d.title || '',
              cat: d.cat || 'meeting',
              start,
              end,
              dur: d.dur,
              allDay: !!d.allDay,
              loc: d.loc || '',
              notes: d.notes || '',
              rrule,
            });
          });
          onEvents(list);
        },
        () => {
          // Handle unauthenticated / permission denied silently and return empty list
          onEvents([]);
        },
      );
    };

    if (calAuth && typeof onAuthStateChanged === 'function') {
      let isFirstCall = true;
      unsubAuth = onAuthStateChanged(calAuth, (user) => {
        if (isDisposed) return;
        if (user) {
          if (!isFirstCall) {
            // Re-run listener now that we are authenticated
            startSnapshotListener();
          }
        }
        isFirstCall = false;
      });
    }

    if (calAuth && !calAuth.currentUser && typeof signInAnonymously === 'function') {
      signInAnonymously(calAuth).catch(() => {});
    }

    startSnapshotListener();

    return () => {
      isDisposed = true;
      if (unsubSnapshot) unsubSnapshot();
      if (unsubAuth) unsubAuth();
    };
  } catch {
    onEvents([]);
    return () => {};
  }
}

// ── Hook for reactive calendar sync ──
// The calendar→Gathering merge is gone (ADR 0016 decision 2) — this hook now
// only surfaces "away" (travel) and "context" (everything else, not a
// Gathering) items. The calendar never becomes a roster-bearing Gathering.
export function useCalendarSync(staffList: Array<{ name: string; id?: string }> = []) {
  const [enabled, setEnabledState] = useState(CalFeed.enabled());
  const [rawEvents, setRawEvents] = useState<CalRawEvent[]>([]);

  useEffect(() => {
    const unsubFeed = CalFeed.subscribe(() => setEnabledState(CalFeed.enabled()));
    const unsubEvents = subscribeLiveCalendarEvents((evs) => setRawEvents(evs));

    return () => {
      unsubFeed();
      unsubEvents();
    };
  }, []);

  const activeEvents = enabled ? rawEvents : [];

  return {
    enabled,
    isEnabled: enabled,
    rawEvents: activeEvents,
    setEnabled: (v: boolean) => CalFeed.setEnabled(v),
    getItemsBetween: (from: Date, to: Date) => calItemsBetween(activeEvents, from, to, staffList),
    getAwaySentence: (from: Date, to: Date) =>
      enabled ? calAwaySentence(calItemsBetween(activeEvents, from, to, staffList).away) : '',
  };
}
