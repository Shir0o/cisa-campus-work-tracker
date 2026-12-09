import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { MemoryRouter, Routes, Route, useParams } from 'react-router-dom';
import { onSnapshot } from 'firebase/firestore';
import Visits from '../views/Visits';

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db, path) => ({ path })),
  collectionGroup: vi.fn((_db, id) => ({ group: id })),
  query: vi.fn((ref) => ref),
  where: vi.fn(),
  orderBy: vi.fn(),
  limit: vi.fn(),
  onSnapshot: vi.fn(),
}));

vi.mock('../lib/firebase', () => ({
  db: {},
  handleFirestoreError: vi.fn(),
  OperationType: { LIST: 'list' },
}));

vi.mock('../lib/useMediaQuery', () => ({
  useMediaQuery: () => false,
}));

// The popup itself is covered by its own spec; here the page only has to open
// it on the Visit kind.
vi.mock('../components/modals/LogInteractionModal', () => ({
  default: ({ isOpen, initialType }: { isOpen: boolean; initialType?: string }) =>
    isOpen ? <div data-testid="log-popup" data-kind={initialType} /> : null,
}));

function PersonPage() {
  const { contactId } = useParams();
  return <div data-testid="person-page">{contactId}</div>;
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/visits']}>
      <Routes>
        <Route path="/visits" element={<Visits />} />
        <Route path="/people/:contactId" element={<PersonPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const doc = (id: string, data: Record<string, unknown>, contactId = 'c1') => ({
  id,
  ref: { path: `contacts/${contactId}/interactions/${id}` },
  data: () => data,
});

/** Two listeners read at once: the visits across everyone, and the roster. */
function snapshotOf(docs: ReturnType<typeof doc>[], contacts: Array<{ id: string; name: string }> = []) {
  vi.mocked(onSnapshot).mockImplementation(((ref: { path?: string }, next: (snap: unknown) => void) => {
    next({
      docs:
        ref?.path === 'contacts'
          ? contacts.map((contact) => doc(contact.id, { name: contact.name }))
          : docs,
    });
    return () => {};
  }) as never);
}

const visit = (over: Record<string, unknown>) => ({
  type: 'visit',
  content: 'Dinner with the family',
  dateTime: '2026-11-02',
  createdAt: '2026-11-02T18:00:00.000Z',
  userId: 'tony',
  userName: 'Tony',
  ...over,
});

describe('Visits page', () => {
  beforeEach(() => {
    vi.mocked(onSnapshot).mockReset();
  });

  it('reads one visit to several people as a single Bento card naming everyone', () => {
    const today = new Date().toISOString().slice(0, 10);
    snapshotOf([
      doc('i1', visit({ groupId: 'g1', contactId: 'c1', contactName: 'Ama', dateTime: today })),
      doc('i2', visit({ groupId: 'g1', contactId: 'c2', contactName: 'Kofi', dateTime: today })),
      doc('i3', visit({ contactId: 'c3', contactName: 'Esi', content: 'Tea', dateTime: '2020-10-12' })),
      doc('i4', visit({ contactId: 'c4', contactName: 'Yaa', type: 'call', content: 'Called Yaa' })),
    ]);
    renderPage();

    expect(screen.getByRole('heading', { name: 'Visits' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'This week' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Earlier' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Ama and Kofi' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Esi' })).toBeTruthy();
    expect(screen.getAllByText('Dinner with the family')).toHaveLength(1);
    expect(screen.getByText('Tea')).toBeTruthy();
    // The log is visits only, even if a wider read is handed in.
    expect(screen.queryByText('Called Yaa')).toBeNull();
    // Quiet stats footer counts visits and distinct people sat with.
    const footer = screen.getByRole('contentinfo');
    expect(within(footer).getByText('visits')).toBeTruthy();
    expect(within(footer).getByText('2')).toBeTruthy();
    expect(within(footer).getByText('people we\'ve sat with')).toBeTruthy();
    expect(within(footer).getByText('3')).toBeTruthy();
  });

  it('finds the person behind an entry that stored no contact id, by their roster name', () => {
    snapshotOf(
      [doc('i1', visit({ contactName: '' }), 'c7')],
      [{ id: 'c7', name: 'Renamed Person' }],
    );
    renderPage();

    fireEvent.click(screen.getByRole('button', { expanded: false }));
    expect(screen.getByRole('link', { name: /Renamed Person/ }).getAttribute('href')).toBe('/people/c7');
  });

  it('expands a visit card to show who went and opens a person when chosen', async () => {
    snapshotOf([doc('i1', visit({ contactId: 'c1', contactName: 'Ama', reachedByName: 'Sarah', dateTime: '2020-03-04' }))]);
    renderPage();

    const trigger = screen.getByRole('button', { expanded: false });
    expect(within(trigger).getByText('Mar 4, 2020')).toBeTruthy();
    fireEvent.click(trigger);

    expect(screen.getByText('Who went')).toBeTruthy();
    expect(screen.getByText('Sarah')).toBeTruthy();
    expect(screen.getByText('Who we saw')).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: /Ama/ }));
    await waitFor(() => expect(screen.getByTestId('person-page').textContent).toBe('c1'));
  });

  it('opens the log popup on Visit', () => {
    snapshotOf([]);
    renderPage();

    expect(screen.queryByTestId('log-popup')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: /Log a visit/i })[0]);
    expect(screen.getByTestId('log-popup').getAttribute('data-kind')).toBe('visit');
  });

  it('says how to log the first visit when the log is empty', () => {
    snapshotOf([]);
    renderPage();

    expect(screen.getByText(/Nothing here yet\./i)).toBeTruthy();
  });

  it('tells a load failure apart from an empty log', () => {
    vi.mocked(onSnapshot).mockImplementation(((_q: unknown, _next: unknown, error: (e: unknown) => void) => {
      error(new Error('permission-denied'));
      return () => {};
    }) as never);
    renderPage();

    expect(screen.getByText(/Couldn.t load visits/i)).toBeTruthy();
    expect(screen.queryByText(/Nothing here yet\./i)).toBeNull();
  });
});
