import { Platform } from 'react-native';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { activeFirestoreDatabaseId, db } from './firebase';

export interface RouteDescription {
  pageLabel: string;
  resourceType?: string;
  resourceId?: string;
}

export function describeRoute(pathname: string): RouteDescription {
  if (!pathname || pathname === '/') return { pageLabel: 'Today' };
  if (pathname.startsWith('/people/')) {
    const id = pathname.slice('/people/'.length).split('/')[0];
    return { pageLabel: 'Contact Detail', resourceType: 'contact', resourceId: id || undefined };
  }
  if (pathname.startsWith('/directory') || pathname.includes('directory')) {
    return { pageLabel: 'Contacts' };
  }
  if (pathname.includes('prayer')) return { pageLabel: 'Prayers' };
  if (pathname.includes('attendance')) return { pageLabel: 'Attendance' };
  if (pathname.includes('board')) return { pageLabel: 'Board' };
  if (pathname.includes('settings')) return { pageLabel: 'Settings' };
  if (pathname.includes('more')) return { pageLabel: 'More' };
  return { pageLabel: pathname.slice(0, 120) };
}

export interface LogPageViewInput {
  user: User;
  role: string | null;
  path: string;
  pageLabel: string;
  resourceType?: string;
  resourceId?: string;
  resourceName?: string;
}

export async function logPageView(input: LogPageViewInput): Promise<void> {
  const platform = Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web';
  const trimmedPath = (input.path || '/').slice(0, 300);
  const trimmedLabel = (input.pageLabel || 'Screen').slice(0, 120);

  try {
    await addDoc(collection(db, 'accessLogs'), {
      uid: input.user.uid,
      email: input.user.email || '',
      displayName: input.user.displayName || input.user.email?.split('@')[0] || 'Member',
      role: input.role || 'unknown',
      platform,
      path: trimmedPath,
      pageLabel: trimmedLabel,
      resourceType: input.resourceType || null,
      resourceId: input.resourceId || null,
      resourceName: input.resourceName || null,
      databaseId: activeFirestoreDatabaseId,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal audit logging failure must not disrupt navigation.
  }
}
