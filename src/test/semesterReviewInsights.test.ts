import { describe, expect, it } from 'vitest';
import {
  INSIGHT_PIN_MAX,
  insightCompareLabel,
  insightDetailKind,
  insightKindLabel,
  insightSentence,
  isPinned,
  pinnedSentences,
  togglePin,
} from '../lib/semesterReviewInsights';
import type { Insight } from '../lib/semesterReviewSections';
import en from '../locales/en.json';

const strings = en.semester_review as Record<string, string>;
const t = (key: string) => strings[key.replace('semester_review.', '')] ?? key;

const change: Insight = {
  id: 'change:campus:Bible Study',
  section: 'campus',
  kind: 'change',
  key: 'semester_review.insight_change_up',
  values: { name: 'Bible Study', avg: 6, last: 3, term: "Spring '26" },
  evidence: ['g1', 'g2'],
  size: 3,
  score: 1,
};

const quiet: Insight = {
  id: 'quiet:students',
  section: 'students',
  kind: 'quiet',
  key: 'semester_review.insight_quiet',
  values: { n: 3 },
  evidence: ['stu-a', 'stu-b', 'stu-c'],
  size: 3,
  score: 0.6,
};

const concentration: Insight = {
  id: 'concentration:trainees',
  section: 'trainees',
  kind: 'concentration',
  key: 'semester_review.insight_concentration_trainees_count',
  values: { n: 8, total: 12 },
  evidence: ['u-rowan'],
  size: 8,
  score: 0.67,
};

describe('insight sentences and labels (#2140)', () => {
  it('says the insight in the term\'s own words', () => {
    expect(insightSentence(change, t)).toBe("Bible Study averaged 6 a meeting, up from 3 in Spring '26.");
    expect(insightSentence(quiet, t)).toBe('3 regulars stopped being contacted after midterms.');
  });

  it('labels each kind, and says what it compares', () => {
    expect(insightKindLabel(change, t)).toBe('Change');
    expect(insightCompareLabel(change, t)).toBe("This semester against Spring '26");
    expect(insightKindLabel(quiet, t)).toBe('Went quiet');
    expect(insightCompareLabel(quiet, t)).toBe('Regulars with no contact since midterms');
  });

  it('knows which rows "See the people" opens', () => {
    expect(insightDetailKind(change)).toBe('meetings');
    expect(insightDetailKind(quiet)).toBe('people');
    expect(insightDetailKind(concentration)).toBe('contacts');
  });
});

describe('pinning an insight to a section\'s notes (#2140)', () => {
  it('adds a pin once, and takes it away again', () => {
    expect(togglePin([], 'a')).toEqual(['a']);
    expect(togglePin(['a'], 'a')).toEqual([]);
    expect(togglePin(['a', 'b'], 'b')).toEqual(['a']);
    expect(isPinned(['a'], 'a')).toBe(true);
    expect(isPinned(['a'], 'b')).toBe(false);
    expect(isPinned(undefined, 'a')).toBe(false);
  });

  it('keeps a pin the notes never had twice', () => {
    expect(togglePin(['a', 'a'], 'b')).toEqual(['a', 'b']);
  });

  it('holds at most the cap, newest pin winning', () => {
    const full = Array.from({ length: INSIGHT_PIN_MAX }, (_, i) => `p${i}`);
    const next = togglePin(full, 'new');
    expect(next).toHaveLength(INSIGHT_PIN_MAX);
    expect(next.at(-1)).toBe('new');
    expect(next).not.toContain(full[0]);
  });

  it('reads a section\'s pins as the sentences they say now', () => {
    expect(pinnedSentences(['change:campus:Bible Study', 'quiet:students'], [change, quiet], t)).toEqual([
      "Bible Study averaged 6 a meeting, up from 3 in Spring '26.",
      '3 regulars stopped being contacted after midterms.',
    ]);
  });

  it('drops a pin whose insight this term no longer has', () => {
    expect(pinnedSentences(['change:campus:Bible Study', 'gone:x'], [change], t)).toEqual([
      "Bible Study averaged 6 a meeting, up from 3 in Spring '26.",
    ]);
    expect(pinnedSentences(undefined, [change], t)).toEqual([]);
  });

  it('skips a stale pin in the freeze while the live page keeps it to unpin (#2169)', () => {
    // The freeze prints only what an insight still says; the stale id is left
    // for the section chip to offer Unpin on.
    expect(pinnedSentences(['gone:x'], [change], t)).toEqual([]);
  });
});
