import { describe, expect, it } from 'vitest';
import { matchPerson, normalizeName, parsePastReview } from '../lib/semesterReviewSources';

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
