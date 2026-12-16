// The read-only notes show a to-do's quick update ("Answer:" / "Update:") with
// its label set apart, the same way the editor does (#todo-updates).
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

describe('a to-do update in the read-only notes', () => {
  it('sets the label apart and keeps the text', () => {
    const el = show('- [ ] Ask Grace?\n  - Answer: one class, evenings');
    const li = el.querySelector('li.todo-update');
    expect(li).not.toBeNull();
    expect(li!.querySelector('.todo-update-label')?.textContent).toBe('Answer:');
    expect(li!.textContent).toBe('Answer: one class, evenings');
  });

  it('leaves the same words alone outside a to-do', () => {
    const el = show('- Update: the plan changed');
    expect(el.querySelector('.todo-update')).toBeNull();
    expect(el.textContent).toContain('Update: the plan changed');
  });
});
