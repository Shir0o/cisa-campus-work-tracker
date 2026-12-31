import type { Contact, Interaction } from "./types";
import { isOpenMentionFor } from "./mentions";
import { isFullTimer, isTrainee, fullTimerIds } from "./walking";
import { withoutTestAuthors } from "./testAccounts";
import { inTheConversation, type ThreadKind, type ThreadMessageWithContact } from "./threads";

// Derives a full-timer's inbox feed: the whole team's activity the full-timer
// wants to be aware of — everyone's work except their own —
//   • contacts anyone added
//   • interactions anyone logged
//   • questions (from anyone) still awaiting a reply from the full-timer
// Newest-first. This is the data layer for the My Day "From the team" inbox; it
// is a pure function over already-loaded data so it stays trivially testable.
//
// Threads live as per-contact subcollections, so each message must be tagged
// with its contactId by the caller (Session 2's collection-group query supplies
// it from each doc's parent).

export type InboxItemType = "contact" | "interaction" | "thread";

export interface InboxItem {
  id: string; // contact:<id> | interaction:<id> | thread:<id>
  type: InboxItemType;
  at: string; // ISO
  contactId: string;
  by: string; // the team member who did it
  interactionId?: string | null;
  title?: string;
  body?: string;
  kind?: ThreadKind; // set on thread items (question / nudge)
  /** An open @mention of the reader: on their list until it closes. */
  mention?: boolean;
}

const ms = (iso: string) => {
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? 0 : t;
};

export function inboxItemsFor(
  uid: string,
  source: {
    contacts: Contact[];
    interactions: Interaction[];
    threads: ThreadMessageWithContact[];
  },
): InboxItem[] {
  // Only full-timers get this oversight inbox.
  if (!isFullTimer(uid)) return [];

  // What a test account did is nobody's to look at (ADR 0056).
  const data = {
    contacts: withoutTestAuthors(source.contacts, (c) => c.createdBy, uid),
    interactions: withoutTestAuthors(source.interactions, (i) => i.userId ?? i.createdById, uid),
    threads: withoutTestAuthors(source.threads, (m) => m.from, uid),
  };

  const items: InboxItem[] = [];

  // Contacts anyone on the team added (the creator doubles as "added by"); skip
  // the full-timer's own.
  for (const c of data.contacts) {
    if (c.createdBy && c.createdBy !== uid) {
      items.push({
        id: "contact:" + c.id,
        type: "contact",
        at: c.createdAt ?? "",
        contactId: c.id,
        by: c.createdBy,
      });
    }
  }

  // Interactions anyone on the team logged; skip the full-timer's own.
  for (const i of data.interactions) {
    const by = i.userId ?? i.createdById;
    if (by && by !== uid && i.contactId) {
      items.push({
        id: "interaction:" + i.id,
        type: "interaction",
        at: i.createdAt ?? i.dateTime,
        contactId: i.contactId,
        by,
        interactionId: i.id,
        body: i.content,
      });
    }
  }

  // Questions from anyone but the full-timer, with no later reply from the
  // full-timer (same level).
  for (const m of data.threads) {
    if (m.kind === "question" && m.from && m.from !== uid) {
      const answered = data.threads.some(
        (r) =>
          r.from === uid &&
          r.contactId === m.contactId &&
          (r.interactionId ?? null) === (m.interactionId ?? null) &&
          ms(r.at) > ms(m.at),
      );
      if (!answered) {
        items.push({
          id: "thread:" + m.id,
          type: "thread",
          at: m.at,
          contactId: m.contactId,
          by: m.from,
          interactionId: m.interactionId,
          body: m.body,
          kind: "question",
        });
      }
    }
  }

  // Open @mentions of the full-timer: on their list until a reply, Done, or
  // Never mind closes it.
  for (const m of data.threads) {
    if (!isOpenMentionFor(m, uid)) continue;
    items.push({
      id: "thread:" + m.id,
      type: "thread",
      at: m.at,
      contactId: m.contactId,
      by: m.from,
      interactionId: m.interactionId,
      body: m.body,
      kind: m.kind,
      mention: true,
    });
  }

  // Anything others wrote where the full-timer is In the Conversation (#1604):
  // they wrote in that stream in the 14 days before it, tied or not.
  const mine = data.threads.filter((m) => m.from === uid);
  for (const m of data.threads) {
    if (!m.from || m.from === uid || m.kind === "encouragement") continue;
    if (items.some((it) => it.id === "thread:" + m.id)) continue;
    if (!inTheConversation(mine, m).includes(uid)) continue;
    items.push({
      id: "thread:" + m.id,
      type: "thread",
      at: m.at,
      contactId: m.contactId,
      by: m.from,
      interactionId: m.interactionId,
      body: m.body,
      kind: m.kind,
    });
  }

  return items.sort((a, b) => ms(b.at) - ms(a.at));
}

// Derives a trainee's "what's waiting on you" feed: nudges and questions from
// the full-timer walking with them that they haven't replied to yet (no later
// trainee message at the same contact/interaction level). Newest-first. Pure,
// mirroring inboxItemsFor so the trainee cockpit stays trivially testable.
export function traineeWaitingItems(
  uid: string,
  allThreads: ThreadMessageWithContact[],
  allowedContactIds?: Set<string>,
): InboxItem[] {
  // A trainee's "what's waiting on you": nudges + questions from ANY full-timer
  // (no pairing — every full-timer stands over every trainee). Newest-first.
  if (!isTrainee(uid)) return [];
  const threads = withoutTestAuthors(allThreads, (m) => m.from, uid);
  const fts = fullTimerIds();

  const items: InboxItem[] = [];
  for (const m of threads) {
    if (allowedContactIds && !allowedContactIds.has(m.contactId)) continue;
    if (!fts.includes(m.from ?? "")) continue;
    if (m.scope === "team") continue; // Full-timers tab — admin-only, never visible to trainees
    if (m.kind !== "nudge" && m.kind !== "question") continue;
    const answered = threads.some(
      (r) =>
        r.from === uid &&
        r.contactId === m.contactId &&
        (r.interactionId ?? null) === (m.interactionId ?? null) &&
        ms(r.at) > ms(m.at),
    );
    if (!answered) {
      items.push({
        id: "thread:" + m.id,
        type: "thread",
        at: m.at,
        contactId: m.contactId,
        by: m.from,
        interactionId: m.interactionId,
        body: m.body,
        kind: m.kind,
      });
    }
  }

  // An open @mention of the trainee, from anyone, on any person they can
  // read: on their list until a reply, Done, or Never mind closes it.
  for (const m of threads) {
    if (m.scope === "team" || !isOpenMentionFor(m, uid)) continue;
    if (items.some((it) => it.id === "thread:" + m.id)) continue;
    items.push({
      id: "thread:" + m.id,
      type: "thread",
      at: m.at,
      contactId: m.contactId,
      by: m.from,
      interactionId: m.interactionId,
      body: m.body,
      kind: m.kind,
      mention: true,
    });
  }

  return items.sort((a, b) => ms(b.at) - ms(a.at));
}
