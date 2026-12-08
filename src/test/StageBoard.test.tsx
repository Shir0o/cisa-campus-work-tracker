import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { onSnapshot, updateDoc } from 'firebase/firestore';
import StageBoard from '../views/StageBoard';
import { useAuth } from '../components/AuthProvider';
import { useLayout } from '../App';

const mockOpenNewContact = vi.fn();
const mockSetSelectedContact = vi.fn();

vi.mock('../components/AuthProvider', () => ({ useAuth: vi.fn() }));
vi.mock('../App', () => ({ useLayout: vi.fn() }));
vi.mock('../lib/firebase', () => ({
  db: {},
  handleFirestoreError: vi.fn(),
  logActivity: vi.fn(),
  OperationType: { LIST: 'LIST', UPDATE: 'UPDATE' },
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db, ...segments) => ({ path: segments.join('/') })),
  onSnapshot: vi.fn(),
  query: vi.fn((ref) => ref),
  orderBy: vi.fn(),
  doc: vi.fn((_db, path, id) => ({ path, id })),
  updateDoc: vi.fn(),
}));

const stages = [
  { id: 's1', data: () => ({ label: 'Lead', color: 'bg-board-indigo', order: 0 }) },
  { id: 's2', data: () => ({ label: 'Regular', color: 'bg-board-teal', order: 1 }) },
];

const contacts = [
  { id: 'c1', data: () => ({ name: 'Alice Johnson', stage: 'Lead', initials: 'AJ', lastContactedDate: '2026-12-01', tags: ['Campus'] }) },
  { id: 'c2', data: () => ({ name: 'Bob Smith', stage: 'Regular', initials: 'BS' }) },
  { id: 'c3', data: () => ({ name: 'Cara Lee', stage: '', initials: 'CL' }) },
];

describe('StageBoard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(onSnapshot).mockImplementation((ref: any, callback: any) => {
      if (ref?.path === 'contacts') callback({ docs: contacts, size: contacts.length });
      else if (ref?.path === 'stages') callback({ docs: stages, size: stages.length });
      else callback({ docs: [], size: 0 });
      return vi.fn();
    });
    (useAuth as any).mockReturnValue({ user: { uid: 'u1', displayName: 'Tony' }, role: 'admin', effectiveUserId: 'u1' });
    (useLayout as any).mockReturnValue({ openNewContact: mockOpenNewContact, setSelectedContact: mockSetSelectedContact });
  });

  it('renders one column per stage plus unassigned contacts', async () => {
    render(<StageBoard />);

    expect(await screen.findByText('Alice Johnson')).toBeInTheDocument();
    expect(screen.getByTestId('stage-column-s1')).toHaveTextContent('Lead');
    expect(screen.getByTestId('stage-column-s2')).toHaveTextContent('Regular');
    expect(screen.getByTestId('stage-column-unassigned')).toHaveTextContent('Cara Lee');
    expect(screen.getByTestId('stage-column-unassigned')).toHaveTextContent('Unassigned');
  });

  it('filters cards by name', async () => {
    render(<StageBoard />);
    await screen.findByText('Alice Johnson');

    fireEvent.change(screen.getByRole('textbox', { name: 'Search people' }), { target: { value: 'bob' } });

    expect(screen.queryByText('Alice Johnson')).toBeNull();
    expect(screen.getByText('Bob Smith')).toBeInTheDocument();
  });

  it('opens a contact card', async () => {
    render(<StageBoard />);
    fireEvent.click(await screen.findByTestId('stage-card-c1'));
    expect(mockSetSelectedContact).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1' }));
  });

  it('moves a card to another stage on drop', async () => {
    render(<StageBoard />);
    const card = await screen.findByTestId('stage-card-c1');
    const target = screen.getByTestId('stage-column-s2');
    const dataTransfer = { effectAllowed: '', setData: vi.fn(), getData: vi.fn(() => 'c1') };

    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.dragOver(target, { dataTransfer });
    fireEvent.drop(target, { dataTransfer });

    await waitFor(() =>
      expect(updateDoc).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'c1' }),
        expect.objectContaining({ stage: 'Regular' }),
      ),
    );
  });

  it('adds a person directly to a stage', async () => {
    render(<StageBoard />);
    await screen.findByText('Alice Johnson');
    fireEvent.click(within(screen.getByTestId('stage-column-s1')).getByRole('button', { name: 'Add to Lead' }));
    expect(mockOpenNewContact).toHaveBeenCalledWith('Lead');
  });
});
