import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SemesterReview from '../views/SemesterReview';
import { todayISO } from '../lib/board';
import { termTag, termForDay, termWindow, termLabel, previousTerm } from '../lib/semesterReview';

vi.mock('../lib/firebase', () => ({
  db: {},
  auth: {},
  handleFirestoreError: vi.fn(),
  OperationType: { LIST: 'list', CREATE: 'create' },
}));

vi.mock('../components/AuthProvider', () => ({
  useAuth: () => ({ user: { uid: 'u-tony' }, effectiveUserName: 'Tony' }),
}));

vi.mock('../lib/announcements', () => ({
  useTeamUsers: () => [
    { uid: 'u-kevin', displayName: 'Kevin', role: 'admin', approved: true },
    { uid: 'u-tony', displayName: 'Tony', role: 'admin', approved: true },
    { uid: 'u-trainee', displayName: 'Trina', role: 'manager', approved: true },
  ],
}));

vi.mock('../lib/data/board', () => ({ boardDocsQuery: vi.fn(() => ({})) }));
vi.mock('firebase/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase/firestore')>()),
  getDocs: vi.fn(async () => ({ docs: boardPages.map((p) => ({ id: p.id, data: () => p })) })),
}));

const saveReviewNote = vi.fn().mockResolvedValue(undefined);
const saveReviewList = vi.fn().mockResolvedValue(undefined);
const importReviewNotes = vi.fn().mockResolvedValue(undefined);
const saveReviewSection = vi.fn().mockResolvedValue(undefined);
const importReviewSections = vi.fn().mockResolvedValue(undefined);
const boardPages = [
  {
    id: 'old-review',
    date: '2026-06-16',
    title: 'Team review - College students',
    md: '## Kevin\n\n**Ola P**\n\n- Transferring\n- **Burden**: come to Bible study\n',
  },
  {
    id: 'old-learnings',
    date: '2026-06-20',
    title: 'Team review - Learnings',
    md: '1. **Coordination**\n   - Plan on Mondays\n2. **College students**\n   - see the other page\n3. **Campus**\n   - More singing\n',
  },
];
const freezeReviewToBoard = vi.fn().mockResolvedValue('page-1');
let notesCallback: ((notes: Record<string, { burden: string; howItWent: string }>) => void) | null = null;

vi.mock('../lib/data/semesterReview', () => ({
  loadReviewData: vi.fn(async () => {
    const tag = termTag(termForDay(todayISO()));
    // The term's first day, so the contact falls in the window all year round.
    const day = termWindow(termForDay(todayISO())).start;
    return {
      contacts: [
        { id: 's1', name: 'Sam Rivera', stage: 'Regular', tags: [tag], isStudent: true, carers: ['u-kevin'] },
        { id: 's2', name: 'Tia Moss', stage: 'Regular', tags: [tag], isStudent: true },
        { id: 's3', name: 'Ola Penn', stage: 'Regular', tags: [tag], isStudent: true },
        { id: 'p4', name: 'Uma Reyes', stage: '', tags: [], isStudent: false },
      ],
      interactions: [
        { id: 'i1', contactId: 's1', dateTime: `${day}T10:00:00`, type: 'meeting', userId: 'u-kevin' },
        { id: 'i2', contactId: 's2', dateTime: `${day}T11:00:00`, type: 'call', userId: 'u-trainee' },
      ],
      gatherings: [
        { id: 'g1', name: 'Bible Study', date: day, rhythmId: 'r-bs', attendance: { present: ['s1', 's3'], absent: [] } },
        { id: 'g2', name: 'Hall cleaning', date: day, attendance: { present: ['p4'], absent: [] } },
      ],
      rhythms: [{ id: 'r-bs', name: 'Bible Study', cadence: { type: 'weekly', days: [2] }, location: 'Library', roster: [] }],
      stages: [{ id: 'st', label: 'Regular', color: 'bg-board-slate', order: 0 }],
    };
  }),
  subscribeReviewNotes: vi.fn((_db, termKey: string, cb) => {
    const now = termForDay(todayISO());
    const last = previousTerm(now);
    if (termKey === `${now.season}-${now.year}`) {
      notesCallback = cb;
      cb({ s1: { burden: 'Read John', howItWent: '', teamNotes: '' } });
    } else if (termKey === `${last.season}-${last.year}`) {
      cb({ s1: { burden: 'Come to Bible study', howItWent: '', teamNotes: '' } });
    } else {
      cb({});
    }
    return () => {};
  }),
  subscribeReviewSections: vi.fn((_db, termKey: string, cb) => {
    const now = termForDay(todayISO());
    const last = previousTerm(now);
    if (termKey === `${now.season}-${now.year}`) cb({ campus: 'Singing went well' });
    else if (termKey === `${last.season}-${last.year}`) cb({ coordination: 'Plan on Mondays' });
    else cb({});
    return () => {};
  }),
  saveReviewSection: (...args: unknown[]) => saveReviewSection(...args),
  importReviewSections: (...args: unknown[]) => importReviewSections(...args),
  SECTION_NOTES_MAX: 20000,
  subscribeReviewList: vi.fn((_db, _termId, cb) => {
    cb({ added: [], removed: [] });
    return () => {};
  }),
  subscribeReviewSettings: vi.fn((_db, cb) => {
    cb({ attendanceSheet: '', attendanceTab: 'Clean Logs' });
    return () => {};
  }),
  saveReviewList: (...args: unknown[]) => saveReviewList(...args),
  saveReviewSettings: vi.fn(),
  readSheetTab: vi.fn(),
  requestSheetsToken: vi.fn(),
  importReviewNotes: (...args: unknown[]) => importReviewNotes(...args),
  saveReviewNote: (...args: unknown[]) => saveReviewNote(...args),
  freezeReviewToBoard: (...args: unknown[]) => freezeReviewToBoard(...args),
}));

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/semester-review']}>
      <SemesterReview />
    </MemoryRouter>,
  );
}

describe('Semester review page', () => {
  beforeEach(() => {
    saveReviewNote.mockClear();
    saveReviewList.mockClear();
    freezeReviewToBoard.mockClear();
    saveReviewSection.mockClear();
    importReviewSections.mockClear();
    notesCallback = null;
  });

  it('shows the numbers and each student under who serves them, with the saved burden', async () => {
    renderPage();
    expect(await screen.findByText('Sam Rivera')).toBeInTheDocument();
    // Everyone reached counts, the Trainee's student too.
    expect(within(screen.getByTestId('semester-stat-reached')).getByText('2')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Kevin' })).toBeInTheDocument();
    expect(screen.getByDisplayValue('Read John')).toBeInTheDocument();
  });

  it('offers only the semester now and the one before', async () => {
    renderPage();
    await screen.findByText('Sam Rivera');
    const now = termForDay(todayISO());
    const before = previousTerm(now);
    expect(screen.getByRole('button', { name: termLabel(now) })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: termLabel(before) })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: termLabel(previousTerm(before)) })).not.toBeInTheDocument();
  });

  it('saves an edited note when the box loses focus', async () => {
    renderPage();
    await screen.findByText('Sam Rivera');
    const sam = screen.getAllByTestId('semester-student').find((el) => el.textContent?.includes('Sam Rivera'))!;
    const box = within(sam).getByPlaceholderText("How last semester's burden went");
    fireEvent.change(box, { target: { value: 'Came every week' } });
    fireEvent.blur(box);
    await waitFor(() => expect(saveReviewNote).toHaveBeenCalledTimes(1));
    const [, , contactId, note, by] = saveReviewNote.mock.calls[0];
    expect(contactId).toBe('s1');
    expect(note).toEqual({ burden: 'Read John', howItWent: 'Came every week', teamNotes: '' });
    expect(by).toEqual({ uid: 'u-tony', name: 'Tony' });
    expect(notesCallback).not.toBeNull();
  });

  it('freezes to the Board only after the confirm, and links the new page', async () => {
    renderPage();
    await screen.findByText('Sam Rivera');
    fireEvent.click(screen.getByRole('button', { name: /Freeze to Board/ }));
    expect(freezeReviewToBoard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Freeze it' }));
    await waitFor(() => expect(freezeReviewToBoard).toHaveBeenCalledTimes(1));
    const [, page] = freezeReviewToBoard.mock.calls[0];
    expect(page.md).toContain('Sam Rivera');
    expect(page.md).toContain('Read John');
    // The doc's other sections go with it, in the doc's order.
    expect(page.md).toContain('## Coordination');
    expect(page.md).toContain('Singing went well');
    expect(page.md.indexOf('## Coordination')).toBeLessThan(page.md.indexOf('Sam Rivera'));
    expect(page.md.indexOf('Sam Rivera')).toBeLessThan(page.md.indexOf('## Campus'));
    expect(await screen.findByRole('link', { name: 'Open the page' })).toHaveAttribute(
      'href',
      '/coordination?focusDoc=page-1',
    );
  });

  it('lists only Full-timers\' students, with no one yet as its own group, and shows last semester\'s burden', async () => {
    renderPage();
    await screen.findByText('Sam Rivera');
    expect(screen.getByText('Ola Penn')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Not helped by anyone yet' })).toBeInTheDocument();
    // Reached only by a Trainee: off the list, but offered to add.
    expect(screen.getAllByTestId('semester-student').map((el) => el.textContent)).not.toEqual(
      expect.arrayContaining([expect.stringContaining('Tia Moss')]),
    );
    expect(screen.getByText(/Served only by Trainees or others \(1\)/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Trina' })).not.toBeInTheDocument();
    expect(screen.getByText('Come to Bible study')).toBeInTheDocument();
  });

  it('adds and takes off students by hand', async () => {
    renderPage();
    await screen.findByText('Sam Rivera');
    fireEvent.click(screen.getByRole('button', { name: /Add a student/ }));
    fireEvent.change(screen.getByLabelText('Search people by name'), { target: { value: 'uma' } });
    fireEvent.click(within(screen.getByTestId('semester-add-student')).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(saveReviewList).toHaveBeenCalledTimes(1));
    expect(saveReviewList.mock.calls[0][2]).toEqual({ added: ['p4'], removed: [] });

    const sam = screen.getAllByTestId('semester-student').find((el) => el.textContent?.includes('Sam Rivera'))!;
    fireEvent.click(within(sam).getByRole('button', { name: /Take off the list/ }));
    await waitFor(() => expect(saveReviewList).toHaveBeenCalledTimes(2));
    expect(saveReviewList.mock.calls[1][2]).toEqual({ added: [], removed: ['s1'] });
  });

  it('brings burdens in from a past review page into last semester', async () => {
    renderPage();
    await screen.findByText('Sam Rivera');
    const panel = screen.getByTestId('import-past-review');
    const pageSelect = await within(panel).findByRole('combobox', { name: 'Board page' });
    await within(panel).findByRole('option', { name: /Team review - College students/ });
    fireEvent.change(pageSelect, { target: { value: 'old-review' } });
    expect(within(panel).getByRole('combobox', { name: 'Who this is: Ola P' })).toHaveValue('s3');
    fireEvent.click(within(panel).getByRole('button', { name: 'Bring in 1' }));
    await waitFor(() => expect(importReviewNotes).toHaveBeenCalledTimes(1));
    const [, termKey, entries] = importReviewNotes.mock.calls[0];
    const last = previousTerm(termForDay(todayISO()));
    expect(termKey).toBe(`${last.season}-${last.year}`);
    expect(entries).toEqual([
      { contactId: 's3', note: { burden: 'come to Bible study', howItWent: '- Transferring', teamNotes: '' } },
    ]);
  });

  it('shows who a number counts and the contacts behind a week', async () => {
    renderPage();
    await screen.findByText('Sam Rivera');
    fireEvent.click(screen.getByTestId('semester-stat-reached'));
    const detail = await screen.findByTestId('semester-detail');
    expect(within(detail).getByText('Sam Rivera')).toBeInTheDocument();
    expect(within(detail).getByText('Tia Moss')).toBeInTheDocument();
  });

  it('shows each section with what the app knows and the team\'s notes', async () => {
    renderPage();
    await screen.findByText('Sam Rivera');
    const coordination = screen.getByTestId('semester-section-coordination');
    expect(within(coordination).getByText('Bible Study')).toBeInTheDocument();
    expect(within(coordination).getByText(/Library/)).toBeInTheDocument();
    const campus = screen.getByTestId('semester-section-campus');
    expect(within(campus).getByDisplayValue('Singing went well')).toBeInTheDocument();
    // Hall cleaning is a service, not a meeting of the campus or church life.
    expect(screen.queryByText(/Hall cleaning/)).not.toBeInTheDocument();
    fireEvent.click(within(campus).getByRole('button', { name: /Bible Study: 1 meetings, 2 different people/ }));
    const detail = await screen.findByTestId('semester-detail');
    expect(within(detail).getByText('Ola Penn')).toBeInTheDocument();
    const trainees = screen.getByTestId('semester-section-trainees');
    expect(within(trainees).getByRole('button', { name: /Trina: 1 contacts with 1 people/ })).toBeInTheDocument();
  });

  it('saves a section\'s notes when the box loses focus, and can start from last semester\'s', async () => {
    renderPage();
    await screen.findByText('Sam Rivera');
    const misc = screen.getByTestId('semester-section-misc');
    const box = within(misc).getByRole('textbox');
    fireEvent.change(box, { target: { value: 'New hall keys' } });
    fireEvent.blur(box);
    await waitFor(() => expect(saveReviewSection).toHaveBeenCalledTimes(1));
    const now = termForDay(todayISO());
    expect(saveReviewSection.mock.calls[0].slice(1, 5)).toEqual([
      `${now.season}-${now.year}`,
      'misc',
      'New hall keys',
      { uid: 'u-tony', name: 'Tony' },
    ]);

    const coordination = screen.getByTestId('semester-section-coordination');
    const last = previousTerm(now);
    expect(within(coordination).getByText('Plan on Mondays')).toBeInTheDocument();
    fireEvent.click(within(coordination).getByRole('button', { name: `Start from ${termLabel(last)} notes` }));
    await waitFor(() => expect(saveReviewSection).toHaveBeenCalledTimes(2));
    expect(saveReviewSection.mock.calls[1][2]).toBe('coordination');
    expect(saveReviewSection.mock.calls[1][3]).toBe('Plan on Mondays');
  });

  it('drafts the report from the numbers', async () => {
    renderPage();
    await screen.findByText('Sam Rivera');
    const report = screen.getByTestId('semester-section-report');
    fireEvent.click(within(report).getByRole('button', { name: 'Draft from the numbers' }));
    await waitFor(() => expect(saveReviewSection).toHaveBeenCalledTimes(1));
    const text = saveReviewSection.mock.calls[0][3] as string;
    expect(saveReviewSection.mock.calls[0][2]).toBe('report');
    expect(text).toContain('Team: 2 Full-timers and 1 Trainees');
    expect(text).toContain('Bible Study: 1 meetings');
  });

  it('brings a past review page\'s sections into last semester, leaving out the students', async () => {
    renderPage();
    await screen.findByText('Sam Rivera');
    const panel = screen.getByTestId('import-past-sections');
    const pageSelect = within(panel).getByRole('combobox', { name: 'Board page' });
    await within(panel).findByRole('option', { name: /Team review - Learnings/ });
    expect(within(panel).queryByRole('option', { name: /College students/ })).not.toBeInTheDocument();
    fireEvent.change(pageSelect, { target: { value: 'old-learnings' } });
    // Last semester already has Coordination notes, so only Campus comes in.
    expect(within(panel).getByText('Already has notes')).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: 'Bring in 1 sections' }));
    await waitFor(() => expect(importReviewSections).toHaveBeenCalledTimes(1));
    const last = previousTerm(termForDay(todayISO()));
    expect(importReviewSections.mock.calls[0][1]).toBe(`${last.season}-${last.year}`);
    expect(importReviewSections.mock.calls[0][2]).toEqual({ campus: '- More singing' });
    expect(await within(panel).findByText('Brought in 1 sections.')).toBeInTheDocument();
  });
});
