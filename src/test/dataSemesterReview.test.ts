import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Firestore } from 'firebase/firestore';
import type { Auth } from 'firebase/auth';

const fs = vi.hoisted(() => ({
  snapshots: [] as { target: unknown; next: (snap: unknown) => void; error: (e: unknown) => void }[],
  set: [] as { path: string; data: Record<string, unknown> }[],
  batches: [] as { path: string; data: Record<string, unknown> }[][],
  getDocs: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db: unknown, ...parts: string[]) => ({ path: parts.join('/') })),
  collectionGroup: vi.fn((_db: unknown, id: string) => ({ group: id })),
  doc: vi.fn((base: unknown, ...parts: string[]) =>
    parts.length ? { path: parts.join('/') } : { path: `${(base as { path: string }).path}/new-id`, id: 'new-id' },
  ),
  query: vi.fn((target: unknown, ...clauses: unknown[]) => ({ target, clauses })),
  orderBy: vi.fn((field: string, dir: string) => ({ orderBy: field, dir })),
  getDocs: fs.getDocs,
  onSnapshot: vi.fn((target: unknown, next: (snap: unknown) => void, error: (e: unknown) => void) => {
    fs.snapshots.push({ target, next, error });
    return () => {};
  }),
  setDoc: vi.fn(async (ref: { path: string }, data: Record<string, unknown>) => {
    fs.set.push({ path: ref.path, data });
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

const auth = vi.hoisted(() => ({
  popup: vi.fn(),
  fromResult: vi.fn(),
  fromError: vi.fn(),
}));

vi.mock('firebase/auth', () => {
  class GoogleAuthProvider {
    scopes: string[] = [];
    addScope(scope: string) {
      this.scopes.push(scope);
    }
    static credentialFromResult = auth.fromResult;
    static credentialFromError = auth.fromError;
  }
  return { GoogleAuthProvider, reauthenticateWithPopup: auth.popup };
});

import {
  DEFAULT_ATTENDANCE_TAB,
  freezeReviewToBoard,
  importReviewNotes,
  importReviewSections,
  loadReviewData,
  readSheetTab,
  requestSheetsToken,
  saveReviewList,
  saveReviewNote,
  saveReviewSection,
  saveReviewSettings,
  SECTION_NOTES_MAX,
  sheetIdOf,
  subscribeReviewList,
  subscribeReviewNotes,
  subscribeReviewSections,
  subscribeReviewSettings,
} from '../lib/data/semesterReview';

const db = {} as Firestore;
const snap = (docs: { id: string; data: Record<string, unknown>; path?: string }[]) => ({
  docs: docs.map((d) => ({ id: d.id, data: () => d.data, ref: { path: d.path ?? `x/${d.id}` } })),
});

beforeEach(() => {
  fs.snapshots.length = 0;
  fs.set.length = 0;
  fs.batches.length = 0;
  vi.clearAllMocks();
});

describe('loadReviewData', () => {
  it('reads every source once and tags interactions with their person', async () => {
    fs.getDocs
      .mockResolvedValueOnce(snap([{ id: 'c1', data: { name: 'A' } }]))
      .mockResolvedValueOnce(snap([{ id: 'i1', data: { type: 'call' }, path: 'contacts/c1/interactions/i1' }]))
      .mockResolvedValueOnce(snap([{ id: 'g1', data: {} }]))
      .mockResolvedValueOnce(snap([{ id: 'r1', data: {} }]))
      .mockResolvedValueOnce(snap([{ id: 's1', data: { order: 0 } }]));
    const data = await loadReviewData(db);
    expect(data.contacts).toEqual([{ id: 'c1', name: 'A' }]);
    expect(data.interactions).toEqual([{ id: 'i1', type: 'call', contactId: 'c1' }]);
    expect(data.gatherings).toHaveLength(1);
    expect(data.rhythms).toHaveLength(1);
    expect(data.stages).toEqual([{ id: 's1', order: 0 }]);
  });
});

describe('subscriptions', () => {
  it('maps notes, filling blanks', () => {
    const cb = vi.fn();
    subscribeReviewNotes(db, 'fall-2026', cb);
    expect(fs.snapshots[0].target).toEqual({ path: 'semester_reviews/fall-2026/notes' });
    fs.snapshots[0].next(snap([{ id: 'c1', data: { burden: 'b' } }]));
    expect(cb).toHaveBeenCalledWith({ c1: { burden: 'b', howItWent: '', teamNotes: '' } });
  });

  it('keeps only string ids in the hand-made list', () => {
    const cb = vi.fn();
    subscribeReviewList(db, 'fall-2026', cb);
    fs.snapshots[0].next({ data: () => ({ added: ['a', 3, 'b'], removed: 'nope' }) });
    expect(cb).toHaveBeenCalledWith({ added: ['a', 'b'], removed: [] });
    fs.snapshots[0].next({ data: () => undefined });
    expect(cb).toHaveBeenLastCalledWith({ added: [], removed: [] });
  });

  it('falls back to the default tab', () => {
    const cb = vi.fn();
    subscribeReviewSettings(db, cb);
    fs.snapshots[0].next({ data: () => ({ attendanceSheet: 'id', attendanceTab: '' }) });
    expect(cb).toHaveBeenCalledWith({ attendanceSheet: 'id', attendanceTab: DEFAULT_ATTENDANCE_TAB });
    fs.snapshots[0].next({ data: () => ({ attendanceSheet: 5, attendanceTab: 'Logs' }) });
    expect(cb).toHaveBeenLastCalledWith({ attendanceSheet: '', attendanceTab: 'Logs' });
  });

  it('keeps only the doc\'s sections', () => {
    const cb = vi.fn();
    subscribeReviewSections(db, 'fall-2026', cb);
    expect(fs.snapshots[0].target).toEqual({ path: 'semester_reviews/fall-2026/sections' });
    fs.snapshots[0].next(
      snap([
        { id: 'campus', data: { notes: 'More singing' } },
        { id: 'report', data: {} },
        { id: 'students', data: { notes: 'not a section' } },
      ]),
    );
    expect(cb).toHaveBeenCalledWith({ campus: 'More singing', report: '' });
  });

  it('sends errors to the handler, or logs them', () => {
    const onError = vi.fn();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    subscribeReviewNotes(db, 't', vi.fn(), onError);
    subscribeReviewNotes(db, 't', vi.fn());
    subscribeReviewList(db, 't', vi.fn(), onError);
    subscribeReviewList(db, 't', vi.fn());
    subscribeReviewSettings(db, vi.fn(), onError);
    subscribeReviewSettings(db, vi.fn());
    subscribeReviewSections(db, 't', vi.fn(), onError);
    subscribeReviewSections(db, 't', vi.fn());
    for (const s of fs.snapshots) s.error(new Error('denied'));
    expect(onError).toHaveBeenCalledTimes(4);
    expect(log).toHaveBeenCalledTimes(4);
    log.mockRestore();
  });
});

describe('writes', () => {
  const by = { uid: 'u1', name: 'Pat' };

  it('saves a note with who wrote it', async () => {
    await saveReviewNote(db, 't', 'c1', { burden: 'b', howItWent: 'h' }, by);
    expect(fs.set[0]).toEqual({
      path: 'semester_reviews/t/notes/c1',
      data: { burden: 'b', howItWent: 'h', teamNotes: '', updatedAt: 'ts', updatedBy: 'u1', updatedByName: 'Pat' },
    });
    await saveReviewNote(db, 't', 'c1', { burden: '', howItWent: '', teamNotes: 'n' }, { uid: 'u1' });
    expect(fs.set[1].data).not.toHaveProperty('updatedByName');
    expect(fs.set[1].data.teamNotes).toBe('n');
  });

  it('freezes a page to the Board for the team', async () => {
    const id = await freezeReviewToBoard(db, { date: '2026-12-07', title: 'Review', md: '# x' }, { uid: 'u1' });
    expect(id).toBe('new-id');
    expect(fs.set[0].data).toMatchObject({ audience: 'team', title: 'Review', createdByName: '' });
  });

  it('imports notes in batches of 400', async () => {
    const entries = Array.from({ length: 401 }, (_, i) => ({
      contactId: `c${i}`,
      note: { burden: 'x'.repeat(5000), howItWent: 'h' },
    }));
    await importReviewNotes(db, 't', entries, by);
    expect(fs.batches.map((b) => b.length)).toEqual([400, 1]);
    expect((fs.batches[0][0].data.burden as string).length).toBe(4000);
    await importReviewNotes(db, 't', entries.slice(0, 1), { uid: 'u1' });
    expect(fs.batches[2][0].data).not.toHaveProperty('updatedByName');
  });

  it('saves a section\'s notes with who wrote them, cut to the limit', async () => {
    await saveReviewSection(db, 't', 'misc', 'Hall keys', by);
    expect(fs.set[0]).toEqual({
      path: 'semester_reviews/t/sections/misc',
      data: { notes: 'Hall keys', updatedAt: 'ts', updatedBy: 'u1', updatedByName: 'Pat' },
    });
    await saveReviewSection(db, 't', 'misc', 'x'.repeat(SECTION_NOTES_MAX + 5), { uid: 'u1' });
    expect((fs.set[1].data.notes as string).length).toBe(SECTION_NOTES_MAX);
    expect(fs.set[1].data).not.toHaveProperty('updatedByName');
  });

  it('imports sections in one batch, skipping blanks and anything that isn\'t a section', async () => {
    await importReviewSections(db, 't', { campus: 'Singing', report: '  ', ...({ students: 'x' } as object) }, by);
    expect(fs.batches[0]).toEqual([
      {
        path: 'semester_reviews/t/sections/campus',
        data: { notes: 'Singing', updatedAt: 'ts', updatedBy: 'u1', updatedByName: 'Pat' },
      },
    ]);
    await importReviewSections(db, 't', { misc: 'Keys' }, { uid: 'u1' });
    expect(fs.batches[1][0].data).not.toHaveProperty('updatedByName');
  });

  it('saves the hand-made list without repeats', async () => {
    await saveReviewList(db, 't', { added: ['a', 'a', 'b'], removed: ['c'] }, by);
    expect(fs.set[0].data).toMatchObject({ added: ['a', 'b'], removed: ['c'], updatedByName: 'Pat' });
    await saveReviewList(db, 't', { added: [], removed: [] }, { uid: 'u1' });
    expect(fs.set[1].data).not.toHaveProperty('updatedByName');
  });

  it('saves settings, trimming and defaulting the tab', async () => {
    await saveReviewSettings(db, { attendanceSheet: ' link ', attendanceTab: '  ' }, { uid: 'u1' });
    expect(fs.set[0]).toMatchObject({
      path: 'settings/semester_review',
      data: { attendanceSheet: 'link', attendanceTab: DEFAULT_ATTENDANCE_TAB },
    });
  });
});

describe('sheetIdOf', () => {
  it('takes the id from a link, or the value itself', () => {
    expect(sheetIdOf('https://docs.google.com/spreadsheets/d/abc-123_X/edit#gid=0')).toBe('abc-123_X');
    expect(sheetIdOf('  abc  ')).toBe('abc');
  });
});

describe('requestSheetsToken', () => {
  const signedIn = { currentUser: { uid: 'u1' } } as unknown as Auth;

  it('needs someone signed in', async () => {
    await expect(requestSheetsToken({ currentUser: null } as unknown as Auth)).rejects.toThrow('Not signed in.');
  });

  it("returns Google's token", async () => {
    auth.popup.mockResolvedValue({});
    auth.fromResult.mockReturnValue({ accessToken: 'tok' });
    await expect(requestSheetsToken(signedIn)).resolves.toBe('tok');
  });

  it('fails when Google gives no token', async () => {
    auth.popup.mockResolvedValue({});
    auth.fromResult.mockReturnValue(null);
    await expect(requestSheetsToken(signedIn)).rejects.toThrow('Google gave no access');
  });

  it("keeps Google's token when a later step fails", async () => {
    auth.popup.mockRejectedValue(new Error('second factor'));
    auth.fromError.mockReturnValueOnce({ accessToken: 'tok2' }).mockReturnValueOnce(null);
    await expect(requestSheetsToken(signedIn)).resolves.toBe('tok2');
    await expect(requestSheetsToken(signedIn)).rejects.toThrow('second factor');
  });
});

describe('readSheetTab', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('reads unformatted values as strings', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ values: [['Meeting Date', 'Event'], [46358, 'Bible Study', null]] }),
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const rows = await readSheetTab('https://docs.google.com/spreadsheets/d/abc/edit', "Bob's Logs", 'tok');
    expect(rows).toEqual([['Meeting Date', 'Event'], ['46358', 'Bible Study', '']]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/spreadsheets/abc/values/');
    expect(decodeURIComponent(url)).toContain("'Bob''s Logs'!A:D");
    expect(init.headers.Authorization).toBe('Bearer tok');
  });

  it("returns no rows for an empty tab", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }) as unknown as typeof fetch;
    await expect(readSheetTab('abc', 'T', 'tok')).resolves.toEqual([]);
  });

  it("passes on Google's error, or the status", async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({ error: { message: 'No access' } }) })
      .mockResolvedValueOnce({ ok: false, status: 500, json: async () => Promise.reject(new Error('bad')) }) as unknown as typeof fetch;
    await expect(readSheetTab('abc', 'T', 'tok')).rejects.toThrow('No access');
    await expect(readSheetTab('abc', 'T', 'tok')).rejects.toThrow('(500)');
  });
});
