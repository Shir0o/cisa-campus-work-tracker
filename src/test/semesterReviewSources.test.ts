import { describe, expect, it } from 'vitest';
import { matchPerson, normalizeName, parsePastReview, sheetBibleStudies, sheetDay, sheetGatherings } from '../lib/semesterReviewSources';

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

describe('sheet attendance', () => {
  it('reads serial and written dates', () => {
    expect(sheetDay('46358')).toBe('2026-12-02');
    expect(sheetDay('12/2/2026')).toBe('2026-12-02');
    expect(sheetDay('2026-12-02')).toBe('2026-12-02');
    expect(sheetDay('soon')).toBe('');
  });

  it('makes one Bible study per date from the clean log, each person once', () => {
    const rows = [
      ['Meeting Date', 'Event', 'Member', 'Present'],
      ['46358', 'Bible Study', 'Ada Lovelace', '0'],
      ['46358', 'Bible Study', 'Ada Lovelace', '1'],
      ['46358', 'Bible Study', 'Zed Q', '1'],
      ['46358', 'YA Meeting', 'Ben Quinn', '1'],
      ['46351', 'Bible Study', 'Ben Quinn', '0'],
    ];
    const people = [
      { id: '1', name: 'Ada Lovelace', isStudent: true },
      { id: '3', name: 'Ben Quinn', isStudent: true },
    ];
    const { gatherings, unmatched } = sheetBibleStudies(rows, people);
    expect(gatherings.map((g) => [g.date, g.name, g.attendance?.present])).toEqual([
      ['2026-11-25', 'Bible Study', []],
      ['2026-12-02', 'Bible Study', ['1', 'sheet:Zed Q']],
    ]);
    expect(unmatched).toEqual(['Zed Q']);
  });

  it('makes one meeting per event and date for the events asked for', () => {
    const rows = [
      ['Meeting Date', 'Event', 'Member', 'Present'],
      ['46358', 'Bible Study', 'Ada Lovelace', '1'],
      ['46358', 'YA Meeting', 'Ben Quinn', '1'],
      ['46358', 'Hall cleaning', 'Ben Quinn', '1'],
    ];
    const people = [
      { id: '1', name: 'Ada Lovelace', isStudent: true },
      { id: '3', name: 'Ben Quinn', isStudent: true },
    ];
    const all = sheetGatherings(rows, people);
    expect(all.gatherings.map((g) => g.name).sort()).toEqual(['Bible Study', 'Hall cleaning', 'YA Meeting']);
    const some = sheetGatherings(rows, people, (event) => event !== 'Hall cleaning');
    expect(some.gatherings.map((g) => [g.name, g.attendance?.present])).toEqual(
      expect.arrayContaining([
        ['Bible Study', ['1']],
        ['YA Meeting', ['3']],
      ]),
    );
    expect(some.gatherings).toHaveLength(2);
    expect(new Set(some.gatherings.map((g) => g.id)).size).toBe(2);
  });
});
