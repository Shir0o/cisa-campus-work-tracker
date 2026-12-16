import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  flushPendingSaves,
  hasPendingSaves,
  installUnloadGuard,
  registerPendingSave,
  reloadAfterSaving,
  resetPendingSaves,
  trackSave,
} from '../lib/pendingSaves';

const reload = vi.fn();
const originalLocation = window.location;

beforeEach(() => {
  resetPendingSaves();
  reload.mockReset();
  Object.defineProperty(window, 'location', { configurable: true, value: { ...originalLocation, reload } });
});

afterEach(() => {
  Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
  vi.useRealTimers();
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe('pending saves', () => {
  it('knows a box with unsent text until it unregisters', () => {
    let waiting = true;
    const off = registerPendingSave({ pending: () => waiting, flush: () => undefined });
    expect(hasPendingSaves()).toBe(true);
    waiting = false;
    expect(hasPendingSaves()).toBe(false);
    waiting = true;
    off();
    expect(hasPendingSaves()).toBe(false);
  });

  it('counts a save in flight until it lands, even one that fails', async () => {
    const ok = deferred();
    trackSave(ok.promise);
    expect(hasPendingSaves()).toBe(true);
    ok.resolve();
    await ok.promise;
    await Promise.resolve();
    expect(hasPendingSaves()).toBe(false);
    await trackSave(Promise.reject(new Error('offline'))).catch(() => undefined);
    await Promise.resolve();
    expect(hasPendingSaves()).toBe(false);
  });

  it('sends only the boxes with something waiting, and waits for their saves', async () => {
    const save = deferred();
    const waiting = vi.fn(() => save.promise);
    const idle = vi.fn();
    registerPendingSave({ pending: () => true, flush: waiting });
    registerPendingSave({ pending: () => false, flush: idle });
    let done = false;
    const flushed = flushPendingSaves().then(() => (done = true));
    expect(waiting).toHaveBeenCalledTimes(1);
    expect(idle).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(done).toBe(false);
    save.resolve();
    await flushed;
    expect(done).toBe(true);
  });

  it('stops waiting after the time limit', async () => {
    vi.useFakeTimers();
    registerPendingSave({ pending: () => true, flush: () => new Promise(() => undefined) });
    const flushed = flushPendingSaves(3000);
    await vi.advanceTimersByTimeAsync(3000);
    await expect(flushed).resolves.toBeUndefined();
  });

  it('keeps going when one box fails to send', async () => {
    const other = vi.fn(() => Promise.resolve());
    registerPendingSave({
      pending: () => true,
      flush: () => {
        throw new Error('broken');
      },
    });
    registerPendingSave({ pending: () => true, flush: other });
    await flushPendingSaves();
    expect(other).toHaveBeenCalledTimes(1);
  });

  it('reloads at once when nothing is waiting', () => {
    void reloadAfterSaving();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads only after the waiting text is saved', async () => {
    const save = deferred();
    registerPendingSave({ pending: () => true, flush: () => save.promise });
    const reloading = reloadAfterSaving();
    await Promise.resolve();
    expect(reload).not.toHaveBeenCalled();
    save.resolve();
    await reloading;
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('asks before the tab closes while text is unsaved, and sends it', () => {
    installUnloadGuard();
    const flush = vi.fn();
    let waiting = false;
    registerPendingSave({ pending: () => waiting, flush });

    const quiet = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(quiet);
    expect(quiet.defaultPrevented).toBe(false);

    waiting = true;
    const unsaved = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unsaved);
    expect(unsaved.defaultPrevented).toBe(true);
    expect(flush).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event('pagehide'));
    expect(flush).toHaveBeenCalledTimes(2);
  });
});
