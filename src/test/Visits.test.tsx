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

  it('reads one visit to several people as a single moment naming everyone', () => {
    snapshotOf([
      doc('i1', visit({ groupId: 'g1', contactId: 'c1', contactName: 'Ama' })),
      doc('i2', visit({ groupId: 'g1', contactId: 'c2', contactName: 'Kofi' })),
      doc('i3', visit({ contactId: 'c3', contactName: 'Esi', content: 'Tea', dateTime: '2026-10-12' })),
      doc('i4', visit({ contactId: 'c4', contactName: 'Yaa', type: 'call', content: 'Called Yaa' })),
    ]);
    renderPage();

    expect(screen.getByRole('heading', { name: 'Visits' })).toBeTruthy();
    expect(screen.getByText('2 visits')).toBeTruthy();
    expect(screen.getAllByText('Dinner with the family')).toHaveLength(1);
    expect(screen.getByText('Ama')).toBeTruthy();
    expect(screen.getByText('Kofi')).toBeTruthy();
    expect(screen.getByText('Tea')).toBeTruthy();
    // The log is visits only, even if a wider read is handed in.
    expect(screen.queryByText('Called Yaa')).toBeNull();
  });

  it('finds the person behind an entry that stored no contact id, by their roster name', () => {
    snapshotOf(
      [doc('i1', visit({ contactName: '' }), 'c7')],
      [{ id: 'c7', name: 'Renamed Person' }],
    );
    renderPage();

    expect(screen.getByRole('link', { name: 'Renamed Person' }).getAttribute('href')).toBe('/people/c7');
  });

  it('opens a person when their name is chosen', async () => {
    snapshotOf([doc('i1', visit({ contactId: 'c1', contactName: 'Ama' }))]);
    renderPage();

    fireEvent.click(screen.getByRole('link', { name: 'Ama' }));
    await waitFor(() => expect(screen.getByTestId('person-page').textContent).toBe('c1'));
  });

  it('names the teammate who went, and the day it happened', () => {
    snapshotOf([doc('i1', visit({ contactId: 'c1', contactName: 'Ama', reachedByName: 'Ama', dateTime: '2020-03-04' }))]);
    renderPage();

    const row = screen.getByRole('listitem');
    expect(within(row).getByText('By Ama')).toBeTruthy();
    expect(within(row).getByText('Mar 4, 2020')).toBeTruthy();
  });

  it('opens the log popup on Visit', () => {
    snapshotOf([]);
    renderPage();

    expect(screen.queryByTestId('log-popup')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Log a visit/i }));
    expect(screen.getByTestId('log-popup').getAttribute('data-kind')).toBe('visit');
  });

  it('says how to log the first visit when the log is empty', () => {
    snapshotOf([]);
    renderPage();

    expect(screen.getByText('No visits yet')).toBeTruthy();
    expect(screen.getByText(/Log a visit from a person/i)).toBeTruthy();
  });

  it('tells a load failure apart from an empty log', () => {
    vi.mocked(onSnapshot).mockImplementation(((_q: unknown, _next: unknown, error: (e: unknown) => void) => {
      error(new Error('permission-denied'));
      return () => {};
    }) as never);
    renderPage();

    expect(screen.getByText(/Couldn.t load visits/i)).toBeTruthy();
    expect(screen.queryByText('No visits yet')).toBeNull();
  });
});
