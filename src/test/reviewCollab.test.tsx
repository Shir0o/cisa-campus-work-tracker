import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { Awareness } from 'y-protocols/awareness';
import type { Database } from 'firebase/database';
import {
  LIVE_CONNECT_TIMEOUT,
  SEED_GRACE,
  liveUserFor,
  reviewLiveDocId,
  useLivePeers,
  useLiveReviewDoc,
  type LiveReviewDocOptions,
} from '../lib/reviewCollab';
import { colorFor } from '../lib/presence';

// A provider that syncs when the test says so, and answers the two claims the
// way the test sets them.
const fake = vi.hoisted(() => ({
  instances: [] as {
    docId: string;
    basePath?: string;
    awareness?: unknown;
    seedMine: boolean;
    editMine: boolean;
    claimedTokens: string[];
    destroyed: boolean;
    sync: (degraded?: boolean) => Promise<void>;
  }[],
  seedMine: true,
  editMine: true,
}));

vi.mock('../lib/yjsRtdbProvider', () => {
  class RtdbYjsProvider {
    docId: string;
    basePath?: string;
    awareness?: unknown;
    seedMine = fake.seedMine;
    editMine = fake.editMine;
    claimedTokens: string[] = [];
    destroyed = false;
    private onSynced?: (degraded: boolean) => void | Promise<void>;
    constructor(
      _db: unknown,
      docId: string,
      _doc: unknown,
      opts: { basePath?: string; awareness?: unknown; onSynced?: (d: boolean) => void } = {},
    ) {
      this.docId = docId;
      this.basePath = opts.basePath;
      this.awareness = opts.awareness;
      this.onSynced = opts.onSynced;
      fake.instances.push(this);
    }
    async sync(degraded = false) {
      await this.onSynced?.(degraded);
    }
    async claimSeed() {
      return this.seedMine;
    }
    async claimExternalEdit(token: string) {
      this.claimedTokens.push(token);
      return this.editMine;
    }
    destroy() {
      this.destroyed = true;
    }
  }
  return { RtdbYjsProvider };
});

const rtdb = {} as Database;
const fillWith = (text: string) => (doc: Y.Doc) => doc.getText('t').insert(0, text);

function setup(overrides: Partial<LiveReviewDocOptions> = {}) {
  const seed = vi.fn(fillWith('stored'));
  const reseed = vi.fn((doc: Y.Doc) => {
    const t = doc.getText('t');
    t.delete(0, t.length);
    t.insert(0, 'from connector');
  });
  const props: LiveReviewDocOptions = {
    rtdb,
    docId: 'fall-2026~section~campus',
    seed,
    reseed,
    storedEmpty: false,
    ...overrides,
  };
  const hook = renderHook((p: LiveReviewDocOptions) => useLiveReviewDoc(p), { initialProps: props });
  return { hook, seed, reseed, props };
}

beforeEach(() => {
  fake.instances.length = 0;
  fake.seedMine = true;
  fake.editMine = true;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('reviewLiveDocId', () => {
  it('keeps RTDB-unsafe characters out of the key', () => {
    expect(reviewLiveDocId('fall-2026', 'note', 'a.b/c#d')).toBe('fall-2026~note~a_b_c_d');
  });
});

describe('useLiveReviewDoc', () => {
  it('stays single-user with no realtime backend or no box id', () => {
    expect(setup({ rtdb: null }).hook.result.current.state).toBe('single');
    expect(setup({ docId: null }).hook.result.current.state).toBe('single');
    expect(fake.instances).toHaveLength(0);
  });

  it('connects under the review path and seeds a new live doc from the stored copy', async () => {
    const { hook, seed } = setup();
    expect(hook.result.current.state).toBe('connecting');
    expect(fake.instances[0].basePath).toBe('semester_review_rtdb');
    await act(() => fake.instances[0].sync());
    expect(hook.result.current.state).toBe('live');
    expect(seed).toHaveBeenCalledTimes(1);
    expect(hook.result.current.doc?.getText('t').toString()).toBe('stored');
  });

  it("doesn't seed what a teammate already seeded", async () => {
    fake.seedMine = false;
    const { hook, seed } = setup({ storedEmpty: true });
    await act(() => fake.instances[0].sync());
    expect(hook.result.current.state).toBe('live');
    expect(seed).not.toHaveBeenCalled();
  });

  it('seeds after a grace wait when the seed was claimed but nothing was ever written', async () => {
    vi.useFakeTimers();
    fake.seedMine = false;
    const { hook, seed } = setup();
    let synced: Promise<void> | undefined;
    act(() => {
      synced = fake.instances[0].sync();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SEED_GRACE);
      await synced;
    });
    expect(seed).toHaveBeenCalledTimes(1);
    expect(hook.result.current.state).toBe('live');
  });

  it('gives up and stays single-user when the live doc is out of reach', async () => {
    vi.useFakeTimers();
    const { hook } = setup();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LIVE_CONNECT_TIMEOUT);
    });
    expect(hook.result.current.state).toBe('single');
    expect(fake.instances[0].destroyed).toBe(true);
  });

  it('stays single-user when the first read is degraded', async () => {
    const { hook, seed } = setup();
    await act(() => fake.instances[0].sync(true));
    expect(hook.result.current.state).toBe('single');
    expect(seed).not.toHaveBeenCalled();
  });

  it('applies a connector edit once, as it arrives', async () => {
    const { hook, reseed, props } = setup();
    await act(() => fake.instances[0].sync());
    expect(reseed).not.toHaveBeenCalled();
    await act(async () => {
      hook.rerender({ ...props, externalEditAt: '2026-12-14T18:00:00.000Z' });
    });
    expect(fake.instances[0].claimedTokens).toEqual(['2026-12-14T18:00:00.000Z']);
    expect(reseed).toHaveBeenCalledTimes(1);
    expect(hook.result.current.doc?.getText('t').toString()).toBe('from connector');
  });

  it('leaves a connector edit to the teammate who claimed it', async () => {
    fake.editMine = false;
    const { hook, reseed, props } = setup();
    await act(() => fake.instances[0].sync());
    await act(async () => {
      hook.rerender({ ...props, externalEditAt: '2026-12-14T18:00:00.000Z' });
    });
    expect(reseed).not.toHaveBeenCalled();
  });

  it("doesn't seed over a pending connector edit someone else is applying", async () => {
    fake.editMine = false;
    const { hook, seed } = setup({ externalEditAt: '2026-12-14T18:00:00.000Z', storedEmpty: false });
    await act(() => fake.instances[0].sync());
    expect(seed).not.toHaveBeenCalled();
    expect(hook.result.current.state).toBe('live');
  });

  it('closes the live doc when the box goes away', async () => {
    const { hook } = setup();
    await act(() => fake.instances[0].sync());
    hook.unmount();
    expect(fake.instances[0].destroyed).toBe(true);
  });
});

describe('presence in a live box', () => {
  it("publishes who is writing over the provider's awareness", async () => {
    const { hook } = setup({ me: { uid: 'u1', name: 'Tony' } });
    const awareness = fake.instances[0].awareness as Awareness;
    expect(awareness).toBeInstanceOf(Awareness);
    expect(awareness.getLocalState()?.user).toEqual({ uid: 'u1', name: 'Tony', color: colorFor('u1') });
    expect(hook.result.current.awareness).toBeNull();
    await act(() => fake.instances[0].sync());
    expect(hook.result.current.awareness).toBe(awareness);
  });

  it('publishes presence only while its box is the one on screen (#2278)', async () => {
    const { hook, props } = setup({ me: { uid: 'u1', name: 'Tony' }, active: false });
    const awareness = fake.instances[0].awareness as Awareness;
    await act(() => fake.instances[0].sync());
    expect(awareness.getLocalState()).toBeNull();
    act(() => hook.rerender({ ...props, active: true }));
    expect(awareness.getLocalState()?.user).toEqual({ uid: 'u1', name: 'Tony', color: colorFor('u1') });
    act(() => hook.rerender({ ...props, active: false }));
    expect(awareness.getLocalState()).toBeNull();
  });

  it('names someone without a display name', () => {
    expect(liveUserFor({ uid: 'u2', name: null }).name).toBe('Someone');
  });

  it("lists the teammates in the box, one face each, and leaves you out", () => {
    const awareness = new Awareness(new Y.Doc());
    awareness.setLocalStateField('user', liveUserFor({ uid: 'me', name: 'Tony' }));
    const { result } = renderHook(() => useLivePeers(awareness, 'me'));
    expect(result.current).toEqual([]);
    const other = new Awareness(new Y.Doc());
    act(() => {
      awareness.states.set(other.clientID, { user: liveUserFor({ uid: 'u3', name: 'Ana' }) });
      awareness.emit('change', [{ added: [other.clientID], updated: [], removed: [] }, 'remote']);
    });
    expect(result.current.map((p) => p.name)).toEqual(['Ana']);
    awareness.destroy();
    other.destroy();
  });

  it('shows no one when the box is not live', () => {
    const { result } = renderHook(() => useLivePeers(null, 'me'));
    expect(result.current).toEqual([]);
  });
});
