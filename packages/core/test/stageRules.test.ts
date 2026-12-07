import { describe, it, expect } from 'vitest';
import {
  contactDays,
  dayOf,
  decideStage,
  earnedStage,
  isBibleStudyName,
  isGroupMeetingName,
  suggestedStage,
  type StageEvidence,
  type StageLabel,
} from '../src/stageRules';

const stages: StageLabel[] = [
  { label: 'First Contact', order: 0 },
  { label: 'Second Contact', order: 1 },
  { label: 'Regular', order: 2 },
  { label: 'Met w/ FT', order: 3 },
  { label: 'Bible Study', order: 4 },
  { label: 'Group Mtg', order: 5 },
  { label: 'Church Mtg', order: 6 },
];

const ev = (over: Partial<StageEvidence> = {}): StageEvidence => ({
  interactionTimes: [],
  bibleStudyDays: [],
  groupMeetingDays: [],
  texts: [],
  ...over,
});

describe('dayOf', () => {
  it('reads a zoned stamp in Los Angeles time', () => {
    expect(dayOf('2026-12-08T05:00:00.000Z')).toBe('2026-12-07');
  });
  it('takes the date part of a bare local stamp', () => {
    expect(dayOf('2026-09-16T23:30')).toBe('2026-09-16');
  });
  it('returns null for nothing', () => {
    expect(dayOf(undefined)).toBeNull();
    expect(dayOf('soon')).toBeNull();
  });
});

describe('contactDays and earnedStage', () => {
  it('is First Contact on sign-up alone', () => {
    expect(earnedStage(ev({ createdAt: '2026-09-01T18:00:00Z' }))).toBe('first');
  });

  it('does not count a second interaction on the same day', () => {
    const e = ev({
      createdAt: '2026-09-01T10:00',
      interactionTimes: ['2026-09-01T12:00', '2026-09-01T20:00'],
    });
    expect(contactDays(e)).toEqual(['2026-09-01']);
    expect(earnedStage(e)).toBe('first');
  });

  it('is Second Contact on a second day and Regular on a third', () => {
    const second = ev({ createdAt: '2026-09-01T10:00', interactionTimes: ['2026-09-03T12:00'] });
    expect(earnedStage(second)).toBe('second');
    const regular = ev({
      createdAt: '2026-09-01T10:00',
      interactionTimes: ['2026-09-03T12:00', '2026-09-10T12:00'],
    });
    expect(earnedStage(regular)).toBe('regular');
  });

  it('ignores an added date after the first interaction (imported people)', () => {
    const e = ev({ createdAt: '2026-11-20T10:00', interactionTimes: ['2026-09-03T12:00'] });
    expect(contactDays(e)).toEqual(['2026-09-03']);
  });

  it('is Bible Study after two Bible study days', () => {
    expect(earnedStage(ev({ bibleStudyDays: ['2026-10-01'] }))).toBe('first');
    expect(earnedStage(ev({ bibleStudyDays: ['2026-10-01', '2026-10-08'] }))).toBe('bibleStudy');
  });
});

describe('suggestedStage', () => {
  it('suggests Church from the notes', () => {
    expect(suggestedStage(ev({ texts: ["Came to the Lord's Day meeting"] }))?.key).toBe('church');
  });
  it('suggests Group from the notes or a YA meeting mark', () => {
    expect(suggestedStage(ev({ texts: ['Joined the small group'] }))?.key).toBe('group');
    expect(suggestedStage(ev({ groupMeetingDays: ['2026-12-06'] }))).toEqual({
      key: 'group',
      reason: 'At a YA or YP meeting once',
    });
  });
  it('suggests nothing otherwise', () => {
    expect(suggestedStage(ev({ texts: ['Talked about classes'] }))).toBeNull();
  });
});

describe('decideStage', () => {
  const regularEv = ev({
    createdAt: '2026-09-01T10:00',
    interactionTimes: ['2026-09-03T12:00', '2026-09-10T12:00'],
  });

  it('moves someone forward', () => {
    expect(decideStage(stages, { current: 'First Contact' }, regularEv).moveTo).toBe('Regular');
    expect(decideStage(stages, { current: '' }, ev({ createdAt: '2026-09-01T10:00' })).moveTo).toBe('First Contact');
  });

  it('never moves someone back', () => {
    expect(decideStage(stages, { current: 'Met w/ FT' }, regularEv).moveTo).toBeNull();
  });

  it('does not climb back over a step a person lowered by hand', () => {
    const d = decideStage(stages, { current: 'Second Contact', autoStage: 'Regular' }, regularEv);
    expect(d.moveTo).toBeNull();
  });

  it('suggests a later step unless it was dismissed', () => {
    const e = ev({ ...regularEv, texts: ['Came to the church meeting'] });
    expect(decideStage(stages, { current: 'Regular' }, e).suggestion?.stage).toBe('Church Mtg');
    expect(decideStage(stages, { current: 'Regular', dismissed: ['Church Mtg'] }, e).suggestion).toBeNull();
  });

  it('drops a suggestion the person is already past', () => {
    const e = ev({ texts: ['small group'] });
    expect(decideStage(stages, { current: 'Church Mtg' }, e).suggestion).toBeNull();
  });
});

describe('gathering names', () => {
  it('spots Bible studies and YA/YP meetings', () => {
    expect(isBibleStudyName('UCI Bible Study')).toBe(true);
    expect(isBibleStudyName('YA meeting')).toBe(false);
    expect(isGroupMeetingName('YA meeting')).toBe(true);
    expect(isGroupMeetingName('Young People Mtg')).toBe(true);
    expect(isGroupMeetingName('Lunch')).toBe(false);
  });
});
