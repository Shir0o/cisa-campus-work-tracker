// "What's new" — decides which release notes to show once after an update.
// The notes themselves live in releaseNotes.ts (bundled, no server).
import AsyncStorage from '@react-native-async-storage/async-storage';

export const WHATS_NEW_STORAGE_KEY = 'whatsNew.lastSeenVersion';

export interface ReleaseNote {
  /** i18n key */
  title: string;
  /** i18n keys, one per bullet */
  items: string[];
}
export type ReleaseNotes = Record<string, ReleaseNote>;
export type VersionedNote = ReleaseNote & { version: string };

function parts(v: string): number[] {
  const core = v.trim().replace(/^v/i, '').split(/[-+]/)[0];
  return core.split('.').map((p) => parseInt(p, 10) || 0);
}

/** Numeric semver-ish compare; prerelease/build suffixes are ignored. */
export function compareVersions(a: string, b: string): number {
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Notes for versions in (lastSeen, current], newest first. Fresh install → none. */
export function notesToShow(
  current: string | null | undefined,
  lastSeen: string | null,
  notes: ReleaseNotes,
): VersionedNote[] {
  if (!current || !lastSeen) return [];
  return Object.keys(notes)
    .filter((v) => compareVersions(v, lastSeen) > 0 && compareVersions(v, current) <= 0)
    .sort((a, b) => compareVersions(b, a))
    .map((version) => ({ version, ...notes[version] }));
}

export async function getLastSeenVersion(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(WHATS_NEW_STORAGE_KEY);
  } catch {
    return null;
  }
}

export async function setLastSeenVersion(version: string): Promise<void> {
  try {
    await AsyncStorage.setItem(WHATS_NEW_STORAGE_KEY, version);
  } catch {
    /* unavailable storage: worst case the notice shows again */
  }
}
