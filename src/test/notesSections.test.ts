import { describe, expect, it } from 'vitest';
import { composeNotesSections, demoteHeadings, parseLastNotesSections, parseNotesSections } from '../lib/notesSections';

describe('parseNotesSections', () => {
  it('reads nothing from blank notes', () => {
    expect(parseNotesSections('')).toEqual([]);
    expect(parseNotesSections('  \n\n ')).toEqual([]);
  });

  it('splits on level-2 headings, trimming each body', () => {
    expect(parseNotesSections('## Lunch\n\nMoved to the patio.\n\n\n## Way forward\n- Start in week 2\n')).toEqual([
      { title: 'Lunch', body: 'Moved to the patio.' },
      { title: 'Way forward', body: '- Start in week 2' },
    ]);
  });

  it('keeps text before the first heading as an untitled leading section', () => {
    expect(parseNotesSections('Singing grew\n\n## Gospel\nTwo new')).toEqual([
      { title: '', body: 'Singing grew' },
      { title: 'Gospel', body: 'Two new' },
    ]);
    // Blank text before the first heading is no section.
    expect(parseNotesSections('\n\n## Gospel\nTwo new')).toEqual([{ title: 'Gospel', body: 'Two new' }]);
  });

  it('reads legacy notes with no headings as one untitled section', () => {
    expect(parseNotesSections('- **Gospel night** grew')).toEqual([{ title: '', body: '- **Gospel night** grew' }]);
  });

  it('leaves deeper headings and ## inside code fences in the body', () => {
    const md = '## Plan\n### Detail\n```\n## not a heading\n```\n##no space';
    expect(parseNotesSections(md)).toEqual([
      { title: 'Plan', body: '### Detail\n```\n## not a heading\n```\n##no space' },
    ]);
  });

  it('keeps a heading with an empty body', () => {
    expect(parseNotesSections('## Empty\n## Full\nText')).toEqual([
      { title: 'Empty', body: '' },
      { title: 'Full', body: 'Text' },
    ]);
  });
});

describe('composeNotesSections', () => {
  it('writes each section under its heading, a blank line between', () => {
    expect(
      composeNotesSections([
        { title: 'Lunch', body: 'Patio' },
        { title: 'Empty', body: '' },
      ]),
    ).toBe('## Lunch\n\nPatio\n\n## Empty');
  });

  it('writes a leading untitled section without a heading', () => {
    expect(composeNotesSections([{ title: '', body: 'Singing grew' }, { title: 'Gospel', body: 'Two new' }])).toBe(
      'Singing grew\n\n## Gospel\n\nTwo new',
    );
  });

  it('round-trips well-formed notes', () => {
    for (const md of ['## A\n\nOne\n\n## B\n\n- two\n- three', 'Lead\n\n## A\n\n### Sub\n\nx', '## Code\n\n```\n## no\n```']) {
      expect(composeNotesSections(parseNotesSections(md))).toBe(md);
    }
    expect(composeNotesSections([])).toBe('');
  });
});

describe('demoteHeadings', () => {
  it('moves every heading one level down, outside code fences', () => {
    expect(demoteHeadings('Lead\n## A\n### Sub\n```\n## code\n```\n#nope')).toBe(
      'Lead\n### A\n#### Sub\n```\n## code\n```\n#nope',
    );
  });
});

describe('parseLastNotesSections', () => {
  it('keeps ## sections as-is and leaves ### inside their bodies', () => {
    expect(parseLastNotesSections('## Plan\n### Detail\nOne\n\n## Next\nTwo')).toEqual([
      { title: 'Plan', body: '### Detail\nOne' },
      { title: 'Next', body: 'Two' },
    ]);
  });

  it('splits legacy # and ### headings when there are no ## headings', () => {
    expect(parseLastNotesSections('# Gospel\nTabling\n\n### Prayer\nMondays')).toEqual([
      { title: 'Gospel', body: 'Tabling' },
      { title: 'Prayer', body: 'Mondays' },
    ]);
  });

  it('splits legacy bold-only headings', () => {
    expect(parseLastNotesSections('**Mondays**:\n- Prayer\n\n**Fridays**\n- Dinner')).toEqual([
      { title: 'Mondays', body: '- Prayer' },
      { title: 'Fridays', body: '- Dinner' },
    ]);
  });

  it('splits top-level list-item headings and dedents nested bullets without splitting on nested colons', () => {
    expect(parseLastNotesSections('- Prayer:\n  - nested:\n  - a\n- Bible study:\n    - b')).toEqual([
      { title: 'Prayer', body: '- nested:\n- a' },
      { title: 'Bible study', body: '- b' },
    ]);
  });

  it('keeps leading text before the first legacy heading and preserves unheaded notes', () => {
    expect(parseLastNotesSections('Intro\n\n**Gospel**:\nTwo new')).toEqual([
      { title: '', body: 'Intro' },
      { title: 'Gospel', body: 'Two new' },
    ]);
    expect(parseLastNotesSections('- plain note\n- another')).toEqual([
      { title: '', body: '- plain note\n- another' },
    ]);
    expect(parseLastNotesSections('  \n ')).toEqual([]);
  });

  it('splits top-level numbered outlines with nested bodies into titled sections', () => {
    const outline = '1. **LD meetings**\n   1. Learning to be at the table\n2. Prayer meetings\n   1. Learning to pray';
    expect(parseLastNotesSections(outline)).toEqual([
      { title: 'LD meetings', body: '1. Learning to be at the table' },
      { title: 'Prayer meetings', body: '1. Learning to pray' },
    ]);
  });

  it('keeps flat numbered lists as a single untitled section', () => {
    expect(parseLastNotesSections('1. First item\n2. Second item')).toEqual([
      { title: '', body: '1. First item\n2. Second item' },
    ]);
  });
});
