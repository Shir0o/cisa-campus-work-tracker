import { describe, expect, it } from 'vitest';
import { buildSemesterReview, type ReviewInput } from '../lib/semesterReview';
import {
  buildSectionFacts,
  fullReviewMarkdown,
  isSectionKey,
  meetingArea,
  parsePastSections,
  reportDraft,
  sectionMarkdown,
  type SectionInput,
} from '../lib/semesterReviewSections';
import en from '../locales/en.json';
import type { Contact, Gathering, Interaction, Rhythm } from '../types';

const strings = en.semester_review as Record<string, string>;
const t = (key: string) => strings[key.replace('semester_review.', '')] ?? key;

const contact = (id: string, over: Partial<Contact> = {}): Contact =>
  ({ id, name: id, location: '', email: '', phone: '', stage: '', lastSeen: '', initials: '', ...over }) as Contact;

const touch = (contactId: string, day: string, userId: string, type = 'meeting'): Interaction =>
  ({ id: `${contactId}-${day}-${userId}`, contactId, dateTime: `${day}T18:00:00`, type, userId, content: '', createdAt: day }) as Interaction;

const meeting = (id: string, name: string, date: string, present: string[], over: Partial<Gathering> = {}): Gathering =>
  ({ id, name, date, order: 0, createdAt: date, attendance: { present, absent: [] }, ...over }) as Gathering;

const rhythm = (id: string, name: string, over: Partial<Rhythm> = {}): Rhythm =>
  ({ id, name, cadence: { type: 'weekly', days: [3] }, roster: [], ...over }) as Rhythm;

const WINDOW = { start: '2026-08-01', end: '2026-12-31' };

function input(over: Partial<SectionInput> = {}): SectionInput {
  return {
    window: WINDOW,
    contacts: [
      contact('stu-a', { name: 'Avery Stone', isStudent: true, inChurchLife: true }),
      contact('stu-b', { name: 'Blake Fern', isStudent: true }),
      contact('saint-c', { name: 'Casey Hollow', isStudent: false, inChurchLife: true }),
      contact('friend-d', { name: 'Drew Pike', isStudent: false }),
    ],
    interactions: [],
    gatherings: [],
    rhythms: [],
    trainees: [
      { uid: 'u-tr1', name: 'Rowan' },
      { uid: 'u-tr2', name: 'Quinn' },
    ],
    nameByUid: { 'u-ft': 'Morgan', 'u-tr1': 'Rowan', 'u-tr2': 'Quinn' },
    studentIds: new Set(['stu-a', 'stu-b']),
    ...over,
  };
}

describe('section keys and meeting areas', () => {
  it('knows the doc\'s sections', () => {
    expect(isSectionKey('churchLife')).toBe(true);
    expect(isSectionKey('students')).toBe(false);
  });

  it('puts campus meetings and church life meetings each in their place, and services in neither', () => {
    expect(meetingArea('Bible Study')).toBe('campus');
    expect(meetingArea('Singing')).toBe('campus');
    expect(meetingArea('Gospel')).toBe('campus');
    expect(meetingArea('YA Meeting')).toBe('churchLife');
    expect(meetingArea('YP Meeting')).toBe('churchLife');
    expect(meetingArea('Life Lessons/New Believers')).toBe('churchLife');
    expect(meetingArea('Hall cleaning')).toBeNull();
    expect(meetingArea('Chairs')).toBeNull();
    expect(meetingArea('Gardening')).toBeNull();
  });
});

describe('buildSectionFacts', () => {
  it('lists this term\'s rhythms by weekday, monthly ones last', () => {
    const facts = buildSectionFacts(
      input({
        rhythms: [
          rhythm('r-sing', 'Singing', { cadence: { type: 'weekly', days: [4] }, location: 'Quad' }),
          rhythm('r-bs', 'Bible Study', { cadence: { type: 'weekly', days: [2, 1] } }),
          rhythm('r-ya', 'YA Meeting', { cadence: { type: 'monthly', days: [] } }),
          rhythm('r-old', 'Old club', { termEnd: '2026-05-31' }),
        ],
      }),
    );
    expect(facts.schedule.map((s) => s.name)).toEqual(['Bible Study', 'Singing', 'YA Meeting']);
    expect(facts.schedule[0].days).toEqual([1, 2]);
    expect(facts.schedule[1].location).toBe('Quad');
    expect(facts.schedule[2].monthly).toBe(true);
  });

  it('counts each meeting\'s days and people inside the term, leaving out services, cancelled days and days with no attendance', () => {
    const facts = buildSectionFacts(
      input({
        rhythms: [rhythm('r-bs', 'Bible Study')],
        gatherings: [
          meeting('g1', 'Tue study', '2026-09-01', ['stu-a', 'stu-b'], { rhythmId: 'r-bs' }),
          meeting('g2', 'Tue study', '2026-09-08', ['stu-a'], { rhythmId: 'r-bs' }),
          meeting('g3', 'Bible Study', '2026-09-15', ['stu-b'], { cancelled: true }),
          meeting('g4', 'Bible Study', '2026-07-01', ['stu-b']),
          meeting('g5', 'YA Meeting', '2026-10-04', ['saint-c', 'sheet:Jordan Vale']),
          meeting('g6', 'Hall cleaning', '2026-10-04', ['saint-c']),
          { ...meeting('g7', 'Singing', '2026-10-05', []), attendance: undefined },
        ],
      }),
    );
    expect(facts.meetings.map((m) => [m.name, m.area, m.meetings.length, m.attendees, m.averagePerMeeting])).toEqual([
      ['Bible Study', 'campus', 2, 2, 1.5],
      ['YA Meeting', 'churchLife', 1, 2, 2],
    ]);
    // Someone the sheet names who isn't in the tracker keeps the sheet's name.
    expect(facts.meetings[1].meetings[0].present.map((p) => p.name)).toEqual(['Casey Hollow', 'Jordan Vale']);
  });

  it('gives each Trainee their contacts this term, the students among them, and the saints reached outside the students', () => {
    const facts = buildSectionFacts(
      input({
        interactions: [
          touch('stu-a', '2026-09-02', 'u-tr1'),
          touch('stu-a', '2026-09-09', 'u-tr1', 'call'),
          touch('saint-c', '2026-09-10', 'u-tr1'),
          touch('saint-c', '2026-10-10', 'u-ft', 'text'),
          touch('friend-d', '2026-10-11', 'u-ft'),
          touch('stu-b', '2026-06-01', 'u-tr2'),
        ],
      }),
    );
    expect(facts.trainees.map((r) => [r.name, r.contacts, r.people, r.students])).toEqual([
      ['Rowan', 3, 2, 1],
      ['Quinn', 0, 0, 0],
    ]);
    expect(facts.trainees[0].items.map((i) => i.by)).toEqual(['Rowan', 'Rowan', 'Rowan']);
    expect(facts.churchStudents).toEqual([{ id: 'stu-a', name: 'Avery Stone' }]);
    expect(facts.community).toEqual([
      { id: 'saint-c', name: 'Casey Hollow', contacts: 2, inPerson: 1, last: '2026-10-10', by: ['Rowan', 'Morgan'] },
    ]);
    expect(facts.communityItems).toHaveLength(2);
  });
});

describe('parsePastSections', () => {
  const PAGE = [
    'SA Team Review - Learnings',
    '',
    '1. **Coordination**',
    '   - Plan the week on Mondays',
    '      - keep it short',
    '2. **College students**',
    '   - Avery Stone: see the other page',
    '3. **Campus**: singing grew',
    '   - More gospel nights',
    '4. **Trainees**',
    '5. **Church life**',
    '   - YA every month',
    '6. **Community saints**',
    '   - Visit the elderly saints',
    '7. **Miscellaneous**',
    '   - Hall keys',
    '8. **Statistics**',
    '   - 40 students',
    '9. **Report**',
    '   - Send by June',
  ].join('\n');

  it('takes each section the app keeps, dedented, and leaves out the students and statistics', () => {
    expect(parsePastSections(PAGE)).toEqual({
      coordination: '- Plan the week on Mondays\n   - keep it short',
      campus: 'singing grew\n   - More gospel nights',
      churchLife: '- YA every month',
      community: '- Visit the elderly saints',
      misc: '- Hall keys',
      report: '- Send by June',
    });
  });

  it('reads markdown headings too, and nothing from a page with none', () => {
    expect(parsePastSections('## Coordination\nMondays\n\n## Report\r\nDraft')).toEqual({
      coordination: 'Mondays',
      report: 'Draft',
    });
    expect(parsePastSections('Just a note')).toEqual({});
    expect(parsePastSections('')).toEqual({});
  });
});

describe('the report and the Board page', () => {
  const reviewInput: ReviewInput = {
    term: { season: 'fall', year: 2026 },
    asOf: '2026-12-07',
    contacts: [
      contact('stu-a', { name: 'Avery Stone', isStudent: true, inChurchLife: true, tags: ['Fall 2026'], carers: ['u-ft'], gender: 'female' }),
    ],
    interactions: [touch('stu-a', '2026-09-02', 'u-ft')],
    gatherings: [],
    rhythms: [],
    stages: [{ id: 's1', label: 'Regular', color: 'bg-board-slate', order: 0 }],
    nameByUid: { 'u-ft': 'Morgan' },
    fullTimers: new Set(['u-ft']),
  };
  const review = buildSemesterReview(reviewInput);
  const facts = buildSectionFacts(
    input({
      rhythms: [rhythm('r-bs', 'Bible Study', { location: 'Library' }), rhythm('r-ya', 'YA Meeting', { cadence: { type: 'monthly', days: [] } })],
      gatherings: [meeting('g1', 'Bible Study', '2026-09-01', ['stu-a'], { rhythmId: 'r-bs' })],
      interactions: [touch('stu-a', '2026-09-02', 'u-tr1'), touch('saint-c', '2026-09-03', 'u-ft')],
    }),
  );

  it('drafts the report in the past reports\' order', () => {
    const text = reportDraft(review, facts, { fullTimers: 1, trainees: 2 }, t);
    const lines = text.split('\n');
    expect(lines[0]).toBe("Campus work report, Fall '26");
    expect(text).toContain('Team: 1 Full-timers and 2 Trainees');
    expect(text).toContain('Bible Study: 1 meetings, 1 different people, about 1 each time');
    expect(text).toContain('Trainees had 1 contacts');
    expect(text).toContain('Visited 1 saints in the community');
    expect(lines.slice(-3)).toEqual(['Fellowship:', '', 'Prayer burdens:']);
  });

  it('writes a section\'s numbers, then its notes', () => {
    expect(sectionMarkdown('coordination', facts, undefined, t)).toEqual([
      '## Coordination',
      '',
      '- Bible Study · Wed · Library',
      '- YA Meeting · Monthly',
      '',
    ]);
    expect(sectionMarkdown('churchLife', facts, ' YA grew ', t)).toEqual([
      '## Church life',
      '',
      '- Students in the church life: Avery Stone',
      '',
      'YA grew',
      '',
    ]);
    expect(sectionMarkdown('misc', facts, undefined, t)).toEqual(['## Miscellaneous', '']);
    expect(sectionMarkdown('community', facts, undefined, t)).toContain('- Casey Hollow: 1 contacts (by Morgan)');
    expect(sectionMarkdown('trainees', facts, undefined, t)).toContain('- Rowan: 1 contacts with 1 people, 1 of them students');
  });

  it('puts the whole review on one page in the doc\'s order', () => {
    const md = fullReviewMarkdown(review, { 'stu-a': { burden: 'Read John', howItWent: '', teamNotes: '' } }, facts, { report: 'Sent' }, t);
    const order = ['## Coordination', '## Students', 'Avery Stone', '## Campus', '## Trainees', '## Church life', '## Community saints', '## Miscellaneous', '## Report', 'Sent'];
    const at = order.map((text) => md.indexOf(text));
    expect(at.every((n) => n >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(md).toContain('### Morgan');
    expect(md).not.toMatch(/\n{3,}/);
    expect(md.endsWith('\n')).toBe(true);
  });
});
