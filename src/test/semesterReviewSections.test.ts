import { describe, expect, it } from 'vitest';
import { buildSemesterReview, type ReviewInput } from '../lib/semesterReview';
import {
  allInsights,
  buildInsights,
  buildSectionFacts,
  fullReviewMarkdown,
  isSectionKey,
  meetingArea,
  oneOffSection,
  overallTopInsights,
  sectionMarkdown,
  type Insight,
  type SectionInput,
} from '../lib/semesterReviewSections';
import { pinnedSentences } from '../lib/semesterReviewInsights';
import en from '../locales/en.json';
import type { Contact, Gathering, Interaction, PrayerRecord, Rhythm, Stage } from '../types';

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
const SPRING = { start: '2026-01-01', end: '2026-05-31' };

function input(over: Partial<SectionInput> = {}): SectionInput {
  return {
    window: WINDOW,
    term: 'Fall 2026',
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

  it('leaves coordination meetings out of Campus, where the doc keeps them in prose (#2173)', () => {
    expect(meetingArea('Student coordination')).toBeNull();
    expect(meetingArea('Student coordination lunch')).toBeNull();
    expect(meetingArea('College meeting (Fullerton)')).toBe('campus');
    expect(meetingArea('College Meeting')).toBe('campus');
  });
});

describe('buildSectionFacts', () => {
  it("no longer lists Rhythms, and keeps the term's one-offs across sections with the to-dos still open (#2142)", () => {
    const facts = buildSectionFacts(
      input({
        rhythms: [
          rhythm('r-bs', 'Bible Study', { cadence: { type: 'weekly', days: [2, 1] } }),
          rhythm('r-ya', 'YA Meeting', { cadence: { type: 'monthly', days: [] } }),
          rhythm('r-old', 'Old club', { termEnd: '2026-05-31' }),
        ],
        oneOffs: [
          { id: 'retreat', title: '[Church life] Fall retreat', day: '2026-10-02', location: 'Big Bear' },
          { id: 'rush', title: '[Campus] Club Rush', day: '2026-09-14', location: 'Quad' },
          { id: 'spring', title: '[Campus] Spring thing', day: '2026-02-10' },
        ],
        openTodos: [
          { id: 't-later', title: 'Book the room', dueDate: '2026-09-20', createdById: 'u-kevin' },
          { id: 't-soon', title: 'Call the printer', dueDate: '2026-09-10', createdById: null },
          { id: 't-none', title: 'Ask about rides', dueDate: null, createdById: null },
        ],
      }),
    );
    // Coordination is a schedule review now: the Rhythms are gone.
    expect((facts as unknown as Record<string, unknown>).schedule).toBeUndefined();
    // The calendar's one-offs across sections, in day order.
    expect(facts.oneOffs.map((ev) => [ev.section, ev.title])).toEqual([
      ['campus', 'Club Rush'],
      ['churchLife', 'Fall retreat'],
    ]);
    // The to-dos still open, soonest due first, undated last.
    expect(facts.openTodos.map((todo) => todo.title)).toEqual(['Call the printer', 'Book the room', 'Ask about rides']);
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

  it('splits each teammate\'s contacts by Tuesday and Wednesday, and counts their meet-ups and the time logged on them', () => {
    // 2026-09-01 and 09-08 are Tuesdays, 09-02 a Wednesday, 09-04 a Friday.
    const timed = (i: Interaction, duration: string): Interaction => ({ ...i, duration });
    const grouped = (i: Interaction, groupId: string, id: string): Interaction => ({ ...i, groupId, id });
    const facts = buildSectionFacts(
      input({
        team: [
          { uid: 'u-ft', name: 'Morgan' },
          { uid: 'u-tr1', name: 'Rowan' },
          { uid: 'u-tr2', name: 'Quinn' },
        ],
        interactions: [
          timed(touch('stu-a', '2026-09-01', 'u-ft'), '60'),
          timed(touch('stu-b', '2026-09-08', 'u-ft', 'visit'), '45 min'),
          touch('stu-a', '2026-09-08', 'u-ft', 'text'),
          touch('stu-b', '2026-09-04', 'u-ft', 'call'),
          // One visit with two people, written as one moment, is one meet-up.
          grouped(touch('stu-a', '2026-09-02', 'u-tr1', 'visit'), 'g1', 'g1-a'),
          grouped(touch('stu-b', '2026-09-02', 'u-tr1', 'visit'), 'g1', 'g1-b'),
          // Logged by a Full-timer for Rowan: it counts as Rowan's.
          { ...touch('saint-c', '2026-09-09', 'u-ft', 'chat'), reachedById: 'u-tr1', reachedByName: 'Rowan' },
          // Outside the term.
          touch('stu-a', '2026-07-07', 'u-tr1'),
        ],
      }),
    );
    expect(
      facts.teamDays.map((r) => [r.name, r.contacts, r.tuesday, r.wednesday, r.meetups, r.timedMeetups, r.meetupMinutes]),
    ).toEqual([
      ['Morgan', 4, 3, 0, 2, 2, 105],
      ['Rowan', 3, 0, 3, 1, 0, 0],
    ]);
    // Quinn logged nothing this term, so has no row.
    expect(facts.teamDays[1].items.map((i) => i.day)).toEqual(['2026-09-02', '2026-09-02', '2026-09-09']);
    const md = sectionMarkdown('campus', facts, undefined, t);
    expect(md).toContain('- Morgan: 4 contacts · Tue 3 · Wed 0 · 2 meet-ups (1h 45m logged on 2 of them)');
    expect(md).toContain('- Rowan: 3 contacts · Tue 0 · Wed 3 · 1 meet-ups');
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

describe('the Campus section (#2143)', () => {
  it("gives each regular campus event its held, average, new-and-returned, regulars and takeaway", () => {
    const facts = buildSectionFacts(
      input({
        rhythms: [rhythm('r-sing', 'Singing')],
        gatherings: [
          // Before the term: Avery was already coming, so she is not new.
          meeting('g-old', 'Singing', '2026-05-05', ['stu-a']),
          meeting('g1', 'Singing', '2026-09-01', ['stu-a', 'stu-b', 'friend-d'], { rhythmId: 'r-sing' }),
          meeting('g2', 'Singing', '2026-09-08', ['stu-a', 'stu-b'], { rhythmId: 'r-sing' }),
          meeting('g3', 'Singing', '2026-09-15', ['stu-a', 'stu-b', 'friend-d'], { rhythmId: 'r-sing' }),
          meeting('g4', 'Singing', '2026-09-22', ['stu-a', 'stu-b'], { rhythmId: 'r-sing' }),
        ],
      }),
    );
    const sing = facts.meetings.find((m) => m.name === 'Singing')!;
    expect(sing.attendanceTaken).toBe(true);
    expect(sing.meetings).toHaveLength(4);
    expect(sing.averagePerMeeting).toBe(2.5);
    // Blake and Drew were new this term; both came back a second time.
    expect(sing.newPeople).toBe(2);
    expect(sing.returned).toBe(2);
    // Regular = at least half the meetings after the first they came to.
    // Avery and Blake came to all four; Drew's second visit was his last.
    expect(sing.regulars).toBe(2);
    expect(sing.takeawayKey).toBe('semester_review.takeaway_new_returning');
  });

  it('says so when new people came once and did not come back, and stays quiet below three meetings', () => {
    const facts = buildSectionFacts(
      input({
        rhythms: [rhythm('r-sing', 'Singing')],
        gatherings: [
          meeting('g1', 'Singing', '2026-09-01', ['stu-a', 'stu-b'], { rhythmId: 'r-sing' }),
          meeting('g2', 'Singing', '2026-09-08', [], { rhythmId: 'r-sing' }),
          meeting('g3', 'Singing', '2026-09-15', [], { rhythmId: 'r-sing' }),
        ],
      }),
    );
    const sing = facts.meetings.find((m) => m.name === 'Singing')!;
    expect(sing.newPeople).toBe(2);
    expect(sing.returned).toBe(0);
    expect(sing.takeawayKey).toBe('semester_review.takeaway_new_not_returning');

    const short = buildSectionFacts(
      input({
        rhythms: [rhythm('r-sing', 'Singing')],
        gatherings: [meeting('g1', 'Singing', '2026-09-01', ['stu-a'], { rhythmId: 'r-sing' })],
      }),
    );
    expect(short.meetings[0].takeawayKey).toBeNull();
  });

  it('flags a campus Rhythm the term held with no attendance taken, never as a zero', () => {
    const facts = buildSectionFacts(
      input({
        rhythms: [
          rhythm('r-college', 'College meeting (Fullerton)'),
          rhythm('r-ya', 'YA Meeting'),
          rhythm('r-old', 'Old club', { termEnd: '2026-05-31' }),
        ],
      }),
    );
    const college = facts.meetings.find((m) => m.name === 'College meeting (Fullerton)')!;
    expect(college).toMatchObject({
      area: 'campus',
      attendanceTaken: false,
      meetings: [],
      averagePerMeeting: null,
      newPeople: 0,
      returned: 0,
      regulars: 0,
      takeawayKey: null,
    });
    // Church life keeps its own section's numbers, and a Rhythm whose term has
    // ended is not this review's gap.
    expect(facts.meetings.some((m) => m.name === 'YA Meeting')).toBe(false);
    expect(facts.meetings.some((m) => m.name === 'Old club')).toBe(false);
    expect(buildInsights(facts, null).some((i) => i.id.includes('College meeting'))).toBe(false);
  });

  it('leaves a coordination Rhythm out of the numbers entirely (#2173)', () => {
    const facts = buildSectionFacts(
      input({
        rhythms: [rhythm('r-coord', 'Student coordination')],
        gatherings: [meeting('g1', 'Student coordination', '2026-09-07', ['stu-a'], { rhythmId: 'r-coord' })],
      }),
    );
    expect(facts.meetings.some((m) => m.name === 'Student coordination')).toBe(false);
  });

  it('follows the gospel through met, second contact, an event and regular', () => {
    const facts = buildSectionFacts(
      input({
        contacts: [
          contact('stu-a', { name: 'Avery Stone', isStudent: true, metVia: 'Outreach' }),
          contact('stu-b', { name: 'Blake Fern', isStudent: true, metVia: 'Outreach' }),
          contact('saint-c', { name: 'Casey Hollow', metVia: 'Outreach' }),
          contact('friend-d', { name: 'Drew Pike', metVia: 'Sign-up form' }),
        ],
        gatherings: [
          meeting('g1', 'Bible Study', '2026-09-01', ['stu-a']),
          meeting('g2', 'Bible Study', '2026-09-08', ['stu-a', 'stu-b']),
          meeting('g3', 'Bible Study', '2026-09-15', ['stu-a', 'saint-c']),
          meeting('g4', 'Bible Study', '2026-09-22', ['stu-a', 'saint-c']),
        ],
        interactions: [
          // Avery: met on the gospel, a second contact, and every event after
          // her first.
          touch('stu-a', '2026-09-01', 'u-ft'),
          touch('stu-a', '2026-09-09', 'u-ft'),
          // Blake: a second contact, came once, then stopped.
          touch('stu-b', '2026-09-02', 'u-ft'),
          touch('stu-b', '2026-09-10', 'u-ft'),
          // Casey: met once, then came to the last two events.
          touch('saint-c', '2026-09-03', 'u-ft'),
          // Drew was met another way, so he is not in the funnel.
          touch('friend-d', '2026-09-04', 'u-ft'),
        ],
      }),
    );
    expect(facts.gospel.met.map((p) => p.id)).toEqual(['stu-a', 'stu-b', 'saint-c']);
    expect(facts.gospel.second.map((p) => p.id)).toEqual(['stu-a', 'stu-b']);
    expect(facts.gospel.came.map((p) => p.id)).toEqual(['stu-a', 'stu-b', 'saint-c']);
    // Avery came to every event; Casey came to all the events after her first
    // (the last two), which is half or more. Blake came once, then nothing.
    expect(facts.gospel.regular.map((p) => p.id)).toEqual(['stu-a', 'saint-c']);
  });

  it('counts non-church-life cohort members and expanded gospel tags in the gospel funnel', () => {
    const facts = buildSectionFacts(
      input({
        term: "Fall '26",
        contacts: [
          contact('cohort-new', { name: 'Cohort New', tags: ['Fall 2026'], isStudent: true }),
          contact('cohort-shorthand', { name: 'Cohort Shorthand', tags: ["Fall '26"] }),
          contact('cohort-saint', { name: 'Cohort Saint', tags: ['Fall 2026'], inChurchLife: true }),
          contact('tagged-gospel', { name: 'Tagged Gospel', tags: ['Gospel'] }),
          contact('tagged-bfa', { name: 'Tagged BFA', tags: ['Bibles for America'] }),
          contact('tagged-tabling', { name: 'Tagged Tabling', tags: ['tabling'] }),
        ],
        interactions: [
          touch('tagged-gospel', '2026-09-05', 'u-ft'),
          touch('tagged-bfa', '2026-09-06', 'u-ft'),
          touch('tagged-tabling', '2026-09-07', 'u-ft'),
        ],
      }),
    );
    expect(facts.gospel.met.map((p) => p.id)).toEqual([
      'cohort-new',
      'cohort-shorthand',
      'tagged-bfa',
      'tagged-gospel',
      'tagged-tabling',
    ]);
  });

  it('reports each Club Rush day from the tag and the day the sign-up was entered (#2144)', () => {
    const facts = buildSectionFacts(
      input({
        rhythms: [rhythm('r-bs', 'Bible Study')],
        contacts: [
          contact('rush-1', {
            name: 'Nora Vale',
            tags: ['Fall 2026', 'club-rush'],
            createdAt: '2026-08-27T16:00:00',
            createdBy: 'u-kevin',
            createdByName: 'Kevin',
          }),
          // The public form stamps `createdTime` as an ISO string.
          contact('rush-2', {
            name: 'Omar Pike',
            tags: ['Club Rush'],
            createdTime: '2026-08-27T18:00:00',
            createdBy: 'u-tr2',
          } as unknown as Partial<Contact>),
          // A Firestore timestamp, the shape the in-app walk-in writes.
          contact('rush-3', {
            name: 'Pia Lane',
            tags: ['Club Rush'],
            createdAt: { toDate: () => new Date('2026-09-10T17:00:00Z') } as unknown as string,
            createdBy: 'u-tr1',
          }),
          // Entered the next day, inside the table's grace window.
          contact('rush-4', { name: 'Sid Mohr', tags: ['Club Rush'], createdAt: '2026-08-28T09:00:00' }),
          // On the day, but never tagged Club Rush.
          contact('stu-b', { name: 'Blake Fern', isStudent: true, createdAt: '2026-08-27T17:00:00' }),
        ],
        gatherings: [
          // The second table, from a one-off gathering rather than the calendar.
          meeting('rush-g', 'Club Rush', '2026-09-10', []),
          meeting('bs-1', 'Bible Study', '2026-09-03', ['rush-1'], { rhythmId: 'r-bs' }),
          meeting('bs-2', 'Bible Study', '2026-09-17', ['rush-3'], { rhythmId: 'r-bs' }),
        ],
        interactions: [
          touch('rush-1', '2026-09-03', 'u-ft'),
          touch('rush-3', '2026-09-17', 'u-ft'),
        ],
        oneOffs: [{ id: 'rush-cal', title: '[Campus] Club Rush', day: '2026-08-27', location: 'Quad' }],
      }),
    );

    expect(facts.clubRush.map((r) => r.day)).toEqual(['2026-08-27', '2026-09-10']);
    const [first, second] = facts.clubRush;
    expect(first.signedUp.map((p) => p.id)).toEqual(['rush-1', 'rush-2', 'rush-4']);
    // Nora was called again and came to a study; Omar was never reached again.
    expect(first.second.map((p) => p.id)).toEqual(['rush-1']);
    expect(first.came.map((p) => p.id)).toEqual(['rush-1']);
    // Who entered the sign-ups: the name on the contact, else the team list.
    expect(first.helped).toEqual(['Kevin', 'Quinn']);
    expect(second.signedUp.map((p) => p.id)).toEqual(['rush-3']);
    expect(second.second.map((p) => p.id)).toEqual(['rush-3']);
    expect(second.came.map((p) => p.id)).toEqual(['rush-3']);
    expect(second.helped).toEqual(['Rowan']);
    // The one-off Club Rush gathering is the report's subject, not a meeting.
    expect(facts.meetings.map((m) => m.name)).toEqual(['Bible Study']);
    // The frozen page carries the same line.
    expect(sectionMarkdown('campus', facts, undefined, t)).toContain(
      '- Club Rush · 2026-08-27 · 3 signed up, 1 contacted again, 1 came to an event · table: Kevin, Quinn',
    );
  });

  it('has no Club Rush days when the term held none', () => {
    const facts = buildSectionFacts(input());
    expect(facts.clubRush).toEqual([]);
  });

  it('reads an untagged "Club Rush @ SAC" one-off as the table, and the next days\' sign-ups as its own (#2170)', () => {
    const facts = buildSectionFacts(
      input({
        contacts: [
          contact('rush-1', { name: 'Nora Vale', tags: ['Club Rush'], createdAt: '2026-09-29T16:00:00' }),
          // Entered the day after the last table, which is still its sign-up.
          contact('rush-2', { name: 'Omar Pike', tags: ['club-rush'], createdAt: '2026-10-01T09:00:00' }),
          // Too late for any table's grace window.
          contact('rush-3', { name: 'Pia Lane', tags: ['Club Rush'], createdAt: '2026-10-05T09:00:00' }),
        ],
        oneOffs: [
          { id: 'rush-sac-1', title: 'Club Rush @ SAC', day: '2026-09-29', location: 'SAC' },
          { id: 'rush-sac-2', title: '[Campus] Club Rush @ SAC', day: '2026-09-30', location: 'SAC' },
        ],
      }),
    );

    expect(facts.clubRush.map((r) => r.day)).toEqual(['2026-09-29', '2026-09-30']);
    expect(facts.clubRush[0].signedUp.map((p) => p.id)).toEqual(['rush-1']);
    // Oct 1 is nearest to the Sep 30 table.
    expect(facts.clubRush[1].signedUp.map((p) => p.id)).toEqual(['rush-2']);
    // The tag is the record of how they met, so the gospel funnel is not empty.
    expect(facts.gospel.met.map((p) => p.id)).toEqual(['rush-1', 'rush-2', 'rush-3']);
  });

  it('counts a BFA-tagged contact as met on the gospel with no how-we-met value (#2170)', () => {
    const facts = buildSectionFacts(
      input({
        contacts: [contact('bfa-1', { name: 'Ada Reed', tags: ['BFA'], createdAt: '2026-09-20T12:00:00' })],
      }),
    );
    expect(facts.gospel.met.map((p) => p.id)).toEqual(['bfa-1']);
  });

  it('counts the table sign-up as the first contact, so one follow-up is a second contact (#2186)', () => {
    const facts = buildSectionFacts(
      input({
        contacts: [
          // Signed up at the table on the day, then reached once afterwards.
          contact('rush-1', { name: 'Nora Vale', tags: ['Club Rush'], createdAt: '2026-09-29T16:00:00' }),
          // Signed up, never reached again: no second contact anywhere.
          contact('rush-2', { name: 'Omar Pike', tags: ['Club Rush'], createdAt: '2026-09-29T17:00:00' }),
        ],
        interactions: [touch('rush-1', '2026-10-02', 'u-ft')],
        oneOffs: [{ id: 'rush-sac', title: 'Club Rush @ SAC', day: '2026-09-29', location: 'SAC' }],
      }),
    );

    expect(facts.clubRush[0].second.map((p) => p.id)).toEqual(['rush-1']);
    // The same person is a second contact in the funnel, and the sign-up alone
    // is not one: the two Campus numbers now agree.
    expect(facts.gospel.second.map((p) => p.id)).toEqual(['rush-1']);
  });

  it('writes the campus numbers, gaps and gospel funnel on the frozen page', () => {
    const facts = buildSectionFacts(
      input({
        rhythms: [rhythm('r-sing', 'Singing'), rhythm('r-college', 'College meeting (Fullerton)')],
        contacts: [contact('stu-a', { name: 'Avery Stone', metVia: 'Outreach' })],
        gatherings: [meeting('g1', 'Singing', '2026-09-01', ['stu-a'], { rhythmId: 'r-sing' })],
        interactions: [touch('stu-a', '2026-09-02', 'u-ft')],
      }),
    );
    const md = sectionMarkdown('campus', facts, undefined, t);
    expect(md).toContain('- Singing: held 1 times · 1 a meeting · 1 new, 0 came back · 0 regulars');
    expect(md).toContain('- College meeting (Fullerton): no attendance taken this semester.');
    expect(md).not.toContain('Student coordination');
    expect(md).toContain('- Gospel follow-through: 1 met · 0 had a second contact · 1 came to an event · 0 became regular');
  });
});

describe('one-off calendar events (#2141)', () => {
  it("puts a one-off in the section its title tag names, and anything else in Miscellaneous", () => {
    expect(oneOffSection('[Campus] Club Rush')).toBe('campus');
    expect(oneOffSection('[Church life] Fall retreat')).toBe('churchLife');
    expect(oneOffSection('[church] Baptism')).toBe('churchLife');
    expect(oneOffSection('[Community] Saints dinner')).toBe('community');
    expect(oneOffSection('[Community saints] Visitation')).toBe('community');
    expect(oneOffSection('Newsletter')).toBe('misc');
    expect(oneOffSection('[Unknown] Something')).toBe('misc');
  });

  it('infers the campus section from a known title when the event is untagged, and keeps a tag as the override (#2172)', () => {
    expect(oneOffSection('Club Rush @ SAC')).toBe('campus');
    expect(oneOffSection('BFA table')).toBe('campus');
    expect(oneOffSection('College Conference')).toBe('campus');
    expect(oneOffSection('[Community] College Conference')).toBe('community');
    expect(oneOffSection('Newsletter')).toBe('misc');
  });

  it('files tabling and a standalone gospel title under Campus, but not Gospel inside another title', () => {
    expect(oneOffSection('Welcome Week Tabling')).toBe('campus');
    expect(oneOffSection('Gospel')).toBe('campus');
    expect(oneOffSection('Church Gospel')).toBe('campus');
    expect(oneOffSection('[Church life] Gospel')).toBe('churchLife');
    expect(oneOffSection('Gospel choir rehearsal')).toBe('misc');
  });

  it("keeps this term's one-offs only, in day order, each in its section and without its tag", () => {
    const facts = buildSectionFacts(
      input({
        oneOffs: [
          { id: 'retreat', title: '[Church life] Fall retreat', day: '2026-10-02', location: 'Big Bear' },
          { id: 'rush', title: '[Campus] Club Rush', day: '2026-09-14', location: 'Quad' },
          { id: 'letter', title: 'Newsletter', day: '2026-09-21' },
          { id: 'spring', title: '[Campus] Spring thing', day: '2026-02-10' },
        ],
      }),
    );
    expect(facts.oneOffs.map((ev) => [ev.id, ev.section, ev.title])).toEqual([
      ['rush', 'campus', 'Club Rush'],
      ['letter', 'misc', 'Newsletter'],
      ['retreat', 'churchLife', 'Fall retreat'],
    ]);
  });

  it("writes a section's one-offs above its notes, so a frozen page keeps them", () => {
    const facts = buildSectionFacts(
      input({
        oneOffs: [
          { id: 'rush', title: '[Campus] Club Rush', day: '2026-09-14', location: 'Quad' },
          { id: 'letter', title: 'Newsletter', day: '2026-09-21' },
        ],
      }),
    );
    expect(sectionMarkdown('misc', facts, 'Spring break trip', t)).toEqual([
      '## Miscellaneous',
      '',
      '- Newsletter · 2026-09-21',
      '',
      'Spring break trip',
      '',
    ]);
    expect(sectionMarkdown('campus', facts, undefined, t)).toContain('- Club Rush · 2026-09-14 · Quad');
  });
});

describe('the Board page', () => {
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
      oneOffs: [{ id: 'rush', title: '[Campus] Club Rush', day: '2026-09-14', location: 'Quad' }],
      openTodos: [{ id: 't1', title: 'Book the room', dueDate: '2026-09-20', createdById: 'u-ft' }],
    }),
  );

  it('writes a section\'s numbers, then its notes', () => {
    expect(sectionMarkdown('coordination', facts, undefined, t)).toEqual([
      '## Coordination',
      '',
      '- Club Rush · 2026-09-14 · Campus · Quad',
      '- To-do: Book the room · Due 2026-09-20',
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
    // The notes' own sub-sections nest under the section's heading.
    expect(sectionMarkdown('misc', facts, 'Lead\n\n## Trip\n\n### Day 1\n\n```\n## code\n```', t)).toEqual([
      '## Miscellaneous',
      '',
      'Lead\n\n### Trip\n\n#### Day 1\n\n```\n## code\n```',
      '',
    ]);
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

describe('the Church life section (#2147)', () => {
  it("counts each listed student's Fridays in their small group, and leaves the service out", () => {
    const facts = buildSectionFacts(
      input({
        gatherings: [
          meeting('g1', 'Friday Small Group A', '2026-09-04', ['stu-a', 'stu-b']),
          meeting('g2', 'Friday Small Group A', '2026-09-11', ['stu-a']),
          meeting('g3', "Lord's Day Service", '2026-09-06', ['stu-a', 'stu-b']),
          meeting('g4', 'Prayer Meeting', '2026-09-09', ['stu-b']),
        ],
      }),
    );
    expect(facts.smallGroups.map((row) => row.name)).toEqual(['Friday Small Group A']);
    expect(facts.smallGroups[0].meetings).toHaveLength(2);
    expect(facts.smallGroups[0].students).toEqual([
      { id: 'stu-a', name: 'Avery Stone', came: 2, of: 2 },
      { id: 'stu-b', name: 'Blake Fern', came: 1, of: 2 },
    ]);
    expect(facts.smallGroupCame).toEqual([
      { id: 'stu-a', name: 'Avery Stone' },
      { id: 'stu-b', name: 'Blake Fern' },
    ]);
    expect(facts.studentsInNoGroup).toEqual([]);
  });

  it('reads a household-named Rhythm as a small group when it is marked one (#2173)', () => {
    const facts = buildSectionFacts(
      input({
        rhythms: [rhythm('r-house', 'The Okafors', { kind: 'smallGroup' })],
        gatherings: [
          meeting('g1', 'The Okafors', '2026-09-04', ['stu-a', 'stu-b'], { rhythmId: 'r-house' }),
          meeting('g2', 'The Okafors', '2026-09-11', ['stu-a'], { rhythmId: 'r-house' }),
        ],
      }),
    );
    expect(facts.smallGroups.map((row) => row.name)).toEqual(['The Okafors']);
    expect(facts.smallGroups[0].meetings).toHaveLength(2);
    expect(facts.smallGroups[0].students).toEqual([
      { id: 'stu-a', name: 'Avery Stone', came: 2, of: 2 },
      { id: 'stu-b', name: 'Blake Fern', came: 1, of: 2 },
    ]);
    expect(facts.smallGroupCame).toEqual([
      { id: 'stu-a', name: 'Avery Stone' },
      { id: 'stu-b', name: 'Blake Fern' },
    ]);
    expect(facts.studentsInNoGroup).toEqual([]);
  });

  it('keeps an unmarked household-named meeting out of the small groups (#2173)', () => {
    const facts = buildSectionFacts(
      input({
        rhythms: [rhythm('r-house', 'The Okafors')],
        gatherings: [meeting('g1', 'The Okafors', '2026-09-04', ['stu-a'], { rhythmId: 'r-house' })],
      }),
    );
    expect(facts.smallGroups).toEqual([]);
    expect(facts.studentsInNoGroup.map((p) => p.id)).toEqual(['stu-a', 'stu-b']);
  });

  it('lists the students on the term list who are in no small group', () => {
    const facts = buildSectionFacts(
      input({
        contacts: [
          contact('stu-a', { name: 'Avery Stone', isStudent: true, inChurchLife: true }),
          contact('stu-b', { name: 'Blake Fern', isStudent: true }),
          contact('stu-c', { name: 'Cleo Vane', isStudent: true }),
          contact('friend-d', { name: 'Drew Pike', isStudent: false }),
        ],
        studentIds: new Set(['stu-a', 'stu-b', 'stu-c']),
        gatherings: [meeting('g1', 'Friday Small Group A', '2026-09-04', ['stu-b', 'friend-d'])],
      }),
    );
    expect(facts.studentsInNoGroup).toEqual([
      { id: 'stu-a', name: 'Avery Stone' },
      { id: 'stu-c', name: 'Cleo Vane' },
    ]);
  });

  it('lists the listed students whose kind was stamped in the church life this term', () => {
    const facts = buildSectionFacts(
      input({
        contacts: [
          contact('stu-a', { name: 'Avery Stone', isStudent: true, inChurchLife: true, kindSetAt: '2026-05-01T09:00:00.000Z' }),
          contact('stu-b', { name: 'Blake Fern', isStudent: true, inChurchLife: true, kindSetAt: '2026-09-20T09:00:00.000Z' }),
          contact('stu-c', { name: 'Cleo Vane', isStudent: true, inChurchLife: false, kindSetAt: '2026-09-21T09:00:00.000Z' }),
        ],
        studentIds: new Set(['stu-a', 'stu-b', 'stu-c']),
      }),
    );
    expect(facts.churchLifeJoins).toEqual([{ id: 'stu-b', name: 'Blake Fern' }]);
  });

  it('falls back to the entry day when a person was entered in the church life without a stamp', () => {
    const facts = buildSectionFacts(
      input({
        contacts: [
          contact('stu-b', {
            name: 'Blake Fern',
            isStudent: true,
            inChurchLife: true,
            createdAt: '2026-09-20T09:00:00.000Z',
          }),
        ],
        studentIds: new Set(['stu-b']),
      }),
    );
    expect(facts.churchLifeJoins).toEqual([{ id: 'stu-b', name: 'Blake Fern' }]);
  });

  it('writes the groups, the students in none and the newcomers into the Board page', () => {
    const facts = buildSectionFacts(
      input({
        contacts: [
          contact('stu-a', { name: 'Avery Stone', isStudent: true, inChurchLife: true, kindSetAt: '2026-09-20T09:00:00.000Z' }),
          contact('stu-b', { name: 'Blake Fern', isStudent: true }),
        ],
        studentIds: new Set(['stu-a', 'stu-b']),
        gatherings: [meeting('g1', 'Friday Small Group A', '2026-09-04', ['stu-a'])],
      }),
    );
    expect(sectionMarkdown('churchLife', facts, undefined, t)).toEqual([
      '## Church life',
      '',
      '- 1 came to a small group at least once',
      '- Friday Small Group A: 1 Fridays · 1 students',
      '  - Avery Stone: 1 of 1',
      '- 1 students on the list in no small group',
      '- 1 joined the church life this semester',
      '- Students in the church life: Avery Stone',
      '',
    ]);
  });
});

describe('the Community saints section (#2149)', () => {
  const prayer = (id: string, contactId: string, date: string, over: Partial<PrayerRecord> = {}): PrayerRecord =>
    ({
      id,
      contactId,
      date,
      burden: `burden ${id}`,
      status: 'pending',
      updatedAt: date,
      ...over,
    }) as PrayerRecord;

  const visit = (contactId: string, day: string, userId: string, id: string, groupId?: string): Interaction =>
    ({ ...touch(contactId, day, userId, 'visit'), id, ...(groupId ? { groupId } : {}) }) as Interaction;

  it("folds this term's visits to local saints into one row per moment, with who went", () => {
    const facts = buildSectionFacts(
      input({
        interactions: [
          visit('saint-c', '2026-09-12', 'u-ft', 'v1', 'g-v1'),
          // One household visit: a student and a local saint, one moment.
          visit('saint-c', '2026-10-03', 'u-tr1', 'v2', 'g-v2'),
          visit('stu-a', '2026-10-03', 'u-tr1', 'v3', 'g-v2'),
          // Someone outside the church life, and a visit from last term.
          visit('friend-d', '2026-09-20', 'u-ft', 'v4'),
          visit('saint-c', '2026-06-01', 'u-ft', 'v5'),
        ],
      }),
    );
    expect(facts.communityVisits).toEqual([
      { id: 'g-v2', day: '2026-10-03', people: [{ id: 'saint-c', name: 'Casey Hollow' }], by: 'Rowan' },
      { id: 'g-v1', day: '2026-09-12', people: [{ id: 'saint-c', name: 'Casey Hollow' }], by: 'Morgan' },
    ]);
  });

  it('lists the local saints with no visit this term, and never a student or a contact', () => {
    const facts = buildSectionFacts(
      input({
        contacts: [
          contact('stu-a', { name: 'Avery Stone', isStudent: true, inChurchLife: true }),
          contact('saint-c', { name: 'Casey Hollow', isStudent: false, inChurchLife: true }),
          contact('saint-e', { name: 'Eden Cross', isStudent: false, inChurchLife: true }),
          contact('friend-d', { name: 'Drew Pike', isStudent: false }),
        ],
        interactions: [visit('saint-c', '2026-09-12', 'u-ft', 'v1', 'g-v1')],
      }),
    );
    expect(facts.saintsNotVisited).toEqual([{ id: 'saint-e', name: 'Eden Cross' }]);
  });

  it("brings this term's prayer burdens and answers for local saints, and nobody else's", () => {
    const facts = buildSectionFacts(
      input({
        contacts: [
          contact('stu-a', { name: 'Avery Stone', isStudent: true, inChurchLife: true }),
          contact('saint-c', { name: 'Casey Hollow', isStudent: false, inChurchLife: true }),
          contact('saint-e', { name: 'Eden Cross', isStudent: false, inChurchLife: true }),
          contact('friend-d', { name: 'Drew Pike', isStudent: false }),
        ],
        prayers: [
          prayer('p1', 'saint-c', '2026-09-20', {
            status: 'answered',
            answeredAt: '2026-10-15T09:00:00.000Z',
            answer: 'Healed',
          }),
          prayer('p2', 'saint-e', '2026-10-01'),
          // A student, someone outside the church life, and two old burdens:
          // one answered this term, one still unanswered.
          prayer('p3', 'stu-a', '2026-09-21'),
          prayer('p4', 'friend-d', '2026-09-21'),
          prayer('p5', 'saint-c', '2026-03-01', {
            burden: 'Old burden',
            status: 'answered',
            answeredAt: '2026-09-30T09:00:00.000Z',
            answer: 'Provided',
          }),
          prayer('p6', 'saint-c', '2026-03-01', { burden: 'Old unanswered' }),
        ],
      }),
    );
    expect(facts.communityPrayers).toEqual([
      {
        id: 'p2',
        contactId: 'saint-e',
        name: 'Eden Cross',
        burden: 'burden p2',
        day: '2026-10-01',
        raisedThisTerm: true,
        answeredOn: null,
        answeredThisTerm: false,
        answer: '',
      },
      {
        id: 'p1',
        contactId: 'saint-c',
        name: 'Casey Hollow',
        burden: 'burden p1',
        day: '2026-09-20',
        raisedThisTerm: true,
        answeredOn: '2026-10-15',
        answeredThisTerm: true,
        answer: 'Healed',
      },
      {
        id: 'p5',
        contactId: 'saint-c',
        name: 'Casey Hollow',
        burden: 'Old burden',
        day: '2026-03-01',
        raisedThisTerm: false,
        answeredOn: '2026-09-30',
        answeredThisTerm: true,
        answer: 'Provided',
      },
    ]);
  });

  it('writes the visits, the saints not visited and the prayers into the Board page', () => {
    const facts = buildSectionFacts(
      input({
        contacts: [
          contact('saint-c', { name: 'Casey Hollow', isStudent: false, inChurchLife: true }),
          contact('saint-e', { name: 'Eden Cross', isStudent: false, inChurchLife: true }),
        ],
        interactions: [visit('saint-c', '2026-09-12', 'u-ft', 'v1', 'g-v1')],
        prayers: [
          prayer('p1', 'saint-c', '2026-09-20', {
            burden: 'Recover',
            status: 'answered',
            answeredAt: '2026-10-15T09:00:00.000Z',
            answer: 'Healed',
          }),
        ],
      }),
    );
    expect(sectionMarkdown('community', facts, undefined, t)).toEqual([
      '## Community saints',
      '',
      '- 1 visits to 1 saints this semester',
      '- by Morgan',
      '- 1 saints not visited this semester',
      '- Casey Hollow: 1 contacts (by Morgan)',
      '- 1 prayer burdens for 1 saints this semester',
      '- 1 answered this semester',
      '- Casey Hollow: Recover (answered 2026-10-15)',
      '  - Healed',
      '',
    ]);
  });
});

describe('buildInsights', () => {
  const render = (i: Insight) =>
    Object.entries(i.values).reduce((out, [key, value]) => out.split(`{${key}}`).join(String(value)), t(i.key));
  const days = (id: string, list: string[], userId = 'u-ft') => list.map((day) => touch(id, day, userId));
  const campus = (over: Partial<SectionInput> = {}) => buildSectionFacts(input({ term: 'Fall 2026', ...over }));
  const spring = (over: Partial<SectionInput> = {}) => buildSectionFacts(input({ window: SPRING, term: 'Spring 2026', ...over }));

  it('compares a meeting with the term before, by its average', () => {
    const last = spring({ gatherings: [meeting('g-s1', 'Bible Study', '2026-02-03', ['stu-a', 'stu-b', 'saint-c'])] });
    const facts = campus({
      gatherings: [
        meeting('g-f1', 'Bible Study', '2026-09-01', ['stu-a', 'stu-b', 'saint-c', 'friend-d']),
        meeting('g-f2', 'Bible Study', '2026-09-08', ['stu-a', 'stu-b', 'saint-c', 'friend-d', 'e1', 'e2', 'e3', 'e4']),
      ],
    });
    const change = buildInsights(facts, last).find((i) => i.kind === 'change')!;
    expect(change.section).toBe('campus');
    expect(change.key).toBe('semester_review.insight_change_up');
    expect(change.values).toEqual({ name: 'Bible Study', avg: 6, last: 3, term: 'Spring 2026' });
    expect(render(change)).toBe('Bible Study averaged 6 a meeting, up from 3 in Spring 2026.');
    // The panel behind the insight shows this term's meetings, so the evidence
    // carries only the ids it can show: last term's ids would link to no row (#2174).
    expect(change.evidence).toEqual(['g-f1', 'g-f2']);
    expect(change.evidence).not.toContain('g-s1');
    expect(change.size).toBe(3);
  });

  it('never treats a meeting with no attendance taken as zero', () => {
    const last = spring({ gatherings: [{ ...meeting('g-s1', 'Bible Study', '2026-02-03', []), attendance: undefined }] });
    const facts = campus({ gatherings: [meeting('g-f1', 'Bible Study', '2026-09-01', ['stu-a'])] });
    expect(buildInsights(facts, last).some((i) => i.kind === 'change')).toBe(false);
    expect(buildInsights(facts, null).some((i) => i.kind === 'change')).toBe(false);
  });

  it('reads an in-term trend from the two halves of the term', () => {
    const eight = ['stu-a', 'stu-b', 'saint-c', 'friend-d', 'e1', 'e2', 'e3', 'e4'];
    const facts = campus({
      gatherings: [
        meeting('g1', 'Bible Study', '2026-09-01', eight),
        meeting('g2', 'Bible Study', '2026-09-08', eight),
        meeting('g3', 'Bible Study', '2026-11-02', ['stu-a', 'stu-b']),
        meeting('g4', 'Bible Study', '2026-11-09', ['stu-a', 'stu-b']),
      ],
    });
    const trend = buildInsights(facts, null).find((i) => i.kind === 'trend')!;
    expect(trend.key).toBe('semester_review.insight_trend_down');
    expect(trend.values).toEqual({ name: 'Bible Study', first: 8, second: 2 });
    expect(trend.size).toBe(6);
  });

  it('wants a meeting or more in each half before calling a trend', () => {
    const facts = campus({
      gatherings: [
        meeting('g1', 'Bible Study', '2026-09-01', ['stu-a', 'stu-b']),
        meeting('g2', 'Bible Study', '2026-11-02', ['stu-a']),
      ],
    });
    expect(buildInsights(facts, null).some((i) => i.kind === 'trend')).toBe(false);
  });

  it('reads the drop-off on the gospel funnel, ignores everyone else, and names the step that lost the most (#2171, #2185)', () => {
    const gospel = ['g-a', 'g-b', 'g-c', 'g-d'].map((id) => contact(id, { name: id, metVia: 'Outreach' }));
    const facts = buildSectionFacts(
      input({
        contacts: [...gospel, ...input().contacts],
        gatherings: [
          meeting('g1', 'Bible Study', '2026-09-01', ['g-a', 'g-b']),
          meeting('g2', 'Bible Study', '2026-09-08', ['g-a']),
        ],
        interactions: [
          ...days('g-a', ['2026-09-01', '2026-09-08', '2026-09-15']),
          ...days('g-b', ['2026-09-01', '2026-09-08']),
          ...days('g-c', ['2026-09-01']),
          ...days('g-d', ['2026-09-01']),
          // Reached this term, but never on the gospel: not in the funnel.
          ...days('stu-a', ['2026-09-01', '2026-09-08', '2026-09-15']),
          ...days('stu-b', ['2026-09-01', '2026-09-08']),
          ...days('saint-c', ['2026-09-01', '2026-09-08']),
          ...days('friend-d', ['2026-09-01']),
        ],
      }),
    );
    const found = allInsights(facts, null).filter((i) => i.kind === 'dropOff');
    expect(found).toHaveLength(1);
    // met 4 → second 2 → came 2 → regular 1: met → second lost 2, the most.
    expect(found[0].key).toBe('semester_review.insight_dropoff_second');
    expect(found[0].values).toEqual({ from: 4, n: 2 });
    expect(found[0].evidence).toEqual(['g-a', 'g-b']);
    // Its score is the step's loss as a share of the stage it left: 2 of 4.
    expect(found[0].size).toBe(2);
    expect(found[0].score).toBe(0.5);
  });

  it('names the met → second step when that is where the funnel lost most (#2185)', () => {
    const gospel = Array.from({ length: 20 }, (_, i) => contact(`g${i + 1}`, { name: `Person ${i + 1}`, metVia: 'Outreach' }));
    const facts = campus({
      contacts: [...gospel, ...input().contacts],
      interactions: gospel.flatMap((c, i) =>
        days(c.id, i < 6 ? ['2026-09-01', '2026-09-08'] : ['2026-09-01']),
      ),
      gatherings: [
        meeting('m1', 'Bible Study', '2026-09-01', ['g1', 'g2', 'g3', 'g4', 'g5']),
        meeting('m2', 'Bible Study', '2026-09-08', ['g1', 'g2', 'g3', 'g4']),
        meeting('m3', 'Bible Study', '2026-09-15', ['g1', 'g2', 'g3', 'g4']),
        meeting('m4', 'Bible Study', '2026-09-22', ['g1', 'g2', 'g3', 'g4']),
      ],
    });
    const found = allInsights(facts, null).filter((i) => i.kind === 'dropOff');
    expect(found).toHaveLength(1);
    // met 20 → second 6 lost 14; second → came lost 1; came → regular lost 1.
    expect(found[0].key).toBe('semester_review.insight_dropoff_second');
    expect(found[0].values).toEqual({ from: 20, n: 6 });
    expect(found[0].size).toBe(14);
    expect(found[0].score).toBe(0.7);
  });

  it('names the second → came step when that is where the funnel lost most (#2185)', () => {
    const gospel = Array.from({ length: 20 }, (_, i) => contact(`g${i + 1}`, { name: `Person ${i + 1}`, metVia: 'Outreach' }));
    const facts = campus({
      contacts: [...gospel, ...input().contacts],
      interactions: gospel.flatMap((c, i) =>
        days(c.id, i < 18 ? ['2026-09-01', '2026-09-08'] : ['2026-09-01']),
      ),
      gatherings: [
        meeting('m1', 'Bible Study', '2026-09-01', ['g1', 'g2', 'g3']),
        meeting('m2', 'Bible Study', '2026-09-08', ['g1', 'g2', 'g3']),
        meeting('m3', 'Bible Study', '2026-09-15', ['g1', 'g2', 'g3']),
        meeting('m4', 'Bible Study', '2026-09-22', ['g1', 'g2', 'g3']),
      ],
    });
    const found = allInsights(facts, null).filter((i) => i.kind === 'dropOff');
    expect(found).toHaveLength(1);
    // met → second lost 2; second 18 → came 3 lost 15; came → regular lost 0.
    expect(found[0].key).toBe('semester_review.insight_dropoff_came');
    expect(found[0].values).toEqual({ from: 18, n: 3 });
    expect(found[0].size).toBe(15);
    expect(found[0].score).toBeCloseTo(15 / 18);
  });

  it('counts a drop-off step only among the people who reached the stage before it (#2185)', () => {
    // Twelve met; ten had a second contact. Two of those ten came, and two
    // more came with no second contact logged: they are not in the ten.
    const gospel = Array.from({ length: 12 }, (_, i) => contact(`g${i + 1}`, { name: `Person ${i + 1}`, metVia: 'Outreach' }));
    const facts = campus({
      contacts: [...gospel, ...input().contacts],
      interactions: gospel.flatMap((c, i) => days(c.id, i < 10 ? ['2026-09-01', '2026-09-08'] : ['2026-09-01'])),
      gatherings: [meeting('m1', 'Bible Study', '2026-09-01', ['g1', 'g2', 'g11', 'g12'])],
    });
    // The funnel panel keeps each stage's own count.
    expect(facts.gospel.came.map((p) => p.id)).toEqual(expect.arrayContaining(['g1', 'g2', 'g11', 'g12']));
    expect(facts.gospel.came).toHaveLength(4);
    const found = allInsights(facts, null).filter((i) => i.kind === 'dropOff');
    expect(found).toHaveLength(1);
    expect(found[0].key).toBe('semester_review.insight_dropoff_came');
    expect(found[0].values).toEqual({ from: 10, n: 2 });
    expect(found[0].evidence).toEqual(['g1', 'g2']);
    expect(found[0].size).toBe(8);
    expect(found[0].score).toBe(0.8);
  });

  it('keeps the drop-off id the same whichever step is worst, so a pin survives the data moving (#2169)', () => {
    const gospel = Array.from({ length: 20 }, (_, i) => contact(`g${i + 1}`, { name: `Person ${i + 1}`, metVia: 'Outreach' }));
    const base = { contacts: [...gospel, ...input().contacts] };
    const second = campus({
      ...base,
      interactions: gospel.flatMap((c, i) => days(c.id, i < 6 ? ['2026-09-01', '2026-09-08'] : ['2026-09-01'])),
      gatherings: [meeting('m1', 'Bible Study', '2026-09-01', ['g1', 'g2', 'g3', 'g4', 'g5'])],
    });
    const came = campus({
      ...base,
      interactions: gospel.flatMap((c, i) => days(c.id, i < 18 ? ['2026-09-01', '2026-09-08'] : ['2026-09-01'])),
      gatherings: [meeting('m1', 'Bible Study', '2026-09-01', ['g1', 'g2', 'g3'])],
    });
    const idOf = (facts: typeof second) => allInsights(facts, null).find((i) => i.kind === 'dropOff')!;
    expect(idOf(second).key).toBe('semester_review.insight_dropoff_second');
    expect(idOf(came).key).toBe('semester_review.insight_dropoff_came');
    expect(idOf(second).id).toBe('dropOff:campus');
    expect(idOf(came).id).toBe('dropOff:campus');
  });

  it('lets a large funnel and a real attendance change both surface (#2171)', () => {
    const last = spring({ gatherings: [meeting('g-s1', 'Bible Study', '2026-02-03', ['stu-a', 'stu-b', 'saint-c'])] });
    const gospel = Array.from({ length: 12 }, (_, i) => contact(`g${i + 1}`, { name: `Person ${i + 1}`, metVia: 'Outreach' }));
    const facts = buildSectionFacts(
      input({
        contacts: [...gospel, ...input().contacts],
        gatherings: [
          meeting('g1', 'Bible Study', '2026-09-01', ['stu-a', 'stu-b', 'saint-c', 'friend-d', 'e1', 'e2', 'e3', 'e4', 'e5', 'e6']),
        ],
        interactions: gospel.flatMap((c, i) => days(c.id, i < 2 ? ['2026-09-01', '2026-09-08'] : ['2026-09-01'])),
      }),
    );
    const all = allInsights(facts, last);
    const campusCards = buildInsights(facts, last).filter((i) => i.section === 'campus');
    // A funnel that lost 10 of 12 must not crowd the attendance change out.
    expect(campusCards.map((i) => i.kind)).toEqual(expect.arrayContaining(['change', 'dropOff']));
    expect(all.filter((i) => i.kind === 'dropOff')).toHaveLength(1);
    // The change (6 a meeting against 3, +100%) outranks the funnel's loss.
    const change = all.find((i) => i.kind === 'change')!;
    const dropOff = all.find((i) => i.kind === 'dropOff')!;
    expect(change.score).toBeGreaterThan(dropOff.score);
    expect(all.indexOf(change)).toBeLessThan(all.indexOf(dropOff));
  });

  it('says nothing about effort when the schedule did not change (#2171)', () => {
    const last = spring({
      gatherings: [
        meeting('g-s1', 'Bible Study', '2026-02-03', ['stu-a']),
        meeting('g-s2', 'Bible Study', '2026-02-10', ['stu-a']),
        meeting('g-s3', 'Bible Study', '2026-02-17', ['stu-a']),
      ],
    });
    const facts = campus({
      gatherings: [
        meeting('g1', 'Bible Study', '2026-09-01', ['stu-a']),
        meeting('g2', 'Bible Study', '2026-09-08', ['stu-a']),
        meeting('g3', 'Bible Study', '2026-09-15', ['stu-a']),
      ],
    });
    expect(allInsights(facts, last).some((i) => i.kind === 'effort')).toBe(false);
  });

  it('sets the times a meeting was held against the new people who came back', () => {
    const last = spring({ gatherings: [meeting('g-s1', 'Bible Study', '2026-02-03', ['stu-a'])] });
    const facts = campus({
      gatherings: [
        meeting('g1', 'Bible Study', '2026-09-01', ['stu-a', 'stu-b']),
        meeting('g2', 'Bible Study', '2026-09-08', ['stu-a', 'stu-b']),
        meeting('g3', 'Bible Study', '2026-09-15', ['stu-a', 'stu-b']),
      ],
    });
    const effort = buildInsights(facts, last).find((i) => i.kind === 'effort')!;
    expect(effort.key).toBe('semester_review.insight_effort_some');
    expect(effort.values).toEqual({ name: 'Bible Study', n: 3, people: 1 });
  });

  it('says so when a meeting met again and again and nobody new came back', () => {
    const last = spring({ gatherings: [meeting('g-s1', 'Bible Study', '2026-02-03', ['stu-a'])] });
    const facts = campus({
      gatherings: [
        meeting('g1', 'Bible Study', '2026-09-01', ['stu-a']),
        meeting('g2', 'Bible Study', '2026-09-08', ['stu-a']),
        meeting('g3', 'Bible Study', '2026-09-15', ['stu-a']),
      ],
    });
    const effort = buildInsights(facts, last).find((i) => i.kind === 'effort')!;
    expect(effort.key).toBe('semester_review.insight_effort_none');
    expect(render(effort)).toBe('Bible Study met 3 times; nobody new came back.');
  });

  it('gives a share only when five or more people are behind it, and counts otherwise', () => {
    const small = campus({
      trainees: [{ uid: 'u1', name: 'A' }, { uid: 'u2', name: 'B' }, { uid: 'u3', name: 'C' }],
      nameByUid: { u1: 'A', u2: 'B', u3: 'C' },
      interactions: [
        ...days('stu-a', ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-05', '2026-09-06'], 'u1'),
        ...days('stu-b', ['2026-09-01', '2026-09-02', '2026-09-03'], 'u2'),
        ...days('saint-c', ['2026-09-01'], 'u3'),
      ],
    });
    const counted = buildInsights(small, null).find((i) => i.kind === 'concentration')!;
    expect(counted.key).toBe('semester_review.insight_concentration_trainees_count');
    expect(counted.values).toEqual({ n: 6, total: 10 });
    expect(render(counted)).not.toContain('%');

    const big = campus({
      trainees: ['u1', 'u2', 'u3', 'u4', 'u5'].map((uid) => ({ uid, name: uid.toUpperCase() })),
      nameByUid: { u1: 'U1', u2: 'U2', u3: 'U3', u4: 'U4', u5: 'U5' },
      interactions: [
        ...days('stu-a', ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-05', '2026-09-06', '2026-09-07', '2026-09-08'], 'u1'),
        ...days('stu-b', ['2026-09-01'], 'u2'),
        ...days('saint-c', ['2026-09-01'], 'u3'),
        ...days('friend-d', ['2026-09-01'], 'u4'),
        ...days('e1', ['2026-09-01'], 'u5'),
      ],
    });
    const shared = buildInsights(big, null).find((i) => i.kind === 'concentration')!;
    expect(shared.key).toBe('semester_review.insight_concentration_trainees');
    expect(shared.values).toEqual({ pct: 67, total: 12 });
  });

  it('names the regulars who went quiet after midterms', () => {
    const facts = campus({
      interactions: [
        ...days('stu-a', ['2026-09-01', '2026-09-08', '2026-09-15']),
        ...days('stu-b', ['2026-09-01', '2026-09-08', '2026-09-15', '2026-11-02']),
      ],
    });
    const quiet = buildInsights(facts, null).find((i) => i.kind === 'quiet')!;
    expect(quiet.section).toBe('students');
    expect(quiet.values).toEqual({ n: 1 });
    expect(quiet.evidence).toEqual(['stu-a']);
  });

  it('checks last term\'s burden against this term\'s activity, for students and YP', () => {
    const last = spring({
      burdens: [
        { id: 'stu-a', name: 'Avery Stone', section: 'students', burden: 'Invite to Bible study' },
        { id: 'friend-d', name: 'Drew Pike', section: 'yp', burden: 'Read John' },
      ],
    });
    const facts = campus({ gatherings: [meeting('g1', 'Bible Study', '2026-09-01', ['stu-b'])] });
    const burdens = buildInsights(facts, last).filter((i) => i.kind === 'burden');
    expect(burdens.map((i) => [i.section, i.values])).toEqual([
      ['students', { burden: 'Invite to Bible study', n: 0 }],
      ['yp', { burden: 'Read John', n: 0 }],
    ]);
    expect(burdens.flatMap((i) => i.evidence)).toEqual(['stu-a', 'friend-d']);
  });

  it('ranks by the normalised score, keeps at most three a section, and leaves the top three first', () => {
    const last = spring({ gatherings: [meeting('g-s1', 'Bible Study', '2026-02-03', ['stu-a', 'stu-b', 'saint-c'])] });
    const eight = ['stu-a', 'stu-b', 'saint-c', 'friend-d', 'e1', 'e2', 'e3', 'e4'];
    const facts = campus({
      gatherings: [
        meeting('g1', 'Bible Study', '2026-09-01', eight),
        meeting('g2', 'Bible Study', '2026-09-08', eight),
        meeting('g3', 'Bible Study', '2026-11-02', ['stu-a']),
        meeting('g4', 'Bible Study', '2026-11-09', ['stu-a']),
      ],
      interactions: [
        ...days('friend-d', ['2026-09-01']),
        ...days('saint-c', ['2026-09-01', '2026-09-08']),
        ...days('stu-b', ['2026-09-02']),
      ],
    });
    const all = buildInsights(facts, last);
    const scores = all.map((i) => i.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    const inCampus = all.filter((i) => i.section === 'campus');
    expect(inCampus).toHaveLength(3);
    const counts = new Map<string, number>();
    for (const i of all) counts.set(i.section, (counts.get(i.section) ?? 0) + 1);
    expect([...counts.values()].every((n) => n <= 3)).toBe(true);
  });

  it('breaks a score tie by size, the bigger change first (#2184)', () => {
    // Both meetings doubled, so both score 1. The old tie-break by id put
    // "Bible Study" first; the bigger movement is Singing's.
    const last = spring({
      gatherings: [
        meeting('g-s1', 'Bible Study', '2026-02-03', ['stu-a']),
        meeting('g-s2', 'Singing', '2026-02-04', ['stu-a', 'stu-b']),
      ],
    });
    const facts = campus({
      gatherings: [
        meeting('g1', 'Bible Study', '2026-09-01', ['stu-a', 'stu-b']),
        meeting('g2', 'Singing', '2026-09-02', ['stu-a', 'stu-b', 'saint-c', 'friend-d']),
      ],
    });
    const changes = allInsights(facts, last).filter((i) => i.kind === 'change');
    expect(changes.map((i) => [i.id, i.score, i.size])).toEqual([
      ['change:campus:Singing', 1, 2],
      ['change:campus:Bible Study', 1, 1],
    ]);
  });

  it('leads the page with one insight a section, and never a burden (#2184)', () => {
    const gospel = ['g-a', 'g-b', 'g-c', 'g-d'].map((id) => contact(id, { name: id, metVia: 'Outreach' }));
    const last = spring({
      burdens: [
        { id: 'stu-a', name: 'Avery Stone', section: 'students', burden: 'Invite to Bible study' },
        { id: 'stu-b', name: 'Blake Fern', section: 'students', burden: 'Read John' },
        { id: 'friend-d', name: 'Drew Pike', section: 'yp', burden: 'Come to YP' },
      ],
      gatherings: [meeting('g-s1', 'Bible Study', '2026-02-03', ['stu-a'])],
    });
    const facts = campus({
      contacts: [
        ...gospel,
        contact('stu-a', { name: 'Avery Stone', isStudent: true }),
        contact('stu-b', { name: 'Blake Fern', isStudent: true }),
        contact('friend-d', { name: 'Drew Pike', isStudent: false }),
        contact('quiet-e', { name: 'Quiet E', isStudent: true }),
        contact('loud-e', { name: 'Loud E', isStudent: true }),
      ],
      // The 2× Bible-study change, the gospel funnel, and a student gone quiet.
      gatherings: [meeting('g-f1', 'Bible Study', '2026-09-01', ['quiet-e', 'loud-e'])],
      interactions: [
        ...days('quiet-e', ['2026-09-01', '2026-09-08', '2026-09-15']),
        ...days('loud-e', ['2026-11-02']),
        ...days('g-a', ['2026-09-01', '2026-09-08']),
        ...days('g-b', ['2026-09-01']),
        ...days('g-c', ['2026-09-01']),
        ...days('g-d', ['2026-09-01']),
      ],
    });
    // Three never-reached burdens all score a constant 1, so ranking alone
    // would hand the lead to them.
    expect(allInsights(facts, last).filter((i) => i.kind === 'burden')).toHaveLength(3);
    const top = overallTopInsights(allInsights(facts, last));
    expect(top.some((i) => i.kind === 'burden')).toBe(false);
    expect(top.map((i) => i.section)).toEqual(['campus', 'students']);
    expect(new Set(top.map((i) => i.section)).size).toBe(top.length);
  });
});

describe('a pin outlives its place in the top three (#2169)', () => {
  // Four campus meetings whose averages this term beat the spring by 4, 3, 2
  // and 1, so the ranking is unambiguous and the section caps at three.
  const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);
  const last = buildSectionFacts(
    input({
      window: SPRING,
      term: 'Spring 2026',
      gatherings: [
        meeting('s1', 'Bible Study', '2026-02-03', ids('s', 8)),
        meeting('s2', 'Singing', '2026-02-04', ids('s', 8)),
        meeting('s3', 'Gospel', '2026-02-05', ids('s', 8)),
        meeting('s4', 'College Meeting', '2026-02-06', ids('s', 8)),
      ],
    }),
  );
  const facts = buildSectionFacts(
    input({
      term: 'Fall 2026',
      gatherings: [
        meeting('f1', 'Bible Study', '2026-09-01', ids('f', 12)),
        meeting('f2', 'Singing', '2026-09-02', ids('f', 11)),
        meeting('f3', 'Gospel', '2026-09-03', ids('f', 10)),
        meeting('f4', 'College Meeting', '2026-09-04', ids('f', 9)),
      ],
    }),
  );
  const pinned = 'change:campus:College Meeting';
  const sentence = 'College Meeting averaged 9 a meeting, up from 8 in Spring 2026.';

  it('keeps the sentence of a pin that ranks fourth in its section', () => {
    expect(allInsights(facts, last).map((i) => i.id)).toContain(pinned);
    expect(buildInsights(facts, last).map((i) => i.id)).not.toContain(pinned);
    expect(pinnedSentences([pinned], allInsights(facts, last), t)).toEqual([sentence]);
  });

  it('writes that pin into the frozen Board page', () => {
    const review = buildSemesterReview({
      term: { season: 'fall', year: 2026 },
      asOf: '2026-12-07',
      contacts: [contact('stu-a', { name: 'Avery Stone', isStudent: true, tags: ['Fall 2026'], carers: ['u-ft'] })],
      interactions: [touch('stu-a', '2026-09-02', 'u-ft')],
      gatherings: [],
      rhythms: [],
      stages: [{ id: 's1', label: 'Regular', color: 'bg-board-slate', order: 0 }],
      nameByUid: { 'u-ft': 'Morgan' },
      fullTimers: new Set(['u-ft']),
    } satisfies ReviewInput);
    const md = fullReviewMarkdown(review, {}, facts, {}, t, {
      campus: pinnedSentences([pinned], allInsights(facts, last), t),
    });
    expect(md).toContain(`- ${sentence}`);
  });
});

describe('the Trainees section: pairs by step, To ask and weekly checks (#2145)', () => {
  const STAGES = [
    { id: 'st1', label: 'First Contact', color: '', order: 0 },
    { id: 'st2', label: 'Second Contact', color: '', order: 1 },
    { id: 'st3', label: 'Regular', color: '', order: 2 },
  ] as Stage[];
  const PAIRINGS = [{ id: 'p1', members: ['u-tr1', 'u-tr2'], startDate: '2026-08-01' }];
  const founded = (id: string, name: string, stage: string, createdAt: string, founders = ['u-tr1', 'u-tr2']) =>
    contact(id, { name, stage, createdAt, founders, createdBy: founders[0] });
  const render = (i: Insight) =>
    Object.entries(i.values).reduce((out, [key, value]) => out.split(`{${key}}`).join(String(value)), t(i.key));

  it('gives each pair the people either partner added this term, by step, from the founding set', () => {
    const facts = buildSectionFacts(
      input({
        stages: STAGES,
        pairings: PAIRINGS,
        asOf: '2026-10-01',
        contacts: [
          founded('f1', 'Fay Young', 'First Contact', '2026-09-02'),
          founded('f2', 'Gus Hall', 'Regular', '2026-09-03'),
          // Added by Rowan alone: still this pair's person.
          founded('f3', 'Abe Stone', 'First Contact', '2026-09-04', ['u-tr1']),
          // Added by someone outside the pair: not this pair's person.
          founded('f4', 'Cy Lane', 'First Contact', '2026-09-04', ['u-other']),
        ],
        interactions: [touch('f2', '2026-09-06', 'u-tr1')],
      }),
    );
    expect(facts.traineePairs).toHaveLength(1);
    const row = facts.traineePairs[0];
    expect(row.memberIds).toEqual(['u-tr1', 'u-tr2']);
    expect(row.names).toEqual(['Rowan', 'Quinn']);
    expect(row.founded).toBe(3);
    expect(row.stages.map((cell) => [cell.label, cell.people.map((p) => p.name)])).toEqual([
      ['First Contact', ['Abe Stone', 'Fay Young']],
      ['Second Contact', []],
      ['Regular', ['Gus Hall']],
    ]);
    expect(row.stallStage).toBe('First Contact');
    expect(row.contacts).toBe(1);
  });

  it('gives the pair the median days from adding a person to its first contact', () => {
    const facts = buildSectionFacts(
      input({
        stages: STAGES,
        pairings: PAIRINGS,
        asOf: '2026-10-01',
        contacts: [
          founded('f1', 'Fay Young', 'First Contact', '2026-09-01'),
          founded('f2', 'Gus Hall', 'First Contact', '2026-09-02'),
          founded('f3', 'Hal Reed', 'First Contact', '2026-09-03'),
        ],
        interactions: [
          // Two days, six days, one day: the median is two.
          touch('f1', '2026-09-03', 'u-tr1'),
          touch('f2', '2026-09-08', 'u-tr2'),
          touch('f3', '2026-09-04', 'u-tr1'),
        ],
      }),
    );
    expect(facts.traineePairs[0].followUpDays).toBe(2);
  });

  it('counts each pair\'s To ask signals from the shared Thread and log, never a notepad', () => {
    const facts = buildSectionFacts(
      input({
        stages: STAGES,
        pairings: PAIRINGS,
        asOf: '2026-10-01',
        contacts: [founded('f1', 'Fay Young', 'First Contact', '2026-09-25')],
        threads: [
          {
            id: 'm1',
            contactId: 'f1',
            from: 'u-tr1',
            fromName: 'Rowan',
            kind: 'nudge',
            body: 'Ask them about the study',
            at: '2026-09-27T10:00:00',
            parentId: null,
          },
        ],
      }),
    );
    // Added six days ago and never reached, with a follow-up ask open four
    // days: both signals are the pair's.
    expect(facts.traineePairs[0].toAsk.notReached).toBe(1);
    expect(facts.traineePairs[0].toAsk.ask).toBe(1);
    // Added six days before the review's day, read to the end of it.
    expect(facts.traineePairs[0].toAsk.oldestDays).toBe(7);
  });

  it('moves the weekly checks from Coordination onto the Trainees facts', () => {
    const facts = buildSectionFacts(
      input({
        stages: STAGES,
        pairings: PAIRINGS,
        asOf: '2026-10-01',
        contacts: [
          founded('f1', 'Fay Young', 'First Contact', '2026-09-02'),
          founded('f2', 'Gus Hall', 'First Contact', '2026-09-10'),
        ],
        interactions: [
          touch('f1', '2026-09-03', 'u-tr1'),
          touch('f1', '2026-09-04', 'u-tr2'),
        ],
      }),
    );
    expect(facts.traineeWeekly).toEqual({ contacts: 2, newPeople: 2, addedNeverFollowedUp: 1 });
  });

  it('says where a pair\'s people stall', () => {
    const facts = buildSectionFacts(
      input({
        stages: STAGES,
        pairings: PAIRINGS,
        asOf: '2026-11-20',
        contacts: [
          founded('f1', 'Fay Young', 'First Contact', '2026-09-01'),
          founded('f2', 'Gus Hall', 'First Contact', '2026-09-02'),
          founded('f3', 'Hal Reed', 'Second Contact', '2026-09-03'),
          founded('f4', 'Ivy Lane', 'Regular', '2026-09-04'),
        ],
      }),
    );
    const stall = buildInsights(facts, null).find((insight) => insight.kind === 'stall')!;
    expect(stall.values).toEqual({ pair: 'Rowan & Quinn', n: 2, m: 4, stage: 'First Contact' });
    expect(render(stall)).toBe('2 of 4 people Rowan & Quinn added are still at First Contact.');
  });

  it('gives how fast the pair followed up', () => {
    const facts = buildSectionFacts(
      input({
        stages: STAGES,
        pairings: PAIRINGS,
        asOf: '2026-10-01',
        contacts: [
          founded('f1', 'Fay Young', 'First Contact', '2026-09-01'),
          founded('f2', 'Gus Hall', 'First Contact', '2026-09-02'),
          founded('f3', 'Hal Reed', 'First Contact', '2026-09-03'),
        ],
        interactions: [
          // Two days, six days, one day: the median is two.
          touch('f1', '2026-09-03', 'u-tr1'),
          touch('f2', '2026-09-08', 'u-tr2'),
          touch('f3', '2026-09-04', 'u-tr1'),
        ],
      }),
    );
    const speed = buildInsights(facts, null).find((insight) => insight.kind === 'speed')!;
    expect(speed.values).toEqual({ pair: 'Rowan & Quinn', days: 2 });
    expect(render(speed)).toBe('Rowan & Quinn followed up on the people they added in a median of 2 days.');
  });

  it('names the people a pair founded who went quiet', () => {
    const facts = buildSectionFacts(
      input({
        stages: STAGES,
        pairings: PAIRINGS,
        asOf: '2026-11-20',
        contacts: [
          founded('f1', 'Fay Young', 'Regular', '2026-09-01'),
          founded('f2', 'Gus Hall', 'Regular', '2026-09-02'),
        ],
        interactions: [
          touch('f1', '2026-09-03', 'u-ft'),
          touch('f2', '2026-09-04', 'u-ft'),
        ],
      }),
    );
    const quiet = buildInsights(facts, null).find(
      (insight) => insight.kind === 'quiet' && insight.section === 'trainees',
    )!;
    expect(quiet.values).toEqual({ pair: 'Rowan & Quinn', n: 2 });
    expect(quiet.evidence).toEqual(['f1', 'f2']);
  });

  it('writes the pairs, their steps and the weekly checks onto the frozen page', () => {
    const facts = buildSectionFacts(
      input({
        stages: STAGES,
        pairings: PAIRINGS,
        asOf: '2026-10-01',
        contacts: [founded('f1', 'Fay Young', 'First Contact', '2026-09-02')],
        interactions: [touch('f1', '2026-09-03', 'u-tr1')],
      }),
    );
    const md = sectionMarkdown('trainees', facts, undefined, t);
    expect(md).toContain('- Rowan & Quinn: 1 people added · 1 contacts');
    expect(md).toContain('- Rowan & Quinn: First Contact 1');
    expect(md).toContain('- 1 contacts logged by Trainees');
    expect(md).toContain('- 1 new people added');
    expect(md).toContain('- 0 added and never followed up');
  });
});

describe('pinned insights on the frozen page (#2140)', () => {
  const facts = buildSectionFacts(
    input({
      rhythms: [rhythm('r-bs', 'Bible Study', { location: 'Library' })],
      gatherings: [meeting('g1', 'Bible Study', '2026-09-01', ['stu-a'], { rhythmId: 'r-bs' })],
    }),
  );
  const sentence = 'Bible Study averaged 6 a meeting, up from 3 in Spring.';

  it('writes a section\'s pinned insights beside its numbers, as plain sentences', () => {
    expect(sectionMarkdown('campus', facts, 'Singing grew', t, [sentence])).toEqual([
      '## Campus',
      '',
      '- Bible Study: held 1 times · 1 a meeting · 1 new, 0 came back · 0 regulars',
      `- ${sentence}`,
      '',
      'Singing grew',
      '',
    ]);
  });

  it('writes no pinned line for a section with nothing pinned', () => {
    expect(sectionMarkdown('campus', facts, undefined, t, [])).not.toContain(`- ${sentence}`);
  });

  it('puts each section\'s pins on the whole review\'s page', () => {
    const review = buildSemesterReview({
      term: { season: 'fall', year: 2026 },
      asOf: '2026-12-07',
      contacts: [contact('stu-a', { name: 'Avery Stone', isStudent: true, tags: ['Fall 2026'], carers: ['u-ft'] })],
      interactions: [touch('stu-a', '2026-09-02', 'u-ft')],
      gatherings: [],
      rhythms: [],
      stages: [{ id: 's1', label: 'Regular', color: 'bg-board-slate', order: 0 }],
      nameByUid: { 'u-ft': 'Morgan' },
      fullTimers: new Set(['u-ft']),
    } satisfies ReviewInput);
    const md = fullReviewMarkdown(review, {}, facts, { campus: 'Singing grew' }, t, { campus: [sentence] });
    expect(md).toContain(`- ${sentence}`);
    expect(md).toContain('Singing grew');
  });
});
