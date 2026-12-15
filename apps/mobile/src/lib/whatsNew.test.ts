import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  compareVersions,
  getLastSeenVersion,
  notesToShow,
  setLastSeenVersion,
  WHATS_NEW_STORAGE_KEY,
  type ReleaseNotes,
} from './whatsNew';

const notes: ReleaseNotes = {
  '1.19.0': { title: 'a', items: ['a1'] },
  '1.20.0': { title: 'b', items: ['b1'] },
  '1.9.0': { title: 'c', items: ['c1'] },
};

describe('compareVersions', () => {
  it('compares numerically, not as strings', () => {
    expect(compareVersions('1.10.0', '1.9.0')).toBeGreaterThan(0);
    expect(compareVersions('1.9.0', '1.10.0')).toBeLessThan(0);
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0);
  });
  it('treats missing parts as zero and ignores prerelease/build suffixes', () => {
    expect(compareVersions('1.2', '1.2.0')).toBe(0);
    expect(compareVersions('1.2.0-beta.1', '1.2.0')).toBe(0);
    expect(compareVersions('v2.0.0', '1.99.99')).toBeGreaterThan(0);
  });
});

describe('notesToShow', () => {
  it('shows nothing on a fresh install', () => {
    expect(notesToShow('1.19.0', null, notes)).toEqual([]);
  });
  it('shows nothing when already on the current version', () => {
    expect(notesToShow('1.19.0', '1.19.0', notes)).toEqual([]);
  });
  it('shows every newer noted version up to current, newest first', () => {
    const got = notesToShow('1.20.0', '1.8.0', notes);
    expect(got.map((n) => n.version)).toEqual(['1.20.0', '1.19.0', '1.9.0']);
  });
  it('excludes versions newer than current and already seen', () => {
    expect(notesToShow('1.19.5', '1.9.0', notes).map((n) => n.version)).toEqual(['1.19.0']);
  });
  it('skips versions without notes', () => {
    expect(notesToShow('1.18.4', '1.18.3', notes)).toEqual([]);
  });
  it('shows nothing when current is unknown', () => {
    expect(notesToShow(null, '1.0.0', notes)).toEqual([]);
  });
});

describe('last-seen storage', () => {
  beforeEach(() => AsyncStorage.clear());
  it('round-trips and returns null when unset', async () => {
    expect(await getLastSeenVersion()).toBeNull();
    await setLastSeenVersion('1.19.0');
    expect(await AsyncStorage.getItem(WHATS_NEW_STORAGE_KEY)).toBe('1.19.0');
    expect(await getLastSeenVersion()).toBe('1.19.0');
  });
});
