import { describe, expect, it } from 'vitest';
import {
  attendanceByPerson,
  buildSemesterReview,
  burdenSectionOf,
  isBibleStudy,
  previousTerm,
  recentTerms,
  reviewMarkdown,
  termForDay,
  termId,
  termTag,
  termWindow,
  ypGradeOf,
  type ReviewInput,
} from '../lib/semesterReview';
import type { Contact, Gathering, Interaction, Rhythm, Stage } from '../types';

const FALL = { season: 'fall', year: 2026 } as const;

const contact = (id: string, over: Partial<Contact> = {}): Contact =>
  ({ id, name: id, location: '', email: '', phone: '', stage: '', lastSeen: '', initials: '', ...over }) as Contact;

const touch = (contactId: string, day: string, type = 'meeting', userId = 'u-kevin'): Interaction =>
  ({ id: `${contactId}-${day}-${type}`, contactId, dateTime: `${day}T18:00:00`, type, userId, content: '', createdAt: day }) as Interaction;

const gathering = (id: string, date: string, present: string[], over: Partial<Gathering> = {}): Gathering =>
  ({ id, name: 'Bible Study', date, order: 0, createdAt: date, attendance: { present, absent: [] }, ...over }) as Gathering;

const STAGES: Stage[] = [
  { id: 's1', label: 'First Contact', color: 'bg-board-slate', order: 0 },
  { id: 's2', label: 'Regular', color: 'bg-board-slate', order: 1 },
];

function input(over: Partial<ReviewInput> = {}): ReviewInput {
  return {
    term: FALL,
    asOf: '2026-12-07',
    contacts: [],
    interactions: [],
    gatherings: [],
    rhythms: [],
    stages: STAGES,
    nameByUid: { 'u-kevin': 'Kevin', 'u-tony': 'Tony', 'u-leo': 'Leonora', 'u-di': 'Diana' },
    ...over,
  };
}

describe('terms', () => {
  it('maps a day to its semester: Jan to Jul is spring, Aug to Dec is fall', () => {
    expect(termForDay('2026-12-07')).toEqual({ season: 'fall', year: 2026 });
    expect(termForDay('2026-08-01')).toEqual({ season: 'fall', year: 2026 });
    expect(termForDay('2026-07-31')).toEqual({ season: 'spring', year: 2026 });
    expect(termForDay('2027-01-04')).toEqual({ season: 'spring', year: 2027 });
  });

  it('names a term by its cohort tag and a stable id', () => {
    expect(termTag(FALL)).toBe('Fall 2026');
    expect(termId(FALL)).toBe('fall-2026');
    expect(termTag({ season: 'spring', year: 2026 })).toBe('Spring 2026');
  });

  it('windows fall as Aug 1 to Dec 31 and spring as Jan 1 to May 31', () => {
    expect(termWindow(FALL)).toEqual({ start: '2026-08-01', end: '2026-12-31' });
    expect(termWindow({ season: 'spring', year: 2026 })).toEqual({ start: '2026-01-01', end: '2026-05-31' });
  });

  it('steps back one semester at a time', () => {
    expect(previousTerm(FALL)).toEqual({ season: 'spring', year: 2026 });
    expect(previousTerm({ season: 'spring', year: 2026 })).toEqual({ season: 'fall', year: 2025 });
    expect(recentTerms('2026-12-07', 3).map(termId)).toEqual(['fall-2026', 'spring-2026', 'fall-2025']);
  });
});

describe('isBibleStudy', () => {
  it('reads the Rhythm name for a Rhythm occasion and the own name for a one-off', () => {
    const rhythms = [{ id: 'r-bs', name: 'Wednesday Bible study' }, { id: 'r-ya', name: 'Young adults' }] as Rhythm[];
    expect(isBibleStudy(gathering('g1', '2026-09-02', [], { name: '', rhythmId: 'r-bs' }), rhythms)).toBe(true);
    expect(isBibleStudy(gathering('g2', '2026-09-02', [], { name: 'Bible Study', rhythmId: 'r-ya' }), rhythms)).toBe(false);
    expect(isBibleStudy(gathering('g3', '2026-09-02', [], { name: 'Bible Study' }), rhythms)).toBe(true);
    expect(isBibleStudy(gathering('g4', '2026-09-02', [], { name: 'Game night' }), rhythms)).toBe(false);
  });
});

describe('buildSemesterReview — the numbers at the top', () => {
  it('counts the cohort tagged for the semester and how many were reached in it', () => {
    const contacts = [
      contact('a', { tags: ['Fall 2026'] }),
      contact('b', { tags: ['Fall 2026'] }),
      contact('c', { tags: ['Spring 2026'] }),
    ];
    const interactions = [touch('a', '2026-09-01'), touch('c', '2026-09-01'), touch('b', '2026-07-20')];
    const { stats } = buildSemesterReview(input({ contacts, interactions }));
    expect(stats.cohort).toBe(2);
    expect(stats.reached).toBe(1);
  });

  it('counts a follow-up only for a first-ever contact in the semester with a later day after it', () => {
    const contacts = ['new', 'same-day', 'old'].map((id) => contact(id, { tags: ['Fall 2026'] }));
    const interactions = [
      touch('new', '2026-09-01'),
      touch('new', '2026-09-11'),
      touch('same-day', '2026-09-01'),
      touch('same-day', '2026-09-01', 'chat'),
      touch('old', '2026-04-01'),
      touch('old', '2026-09-05'),
    ];
    const { stats } = buildSemesterReview(input({ contacts, interactions }));
    expect(stats.followedUp).toBe(1);
    expect(stats.followUpMedianDays).toBe(10);
  });

  it('calls someone steady with two or more contacts on distinct days and no gap over three weeks, through the end', () => {
    const contacts = ['steady', 'sameDay', 'gappy', 'faded'].map((id) => contact(id, { tags: ['Fall 2026'] }));
    const interactions = [
      touch('steady', '2026-11-20'),
      touch('steady', '2026-12-01'),
      touch('sameDay', '2026-12-01', 'meeting'),
      touch('sameDay', '2026-12-01', 'chat'),
      touch('gappy', '2026-09-01'),
      touch('gappy', '2026-12-01'),
      touch('faded', '2026-09-01'),
      touch('faded', '2026-09-08'),
    ];
    const { stats } = buildSemesterReview(input({ contacts, interactions }));
    expect(stats.steady).toBe(1);
  });

  it('counts a student as steady by hand, and keeps them in the cohort', () => {
    const contacts = [
      contact('hand', { name: 'Hand Steady', isStudent: true }),
      contact('tagged', { name: 'Tagged', tags: ['Fall 2026'] }),
    ];
    const review = buildSemesterReview(
      input({ contacts, manual: { added: ['hand'], removed: [], steady: ['hand'] } }),
    );
    expect(review.stats.steady).toBe(1);
    expect(review.statPeople.steady.map((p) => p.id)).toEqual(['hand']);
    expect(review.groups.flatMap((g) => g.rows).find((r) => r.id === 'hand')?.steady).toBe(true);
  });

  it('normalizes legacy cohort tags and parses timezone-aware interaction dates in local time', () => {
    const contacts = [
      contact('legacy', { tags: ["Fall '26"] }),
      contact('lower', { tags: ['fall 2026'] }),
    ];
    const isoWithOffset = '2026-12-07T01:00:00+05:00';
    const expectedDay = (() => {
      const d = new Date(isoWithOffset);
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    })();
    const interactions = [
      { ...touch('legacy', '2026-12-07'), dateTime: isoWithOffset },
      touch('lower', '2026-12-01'),
    ];
    const review = buildSemesterReview(input({ contacts, interactions }));
    expect(review.stats.cohort).toBe(2);
    expect(review.stats.reached).toBe(2);
    expect(review.contacts.find((c) => c.contactId === 'legacy')?.day).toBe(expectedDay);
  });

  it('counts as quiet someone reached before whose last contact is over 30 days back', () => {
    const contacts = ['recent', 'quiet', 'never'].map((id) => contact(id, { tags: ['Fall 2026'] }));
    const interactions = [touch('recent', '2026-11-30'), touch('quiet', '2026-10-01')];
    const { stats } = buildSemesterReview(input({ contacts, interactions }));
    expect(stats.quiet).toBe(1);
  });

  it('measures a past semester at its own end, not today', () => {
    const spring = { season: 'spring', year: 2026 } as const;
    const contacts = [contact('a', { tags: ['Spring 2026'] })];
    const interactions = [touch('a', '2026-05-10'), touch('a', '2026-05-20')];
    const { stats } = buildSemesterReview(input({ term: spring, contacts, interactions }));
    expect(stats.steady).toBe(1);
    expect(stats.quiet).toBe(0);
  });
});

describe('buildSemesterReview — charts', () => {
  it('counts the cohort by step, in step order, with no step last', () => {
    const contacts = [
      contact('a', { tags: ['Fall 2026'], stage: 'Regular' }),
      contact('b', { tags: ['Fall 2026'], stage: 'First Contact' }),
      contact('c', { tags: ['Fall 2026'], stage: 'First Contact' }),
      contact('d', { tags: ['Fall 2026'], stage: '' }),
    ];
    const { stageCounts } = buildSemesterReview(input({ contacts }));
    expect(stageCounts.map(({ label, count, people }) => ({ label, count, ids: people.map((p) => p.id) }))).toEqual([
      { label: 'First Contact', count: 2, ids: ['b', 'c'] },
      { label: 'Regular', count: 1, ids: ['a'] },
      { label: null, count: 1, ids: ['d'] },
    ]);
  });

  it('groups every contact logged in the semester by week and kind', () => {
    const contacts = [contact('a'), contact('b')];
    const interactions = [
      touch('a', '2026-09-01', 'meeting'),
      touch('b', '2026-09-02', 'chat'),
      touch('b', '2026-09-03', 'email'),
      touch('a', '2026-09-09', 'call'),
      touch('a', '2026-09-10', 'interaction'),
      touch('a', '2026-09-11', 'text'),
      touch('a', '2026-09-11', 'phone'),
      touch('b', '2026-09-12', 'appointment'),
      touch('a', '2026-07-30', 'meeting'),
    ];
    const { weeks } = buildSemesterReview(input({ contacts, interactions, asOf: '2026-09-13' }));
    expect(weeks.find((w) => w.weekStart === '2026-08-31')).toEqual({
      weekStart: '2026-08-31',
      inPerson: 1,
      messages: 2,
      calls: 0,
      other: 0,
    });
    expect(weeks.find((w) => w.weekStart === '2026-09-07')).toEqual({
      weekStart: '2026-09-07',
      inPerson: 1,
      messages: 1,
      calls: 2,
      other: 1,
    });
    expect(weeks[0].weekStart).toBe('2026-07-27');
    expect(weeks.reduce((sum, w) => sum + w.inPerson, 0)).toBe(2);
  });

  it('counts Bible study only, by week, from occasions whose attendance was taken', () => {
    const rhythms = [{ id: 'r-bs', name: 'Bible Study' }, { id: 'r-ya', name: 'Young adults' }] as Rhythm[];
    const gatherings = [
      gathering('w1', '2026-09-02', ['a', 'b'], { rhythmId: 'r-bs' }),
      gathering('t1', '2026-09-03', ['c'], { rhythmId: 'r-bs' }),
      gathering('ya', '2026-09-04', ['a', 'b', 'c'], { name: 'Young adults', rhythmId: 'r-ya' }),
      gathering('off', '2026-09-09', ['a'], { rhythmId: 'r-bs', cancelled: true }),
      gathering('untaken', '2026-09-16', [], { rhythmId: 'r-bs', attendance: undefined }),
      gathering('spring', '2026-04-01', ['a'], { rhythmId: 'r-bs' }),
    ];
    const { bibleStudy } = buildSemesterReview(input({ gatherings, rhythms }));
    expect(bibleStudy.meetings).toBe(2);
    expect(bibleStudy.attendees).toBe(3);
    expect(bibleStudy.averagePerMeeting).toBe(1.5);
    expect(bibleStudy.weeks).toEqual([{ weekStart: '2026-08-31', present: 3, meetings: 2 }]);
  });
});

describe('buildSemesterReview — students by who serves them', () => {
  it('groups students under the names of their carers, with nobody-yet last', () => {
    const contacts = [
      contact('s1', { tags: ['Fall 2026'], isStudent: true, carers: ['u-di', 'u-leo'] }),
      contact('s2', { tags: ['Fall 2026'], isStudent: true, carers: ['u-leo', 'u-di'] }),
      contact('s3', { isStudent: true, carers: ['u-kevin'] }),
      contact('s4', { tags: ['Fall 2026'], isStudent: true }),
      contact('saint', { isStudent: false, carers: ['u-kevin'] }),
    ];
    const interactions = [touch('s3', '2026-10-01'), touch('saint', '2026-10-01')];
    const { groups } = buildSemesterReview(input({ contacts, interactions }));
    expect(groups.map((g) => [g.label, g.rows.map((r) => r.id)])).toEqual([
      ['Diana & Leonora', ['s1', 's2']],
      ['Kevin', ['s3']],
      [null, ['s4']],
    ]);
  });

  it('shows Full-timers who share a heading under one heading, joined with a slash in their order', () => {
    const contacts = [
      contact('s1', { tags: ['Fall 2026'], isStudent: true, carers: ['u-leo'] }),
      contact('s2', { tags: ['Fall 2026'], isStudent: true, carers: ['u-di'] }),
      contact('s3', { tags: ['Fall 2026'], isStudent: true, carers: ['u-di', 'u-leo'] }),
      contact('s4', { tags: ['Fall 2026'], isStudent: true }),
      contact('s5', { tags: ['Fall 2026'], isStudent: true, carers: ['u-leo', 'u-kevin'] }),
    ];
    const interactions = [touch('s4', '2026-09-01', 'meeting', 'u-di')];
    const manual = { added: [], removed: [], sharedHeadings: [{ members: ['u-leo', 'u-di'] }] };
    const { groups } = buildSemesterReview(input({ contacts, interactions, manual }));
    expect(groups.map((g) => [g.label, g.uids, g.rows.map((r) => r.id).sort()])).toEqual([
      ['Leonora/Diana', ['u-leo', 'u-di'], ['s1', 's2', 's3', 's4']],
      ['Kevin & Leonora', ['u-kevin', 'u-leo'], ['s5']],
    ]);
  });

  it('puts an unclaimed student with whoever logged the most contact with them, not who added them', () => {
    const contacts = [
      contact('s1', { tags: ['Fall 2026'], isStudent: true, createdBy: 'u-tony', createdByName: 'Tony', founders: ['u-tony'] }),
    ];
    const interactions = [
      touch('s1', '2026-09-01', 'meeting', 'u-kevin'),
      touch('s1', '2026-09-08', 'chat', 'u-kevin'),
      touch('s1', '2026-09-15', 'meeting', 'u-leo'),
    ];
    const { groups } = buildSemesterReview(input({ contacts, interactions }));
    expect(groups.map((g) => g.label)).toEqual(['Kevin']);
  });

  it('lets a claim overrule who logged the most', () => {
    const contacts = [contact('s1', { tags: ['Fall 2026'], isStudent: true, carers: ['u-di'] })];
    const interactions = [touch('s1', '2026-09-01', 'meeting', 'u-kevin'), touch('s1', '2026-09-08', 'chat', 'u-kevin')];
    const { groups } = buildSemesterReview(input({ contacts, interactions }));
    expect(groups.map((g) => g.label)).toEqual(['Diana']);
  });

  it('counts the named reacher over the logger, and breaks a tie by the latest contact', () => {
    const contacts = [contact('s1', { tags: ['Fall 2026'], isStudent: true })];
    const interactions = [
      touch('s1', '2026-09-01', 'meeting', 'u-kevin'),
      { ...touch('s1', '2026-09-20', 'meeting', 'u-kevin'), reachedById: 'u-leo' } as Interaction,
    ];
    const { groups } = buildSemesterReview(input({ contacts, interactions }));
    expect(groups.map((g) => g.label)).toEqual(['Leonora']);
  });

  it('leaves a student no one has claimed or contacted under no one yet', () => {
    const contacts = [contact('s1', { tags: ['Fall 2026'], isStudent: true, createdBy: 'u-tony', createdByName: 'Tony' })];
    const { groups } = buildSemesterReview(input({ contacts }));
    expect(groups.map((g) => g.label)).toEqual([null]);
  });

  it('gives each student their contacts, last contact, quiet days and Bible study per weekly study', () => {
    const rhythms = [{ id: 'r-wed', name: 'Bible Study' }, { id: 'r-thu', name: 'Bible Study' }] as Rhythm[];
    const gatherings = [
      gathering('w1', '2026-09-02', ['s1'], { rhythmId: 'r-wed' }),
      gathering('w2', '2026-09-09', [], { rhythmId: 'r-wed' }),
      gathering('t1', '2026-09-03', ['s1'], { rhythmId: 'r-thu' }),
    ];
    const contacts = [contact('s1', { tags: ['Fall 2026'], isStudent: true, stage: 'Regular', carers: ['u-kevin'] })];
    const interactions = [touch('s1', '2026-09-01'), touch('s1', '2026-10-01')];
    const { groups } = buildSemesterReview(input({ contacts, interactions, gatherings, rhythms }));
    expect(groups[0].rows[0]).toMatchObject({
      id: 's1',
      stage: 'Regular',
      contacts: 2,
      lastContact: '2026-10-01',
      steady: false,
      quietDays: 67,
      bibleStudy: [
        { weekday: 3, attended: 1, of: 2 },
        { weekday: 4, attended: 1, of: 1 },
      ],
    });
  });
});

describe('reviewMarkdown', () => {
  it('writes the numbers, the students and their notes for the Board page', () => {
    const contacts = [contact('s1', { name: 'Sam', tags: ['Fall 2026'], isStudent: true, carers: ['u-kevin'] })];
    const review = buildSemesterReview(input({ contacts, interactions: [touch('s1', '2026-11-30')] }));
    const md = reviewMarkdown(review, { s1: { burden: 'Read John together', howItWent: 'Came twice' } }, (key) => key);
    expect(md).toContain('# semester_review.board_title');
    expect(md).toContain('## Kevin');
    expect(md).toContain('**Sam**');
    expect(md).toContain('Read John together');
    expect(md).toContain('Came twice');
  });

  it('writes the YP pane, one heading per grade, with each person and their burden', () => {
    const contacts = [
      contact('y1', { name: 'Yara', tags: ['Fall 2026'], year: 'High school senior', carers: ['u-kevin'] }),
      contact('y2', { name: 'Yuki', tags: ['Fall 2026'], year: 'High school junior' }),
    ];
    const review = buildSemesterReview(input({ contacts }));
    const md = reviewMarkdown(
      review,
      {
        y1: { burden: 'Come to the YP meeting', howItWent: 'Came once' },
        y2: { burden: 'Read Mark 1', howItWent: '' },
      },
      (key) => key,
    );
    expect(md).toContain('## semester_review.yp');
    expect(md).toContain('### semester_review.yp_grade_seniors');
    expect(md).toContain('### semester_review.yp_grade_juniors');
    expect(md).toContain('**Yara**');
    expect(md).toContain('Come to the YP meeting');
    expect(md).toContain('**Yuki**');
    expect(md).toContain('Read Mark 1');
  });
});

describe('buildSemesterReview — the YP pane', () => {
  it('bands a school year into the three grades', () => {
    expect(ypGradeOf({ year: 'High school senior' })).toBe('seniors');
    expect(ypGradeOf({ year: 'High school junior' })).toBe('juniors');
    expect(ypGradeOf({ year: 'High school sophomore' })).toBe('younger');
    expect(ypGradeOf({ year: '8th grade' })).toBe('younger');
    expect(ypGradeOf({ year: 'middle school' })).toBe('younger');
  });

  it('leaves college years out of YP', () => {
    expect(ypGradeOf({ year: 'Sophomore', isStudent: false })).toBeNull();
    expect(ypGradeOf({ year: 'Graduate', isStudent: false })).toBeNull();
    expect(ypGradeOf({ year: 'Sophomore', isStudent: true })).toBeNull();
    expect(ypGradeOf({ year: 'High school senior', isStudent: true })).toBe('seniors');
    expect(ypGradeOf({})).toBeNull();
    expect(ypGradeOf({ year: 'Other' })).toBeNull();
    expect(ypGradeOf({ year: 'Working' })).toBeNull();
  });

  it('stamps a burden by the section it belongs to, so the check names YP', () => {
    expect(burdenSectionOf({ year: 'High school senior' })).toBe('yp');
    expect(burdenSectionOf({ year: 'Sophomore', isStudent: false })).toBe('students');
    expect(burdenSectionOf({ year: 'Sophomore', isStudent: true })).toBe('students');
    expect(burdenSectionOf({})).toBe('students');
    // A person a Full-timer put on the YP list by hand is a young person too.
    expect(burdenSectionOf({}, true)).toBe('yp');
  });

  it('lists a high-school person under YP, not College students, whatever isStudent says', () => {
    const contacts = [
      contact('senior', { tags: ['Fall 2026'], isStudent: true, year: 'High school senior', carers: ['u-kevin'] }),
      contact('college', { tags: ['Fall 2026'], isStudent: true, year: 'Sophomore', carers: ['u-kevin'] }),
    ];
    const review = buildSemesterReview(input({ contacts }));
    expect(review.groups.flatMap((g) => g.rows.map((r) => r.id))).toEqual(['college']);
    expect(review.ypGroups.map((g) => [g.grade, g.rows.map((r) => r.id)])).toEqual([['seniors', ['senior']]]);
    expect(review.report.students).toBe(1);
  });

  it('groups YP by grade in the doc order and skips a grade nobody is in', () => {
    const contacts = [
      contact('younger', { tags: ['Fall 2026'], year: 'High school freshman' }),
      contact('junior', { tags: ['Fall 2026'], year: 'High school junior' }),
      contact('age', { tags: ['Fall 2026'], year: 'Junior', isStudent: false }),
      contact('senior', { tags: ['Fall 2026'], year: 'High school senior' }),
    ];
    const review = buildSemesterReview(input({ contacts }));
    expect(review.ypGroups.map((g) => [g.grade, g.rows.map((r) => r.id)])).toEqual([
      ['seniors', ['senior']],
      ['juniors', ['junior']],
      ['younger', ['younger']],
    ]);
    const onlySeniors = buildSemesterReview(input({ contacts: [contacts[3]] }));
    expect(onlySeniors.ypGroups.map((g) => g.grade)).toEqual(['seniors']);
  });

  it('gives a YP person the facts and the term filter a student gets', () => {
    const rhythms = [{ id: 'r-wed', name: 'Bible Study' }] as Rhythm[];
    const gatherings = [gathering('g1', '2026-09-02', ['y1', 'y2'], { rhythmId: 'r-wed' })];
    const contacts = [
      contact('y1', { name: 'Yara', tags: ['Fall 2026'], year: 'High school senior', stage: 'Regular' }),
      // Reached this term but carrying no tag: still on this term's YP list.
      contact('y2', { name: 'Yuki', year: 'High school junior' }),
      // Nobody reached them this term and no tag: not on the list.
      contact('y3', { name: 'Yves', year: 'High school junior' }),
    ];
    const interactions = [touch('y1', '2026-09-01'), touch('y1', '2026-10-01'), touch('y2', '2026-09-08')];
    const review = buildSemesterReview(input({ contacts, interactions, gatherings, rhythms }));
    const rows = review.ypGroups.flatMap((g) => g.rows);
    expect(rows.map((r) => r.id).sort()).toEqual(['y1', 'y2']);
    expect(rows.find((r) => r.id === 'y1')).toMatchObject({
      stage: 'Regular',
      contacts: 2,
      lastContact: '2026-10-01',
      steady: false,
      quietDays: 67,
      bibleStudy: [{ weekday: 3, attended: 1, of: 1 }],
    });
  });

  it('keeps a high-schooler in YP even when only someone other than a Full-timer serves them', () => {
    const contacts = [contact('y1', { tags: ['Fall 2026'], year: 'High school senior', carers: ['u-trainee'] })];
    const review = buildSemesterReview(input({ contacts, fullTimers: new Set(['u-kevin', 'u-tony']) }));
    expect(review.ypGroups.flatMap((g) => g.rows.map((r) => r.id))).toEqual(['y1']);
    expect(review.servedByOthers).toEqual([]);
  });

  it('lists a person a Full-timer added by hand under YP, whatever their year says (#2215)', () => {
    const contacts = [
      contact('y1', { name: 'Yara', tags: ['Fall 2026'], year: 'High school senior' }),
      // A young person whose school year was never recorded.
      contact('y2', { name: 'Yuri', isStudent: true }),
      // A college student the team put on the YP list by hand.
      contact('y3', { name: 'Yves', year: 'Sophomore' }),
    ];
    const review = buildSemesterReview(input({ contacts, manual: { added: [], removed: [], ypAdded: ['y2', 'y3'] } }));
    expect(review.ypGroups.map((g) => [g.grade, g.rows.map((r) => r.id)])).toEqual([
      ['seniors', ['y1']],
      ['ungraded', ['y2', 'y3']],
    ]);
    // Neither hand-added person is counted under the students.
    expect(review.groups.flatMap((g) => g.rows.map((r) => r.id))).toEqual([]);
    expect(review.ypGroups.flatMap((g) => g.rows).filter((r) => r.addedByHand).map((r) => r.id)).toEqual(['y2', 'y3']);
  });

  it('takes a hand-added young person off the list by hand (#2215)', () => {
    const contacts = [contact('y2', { year: 'High school senior' })];
    const review = buildSemesterReview(input({ contacts, manual: { added: [], removed: ['y2'], ypAdded: ['y2'] } }));
    expect(review.ypGroups).toEqual([]);
    expect(review.removed.map((r) => r.id)).toEqual(['y2']);
  });
});

describe('buildSemesterReview — the walkthrough list', () => {
  const FULL_TIMERS = new Set(['u-kevin', 'u-tony']);

  it('serves a student by Full-timers only, and leaves off one only a Trainee has reached', () => {
    const contacts = [
      contact('a', { isStudent: true, tags: ['Fall 2026'], carers: ['u-trainee'] }),
      contact('b', { isStudent: true, tags: ['Fall 2026'] }),
      contact('c', { isStudent: true, tags: ['Fall 2026'] }),
    ];
    const interactions = [
      touch('a', '2026-09-01', 'meeting', 'u-trainee'),
      touch('a', '2026-09-02', 'meeting', 'u-tony'),
      touch('b', '2026-09-01', 'call', 'u-trainee'),
    ];
    const review = buildSemesterReview(
      input({ contacts, interactions, fullTimers: FULL_TIMERS, nameByUid: { 'u-tony': 'Tony', 'u-trainee': 'Trina' } }),
    );
    expect(review.groups.map((g) => [g.label, g.rows.map((r) => r.id)])).toEqual([
      ['Tony', ['a']],
      [null, ['c']],
    ]);
    expect(review.servedByOthers.map((p) => p.id)).toEqual(['b']);
    // The numbers still count the Trainee's student.
    expect(review.stats.reached).toBe(2);
  });

  it('adds anyone by hand and takes a student off by hand', () => {
    const contacts = [
      contact('a', { isStudent: true, tags: ['Fall 2026'] }),
      contact('b', { isStudent: false }),
      contact('c', { isStudent: true, tags: ['Fall 2026'], carers: ['u-trainee'] }),
    ];
    const review = buildSemesterReview(
      input({ contacts, fullTimers: FULL_TIMERS, manual: { added: ['b', 'c'], removed: ['a'] } }),
    );
    const rows = review.groups.flatMap((g) => g.rows);
    expect(rows.map((r) => [r.id, r.addedByHand])).toEqual([
      ['b', true],
      ['c', true],
    ]);
    expect(review.removed.map((p) => p.id)).toEqual(['a']);
    expect(review.servedByOthers).toEqual([]);
  });

  it('counts regular in-person meetings and scopes report inPersonContacts to listed students', () => {
    const contacts = [
      contact('a', { name: 'Ada', tags: ['Fall 2026'], isStudent: true }),
      contact('b', { name: 'Ben', tags: ['Fall 2026'], isStudent: true }),
      contact('c', { name: 'Cal', isStudent: false }),
    ];
    const interactions = [
      touch('a', '2026-09-01', 'meeting'),
      touch('a', '2026-09-08', 'appointment'),
      touch('a', '2026-09-15', 'meet'),
      touch('b', '2026-09-01', 'meeting'),
      touch('b', '2026-09-08', 'chat'),
      touch('b', '2026-09-15', 'call'),
      touch('c', '2026-09-10', 'visit'),
    ];
    const review = buildSemesterReview(input({ contacts, interactions }));
    expect(review.stats.meetsInPerson).toBe(1);
    expect(review.statPeople.meetsInPerson).toEqual([{ id: 'a', name: 'Ada' }]);
    expect(review.statPeople.reached.map((p) => p.name)).toEqual(['Ada', 'Ben']);
    expect(review.report.inPersonContacts).toBe(4);
  });

  it('keeps every contact behind the weekly chart, with who it was and who reached them', () => {
    const contacts = [contact('a', { name: 'Ada' })];
    const interactions = [
      { ...touch('a', '2026-09-02', 'call', 'u-tony'), reachedById: 'u-kevin', reachedByName: 'Kevin' } as Interaction,
      touch('a', '2025-09-02', 'call'),
    ];
    const review = buildSemesterReview(input({ contacts, interactions }));
    expect(review.contacts).toEqual([
      expect.objectContaining({ contactId: 'a', name: 'Ada', day: '2026-09-02', kind: 'calls', type: 'call', by: 'Kevin' }),
    ]);
  });

  it('counts brothers and sisters, and in the church life or newer, for the report', () => {
    const contacts = [
      contact('a', { isStudent: true, tags: ['Fall 2026'], gender: 'M', inChurchLife: true }),
      contact('b', { isStudent: true, tags: ['Fall 2026'], gender: 'F' }),
      contact('c', { isStudent: true, tags: ['Fall 2026'], gender: 'F' }),
    ];
    const { report } = buildSemesterReview(input({ contacts }));
    expect(report).toEqual(
      expect.objectContaining({ students: 3, brothers: 1, sisters: 2, inChurchLife: 1, newer: 2 }),
    );
  });

  it('lists who came to each Bible study', () => {
    const contacts = [contact('a', { name: 'Ada', isStudent: true })];
    const gatherings = [gathering('g1', '2026-09-02', ['a', 'sheet:Zed Q'])];
    const { bibleStudy } = buildSemesterReview(input({ contacts, gatherings }));
    expect(bibleStudy.list).toEqual([
      { date: '2026-09-02', present: [{ id: 'a', name: 'Ada' }, { id: 'sheet:Zed Q', name: 'Zed Q' }] },
    ]);
  });

  it('writes the team notes into the frozen page', () => {
    const contacts = [contact('a', { name: 'Ada', isStudent: true, tags: ['Fall 2026'] })];
    const review = buildSemesterReview(input({ contacts }));
    const md = reviewMarkdown(review, { a: { burden: '', howItWent: '', teamNotes: 'Ask about transfer' } }, (k) => k);
    expect(md).toContain('- semester_review.team_notes: Ask about transfer');
  });
});

describe('buildSemesterReview — the report numbers', () => {
  it('splits Bible study by the day it meets: meetings, different people, about how many each time', () => {
    const rhythms = [{ id: 'r-wed', name: 'Wednesday Bible study' }, { id: 'r-thu', name: 'Thursday Bible study' }] as Rhythm[];
    const gatherings = [
      gathering('w1', '2026-09-02', ['a', 'b'], { rhythmId: 'r-wed' }),
      gathering('w2', '2026-09-09', ['a', 'b', 'c', 'd'], { rhythmId: 'r-wed' }),
      gathering('t1', '2026-09-03', ['c'], { rhythmId: 'r-thu' }),
      gathering('t-untaken', '2026-09-10', [], { rhythmId: 'r-thu', attendance: undefined }),
    ];
    const { bibleStudy } = buildSemesterReview(input({ gatherings, rhythms }));
    expect(bibleStudy.byDay).toEqual([
      { weekday: 3, meetings: 2, attendees: 4, averagePerMeeting: 3 },
      { weekday: 4, meetings: 1, attendees: 1, averagePerMeeting: 1 },
    ]);
  });

  it('counts the team prayer list as it stands: brothers, sisters, unmarked, in the church life or newer', () => {
    const contacts = [
      contact('a', { name: 'Ada', teamPrayer: true, gender: 'F', inChurchLife: true }),
      contact('b', { name: 'Ben', teamPrayer: true, gender: 'Male' }),
      contact('c', { name: 'Cy', teamPrayer: true, inChurchLife: true }),
      contact('d', { name: 'Di', teamPrayer: true, gender: 'f', prayerListRemoved: { at: '2026-11-01', by: 'u-kevin' } }),
      contact('e', { name: 'Ed', gender: 'm' }),
    ];
    const { prayerList } = buildSemesterReview(input({ contacts }));
    expect(prayerList).toEqual({
      total: 3,
      brothers: 1,
      sisters: 1,
      unmarked: 1,
      inChurchLife: 2,
      newer: 1,
      people: [
        { id: 'a', name: 'Ada' },
        { id: 'b', name: 'Ben' },
        { id: 'c', name: 'Cy' },
      ],
    });
  });

  it('writes the prayer list and each day of Bible study into the frozen page', () => {
    const rhythms = [{ id: 'r-wed', name: 'Wednesday Bible study' }] as Rhythm[];
    const contacts = [contact('a', { name: 'Ada', teamPrayer: true, gender: 'F' })];
    const gatherings = [gathering('w1', '2026-09-02', ['a'], { rhythmId: 'r-wed' })];
    const review = buildSemesterReview(input({ contacts, gatherings, rhythms }));
    const md = reviewMarkdown(review, {}, (k) => k);
    expect(md).toContain('- semester_review.report_prayer: 1');
    expect(md).toContain('- semester_review.report_bible_study_day: 1 · 1');
  });
});

describe('attendanceByPerson', () => {
  it('counts who came and how often, most often first, per day of the week it meets', () => {
    const sam = { id: 'c1', name: 'Sam Rivera' };
    const lee = { id: 'sheet:Lee', name: 'Lee' };
    const ada = { id: 'c2', name: 'Ada' };
    // Wednesdays Sep 2, 9, 16 and Thursdays Sep 3, 10; a day with no one marked
    // still counts as held.
    const meetings = [
      { date: '2026-09-02', present: [sam, lee] },
      { date: '2026-09-03', present: [ada] },
      { date: '2026-09-09', present: [sam] },
      { date: '2026-09-10', present: [ada, sam] },
      { date: '2026-09-16', present: [] },
    ];
    expect(attendanceByPerson(meetings)).toEqual([
      {
        ...sam,
        came: 3,
        days: ['2026-09-02', '2026-09-09', '2026-09-10'],
        byWeekday: [
          { weekday: 3, attended: 2, of: 3 },
          { weekday: 4, attended: 1, of: 2 },
        ],
      },
      { ...ada, came: 2, days: ['2026-09-03', '2026-09-10'], byWeekday: [{ weekday: 4, attended: 2, of: 2 }] },
      { ...lee, came: 1, days: ['2026-09-02'], byWeekday: [{ weekday: 3, attended: 1, of: 3 }] },
    ]);
  });

  it('is empty when no one was marked', () => {
    expect(attendanceByPerson([{ date: '2026-09-01', present: [] }])).toEqual([]);
  });
});
