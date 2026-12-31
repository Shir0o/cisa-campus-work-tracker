import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { activeFirestoreDatabaseId, db } from './firebase';

export interface RouteDescription {
  pageLabel: string;
  resourceType?: string;
  resourceId?: string;
}

export function describeRoute(pathname: string): RouteDescription {
  if (pathname === '/' || pathname === '') return { pageLabel: 'Dashboard' };
  if (pathname.startsWith('/people/')) {
    const id = pathname.slice('/people/'.length).split('/')[0];
    return { pageLabel: 'Contact Detail', resourceType: 'contact', resourceId: id || undefined };
  }
  if (pathname.startsWith('/directory')) return { pageLabel: 'Contacts Directory' };
  if (pathname.startsWith('/board')) return { pageLabel: 'Board' };
  if (pathname.startsWith('/prayer')) return { pageLabel: 'Prayer List' };
  if (pathname.startsWith('/attendance')) return { pageLabel: 'Attendance' };
  if (pathname.startsWith('/gatherings')) return { pageLabel: 'Gatherings' };
  if (pathname.startsWith('/history')) return { pageLabel: 'History' };
  if (pathname.startsWith('/settings')) return { pageLabel: 'Settings' };
  if (pathname.startsWith('/admin/feedback')) return { pageLabel: 'Feedback Admin' };
  return { pageLabel: pathname.slice(0, 120) || 'Unknown' };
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

/**
 * Records a page or resource view to `accessLogs` in the active Firestore database.
 * Fire-and-forget so navigation is never blocked.
 */
export async function logPageView(input: LogPageViewInput): Promise<void> {
  if (import.meta.env.VITE_E2E_MODE === 'true') return;
  const trimmedPath = (input.path || '/').slice(0, 300);
  const trimmedLabel = (input.pageLabel || 'Page').slice(0, 120);

  try {
    await addDoc(collection(db, 'accessLogs'), {
      uid: input.user.uid,
      email: input.user.email || '',
      displayName: input.user.displayName || input.user.email?.split('@')[0] || 'Member',
      role: input.role || 'unknown',
      platform: 'web',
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
