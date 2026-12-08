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
/** What the standalone editor hands the page; stubbed as a textarea below. */
type SectionSaver = { (md: string): Promise<void> };
vi.mock('../components/semesterReview/SectionNotesEditor', () => ({
  default: ({ value, onSave, testId }: { value: string; onSave: SectionSaver; testId?: string }) => (
    <textarea data-testid={testId} defaultValue={value} onBlur={(e) => void onSave(e.target.value)} />
  ),
}));
vi.mock('firebase/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase/firestore')>()),
  getDocs: vi.fn(async () => ({ docs: boardPages.map((p) => ({ id: p.id, data: () => p })) })),
}));

const saveReviewNote = vi.fn().mockResolvedValue(undefined);
const saveReviewList = vi.fn().mockResolvedValue(undefined);
const saveReviewSection = vi.fn().mockResolvedValue(undefined);
const moveContactCarer = vi.fn(async (_db: unknown, _contact: unknown, targetUid: string) => ({
  carers: [targetUid],
  visibleTo: [targetUid],
}));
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
        { id: 's1', name: 'Sam Rivera', stage: 'Regular', tags: [tag], isStudent: true, carers: ['u-kevin'], teamPrayer: true, gender: 'M' },
        { id: 's2', name: 'Tia Moss', stage: 'Regular', tags: [tag], isStudent: true },
        { id: 's3', name: 'Ola Penn', stage: 'Regular', tags: [tag], isStudent: true, teamPrayer: true, inChurchLife: true },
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
  subscribeReviewSections: vi.fn((_db, termKey: string, cb) => {
    const now = termForDay(todayISO());
    const last = previousTerm(now);
    if (termKey === `${now.season}-${now.year}`) cb({ coordination: 'Plan Mondays', campus: 'Singing grew' });
    else if (termKey === `${last.season}-${last.year}`) cb({ misc: 'Spring trip and newsletter' });
    else cb({});
    return () => {};
  }),
  saveReviewSection: (...args: unknown[]) => saveReviewSection(...args),
  saveReviewList: (...args: unknown[]) => saveReviewList(...args),
  saveReviewNote: (...args: unknown[]) => saveReviewNote(...args),
  moveContactCarer: (...args: unknown[]) => moveContactCarer(...(args as [unknown, unknown, string])),
  freezeReviewToBoard: (...args: unknown[]) => freezeReviewToBoard(...args),
}));

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/semester-review']}>
      <SemesterReview />
    </MemoryRouter>,
  );
}

async function findStudent(name: string) {
  return waitFor(() => {
    const card = screen.getAllByTestId('semester-student').find((el) => el.textContent?.includes(name));
    if (!card) throw new Error(`${name} is not on the page`);
    return card;
  });
}

/** The review's own rail: every section, one at a time. */
const rail = () => screen.getByRole('navigation', { name: 'Sections' });

function openSection(name: string) {
  fireEvent.click(within(rail()).getByRole('button', { name: new RegExp(`^${name}`) }));
}

describe('Semester review page', () => {
  beforeEach(() => {
    saveReviewNote.mockClear();
    saveReviewList.mockClear();
    saveReviewSection.mockClear();
    moveContactCarer.mockClear();
    freezeReviewToBoard.mockClear();
    notesCallback = null;
  });

  it('opens on the numbers, with the students one rail click away', async () => {
    renderPage();

    expect(await screen.findByRole('heading', { name: 'This semester in numbers' })).toBeInTheDocument();
    // Everyone reached counts, the Trainee's student too.
    expect(within(screen.getByTestId('semester-stat-reached')).getByText('2')).toBeInTheDocument();
    // The students are not on the page until their section is opened.
    expect(screen.queryByRole('heading', { name: 'Students' })).toBeNull();

    openSection('Students');
    expect(screen.getByRole('heading', { name: 'Students' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Kevin' })).toBeInTheDocument();
    expect(screen.getByText('Ola Penn')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open all' })).toBeNull();
    expect(screen.queryByTestId('semester-student-line')).toBeNull();
  });

  it('lists every section in doc order, with the written ones marked and counted', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    const names = within(rail())
      .getAllByRole('button')
      .map((button) => button.textContent);
    expect(names).toEqual([
      'Numbers Written',
      'Students Nothing written yet',
      'Not on the list Written',
      'Coordination Written',
      'Campus Written',
      'Trainees Nothing written yet',
      'Church life Nothing written yet',
      'Community saints Nothing written yet',
      'Miscellaneous Nothing written yet',
      'Report Nothing written yet',
    ]);
    expect(screen.getByTestId('semester-written-count')).toHaveTextContent('4 of 10 sections written');
  });

  it('walks between sections with Previous and Next, and by the rail', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('heading', { name: 'Students' })).toBeInTheDocument();
    expect(within(rail()).getByRole('button', { name: /^Students/ })).toHaveAttribute('aria-current', 'page');

    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(screen.getByRole('heading', { name: 'This semester in numbers' })).toBeInTheDocument();

    openSection('Report');
    expect(screen.getByRole('heading', { name: 'Report' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('keeps every section in the page for printing', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    // One pane per section, all in the document; only the open one shows on
    // screen, and every pane prints.
    for (const position of [
      'numbers',
      'students',
      'notOnList',
      'coordination',
      'campus',
      'trainees',
      'churchLife',
      'community',
      'misc',
      'report',
    ]) {
      expect(screen.getByTestId(`semester-pane-${position}`)).toHaveClass('print:block!');
    }
    expect(screen.getByTestId('semester-pane-numbers')).not.toHaveAttribute('hidden');
    expect(screen.getByTestId('semester-pane-campus')).toHaveAttribute('hidden');
  });

  it('shows the report numbers worked out from the app\'s own data', async () => {
    renderPage();

    const numbers = await screen.findByTestId('semester-report-numbers');
    const tag = termTag(termForDay(todayISO()));
    expect(numbers).toHaveTextContent(`Students contacted: 3 tagged ${tag}`);
    expect(numbers).toHaveTextContent('Consistent appointments: 0 met in person on 3 or more days');
    expect(numbers).toHaveTextContent('Bible study: 1 meetings · 2 people · about 2 each time');
    expect(numbers).toHaveTextContent(
      'On the team prayer list now: 2 · 1 brothers, 0 sisters, 1 not marked · 1 in the church life, 1 newer',
    );
  });

  it('shows every group and every student card at once', async () => {
    renderPage();
    openSection('Students');

    expect(await screen.findByText('Sam Rivera')).toBeInTheDocument();
    const kevin = screen.getAllByTestId('semester-group').find((el) => el.textContent?.includes('Kevin'))!;
    expect(kevin).toHaveTextContent('1 of 1 written');
    expect(screen.getByText('Ola Penn')).toBeInTheDocument();
    expect(screen.getAllByTestId('semester-student')).toHaveLength(2);
  });

  it('filters the student groups by Full-timer without touching saved notes', async () => {
    renderPage();
    openSection('Students');
    await screen.findByText('Sam Rivera');

    fireEvent.click(screen.getByRole('button', { name: 'Kevin' }));
    expect(screen.getByText('Sam Rivera')).toBeInTheDocument();
    expect(screen.queryByText('Ola Penn')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Not helped by anyone yet' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    const sam = await findStudent('Sam Rivera');
    expect(await within(sam).findByDisplayValue('Read John')).toBeInTheDocument();
    expect(screen.getByText('Ola Penn')).toBeInTheDocument();
  });

  it('folds and unfolds each Full-timer card', async () => {
    renderPage();
    openSection('Students');
    await screen.findByText('Sam Rivera');
    const header = screen.getByRole('button', { name: /Kevin.*1 of 1 written/ });
    expect(header).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(header);
    expect(screen.queryByText('Sam Rivera')).toBeNull();
    expect(header).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(header);
    expect(screen.getByText('Sam Rivera')).toBeInTheDocument();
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

  it('moves a student to another Full-timer from their card', async () => {
    renderPage();
    openSection('Students');
    const sam = await findStudent('Sam Rivera');
    fireEvent.click(within(sam).getByRole('combobox', { name: 'Move Sam Rivera to another Full-timer' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Tony' }));

    await waitFor(() => expect(moveContactCarer).toHaveBeenCalledTimes(1));
    expect(moveContactCarer.mock.calls[0][2]).toBe('u-tony');
    await waitFor(() => {
      const tony = screen.getAllByTestId('semester-group').find((el) => el.textContent?.includes('Tony'));
      expect(tony).toBeTruthy();
      expect(within(tony!).getByText('Sam Rivera')).toBeInTheDocument();
    });
    expect(screen.queryByRole('heading', { name: 'Kevin' })).toBeNull();
  });

  it('saves an edited note when the box loses focus', async () => {
    renderPage();
    openSection('Students');
    const sam = await findStudent('Sam Rivera');
    expect(await within(sam).findByDisplayValue('Read John')).toBeInTheDocument();
    const box = within(sam).getByPlaceholderText("How last semester's burden went");
    fireEvent.change(box, { target: { value: 'Came every week' } });
    const notesBox = within(sam).getByPlaceholderText('Anything else to remember about this person');
    const teamBox = within(sam).getByPlaceholderText('What the team said going over this student together');
    expect(notesBox.compareDocumentPosition(teamBox) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.change(notesBox, { target: { value: 'Needs a ride' } });
    fireEvent.blur(notesBox);
    await waitFor(() => expect(saveReviewNote).toHaveBeenCalledTimes(1));
    const [, , contactId, note, by] = saveReviewNote.mock.calls[0];
    expect(contactId).toBe('s1');
    expect(note).toEqual({ burden: 'Read John', howItWent: 'Came every week', teamNotes: '', notes: 'Needs a ride' });
    expect(by).toEqual({ uid: 'u-tony', name: 'Tony' });
    expect(notesCallback).not.toBeNull();
  });

  it('freezes the students to the Board only after the confirm, and links the new page', async () => {
    renderPage();
    await screen.findByText('Sam Rivera');
    fireEvent.click(screen.getByRole('button', { name: /Freeze to Board/ }));
    expect(freezeReviewToBoard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Freeze it' }));
    await waitFor(() => expect(freezeReviewToBoard).toHaveBeenCalledTimes(1));
    const [, page] = freezeReviewToBoard.mock.calls[0];
    expect(page.md).toContain('Sam Rivera');
    expect(page.md).toContain('Read John');
    // The other sections are back on the page, and on the frozen page.
    expect(page.md).toContain('## Coordination');
    expect(page.md).toContain('Plan Mondays');
    expect(await screen.findByRole('link', { name: 'Open the page' })).toHaveAttribute(
      'href',
      '/coordination?focusDoc=page-1',
    );
  });

  it('lists only Full-timers\' students, with no one yet as its own group, and the rest off the list', async () => {
    renderPage();
    openSection('Students');
    await screen.findByText('Ola Penn');
    expect(screen.getByRole('heading', { name: 'Not helped by anyone yet' })).toBeInTheDocument();
    // Reached only by a Trainee: off the list, but offered to add.
    expect(screen.getAllByTestId('semester-student').map((el) => el.textContent)).not.toEqual(
      expect.arrayContaining([expect.stringContaining('Tia Moss')]),
    );
    expect(screen.getByText(/Served only by Trainees or others \(1\)/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Trina' })).not.toBeInTheDocument();
  });

  it('brings in each student\'s history by itself: the app\'s notes, then the Board\'s review pages', async () => {
    renderPage();
    openSection('Students');
    const sam = await findStudent('Sam Rivera');
    expect(within(within(sam).getByTestId('semester-history')).getByText('Come to Bible study')).toBeInTheDocument();
    expect(within(sam).getByTestId('semester-history')).toHaveTextContent('this app');

    // Ola's history already has what last term's Board page said about her.
    const ola = await findStudent('Ola Penn');
    const history = within(ola).getByTestId('semester-history');
    expect(within(history).getByRole('link', { name: `Board: SA Team Review ${lastShort} - College Students` })).toHaveAttribute(
      'href',
      '/coordination?focusDoc=old-review',
    );
    expect(history).toHaveTextContent('- Transferring');
    const howItWent = within(history).getByText('- Transferring');
    const burden = within(history).getByText(/^Burden:/);
    expect(howItWent.compareDocumentPosition(burden) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Nothing to press to bring it in.
    expect(screen.queryByText(/Bring in/)).toBeNull();
  });

  it('adds a student from the Students header, and takes one off', async () => {
    renderPage();
    openSection('Students');
    await screen.findByText('Sam Rivera');
    fireEvent.click(screen.getByRole('button', { name: 'Add student' }));
    fireEvent.change(screen.getByLabelText('Search people by name'), { target: { value: 'uma' } });
    fireEvent.click(within(screen.getByTestId('semester-add-student')).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(saveReviewList).toHaveBeenCalledTimes(1));
    expect(saveReviewList.mock.calls[0][2]).toEqual({ added: ['p4'], removed: [] });

    const sam = await findStudent('Sam Rivera');
    fireEvent.click(within(sam).getByRole('button', { name: /Take off the list/ }));
    expect(saveReviewList).toHaveBeenCalledTimes(1);
    const dialog = screen.getByRole('alertdialog', { name: 'Take off the list' });
    expect(dialog).toHaveTextContent('Their saved notes stay');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Take off' }));
    await waitFor(() => expect(saveReviewList).toHaveBeenCalledTimes(2));
    expect(saveReviewList.mock.calls[1][2]).toEqual({ added: [], removed: ['s1'] });
  });

  it('shows who a number counts, under who serves them, with how it compares', async () => {
    renderPage();
    await screen.findByText('Sam Rivera');
    fireEvent.click(screen.getByTestId('semester-stat-reached'));
    const detail = await screen.findByTestId('semester-detail');
    expect(within(detail).getByText('Sam Rivera')).toBeInTheDocument();
    expect(within(detail).getByText('Tia Moss')).toBeInTheDocument();
    expect(within(detail).getByRole('heading', { name: /Kevin/ })).toBeInTheDocument();
    expect(within(detail).getByTestId('semester-detail-summary')).toHaveTextContent(`vs ${termLabel(lastTerm)}`);
  });

  it('points to the team pages and the trainee numbers', async () => {
    renderPage();
    await screen.findByText('Sam Rivera');
    const note = screen.getByTestId('semester-moved-note');
    expect(within(note).getByRole('link', { name: 'Coordination notes' })).toHaveAttribute('href', '/coordination');
    expect(within(note).getByRole('link', { name: 'Trainees by step' })).toHaveAttribute('href', '/trainees');
  });

  it('shows each section\'s facts beside its notes, and saves the notes as Markdown', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Coordination');
    expect(screen.getByRole('heading', { name: 'Coordination' })).toBeInTheDocument();
    // What the app knows, in the facts column, beside the team's notes.
    expect(screen.getByTestId('semester-facts-coordination')).toHaveTextContent('Bible Study');

    openSection('Campus');
    expect(screen.getByTestId('semester-section-campus')).toHaveTextContent('Singing grew');

    const box = screen.getByTestId('semester-editor-campus');
    fireEvent.change(box, { target: { value: '- **Gospel night** grew' } });
    fireEvent.blur(box);
    await waitFor(() =>
      expect(saveReviewSection).toHaveBeenCalledWith(
        {},
        expect.any(String),
        'campus',
        '- **Gospel night** grew',
        expect.objectContaining({ uid: 'u-tony' }),
      ),
    );
  });

  it('offers last term\'s notes beside the editor, or to start this term from them', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Miscellaneous');
    const last = screen.getByTestId('semester-last-misc');
    expect(last).toHaveTextContent('Spring trip and newsletter');

    const sideBySide = within(last).getByRole('button', { name: 'Read side by side' });
    fireEvent.click(sideBySide);
    expect(sideBySide).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('semester-last-beside-misc')).toHaveTextContent('Spring trip and newsletter');

    fireEvent.click(within(last).getByRole('button', { name: 'Start from these' }));
    await waitFor(() =>
      expect(saveReviewSection).toHaveBeenCalledWith(
        {},
        expect.any(String),
        'misc',
        'Spring trip and newsletter',
        expect.objectContaining({ uid: 'u-tony' }),
      ),
    );
  });

  it('presents one section at a time from Present, opening on the section the page is on (#2138)', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Campus');
    fireEvent.click(screen.getByRole('button', { name: 'Present' }));

    const present = screen.getByTestId('semester-present');
    // The section the page had open, at the meeting's type size.
    expect(within(present).getByRole('heading', { name: 'Campus' })).toBeInTheDocument();
    expect(within(present).getByTestId('semester-section-campus')).toBeInTheDocument();
    // Every section in the stepper, with the written ones marked.
    const stepper = within(present).getByRole('navigation', { name: 'Go to a section' });
    expect(
      within(stepper)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual([
      'Numbers Written',
      'Students Nothing written yet',
      'Not on the list Written',
      'Coordination Written',
      'Campus Written',
      'Trainees Nothing written yet',
      'Church life Nothing written yet',
      'Community saints Nothing written yet',
      'Miscellaneous Nothing written yet',
      'Report Nothing written yet',
    ]);
    expect(within(stepper).getByRole('button', { name: /^Campus/ })).toHaveAttribute('aria-current', 'page');
    expect(within(present).getByTestId('semester-present-progress')).toHaveTextContent('Section 5 of 10');
  });

  it('steps sections with the footer and the arrow keys, but not while typing in a notes box (#2138)', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    fireEvent.click(screen.getByRole('button', { name: 'Present' }));
    const present = () => screen.getByTestId('semester-present');

    // The footer moves forward and back.
    fireEvent.click(within(present()).getByRole('button', { name: 'Next' }));
    expect(within(present()).getByRole('heading', { name: 'Students' })).toBeInTheDocument();
    fireEvent.click(within(present()).getByRole('button', { name: 'Previous' }));
    expect(within(present()).getByRole('heading', { name: 'This semester in numbers' })).toBeInTheDocument();

    // The left and right arrow keys step too.
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(within(present()).getByRole('heading', { name: 'Students' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(within(present()).getByRole('heading', { name: 'This semester in numbers' })).toBeInTheDocument();

    // Stepping with the arrows while typing in a notes box would jump under
    // the team's hands, so the box keeps the keys.
    fireEvent.click(within(present()).getByRole('button', { name: 'Next' }));
    const students = within(present()).getByTestId('semester-section-students');
    // Any notes box counts; the first student's will do.
    const box = within(students).getAllByPlaceholderText("How last semester's burden went")[0];
    fireEvent.keyDown(box, { key: 'ArrowRight' });
    expect(within(present()).getByRole('heading', { name: 'Students' })).toBeInTheDocument();
  });

  it('Esc and Exit return the page to the section Present opened on (#2138)', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Campus');
    fireEvent.click(screen.getByRole('button', { name: 'Present' }));
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByTestId('semester-present')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('semester-present')).toBeNull();
    // Back on Campus, not on the section the meeting ended on.
    expect(within(rail()).getByRole('button', { name: /^Campus/ })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('semester-pane-campus')).not.toHaveAttribute('hidden');

    // Exit does the same from the footer.
    openSection('Miscellaneous');
    fireEvent.click(screen.getByRole('button', { name: 'Present' }));
    fireEvent.click(within(screen.getByTestId('semester-present')).getByRole('button', { name: 'Exit' }));
    expect(screen.queryByTestId('semester-present')).toBeNull();
    expect(within(rail()).getByRole('button', { name: /^Miscellaneous/ })).toHaveAttribute('aria-current', 'page');
  });

  it('folds last term\'s notes in the meeting (#2138)', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Miscellaneous');
    // Design A shows last term's notes open beside the facts.
    expect(screen.getByTestId('semester-last-misc')).toHaveTextContent('Spring trip and newsletter');

    fireEvent.click(screen.getByRole('button', { name: 'Present' }));
    const last = within(screen.getByTestId('semester-present')).getByTestId('semester-last-misc');
    expect(last).toHaveTextContent('Spring trip and newsletter');
    expect(last).toBeInstanceOf(HTMLDetailsElement);
    expect(last).not.toHaveAttribute('open');
    // The meeting reads; it does not start this term from last term's notes.
    expect(within(last).queryByRole('button', { name: 'Start from these' })).toBeNull();
  });
});
