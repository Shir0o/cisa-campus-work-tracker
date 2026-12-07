import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SemesterReview from '../views/SemesterReview';
import { todayISO } from '../lib/board';
import { termTag, termForDay, termWindow, termLabel, previousTerm } from '../lib/semesterReview';

vi.mock('../lib/firebase', () => ({
  db: {},
  handleFirestoreError: vi.fn(),
  OperationType: { LIST: 'list', CREATE: 'create' },
}));

vi.mock('../components/AuthProvider', () => ({
  useAuth: () => ({ user: { uid: 'u-tony' }, effectiveUserName: 'Tony' }),
}));

vi.mock('../lib/announcements', () => ({
  useTeamUsers: () => [{ uid: 'u-kevin', displayName: 'Kevin' }],
}));

const saveReviewNote = vi.fn().mockResolvedValue(undefined);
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
      ],
      interactions: [{ id: 'i1', contactId: 's1', dateTime: `${day}T10:00:00`, type: 'meeting', userId: 'u-kevin' }],
      gatherings: [],
      rhythms: [],
      stages: [{ id: 'st', label: 'Regular', color: 'bg-board-slate', order: 0 }],
    };
  }),
  subscribeReviewNotes: vi.fn((_db, _termId, cb) => {
    notesCallback = cb;
    cb({ s1: { burden: 'Read John', howItWent: '' } });
    return () => {};
  }),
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
    freezeReviewToBoard.mockClear();
    notesCallback = null;
  });

  it('shows the numbers and each student under who serves them, with the saved burden', async () => {
    renderPage();
    expect(await screen.findByText('Sam Rivera')).toBeInTheDocument();
    expect(within(screen.getByTestId('semester-stat-reached')).getByText('1')).toBeInTheDocument();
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
    const box = await screen.findByPlaceholderText("How last semester's burden went");
    fireEvent.change(box, { target: { value: 'Came every week' } });
    fireEvent.blur(box);
    await waitFor(() => expect(saveReviewNote).toHaveBeenCalledTimes(1));
    const [, , contactId, note, by] = saveReviewNote.mock.calls[0];
    expect(contactId).toBe('s1');
    expect(note).toEqual({ burden: 'Read John', howItWent: 'Came every week' });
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
    expect(await screen.findByRole('link', { name: 'Open the page' })).toHaveAttribute(
      'href',
      '/coordination?focusDoc=page-1',
    );
  });
});
