import { describe, expect, it } from 'vitest';
import {
  matchPerson,
  isReviewPage,
  normalizeName,
  parseOutlineReview,
  parsePastReview,
  pastReviewNotes,
  studentHistory,
  termFromReviewTitle,
} from '../lib/semesterReviewSources';

describe('parsePastReview', () => {
  it('reads each student under who serves them, with burdens apart from notes', () => {
    const md = [
      '# College students',
      '',
      '## Kevin',
      '',
      '**Ada L**',
      '',
      '- Attends the college',
      '- **BURDEN**: come to Bible study',
      '',
      '## Leo & Di',
      '',
      '**Ben Q.**',
      '',
      '- Graduated',
      '- **Burden**: find a home',
      '- **Burden**: regular reading',
      '',
      '**Cy**',
      '',
      '- **Burden**: ',
    ].join('\n');
    expect(parsePastReview(md)).toEqual([
      { servedBy: 'Kevin', name: 'Ada L', burdens: ['come to Bible study'], notes: ['Attends the college'] },
      { servedBy: 'Leo & Di', name: 'Ben Q.', burdens: ['find a home', 'regular reading'], notes: ['Graduated'] },
      { servedBy: 'Leo & Di', name: 'Cy', burdens: [], notes: [] },
    ]);
  });
});

describe('matchPerson', () => {
  const people = [
    { id: '1', name: 'Ada Lovelace', isStudent: true },
    { id: '2', name: 'Ada Byron', isStudent: false },
    { id: '3', name: 'Ben Quinn', isStudent: true },
    { id: '4', name: 'Benito Quinn', isStudent: true },
    { id: '5', name: 'José Álvarez', isStudent: true },
    { id: '6', name: 'Cy Moon', isStudent: true },
    { id: '7', name: 'Cy Moore', isStudent: true },
  ];

  it('matches a full name, ignoring accents and case', () => {
    expect(matchPerson('jose alvarez', people)).toBe('5');
    expect(normalizeName('  José  Álvarez ')).toBe('jose alvarez');
  });

  it('matches a first name with an initial, the student first', () => {
    expect(matchPerson('Ada L', people)).toBe('1');
    expect(matchPerson('Ben Q.', people)).toBe('3');
    expect(matchPerson('Ada', people)).toBe('1');
  });

  it('leaves a name that fits several students unmatched', () => {
    expect(matchPerson('Cy Mo', people)).toBeNull();
    expect(matchPerson('Nobody', people)).toBeNull();
  });
});


describe('termFromReviewTitle', () => {
  it('reads the short and long ways the team names a term', () => {
    expect(termFromReviewTitle('SA Team Review S26 - College Students')).toEqual({ season: 'spring', year: 2026 });
    expect(termFromReviewTitle("F25 review")).toEqual({ season: 'fall', year: 2025 });
    expect(termFromReviewTitle("Team review Fall '24")).toEqual({ season: 'fall', year: 2024 });
    expect(termFromReviewTitle('Spring 2023 students')).toEqual({ season: 'spring', year: 2023 });
  });

  it('falls back to the day the page was written', () => {
    expect(termFromReviewTitle('College students review', '2025-12-14')).toEqual({ season: 'fall', year: 2025 });
    expect(termFromReviewTitle('College students review', '2025-05-02')).toEqual({ season: 'spring', year: 2025 });
    expect(termFromReviewTitle('College students review')).toBeNull();
  });
});

describe('pastReviewNotes', () => {
  const people = [
    { id: 'ada', name: 'Ada Lovelace', isStudent: true },
    { id: 'ben', name: 'Ben Quinn', isStudent: true },
  ];
  const page = (id: string, title: string, date: string, md: string) => ({ id, title, date, md });

  it('matches each named student to a person, by term, with no button', () => {
    const notes = pastReviewNotes(
      [
        page('p1', 'Team Review S26 - College Students', '2026-05-20', '## Kevin\n\n**Ada L**\n\n- Came weekly\n- **Burden**: family\n\n**Zed**\n\n- **Burden**: unknown'),
        page('p2', 'Agenda', '2026-05-21', '# Agenda\n\n- nothing here'),
      ],
      people,
    );
    expect(Object.keys(notes)).toEqual(['spring-2026']);
    expect(notes['spring-2026'].ada).toEqual({
      burden: 'family',
      howItWent: '- Came weekly',
      pageId: 'p1',
      pageTitle: 'Team Review S26 - College Students',
    });
    expect(notes['spring-2026'].zed).toBeUndefined();
  });

  it('skips pages in the Trash', () => {
    const notes = pastReviewNotes(
      [{ ...page('p1', 'S26 review', '2026-05-20', '**Ada L**\n- **Burden**: x'), deletedAt: { seconds: 1 } }],
      people,
    );
    expect(notes).toEqual({});
  });
});

describe('studentHistory', () => {
  const terms = [
    { season: 'spring' as const, year: 2026 },
    { season: 'fall' as const, year: 2025 },
    { season: 'spring' as const, year: 2025 },
  ];

  it('shows one entry per term: the Board’s page when it has one, the app’s note otherwise', () => {
    const history = studentHistory(
      'ada',
      terms,
      { 'spring-2026': { ada: { burden: 'conference', howItWent: '' } }, 'fall-2025': { ada: { burden: ' ', howItWent: '' } } },
      {
        'spring-2026': { ada: { burden: 'old words', howItWent: '', pageId: 'p', pageTitle: 'S26' } },
        'fall-2025': { ada: { burden: 'baptized', howItWent: '- met at table', pageId: 'p2', pageTitle: 'F25 review' } },
      },
    );
    expect(history.map((h) => [h.termKey, h.source, h.burden])).toEqual([
      ['spring-2026', 'board', 'old words'],
      ['fall-2025', 'board', 'baptized'],
    ]);
    expect(history[0].pageTitle).toBe('S26');
    expect(history[1].pageTitle).toBe('F25 review');
  });

  it('falls back to the app’s note for a term with no Board page', () => {
    const history = studentHistory(
      'ada',
      [{ season: 'spring', year: 2026 }],
      { 'spring-2026': { ada: { burden: 'conference', howItWent: 'went well' } } },
      {},
    );
    expect(history).toEqual([
      { termKey: 'spring-2026', term: { season: 'spring', year: 2026 }, source: 'app', burden: 'conference', howItWent: 'went well' },
    ]);
  });
});

// The older pages are one long numbered outline: the students sit under
// "College Students", then who serves them, with the burden nested in bold.
const OUTLINE = [
  '1. **Coordination**',
  '',
  '   1. **Mondays**:',
  '      1. Prep for Bible study',
  '',
  '2. **College Students (current)**',
  '',
  '   1. **Sam**',
  '',
  '      1. **Ada L**',
  '',
  '         1. Attends the college',
  '         2. Goes to school with a friend',
  '',
  '            1. **BURDEN: learn to pray-read**',
  '',
  '      2. **Ben Q. (Freshman F25)**',
  '',
  '         1. Reads with a full-timer',
  '',
  '            1. **BURDEN:**',
  '',
  '      3. **Cal R**1. Part of ASG 2. Comes to singing',
  '',
  '         1. **BURDEN: Bible reading**',
  '',
  '3. **Lee & Kim**',
  '',
  '    1. **Dee S**',
  '',
  '       1. Studying at OCC',
  '       2. **Burden: to care for someone**',
  '          1. **co-laborer**',
  '',
  '    2. **Eve T**',
  '',
  '       1. Met at the table',
  '',
  '4. **Church life**',
  '',
  '   1. **Serving**',
  '      1. Ushering',
].join('\n');

describe('parseOutlineReview', () => {
  it('reads students nested in a numbered outline, with their burdens and notes', () => {
    const students = parseOutlineReview(OUTLINE);
    expect(students.map((s) => [s.servedBy, s.name])).toEqual([
      ['Sam', 'Ada L'],
      ['Sam', 'Ben Q.'],
      ['Sam', 'Cal R'],
      ['Lee & Kim', 'Dee S'],
      ['Lee & Kim', 'Eve T'],
    ]);
    expect(students[0]).toMatchObject({
      burdens: ['learn to pray-read'],
      notes: ['Attends the college', 'Goes to school with a friend'],
    });
    expect(students[1].burdens).toEqual([]);
    expect(students[2]).toMatchObject({ burdens: ['Bible reading'], notes: ['Part of ASG 2. Comes to singing'] });
    expect(students[3]).toMatchObject({ burdens: ['to care for someone; co-laborer'], notes: ['Studying at OCC'] });
    expect(students[4]).toMatchObject({ burdens: [], notes: ['Met at the table'] });
  });

  it('finds no students on a page with no burdens', () => {
    expect(parseOutlineReview('1. **Coordination**\n   1. **Mondays**\n      1. Prep')).toEqual([]);
  });
});

describe('outline review pages', () => {
  const people = [
    { id: 'ada', name: 'Ada Lovelace', isStudent: true },
    { id: 'dee', name: 'Dee Sands', isStudent: true },
  ];

  it('counts as a review page and brings its students into their term', () => {
    const page = { id: 'f25', title: 'SA Team Review F25 - Learnings, Improvements, Way Forward', date: '2026-12-07', md: OUTLINE };
    expect(isReviewPage(page)).toBe(true);
    const notes = pastReviewNotes([page], people);
    expect(Object.keys(notes)).toEqual(['fall-2025']);
    expect(notes['fall-2025'].ada).toEqual({
      burden: 'learn to pray-read',
      howItWent: '- Attends the college\n- Goes to school with a friend',
      pageId: 'f25',
      pageTitle: 'SA Team Review F25 - Learnings, Improvements, Way Forward',
    });
    expect(notes['fall-2025'].dee.burden).toBe('to care for someone; co-laborer');
  });
});
