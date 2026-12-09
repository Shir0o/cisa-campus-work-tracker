import { describe, expect, it } from 'vitest';
import { alignNotes } from '../lib/semesterReviewCompare';

describe('alignNotes', () => {
  it('puts blocks with the same heading on one row', () => {
    const rows = alignNotes('## Mondays\nnew', '## Mondays\nold\n\n## Fridays\nfri');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ heading: 'Mondays', current: '## Mondays\nnew', previous: '## Mondays\nold' });
    expect(rows[1]).toMatchObject({ heading: 'Fridays', current: null, previous: '## Fridays\nfri' });
  });

  it('leaves the other side empty for a heading only one term has', () => {
    const rows = alignNotes('**Wednesdays**:\nnew', '**Mondays**:\nold');
    expect(rows.map((r) => [r.current !== null, r.previous !== null])).toEqual([
      [true, false],
      [false, true],
    ]);
  });

  it('matches headings ignoring case and punctuation', () => {
    const rows = alignNotes('**mondays**\nnew', '## Mondays:\nold');
    expect(rows).toHaveLength(1);
    expect(rows[0].current).toBe('**mondays**\nnew');
    expect(rows[0].previous).toBe('## Mondays:\nold');
  });

  it('treats a top-level list item ending in a colon as a heading, not a nested one', () => {
    const rows = alignNotes('', '- Prayer:\n  - nested:\n  - a\n- Bible study:\n  - b');
    expect(rows.map((r) => r.heading)).toEqual(['Prayer', 'Bible study']);
    expect(rows[0].previous).toContain('nested:');
  });

  it('keeps text before the first heading as its own leading row', () => {
    const rows = alignNotes('intro now\n\n## A\nx', 'intro then\n\n## A\ny');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ heading: null, current: 'intro now', previous: 'intro then' });
  });

  it('returns no rows for empty notes and one-sided rows when one is empty', () => {
    expect(alignNotes('', '  ')).toEqual([]);
    expect(alignNotes(undefined, '## A\nx')).toHaveLength(1);
    expect(alignNotes(undefined, '## A\nx')[0].current).toBeNull();
  });

  it('keeps previous-only blocks near where they sat in that term', () => {
    const rows = alignNotes('## A\n1\n\n## C\n3', '## A\n1\n\n## B\n2\n\n## C\n3');
    expect(rows.map((r) => r.heading)).toEqual(['A', 'B', 'C']);
  });
});
