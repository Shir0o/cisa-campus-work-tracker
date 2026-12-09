// The insights the review's other sections show as cards, and the pins that
// carry one of them into a section's notes.
//
// An insight is derived, never stored, so a card and a pinned chip read the
// same live sentence: the section doc holds only the insight's id, and the
// page asks this module what that id says today. Freezing the review turns
// each pin into plain text on the Board page.
import type { Insight, InsightKind } from './semesterReviewSections';

/** The most insights one section's notes may hold pinned; the rules allow the
 *  same. */
export const INSIGHT_PIN_MAX = 12;

const KIND_KEYS: Record<InsightKind, string> = {
  change: 'semester_review.insight_kind_change',
  trend: 'semester_review.insight_kind_trend',
  dropOff: 'semester_review.insight_kind_drop_off',
  effort: 'semester_review.insight_kind_effort',
  concentration: 'semester_review.insight_kind_concentration',
  stall: 'semester_review.insight_kind_stall',
  speed: 'semester_review.insight_kind_speed',
  quiet: 'semester_review.insight_kind_quiet',
  burden: 'semester_review.insight_kind_burden',
};

/** What each kind sets against what: the card's comparison line. */
const COMPARE_KEYS: Record<InsightKind, string> = {
  change: 'semester_review.insight_compare_terms',
  trend: 'semester_review.insight_compare_halves',
  dropOff: 'semester_review.insight_compare_funnel',
  effort: 'semester_review.insight_compare_effort',
  concentration: 'semester_review.insight_compare_share',
  stall: 'semester_review.insight_compare_stall',
  speed: 'semester_review.insight_compare_speed',
  quiet: 'semester_review.insight_compare_quiet',
  burden: 'semester_review.insight_compare_burden',
};

/** Which detail panel the rows behind an insight open in. */
export type InsightDetailKind = 'meetings' | 'people' | 'contacts';

/** The kinds about a meeting open its meetings; the kinds about people open
 *  the people; a share opens the contacts it is a share of. */
const DETAIL_KINDS: Record<InsightKind, InsightDetailKind> = {
  change: 'meetings',
  trend: 'meetings',
  effort: 'meetings',
  dropOff: 'people',
  stall: 'people',
  speed: 'people',
  quiet: 'people',
  burden: 'people',
  concentration: 'contacts',
};

type T = (key: string) => string;

const fill = (text: string, values: Record<string, string | number>, t: T) =>
  Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(String(value)), t(text));

/** The sentence a card and a pinned chip say, e.g. "Bible study averaged 6 a
 *  meeting, up from 3 in Spring." */
export function insightSentence(insight: Insight, t: T): string {
  return fill(insight.key, insight.values, t);
}

/** The kind, as the card's label. */
export function insightKindLabel(insight: Insight, t: T): string {
  return t(KIND_KEYS[insight.kind]);
}

/** What the insight sets against what, as the card's comparison line. */
export function insightCompareLabel(insight: Insight, t: T): string {
  return fill(COMPARE_KEYS[insight.kind], insight.values, t);
}

export function insightDetailKind(insight: Insight): InsightDetailKind {
  return DETAIL_KINDS[insight.kind];
}

export function isPinned(pins: readonly string[] | undefined, id: string): boolean {
  return Boolean(pins?.includes(id));
}

/** Adds or takes away one pin, keeping the list unique and inside the cap: at
 *  the cap the oldest pin makes room for the new one. */
export function togglePin(pins: readonly string[] | undefined, id: string): string[] {
  const unique = [...new Set(pins ?? [])];
  if (unique.includes(id)) return unique.filter((pin) => pin !== id);
  return [...unique, id].slice(-INSIGHT_PIN_MAX);
}

/** A section's pins as the sentences they say now, in the order they were
 *  pinned. A pin whose insight this semester no longer has says nothing. */
export function pinnedSentences(pins: readonly string[] | undefined, insights: readonly Insight[], t: T): string[] {
  const byId = new Map(insights.map((insight) => [insight.id, insight]));
  return [...new Set(pins ?? [])].flatMap((pin) => {
    const insight = byId.get(pin);
    return insight ? [insightSentence(insight, t)] : [];
  });
}
