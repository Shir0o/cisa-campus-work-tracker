import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { collection, collectionGroup, onSnapshot } from 'firebase/firestore';
import Directory from '../views/Directory';
import { useAuth } from '../components/AuthProvider';
import { useLayout } from '../App';
import { logActivity, handleFirestoreError } from '../lib/firebase';
import { DEFAULT_DIRECTORY_FILTERS, writeDirectoryFilters, __resetDirectoryFilters } from '../lib/directoryFilters';
import React from 'react';

function chooseStageFilter(label: string) {
  fireEvent.click(screen.getByText('Filters'));
  fireEvent.click(screen.getByRole('combobox', { name: 'Stage' }));
  fireEvent.click(screen.getByRole('option', { name: label }));
}

// Mock writeBatch operations
const mockUpdate = vi.fn();
const mockDelete = vi.fn();
const mockCommit = vi.fn().mockResolvedValue(undefined);

// Mock dependencies
const { mockNavigate } = vi.hoisted(() => ({ mockNavigate: vi.fn() }));
vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
  NavLink: ({ to, children, className }: { to: string; children: React.ReactNode; className?: string | ((s: { isActive: boolean }) => string) }) => (
    <a href={to} className={typeof className === 'function' ? className({ isActive: to === '/directory' }) : className}>
      {children}
    </a>
  ),
}));

vi.mock('../components/AuthProvider', () => ({
  useAuth: vi.fn(),
}));

vi.mock('../App', () => ({
  useLayout: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db, ...segments) => ({ path: segments.join('/') })),
  collectionGroup: vi.fn((_db, group) => ({ group })),
  onSnapshot: vi.fn((ref, callback) => {
    callback({ docs: [], size: 0 });
    return vi.fn();
  }),
  query: vi.fn((ref) => ref),
  where: vi.fn(() => ({})),
  orderBy: vi.fn(),
  limit: vi.fn(),
  doc: vi.fn((_db, path, id) => ({ path, id })),
  writeBatch: vi.fn(() => ({
    update: mockUpdate,
    delete: mockDelete,
    commit: mockCommit,
  })),
}));

vi.mock('../lib/firebase', () => ({
  db: {},
  handleFirestoreError: vi.fn(),
  OperationType: { LIST: 'LIST', UPDATE: 'UPDATE', DELETE: 'DELETE' },
  logActivity: vi.fn(),
}));

const mockStages = [
  { id: 's1', data: () => ({ label: 'Lead', color: 'bg-board-indigo', order: 0 }) },
  { id: 's2', data: () => ({ label: 'Regular', color: 'bg-board-teal', order: 1 }) },
];

const mockContacts = [
  {
    id: 'c1',
    data: () => ({
      name: 'Alice Johnson',
      email: 'alice@example.com',
      phone: '123-456-7890',
      role: 'Student',
      year: 'Sophomore',
      major: 'Biology',
      stage: 'Lead',
      location: 'Dorm A',
      spiritualBackground: 'None',
      interests: ['Bible study'],
      tags: ['Freshman'],
      createdAt: '2026-01-01T00:00:00.000Z',
      createdBy: 'u-other',
    }),
  },
  {
    id: 'c2',
    data: () => ({
      name: 'Bob Smith',
      email: 'bob@example.com',
      phone: '987-654-3210',
      role: 'Leader',
      year: 'Junior',
      stage: 'Regular',
      location: 'Off-campus',
      spiritualBackground: 'Christian',
      interests: ['Prayer group'],
      tags: ['Senior'],
      createdAt: '2026-02-01T00:00:00.000Z',
      createdBy: 'trainee-123',
    }),
  },
  {
    id: 'c3',
    data: () => ({
      name: 'Charlie Brown',
      email: 'charlie@example.com',
      avatar: 'https://example.com/charlie.png',
      role: 'Staff',
      stage: 'Lead',
      location: 'Off-campus',
      spiritualBackground: 'None',
      tags: [],
      createdAt: '2026-03-01T00:00:00.000Z',
      coCreators: ['trainee-123'],
    }),
  },
];

describe('Directory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetDirectoryFilters();
    vi.mocked(onSnapshot).mockImplementation((ref: any, callback: any) => {
      if (ref?.path === 'contacts') {
        callback({ docs: mockContacts, size: 3 });
      } else if (ref?.path === 'stages') {
        callback({ docs: mockStages, size: 2 });
      } else {
        callback({ docs: [], size: 0 });
      }
      return vi.fn();
    });

    (useAuth as any).mockReturnValue({
      user: { uid: 'u-test', displayName: 'Test User' },
      effectiveUserId: 'u-test',
      role: 'admin',
    });

    (useLayout as any).mockReturnValue({
      openNewContact: vi.fn(),
      setSelectedContact: vi.fn(),
    });
  });

  it('renders loading state initially by mocking onSnapshot delay', () => {
    vi.mocked(onSnapshot).mockImplementation(() => vi.fn()); // Never fires callback
    render(<Directory />);
    expect(document.querySelector('.animate-pulse')).toBeInTheDocument();
  });

  it('lets the header actions wrap below the summary on narrow widths (#1128)', async () => {
    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    const header = screen.getByText('People').closest('header') as HTMLElement;
    expect(header).not.toBeNull();

    // The header must be allowed to wrap so the action buttons can reflow onto
    // their own row instead of reserving the full row width on narrow laptop
    // screens, which crushed the summary text against the left edge.
    expect(header.className).toContain('flex-wrap');

    // The summary keeps a readable minimum width rather than shrinking to 0,
    // which is what allowed the button group to steal its row.
    const summary = header.firstElementChild as HTMLElement;
    expect(summary.className).not.toContain('min-w-0');
    expect(summary.className).toMatch(/min-w-/);
  });

  it('renders the People title and the contact cards', async () => {
    render(<Directory />);

    await waitFor(() => {
      expect(screen.getByText('People')).toBeInTheDocument();
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
      expect(screen.getByText('Bob Smith')).toBeInTheDocument();
      expect(screen.getByText('Charlie Brown')).toBeInTheDocument();
    });
  });

  it('filters contacts by search query', async () => {
    render(<Directory />);

    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    const searchInput = screen.getByPlaceholderText(/Find someone by name/i);
    fireEvent.change(searchInput, { target: { value: 'Alice' } });

    expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    expect(screen.queryByText('Bob Smith')).not.toBeInTheDocument();
  });

  it('does not surface a contact\'s location or metVia in the sub-text (#730)', async () => {
    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    // Alice has `location: 'Dorm A'` and the rest have `location: 'Off-campus'`
    // in the fixture. The card sub-text must not surface either value now
    // that the field is removed from the UI.
    expect(screen.queryByText(/Dorm A/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Off-campus/)).not.toBeInTheDocument();
  });

  it('does not match contacts on `location` text in the search predicate (#730)', async () => {
    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    // Alice's location is "Dorm A" — searching for "Dorm" used to surface her.
    // That matching is gone with the field.
    const searchInput = screen.getByPlaceholderText(/Find someone by name/i);
    fireEvent.change(searchInput, { target: { value: 'Dorm' } });

    expect(screen.queryByText('Alice Johnson')).not.toBeInTheDocument();
  });
  it('filters contacts by stage dropdown option', async () => {
    render(<Directory />);

    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    chooseStageFilter('Regular');

    expect(screen.queryByText('Alice Johnson')).not.toBeInTheDocument();
    expect(screen.getByText('Bob Smith')).toBeInTheDocument();
  });

  it('searches contacts by interest', async () => {
    render(<Directory />);

    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    // The interest filter is cut (§23); searching still reads interests.
    const searchInput = screen.getByPlaceholderText(/Find someone by name/i);
    fireEvent.change(searchInput, { target: { value: 'Bible study' } });
    expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    expect(screen.queryByText('Bob Smith')).not.toBeInTheDocument();
  });

  // #1345: the free-text group (`role`) is retired; kind is the only answer to
  // "what sort of person is this". §23 also retires the background, interest
  // and has-phone narrowings. The dated narrowing comes back as the single
  // Added window (#2226), not as the old preset-plus-custom-range control.
  it('has no Group, background, interest or phone filter, and one Added window (#1345, §23, #2226)', async () => {
    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Filters'));

    expect(screen.getByText('Stage')).toBeInTheDocument();
    expect(screen.getByText('Kind')).toBeInTheDocument();
    expect(screen.getByText('Reach')).toBeInTheDocument();
    expect(screen.getByText('Added')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Added' })).toBeInTheDocument();
    for (const gone of ['Group', 'Spiritual background', 'Interest', 'Custom range', 'Has phone']) {
      expect(screen.queryByText(gone), gone).not.toBeInTheDocument();
    }
    expect(screen.queryByRole('option', { name: 'All groups' })).not.toBeInTheDocument();
  });

  it('loads saved filter state that still carries a Group value, and ignores it (#1345)', async () => {
    writeDirectoryFilters('u-test', { ...DEFAULT_DIRECTORY_FILTERS, filterRole: 'Leader' } as any);
    render(<Directory />);

    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });
    expect(screen.getByText('Bob Smith')).toBeInTheDocument();
    expect(screen.getByText('Charlie Brown')).toBeInTheDocument();
  });

  it('does not match a person on their stored role text (#1345)', async () => {
    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    // Alice's doc still says role: 'Student'; that is the only thing "student"
    // would have matched.
    fireEvent.change(screen.getByPlaceholderText(/Find someone by name/i), { target: { value: 'student' } });

    expect(screen.queryByText('Alice Johnson')).not.toBeInTheDocument();
  });

  it('subtitles each card with year · major, skipping what is missing, and shows nothing when both are (#1345)', async () => {
    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    expect(screen.getByText('Sophomore · Biology')).toBeInTheDocument();
    expect(screen.getByText('Junior')).toBeInTheDocument();
    // Charlie has neither: no subtitle, and the old role text is not shown.
    expect(screen.queryByText('Staff')).not.toBeInTheDocument();
    expect(screen.queryByText('Student')).not.toBeInTheDocument();
    expect(screen.queryByText('Leader')).not.toBeInTheDocument();
  });

  it('filters contacts by tag chips', async () => {
    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    const tagChip = screen.getByRole('button', { name: /^Freshman/ });
    fireEvent.click(tagChip);
    expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    expect(screen.queryByText('Bob Smith')).not.toBeInTheDocument();

    // Clicking again toggles filter off
    fireEvent.click(tagChip);
    expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    expect(screen.getByText('Bob Smith')).toBeInTheDocument();
  });

  it('reads "Not reached yet" for a contact nobody has reached (#1293)', async () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000).toISOString();
    vi.mocked(onSnapshot).mockImplementation((ref: any, callback: any) => {
      if (ref?.path === 'contacts') {
        callback({
          docs: [
            {
              id: 'c-new',
              data: () => ({
                name: 'New Person',
                role: 'Student',
                stage: 'Lead',
                createdAt: twoDaysAgo,
                tags: [],
              }),
            },
          ],
          size: 1,
        });
      } else if (ref?.path === 'stages') {
        callback({ docs: mockStages, size: 2 });
      } else {
        callback({ docs: [], size: 0 });
      }
      return vi.fn();
    });

    render(<Directory />);
    await waitFor(() => expect(screen.getByText('New Person')).toBeInTheDocument());

    expect(screen.getByText('Not reached yet')).toBeInTheDocument();
    expect(screen.queryByText(/Last connected 2 days ago/i)).not.toBeInTheDocument();
  });

  it('filters the list to Not yet placed when a step is missing, blank or retired (§22)', async () => {
    vi.mocked(onSnapshot).mockImplementation((ref: any, callback: any) => {
      if (ref?.path === 'contacts') {
        callback({
          docs: [
            { id: 'c-placed', data: () => ({ name: 'Placed Person', stage: 'Regular', tags: [] }) },
            { id: 'c-blank', data: () => ({ name: 'Blank Step', stage: '', tags: [] }) },
            { id: 'c-missing', data: () => ({ name: 'No Step', tags: [] }) },
            { id: 'c-retired', data: () => ({ name: 'Retired Step', stage: 'Church Home', tags: [] }) },
          ],
          size: 4,
        });
      } else if (ref?.path === 'stages') {
        callback({ docs: mockStages, size: 2 });
      } else {
        callback({ docs: [], size: 0 });
      }
      return vi.fn();
    });

    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Placed Person')).toBeInTheDocument());

    chooseStageFilter('Not yet placed');

    expect(screen.getByText('Blank Step')).toBeInTheDocument();
    expect(screen.getByText('No Step')).toBeInTheDocument();
    expect(screen.getByText('Retired Step')).toBeInTheDocument();
    expect(screen.queryByText('Placed Person')).not.toBeInTheDocument();
  });

  it('renders dynamic new tag for contacts created within past week and allows filtering by new tag', async () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000).toISOString();
    const fortyDaysAgo = new Date(Date.now() - 40 * 86_400_000).toISOString();

    vi.mocked(onSnapshot).mockImplementation((ref: any, callback: any) => {
      if (ref?.path === 'contacts') {
        callback({
          docs: [
            { id: 'c-fresh', data: () => ({ name: 'Fresh User', role: 'Student', stage: 'Lead', createdAt: twoDaysAgo, tags: ['Freshman'] }) },
            { id: 'c-old', data: () => ({ name: 'Old User', role: 'Student', stage: 'Lead', createdAt: fortyDaysAgo, tags: ['Senior'] }) },
          ],
          size: 2,
        });
      } else if (ref?.path === 'stages') {
        callback({ docs: mockStages, size: 2 });
      } else {
        callback({ docs: [], size: 0 });
      }
      return vi.fn();
    });

    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Fresh User')).toBeInTheDocument();
    });

    // Tag chip for 'new' should be present in tag chips
    const newTagChip = screen.getByRole('button', { name: /^new/ });
    expect(newTagChip).toBeInTheDocument();

    // Clicking 'new' tag chip should filter down to fresh contacts
    fireEvent.click(newTagChip);
    expect(screen.getByText('Fresh User')).toBeInTheDocument();
    expect(screen.queryByText('Old User')).not.toBeInTheDocument();
  });

  it('narrows to people added in the last 3 or 7 days, and Any time puts them back (#2131)', async () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000).toISOString();
    const fiveDaysAgo = new Date(Date.now() - 5 * 86_400_000).toISOString();
    const fortyDaysAgo = new Date(Date.now() - 40 * 86_400_000).toISOString();

    vi.mocked(onSnapshot).mockImplementation((ref: any, callback: any) => {
      if (ref?.path === 'contacts') {
        callback({
          docs: [
            { id: 'c-fresh', data: () => ({ name: 'Fresh User', role: 'Student', stage: 'Lead', createdAt: twoDaysAgo }) },
            { id: 'c-five', data: () => ({ name: 'Five Day User', role: 'Student', stage: 'Lead', createdAt: fiveDaysAgo }) },
            { id: 'c-old', data: () => ({ name: 'Old User', role: 'Student', stage: 'Lead', createdAt: fortyDaysAgo }) },
          ],
          size: 3,
        });
      } else if (ref?.path === 'stages') {
        callback({ docs: mockStages, size: 2 });
      } else {
        callback({ docs: [], size: 0 });
      }
      return vi.fn();
    });

    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Fresh User')).toBeInTheDocument();
    });
    expect(screen.getByText('Five Day User')).toBeInTheDocument();
    expect(screen.getByText('Old User')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Filters'));
    fireEvent.click(screen.getByRole('combobox', { name: 'Added' }));
    fireEvent.click(screen.getByRole('option', { name: 'Last 3 days' }));

    expect(screen.getByText('Fresh User')).toBeInTheDocument();
    expect(screen.queryByText('Five Day User')).not.toBeInTheDocument();
    expect(screen.queryByText('Old User')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('combobox', { name: 'Added' }));
    fireEvent.click(screen.getByRole('option', { name: 'Last 7 days' }));

    expect(screen.getByText('Fresh User')).toBeInTheDocument();
    expect(screen.getByText('Five Day User')).toBeInTheDocument();
    expect(screen.queryByText('Old User')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('combobox', { name: 'Added' }));
    fireEvent.click(screen.getByRole('option', { name: 'Any time' }));

    expect(screen.getByText('Old User')).toBeInTheDocument();
  });

  it('normalizes compact season tags in the people tag chips', async () => {
    vi.mocked(onSnapshot).mockImplementation((ref: any, callback: any) => {
      if (ref?.path === 'contacts') {
        callback({
          docs: [
            ...mockContacts,
            {
              id: 'c4',
              data: () => ({
                name: 'Dana Fall',
                email: 'dana@example.com',
                phone: '',
                role: 'Student',
                stage: 'Lead',
                location: '',
                spiritualBackground: '',
                tags: ['Fall2025'],
                createdAt: '2026-03-01T00:00:00.000Z',
              }),
            },
          ],
          size: 4,
        });
      } else if (ref?.path === 'stages') {
        callback({ docs: mockStages, size: 2 });
      } else {
        callback({ docs: [], size: 0 });
      }
      return vi.fn();
    });

    render(<Directory />);

    await waitFor(() => {
      expect(screen.getByText('Dana Fall')).toBeInTheDocument();
    });

    // The chip is the spaced, human-readable version.
    const tagChip = screen.getByRole('button', { name: /^Fall 2025/ });
    fireEvent.click(tagChip);

    expect(screen.getByText('Dana Fall')).toBeInTheDocument();
    expect(screen.queryByText('Alice Johnson')).not.toBeInTheDocument();
  });

  it('shows empty state when no contacts match query', async () => {
    render(<Directory />);

    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    const searchInput = screen.getByPlaceholderText(/Find someone by name/i);
    fireEvent.change(searchInput, { target: { value: 'Nonexistent' } });

    expect(screen.getByText('No one matches that just yet')).toBeInTheDocument();
  });

  it('selects/deselects individual and all contacts, and performs bulk actions', async () => {
    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    // Checkbox toggles selection
    const checkboxes = screen.getAllByTitle('Select');
    expect(checkboxes.length).toBe(3);
    fireEvent.click(checkboxes[0]); // Select Alice

    expect(screen.getByText('1 selected')).toBeInTheDocument();
    // Bulk copy emails to clipboard instead of opening mail client (#751)
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    const emailBtn = screen.getByTitle('Copy emails');
    fireEvent.click(emailBtn);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('alice@example.com');
    });
    // Toast confirms the copy
    expect(await screen.findByText(/Copied 1 email/i)).toBeInTheDocument();
    // The bulk tag action is cut (§23): Copy emails is the last of the tools.
    expect(screen.queryByTitle('Tag selected')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Set who the selected people are')).not.toBeInTheDocument();

    // Select all: the selection is still one person (the tag bulk action that
    // used to clear it is cut, §23), so the label reads "1 selected".
    let selectAllLabel: HTMLElement | null = null;
    await waitFor(() => {
      const span = screen.getByText('1 selected', { selector: 'span' });
      selectAllLabel = span.closest('label');
      expect(selectAllLabel).not.toBeNull();
    });
    fireEvent.click(selectAllLabel!);
    expect(screen.getByText('3 selected')).toBeInTheDocument();

    // Deselect all
    const deselectAllLabel = screen.getByText('3 selected', { selector: 'span' }).closest('label')!;
    fireEvent.click(deselectAllLabel);
    expect(screen.queryByText('selected')).not.toBeInTheDocument();
  });

  it('performs bulk stage change when selected', async () => {
    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    const checkboxes = screen.getAllByTitle('Select');
    fireEvent.click(checkboxes[0]); // Select Alice

    const stageBtn = screen.getByTitle('Change stage for selected');
    fireEvent.click(stageBtn);
    expect(screen.getByText('Change stage')).toBeInTheDocument();

    const select = screen.getByTestId('bulk-stage-select');
    fireEvent.change(select, { target: { value: 'Regular' } });

    const submitBtn = screen.getByRole('button', { name: 'Update stage' });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ stage: 'Regular' })
      );
      expect(logActivity).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'updated stage to Regular for' })
      );
    });

    await waitFor(() => {
      expect(screen.queryByText('Change stage')).not.toBeInTheDocument();
    });
  });

  // #1263: like the kind picker, the stage picker offers no pre-chosen answer.
  it('opens the bulk stage picker blank, with Update waiting for a choice', async () => {
    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Alice Johnson')).toBeInTheDocument());

    fireEvent.click(screen.getAllByTitle('Select')[0]);
    fireEvent.click(screen.getByTitle('Change stage for selected'));

    expect((screen.getByTestId('bulk-stage-select') as HTMLSelectElement).value).toBe('');
    expect(screen.getByRole('button', { name: 'Update stage' })).toBeDisabled();
  });

  // #1263: on a long list the actions follow the reader down while a
  // selection exists, rather than waiting at the top of the page.
  it('pins the selection row only while something is selected', async () => {
    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Alice Johnson')).toBeInTheDocument());

    expect(screen.getByTestId('selection-row')).not.toHaveClass('sticky');
    fireEvent.click(screen.getAllByTitle('Select')[0]);
    expect(screen.getByTestId('selection-row')).toHaveClass('sticky');
  });

  it('performs bulk delete when confirmed', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    (useAuth as any).mockReturnValue({
      user: { uid: 'u-test', displayName: 'Test User' },
      effectiveUserId: 'u-test',
      role: 'admin',
      isManager: true,
    });

    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    const checkboxes = screen.getAllByTitle('Select');
    fireEvent.click(checkboxes[0]);

    const deleteBtn = screen.getByTitle('Remove selected');
    fireEvent.click(deleteBtn);

    expect(window.confirm).toHaveBeenCalled();
    expect(mockDelete).toHaveBeenCalled();
    expect(logActivity).toHaveBeenCalled();
  });

  it('does not perform bulk delete if cancel is clicked', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    (useAuth as any).mockReturnValue({
      user: { uid: 'u-test', displayName: 'Test User' },
      effectiveUserId: 'u-test',
      role: 'admin',
      isManager: true,
    });

    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    const checkboxes = screen.getAllByTitle('Select');
    fireEvent.click(checkboxes[0]);

    const deleteBtn = screen.getByTitle('Remove selected');
    fireEvent.click(deleteBtn);

    expect(window.confirm).toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('keeps bulk Remove for a Trainee with people selected (#1368)', async () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'trainee-123', displayName: 'Trainee User' },
      effectiveUserId: 'trainee-123',
      role: 'manager',
      isAdmin: false,
      isManager: true,
    });

    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Bob Smith')).toBeInTheDocument();
    });

    fireEvent.click(screen.getAllByTitle('Select')[0]);
    expect(screen.getByTitle('Remove selected')).toBeInTheDocument();
  });

  it('keeps bulk Remove for a Full-timer with people selected (#1368)', async () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'u-admin', displayName: 'Admin User' },
      effectiveUserId: 'u-admin',
      role: 'admin',
      isAdmin: true,
      isManager: true,
    });

    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    fireEvent.click(screen.getAllByTitle('Select')[0]);
    expect(screen.getByTitle('Remove selected')).toBeInTheDocument();
  });

  it('renders avatars correctly', async () => {
    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    // Alice has initials AJ
    expect(screen.getByText('AJ')).toBeInTheDocument();
    // Charlie has avatar image
    const charlieImg = screen.getByAltText('Charlie Brown');
    expect(charlieImg).toHaveAttribute('src', 'https://example.com/charlie.png');
  });

  it('displays scoped count line copy for trainees', async () => {
    vi.mocked(useAuth).mockReturnValue({
      user: { uid: 'u1', email: 'trainee@example.com' },
      role: 'manager',
      isAdmin: false,
    } as any);

    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText(/everyone you added, or were named on/)).toBeInTheDocument();
    });
  });

  it('enforces simulated trainee permissions when impersonating a trainee', async () => {
    vi.mocked(useAuth).mockReturnValue({
      user: { uid: 'u-admin-1', email: 'admin@cisa.campus' },
      role: 'manager',
      isAdmin: false,
      effectiveUserId: 'trainee-123',
    } as any);

    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Bob Smith')).toBeInTheDocument();
      expect(screen.getByText('Charlie Brown')).toBeInTheDocument();
      expect(screen.queryByText('Alice Johnson')).not.toBeInTheDocument();
    });
  });

  it('handles snapshot errors for contacts and stages', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(onSnapshot).mockImplementation((ref: any, callback: any, errorCallback: any) => {
      if (errorCallback) {
        errorCallback(new Error('Firestore error'));
      }
      return vi.fn();
    });

    render(<Directory />);
    expect(handleFirestoreError).toHaveBeenCalled();
    expect(await screen.findByText(/Couldn't load/)).toBeInTheDocument();
    consoleErrorSpy.mockRestore();
  });

  it('shows a no-emails toast when selected contacts have no email addresses (#751)', async () => {
    const noEmail = {
      id: 'c-noemail',
      data: () => ({
        name: 'No Email Person',
        role: 'Student',
        stage: 'Lead',
        email: '',
        tags: [],
        createdAt: '2026-01-01T00:00:00.000Z',
      }),
    };
    vi.mocked(onSnapshot).mockImplementation((ref: any, callback: any) => {
      if (ref?.path === 'contacts') {
        callback({ docs: [noEmail], size: 1 });
      } else if (ref?.path === 'stages') {
        callback({ docs: mockStages, size: 2 });
      } else {
        callback({ docs: [], size: 0 });
      }
      return vi.fn();
    });

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

     render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('No Email Person')).toBeInTheDocument();
    });

    fireEvent.click(screen.getAllByTitle('Select')[0]);
    fireEvent.click(screen.getByTitle('Copy emails'));

    expect(writeText).not.toHaveBeenCalled();
    expect(await screen.findByText(/No email addresses/i)).toBeInTheDocument();
  });

  it('renders Tag M/F button in the toolbar and opens TagGenderModal', async () => {
    vi.mocked(onSnapshot).mockImplementation((ref: any, callback: any) => {
      if (ref?.path === 'contacts') {
        callback({ docs: mockContacts, size: 2 });
      } else if (ref?.path === 'stages') {
        callback({ docs: mockStages, size: 2 });
      } else {
        callback({ docs: [], size: 0 });
      }
      return vi.fn();
    });

    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    const tagGenderBtn = screen.getByRole('button', { name: /Tag M\/F/i });
    expect(tagGenderBtn).toBeInTheDocument();

    fireEvent.click(tagGenderBtn);
    expect(await screen.findByText('Tag M / F')).toBeInTheDocument();
  });

  it('toggles mobile More menu and triggers actions from dropdown', async () => {
    const openSmartImport = vi.fn();
    (useLayout as any).mockReturnValue({
      openNewContact: vi.fn(),
      setSelectedContact: vi.fn(),
      openSmartImport,
    });

    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    // Locate mobile "More" button
    const moreBtn = screen.getByRole('button', { name: 'More' });
    expect(moreBtn).toHaveAttribute('aria-expanded', 'false');

    // Open More menu
    fireEvent.click(moreBtn);
    expect(moreBtn).toHaveAttribute('aria-expanded', 'true');

    // Check menu items (Combine tags is cut — cut-or-keep §11)
    const tagGenderItem = screen.getByRole('menuitem', { name: /Tag M\/F/i });
    const smartImportItem = screen.getByRole('menuitem', { name: /smart import/i });
    expect(screen.queryByRole('menuitem', { name: /combine tags/i })).not.toBeInTheDocument();
    expect(tagGenderItem).toBeInTheDocument();
    expect(smartImportItem).toBeInTheDocument();

    // Click Smart Import item
    fireEvent.click(smartImportItem);
    expect(openSmartImport).toHaveBeenCalled();
    expect(moreBtn).toHaveAttribute('aria-expanded', 'false');

    // Reopen and test Escape key closes menu
    fireEvent.click(moreBtn);
    expect(moreBtn).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(moreBtn).toHaveAttribute('aria-expanded', 'false');

    // Reopen and test mousedown outside closes menu
    fireEvent.click(moreBtn);
    expect(moreBtn).toHaveAttribute('aria-expanded', 'true');
    fireEvent.mouseDown(document.body);
    expect(moreBtn).toHaveAttribute('aria-expanded', 'false');

    // Reopen and test Tag Gender item
    fireEvent.click(moreBtn);
    fireEvent.click(tagGenderItem);
    expect(await screen.findByText('Tag M / F')).toBeInTheDocument();

    // Close Tag Gender modal
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.queryByText('Tag M / F')).not.toBeInTheDocument();
    });

    // Combine tags is cut (cut-or-keep §11): the menu has no such item.
    fireEvent.click(moreBtn);
    expect(screen.queryByRole('menuitem', { name: /combine tags/i })).not.toBeInTheDocument();
  });

  it('navigates to the Combine contacts page from the admin action', async () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'u-admin', displayName: 'Admin User' },
      role: 'admin',
      effectiveUserId: 'u-admin',
    });

    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    const combineContactsBtn = screen.getByRole('button', { name: /combine contacts/i });
    expect(combineContactsBtn).toBeInTheDocument();

    fireEvent.click(combineContactsBtn);
    expect(mockNavigate).toHaveBeenCalledWith('/directory/combine-contacts');
  });

  it('keeps Trainees by step as its own page, not a People tab', async () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'u-admin', displayName: 'Admin User' },
      role: 'admin',
      effectiveUserId: 'u-admin',
    });
    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Alice Johnson')).toBeInTheDocument());
    expect(screen.queryByRole('link', { name: 'Trainees by step' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Everyone' })).toBeNull();
  });

  it('does not render Combine contacts button for non-admin', async () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'u-trainee', displayName: 'Trainee User' },
      role: 'manager',
      isAdmin: false,
      effectiveUserId: 'trainee-123',
    });

    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Bob Smith')).toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: /combine contacts/i })).not.toBeInTheDocument();
  });

  // #1433: with exactly two contacts selected, a Full-timer can combine them
  // through the same review, even though the detector never paired them.
  it('combines exactly two selected contacts from the directory (#1433)', async () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'u-admin', displayName: 'Admin User' },
      role: 'admin',
      effectiveUserId: 'u-admin',
    });

    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Alice Johnson')).toBeInTheDocument());

    const selectByName = (name: string) => {
      const card = screen.getByText(name).closest('.group') as HTMLElement;
      fireEvent.click(within(card).getByTitle('Select'));
    };

    // Not offered with only one selected.
    selectByName('Alice Johnson');
    expect(screen.queryByTestId('combine-two')).not.toBeInTheDocument();

    selectByName('Bob Smith');
    fireEvent.click(screen.getByTestId('combine-two'));

    expect(mockNavigate).toHaveBeenCalledWith(
      '/directory/combine-contacts?kept=c1&combinedIn=c2',
    );
  });

  it('does not offer Combine these two to non-admins (#1433)', async () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'trainee-123', displayName: 'Trainee User' },
      role: 'manager',
      isAdmin: false,
      isManager: true,
      effectiveUserId: 'trainee-123',
    });

    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Bob Smith')).toBeInTheDocument());

    // A Trainee sees the two people tied to them; select both.
    fireEvent.click(screen.getAllByTitle('Select')[0]);
    fireEvent.click(screen.getAllByTitle('Select')[0]);
    expect(screen.getByText('2 selected')).toBeInTheDocument();

    expect(screen.queryByTestId('combine-two')).not.toBeInTheDocument();
  });

  it('retains search and filters across an open-then-close contact detail cycle (#1067)', async () => {
    const { unmount } = render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    // Apply a search query plus a stage filter.
    const searchInput = screen.getByPlaceholderText(/Find someone by name/i);
    fireEvent.change(searchInput, { target: { value: 'Bob' } });

    chooseStageFilter('Regular');
    expect(screen.getByText('Bob Smith')).toBeInTheDocument();
    expect(screen.queryByText('Alice Johnson')).not.toBeInTheDocument();

    // Simulate navigating into a contact detail (the directory unmounts)...
    unmount();

    // ...and back (the directory remounts): the exact selections are restored.
    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Bob Smith')).toBeInTheDocument();
    });
    expect(screen.queryByText('Alice Johnson')).not.toBeInTheDocument();
    const restoredInput = screen.getByPlaceholderText(/Find someone by name/i) as HTMLInputElement;
    expect(restoredInput.value).toBe('Bob');
  });

  it('lets Clear all reset every filter so nothing is restored on return (#1067)', async () => {
    const { unmount } = render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    const searchInput = screen.getByPlaceholderText(/Find someone by name/i);
    fireEvent.change(searchInput, { target: { value: 'Alice' } });
    expect(screen.queryByText('Bob Smith')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Filters'));
    fireEvent.click(screen.getByText('Clear all'));
    expect(screen.getByText('Bob Smith')).toBeInTheDocument();

    // Return from the contact detail: filters must NOT come back.
    unmount();
    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });
    expect(screen.getByText('Bob Smith')).toBeInTheDocument();
    const restoredInput = screen.getByPlaceholderText(/Find someone by name/i) as HTMLInputElement;
    expect(restoredInput.value).toBe('');
  });

  // The rules deny a Trainee the interactions collection group (it spans
  // people outside their visibleTo), so their last-touch feed reads each
  // visible person's interactions instead.
  it('reads a Trainee\'s last touches through their visible contacts, never the collection group', async () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'trainee-1', displayName: 'Trainee' },
      effectiveUserId: 'trainee-1',
      role: 'manager',
    });
    render(<Directory />);
    await waitFor(() => expect(collection).toHaveBeenCalledWith({}, 'contacts', mockContacts[0].id, 'interactions'));
    expect(collectionGroup).not.toHaveBeenCalledWith({}, 'interactions');
  });

  // Same for threads: the collection group spans people outside a Trainee's
  // visibleTo, so their thread touches come from each visible person.
  it('reads a Trainee\'s thread touches through their visible contacts, never the collection group', async () => {
    (useAuth as any).mockReturnValue({
      user: { uid: 'trainee-1', displayName: 'Trainee' },
      effectiveUserId: 'trainee-1',
      role: 'manager',
    });
    render(<Directory />);
    await waitFor(() => expect(collection).toHaveBeenCalledWith({}, 'contacts', mockContacts[0].id, 'threads'));
    expect(collectionGroup).not.toHaveBeenCalledWith({}, 'threads');
  });

  it('keeps the threads collection group for a reader who sees every person', async () => {
    (useAuth as any).mockReturnValue({ user: { uid: 'admin-1' }, effectiveUserId: 'admin-1', role: 'admin' });
    render(<Directory />);
    await waitFor(() => expect(collectionGroup).toHaveBeenCalledWith({}, 'threads'));
  });

  it('keeps the interactions collection group for a reader who sees every person', async () => {
    (useAuth as any).mockReturnValue({ user: { uid: 'admin-1' }, effectiveUserId: 'admin-1', role: 'admin' });
    render(<Directory />);
    await waitFor(() => expect(collectionGroup).toHaveBeenCalledWith({}, 'interactions'));
  });

  it('shows each tag chip its not-reached count, over Contacts added in the last 30 days (#1300)', async () => {
    (useAuth as any).mockReturnValue({ user: { uid: 'admin-1' }, effectiveUserId: 'admin-1', role: 'admin' });
    const days = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    vi.mocked(onSnapshot).mockImplementation((ref: any, callback: any) => {
      if (ref?.path === 'contacts') {
        callback({
          docs: [
            { id: 'r-bfa1', data: () => ({ name: 'Recent BFA One', role: 'Student', stage: 'Lead', createdAt: days(2), tags: ['BFA'] }) },
            { id: 'r-bfa2', data: () => ({ name: 'Recent BFA Two', role: 'Student', stage: 'Lead', createdAt: days(10), tags: ['BFA'] }) },
            { id: 'r-bfa-old', data: () => ({ name: 'Old BFA', role: 'Student', stage: 'Lead', createdAt: days(40), tags: ['BFA'] }) },
            { id: 'r-bfa-saint', data: () => ({ name: 'Saint BFA', role: 'Student', stage: 'Lead', inChurchLife: true, isStudent: false, createdAt: days(2), tags: ['BFA'] }) },
            { id: 'r-fresh', data: () => ({ name: 'Freshman Recent', role: 'Student', stage: 'Lead', createdAt: days(3), tags: ['Freshman'] }) },
            { id: 'r-senior-old', data: () => ({ name: 'Senior Old', role: 'Student', stage: 'Lead', createdAt: days(50), tags: ['Senior'] }) },
          ],
          size: 6,
        });
      } else if (ref?.path === 'stages') {
        callback({ docs: mockStages, size: 2 });
      } else {
        callback({ docs: [], size: 0 });
      }
      return vi.fn();
    });

    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Recent BFA One')).toBeInTheDocument());

    // Two recent Contacts (the 40-day-old contact is outside the window, the
    // Local saint never counts).
    // A counted chip reads `BFA 2` and its accessible name carries the phrase.
    const bfa = screen.getByRole('button', { name: 'BFA, 2 not reached yet' });
    expect(bfa).toHaveTextContent(/^BFA\s*2$/);
    expect(screen.getByRole('button', { name: 'Freshman, 1 not reached yet' })).toHaveTextContent(/^Freshman\s*1$/);
    // The words never appear in a chip's visible text.
    expect(screen.queryByText(/not reached/i, { selector: 'button *' })).not.toBeInTheDocument();
    // A tag with nobody waiting is the bare tag, no badge, plain name.
    const senior = screen.getByRole('button', { name: 'Senior' });
    expect(senior).toHaveTextContent(/^Senior$/);
    // The numbers are explained once, above the chips.
    expect(
      screen.getByText("Numbers show who's not reached yet among people added in the last 30 days"),
    ).toBeInTheDocument();
  });

  it('hides the chip-count caption when no tag has anyone not reached yet (#1376)', async () => {
    (useAuth as any).mockReturnValue({ user: { uid: 'admin-1' }, effectiveUserId: 'admin-1', role: 'admin' });
    const days = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    vi.mocked(onSnapshot).mockImplementation((ref: any, callback: any) => {
      if (ref?.path === 'contacts') {
        callback({
          docs: [
            { id: 'z-old', data: () => ({ name: 'Zero Old', role: 'Student', stage: 'Lead', createdAt: days(60), tags: ['BFA'] }) },
          ],
          size: 1,
        });
      } else if (ref?.path === 'stages') {
        callback({ docs: mockStages, size: 2 });
      } else {
        callback({ docs: [], size: 0 });
      }
      return vi.fn();
    });

    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Zero Old')).toBeInTheDocument());

    expect(screen.getByRole('button', { name: 'BFA' })).toHaveTextContent(/^BFA$/);
    expect(screen.queryByText(/Numbers show who's not reached yet/)).not.toBeInTheDocument();
  });

  it('the Not reached yet filter combines with tags and reaches back past 30 days (#1300)', async () => {
    (useAuth as any).mockReturnValue({ user: { uid: 'admin-1' }, effectiveUserId: 'admin-1', role: 'admin' });
    const days = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    vi.mocked(onSnapshot).mockImplementation((ref: any, callback: any) => {
      if (ref?.path === 'contacts') {
        callback({
          docs: [
            { id: 'f-bfa-new', data: () => ({ name: 'BFA New', role: 'Student', stage: 'Lead', createdAt: days(2), tags: ['BFA'] }) },
            { id: 'f-bfa-old', data: () => ({ name: 'BFA Old', role: 'Student', stage: 'Lead', createdAt: days(90), tags: ['BFA'] }) },
            { id: 'f-bfa-reached', data: () => ({ name: 'BFA Reached', role: 'Student', stage: 'Lead', createdAt: days(2), tags: ['BFA'] }) },
            { id: 'f-other', data: () => ({ name: 'Other Freshman', role: 'Student', stage: 'Lead', createdAt: days(2), tags: ['Freshman'] }) },
          ],
          size: 4,
        });
      } else if (ref?.group === 'interactions') {
        callback({
          docs: [
            {
              id: 'i1',
              ref: { path: 'contacts/f-bfa-reached/interactions/i1' },
              data: () => ({ createdAt: days(1), content: 'Talked' }),
            },
          ],
          size: 1,
        });
      } else if (ref?.path === 'stages') {
        callback({ docs: mockStages, size: 2 });
      } else {
        callback({ docs: [], size: 0 });
      }
      return vi.fn();
    });

    render(<Directory />);
    await waitFor(() => expect(screen.getByText('BFA New')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Filters'));
    fireEvent.click(screen.getByTestId('filter-not-reached'));

    expect(screen.getByText('BFA New')).toBeInTheDocument();
    expect(screen.getByText('BFA Old')).toBeInTheDocument();
    expect(screen.getByText('Other Freshman')).toBeInTheDocument();
    expect(screen.queryByText('BFA Reached')).not.toBeInTheDocument();

    // Combining with a tag narrows to the BFA people nobody has reached, old
    // ones included.
    fireEvent.click(screen.getByRole('button', { name: /^BFA,/ }));
    expect(screen.getByText('BFA New')).toBeInTheDocument();
    expect(screen.getByText('BFA Old')).toBeInTheDocument();
    expect(screen.queryByText('Other Freshman')).not.toBeInTheDocument();
    expect(screen.queryByText('BFA Reached')).not.toBeInTheDocument();
  });

  it('a Full-timer sees a person reached long before the 500 newest interactions as reached, everywhere (#1335)', async () => {
    (useAuth as any).mockReturnValue({ user: { uid: 'admin-1' }, effectiveUserId: 'admin-1', role: 'admin' });
    const days = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
    vi.mocked(onSnapshot).mockImplementation((ref: any, callback: any) => {
      if (ref?.path === 'contacts') {
        callback({
          docs: [
            // Their only interaction is older than the 500 the page reads; the
            // reach stamp it left on them is all that remains.
            { id: 'old-reached', data: () => ({ name: 'Old Reached', role: 'Student', stage: 'Lead', createdAt: days(2), tags: ['BFA'], reachedAt: days(200) }) },
            // Public sign-up while a teammate was signed in: the last-contacted
            // trio, but nobody logged an interaction and they were never present.
            {
              id: 'signed-up',
              data: () => ({
                name: 'Signed Up', role: 'Student', stage: 'Lead', createdAt: days(2), tags: ['BFA'],
                lastContactedById: 'u-ft', lastContactedBy: 'Ana', lastContactedDate: days(2),
              }),
            },
          ],
          size: 2,
        });
      } else if (ref?.group === 'interactions') {
        callback({
          docs: [
            { id: 'i1', ref: { path: 'contacts/someone-else/interactions/i1' }, data: () => ({ createdAt: days(1), content: 'Talked' }) },
          ],
          size: 1,
        });
      } else if (ref?.path === 'stages') {
        callback({ docs: mockStages, size: 2 });
      } else {
        callback({ docs: [], size: 0 });
      }
      return vi.fn();
    });

    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Old Reached')).toBeInTheDocument());
    const rowOf = (name: string) => screen.getByText(name).parentElement!.parentElement!;

    // The row label.
    expect(within(rowOf('Old Reached')).queryByText('Not reached yet')).not.toBeInTheDocument();
    expect(within(rowOf('Signed Up')).getByText('Not reached yet')).toBeInTheDocument();

    // The tag count.
    expect(screen.getByRole('button', { name: 'BFA, 1 not reached yet' })).toBeInTheDocument();

    // The filter.
    fireEvent.click(screen.getByText('Filters'));
    fireEvent.click(screen.getByTestId('filter-not-reached'));
    expect(screen.getByText('Signed Up')).toBeInTheDocument();
    expect(screen.queryByText('Old Reached')).not.toBeInTheDocument();
  });
});

describe('Directory — search by relationship fields (#1176)', () => {
  const mockUsers = [
    { id: 'founder-1', data: () => ({ displayName: 'Sarah Founder', role: 'manager' }) },
    { id: 'carer-1',   data: () => ({ displayName: 'Mark Carer',   role: 'manager' }) },
    { id: 'co-1',      data: () => ({ displayName: 'Dana CoCreate', role: 'manager' }) },
  ];

  const mockContactsWithTies = [
    {
      id: 'r1',
      data: () => ({
        name: 'Alpha Contact',
        email: 'alpha@example.com',
        role: 'Student',
        stage: 'Lead',
        spiritualBackground: '',
        tags: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        founders: ['founder-1'],
      }),
    },
    {
      id: 'r2',
      data: () => ({
        name: 'Beta Contact',
        email: 'beta@example.com',
        role: 'Student',
        stage: 'Lead',
        spiritualBackground: '',
        tags: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        carers: ['carer-1'],
      }),
    },
    {
      id: 'r3',
      data: () => ({
        name: 'Gamma Contact',
        email: 'gamma@example.com',
        role: 'Student',
        stage: 'Lead',
        spiritualBackground: '',
        tags: [],
        createdAt: '2026-01-01T00:00:00.000Z',
        coCreators: ['co-1'],
      }),
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    __resetDirectoryFilters();

    vi.mocked(onSnapshot).mockImplementation((ref: any, callback: any) => {
      if (ref?.path === 'contacts') {
        callback({ docs: mockContactsWithTies, size: 3 });
      } else if (ref?.path === 'stages') {
        callback({ docs: mockStages, size: 2 });
      } else if (ref?.path === 'users') {
        callback({ docs: mockUsers, size: 3 });
      } else {
        callback({ docs: [], size: 0 });
      }
      return vi.fn();
    });

    (useAuth as any).mockReturnValue({
      user: { uid: 'u-test', displayName: 'Test User' },
      effectiveUserId: 'u-test',
      role: 'admin',
    });

    (useLayout as any).mockReturnValue({
      openNewContact: vi.fn(),
      setSelectedContact: vi.fn(),
    });
  });

  it('finds a contact when searching by a founder display name', async () => {
    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Alpha Contact')).toBeInTheDocument());

    const searchInput = screen.getByPlaceholderText(/Find someone by name/i);
    fireEvent.change(searchInput, { target: { value: 'Sarah' } });

    expect(screen.getByText('Alpha Contact')).toBeInTheDocument();
    expect(screen.queryByText('Beta Contact')).not.toBeInTheDocument();
    expect(screen.queryByText('Gamma Contact')).not.toBeInTheDocument();
  });

  it('finds a contact when searching by a carer display name', async () => {
    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Beta Contact')).toBeInTheDocument());

    const searchInput = screen.getByPlaceholderText(/Find someone by name/i);
    fireEvent.change(searchInput, { target: { value: 'Mark' } });

    expect(screen.getByText('Beta Contact')).toBeInTheDocument();
    expect(screen.queryByText('Alpha Contact')).not.toBeInTheDocument();
    expect(screen.queryByText('Gamma Contact')).not.toBeInTheDocument();
  });

  it('finds a contact when searching by a co-creator display name', async () => {
    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Gamma Contact')).toBeInTheDocument());

    const searchInput = screen.getByPlaceholderText(/Find someone by name/i);
    fireEvent.change(searchInput, { target: { value: 'Dana' } });

    expect(screen.getByText('Gamma Contact')).toBeInTheDocument();
    expect(screen.queryByText('Alpha Contact')).not.toBeInTheDocument();
    expect(screen.queryByText('Beta Contact')).not.toBeInTheDocument();
  });

  it('search by relationship name is case-insensitive', async () => {
    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Alpha Contact')).toBeInTheDocument());

    const searchInput = screen.getByPlaceholderText(/Find someone by name/i);
    fireEvent.change(searchInput, { target: { value: 'sarah founder' } });

    expect(screen.getByText('Alpha Contact')).toBeInTheDocument();
  });

  it('a contact with no relationship ties is not shown when searching a teammate name', async () => {
    vi.mocked(onSnapshot).mockImplementation((ref: any, callback: any) => {
      if (ref?.path === 'contacts') {
        callback({
          docs: [
            ...mockContactsWithTies,
            {
              id: 'r4',
              data: () => ({
                name: 'Unrelated Contact',
                email: 'unrelated@example.com',
                role: 'Student',
                stage: 'Lead',
                spiritualBackground: '',
                tags: [],
                createdAt: '2026-01-01T00:00:00.000Z',
              }),
            },
          ],
          size: 4,
        });
      } else if (ref?.path === 'stages') {
        callback({ docs: mockStages, size: 2 });
      } else if (ref?.path === 'users') {
        callback({ docs: mockUsers, size: 3 });
      } else {
        callback({ docs: [], size: 0 });
      }
      return vi.fn();
    });

    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Unrelated Contact')).toBeInTheDocument());

    const searchInput = screen.getByPlaceholderText(/Find someone by name/i);
    fireEvent.change(searchInput, { target: { value: 'Sarah' } });

    expect(screen.getByText('Alpha Contact')).toBeInTheDocument();
    expect(screen.queryByText('Unrelated Contact')).not.toBeInTheDocument();
  });

  it('matches word-boundary, not mid-word substrings (#1192)', async () => {
    vi.mocked(onSnapshot).mockImplementation((ref: any, callback: any) => {
      if (ref?.path === 'contacts') {
        callback({
          docs: [
            { id: 'w1', data: () => ({ name: 'Christian Hall', email: 'chris@example.com', role: 'Student', stage: 'Lead', spiritualBackground: 'Christian', tags: [], createdAt: '2026-01-01T00:00:00.000Z' }) },
            { id: 'w2', data: () => ({ name: 'Ian Marks', email: 'ian@example.com', role: 'Student', stage: 'Lead', spiritualBackground: '', tags: [], createdAt: '2026-01-01T00:00:00.000Z' }) },
          ],
          size: 2,
        });
      } else if (ref?.path === 'stages') {
        callback({ docs: mockStages, size: 2 });
      } else if (ref?.path === 'users') {
        callback({ docs: mockUsers, size: 3 });
      } else {
        callback({ docs: [], size: 0 });
      }
      return vi.fn();
    });

    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Christian Hall')).toBeInTheDocument());

    const searchInput = screen.getByPlaceholderText(/Find someone by name/i);
    fireEvent.change(searchInput, { target: { value: 'ian' } });

    expect(screen.getByText('Ian Marks')).toBeInTheDocument();
    expect(screen.queryByText('Christian Hall')).not.toBeInTheDocument();
  });

  it('ranks name matches above relationship-only matches and captions the latter (#1192)', async () => {
    vi.mocked(onSnapshot).mockImplementation((ref: any, callback: any) => {
      if (ref?.path === 'contacts') {
        callback({
          docs: [
            { id: 'n1', data: () => ({ name: 'Julia Bell', email: 'julia@example.com', role: 'Student', stage: 'Lead', spiritualBackground: '', tags: [], createdAt: '2026-01-01T00:00:00.000Z' }) },
            {
              id: 'n2',
              data: () => ({ name: 'Tied Person', email: 'tied@example.com', role: 'Student', stage: 'Lead', spiritualBackground: '', tags: [], createdAt: '2026-01-01T00:00:00.000Z', carers: ['carer-julia'] }),
            },
          ],
          size: 2,
        });
      } else if (ref?.path === 'stages') {
        callback({ docs: mockStages, size: 2 });
      } else if (ref?.path === 'users') {
        callback({
          docs: [
            { id: 'carer-julia', data: () => ({ displayName: 'Julia Worker', role: 'manager' }) },
          ],
          size: 1,
        });
      } else {
        callback({ docs: [], size: 0 });
      }
      return vi.fn();
    });

    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Julia Bell')).toBeInTheDocument());

    const searchInput = screen.getByPlaceholderText(/Find someone by name/i);
    fireEvent.change(searchInput, { target: { value: 'julia' } });

    // The name match and the carer match both show, and the name match comes first.
    expect(screen.getByText('Julia Bell')).toBeInTheDocument();
    expect(screen.getByText('Tied Person')).toBeInTheDocument();
    const nameCard = screen.getByText('Julia Bell');
    const tiedCard = screen.getByText('Tied Person');
    expect(nameCard.compareDocumentPosition(tiedCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The relationship-only hit explains itself with a "matched by" caption.
    expect(screen.getByText('Matched by Julia Worker')).toBeInTheDocument();
  });
});

// The kind segments and chips in the Directory (#1296, ADR 0030).
describe('Directory — the kind of person', () => {
  const kindContacts = [
    { id: 'k1', data: () => ({ name: 'Saint Local', email: 's@example.com', phone: '', role: '', stage: 'Regular', location: '', spiritualBackground: '', tags: [], createdAt: '2026-01-01T00:00:00.000Z', inChurchLife: true, isStudent: false, kindSetBy: 'u1', kindSetAt: '2026-09-23T00:00:00.000Z' }) },
    { id: 'k2', data: () => ({ name: 'Ours Student', email: 'o@example.com', phone: '', role: '', stage: 'Regular', location: '', spiritualBackground: '', tags: [], createdAt: '2026-01-01T00:00:00.000Z', inChurchLife: true, isStudent: true, kindSetBy: 'u1', kindSetAt: '2026-09-23T00:00:00.000Z' }) },
    { id: 'k3', data: () => ({ name: 'Plain Contact', email: 'p@example.com', phone: '', role: '', stage: 'Lead', location: '', spiritualBackground: '', tags: [], createdAt: '2026-01-01T00:00:00.000Z', inChurchLife: false, isStudent: true, kindSetBy: 'u1', kindSetAt: '2026-09-23T00:00:00.000Z' }) },
    { id: 'k4', data: () => ({ name: 'Nobody Sorted', email: 'n@example.com', phone: '', role: '', stage: 'Lead', location: '', spiritualBackground: '', tags: [], createdAt: '2026-01-01T00:00:00.000Z' }) },
  ];

  beforeEach(() => {
    __resetDirectoryFilters();
    (useLayout as any).mockReturnValue({
      openNewContact: vi.fn(),
      setSelectedContact: vi.fn(),
    });
    (useAuth as any).mockReturnValue({
      user: { uid: 'u-test', displayName: 'Test User' },
      effectiveUserId: 'u-test',
      role: 'admin',
      isAdmin: true,
    });
    vi.mocked(onSnapshot).mockImplementation((ref: any, callback: any) => {
      if (ref?.path === 'contacts') callback({ docs: kindContacts, size: kindContacts.length });
      else if (ref?.path === 'stages') callback({ docs: mockStages, size: 2 });
      else callback({ docs: [], size: 0 });
      return vi.fn();
    });
  });

  it('opens on the Contacts segment, which narrows the list to Contacts', async () => {
    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Plain Contact')).toBeInTheDocument());

    expect(screen.getByRole('button', { name: 'Contacts' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'false');
    // The segment is doing the filtering: Local saint and Our own are hidden.
    expect(screen.queryByText('Saint Local')).not.toBeInTheDocument();
    expect(screen.queryByText('Ours Student')).not.toBeInTheDocument();
  });

  it('narrows to one kind when a segment is picked', async () => {
    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Plain Contact')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Local saints' }));

    expect(screen.getByText('Saint Local')).toBeInTheDocument();
    expect(screen.queryByText('Ours Student')).not.toBeInTheDocument();
    expect(screen.queryByText('Plain Contact')).not.toBeInTheDocument();
  });

  it('looks across every kind when a search is typed, whatever segment is on', async () => {
    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Plain Contact')).toBeInTheDocument());

    // The segment is still Contacts, but a search ignores it (#1296).
    const searchInput = screen.getByPlaceholderText(/Find someone by name/i);
    fireEvent.change(searchInput, { target: { value: 'Saint' } });

    expect(screen.getByText('Saint Local')).toBeInTheDocument();
    expect(screen.queryByText('Plain Contact')).not.toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: 'Ours' } });
    expect(screen.getByText('Ours Student')).toBeInTheDocument();
  });

  it('carries a kind chip on every row', async () => {
    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Plain Contact')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'All' }));

    const chips = screen.getAllByTestId('kind-chip').map((el) => el.textContent);
    expect(chips).toContain('Local saint');
    expect(chips).toContain('Our own');
    expect(chips).toContain('Contact');
  });

  it('keeps Not sorted yet in the filter panel, as its own worklist', async () => {
    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Plain Contact')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Filters'));
    const unsorted = screen.getByTestId('filter-unsorted');
    expect(unsorted).toBeInTheDocument();

    fireEvent.click(unsorted);

    expect(screen.getByText('Nobody Sorted')).toBeInTheDocument();
    expect(screen.queryByText('Plain Contact')).not.toBeInTheDocument();
    expect(screen.queryByText('Saint Local')).not.toBeInTheDocument();
  });
});

// #1351: Moving up a year. Next to Not sorted yet, a Full-timer confirms every
// student's year for the new school year — all at once, with exceptions.
describe('Directory — Moving up a year', () => {
  const person = (id: string, name: string, extra: Record<string, unknown>) => ({
    id,
    data: () => ({ name, email: `${id}@example.com`, phone: '', stage: 'Lead', tags: [], createdAt: '2025-09-01T00:00:00.000Z', ...extra }),
  });
  const students = [
    person('m1', 'Fresh Face', { isStudent: true, inChurchLife: false, year: 'Freshman' }),
    person('m2', 'Gap Year', { isStudent: true, inChurchLife: false, year: 'Junior' }),
    person('m3', 'Senior Ours', { isStudent: true, inChurchLife: true, year: 'Senior', kindSetBy: 'u0', kindSetAt: '2025-09-01T00:00:00.000Z' }),
    person('m4', 'Grad Student', { isStudent: true, inChurchLife: false, year: 'Graduate' }),
    person('m5', 'Done Already', { isStudent: true, year: 'Junior', yearConfirmedFor: '2026-27', yearConfirmedBy: 'u0', yearConfirmedAt: '2026-08-02T00:00:00.000Z' }),
    person('m6', 'Local Saint', { isStudent: false, inChurchLife: true }),
  ];

  const seed = (people: Record<string, unknown>[]) => {
    vi.mocked(onSnapshot).mockImplementation((ref: any, callback: any) => {
      if (ref?.path === 'contacts') callback({ docs: people, size: people.length });
      else if (ref?.path === 'stages') callback({ docs: mockStages, size: 2 });
      else callback({ docs: [], size: 0 });
      return vi.fn();
    });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 8, 15, 12, 0));
    __resetDirectoryFilters();
    (useLayout as any).mockReturnValue({ openNewContact: vi.fn(), setSelectedContact: vi.fn() });
    seed(students);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const asFullTimer = () => vi.mocked(useAuth).mockReturnValue({
    user: { uid: 'ft1', email: 'ft@example.com', displayName: 'Full Timer' },
    effectiveUserId: 'ft1', role: 'admin', isAdmin: true,
  } as any);

  const review = async () => {
    render(<Directory />);
    fireEvent.click(await screen.findByRole('button', { name: "Review students' years to confirm" }));
  };

  it('shows the count in a one-line banner at the top for a Full-timer', async () => {
    asFullTimer();
    render(<Directory />);

    const banner = await screen.findByTestId('years-to-confirm-banner');
    expect(banner).toHaveTextContent("4 students' years to confirm");
    expect(within(banner).getByText('Review')).toBeInTheDocument();
  });

  it('says it in the singular for one student', async () => {
    asFullTimer();
    seed([students[0]]);
    render(<Directory />);

    expect(await screen.findByTestId('years-to-confirm-banner')).toHaveTextContent("1 student's year to confirm");
  });

  it('is not shown when every year is confirmed', async () => {
    asFullTimer();
    seed([students[4], students[5]]);
    render(<Directory />);

    await waitFor(() => expect(screen.getByText('Done Already')).toBeInTheDocument());
    expect(screen.queryByTestId('years-to-confirm-banner')).toBeNull();
  });

  it('moves everyone up at once, keeps the exceptions, and graduates a Senior into a Local saint', async () => {
    asFullTimer();
    await review();

    // Four students are unconfirmed for 2026–27; the confirmed one and the
    // non-student are not counted.
    const dialog = screen.getByRole('dialog', { name: 'Moving up a year' });
    expect(within(dialog).queryByText('Done Already')).toBeNull();
    expect(within(dialog).queryByText('Local Saint')).toBeNull();

    const choice = (id: string) => within(dialog).getByTestId(`year-choice-${id}`) as HTMLSelectElement;
    expect(choice('m1').value).toBe('year:Sophomore');
    expect(choice('m3').value).toBe('graduated');
    // A Graduate has no next step, so nothing is chosen for them.
    expect(choice('m4').value).toBe('');

    // The exception: a gap year keeps them where they are.
    fireEvent.change(choice('m2'), { target: { value: 'year:Junior' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm 3' }));

    await waitFor(() => expect(mockCommit).toHaveBeenCalled());
    const writes = Object.fromEntries(mockUpdate.mock.calls.map(([ref, data]) => [ref.id, data]));
    expect(Object.keys(writes).sort()).toEqual(['m1', 'm2', 'm3']);
    expect(writes.m1).toMatchObject({ year: 'Sophomore', yearConfirmedFor: '2026-27' });
    expect(writes.m2).toMatchObject({ yearConfirmedFor: '2026-27' });
    expect(writes.m2).not.toHaveProperty('year');
    // The confirmed-by stamp is cut: confirming writes no who/when.
    expect(writes.m1).not.toHaveProperty('yearConfirmedBy');
    expect(writes.m1).not.toHaveProperty('yearConfirmedAt');
    expect(writes.m2).not.toHaveProperty('yearConfirmedBy');
    expect(writes.m2).not.toHaveProperty('yearConfirmedAt');
    expect(writes.m3).toMatchObject({ isStudent: false, year: '', kindSetBy: 'ft1' });
    expect(writes.m3.kindSetAt).toEqual(expect.any(String));
    expect(writes.m3).not.toHaveProperty('inChurchLife');

    const logged = vi.mocked(logActivity).mock.calls.map(([a]) => a as any);
    expect(logged.find((a) => a.targetId === 'm1')?.description).toBe('year: "Freshman" → "Sophomore"');
    expect(logged.find((a) => a.targetId === 'm3')?.description).toBe('graduated or left school\nkind: "Our own" → "Local saint"');
    expect(logged.find((a) => a.targetId === 'm2')).toBeUndefined();
  });

  it('is not there for a Trainee, in the banner or the filter panel', async () => {
    vi.mocked(useAuth).mockReturnValue({
      user: { uid: 'tr1', displayName: 'Trainee' }, effectiveUserId: 'tr1', role: 'manager', isAdmin: false,
    } as any);
    render(<Directory />);

    await waitFor(() => expect(screen.getByText('Filters')).toBeInTheDocument());
    expect(screen.queryByTestId('years-to-confirm-banner')).toBeNull();

    fireEvent.click(screen.getByText('Filters'));
    expect(screen.getByTestId('filter-unsorted')).toBeInTheDocument();
    expect(screen.queryByText('Years to confirm')).toBeNull();
  });
});

// ── The phone directory at 375×812 (#1762) ──────────────────────────────────
// The list is the screen, and on a phone it is tapped with a thumb while
// walking. These assert the behaviours the critique found missing; layout-only
// changes (the filter sheet, the search row) are checked in the live render.
describe('Directory — the phone list (#1762)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetDirectoryFilters();
    vi.mocked(onSnapshot).mockImplementation((ref: any, callback: any) => {
      if (ref?.path === 'contacts') {
        callback({ docs: mockContacts, size: 3 });
      } else if (ref?.path === 'stages') {
        callback({ docs: mockStages, size: 2 });
      } else {
        callback({ docs: [], size: 0 });
      }
      return vi.fn();
    });

    (useAuth as any).mockReturnValue({
      user: { uid: 'u-test', displayName: 'Test User' },
      effectiveUserId: 'u-test',
      role: 'admin',
    });

    (useLayout as any).mockReturnValue({
      openNewContact: vi.fn(),
      setSelectedContact: vi.fn(),
    });
  });

  it('gives every person row a focusable control that opens them (#1762)', async () => {
    const setSelectedContact = vi.fn();
    (useLayout as any).mockReturnValue({ openNewContact: vi.fn(), setSelectedContact });
    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    // The card is a div with onClick, so without this control a keyboard or
    // screen-reader user has no way to open a person from the list.
    const open = screen.getByRole('button', { name: "Open Alice Johnson's page" });
    fireEvent.click(open);
    expect(setSelectedContact).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1' }));
  });

  it('drops the selection when a filter hides the selected person (#1762)', async () => {
    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    fireEvent.click(screen.getAllByTitle('Select')[0]);
    expect(screen.getByText('1 selected')).toBeInTheDocument();

    // Bob's name does not match Alice, so Alice leaves the list. Bulk Remove
    // must not stay pointed at a row the reader can no longer see.
    fireEvent.change(screen.getByPlaceholderText(/Find someone by name/i), { target: { value: 'Bob' } });

    await waitFor(() => {
      expect(screen.queryByText('1 selected')).not.toBeInTheDocument();
    });
  });

  it('offers a way back out of the no-results state and it clears the search (#1762)', async () => {
    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText(/Find someone by name/i), { target: { value: 'zzzznobody' } });
    expect(screen.getByText('No one matches that just yet')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear search and filters' }));

    expect(screen.queryByText('No one matches that just yet')).not.toBeInTheDocument();
    expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
  });

  it('names the tag filter group and exposes each chip as pressed (#1762)', async () => {
    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    const group = screen.getByRole('group', { name: 'Filter by tag' });
    const chip = within(group).getByRole('button', { name: 'Freshman' });
    expect(chip).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(chip);
    expect(chip).toHaveAttribute('aria-pressed', 'true');
  });

  it('clears the search from inside the field (#1762)', async () => {
    render(<Directory />);
    await waitFor(() => {
      expect(screen.getByText('Alice Johnson')).toBeInTheDocument();
    });

    const input = screen.getByPlaceholderText(/Find someone by name/i);
    fireEvent.change(input, { target: { value: 'Alice' } });
    expect(screen.queryByText('Bob Smith')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(input).toHaveValue('');
    expect(screen.getByText('Bob Smith')).toBeInTheDocument();
  });
});

// The list's order (#1783). The four orders are named as the control names
// them, and the list says its order in words whenever it is not Name.
describe('Directory — the order of the list (#1783)', () => {
  const DAY = 86_400_000;
  const now = Date.now();

  // Four people whose four orders disagree, so a passing assertion cannot be
  // the list's natural order doing the work:
  //   name       Ada, Bo, Cy, Dee
  //   added      Bo (newest), Cy, Ada, Dee (no date)
  //   connected  Cy (2d), Ada (10d), Dee (30d), Bo (never)
  //   longest    Bo, Dee, Ada, Cy
  const orderContacts = [
    { id: 'ord-ada', data: () => ({ name: 'Ada Lovelace', stage: 'Regular', tags: [], createdAt: new Date(now - 200 * DAY).toISOString() }) },
    { id: 'ord-bo', data: () => ({ name: 'Bo Chen', stage: 'Regular', tags: [], createdAt: new Date(now - 1 * DAY).toISOString() }) },
    { id: 'ord-cy', data: () => ({ name: 'Cy Park', stage: 'Regular', tags: [], createdAt: new Date(now - 50 * DAY).toISOString() }) },
    { id: 'ord-dee', data: () => ({ name: 'Dee Ruiz', stage: 'Regular', tags: [] }) },
  ];
  const touchedDaysAgo: Record<string, number> = { 'ord-ada': 10, 'ord-cy': 2, 'ord-dee': 30 };

  const interactions = Object.entries(touchedDaysAgo).map(([id, days]) => ({
    ref: { path: `contacts/${id}/interactions/i-${id}` },
    data: () => ({ content: 'Coffee', createdAt: new Date(now - days * DAY).toISOString() }),
  }));

  const serve = (contactsDocs = orderContacts, interactionDocs = interactions, userDocs: any[] = []) => {
    vi.mocked(onSnapshot).mockImplementation((ref: any, callback: any) => {
      if (ref?.path === 'contacts') {
        callback({ docs: contactsDocs, size: contactsDocs.length });
      } else if (ref?.path === 'stages') {
        callback({ docs: mockStages, size: 2 });
      } else if (ref?.path === 'users') {
        callback({ docs: userDocs, size: userDocs.length });
      } else if (ref?.group === 'interactions') {
        callback({ docs: interactionDocs, size: interactionDocs.length });
      } else {
        callback({ docs: [], size: 0 });
      }
      return vi.fn();
    });
  };

  const namesInOrder = () =>
    screen
      .getAllByRole('button', { name: /^Open .*'s page$/ })
      .map((b) => (b.getAttribute('aria-label') || '').replace(/^Open /, '').replace(/'s page$/, ''));

  const sortSelect = () => screen.getByRole('combobox', { name: 'Sort by' });
  const SORT_LABELS: Record<string, string> = {
    recent: 'Recently connected',
    longest: 'Longest since connected',
    added: 'Recently added',
    name: 'Name',
  };
  const chooseSort = (value: string) => {
    fireEvent.click(sortSelect());
    fireEvent.click(screen.getByRole('option', { name: SORT_LABELS[value] }));
  };

  beforeEach(() => {
    vi.clearAllMocks();
    __resetDirectoryFilters();
    serve();
    (useAuth as any).mockReturnValue({
      user: { uid: 'u-test', displayName: 'Test User' },
      effectiveUserId: 'u-test',
      role: 'admin',
    });
    (useLayout as any).mockReturnValue({
      openNewContact: vi.fn(),
      setSelectedContact: vi.fn(),
    });
  });

  it('opens on Name and says nothing extra, because that is the familiar order', async () => {
    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Ada Lovelace')).toBeInTheDocument());

    expect(sortSelect()).toHaveTextContent('Name');
    expect(namesInOrder()).toEqual(['Ada Lovelace', 'Bo Chen', 'Cy Park', 'Dee Ruiz']);
    expect(screen.queryByTestId('directory-order-note')).not.toBeInTheDocument();
  });

  it('sorts by longest since connected, with anyone never reached at the top', async () => {
    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Ada Lovelace')).toBeInTheDocument());

    chooseSort('longest');

    expect(namesInOrder()).toEqual(['Bo Chen', 'Dee Ruiz', 'Ada Lovelace', 'Cy Park']);
    // Never reached reads as "not reached yet" on Bo's card, not as "connected today".
    expect(screen.getAllByText('Not reached yet').length).toBeGreaterThan(0);
  });

  it('sorts by recently connected, most recent first', async () => {
    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Ada Lovelace')).toBeInTheDocument());

    chooseSort('recent');

    expect(namesInOrder()).toEqual(['Cy Park', 'Ada Lovelace', 'Dee Ruiz', 'Bo Chen']);
  });

  it('sorts by recently added, newest first', async () => {
    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Ada Lovelace')).toBeInTheDocument());

    chooseSort('added');

    expect(namesInOrder()).toEqual(['Bo Chen', 'Cy Park', 'Ada Lovelace', 'Dee Ruiz']);
  });

  it('states the order in words whenever it is not the default (#1783)', async () => {
    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Ada Lovelace')).toBeInTheDocument());

    chooseSort('longest');
    expect(screen.getByTestId('directory-order-note')).toHaveTextContent('Longest since you last connected first.');

    chooseSort('added');
    expect(screen.getByTestId('directory-order-note')).toHaveTextContent('Newest first.');

    chooseSort('recent');
    expect(screen.getByTestId('directory-order-note')).toHaveTextContent('Most recently connected first.');

    chooseSort('name');
    expect(screen.queryByTestId('directory-order-note')).not.toBeInTheDocument();
  });

  it('gives the sort its own accessible name and a 44px target, without opening Filters', async () => {
    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Ada Lovelace')).toBeInTheDocument());

    const control = sortSelect();
    await waitFor(() => expect(control).toBeVisible());
    // Visible without opening the Filters panel, as the current choice must be.
    expect(screen.queryByText('Narrow it down')).not.toBeInTheDocument();
    expect(control.closest('[data-testid="directory-sort"]')).toHaveClass('min-h-[44px]');
  });

  it('keeps a name match above a relationship-only match whatever order is chosen (#1192, #1783)', async () => {
    serve(
      [
        { id: 'n1', data: () => ({ name: 'Julia Bell', email: 'julia@example.com', stage: 'Lead', tags: [], createdAt: new Date(now - 400 * DAY).toISOString() }) },
        { id: 'n2', data: () => ({ name: 'Tied Person', email: 'tied@example.com', stage: 'Lead', tags: [], createdAt: new Date(now - 1 * DAY).toISOString(), carers: ['carer-julia'] }) },
      ] as any,
      [],
      [{ id: 'carer-julia', data: () => ({ displayName: 'Julia Worker', role: 'manager' }) }],
    );
    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Julia Bell')).toBeInTheDocument());

    chooseSort('added');
    fireEvent.change(screen.getByPlaceholderText(/Find someone by name/i), { target: { value: 'julia' } });

    // Newest-first would put Tied Person on top; the name match still leads.
    expect(namesInOrder()).toEqual(['Julia Bell', 'Tied Person']);
  });

  it('remembers the chosen order across an open-then-close contact detail cycle (#1783)', async () => {
    const { unmount } = render(<Directory />);
    await waitFor(() => expect(screen.getByText('Ada Lovelace')).toBeInTheDocument());

    chooseSort('longest');
    expect(namesInOrder()[0]).toBe('Bo Chen');

    unmount();
    render(<Directory />);
    await waitFor(() => expect(screen.getByText('Ada Lovelace')).toBeInTheDocument());

    expect(sortSelect()).toHaveTextContent('Longest since connected');
    expect(namesInOrder()).toEqual(['Bo Chen', 'Dee Ruiz', 'Ada Lovelace', 'Cy Park']);
  });
});
