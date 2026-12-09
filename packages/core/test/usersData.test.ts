import { describe, it, expect, vi, beforeEach } from 'vitest';

const firestoreMock = vi.hoisted(() => ({
  collection: vi.fn(),
  onSnapshot: vi.fn(),
  orderBy: vi.fn(),
  query: vi.fn(),
}));

vi.mock('firebase/firestore', () => firestoreMock);

import { subscribeUsers } from '../src/data/users';

const COLLECTION = { __collection: 'users' };
const QUERY = { __query: true };

const doc = (id: string, data: Record<string, unknown>) => ({ id, data: () => data });

beforeEach(() => {
  vi.clearAllMocks();
  firestoreMock.collection.mockReturnValue(COLLECTION);
  firestoreMock.query.mockReturnValue(QUERY);
});

describe('subscribeUsers', () => {
  it('reads every user doc — no orderBy, which would drop a doc with no email — sorted by email in JS', () => {
    firestoreMock.onSnapshot.mockImplementation((_q: unknown, cb: (snap: { docs: unknown[] }) => void) => {
      cb({
        docs: [
          doc('zoe', { displayName: 'Zoe Nameless', approved: true }),
          doc('ben', { email: 'ben@campus.edu', displayName: 'Ben', approved: true }),
          doc('ana', { email: 'ana@campus.edu', displayName: 'Ana', approved: true }),
        ],
      });
      return () => {};
    });

    const cb = vi.fn();
    subscribeUsers({} as never, cb);

    // An orderBy("email") query would have left Zoe out entirely: Firestore
    // omits documents that lack the ordered field. The audience an
    // announcement is counted against and the one it is sent to must agree.
    expect(firestoreMock.orderBy).not.toHaveBeenCalled();
    expect(cb).toHaveBeenCalledWith([
      expect.objectContaining({ uid: 'ana' }),
      expect.objectContaining({ uid: 'ben' }),
      expect.objectContaining({ uid: 'zoe' }),
    ]);
  });
});
