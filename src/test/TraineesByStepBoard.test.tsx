import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import TraineesByStepBoard from '../components/pipeline/TraineesByStepBoard';
import type { Contact, Stage } from '../types';

const stages: Stage[] = [
  { id: 's1', label: 'First Contact', color: 'slate', order: 0 },
  { id: 's2', label: 'Second Contact', color: 'teal', order: 1 },
  { id: 's3', label: 'Regular', color: 'sage', order: 2 },
];

const person = (over: Partial<Contact>): Contact =>
  ({ id: 'c', name: 'Person', location: '', email: '', phone: '', stage: 'First Contact', lastSeen: '', initials: '', ...over }) as Contact;

const contacts = [
  person({ id: 'a', name: 'Ana', founders: ['u1', 'u2'], createdAt: '2026-11-20', stage: 'First Contact', lastContactedDate: '2026-12-01' }),
  person({ id: 'b', name: 'Ben', founders: ['u1', 'u2'], createdAt: '2026-11-21', stage: 'First Contact', lastContactedDate: '2026-12-01' }),
  person({ id: 'c', name: 'Cy', founders: ['u1', 'u2'], createdAt: '2026-06-01', stage: 'Regular' }),
  person({ id: 'd', name: 'Dee', founders: ['u3', 'u4'], createdAt: '2026-09-10', stage: '' }),
];

const renderBoard = (onOpenContact = vi.fn()) => {
  render(
    <TraineesByStepBoard
      pairings={[
        { id: 'p1', members: ['u1', 'u2'], startDate: '2026-01-01' },
        { id: 'p2', members: ['u3', 'u4'], startDate: '2026-08-01' },
      ]}
      stages={stages}
      contacts={contacts}
      names={{ u1: 'Sam', u2: 'Will', u3: 'Abel', u4: 'Matthew' }}
      traineeIds={['u1', 'u2', 'u3', 'u4']}
      today="2026-12-07"
      termStart="2026-08-01"
      onOpenContact={onOpenContact}
    />,
  );
  return onOpenContact;
};

describe('TraineesByStepBoard', () => {
  it('counts this term by pair, with the next step each pair needs', () => {
    renderBoard();
    const table = screen.getByTestId('trainees-table');
    const sam = within(table).getByText('Sam & Will').closest('tr')!;
    expect(within(sam).getByRole('button', { name: 'Sam & Will: 2 at First Contact' })).toBeInTheDocument();
    expect(within(sam).getByText('Needs Second Contact')).toBeInTheDocument();
    const abel = within(table).getByText('Abel & Matthew').closest('tr')!;
    expect(within(abel).getByText('Not on a step yet')).toBeInTheDocument();
    // Cy was found in June, before this term.
    expect(within(screen.getByTestId('trainees-summary')).getByText('3')).toBeInTheDocument();
  });

  it('All time brings back earlier people and the pair reads as reaching every step', () => {
    renderBoard();
    fireEvent.click(screen.getByRole('button', { name: 'All time' }));
    const sam = within(screen.getByTestId('trainees-table')).getByText('Sam & Will').closest('tr')!;
    expect(within(sam).getByText('Reached every step')).toBeInTheDocument();
    expect(within(screen.getByTestId('trainees-totals')).getByText('4 people')).toBeInTheDocument();
  });

  it('opens a cell’s own people beside the table', () => {
    const open = renderBoard();
    fireEvent.click(screen.getByRole('button', { name: 'Sam & Will: 2 at First Contact' }));
    const panel = screen.getByTestId('trainees-people');
    expect(within(panel).getByText('Ana')).toBeInTheDocument();
    expect(within(panel).getByText('Ben')).toBeInTheDocument();
    expect(within(panel).queryByText('Dee')).toBeNull();
    fireEvent.click(within(panel).getByText('Ana'));
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
  });

  it('filters to the rows that need a next step', () => {
    renderBoard();
    fireEvent.click(screen.getByRole('button', { name: /Needs next step only/ }));
    const table = screen.getByTestId('trainees-table');
    expect(within(table).getByText('Sam & Will')).toBeInTheDocument();
    expect(within(table).queryByText('Abel & Matthew')).toBeNull();
  });

  it('shows one row per trainee by trainee', () => {
    renderBoard();
    fireEvent.click(screen.getByRole('button', { name: 'By trainee' }));
    const table = screen.getByTestId('trainees-table');
    for (const name of ['Sam', 'Will', 'Abel', 'Matthew']) {
      expect(within(table).getByText(name)).toBeInTheDocument();
    }
  });
});
