import type { Contact, Interaction, Notification } from "../types";
import { isFullTimer, isTrainee } from "./walking";
import { teamOf } from "./teams";
import { inTheConversation, type ThreadMessage, type ThreadMessageWithContact } from "./threads";
import { bucketFor, type DateBucket } from "../components/landing/dateBuckets";
import { InboxState } from "./inboxState";
import { parseMs } from "../components/landing/helpers";
import { isOpenMentionFor } from "../../packages/core/src/mentions";
import { withoutTestAuthors } from "../../packages/core/src/testAccounts";

export function toIsoTimestamp(val: unknown): string {
  const ms = parseMs(val);
  return ms != null ? new Date(ms).toISOString() : new Date().toISOString();
}

export type AttentionKind = "contact" | "interaction" | "thread" | "task" | "notification";

/** Everyone tied to a contact (#813): they added them, they are the adder's
 *  gospel partner, they are a co-creator, they founded the person (#1049), or
 *  they hold the person in their sheep (#1051) — the same ties `canSeeContact`
 *  has always used — plus the fourth, private one: teammates keeping this
 *  person on their own My Day. That fourth tie is indexed by person rather than
 *  by contact, so it cannot be resolved by whoever is posting; it is resolved
 *  here, on the reader's own screen, from preferences they already have
 *  loaded. */
export function isTiedTo(
  contact: (Pick<Contact, "createdBy" | "addedBy" | "coCreators" | "founders" | "carers"> & { unfollowedBy?: string[] }) | undefined,
  uid: string,
  personalContactIds?: Set<string> | null,
  contactId?: string | null,
): boolean {
  if (contactId && personalContactIds?.has(contactId)) return true;
  if (!contact || !uid) return false;
  if (contact.unfollowedBy && contact.unfollowedBy.includes(uid)) return false;
  return (
    contact.createdBy === uid ||
    contact.addedBy === uid ||
    (contact.coCreators || []).includes(uid) ||
    (contact.founders || []).includes(uid) ||
    (contact.carers || []).includes(uid)
  );
}

export interface AttentionItem {
  id: string; // e.g. "contact:<id>" | "interaction:<id>" | "thread:<id>" | "task:<id>" | "notif:<id>"
  type: AttentionKind;
  at: string; // ISO
  contactId?: string | null;
  targetId?: string | null;
  by?: string | null; // uid of actor
  byName?: string | null;
  title?: string | null;
  body?: string | null;
  interactionId?: string | null;
  kind?: string | null; // e.g. "question" | "nudge" | "note"
  mentioned?: boolean;
  /** An @mention of the reader nobody has closed yet: on their list until a
   *  reply, Done, or the sender's Never mind. */
  openMention?: boolean;
  /** "team" when the message is in the Full-timers stream. */
  scope?: "team" | null;
  /** Follow-up asks: set once someone said they did it (or the asker retracted). */
  closedAt?: string | null;
  closedByName?: string | null;
  /** Set on the asker's own outstanding questions, so they can see what they
   *  are waiting on. Without it "both ends" is really one end. */
  awaitingReply?: boolean;
  /** Reached you only because you are In the Conversation there (#1604): you
   *  wrote in that stream in the 14 days before it, without a tie to the
   *  person. Information to you — it never asks you to follow up. */
  inConversation?: boolean;
}


export interface AttentionStack {
  id: string; // "att:contact:<id>" or "att:target:<id>" or "att:<id>"
  contactId?: string | null;
  targetId?: string | null;
  items: AttentionItem[];
  at: string; // ISO of newest item
  bucket: DateBucket;
  by: string[];
  kinds: AttentionKind[];
  /** Have you opened this person yet? The accent dot's only input (#813).
   *  Deliberately NOT the completion axis: opening something must never make
   *  the "to work through" count fall. */
  seen: boolean;
}

export interface AttentionGroup {
  bucket: DateBucket;
  label: string;
  stacks: AttentionStack[];
}

const BUCKET_LABELS: Record<DateBucket, string> = {
  today: "Today",
  yesterday: "Yesterday",
  thisWeek: "This week",
  lastWeek: "Last week",
  thisMonth: "Earlier this month",
  lastMonth: "Last month",
  older: "Longer ago",
};

const BUCKET_ORDER: DateBucket[] = [
  "today",
  "yesterday",
  "thisWeek",
  "lastWeek",
  "thisMonth",
  "lastMonth",
  "older",
];

const ms = (iso?: any) => {
  if (!iso) return 0;
  return parseMs(iso) ?? 0;
};

export function buildAttentionItems(params: {
  role?: string;
  uid: string;
  contacts?: Contact[];
  interactions?: Interaction[];
  threads?: ThreadMessageWithContact[];
  tasks?: Array<{
    id: string;
    title: string;
    status: string;
    assigneeId?: string | null;
    dueDate?: string | null;
    contactId?: string | null;
    createdById?: string | null;
  }>;
  notifications?: Notification[];
  /** The reader's own "keeping them" set — the fourth, private tie (#813). */
  personalContactIds?: Set<string> | null;
}): AttentionItem[] {
  const { role, uid, notifications = [], personalContactIds = null } = params;
  // What a test account did reaches nobody's feed (ADR 0056).
  const contacts = withoutTestAuthors(params.contacts ?? [], (c) => c.createdBy, uid);
  const interactions = withoutTestAuthors(params.interactions ?? [], (i) => i.userId ?? i.createdById, uid);
  const threads = withoutTestAuthors(params.threads ?? [], (m) => m.from, uid);
  const tasks = withoutTestAuthors(params.tasks ?? [], (t) => t.createdById, uid);
  const items: AttentionItem[] = [];

  const isFullTimerView = role === "admin" || role === "owner" || role === "full_timer" || isFullTimer(uid);
  // Staff only. Students and Community members do not get this feed, and staff
  // notes are not theirs to read even about someone they signed up.
  const isStaff = isFullTimerView || role === "manager" || isTrainee(uid);
  const contactById = new Map<string, Contact>();
  for (const c of contacts) contactById.set(c.id, c);
  const tied = (contactId?: string | null) =>
    !!contactId && isTiedTo(contactById.get(contactId), uid, personalContactIds, contactId);

  if (isFullTimerView) {
    // 1. Team-added contacts (except full-timer's own), plus creator-less
    // contacts — a public sign-up writes nobody as creator (#1071), and a
    // person nobody claimed is every Full-timer's to pick up. Trainees stay
    // out: they get no card here, and they are not tied to the person yet.
    for (const c of contacts) {
      if (!c.createdBy || c.createdBy !== uid) {
        items.push({
          id: "contact:" + c.id,
          type: "contact",
          at: toIsoTimestamp(c.createdAt),
          contactId: c.id,
          by: c.createdBy,
          body: c.notes,
        });
      }
    }

    // 2. Team-logged interactions (except full-timer's own)
    //
    // A deleted person leaves their interactions behind — Firestore does not
    // cascade a subcollection — and the collection-group read below still finds
    // them. Logged activity on someone who is no longer in the system is not
    // work: the card could only be titled "Contact", open a route with no
    // record behind it, and count toward a number nobody can bring down. A
    // *question* on such a person still reaches the reader (#1339) — it was
    // addressed to someone, and that is what keeps this guard off threads.
    for (const i of interactions) {
      const by = i.userId ?? i.createdById;
      if (by && by !== uid && i.contactId && contactById.has(i.contactId)) {
        const rawI = i as unknown as { title?: string };
        items.push({
          id: "interaction:" + i.id,
          type: "interaction",
          at: toIsoTimestamp(i.createdAt || i.dateTime),
          contactId: i.contactId,
          by,
          interactionId: i.id,
          title: rawI.title || i.type || "Interaction",
          body: i.content,
        });
      }
    }
  }

  // Everything written on a contact you are TIED to reaches you (#813) — the
  // same four ties the notification uses, so the feed and the bell agree on
  // who is involved. A Full-timer additionally sees unanswered questions on
  // anyone at all: that is the oversight this feed was built for, and it is
  // the one thing that is genuinely Full-timer-only.
  //
  // This used to be two branches that disagreed. The Full-timer's saw nothing
  // but questions, so a note, a comment and a follow-up ask on a contact they
  // carry never reached them — three rows of the completion-verb table could
  // not render.
  const mine = threads.filter((m) => m.from === uid);
  for (const m of threads) {
    if (!isStaff) break;
    if (m.scope === "team" && !isFullTimerView) continue;
    if (m.kind === "encouragement") continue; // summarised, never a card
    if (!m.from || m.from === uid) continue;

    const unansweredQuestion =
      m.kind === "question" &&
      !threads.some(
        (r) =>
          r.from === uid &&
          r.contactId === m.contactId &&
          (r.interactionId ?? null) === (m.interactionId ?? null) &&
          ms(r.at) > ms(m.at),
      );

    // In the Conversation (#1604): you wrote in this stream in the 14 days
    // before it, which reaches you without a tie.
    const inConversation = !tied(m.contactId) && inTheConversation(mine, m).includes(uid);
    if (!tied(m.contactId) && !(isFullTimerView && unansweredQuestion) && !inConversation) continue;
    if (m.kind === "question" && !unansweredQuestion) continue;

    items.push({
      id: "thread:" + m.id,
      type: "thread",
      at: m.at,
      contactId: m.contactId,
      by: m.from,
      body: m.body,
      kind: m.kind,
      interactionId: m.interactionId ?? null,
      closedAt: m.closedAt ?? null,
      closedByName: m.closedByName ?? null,
      ...(inConversation ? { inConversation: true } : {}),
    });
  }

  // The asker's own outstanding questions. `buildAttentionItems` has always
  // tracked unanswered questions from *anyone else*, so the one person who
  // cannot see a question is the person waiting on it.
  for (const m of threads) {
    if (m.kind !== "question" || m.from !== uid) continue;
    if (m.scope === "team" && !isFullTimerView) continue;
    const answered = threads.some(
      (r) =>
        r.from !== uid &&
        r.contactId === m.contactId &&
        (r.interactionId ?? null) === (m.interactionId ?? null) &&
        ms(r.at) > ms(m.at),
    );
    if (answered) continue;
    items.push({
      id: "thread:" + m.id,
      type: "thread",
      at: m.at,
      contactId: m.contactId,
      by: m.from,
      body: m.body,
      kind: m.kind,
      interactionId: m.interactionId ?? null,
      awaitingReply: true,
    });
  }

  // 4. Thread messages where current user is explicitly mentioned
  for (const m of threads) {
    if (m.scope === "team" && !isFullTimerView) continue;
    // An encouragement stays out even when it names you: needing to dismiss
    // praise is worse than the praise is worth (#813).
    if (m.kind === "encouragement") continue;
    if (m.from && m.from !== uid && m.mentionedUserIds?.includes(uid)) {
      const openMention = isOpenMentionFor(m, uid);
      // Ensure we don't duplicate if it was already added above as a question or full-timer item
      const existing = items.find((it) => it.id === "thread:" + m.id);
      if (!existing) {
        items.push({
          id: "thread:" + m.id,
          type: "thread",
          at: m.at,
          contactId: m.contactId,
          by: m.from,
          body: m.body,
          kind: m.kind,
          interactionId: m.interactionId ?? null,
          closedAt: m.closedAt ?? null,
          closedByName: m.closedByName ?? null,
          mentioned: true,
          ...(openMention ? { openMention: true, scope: m.scope ?? null } : {}),
        });
      } else {
        existing.mentioned = true;
        if (openMention) {
          existing.openMention = true;
          existing.scope = m.scope ?? null;
        }
      }
    }
  }


  // Tasks assigned to user (pending)

  for (const t of tasks) {
    if (t.assigneeId === uid && t.status !== "completed") {
      items.push({
        id: "task:" + t.id,
        type: "task",
        at: toIsoTimestamp(t.dueDate),
        contactId: t.contactId ?? null,
        title: t.title,
        by: t.createdById ?? null,
      });
    }
  }

  // Notifications for user
  for (const n of notifications) {
    if (!n.read && (!n.userId || n.userId === uid)) {
      items.push({
        id: "notif:" + n.id,
        type: "notification",
        at: toIsoTimestamp(n.createdAt),
        targetId: n.targetId ?? null,
        title: n.title,
        body: n.message,
      });
    }
  }

  return items;
}

export function attentionStacksFor(items: AttentionItem[], uid: string): AttentionStack[] {
  const byGroup = new Map<string, AttentionItem[]>();

  for (const item of items) {
    // Nothing is dropped here for having been completed. A card that vanishes
    // under the cursor is how the feed used to lose things; the worklist greys
    // it in place instead and clears it when you leave (#813).
    const groupKey = item.contactId
      ? `contact:${item.contactId}`
      : item.targetId
        ? `target:${item.targetId}`
        : item.id;

    if (!byGroup.has(groupKey)) {
      byGroup.set(groupKey, []);
    }
    byGroup.get(groupKey)!.push(item);
  }

  const stacks: AttentionStack[] = [];

  byGroup.forEach((groupItems, groupKey) => {
    groupItems.sort((a, b) => ms(b.at) - ms(a.at));
    const newest = groupItems[0];
    const at = newest.at;
    const bucket = bucketFor(at) || "older";

    const contactId = groupItems.find((i) => i.contactId)?.contactId ?? null;
    const targetId = groupItems.find((i) => i.targetId)?.targetId ?? null;

    const by = [...new Set(groupItems.map((i) => i.by).filter((b): b is string => Boolean(b)))];
    const kinds = [...new Set(groupItems.map((i) => i.type))];

    const stackId = "att:" + groupKey;

    stacks.push({
      id: stackId,
      contactId,
      targetId,
      items: groupItems,
      at,
      bucket,
      by,
      kinds,
      seen: InboxState.isSeen(uid, stackId),
    });
  });

  return stacks.sort((a, b) => ms(b.at) - ms(a.at));
}

export function attentionGroupsFor(stacks: AttentionStack[]): AttentionGroup[] {
  const groups: AttentionGroup[] = [];

  for (const bucketKey of BUCKET_ORDER) {
    const bucketStacks = stacks.filter((s) => s.bucket === bucketKey);
    if (bucketStacks.length > 0) {
      groups.push({
        bucket: bucketKey,
        label: BUCKET_LABELS[bucketKey] || bucketKey,
        stacks: bucketStacks,
      });
    }
  }

  return groups;
}

/** What happened, in words that fit what actually happened (#813). Every thread
 *  item used to read "asked you something", so a note, a comment and an
 *  encouragement all announced themselves as a question the reader owed an
 *  answer to — which is why nobody trusted the line. */
export function attentionPhrase(item: AttentionItem, staffNameMap?: Record<string, string>): string {
  const byName = item.byName || (item.by && staffNameMap?.[item.by]) || "Someone";
  const firstName = byName.trim().split(/\s+/)[0];

  if (item.type === "contact") return `${firstName} added them`;
  if (item.type === "task") return `${firstName} assigned a to-do`;
  if (item.type === "notification") return item.title || "New notification";

  if (item.type === "thread") {
    if (item.openMention) return `${firstName} mentioned you`;
    switch (item.kind) {
      case "question":
        // The asker's own outstanding question reads from their side.
        return item.awaitingReply
          ? "You asked something · no reply yet"
          : `${firstName} asked you something`;
      case "nudge":
        if (item.closedAt) return `${item.closedByName?.trim().split(/\s+/)[0] || "Someone"} followed up`;
        return `${firstName} asked for a follow-up`;
      case "encouragement":
        return `${firstName} encouraged you`;
      case "note":
        return `${firstName} left a note`;
      default:
        return `${firstName} wrote back`;
    }
  }

  return `${firstName} logged ${item.title ? `“${item.title.length > 28 ? item.title.slice(0, 28) + "…" : item.title}”` : "time"}`;
}

// ── The worklist (#813) ─────────────────────────────────────────────────────
// Two independent facts per card — seen (you opened the person) and completed
// (you are finished with this) — plus one word for the completion that fits
// what the card is actually about. "I followed up" on a card about a note
// claims you texted the student, which you did not.

/** The completion verb a card offers, or null when it offers none.
 *  Three families: things you look at, things you owe someone, and things that
 *  are only information. See docs/design/followup-reach/Inbox.dc.html. */
export type WorklistVerb = "followedUp" | "done" | "answered" | "reviewed" | "gotIt";

// An ask that reaches you only because you are In the Conversation is not
// yours to follow up on — that stays with those tied to the person (#1604).
const OPEN_ASK = (it: AttentionItem) =>
  it.type === "thread" && it.kind === "nudge" && !it.closedAt && !it.inConversation;

/** The follow-up asks on this card still waiting on someone. */
export function openAsksIn(stack: AttentionStack): AttentionItem[] {
  return stack.items.filter(OPEN_ASK);
}

/** The @mentions of the reader on this card still open — what Done closes. */
export function openMentionsIn(stack: AttentionStack): AttentionItem[] {
  return stack.items.filter((it) => it.type === "thread" && !!it.openMention);
}

/**
 * One verb for the whole card, chosen by the most demanding thing on it: an
 * errand you owe the contact outranks a question you owe a teammate, which
 * outranks a person you only have to look at, which outranks information.
 *
 * A card with nothing but a to-do (which owns its own done state) or nothing
 * but an encouragement offers no button at all — a second done state would
 * only disagree with the first.
 */
export function worklistVerbFor(stack: AttentionStack): WorklistVerb | null {
  if (stack.items.some(OPEN_ASK)) return "followedUp";
  if (openMentionsIn(stack).length > 0) return "done";
  if (stack.items.some((it) => it.type === "thread" && it.kind === "question")) {
    return "answered";
  }
  if (stack.items.some((it) => it.type === "contact" || it.type === "interaction")) {
    return "reviewed";
  }
  // Anything left that is only information — a note, a comment, a bell, or an
  // ask somebody has already closed. Nothing was asked of you, so nothing
  // should claim you did it.
  if (stack.items.some((it) => it.type === "notification" || it.type === "thread")) {
    return "gotIt";
  }
  return null;
}

/** True when the card is about somebody the team has only just added. */
export function isNewPerson(stack: AttentionStack): boolean {
  return stack.kinds.includes("contact");
}

/** True when the card wants words back — a question, an ask nobody has taken,
 *  or an open @mention of the reader. */
export function wantsAReply(stack: AttentionStack): boolean {
  return stack.items.some(
    (it) => it.type === "thread" && (it.kind === "question" || OPEN_ASK(it) || !!it.openMention),
  );
}

export type WorklistBucket = "newPeople" | "everythingElse";

export interface WorklistGroup {
  bucket: WorklistBucket;
  stacks: AttentionStack[];
}

/**
 * New people first, everything else after, each newest-first.
 *
 * A sort, not a second list: splitting contacts into their own list means
 * deciding, every time, where the things that are neither go.
 */
export function worklistGroupsFor(stacks: AttentionStack[]): WorklistGroup[] {
  const newPeople = stacks.filter(isNewPerson);
  const everythingElse = stacks.filter((s) => !isNewPerson(s));
  const groups: WorklistGroup[] = [];
  if (newPeople.length > 0) groups.push({ bucket: "newPeople", stacks: newPeople });
  if (everythingElse.length > 0) {
    groups.push({ bucket: "everythingElse", stacks: everythingElse });
  }
  return groups;
}

/**
 * The encouragements one person's thread carries for you, as a count and the
 * people who sent them.
 *
 * Praise belongs to the person (#1624): it is summarised on *their* card, not
 * aggregated into one line about everybody, so the reader can tell whose
 * encouragement it was. Hand it that contact's messages, not the whole feed —
 * a card is one person — and it says nothing at all about someone you are not
 * tied to, because the praise was not addressed to you.
 *
 * It stays a sentence rather than becoming a card or a row in the thread:
 * nothing is asked of you by praise, so nothing should ask you to clear it.
 */
export function encouragementFor(
  threads: ThreadMessage[],
  uid: string,
  contact: Contact | undefined,
  personalContactIds?: Set<string> | null,
): { count: number; names: string[] } {
  if (!isTiedTo(contact, uid, personalContactIds, contact?.id)) {
    return { count: 0, names: [] };
  }

  const names: string[] = [];
  let count = 0;
  for (const m of threads) {
    if (m.kind !== "encouragement" || !m.from || m.from === uid) continue;
    count += 1;
    const first = (m.fromName || "Someone").trim().split(/\s+/)[0];
    if (!names.includes(first)) names.push(first);
  }
  return { count, names };
}

export function partitionAttentionStacks(
  stacks: AttentionStack[],
  contacts: Contact[],
  uid: string,
  role?: string,
  personalContactIds?: Set<string> | null,
): { onYou: AttentionStack[]; aroundTeam: AttentionStack[] } {
  void role;
  const contactMap = new Map<string, Contact>();
  for (const c of contacts) {
    contactMap.set(c.id, c);
  }

  const onYou: AttentionStack[] = [];
  const aroundTeam: AttentionStack[] = [];

  for (const stack of stacks) {
    // Direct items (tasks assigned to user, notifications for user)
    const hasDirectTaskOrNotif = stack.items.some(
      (it) => it.type === "task" || it.type === "notification",
    );

    // Something addressed to you personally: an explicit mention or a question
    // you are waiting on a reply for (#1209), or something written where you
    // are In the Conversation (#1604).
    const hasDirectMentionOrReply = stack.items.some(
      (it) => it.type === "thread" && (it.mentioned || it.awaitingReply || it.inConversation),
    );

    // One definition of "tied to this person", shared with the notification
    // reach — two different answers is how this drifted in the first place.
    const isOwnedContact = isTiedTo(
      stack.contactId ? contactMap.get(stack.contactId) : undefined,
      uid,
      personalContactIds,
      stack.contactId,
    );

    if (hasDirectTaskOrNotif || hasDirectMentionOrReply || isOwnedContact) {
      onYou.push(stack);
    } else {
      aroundTeam.push(stack);
    }

  }

  return { onYou, aroundTeam };
}

// ── The pointer card's number (#943, #1012) ─────────────────────────────────
// "Around the team" is its own destination; My Day keeps a pointer card that
// counts what the page's own pill counts — the stacks not yet Reviewed. The
// count is a pure function of the partitioned team stacks and a reviewed
// predicate, so no new persisted state is introduced and the number can never
// disagree with the pill.
//
// It counted *unseen* until #1012. Around now carries one state rather than
// two, and the moment `seen` stops being written there a number derived from
// it does not degrade, it freezes — so the pointer moved to the same axis in
// the same change. It falls only when someone reviews something, which makes
// it a measure of work remaining rather than of pages read (ADR 0022).

/**
 * How many of the team stacks are still to work through. The predicate is
 * injected so the function stays pure and testable without a DOM or a store.
 */
export function toWorkThroughCount(
  aroundTeam: readonly AttentionStack[],
  isReviewed: (stack: AttentionStack) => boolean,
): number {
  return aroundTeam.filter((s) => !isReviewed(s)).length;
}


// ── Filtering the feed (#727) ───────────────────────────────────────────────
// The filter cuts on the ACTOR — the trainee who added the contact or logged
// the conversation — never on the contact. It is the only axis on which a team
// means anything, and it is what makes "filter the news" and "group people into
// teams" one feature rather than two.

/**
 * The threads this role's feed may show: team-scope Discussion is
 * Full-timer-only (#727), hidden before the security rules see it. The feed
 * and My Day both derive the feed's shape from these threads (#823) — they
 * must cut on exactly this predicate, or the two can disagree about whether
 * the personal column is lent and render it twice or not at all.
 *
 * Mirrors the shared core copy in packages/core/src/contactDetail.ts
 * (#1024 phase 2). The web app deliberately has no @cisa/core dependency,
 * so the two are held in step by
 * src/test/feedVisibleThreadsMirrorParity.test.ts rather than by a shared
 * import.
 */
export function feedVisibleThreads(
  threads: ThreadMessageWithContact[],
  role?: string,
): ThreadMessageWithContact[] {
  return threads.filter((m) => m.scope !== "team" || role === "admin");
}

export interface AttentionFilter {
  /** A team id from `lib/teams`, or null/absent for everyone. */
  team?: string | null;
  /** One teammate's uid, or null/absent for the whole (team's) roster. */
  who?: string | null;
}

/** True when nothing is chosen and the feed should be left alone. */
export function isRestingFilter(filter: AttentionFilter): boolean {
  return !filter.team && !filter.who;
}

/**
 * Keep the stacks at least one of whose actors satisfies the filter. Both
 * clauses have to land on the SAME actor: asking for Grace inside the YP team
 * matches nobody, because Grace is on Campus.
 *
 * A stack with no actor at all (a notification, an unassigned task) drops out
 * as soon as a filter is on — filtering by who did it, when nobody did.
 */
export function filterAttentionStacks(
  stacks: AttentionStack[],
  filter: AttentionFilter,
): AttentionStack[] {
  if (isRestingFilter(filter)) return stacks;
  const { team, who } = filter;
  return stacks.filter((s) =>
    s.by.some((uid) => (!who || uid === who) && (!team || teamOf(uid) === team)),
  );
}

/**
 * The distinct actors present in these stacks — the people the teammate select
 * offers, so it never lists someone with nothing on the feed. Pass a team to
 * scope the options to the chip above the select.
 */
export function actorsInStacks(stacks: AttentionStack[], team?: string | null): string[] {
  const out = new Set<string>();
  for (const s of stacks) {
    for (const uid of s.by) {
      if (team && teamOf(uid) !== team) continue;
      out.add(uid);
    }
  }
  return [...out];
}

/** The team a stack's actors are on, for the tag on an "Around the team" row.
 *  Null when they are unassigned or disagree — a tag that could name either of
 *  two teams says nothing. */
export function soleTeamOf(stack: AttentionStack): string | null {
  const teams = [...new Set(stack.by.map((uid) => teamOf(uid)).filter(Boolean))];
  return teams.length === 1 ? (teams[0] as string) : null;
}
