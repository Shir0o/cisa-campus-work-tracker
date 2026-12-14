import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ReviewDetail from '../components/semesterReview/ReviewDetail';

const show = (detail: Parameters<typeof ReviewDetail>[0]['detail'], onClose = vi.fn()) => {
  render(
    <MemoryRouter>
      <ReviewDetail detail={detail} onClose={onClose} />
    </MemoryRouter>,
  );
  return onClose;
};

describe('ReviewDetail', () => {
  it('shows nothing without a detail', () => {
    show(null);
    expect(screen.queryByTestId('semester-detail')).toBeNull();
  });

  it("lists a week's contacts with the kind, type and who made them", () => {
    show({
      kind: 'contacts',
      title: 'Week of Sep 7',
      items: [
        { id: 'i1', contactId: 'c1', name: 'Sam Rivera', day: '2026-09-08', type: 'Lunch', kind: 'inPerson', by: 'Kevin' },
        { id: 'i2', contactId: 'c2', name: '', day: '2026-09-09', type: '', kind: 'calls', by: '' },
      ],
    });
    const panel = screen.getByTestId('semester-detail');
    expect(within(panel).getByRole('link', { name: 'Sam Rivera' })).toHaveAttribute('href', '/people/c1');
    expect(within(panel).getByText(/Lunch/)).toHaveTextContent('Kevin');
    expect(within(panel).getByRole('link', { name: 'c2' })).toBeInTheDocument();
  });

  it('lists each meeting with who came under By date, sheet names unlinked', () => {
    show({
      kind: 'meetings',
      title: 'Bible study',
      subtitle: 'Fall',
      meetings: [
        { date: '2026-09-10', present: [{ id: 'c1', name: 'Sam Rivera' }, { id: 'sheet:Lee', name: 'Lee' }] },
        { date: '2026-09-17', present: [{ id: 'c1', name: 'Sam Rivera' }] },
      ],
    });
    const panel = screen.getByTestId('semester-detail');
    fireEvent.click(within(panel).getByRole('button', { name: 'By date' }));
    expect(within(panel).getAllByRole('link', { name: 'Sam Rivera' })).toHaveLength(2);
    expect(within(panel).getByText('Lee').tagName).toBe('SPAN');
    expect(within(panel).getAllByRole('heading', { level: 3 })).toHaveLength(2);
  });

  it('opens on each person and how many of the meetings they came to', () => {
    show({
      kind: 'meetings',
      title: 'Singing',
      meetings: [
        { date: '2026-09-08', present: [{ id: 'c1', name: 'Sam Rivera' }, { id: 'sheet:Lee', name: 'Lee' }] },
        { date: '2026-09-15', present: [] },
        { date: '2026-09-22', present: [{ id: 'c1', name: 'Sam Rivera' }] },
      ],
    });
    const panel = screen.getByTestId('semester-detail');
    expect(within(panel).getByRole('button', { name: 'By person' })).toHaveAttribute('aria-pressed', 'true');
    const rows = within(screen.getByTestId('semester-detail-by-person')).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual(['Sam Riveracame 2 of 32', 'Leecame 1 of 31']);
  });

  it('splits a person by the day of the week when the meetings fall on more than one', () => {
    show({
      kind: 'meetings',
      title: 'Bible Study',
      meetings: [
        { date: '2026-09-02', present: [{ id: 'c1', name: 'Sam Rivera' }] },
        { date: '2026-09-03', present: [{ id: 'c1', name: 'Sam Rivera' }] },
        { date: '2026-09-09', present: [] },
      ],
    });
    const row = within(screen.getByTestId('semester-detail-by-person')).getByRole('listitem');
    expect(row).toHaveTextContent('2 in all · Wed 1 of 2 · Thu 1 of 1');
  });

  it('says when there is nothing to list', () => {
    show({ kind: 'people', title: 'Nobody', people: [] });
    expect(screen.getByTestId('semester-detail')).toHaveTextContent('No one here.');
  });
});
