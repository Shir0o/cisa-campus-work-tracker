// The read-only notes show highlighted text in its stored color (#2284).
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import NotesMarkdown from '../components/semesterReview/NotesMarkdown';
import { LanguageProvider } from '../components/LanguageProvider';

function show(md: string) {
  return render(
    <LanguageProvider>
      <NotesMarkdown markdown={md} />
    </LanguageProvider>,
  ).container;
}

describe('a highlight in the read-only notes', () => {
  it('renders a default yellow highlight', () => {
    const el = show('A ==key point== here');
    const mark = el.querySelector('mark');
    expect(mark?.getAttribute('data-color')).toBe('yellow');
    expect(mark?.textContent).toBe('key point');
    expect(el.textContent).toBe('A key point here');
  });

  it('renders a named color', () => {
    const el = show('A =={green}green note== here');
    expect(el.querySelector('mark')?.getAttribute('data-color')).toBe('green');
    expect(el.querySelector('mark')?.textContent).toBe('green note');
  });

  it('keeps formatting inside a highlight', () => {
    const el = show('==**bold** and *italic*==');
    const mark = el.querySelector('mark');
    expect(mark?.textContent).toBe('bold and italic');
    expect(mark?.querySelector('strong')?.textContent).toBe('bold');
    expect(mark?.querySelector('em')?.textContent).toBe('italic');
  });

  it('leaves an unclosed marker as text', () => {
    const el = show('Not ==closed');
    expect(el.querySelector('mark')).toBeNull();
    expect(el.textContent).toContain('==closed');
  });
});
