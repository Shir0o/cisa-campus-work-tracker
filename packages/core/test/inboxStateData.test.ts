import { describe, it, expect, vi, beforeEach } from 'vitest';

const firestoreMock = vi.hoisted(() => ({ doc: vi.fn(), onSnapshot: vi.fn() }));
vi.mock('firebase/firestore', () => firestoreMock);

import { subscribeReviewedStackIds } from '../src/data/inboxState';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 15);

beforeEach(() => {
  vi.clearAllMocks();
  firestoreMock.doc.mockImplementation((_db: unknown, ...path: string[]) => ({ __doc: path.join('/') }));
  firestoreMock.onSnapshot.mockReturnValue(() => {});
});

describe('subscribeReviewedStackIds', () => {
  it('listens to the reader’s own inboxState document', () => {
    subscribeReviewedStackIds({} as never, 'u1', vi.fn());
    expect(firestoreMock.doc).toHaveBeenCalledWith({}, 'inboxState', 'u1');
    expect(firestoreMock.onSnapshot.mock.calls[0][0]).toEqual({ __doc: 'inboxState/u1' });
  });

  it('hands over the completed stamps as a set, dropping those older than a term', () => {
    const cb = vi.fn();
    subscribeReviewedStackIds({} as never, 'u1', cb, undefined, () => NOW);
    const onNext = firestoreMock.onSnapshot.mock.calls[0][1];
    onNext({
      data: () => ({
        seen: { 'att:contact:seen-only': new Date(NOW).toISOString() },
        completed: {
          'att:contact:c1': new Date(NOW - DAY).toISOString(),
          'att:contact:old': new Date(NOW - 400 * DAY).toISOString(),
        },
      }),
    });
    expect([...cb.mock.calls[0][0]]).toEqual(['att:contact:c1']);
  });

  it('reads a missing document as nothing reviewed', () => {
    const cb = vi.fn();
    subscribeReviewedStackIds({} as never, 'u1', cb);
    firestoreMock.onSnapshot.mock.calls[0][1]({ data: () => undefined });
    expect(cb.mock.calls[0][0].size).toBe(0);
  });

  it('passes a read error to onError', () => {
    const onError = vi.fn();
    subscribeReviewedStackIds({} as never, 'u1', vi.fn(), onError);
    const err = new Error('denied');
    firestoreMock.onSnapshot.mock.calls[0][2](err);
    expect(onError).toHaveBeenCalledWith(err);
  });
});
