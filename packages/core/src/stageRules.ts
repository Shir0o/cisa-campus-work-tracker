// Stage auto-move (Dec 2026): the rules that move a person forward through the
// directory steps on their own, and the Group / Church meeting suggestions.
//
// Pure: the Cloud Function reads the person, their interaction log and the
// gatherings they were marked present at, and hands them here.
//
// The rules the team settled:
// - First Contact: anyone in the app (signing up, or being added).
// - Second Contact: contact on 2 different days. The day they signed up or were
//   added counts; two entries on the same day are one day.
// - Regular: contact on 3 or more different days.
// - Bible Study (2+): marked present at Bible study on 2 or more days. Only
//   attendance counts, not interaction notes.
// - Met w/ FT/Students, Group Mtg, Church Mtg: never moved automatically.
//   Group Mtg and Church Mtg may be suggested from notes (or a YA/YP meeting
//   attendance mark); a person accepts or dismisses the suggestion.
// - Forward only: a person is never moved back, and a step someone lowered by
//   hand is not climbed back over until the evidence earns a step higher than
//   the one the automation last set.

export const STAGE_TIME_ZONE = 'America/Los_Angeles';
export const REGULAR_MIN_DAYS = 3;
export const BIBLE_STUDY_MIN_DAYS = 2;

/** The steps the automation knows, matched by the start of a step's label so a
 *  label such as "Bible Study (2+)" or "Regular Contact" still matches. */
export type StageKey = 'first' | 'second' | 'regular' | 'bibleStudy' | 'group' | 'church';

const STAGE_MATCHERS: Record<StageKey, RegExp> = {
  first: /^first contact/i,
  second: /^second contact/i,
  regular: /^regular/i,
  bibleStudy: /^bible study/i,
  group: /^group/i,
  church: /^church/i,
};

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}/;
const HAS_OFFSET = /(Z|[+-]\d{2}:?\d{2})$/;

/**
 * The calendar day of a stamp. A stamp with a zone (an ISO time ending in Z or
 * an offset) is read in the team's time zone; a bare local stamp such as
 * "2026-09-16T14:30" is already local, so its date part is the day.
 */
export function dayOf(stamp: string | null | undefined, timeZone: string = STAGE_TIME_ZONE): string | null {
  if (!stamp || !DAY_PATTERN.test(stamp)) return null;
  if (!HAS_OFFSET.test(stamp)) return stamp.slice(0, 10);
  const at = new Date(stamp);
  if (Number.isNaN(at.getTime())) return null;
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

export interface StageEvidence {
  /** When the person was added (createdAt) and first reached (reachedAt). */
  createdAt?: string | null;
  reachedAt?: string | null;
  /** dateTime of every logged interaction. */
  interactionTimes: readonly string[];
  /** Days (YYYY-MM-DD) they were marked present at a Bible study. */
  bibleStudyDays: readonly string[];
  /** Days they were marked present at a YA or YP meeting. */
  groupMeetingDays: readonly string[];
  /** Interaction notes and the person's own notes, for the suggestions. */
  texts: readonly string[];
}

/**
 * The distinct days someone was in contact: every interaction's day, plus the
 * day they were added. That day counts only when it is not after their first
 * interaction, because a person imported later carries an added date that is
 * not a meeting.
 */
export function contactDays(e: StageEvidence): string[] {
  const days = new Set<string>();
  for (const t of e.interactionTimes) {
    const d = dayOf(t);
    if (d) days.add(d);
  }
  const added = dayOf(e.reachedAt) ?? dayOf(e.createdAt);
  if (added) {
    const earliest = [...days].sort()[0];
    if (!earliest || added <= earliest) days.add(added);
  }
  return [...days].sort();
}

/** The furthest automatic step the evidence earns. */
export function earnedStage(e: StageEvidence): StageKey {
  if (new Set(e.bibleStudyDays).size >= BIBLE_STUDY_MIN_DAYS) return 'bibleStudy';
  const days = contactDays(e).length;
  if (days >= REGULAR_MIN_DAYS) return 'regular';
  if (days >= 2) return 'second';
  return 'first';
}

const CHURCH_NOTE = /\b(church meeting|lord'?s (day|table)|prophesying|bread[- ]breaking)\b/i;
const GROUP_NOTE = /\b(group meeting|small group|home meeting|(YA|YP|young adults?|young people)(?:'s)? meeting)\b/i;

export interface StageSuggestion {
  key: 'group' | 'church';
  reason: string;
}

/** A Group or Church meeting step the notes (or a YA/YP meeting mark) point to. */
export function suggestedStage(e: StageEvidence): StageSuggestion | null {
  const text = e.texts.join('\n');
  const church = text.match(CHURCH_NOTE);
  if (church) return { key: 'church', reason: `Notes mention "${church[0]}"` };
  const group = text.match(GROUP_NOTE);
  if (group) return { key: 'group', reason: `Notes mention "${group[0]}"` };
  const meetings = new Set(e.groupMeetingDays).size;
  if (meetings > 0) return { key: 'group', reason: `At a YA or YP meeting ${meetings === 1 ? 'once' : `${meetings} times`}` };
  return null;
}

export interface StageLabel {
  label: string;
  order: number;
}

export interface StageState {
  /** The person's step now (any label, '' or 'Unassigned' included). */
  current: string;
  /** The step the automation last set, if any. */
  autoStage?: string | null;
  /** Steps a person already dismissed as suggestions. */
  dismissed?: readonly string[];
  /** The current suggestion's step, to keep it when nothing changed. */
  suggestion?: string | null;
}

export interface StageDecision {
  /** The step to move the person to, or null to leave them. */
  moveTo: string | null;
  /** The suggestion to show, or null for none. */
  suggestion: { stage: string; reason: string } | null;
}

/** The label of the step a key names, by the team's own list. */
export function labelFor(stages: readonly StageLabel[], key: StageKey): string | null {
  return stages.find((s) => STAGE_MATCHERS[key].test(s.label.trim()))?.label ?? null;
}

/** A step's place in the team's list; -1 for a label not on it (blank, Unassigned). */
export function rankOf(stages: readonly StageLabel[], label: string | null | undefined): number {
  if (!label) return -1;
  const sorted = [...stages].sort((a, b) => a.order - b.order);
  return sorted.findIndex((s) => s.label === label);
}

export function decideStage(stages: readonly StageLabel[], state: StageState, e: StageEvidence): StageDecision {
  const floor = Math.max(rankOf(stages, state.current), rankOf(stages, state.autoStage));
  const target = labelFor(stages, earnedStage(e));
  const moveTo = target && rankOf(stages, target) > floor ? target : null;

  const after = moveTo ?? state.current;
  const hint = suggestedStage(e);
  const hintLabel = hint ? labelFor(stages, hint.key) : null;
  const suggestion =
    hint && hintLabel &&
    rankOf(stages, hintLabel) > rankOf(stages, after) &&
    !(state.dismissed ?? []).includes(hintLabel)
      ? { stage: hintLabel, reason: hint.reason }
      : null;
  return { moveTo, suggestion };
}

/** Whether a gathering is a Bible study, by its own or its Rhythm's name. */
export function isBibleStudyName(name: string | null | undefined): boolean {
  return /bible study/i.test(name ?? '');
}

/** Whether a gathering is a YA or YP meeting, by its own or its Rhythm's name. */
export function isGroupMeetingName(name: string | null | undefined): boolean {
  return /\b(YA|YP|young adults?|young people)\b.*\b(meeting|mtg)\b/i.test(name ?? '');
}
