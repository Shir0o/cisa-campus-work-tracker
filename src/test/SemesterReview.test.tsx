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
// A review page the team wrote on the Board last term, before the app kept
// notes: Ola's burden comes from it into her history with no button.
const lastTerm = previousTerm(termForDay(todayISO()));
const lastShort = `${lastTerm.season === 'fall' ? 'F' : 'S'}${String(lastTerm.year).slice(2)}`;
const boardPages = [
  {
    id: 'old-review',
    date: termWindow(lastTerm).start,
    title: `SA Team Review ${lastShort} - College Students`,
    md: '## Kevin\n\n**Ola P**\n\n- Transferring\n- **Burden**: come to Bible study\n',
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
  subscribeReviewList: vi.fn((_db, _termId, cb) => {
    cb({ added: [], removed: [] });
    return () => {};
  }),
  saveReviewList: (...args: unknown[]) => saveReviewList(...args),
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

async function openAll() {
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Open all' }));
}

const openStudent = (name: string) => {
  const line = screen.getAllByTestId('semester-student-line').find((el) => el.textContent?.includes(name))!;
  fireEvent.click(within(line).getByRole('button'));
  return screen.getAllByTestId('semester-student').find((el) => el.textContent?.includes(name))!;
};

describe('Semester review page', () => {
  beforeEach(() => {
    saveReviewNote.mockClear();
    saveReviewList.mockClear();
    freezeReviewToBoard.mockClear();
    notesCallback = null;
  });

  it('opens folded, and Open all shows the numbers and each Full-timer\'s students', async () => {
    renderPage();
    const openAllButton = await screen.findByRole('button', { name: 'Open all' });
    expect(screen.getByTestId('semester-fold-students')).toHaveTextContent('2 students · 1 written so far');
    expect(screen.queryByTestId('semester-stat-reached')).toBeNull();
    expect(screen.queryByText('Sam Rivera')).toBeNull();
    fireEvent.click(openAllButton);
    // Everyone reached counts, the Trainee's student too.
    expect(within(screen.getByTestId('semester-stat-reached')).getByText('2')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Kevin' })).toBeInTheDocument();
    expect(screen.getByText('Sam Rivera')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Fold all' }));
    expect(screen.queryByText('Sam Rivera')).toBeNull();
  });

  it('opens one section and one Full-timer\'s group at a time', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /^Students/ , expanded: false }));
    expect(screen.queryByText('Sam Rivera')).toBeNull();
    const kevin = screen.getAllByTestId('semester-group').find((el) => el.textContent?.includes('Kevin'))!;
    expect(kevin).toHaveTextContent('1 of 1 written');
    fireEvent.click(within(kevin).getByRole('button', { expanded: false }));
    expect(screen.getByText('Sam Rivera')).toBeInTheDocument();
    expect(screen.queryByTestId('semester-stat-reached')).toBeNull();
  });

  it('offers only the semester now and the one before', async () => {
    renderPage();
    await screen.findByRole('button', { name: 'Open all' });
    const now = termForDay(todayISO());
    const before = previousTerm(now);
    expect(screen.getByRole('button', { name: termLabel(now) })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: termLabel(before) })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: termLabel(previousTerm(before)) })).not.toBeInTheDocument();
  });

  it('saves an edited note when the box loses focus', async () => {
    await openAll();
    const sam = openStudent('Sam Rivera');
    expect(within(sam).getByDisplayValue('Read John')).toBeInTheDocument();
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

  it('freezes the students to the Board only after the confirm, and links the new page', async () => {
    renderPage();
    await screen.findByRole('button', { name: 'Open all' });
    fireEvent.click(screen.getByRole('button', { name: /Freeze to Board/ }));
    expect(freezeReviewToBoard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Freeze it' }));
    await waitFor(() => expect(freezeReviewToBoard).toHaveBeenCalledTimes(1));
    const [, page] = freezeReviewToBoard.mock.calls[0];
    expect(page.md).toContain('Sam Rivera');
    expect(page.md).toContain('Read John');
    // The other sections are written on Coordination notes now.
    expect(page.md).not.toContain('## Coordination');
    expect(await screen.findByRole('link', { name: 'Open the page' })).toHaveAttribute(
      'href',
      '/coordination?focusDoc=page-1',
    );
  });

  it('lists only Full-timers\' students, with no one yet as its own group, and the rest off the list', async () => {
    await openAll();
    expect(screen.getByText('Ola Penn')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Not helped by anyone yet' })).toBeInTheDocument();
    // Reached only by a Trainee: off the list, but offered to add.
    expect(screen.getAllByTestId('semester-student-line').map((el) => el.textContent)).not.toEqual(
      expect.arrayContaining([expect.stringContaining('Tia Moss')]),
    );
    expect(screen.getByText(/Served only by Trainees or others \(1\)/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Trina' })).not.toBeInTheDocument();
  });

  it('brings in each student\'s history by itself: the app\'s notes, then the Board\'s review pages', async () => {
    await openAll();
    const sam = openStudent('Sam Rivera');
    expect(within(within(sam).getByTestId('semester-history')).getByText('Come to Bible study')).toBeInTheDocument();
    expect(within(sam).getByTestId('semester-history')).toHaveTextContent('this app');

    // Ola's line already shows what last term's Board page said about her.
    const olaLine = await waitFor(() => {
      const line = screen.getAllByTestId('semester-student-line').find((el) => el.textContent?.includes('Ola Penn'))!;
      expect(line).toHaveTextContent(`${lastShort}: come to Bible study`);
      return line;
    });
    fireEvent.click(within(olaLine).getByRole('button'));
    const ola = screen.getAllByTestId('semester-student').find((el) => el.textContent?.includes('Ola Penn'))!;
    const history = within(ola).getByTestId('semester-history');
    expect(within(history).getByRole('link', { name: `Board: SA Team Review ${lastShort} - College Students` })).toHaveAttribute(
      'href',
      '/coordination?focusDoc=old-review',
    );
    expect(history).toHaveTextContent('- Transferring');
    // Nothing to press to bring it in.
    expect(screen.queryByText(/Bring in/)).toBeNull();
  });

  it('adds a student from the Students header, and takes one off', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Add student' }));
    fireEvent.change(screen.getByLabelText('Search people by name'), { target: { value: 'uma' } });
    fireEvent.click(within(screen.getByTestId('semester-add-student')).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(saveReviewList).toHaveBeenCalledTimes(1));
    expect(saveReviewList.mock.calls[0][2]).toEqual({ added: ['p4'], removed: [] });

    // Adding opened Students; Kevin's group still starts folded.
    const kevin = screen.getAllByTestId('semester-group').find((el) => el.textContent?.includes('Kevin'))!;
    fireEvent.click(within(kevin).getByRole('button', { expanded: false }));
    const sam = openStudent('Sam Rivera');
    fireEvent.click(within(sam).getByRole('button', { name: /Take off the list/ }));
    await waitFor(() => expect(saveReviewList).toHaveBeenCalledTimes(2));
    expect(saveReviewList.mock.calls[1][2]).toEqual({ added: [], removed: ['s1'] });
  });

  it('shows who a number counts, under who serves them, with how it compares', async () => {
    await openAll();
    fireEvent.click(screen.getByTestId('semester-stat-reached'));
    const detail = await screen.findByTestId('semester-detail');
    expect(within(detail).getByText('Sam Rivera')).toBeInTheDocument();
    expect(within(detail).getByText('Tia Moss')).toBeInTheDocument();
    expect(within(detail).getByRole('heading', { name: /Kevin/ })).toBeInTheDocument();
    expect(within(detail).getByTestId('semester-detail-summary')).toHaveTextContent(`vs ${termLabel(lastTerm)}`);
  });

  it('points to where the other sections and the trainee numbers live now', async () => {
    renderPage();
    await screen.findByRole('button', { name: 'Open all' });
    const note = screen.getByTestId('semester-moved-note');
    expect(within(note).getByRole('link', { name: 'Coordination notes' })).toHaveAttribute('href', '/coordination');
    expect(within(note).getByRole('link', { name: 'Trainees by step' })).toHaveAttribute('href', '/directory/trainees');
    expect(screen.queryByTestId('semester-section-campus')).toBeNull();
  });
});
