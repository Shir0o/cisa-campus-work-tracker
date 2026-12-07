// Stage auto-move (Dec 2026): the thin writer around the rule in
// @cisa/core/stageRules. A person's interactions, their attendance marks and
// their own notes decide their step; this reads them, asks the rule, and
// writes only what changed. Triggers in index.ts call it when an interaction
// is written, when a gathering's attendance changes, and when a person is
// added or their notes change.
import {
  decideStage,
  isBibleStudyName,
  isGroupMeetingName,
  type StageLabel,
} from "../../packages/core/src/stageRules";
import { FieldValue, type Firestore } from "firebase-admin/firestore";

export interface StageContact {
  id: string;
  name: string;
  stage?: string | null;
  notes?: string | null;
  createdAt?: string | null;
  reachedAt?: string | null;
  stageAuto?: { stage: string; at: string } | null;
  stageSuggestion?: { stage: string; reason: string; at: string } | null;
  stageSuggestionDismissed?: string[] | null;
}

export interface PresentGathering {
  /** The occasion's date, YYYY-MM-DD. */
  date: string;
  /** The occasion's own name and its Rhythm's name, either may name it. */
  names: string[];
  cancelled?: boolean;
}

export interface StagePatch {
  stage?: string;
  stageAuto?: { stage: string; at: string };
  /** null removes the suggestion. */
  stageSuggestion?: { stage: string; reason: string; at: string } | null;
}

export interface StageAutoDeps {
  contact(id: string): Promise<StageContact | null>;
  interactions(id: string): Promise<{ dateTime: string; content: string }[]>;
  presentAt(id: string): Promise<PresentGathering[]>;
  stages(): Promise<StageLabel[]>;
  write(contact: StageContact, patch: StagePatch, movedFrom: string | null): Promise<void>;
  now(): string;
}

export interface StageAutoResult {
  movedTo: string | null;
  suggestion: string | null;
  wrote: boolean;
}

export async function runStageAuto(contactId: string, deps: StageAutoDeps): Promise<StageAutoResult> {
  const contact = await deps.contact(contactId);
  if (!contact) return { movedTo: null, suggestion: null, wrote: false };
  const [interactions, gatherings, stages] = await Promise.all([
    deps.interactions(contactId),
    deps.presentAt(contactId),
    deps.stages(),
  ]);
  const held = gatherings.filter((g) => !g.cancelled);
  const decision = decideStage(
    stages,
    {
      current: contact.stage ?? "",
      autoStage: contact.stageAuto?.stage ?? null,
      dismissed: contact.stageSuggestionDismissed ?? [],
    },
    {
      createdAt: contact.createdAt,
      reachedAt: contact.reachedAt,
      interactionTimes: interactions.map((i) => i.dateTime),
      bibleStudyDays: held.filter((g) => g.names.some(isBibleStudyName)).map((g) => g.date),
      groupMeetingDays: held.filter((g) => g.names.some(isGroupMeetingName)).map((g) => g.date),
      texts: [...interactions.map((i) => i.content ?? ""), contact.notes ?? ""],
    },
  );

  const now = deps.now();
  const patch: StagePatch = {};
  if (decision.moveTo) {
    patch.stage = decision.moveTo;
    patch.stageAuto = { stage: decision.moveTo, at: now };
  }
  const had = contact.stageSuggestion ?? null;
  const next = decision.suggestion;
  if (next && (had?.stage !== next.stage || had?.reason !== next.reason)) {
    patch.stageSuggestion = { ...next, at: now };
  } else if (!next && had) {
    patch.stageSuggestion = null;
  }

  const wrote = Object.keys(patch).length > 0;
  if (wrote) await deps.write(contact, patch, decision.moveTo ? contact.stage ?? "" : null);
  return { movedTo: decision.moveTo, suggestion: next?.stage ?? null, wrote };
}

/** The live deps over Firestore. A move is written with an activity entry in
 *  the same shape a hand move logs, so the person's story shows it. */
export function firestoreStageDeps(db: Firestore): StageAutoDeps {
  const rhythmNames = new Map<string, string>();
  const rhythmName = async (id: string): Promise<string> => {
    if (!rhythmNames.has(id)) {
      const snap = await db.collection("rhythms").doc(id).get();
      rhythmNames.set(id, String(snap.data()?.name ?? ""));
    }
    return rhythmNames.get(id) ?? "";
  };
  return {
    async contact(id) {
      const snap = await db.collection("contacts").doc(id).get();
      if (!snap.exists) return null;
      return { id: snap.id, ...(snap.data() as Omit<StageContact, "id">) };
    },
    async interactions(id) {
      const snap = await db.collection("contacts").doc(id).collection("interactions").get();
      return snap.docs.map((d) => ({
        dateTime: String(d.data().dateTime ?? ""),
        content: String(d.data().content ?? ""),
      }));
    },
    async presentAt(id) {
      const snap = await db.collection("events").where("attendance.present", "array-contains", id).get();
      return Promise.all(
        snap.docs.map(async (d) => {
          const data = d.data();
          const names = [String(data.name ?? "")];
          if (typeof data.rhythmId === "string" && data.rhythmId) names.push(await rhythmName(data.rhythmId));
          return { date: String(data.date ?? "").slice(0, 10), names, cancelled: data.cancelled === true };
        }),
      );
    },
    async stages() {
      const snap = await db.collection("stages").get();
      return snap.docs.map((d) => ({ label: String(d.data().label ?? ""), order: Number(d.data().order ?? 0) }));
    },
    async write(contact, patch, movedFrom) {
      const update: Record<string, unknown> = { ...patch };
      if (patch.stageSuggestion === null) update.stageSuggestion = FieldValue.delete();
      await db.collection("contacts").doc(contact.id).update(update);
      if (patch.stage !== undefined && movedFrom !== null) {
        const change = `stage: "${movedFrom}" → "${patch.stage}"`;
        await db.collection("activities").add({
          action: `updated ${change} for`,
          targetId: contact.id,
          targetName: contact.name,
          targetType: "contact",
          type: "edit",
          description: `${change} (automatic)`,
          userId: "system",
          userName: "Stage rules",
          userPhoto: "",
          createdAt: new Date().toISOString(),
        });
      }
    },
    now: () => new Date().toISOString(),
  };
}

/** The people whose present marks a gathering write touched. */
export function attendanceChangedIds(
  before: { attendance?: { present?: string[] } } | undefined,
  after: { attendance?: { present?: string[] } } | undefined,
): string[] {
  const was = new Set(before?.attendance?.present ?? []);
  const now = new Set(after?.attendance?.present ?? []);
  const changed = new Set<string>();
  for (const id of was) if (!now.has(id)) changed.add(id);
  for (const id of now) if (!was.has(id)) changed.add(id);
  return [...changed];
}
