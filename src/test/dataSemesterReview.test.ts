import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Firestore } from 'firebase/firestore';
import type { Contact } from '../types';

const fs = vi.hoisted(() => ({
  snapshots: [] as { target: unknown; next: (snap: unknown) => void; error: (e: unknown) => void }[],
  set: [] as { path: string; data: Record<string, unknown> }[],
  batches: [] as { path: string; data: Record<string, unknown> }[][],
  updates: [] as { path: string; data: Record<string, unknown> }[],
  getDocs: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db: unknown, ...parts: string[]) => ({ path: parts.join('/') })),
  collectionGroup: vi.fn((_db: unknown, id: string) => ({ group: id })),
  doc: vi.fn((base: unknown, ...parts: string[]) =>
    parts.length ? { path: parts.join('/') } : { path: `${(base as { path: string }).path}/new-id`, id: 'new-id' },
  ),
  query: vi.fn((target: unknown, ...clauses: unknown[]) => ({ target, clauses })),
  where: vi.fn((field: string, op: string, value: unknown) => ({ where: field, op, value })),
  orderBy: vi.fn((field: string, dir: string) => ({ orderBy: field, dir })),
  getDocs: fs.getDocs,
  onSnapshot: vi.fn((target: unknown, next: (snap: unknown) => void, error: (e: unknown) => void) => {
    fs.snapshots.push({ target, next, error });
    return () => {};
  }),
  setDoc: vi.fn(async (ref: { path: string }, data: Record<string, unknown>) => {
    fs.set.push({ path: ref.path, data });
  }),
  updateDoc: vi.fn(async (ref: { path: string }, data: Record<string, unknown>) => {
    fs.updates.push({ path: ref.path, data });
  }),
  writeBatch: vi.fn(() => {
    const writes: { path: string; data: Record<string, unknown> }[] = [];
    return {
      set: (ref: { path: string }, data: Record<string, unknown>) => writes.push({ path: ref.path, data }),
      commit: async () => {
        fs.batches.push(writes);
      },
    };
  }),
  serverTimestamp: vi.fn(() => 'ts'),
}));

import {
  freezeReviewToBoard,
  loadReviewData,
  moveContactCarer,
  openTodosQuery,
  saveReviewList,
  saveReviewNote,
  saveReviewSection,
  saveReviewSectionNotes,
  subscribeOpenTodos,
  subscribeReviewList,
  subscribeReviewNotes,
  subscribeReviewSections,
} from '../lib/data/semesterReview';

const db = {} as Firestore;
const snap = (docs: { id: string; data: Record<string, unknown>; path?: string }[]) => ({
  docs: docs.map((d) => ({ id: d.id, data: () => d.data, ref: { path: d.path ?? `x/${d.id}` } })),
});

beforeEach(() => {
  fs.snapshots.length = 0;
  fs.set.length = 0;
  fs.batches.length = 0;
  fs.updates.length = 0;
  vi.clearAllMocks();
});

describe('loadReviewData', () => {
  it('reads every source once and tags interactions with their person', async () => {
    fs.getDocs
      .mockResolvedValueOnce(snap([{ id: 'c1', data: { name: 'A' } }]))
      .mockResolvedValueOnce(snap([{ id: 'i1', data: { type: 'call' }, path: 'contacts/c1/interactions/i1' }]))
      .mockResolvedValueOnce(snap([{ id: 'g1', data: {} }]))
      .mockResolvedValueOnce(snap([{ id: 'r1', data: {} }]))
      .mockResolvedValueOnce(snap([{ id: 's1', data: { order: 0 } }]))
      .mockResolvedValueOnce(
        snap([
          { id: 't1', data: { from: 'u1', kind: 'nudge', body: 'ask', at: '2026-09-01T10:00:00' }, path: 'contacts/c1/threads/t1' },
          { id: 't2', data: { from: 'u1', kind: 'comment', body: 'team', at: '2026-09-02T10:00:00', scope: 'team' }, path: 'contacts/c1/threads/t2' },
        ]),
      )
      // The prayers, read once for the Community saints facts (#2149).
      .mockResolvedValueOnce(snap([{ id: 'p1', data: { contactId: 'c1', burden: 'Recover' } }]));
    const data = await loadReviewData(db);
    expect(data.contacts).toEqual([{ id: 'c1', name: 'A' }]);
    expect(data.interactions).toEqual([{ id: 'i1', type: 'call', contactId: 'c1' }]);
    expect(data.gatherings).toHaveLength(1);
    expect(data.rhythms).toHaveLength(1);
    expect(data.stages).toEqual([{ id: 's1', order: 0 }]);
    // The Thread is read once for the To ask counts; the Discussion stream is
    // not a signal about a person, so it stays out (#2145).
    expect(data.threads).toHaveLength(1);
    expect(data.threads[0]).toMatchObject({ id: 't1', contactId: 'c1', kind: 'nudge', body: 'ask' });
    expect(data.prayers).toEqual([{ id: 'p1', contactId: 'c1', burden: 'Recover' }]);
  });
});

describe('moveContactCarer', () => {
  it('patches only the carers and visibility, keeping the saved notes off the write', async () => {
    const contact = {
      id: 'c1',
      name: 'Sam Rivera',
      createdBy: 'u-kevin',
      carers: ['u-kevin', 'u-trainee'],
    } as Contact;
    const moved = await moveContactCarer(db, contact, 'u-tony', new Set(['u-kevin', 'u-tony']), {
      uid: 'u-tony',
      name: 'Tony',
    });
    expect(moved.carers).toEqual(['u-trainee', 'u-tony']);
    expect(moved.visibleTo).toEqual(['u-kevin', 'u-trainee', 'u-tony']);
    expect(fs.updates).toEqual([
      {
        path: 'contacts/c1',
        data: {
          carers: ['u-trainee', 'u-tony'],
          visibleTo: ['u-kevin', 'u-trainee', 'u-tony'],
          updatedAt: 'ts',
          updatedBy: 'u-tony',
          updatedByName: 'Tony',
        },
      },
    ]);
  });
});

describe('subscriptions', () => {
  it('maps notes, filling blanks', () => {
    const cb = vi.fn();
    subscribeReviewNotes(db, 'fall-2026', cb);
    expect(fs.snapshots[0].target).toEqual({ path: 'semester_reviews/fall-2026/notes' });
    fs.snapshots[0].next(snap([{ id: 'c1', data: { burden: 'b' } }]));
    expect(cb).toHaveBeenCalledWith({ c1: { burden: 'b', howItWent: '', teamNotes: '', notes: '' } });
  });

  it('maps the doc\'s section notes, and only the sections the app keeps', () => {
    const cb = vi.fn();
    subscribeReviewSections(db, 'fall-2026', cb);
    expect(fs.snapshots[0].target).toEqual({ path: 'semester_reviews/fall-2026/sections' });
    fs.snapshots[0].next(
      snap([
        { id: 'campus', data: { notes: '## Campus\n\nSinging grew', pins: ['change:campus:Bible Study'] } },
        { id: 'report', data: { notes: 'Sent' } },
        { id: 'gossip', data: { notes: 'no' } },
      ]),
    );
    expect(cb).toHaveBeenCalledWith({
      campus: { notes: '## Campus\n\nSinging grew', pins: ['change:campus:Bible Study'] },
      report: { notes: 'Sent', pins: [] },
    });
  });

  it("passes on a section's connector edit token for the live editor", () => {
    const cb = vi.fn();
    subscribeReviewSections(db, 'fall-2026', cb);
    fs.snapshots[0].next(
      snap([
        { id: 'campus', data: { notes: 'x', externalEditAt: '2026-12-14T18:00:00.000Z' } },
        { id: 'misc', data: { notes: 'y', externalEditAt: 5 } },
      ]),
    );
    expect(cb).toHaveBeenCalledWith({
      campus: { notes: 'x', pins: [], externalEditAt: '2026-12-14T18:00:00.000Z' },
      misc: { notes: 'y', pins: [] },
    });
  });

  it('keeps only string pins in a section\'s notes', () => {
    const cb = vi.fn();
    subscribeReviewSections(db, 'fall-2026', cb);
    fs.snapshots[0].next(snap([{ id: 'campus', data: { notes: 'x', pins: ['good', 3, null] } }]));
    expect(cb).toHaveBeenCalledWith({ campus: { notes: 'x', pins: ['good'] } });
  });

  it('keeps only string ids in the hand-made list', () => {
    const cb = vi.fn();
    subscribeReviewList(db, 'fall-2026', cb);
    fs.snapshots[0].next({ data: () => ({ added: ['a', 3, 'b'], removed: 'nope', ypAdded: ['y', null], steady: ['s', 4] }) });
    expect(cb).toHaveBeenCalledWith({ added: ['a', 'b'], removed: [], ypAdded: ['y'], steady: ['s'] });
    fs.snapshots[0].next({ data: () => undefined });
    expect(cb).toHaveBeenLastCalledWith({ added: [], removed: [], ypAdded: [] });
  });

  it("maps the to-dos still open, so Coordination can drop a completed one (#2142)", () => {
    const cb = vi.fn();
    subscribeOpenTodos(db, cb);
    // The query asks the server for pending only: a tick leaves it at once.
    expect(fs.snapshots[0].target).toEqual(openTodosQuery(db));
    expect(fs.snapshots[0].target).toEqual({
      target: { path: 'tasks' },
      clauses: [{ where: 'status', op: '==', value: 'pending' }],
    });
    fs.snapshots[0].next(
      snap([
        { id: 't1', data: { title: 'Book the room', dueDate: '2026-09-20', createdById: 'u1' } },
        { id: 't2', data: { title: 'Legacy row' } },
      ]),
    );
    expect(cb).toHaveBeenCalledWith([
      { id: 't1', title: 'Book the room', dueDate: '2026-09-20', createdById: 'u1' },
      { id: 't2', title: 'Legacy row', dueDate: null, createdById: null },
    ]);
  });

  it('sends errors to the handler, or logs them', () => {
    const onError = vi.fn();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    subscribeReviewNotes(db, 't', vi.fn(), onError);
    subscribeReviewNotes(db, 't', vi.fn());
    subscribeReviewList(db, 't', vi.fn(), onError);
    subscribeReviewList(db, 't', vi.fn());
    for (const s of fs.snapshots) s.error(new Error('denied'));
    expect(onError).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });
});

describe('writes', () => {
  const by = { uid: 'u1', name: 'Pat' };

  it('saves a note with who wrote it', async () => {
    await saveReviewNote(db, 't', 'c1', { burden: 'b', howItWent: 'h' }, by);
    expect(fs.set[0]).toEqual({
      path: 'semester_reviews/t/notes/c1',
      data: { burden: 'b', howItWent: 'h', teamNotes: '', notes: '', updatedAt: 'ts', updatedBy: 'u1', updatedByName: 'Pat' },
    });
    await saveReviewNote(db, 't', 'c1', { burden: '', howItWent: '', teamNotes: 'n' }, { uid: 'u1' });
    expect(fs.set[1].data).not.toHaveProperty('updatedByName');
    expect(fs.set[1].data.teamNotes).toBe('n');
  });

  it('saves a section\'s Markdown and its pinned insights, with who wrote it, capped at the rules\' limit', async () => {
    await saveReviewSection(db, 't', 'campus', { notes: '**Grew**', pins: ['change:campus:Bible Study'] }, by);
    expect(fs.set[0]).toEqual({
      path: 'semester_reviews/t/sections/campus',
      data: {
        notes: '**Grew**',
        pins: ['change:campus:Bible Study'],
        updatedAt: 'ts',
        updatedBy: 'u1',
        updatedByName: 'Pat',
      },
    });
    await saveReviewSection(db, 't', 'misc', { notes: 'x'.repeat(25000), pins: [] }, { uid: 'u1' });
    expect((fs.set[1].data.notes as string)).toHaveLength(20000);
    expect(fs.set[1].data).not.toHaveProperty('updatedByName');
    await saveReviewSection(
      db,
      't',
      'misc',
      { notes: '', pins: Array.from({ length: 20 }, (_, i) => `pin-${i}`) },
      { uid: 'u1' },
    );
    expect(fs.set[2].data.pins).toHaveLength(12);
  });

  it("saves a section's live notes alone, merged, so pins and the connector token stay", async () => {
    const { setDoc } = await import('firebase/firestore');
    await saveReviewSectionNotes(db, 't', 'campus', 'x'.repeat(25000), by);
    expect(fs.set[0].path).toBe('semester_reviews/t/sections/campus');
    expect(fs.set[0].data).toEqual({ notes: 'x'.repeat(20000), updatedAt: 'ts', updatedBy: 'u1', updatedByName: 'Pat' });
    expect(vi.mocked(setDoc).mock.calls[0][2]).toEqual({ merge: true });
  });

  it('freezes a page to the Board for the team', async () => {
    const id = await freezeReviewToBoard(db, { date: '2026-12-07', title: 'Review', md: '# x' }, { uid: 'u1' });
    expect(id).toBe('new-id');
    expect(fs.set[0].data).toMatchObject({ audience: 'team', title: 'Review', createdByName: '' });
  });

  it('saves the hand-made list without repeats', async () => {
    await saveReviewList(db, 't', { added: ['a', 'a', 'b'], removed: ['c'], ypAdded: ['y', 'y'], steady: ['s', 's'] }, by);
    expect(fs.set[0].data).toMatchObject({
      added: ['a', 'b'],
      removed: ['c'],
      ypAdded: ['y'],
      steady: ['s'],
      updatedByName: 'Pat',
    });
    await saveReviewList(db, 't', { added: [], removed: [], ypAdded: [] }, { uid: 'u1' });
    expect(fs.set[1].data).not.toHaveProperty('updatedByName');
  });
});
