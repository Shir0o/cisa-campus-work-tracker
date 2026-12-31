// Mobile v2 — the focus queue. PURE derivation, ported from the Claude Design
// project's views/mobile/queue.jsx (`buildM2Queue`) with its mock stores swapped
// for the real schema in types.ts.
//
// The product idea (locked, see MOBILE-V2.md there): mobile is a full-screen
// focus queue for the trainee, not a dashboard. One actionable card at a time,
// "Later" re-queues to the end, and the queue ENDS. No metrics, no infinite
// scroll, no recurring gatherings.
//
// Subscriptions and writes stay in each app's data layer; this is the behavior
// oracle, so it stays trivially testable (see test/queue.test.ts).
import { DAY_MS, daysSince, parseMs, toLocalDate } from "./myday";
import { traineeMyPeople } from "./landing";
import { firstName } from "./history";
import type { Contact, Event, Interaction, PrayerRecord, Task } from "./types";
import { inTheConversation, sameStream, type ThreadKind, type ThreadMessageWithContact } from "./threads";
import { isOpenMentionFor } from "./mentions";
import { withoutTestAuthors } from "./testAccounts";

export type QueueKind = "due" | "msg" | "follow" | "quiet" | "pray";
export type QueueTone = "due" | "ask" | "follow" | "pray" | "note";

export interface QueueCard {
  /** Stable across rebuilds — the handled/later store keys off it. */
  id: string;
  kind: QueueKind;
  tone: QueueTone;
  /** 0 due · 1 messages from your full-timer · 2 follow-ups / quiet · 3 prayers */
  group: 0 | 1 | 2 | 3;
  /** The tone-pill label. */
  label: string;
  /** The quiet trailing phrase on the pill. */
  ago: string;
  /** One-line summary, used by the "Everything today" list. */
  title: string;
  contact?: Contact;
  task?: Task;
  /** A msg card's featured text: the newest question, nudge or open mention of
   *  the reader, else the newest. */
  msg?: ThreadMessageWithContact;
  /** Every unread text in a msg card's stream, oldest → newest. */
  msgs?: ThreadMessageWithContact[];
  /** A msg card's stream holds a question, nudge or open mention of the reader. */
  needsReply?: boolean;
  prayer?: PrayerRecord;
  /** The most recent logged conversation with this person, if any. */
  last?: Interaction | null;
}

/** The list, plus how many were held back by the day cap. */
export interface Queue extends Array<QueueCard> {
  held: number;
}

export interface QueuePrefs {
  /** Days of silence before someone counts as "gone quiet". */
  quietDays: number;
  /** How many quiet people to surface at a time. */
  quietMax: number;
  /** How many prayers to carry in a day. */
  prayers: number;
  /** How much a day holds. 0 = no cap. */
  dayCap: number;
}

// Ported from M2_PREF_DEFAULTS. These are the starting point; the v2 "Your
// queue" screen makes each one the trainee's own call.
export const QUEUE_PREF_DEFAULTS: QueuePrefs = {
  quietDays: 2,
  quietMax: 2,
  prayers: 3,
  dayCap: 8,
};

/** Bounds each pref is clamped to. `dayCap` also accepts 0, meaning uncapped. */
const PREF_RANGE: Record<keyof QueuePrefs, [number, number]> = {
  quietDays: [1, 14],
  quietMax: [1, 5],
  prayers: [0, 8],
  dayCap: [3, 30],
};

const clamp = (n: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, Math.round(n)));

/** Prefs come back from device storage, so nothing about them is trusted: each
 * field is clamped on its own, and anything unusable falls back to the default
 * for that field alone rather than throwing the whole set away. */
export function normalizeQueuePrefs(raw: unknown): QueuePrefs {
  const src = (raw ?? {}) as Partial<Record<keyof QueuePrefs, unknown>>;
  const read = (key: keyof QueuePrefs): number => {
    const v = src[key];
    if (typeof v !== "number" || !Number.isFinite(v)) return QUEUE_PREF_DEFAULTS[key];
    // 0 is a real answer for dayCap ("All") and for prayers ("none today").
    if (v === 0 && (key === "dayCap" || key === "prayers")) return 0;
    return clamp(v, PREF_RANGE[key]);
  };
  return {
    quietDays: read("quietDays"),
    quietMax: read("quietMax"),
    prayers: read("prayers"),
    dayCap: read("dayCap"),
  };
}

/** Kinds of message from your full-timer that earn a card. */
const MSG_KINDS: ThreadKind[] = ["question", "comment", "nudge", "encouragement"];

const MSG_LABEL: Record<string, (name: string) => string> = {
  question: (n) => `${n} asked you something`,
  comment: (n) => `${n} wrote back`,
  nudge: (n) => `${n} nudged you`,
  encouragement: (n) => `${n} encouraged you`,
  note: (n) => `A note from ${n}`,
};

// ── small text helpers (ported verbatim in spirit from queue.jsx) ───────────

// A stable Bento soft data-viz colour per person. Same hash as the prototype's
// m2Color so a person keeps their colour across the port. These are the pale
// `--soft-*` fills, so initials render in dark ink (see the PersonMark / row
// components) — a pale avatar never carries white text.
const PERSON_TONES = ["#FFD4BC", "#C0D3F9", "#DABEEA", "#B7F6D7", "#FFF4B2", "#F8B0DA"];

export function personColor(id?: string | null): string {
  let h = 0;
  for (const ch of id || "") h = (h * 31 + ch.charCodeAt(0)) % 997;
  return PERSON_TONES[h % PERSON_TONES.length];
}

/** Whole days from today to `iso`, in the reader's own days. Negative = past.
 *
 * Must go through `toLocalDate`, not `parseMs`: a to-do's `dueDate` is a bare
 * `yyyy-MM-dd` written in LOCAL time by `duePresetToISO`, but `new Date()`
 * parses that form as UTC midnight — which lands on the previous day
 * everywhere behind UTC, so every due date read one day early ("Due today" for
 * a to-do due tomorrow, "Overdue" for one due today). Full ISO instants fall
 * through `toLocalDate` unchanged, so `daysAgoWords` still counts local days.
 * Same helper `dueChip` uses; keep them in step. */
export function dueInDays(iso?: string | null, now: number = Date.now()): number | null {
  const due = toLocalDate(iso);
  if (due == null) return null;
  const startOf = (t: number) => new Date(t).setHours(0, 0, 0, 0);
  return Math.round((startOf(due.getTime()) - startOf(now)) / DAY_MS);
}

export function daysAgoWords(iso?: string | null, now: number = Date.now()): string {
  const d = dueInDays(iso, now);
  if (d == null) return "";
  const ago = -d;
  if (ago <= 0) return "today";
  if (ago === 1) return "yesterday";
  return `${ago} days ago`;
}

const VERB: Record<string, string> = {
  phone: "called",
  text: "texted",
  coffee: "had coffee",
  meal: "shared a meal",
  meet: "met",
  meeting: "met",
  "small-group": "were in group",
  gathering: "were at gathering",
  rehearsal: "rehearsed",
};

/** "texted 3 days ago" — the line under a follow-up. */
export function agoPhrase(i?: Interaction | null, now: number = Date.now()): string {
  if (!i) return "";
  return `${VERB[i.type || ""] || "talked"} ${daysAgoWords(i.dateTime, now)}`;
}

/** "Sophomore · Biology · Hillcrest" — who someone is, without an ID in sight. */
export function personSubLine(c: Contact): string {
  return [c.year, c.major, c.location && c.location !== "off-campus" ? c.location : null]
    .filter(Boolean)
    .join(" · ");
}

/** Conversations with a person, newest first. */
export function conversationsWith(interactions: Interaction[], contactId: string): Interaction[] {
  return interactions
    .filter((i) => i.contactId === contactId)
    .sort((a, b) => (parseMs(b.dateTime) ?? 0) - (parseMs(a.dateTime) ?? 0));
}

// ── the queue ──────────────────────────────────────────────────────────────

export interface QueueInput {
  uid: string;
  /** Full-timers who may have written to this trainee (roster, no pairing). */
  fullTimers?: string[];
  contacts: Contact[];
  tasks: Task[];
  threads: ThreadMessageWithContact[];
  interactions: Interaction[];
  /** Prayers on the trainee's own people (splitPrayers' `contactPrayers`, which
   * still includes answered ones — buildQueue keeps only the open ones). */
  prayers: PrayerRecord[];
  /** Has this message already been acknowledged? Keyed `thread:<id>`. */
  isRead: (id: string) => boolean;
  /** Cards already dealt with today → `{id: timestamp}`. */
  handled: Record<string, number>;
  /** Cards pushed to the end today → `{id: timestamp}`. */
  later: Record<string, number>;
  now?: number;
}

const isDone = (t: Task) => t.status === "completed" || t.status === "canceled";

export function buildQueue(source: QueueInput, prefs: QueuePrefs = QUEUE_PREF_DEFAULTS): Queue {
  // What a test account hands over or writes never becomes a card (ADR 0056).
  const input: QueueInput = {
    ...source,
    tasks: withoutTestAuthors(source.tasks, (t) => t.createdById, source.uid),
    threads: withoutTestAuthors(source.threads, (m) => m.from, source.uid),
  };
  const now = input.now ?? Date.now();
  const byId = new Map(input.contacts.map((c) => [c.id, c] as const));
  const out: QueueCard[] = [];

  const lastWith = (contactId: string) => conversationsWith(input.interactions, contactId)[0] ?? null;

  // 1 — to-dos off The Board, due now. Group 0: a promise with your name on it.
  for (const t of input.tasks) {
    if (t.assigneeId !== input.uid || isDone(t)) continue;
    const d = dueInDays(t.dueDate, now);
    if (d == null || d > 1) continue;
    out.push({
      id: "todo:" + t.id,
      kind: "due",
      tone: "due",
      group: 0,
      label: d < 0 ? "Overdue" : d === 0 ? "Due today" : "Due tomorrow",
      ago: t.sourceDocTitle ? "from " + t.sourceDocTitle : "from The Board",
      title: t.title,
      task: t,
      contact: t.contactId ? byId.get(t.contactId) : undefined,
    });
  }

  // 2 — anything a full-timer wrote, still unacknowledged. No pairing: accept
  // from any full-timer and name the writer (#549). Each text's label and title
  // are worked out here; the card is dealt per stream below.
  const unread: { m: ThreadMessageWithContact; label: string; title: string }[] = [];
  if (input.fullTimers && input.fullTimers.length > 0) {
    const fts = new Set(input.fullTimers);
    // The queue only surfaces the trainee's OWN people — created by or
    // co-created by them (traineeMyPeople), the same predicate the quiet/
    // follow cards and the "what's waiting" feed use. A contact they merely
    // share `visibleTo` with (founder/carer) must not leak a card (#1087).
    const myContactIds = new Set(traineeMyPeople(input.contacts, input.uid).map((p) => p.contact.id));
    const mine = input.threads.filter(
      (m) =>
        m.from &&
        fts.has(m.from) &&
        m.scope !== "team" &&
        MSG_KINDS.includes(m.kind) &&
        byId.has(m.contactId) &&
        myContactIds.has(m.contactId) &&
        !input.isRead("thread:" + m.id),
    );
    for (const m of mine) {
      const ftName = firstName(m.fromName ?? "The team");
      unread.push({
        m,
        label: isOpenMentionFor(m, input.uid) ? `${ftName} mentioned you` : (MSG_LABEL[m.kind] || MSG_LABEL.note)(ftName),
        title: `${ftName}: ${m.body.slice(0, 60)}`,
      });
    }
  }

  // 2b — what others wrote where you are In the Conversation (#1604): you wrote
  // in that stream in the 14 days before it. Reaches you on any person you can
  // see, own or not; a full-timer's message already taken above stays once.
  const taken = new Set(unread.map((u) => u.m.id));
  const mineWritten = input.threads.filter((m) => m.from === input.uid);
  const heard = input.threads.filter(
    (m) =>
      m.from &&
      m.from !== input.uid &&
      m.scope !== "team" &&
      MSG_KINDS.includes(m.kind) &&
      byId.has(m.contactId) &&
      !taken.has(m.id) &&
      !input.isRead("thread:" + m.id) &&
      inTheConversation(mineWritten, m).includes(input.uid),
  );
  for (const m of heard) {
    const who = firstName(m.fromName ?? "A teammate");
    const label = isOpenMentionFor(m, input.uid) ? `${who} mentioned you` : `${who} wrote back`;
    unread.push({ m, label, title: `${who}: ${m.body.slice(0, 60)}` });
    taken.add(m.id);
  }

  // 2c — an open @mention of you, from anyone, on any person you can see: on
  // your list until a reply, Done, or Never mind closes it.
  for (const m of input.threads) {
    if (taken.has(m.id) || m.scope === "team" || !byId.has(m.contactId)) continue;
    if (!isOpenMentionFor(m, input.uid) || input.isRead("thread:" + m.id)) continue;
    const who = firstName(m.fromName ?? "A teammate");
    unread.push({ m, label: `${who} mentioned you`, title: `${who}: ${m.body.slice(0, 60)}` });
  }

  // One card per stream (#1793): one reply answers the lot. The card features
  // the newest question or nudge, else the newest text, and is keyed on the
  // newest text so a fresh one re-opens it. Streams fall newest first.
  unread.sort((a, b) => (parseMs(a.m.at) ?? 0) - (parseMs(b.m.at) ?? 0));
  const streams: (typeof unread)[] = [];
  for (const u of unread) {
    const s = streams.find((g) => sameStream(g[0].m, u.m));
    if (s) s.push(u);
    else streams.push([u]);
  }
  const asks = (u: (typeof unread)[number]) =>
    u.m.kind === "question" || u.m.kind === "nudge" || isOpenMentionFor(u.m, input.uid);
  const newestOf = (g: typeof unread) => parseMs(g[g.length - 1].m.at) ?? 0;
  for (const g of streams.sort((a, b) => newestOf(b) - newestOf(a))) {
    const newest = g[g.length - 1];
    const featured = [...g].reverse().find(asks) ?? newest;
    out.push({
      id: "ftmsg:" + newest.m.id,
      kind: "msg",
      tone: "ask",
      group: 1,
      label: featured.label,
      ago: daysAgoWords(newest.m.at, now),
      title: featured.title,
      msg: featured.m,
      msgs: g.map((u) => u.m),
      needsReply: g.some(asks),
      contact: byId.get(featured.m.contactId),
    });
  }

  // 3 — follow-ups you promised (a to-do with a person attached).
  const promised = new Set<string>();
  for (const t of input.tasks) {
    if (t.assigneeId !== input.uid || isDone(t) || !t.contactId) continue;
    const c = byId.get(t.contactId);
    if (!c) continue;
    // A due to-do already has a card in group 0; don't say the same thing twice.
    const d = dueInDays(t.dueDate, now);
    if (d != null && d <= 1) continue;
    promised.add(c.id);
    const last = lastWith(c.id);
    out.push({
      id: "task:" + t.id,
      kind: "follow",
      tone: "follow",
      group: 2,
      label: "You said you'd follow up",
      ago: last ? agoPhrase(last, now) : "",
      title: t.title,
      task: t,
      contact: c,
      last,
    });
  }

  // 4 — people of yours who've gone quiet.
  const quiet = traineeMyPeople(input.contacts, input.uid, now)
    .filter((p) => p.days >= prefs.quietDays && !promised.has(p.contact.id))
    .slice(0, prefs.quietMax);
  for (const p of quiet) {
    const days = Number.isFinite(p.days) ? p.days : 0;
    out.push({
      id: "quiet:" + p.contact.id,
      kind: "quiet",
      tone: "follow",
      group: 2,
      label: "It's gone quiet",
      ago: `${days} ${days === 1 ? "day" : "days"} quiet`,
      title: `${firstName(p.contact.name)} hasn't heard from you in ${days} days`,
      contact: p.contact,
      last: lastWith(p.contact.id),
    });
  }

  // 5 — prayers to carry. Only the open ones: an answered prayer belongs on the
  // Answered wall, not in the queue.
  const openPrayers = input.prayers
    .filter((p) => p.status === "pending" || p.status === "ongoing")
    .sort((a, b) => (parseMs(b.date) ?? 0) - (parseMs(a.date) ?? 0))
    .slice(0, prefs.prayers);
  for (const p of openPrayers) {
    const c = byId.get(p.contactId);
    out.push({
      id: "pray:" + p.id,
      kind: "pray",
      tone: "pray",
      group: 3,
      label: c ? "Pray for " + firstName(c.name) : "A prayer to carry",
      ago: "added " + daysAgoWords(p.date, now),
      title: p.burden,
      prayer: p,
      contact: c,
    });
  }

  // Handled cards are gone for the day; "Later" cards go to the back, in the
  // order they were deferred. Everything else falls in group order.
  const list = out
    .filter((x) => !input.handled[x.id])
    .sort((a, b) => {
      const la = input.later[a.id] || 0;
      const lb = input.later[b.id] || 0;
      if (!!la !== !!lb) return la ? 1 : -1;
      if (la && lb) return la - lb;
      return a.group - b.group;
    });

  // How much lands in one day is the trainee's call. Anything past the cap waits
  // for tomorrow — EXCEPT group 0: a to-do that is actually due is a promise and
  // is never held back. `held` rides on the array so the screens can say honestly
  // how many are waiting.
  const cap = prefs.dayCap || 0;
  if (cap && list.length > cap) {
    const keep: QueueCard[] = [];
    let held = 0;
    list.forEach((x, i) => {
      if (i < cap || x.group === 0) keep.push(x);
      else held += 1;
    });
    return Object.assign(keep, { held });
  }
  return Object.assign(list, { held: 0 });
}

// ── the end of the queue ───────────────────────────────────────────────────

export interface QueueDate {
  id: string;
  date: string;
  title: string;
  sub: string;
}

/** One-off dates worth knowing — end of queue only. Rhythm-linked occasions
 * never appear on mobile v2 (issue #957 replaced `parentEventId` with
 * `rhythmId`; the old kind-based "special/outreach/retreat" filter went with
 * the retired kind taxonomy — every one-off now qualifies). */
export function queueDates(events: Event[], now: number = Date.now()): QueueDate[] {
  return events
    .filter((e) => !e.rhythmId)
    .filter((e) => (parseMs(e.date) ?? 0) >= now - DAY_MS)
    .sort((a, b) => (parseMs(a.date) ?? 0) - (parseMs(b.date) ?? 0))
    .slice(0, 4)
    .map((e) => ({
      id: e.id,
      date: e.date,
      title: e.name,
      sub: e.location || "",
    }));
}

/** What you logged this week — the "look back at your week" block. */
export function queueWeek(
  interactions: Interaction[],
  uid: string,
  now: number = Date.now(),
): Interaction[] {
  const since = now - 7 * DAY_MS;
  return interactions
    .filter((i) => (i.userId ?? i.createdById) === uid)
    .filter((i) => (parseMs(i.dateTime) ?? 0) >= since)
    .sort((a, b) => (parseMs(b.dateTime) ?? 0) - (parseMs(a.dateTime) ?? 0));
}

// ── the on-campus window ───────────────────────────────────────────────────

export interface OnCampusWindow {
  /** Weekday numbers (0 = Sunday). Default Tue & Wed. */
  days: number[];
  from: number;
  to: number;
}

export const ON_CAMPUS_DEFAULT: OnCampusWindow = { days: [2, 3], from: 12, to: 15 };

/** Are we inside the on-campus window right now? Logging gets promoted hard
 * during it (the terracotta strip at the top of the card). */
export function isOnCampus(w: OnCampusWindow = ON_CAMPUS_DEFAULT, now: number = Date.now()): boolean {
  const d = new Date(now);
  return w.days.includes(d.getDay()) && d.getHours() >= w.from && d.getHours() < w.to;
}

/** Same contract as normalizeQueuePrefs, for the window. One that can't be made
 * sense of (no days, or from >= to) falls back whole — half a window would
 * silently never open. */
export function normalizeOnCampusWindow(raw: unknown): OnCampusWindow {
  const src = (raw ?? {}) as Partial<Record<keyof OnCampusWindow, unknown>>;
  const days = Array.isArray(src.days)
    ? [
        ...new Set(
          src.days.filter((d): d is number => typeof d === "number" && d >= 0 && d <= 6).map((d) => Math.round(d)),
        ),
      ].sort((a, b) => a - b)
    : [];
  const hour = (v: unknown, fallback: number) =>
    typeof v === "number" && Number.isFinite(v) ? clamp(v, [0, 23]) : fallback;
  const from = hour(src.from, ON_CAMPUS_DEFAULT.from);
  const to = hour(src.to, ON_CAMPUS_DEFAULT.to);
  if (days.length === 0 || from >= to) return { ...ON_CAMPUS_DEFAULT };
  return { days, from, to };
}

/** "12pm", "3pm", "12am". The one place an hour becomes words — the on-campus
 * strip and the settings screen must not disagree about when the window ends. */
export const hourLabel = (h: number): string => `${h % 12 === 0 ? 12 : h % 12}${h >= 12 ? "pm" : "am"}`;

/** The on-campus strip's headline — the deadline lives here, not buried in the
 * sub line, because it's what makes the strip urgent. */
export function onCampusHeadline(w: OnCampusWindow): string {
  return `You're on campus until ${hourLabel(w.to)}`;
}

/** The strip's fixed sub line. */
export const ON_CAMPUS_SUB = "Log it while you remember — 20 seconds.";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The settings screen's live read on the window: "Right now: you're in the
 *  window." A window you can't tell the state of is worse than none, and the
 *  design prints it right under the day/hour chips. */
export function onCampusNowLine(w: OnCampusWindow = ON_CAMPUS_DEFAULT, now: number = Date.now()): string {
  return isOnCampus(w, now)
    ? "Right now: you're in the window."
    : "Right now: you're outside the window.";
}

/** "Tue & Wed, 12pm–3pm" — the window in one line. */
export function onCampusSummary(w: OnCampusWindow): string {
  if (w.days.length === 0) return "No days set";
  const names = [...w.days].sort((a, b) => a - b).map((d) => DAY_NAMES[d]);
  const days =
    names.length === 1
      ? names[0]
      : names.length === 2
        ? `${names[0]} & ${names[1]}`
        : `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
  return `${days}, ${hourLabel(w.from)}–${hourLabel(w.to)}`;
}

/** Days since someone was last seen — the number behind "N days quiet". */
export const quietDaysFor = (c: Contact, now: number = Date.now()): number => {
  const ms = parseMs(c.lastSeen) ?? parseMs(c.createdAt);
  return ms == null ? 0 : daysSince(ms, now);
};
