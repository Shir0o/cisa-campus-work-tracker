import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { addDoc } from 'firebase/firestore';
import SignUp, { INTERESTS, YEARS, GENDERS, SPIRITUAL_BACKGROUNDS } from '../views/SignUp';
import React from 'react';

// Mock dependencies
const mockNavigate = vi.fn();
vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db, path) => ({ path })),
  query: vi.fn((ref) => ref),
  orderBy: vi.fn(),
  limit: vi.fn(),
  onSnapshot: vi.fn((ref, callback) => {
    callback({ docs: [], size: 0 });
    return vi.fn();
  }),
  getDocs: vi.fn(() =>
    Promise.resolve({
      empty: false,
      docs: [{ data: () => ({ label: 'Lead' }) }],
    }),
  ),
  addDoc: vi.fn(() => Promise.resolve({ id: 'new-doc-id' })),
  doc: vi.fn((_db, path, id) => ({ path, id })),
  serverTimestamp: vi.fn(() => 'mock-timestamp'),
}));

vi.mock('../lib/firebase', () => ({
  db: {},
  handleFirestoreError: vi.fn(),
  OperationType: { CREATE: 'CREATE' },
  logActivity: vi.fn(),
}));

const STAFF_AUTH = {
  user: { uid: 'ft-123', displayName: 'Staff Tester', email: 'staff@test.com' },
  role: 'admin',
  isManager: true,
  isApproved: true,
};
const authState = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));

vi.mock('../components/AuthProvider', () => ({
  useAuth: () => authState.current ?? STAFF_AUTH,
}));

const mockSetSeason = vi.fn();
const mockResetSeason = vi.fn();
const mockToggleClubRush = vi.fn();
const mockToggleBfa = vi.fn();

const seasonState = vi.hoisted(() => ({ isAuto: true, clubRush: false }));

vi.mock('../lib/seasons', () => ({
  SEASON_ORDER: ['spring', 'summer', 'fall', 'winter'],
  SEASONS: {
    spring: { id: 'spring', label: 'Spring', tone: 'sage', blurb: '' },
    summer: { id: 'summer', label: 'Summer', tone: 'amber', blurb: '' },
    fall: { id: 'fall', label: 'Fall', tone: 'accent', blurb: '' },
    winter: { id: 'winter', label: 'Winter', tone: 'teal', blurb: '' },
  },
  seasonYear: () => '26',
  useSeason: () => ({
    autoId: 'summer',
    activeId: 'summer',
    active: { id: 'summer', label: 'Summer', tone: 'amber', blurb: '' },
    isAuto: seasonState.isAuto,
    clubRush: seasonState.clubRush,
    label: "Summer '26",
    tags: ["Summer '26"],
    setSeason: mockSetSeason,
    resetSeason: mockResetSeason,
    toggleClubRush: mockToggleClubRush,
    toggleBfa: mockToggleBfa,
  }),
  getAutoSemesterAndSchoolYearTags: () => ['Summer 2026', '2026-27'],
}));

describe('SignUp View Constants', () => {
  it('includes Home fellowship and Bible study in INTERESTS, and excludes removed options', () => {
    expect(INTERESTS).toContain('Home fellowship');
    expect(INTERESTS).toContain('Bible study');
    expect(INTERESTS).toContain('Outreach/Gospel');
    expect(INTERESTS).toContain('Group activities/outings');
    expect(INTERESTS).not.toContain('Outreach');
    expect(INTERESTS).not.toContain('Gospel');
    expect(INTERESTS).not.toContain('Friday gathering');
    expect(INTERESTS).not.toContain('Small group');
    expect(INTERESTS).not.toContain('Worship team');
  });

  it('includes Other in YEARS', () => {
    expect(YEARS).toContain('Other');
  });

  it('provides GENDERS options', () => {
    expect(GENDERS).toEqual(['Male', 'Female', 'Other']);
  });

  it('provides SPIRITUAL_BACKGROUNDS options', () => {
    expect(SPIRITUAL_BACKGROUNDS.length).toBeGreaterThanOrEqual(5);
  });
});

function passAgeGate(age = '20') {
  fireEvent.change(screen.getByLabelText(/your age/i), { target: { value: age } });
  fireEvent.click(screen.getByRole('button', { name: /^continue$/i }));
}

function renderWithAge(props: React.ComponentProps<typeof SignUp> = {}) {
  const utils = render(<SignUp {...props} />);
  passAgeGate();
  return utils;
}

describe('SignUp neutral age gate (COPPA)', () => {
  it('asks age first and hides personal fields until passed', () => {
    render(<SignUp />);
    expect(screen.getByText('First, how old are you?')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('e.g. Naomi Park')).not.toBeInTheDocument();
  });

  it('blocks under-13 visitors with a neutral message and collects nothing', () => {
    render(<SignUp />);
    fireEvent.change(screen.getByLabelText(/your age/i), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: /^continue$/i }));
    expect(screen.getByText(/not able to accept sign-ups from anyone under 13/i)).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('e.g. Naomi Park')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Send it/i })).not.toBeInTheDocument();
  });

  it('rejects invalid input and lets 13+ continue to the form', () => {
    render(<SignUp />);
    fireEvent.click(screen.getByRole('button', { name: /^continue$/i }));
    expect(screen.getByText('Please enter your age as a whole number.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/your age/i), { target: { value: '13' } });
    fireEvent.click(screen.getByRole('button', { name: /^continue$/i }));
    expect(screen.getByText('Tell us about you.')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('e.g. Naomi Park')).toBeInTheDocument();
  });
});

describe('SignUp View', () => {
  const fetchMock = vi.fn(() => Promise.resolve({ ok: true, status: 200 }));
  beforeEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    fetchMock.mockImplementation(() => Promise.resolve({ ok: true, status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
  });

  it('renders single-step form with all primary inputs and chips', () => {
    renderWithAge();

    expect(screen.getByText('Tell us about you.')).toBeInTheDocument();
    expect(screen.getByText('Just the basics. Fields marked with * are required.')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('e.g. Naomi Park')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('(___) ___-____')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('you@umail.edu')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Male' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Freshman' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Major/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Home fellowship' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bible study' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Outreach/Gospel' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Group activities/outings' })).toBeInTheDocument();
  });

  it('renders staff preview strip when viewed by staff', () => {
    renderWithAge();
    expect(screen.getByText(/Tagging sign-ups for/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Club rush/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /BFA/i }));
    expect(mockToggleBfa).toHaveBeenCalled();
  });

  it('hides the staff strip from a signed-out visitor (Sentry CAMPUS-TRACKER-WEB-4)', () => {
    authState.current = { user: null, role: null, isManager: false, isApproved: false };
    try {
      renderWithAge();
      expect(screen.queryByText(/Tagging sign-ups for/i)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Club rush/i })).not.toBeInTheDocument();
    } finally {
      authState.current = null;
    }
  });

  it('hides the staff strip from an unapproved manager', () => {
    authState.current = { ...STAFF_AUTH, role: 'manager', isManager: true, isApproved: false };
    try {
      renderWithAge();
      expect(screen.queryByText(/Tagging sign-ups for/i)).not.toBeInTheDocument();
    } finally {
      authState.current = null;
    }
  });

  it('fills all fields and submits successfully in one step', async () => {
    renderWithAge();

    // Name
    fireEvent.change(screen.getByPlaceholderText('e.g. Naomi Park'), {
      target: { value: 'Jane Doe' },
    });

    // Gender chip
    fireEvent.click(screen.getByRole('button', { name: 'Female' }));

    // Year chip
    fireEvent.click(screen.getByRole('button', { name: 'Freshman' }));

    // Major select
    fireEvent.change(screen.getByLabelText(/Major/i), {
      target: { value: 'Computer Science' },
    });

    // Phone & Email
    fireEvent.change(screen.getByPlaceholderText('(___) ___-____'), {
      target: { value: '123-456-7890' },
    });
    fireEvent.change(screen.getByPlaceholderText('you@umail.edu'), {
      target: { value: 'jane@example.com' },
    });

    // Faith background chip
    fireEvent.click(screen.getByRole('button', { name: 'Exploring faith' }));

    // Interests chips (including Home fellowship and Bible study)
    fireEvent.click(screen.getByRole('button', { name: 'Home fellowship' }));
    fireEvent.click(screen.getByRole('button', { name: 'Bible study' }));

    // Optional textareas
    fireEvent.change(
      screen.getByPlaceholderText(/Totally optional. Only approved ministry staff see this./i),
      { target: { value: 'Pray for exams' } },
    );
    fireEvent.change(
      screen.getByPlaceholderText(/Allergies, schedule conflicts, questions…/i),
      { target: { value: 'No allergies' } },
    );

    // Submit
    const submitBtn = screen.getByRole('button', { name: /Send it/i });
    expect(submitBtn).not.toBeDisabled();
    fireEvent.click(submitBtn);

    await waitFor(() => expect(addDoc).toHaveBeenCalled());

    // Confirmation Screen
    expect(await screen.findByText(/Thank you for signing up, Jane\./i)).toBeInTheDocument();
    expect(screen.getByText(/We will be in contact!/i)).toBeInTheDocument();

    // Verify submitted document payload
    const contactArg = (addDoc as any).mock.calls.find(
      (c: any[]) => c[1] && Array.isArray(c[1].tags),
    )?.[1];
    expect(contactArg?.name).toBe('Jane Doe');
    expect(contactArg?.gender).toBe('Female');
    expect(contactArg?.year).toBe('Freshman');
    expect(contactArg?.major).toBe('Computer Science');
    expect(contactArg?.phone).toBe('123-456-7890');
    expect(contactArg?.email).toBe('jane@example.com');
    expect(contactArg?.spiritualBackground).toBe('Exploring');
    expect(contactArg?.interests).toEqual(['Home fellowship', 'Bible study']);
    expect(contactArg?.prayerRequest).toBe('Pray for exams');
    expect(contactArg?.notes).toBe('No allergies');
    expect(contactArg?.stage).toBe('');
    expect(contactArg?.createdBy).toBe('ft-123');
    expect(contactArg?.createdByName).toBe('Staff Tester');
    // #1152: a stranger's submission may never assert membership — always a
    // Contact (a student, not in the church life), with no decision stamp.
    expect(contactArg?.isStudent).toBe(true);
    expect(contactArg?.inChurchLife).toBe(false);
    expect(contactArg?.kindSetBy).toBeUndefined();
    expect(contactArg?.kindSetAt).toBeUndefined();
    expect(contactArg?.tags).toEqual(
      expect.arrayContaining(['New Sign Up', 'Summer 2026']),
    );
  });

  it('validates required fields on submission attempt if button is clicked', async () => {
    renderWithAge();

    const submitBtn = screen.getByRole('button', { name: /Send it/i });
    expect(submitBtn).toBeDisabled();

    // Fill name only
    fireEvent.change(screen.getByPlaceholderText('e.g. Naomi Park'), {
      target: { value: 'Incomplete User' },
    });
    expect(submitBtn).toBeDisabled();
  });

  it('supports reset form via "Add another"', async () => {
    renderWithAge();

    fireEvent.change(screen.getByPlaceholderText('e.g. Naomi Park'), {
      target: { value: 'Alex Smith' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Male' }));
    fireEvent.click(screen.getByRole('button', { name: 'Junior' }));
    fireEvent.change(screen.getByLabelText(/Major/i), {
      target: { value: 'Biology' },
    });
    fireEvent.change(screen.getByPlaceholderText('(___) ___-____'), {
      target: { value: '555-1234' },
    });
    fireEvent.change(screen.getByPlaceholderText('you@umail.edu'), {
      target: { value: 'alex@umail.edu' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Home fellowship' }));

    fireEvent.click(screen.getByRole('button', { name: /Send it/i }));

    expect(await screen.findByText(/Thank you for signing up, Alex\./i)).toBeInTheDocument();

    // Click "Add another" — a fresh sign-up starts at the age gate again.
    fireEvent.click(screen.getByRole('button', { name: /Add another/i }));
    expect(screen.getByText('First, how old are you?')).toBeInTheDocument();
    passAgeGate();
    expect(screen.getByText('Tell us about you.')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('e.g. Naomi Park')).toHaveValue('');
  });

  it('handles cancel button and triggers onBack or navigate', () => {
    const onBack = vi.fn();
    renderWithAge({ onBack });

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onBack).toHaveBeenCalled();
  });

  it('silently ignores honeypot submissions without Firestore write', async () => {
    renderWithAge();

    fireEvent.change(screen.getByPlaceholderText('e.g. Naomi Park'), {
      target: { value: 'Bot User' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Female' }));
    fireEvent.click(screen.getByRole('button', { name: 'Senior' }));
    fireEvent.change(screen.getByLabelText(/Major/i), {
      target: { value: 'Music' },
    });
    fireEvent.change(screen.getByPlaceholderText('(___) ___-____'), {
      target: { value: '555-0000' },
    });
    fireEvent.change(screen.getByPlaceholderText('you@umail.edu'), {
      target: { value: 'bot@spam.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Home fellowship' }));

    // Fill botField
    const botInput = document.getElementById('botField') as HTMLInputElement;
    fireEvent.change(botInput, { target: { value: 'I am spam' } });

    fireEvent.click(screen.getByRole('button', { name: /Send it/i }));

    expect(await screen.findByText(/Thank you for signing up, Bot\./i)).toBeInTheDocument();
    expect(addDoc).not.toHaveBeenCalled();
  });

  it('renders mobile layout branch without error', () => {
    renderWithAge({ isMobile: true });
    expect(screen.getByText("Hey — we'd love to know you.")).toBeInTheDocument();
    expect(screen.getByPlaceholderText('e.g. Naomi Park')).toBeInTheDocument();
  });

  it('switches to the mobile layout when the viewport shrinks', () => {
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 600, configurable: true });
    renderWithAge();

    fireEvent(window, new Event('resize'));
    expect(screen.getByText("Hey — we'd love to know you.")).toBeInTheDocument();

    Object.defineProperty(window, 'innerWidth', { value: originalWidth, configurable: true });
  });

  it('navigates home when back is pressed without an onBack handler', () => {
    renderWithAge();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mockNavigate).toHaveBeenCalledWith('/');
  });

  it('deselects chips when clicked twice', async () => {
    renderWithAge();

    // Toggle gender chip on then off
    const maleChip = screen.getByRole('button', { name: 'Male' });
    fireEvent.click(maleChip);
    fireEvent.click(maleChip);

    // Toggle year chip on then off
    const gradChip = screen.getByRole('button', { name: 'Graduate' });
    fireEvent.click(gradChip);
    fireEvent.click(gradChip);

    // Toggle faith background on then off
    const catholicChip = screen.getByRole('button', { name: 'Catholic' });
    fireEvent.click(catholicChip);
    fireEvent.click(catholicChip);

    // Toggle interest chip on then off
    const prayerGroupChip = screen.getByRole('button', { name: 'Prayer group' });
    fireEvent.click(prayerGroupChip);
    fireEvent.click(prayerGroupChip);

    expect(screen.getByRole('button', { name: /Send it/i })).toBeDisabled();
  });

  it('shows an inline "Other" year input, requires its text, and saves the typed year', async () => {
    renderWithAge();

    expect(screen.queryByPlaceholderText(/gap year, post-grad/i)).not.toBeInTheDocument();

    // Gender and Year each have an "Other" chip; the year one comes second in DOM order.
    const otherChips = screen.getAllByRole('button', { name: 'Other' });
    fireEvent.click(otherChips[1]);

    const otherInput = screen.getByPlaceholderText(/gap year, post-grad/i);
    expect(otherInput).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('e.g. Naomi Park'), {
      target: { value: 'Gap Gaby' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Female' }));
    fireEvent.change(screen.getByLabelText(/Major/i), {
      target: { value: 'Film Studies' },
    });
    fireEvent.change(screen.getByPlaceholderText('(___) ___-____'), {
      target: { value: '555-7777' },
    });
    fireEvent.change(screen.getByPlaceholderText('you@umail.edu'), {
      target: { value: 'gaby@umail.edu' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Home fellowship' }));

    const submitBtn = screen.getByRole('button', { name: /Send it/i });
    expect(submitBtn).toBeDisabled();

    fireEvent.change(otherInput, { target: { value: 'Gap year' } });
    expect(submitBtn).not.toBeDisabled();

    fireEvent.click(submitBtn);

    await waitFor(() => expect(addDoc).toHaveBeenCalled());
    const contactArg = (addDoc as any).mock.calls.find(
      (c: any[]) => c[1] && Array.isArray(c[1].tags),
    )?.[1];
    expect(contactArg?.year).toBe('Gap year');
    expect(contactArg?.major).toBe('Film Studies');
  });

  it('calls onSubmitted for honeypot submissions and keeps them off Firestore', async () => {
    const onSubmitted = vi.fn();
    renderWithAge({ onSubmitted });

    fireEvent.change(screen.getByPlaceholderText('e.g. Naomi Park'), {
      target: { value: 'Honey Bot' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Female' }));
    fireEvent.click(screen.getByRole('button', { name: 'Junior' }));
    fireEvent.change(screen.getByLabelText(/Major/i), {
      target: { value: 'Biology' },
    });
    fireEvent.change(screen.getByPlaceholderText('(___) ___-____'), {
      target: { value: '555-4321' },
    });
    fireEvent.change(screen.getByPlaceholderText('you@umail.edu'), {
      target: { value: 'honey@spam.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Home fellowship' }));

    fireEvent.change(document.getElementById('botField') as HTMLInputElement, {
      target: { value: 'spam' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Send it/i }));

    expect(await screen.findByText(/Thank you for signing up, Honey\./i)).toBeInTheDocument();
    expect(addDoc).not.toHaveBeenCalled();
    expect(onSubmitted).toHaveBeenCalledWith('Honey Bot');
  });

  it('calls onSubmitted after the confirmation delay on a real submit', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const onSubmitted = vi.fn();
      renderWithAge({ onSubmitted });

      fireEvent.change(screen.getByPlaceholderText('e.g. Naomi Park'), {
        target: { value: 'Timed Jane' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Female' }));
      fireEvent.click(screen.getByRole('button', { name: 'Freshman' }));
      fireEvent.change(screen.getByLabelText(/Major/i), {
        target: { value: 'Economics' },
      });
      fireEvent.change(screen.getByPlaceholderText('(___) ___-____'), {
        target: { value: '555-9999' },
      });
      fireEvent.change(screen.getByPlaceholderText('you@umail.edu'), {
        target: { value: 'timed@umail.edu' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Bible study' }));

      fireEvent.click(screen.getByRole('button', { name: /Send it/i }));

      await act(async () => {
        await Promise.resolve();
      });

      expect(screen.getByText(/Thank you for signing up, Timed\./i)).toBeInTheDocument();
      expect(onSubmitted).not.toHaveBeenCalled();
      act(() => {
        vi.advanceTimersByTime(1800);
      });
      expect(onSubmitted).toHaveBeenCalledWith('Timed Jane');
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks the server to tell the Full-timers, and never writes a notification itself', async () => {
    (addDoc as any).mockResolvedValueOnce({ id: 'contact-xyz' });

    renderWithAge();
    fireEvent.change(screen.getByPlaceholderText('e.g. Naomi Park'), {
      target: { value: 'Server Sam' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Male' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sophomore' }));
    fireEvent.change(screen.getByLabelText(/Major/i), {
      target: { value: 'Economics' },
    });
    fireEvent.change(screen.getByPlaceholderText('(___) ___-____'), {
      target: { value: '555-8888' },
    });
    fireEvent.change(screen.getByPlaceholderText('you@umail.edu'), {
      target: { value: 'sam@umail.edu' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Outreach/Gospel' }));
    fireEvent.click(screen.getByRole('button', { name: /Send it/i }));

    expect(await screen.findByText(/Thank you for signing up, Server\./i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/signup-notify',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ contactId: 'contact-xyz' }) }),
    );
    const notificationWrites = (addDoc as any).mock.calls.filter(
      (c: any[]) => c[1] && c[1].userId === 'ALL_ADMINS',
    );
    expect(notificationWrites).toHaveLength(0);
  });

  it('continues to the confirmation screen when the admin broadcast fails', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    (addDoc as any).mockResolvedValueOnce({ id: 'contact-id' });
    fetchMock.mockImplementationOnce(() => Promise.reject(new Error('notify down')));

    renderWithAge();
    fireEvent.change(screen.getByPlaceholderText('e.g. Naomi Park'), {
      target: { value: 'No Notify' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Male' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sophomore' }));
    fireEvent.change(screen.getByLabelText(/Major/i), {
      target: { value: 'Economics' },
    });
    fireEvent.change(screen.getByPlaceholderText('(___) ___-____'), {
      target: { value: '555-8888' },
    });
    fireEvent.change(screen.getByPlaceholderText('you@umail.edu'), {
      target: { value: 'nonotify@umail.edu' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Outreach/Gospel' }));

    fireEvent.click(screen.getByRole('button', { name: /Send it/i }));

    expect(await screen.findByText(/Thank you for signing up, No\./i)).toBeInTheDocument();
    expect(consoleSpy).toHaveBeenCalledWith('Failed to broadcast admin notification:', expect.any(Error));
    consoleSpy.mockRestore();
  });

  it('reports contact creation failures through handleFirestoreError', async () => {
    const { handleFirestoreError } = await import('../lib/firebase');
    (addDoc as any).mockRejectedValueOnce(new Error('write blocked'));

    renderWithAge();
    fireEvent.change(screen.getByPlaceholderText('e.g. Naomi Park'), {
      target: { value: 'Failing Fred' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Male' }));
    fireEvent.click(screen.getByRole('button', { name: 'Junior' }));
    fireEvent.change(screen.getByLabelText(/Major/i), {
      target: { value: 'Math' },
    });
    fireEvent.change(screen.getByPlaceholderText('(___) ___-____'), {
      target: { value: '555-7777' },
    });
    fireEvent.change(screen.getByPlaceholderText('you@umail.edu'), {
      target: { value: 'fred@umail.edu' },
    });
    fireEvent.click(screen.getByRole('button', { name: '1:1 mentorship' }));

    fireEvent.click(screen.getByRole('button', { name: /Send it/i }));

    await waitFor(() => expect(handleFirestoreError).toHaveBeenCalled());
    expect(handleFirestoreError).toHaveBeenCalledWith(
      expect.any(Error),
      'CREATE',
      'contacts',
    );
  });

  it('lets staff override the season, reset it, and toggle club rush', () => {
    const { container } = renderWithAge();

    const seasonSelect = container.querySelector('.su-admin-sel')!;
    fireEvent.change(seasonSelect, { target: { value: 'fall' } });
    expect(mockSetSeason).toHaveBeenCalledWith('fall');

    fireEvent.click(screen.getByRole('button', { name: /Club rush/i }));
    expect(mockToggleClubRush).toHaveBeenCalled();
  });

  it('shows the season reset button and the club-rush strip when those modes are active', () => {
    seasonState.isAuto = false;
    seasonState.clubRush = true;

    const { container } = renderWithAge();

    fireEvent.click(screen.getByRole('button', { name: /reset/i }));
    expect(mockResetSeason).toHaveBeenCalled();

    expect(screen.getByText(/intake · club rush/i)).toBeInTheDocument();
    expect(container.querySelector('.su-admin-toggle.on')).toBeTruthy();

    seasonState.isAuto = true;
    seasonState.clubRush = false;
  });

  it('names the next missing required field and flags an invalid email inline', () => {
    renderWithAge();

    const guidance = () => screen.getByRole('status');
    const sendIt = () => screen.getByRole('button', { name: /Send it/i });

    expect(guidance()).toHaveTextContent('7 required fields left — next: your full name.');
    expect(sendIt()).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText('e.g. Naomi Park'), {
      target: { value: 'Grace Lee' },
    });
    expect(guidance()).toHaveTextContent('6 required fields left — next: your gender.');

    fireEvent.click(screen.getByRole('button', { name: 'Female' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sophomore' }));
    fireEvent.change(screen.getByLabelText(/Major/i), {
      target: { value: 'Nursing' },
    });
    fireEvent.change(screen.getByPlaceholderText('(___) ___-____'), {
      target: { value: '555-0101' },
    });
    expect(guidance()).toHaveTextContent('2 required fields left — next: your email.');

    // A non-empty, invalid email is called out under the field once it is
    // blurred — never only in the banner at the top of the mobile form.
    const emailInput = screen.getByPlaceholderText('you@umail.edu');
    fireEvent.change(emailInput, { target: { value: 'grace@' } });
    fireEvent.blur(emailInput);

    expect(screen.getByText('Enter a valid email address.')).toBeInTheDocument();
    expect(emailInput).toHaveAttribute('aria-invalid', 'true');
    expect(guidance()).toHaveTextContent('2 required fields left — next: a valid email address.');
    expect(sendIt()).toBeDisabled();

    fireEvent.change(emailInput, { target: { value: 'grace@umail.edu' } });
    expect(screen.queryByText('Enter a valid email address.')).not.toBeInTheDocument();
    expect(guidance()).toHaveTextContent('1 required field left — next: at least one interest.');

    fireEvent.click(screen.getByRole('button', { name: 'Bible study' }));
    expect(guidance()).toHaveTextContent('Ready to send.');
    expect(sendIt()).not.toBeDisabled();
  });
});

describe('SignUp View accessibility', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reflects toggle state on every chip group with aria-pressed', () => {
    renderWithAge();

    const gender = screen.getByRole('button', { name: 'Male' });
    expect(gender).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(gender);
    expect(gender).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(gender);
    expect(gender).toHaveAttribute('aria-pressed', 'false');

    const year = screen.getByRole('button', { name: 'Freshman' });
    expect(year).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(year);
    expect(year).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(year);
    expect(year).toHaveAttribute('aria-pressed', 'false');

    const faith = screen.getByRole('button', { name: 'Exploring faith' });
    expect(faith).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(faith);
    expect(faith).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(faith);
    expect(faith).toHaveAttribute('aria-pressed', 'false');

    const interest = screen.getByRole('button', { name: 'Bible study' });
    expect(interest).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(interest);
    expect(interest).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(interest);
    expect(interest).toHaveAttribute('aria-pressed', 'false');
  });

  it('labels every chip group as a named group', () => {
    renderWithAge();

    expect(screen.getByRole('group', { name: /^Gender/ })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: /^Year/ })).toBeInTheDocument();
    expect(
      screen.getByRole('group', { name: /^Where are you with faith right now\?/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('group', { name: /^What are you drawn to\?/ })).toBeInTheDocument();
  });

  it('gives the "Other" year input an accessible label', () => {
    renderWithAge();

    expect(screen.queryByLabelText('Specify your year')).not.toBeInTheDocument();

    // Gender and Year each have an "Other" chip; the year one comes second in DOM order.
    fireEvent.click(screen.getAllByRole('button', { name: 'Other' })[1]);

    const otherInput = screen.getByLabelText('Specify your year');
    expect(otherInput).toHaveAttribute('id', 'signup-year-other');
  });

  it('declares autocomplete hints for name, phone, and email', () => {
    renderWithAge();

    expect(document.getElementById('signup-name')).toHaveAttribute('autocomplete', 'name');
    expect(document.getElementById('signup-phone')).toHaveAttribute('autocomplete', 'tel');
    expect(document.getElementById('signup-email')).toHaveAttribute('autocomplete', 'email');
  });
});

describe('SignUp privacy copy', () => {
  it('replaces absolute promises with policy-aligned sharing language', () => {
    renderWithAge();
    expect(screen.queryByText(/never share them/i)).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/We hold these confidentially/i)).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText(/Only approved ministry staff see this/i)).toBeInTheDocument();
    expect(screen.getAllByText(/approved ministry staff for care and coordination/i).length).toBeGreaterThan(0);
  });
});
