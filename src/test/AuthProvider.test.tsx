import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AuthProvider, useAuth } from '../components/AuthProvider';
import { onAuthStateChanged, signOut, signInWithPopup, signInWithEmailAndPassword, GoogleAuthProvider, getMultiFactorResolver } from 'firebase/auth';
import { getDoc, setDoc, deleteDoc, updateDoc } from 'firebase/firestore';
import React from 'react';

// Mocks for Firebase Auth defined inside the factory
vi.mock('firebase/auth', () => {
  const mockSignOut = vi.fn().mockResolvedValue(undefined);
  const mockSignInWithPopup = vi.fn();
  const mockSignInWithEmailAndPassword = vi.fn();
  const mockGetMultiFactorResolver = vi.fn();
  const mockTotpAssertionForSignIn = vi.fn();
  const mockResolveSignIn = vi.fn();

  class MockGoogleAuthProvider {
    addScope = vi.fn();
    static credentialFromResult = vi.fn().mockReturnValue({
      accessToken: 'mock-access-token',
    });
  }

  return {
    getAuth: vi.fn(),
    onAuthStateChanged: vi.fn(),
    signInWithPopup: mockSignInWithPopup,
    GoogleAuthProvider: MockGoogleAuthProvider,
    signOut: mockSignOut,
    signInWithEmailAndPassword: mockSignInWithEmailAndPassword,
    getMultiFactorResolver: mockGetMultiFactorResolver,
    multiFactor: vi.fn(),
    TotpMultiFactorGenerator: {
      FACTOR_ID: 'totp',
      assertionForSignIn: mockTotpAssertionForSignIn,
    },
  };
});

// Mocks for Firebase Firestore
let mockOnSnapshotCallback: any = null;

vi.mock('firebase/firestore', () => ({
  getFirestore: vi.fn(),
  doc: vi.fn((_db, coll, id) => ({ path: `${coll}/${id}`, id })),
  getDoc: vi.fn(),
  setDoc: vi.fn().mockResolvedValue(undefined),
  deleteDoc: vi.fn().mockResolvedValue(undefined),
  updateDoc: vi.fn().mockResolvedValue(undefined),
  onSnapshot: vi.fn((_, callback) => {
    mockOnSnapshotCallback = callback;
    return vi.fn(); // unsubscribe
  }),
  serverTimestamp: vi.fn(() => 'mock-timestamp'),
}));

vi.mock('../lib/firebase', () => ({
  auth: {},
  db: {},
  defaultFirestoreDatabaseId: 'prod',
  setActiveFirestore: vi.fn(),
}));

vi.mock('../lib/webPush', () => ({
  registerWebPush: vi.fn().mockResolvedValue(true),
  unregisterWebPush: vi.fn().mockResolvedValue(undefined),
}));
import { registerWebPush, unregisterWebPush } from '../lib/webPush';

const TestComponent = () => {
  const { user, isAdmin, isManager, role, isApproved, loading, signIn, signInWithEmail, logOut } = useAuth();
  
  if (loading) return <div>Loading Auth...</div>;
  if (!user) return <div>Not logged in</div>;
  return (
    <div>
      <div>User: {user.email}</div>
      <div>isAdmin: {isAdmin.toString()}</div>
      <div>isManager: {isManager.toString()}</div>
      <div>role: {role}</div>
      <div>isApproved: {isApproved.toString()}</div>
      <button onClick={() => signIn()}>Sign In Google</button>
      <button onClick={() => signInWithEmail('test@campus.edu', 'password')}>Sign In Email</button>
      <button onClick={() => logOut()}>Log Out</button>
    </div>
  );
};

describe('AuthProvider', () => {
  const originalAlert = window.alert;

  beforeEach(() => {
    vi.clearAllMocks();
    window.alert = vi.fn();
    mockOnSnapshotCallback = null;
  });

  afterEach(() => {
    window.alert = originalAlert;
    vi.unstubAllGlobals();
  });

  it('renders loading state initially', () => {
    (onAuthStateChanged as any).mockImplementation(() => vi.fn());
    
    render(
      <AuthProvider>
        <TestComponent />
      </AuthProvider>
    );
    expect(screen.getByText('Loading Auth...')).toBeInTheDocument();
  });

  it('renders unauthenticated state when no user is present', async () => {
    (onAuthStateChanged as any).mockImplementation((auth: any, callback: any) => {
      callback(null);
      return vi.fn();
    });

    render(
      <AuthProvider>
        <TestComponent />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Not logged in')).toBeInTheDocument();
    });
  });

  it('keeps an uninvited user signed in but unapproved (no alert, no users doc)', async () => {
    const mockUser = {
      uid: 'uninvited-uid',
      email: 'uninvited@example.com',
      displayName: 'Uninvited User',
      getIdTokenResult: vi.fn().mockResolvedValue({ claims: {} })
    };

    (onAuthStateChanged as any).mockImplementation((auth: any, callback: any) => {
      callback(mockUser);
      return vi.fn();
    });

    // Mock doc(db, 'users', uid) to return no existing user doc
    // Mock doc(db, 'invitations', email) to return no invitation
    (getDoc as any).mockImplementation((docRef: any) => {
      return Promise.resolve({
        exists: () => false,
        data: () => null
      });
    });

    render(
      <AuthProvider>
        <TestComponent />
      </AuthProvider>
    );

    await waitFor(() => {
      // The user stays signed in but is never approved: the app renders the
      // "Access Restricted" screen (via ProtectedRoute) instead of a jarring
      // browser alert, and no users doc is created for an uninvited identity.
      expect(signOut).not.toHaveBeenCalled();
      expect(window.alert).not.toHaveBeenCalled();
      expect(setDoc).not.toHaveBeenCalled();
      expect(screen.getByText('User: uninvited@example.com')).toBeInTheDocument();
      expect(screen.getByText('isApproved: false')).toBeInTheDocument();
    });
  });

  it('creates a new user doc using invitation details when present', async () => {
    const mockUser = {
      uid: 'invited-uid',
      email: 'invited@example.com',
      displayName: 'Invited User',
      photoURL: 'photo.jpg',
      getIdTokenResult: vi.fn().mockResolvedValue({ claims: {} })
    };

    (onAuthStateChanged as any).mockImplementation((auth: any, callback: any) => {
      callback(mockUser);
      return vi.fn();
    });

    (getDoc as any).mockImplementation((docRef: any) => {
      if (docRef.path === 'users/invited-uid') {
        return Promise.resolve({
          exists: () => false,
        });
      }
      if (docRef.path === 'invitations/invited@example.com') {
        return Promise.resolve({
          exists: () => true,
          data: () => ({
            role: 'manager',
            approved: true,
          }),
        });
      }
      return Promise.resolve({ exists: () => false });
    });

    render(
      <AuthProvider>
        <TestComponent />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(setDoc).toHaveBeenCalledWith(
        expect.objectContaining({ path: 'users/invited-uid' }),
        expect.objectContaining({
          email: 'invited@example.com',
          displayName: 'Invited User',
          photoURL: 'photo.jpg',
          approved: true,
          role: 'manager',
        })
      );
      expect(deleteDoc).toHaveBeenCalledWith(
        expect.objectContaining({ path: 'invitations/invited@example.com' })
      );
      expect(screen.getByText('User: invited@example.com')).toBeInTheDocument();
      expect(screen.getByText('role: manager')).toBeInTheDocument();
      expect(screen.getByText('isApproved: true')).toBeInTheDocument();
      expect(screen.getByText('isManager: true')).toBeInTheDocument();
      expect(screen.getByText('isAdmin: false')).toBeInTheDocument();
    });
  });

  it('upgrades an existing user to admin automatically if they have the admin custom claim', async () => {
    const mockUser = {
      uid: 'admin-uid',
      email: 'admin@example.com',
      displayName: 'Admin User',
      getIdTokenResult: vi.fn().mockResolvedValue({ claims: { admin: true } })
    };

    (onAuthStateChanged as any).mockImplementation((auth: any, callback: any) => {
      callback(mockUser);
      return vi.fn();
    });

    (getDoc as any).mockResolvedValue({
      exists: () => true,
      data: () => ({
        role: 'manager', // not admin in firestore
        approved: false,   // not approved in firestore
      })
    });

    render(
      <AuthProvider>
        <TestComponent />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(updateDoc).toHaveBeenCalledWith(
        expect.objectContaining({ path: 'users/admin-uid' }),
        {
          role: 'admin',
          approved: true,
        }
      );
      expect(screen.getByText('role: admin')).toBeInTheDocument();
      expect(screen.getByText('isAdmin: true')).toBeInTheDocument();
      expect(screen.getByText('isManager: true')).toBeInTheDocument();
      expect(screen.getByText('isApproved: true')).toBeInTheDocument();
    });
  });

  it('asks the API for the role claim when the token disagrees with the user doc (#2054)', async () => {
    const getIdToken = vi.fn().mockResolvedValue('id-token');
    const mockUser = {
      uid: 'trainee-uid',
      email: 'trainee@example.com',
      displayName: 'Trainee User',
      getIdTokenResult: vi.fn().mockResolvedValue({ claims: {} }),
      getIdToken,
    };

    (onAuthStateChanged as any).mockImplementation((auth: any, callback: any) => {
      callback(mockUser);
      return vi.fn();
    });

    (getDoc as any).mockResolvedValue({
      exists: () => true,
      data: () => ({ role: 'manager', approved: true }),
    });

    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <TestComponent />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/sync-claims', {
        method: 'POST',
        headers: { Authorization: 'Bearer id-token' },
      });
      // The RTDB connection carries the token, so a new claim needs a new one.
      expect(getIdToken).toHaveBeenCalledWith(true);
    });
  });

  it('updates state dynamically in response to real-time Firestore user doc changes', async () => {
    const mockUser = {
      uid: 'listener-uid',
      email: 'listener@example.com',
      displayName: 'Listener User',
      getIdTokenResult: vi.fn().mockResolvedValue({ claims: {} })
    };

    (onAuthStateChanged as any).mockImplementation((auth: any, callback: any) => {
      callback(mockUser);
      return vi.fn();
    });

    (getDoc as any).mockResolvedValue({
      exists: () => true,
      data: () => ({
        role: 'manager',
        approved: false,
      })
    });

    render(
      <AuthProvider>
        <TestComponent />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('role: manager')).toBeInTheDocument();
      expect(screen.getByText('isApproved: false')).toBeInTheDocument();
    });

    expect(mockOnSnapshotCallback).not.toBeNull();

    // Trigger onSnapshot update approving them, wrapped in act
    act(() => {
      mockOnSnapshotCallback({
        exists: () => true,
        data: () => ({
          role: 'manager',
          approved: true,
        })
      });
    });

    await waitFor(() => {
      expect(screen.getByText('role: manager')).toBeInTheDocument();
      expect(screen.getByText('isApproved: true')).toBeInTheDocument();
      expect(screen.getByText('isManager: true')).toBeInTheDocument();
      expect(screen.getByText('isAdmin: false')).toBeInTheDocument();
    });
  });

  // Student and Community are cut. A stored legacy role reads as no role, and
  // with no role there is nothing to be approved for: the person lands on the
  // pending-approval screen instead of an app with no routes (no crash).
  it.each(['operator', 'viewer'])('reads a stored legacy %s role as no role, unapproved', async (legacy) => {
    const mockUser = {
      uid: 'legacy-uid',
      email: 'legacy@example.com',
      displayName: 'Legacy User',
      getIdTokenResult: vi.fn().mockResolvedValue({ claims: {} })
    };

    (onAuthStateChanged as any).mockImplementation((auth: any, callback: any) => {
      callback(mockUser);
      return vi.fn();
    });

    (getDoc as any).mockResolvedValue({
      exists: () => true,
      data: () => ({ role: legacy, approved: true }),
    });

    render(
      <AuthProvider>
        <TestComponent />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('User: legacy@example.com')).toBeInTheDocument();
    });
    expect(screen.getByText(/^role:/).textContent).toBe('role: ');
    expect(screen.getByText('isApproved: false')).toBeInTheDocument();

    // The live listener reads the same way.
    act(() => {
      mockOnSnapshotCallback({ exists: () => true, data: () => ({ role: legacy, approved: true }) });
    });
    await waitFor(() => {
      expect(screen.getByText(/^role:/).textContent).toBe('role: ');
      expect(screen.getByText('isApproved: false')).toBeInTheDocument();
    });
  });

  it('handles sign in, logout, and google sheet authorization functions', async () => {
    const mockUser = {
      uid: 'func-uid',
      email: 'func@example.com',
      displayName: 'Func User',
      getIdTokenResult: vi.fn().mockResolvedValue({ claims: {} })
    };

    (onAuthStateChanged as any).mockImplementation((auth: any, callback: any) => {
      callback(mockUser);
      return vi.fn();
    });

    (getDoc as any).mockResolvedValue({
      exists: () => true,
      data: () => ({
        role: 'manager',
        approved: true,
      })
    });

    render(
      <AuthProvider>
        <TestComponent />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('User: func@example.com')).toBeInTheDocument();
    });

    // Test sign in Google
    const signInBtn = screen.getByRole('button', { name: 'Sign In Google' });
    fireEvent.click(signInBtn);
    expect(signInWithPopup).toHaveBeenCalled();

    // Test sign in Email
    const signInEmailBtn = screen.getByRole('button', { name: 'Sign In Email' });
    fireEvent.click(signInEmailBtn);
    expect(signInWithEmailAndPassword).toHaveBeenCalledWith(
      expect.any(Object),
      'test@campus.edu',
      'password'
    );

    // Test logout
    const logOutBtn = screen.getByRole('button', { name: 'Log Out' });
    fireEvent.click(logOutBtn);
    await waitFor(() => expect(signOut).toHaveBeenCalled());
  });

  it('registers this browser for push on sign-in and forgets it before signing out', async () => {
    const mockUser = {
      uid: 'push-uid',
      email: 'push@example.com',
      displayName: 'Push User',
      getIdTokenResult: vi.fn().mockResolvedValue({ claims: {} }),
    };
    (onAuthStateChanged as any).mockImplementation((_auth: any, callback: any) => {
      callback(mockUser);
      return vi.fn();
    });
    (getDoc as any).mockResolvedValue({ exists: () => true, data: () => ({ role: 'admin', approved: true }) });
    const order: string[] = [];
    vi.mocked(unregisterWebPush).mockImplementationOnce(async () => { order.push('unregister'); });
    vi.mocked(signOut).mockImplementationOnce(async () => { order.push('signOut'); });

    render(
      <AuthProvider>
        <TestComponent />
      </AuthProvider>
    );

    await waitFor(() => expect(registerWebPush).toHaveBeenCalledWith('push-uid'));
    fireEvent.click(screen.getByRole('button', { name: 'Log Out' }));
    // The device doc can only be deleted while still signed in as its owner.
    await waitFor(() => expect(order).toEqual(['unregister', 'signOut']));
    expect(unregisterWebPush).toHaveBeenCalledWith('push-uid');
  });

  it('correctly sets isOwner and allows ownerViewRole switching for app owner', async () => {
    const ownerUser = {
      uid: 'owner-uid',
      email: 'yilongwang05@gmail.com',
      displayName: 'App Owner',
      getIdTokenResult: vi.fn().mockResolvedValue({ claims: { admin: true } })
    };

    (onAuthStateChanged as any).mockImplementation((auth: any, callback: any) => {
      callback(ownerUser);
      return vi.fn();
    });

    (getDoc as any).mockResolvedValue({
      exists: () => true,
      data: () => ({
        role: 'admin',
        approved: true,
      })
    });

    const OwnerTestComponent = () => {
      const { isOwner, role, actualRole, ownerViewRole, setOwnerViewRole } = useAuth();
      return (
        <div>
          <div>isOwner: {isOwner.toString()}</div>
          <div>role: {role}</div>
          <div>actualRole: {actualRole}</div>
          <div>ownerViewRole: {ownerViewRole || 'none'}</div>
          <button onClick={() => setOwnerViewRole('manager')}>Set Trainee</button>
          <button onClick={() => setOwnerViewRole(null)}>Reset</button>
        </div>
      );
    };

    render(
      <AuthProvider>
        <OwnerTestComponent />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('isOwner: true')).toBeInTheDocument();
      expect(screen.getByText('role: admin')).toBeInTheDocument();
      expect(screen.getByText('actualRole: admin')).toBeInTheDocument();
    });

    // Switch view to manager (Trainee)
    fireEvent.click(screen.getByRole('button', { name: 'Set Trainee' }));

    await waitFor(() => {
      expect(screen.getByText('role: manager')).toBeInTheDocument();
      expect(screen.getByText('actualRole: admin')).toBeInTheDocument();
      expect(screen.getByText('ownerViewRole: manager')).toBeInTheDocument();
    });

    // Reset view
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));

    await waitFor(() => {
      expect(screen.getByText('role: admin')).toBeInTheDocument();
      expect(screen.getByText('ownerViewRole: none')).toBeInTheDocument();
    });
  });

  it('allows ownerViewRole switching for non-owner admin users', async () => {
    const adminUser = {
      uid: 'admin-uid-2',
      email: 'kevinwmunga@gmail.com',
      displayName: 'Kevin Munga',
      getIdTokenResult: vi.fn().mockResolvedValue({ claims: { admin: true } })
    };

    (onAuthStateChanged as any).mockImplementation((auth: any, callback: any) => {
      callback(adminUser);
      return vi.fn();
    });

    (getDoc as any).mockResolvedValue({
      exists: () => true,
      data: () => ({
        role: 'admin',
        approved: true,
      })
    });

    const AdminTestComponent = () => {
      const { isOwner, role, actualRole, ownerViewRole, setOwnerViewRole } = useAuth();
      return (
        <div>
          <div>isOwner: {isOwner.toString()}</div>
          <div>role: {role}</div>
          <div>actualRole: {actualRole}</div>
          <div>ownerViewRole: {ownerViewRole || 'none'}</div>
          <button onClick={() => setOwnerViewRole('manager')}>Set Trainee</button>
        </div>
      );
    };

    render(
      <AuthProvider>
        <AdminTestComponent />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('isOwner: true')).toBeInTheDocument();
      expect(screen.getByText('role: admin')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Set Trainee' }));

    await waitFor(() => {
      expect(screen.getByText('role: manager')).toBeInTheDocument();
      expect(screen.getByText('actualRole: admin')).toBeInTheDocument();
      expect(screen.getByText('ownerViewRole: manager')).toBeInTheDocument();
    });
  });

  it('guarantees effectiveUserId is user.uid and clears stale impersonation for unauthorized users', async () => {
    localStorage.setItem('cisa.impersonate.v1', 'staff:cisa-admin');
    localStorage.setItem('cisa_owner_view_role', 'admin');

    const viewerUser = {
      uid: 'reviewer-uid',
      email: 'reviewer-appstore@campus.edu',
      displayName: 'App Store Reviewer',
      getIdTokenResult: vi.fn().mockResolvedValue({ claims: {} })
    };

    (onAuthStateChanged as any).mockImplementation((auth: any, callback: any) => {
      callback(viewerUser);
      return vi.fn();
    });

    (getDoc as any).mockResolvedValue({
      exists: () => true,
      data: () => ({
        role: 'manager',
        approved: true,
      })
    });

    const ImpersonationTestComponent = () => {
      const { user, effectiveUserId, isOwner, impersonateTarget } = useAuth();
      return (
        <div>
          <div>userUid: {user?.uid}</div>
          <div>effectiveUserId: {effectiveUserId}</div>
          <div>isOwner: {isOwner.toString()}</div>
          <div>hasTarget: {(!!impersonateTarget).toString()}</div>
        </div>
      );
    };

    render(
      <AuthProvider>
        <ImpersonationTestComponent />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('userUid: reviewer-uid')).toBeInTheDocument();
      expect(screen.getByText('effectiveUserId: reviewer-uid')).toBeInTheDocument();
      expect(screen.getByText('isOwner: false')).toBeInTheDocument();
      expect(screen.getByText('hasTarget: false')).toBeInTheDocument();
    });

    expect(localStorage.getItem('cisa.impersonate.v1')).toBeNull();
    expect(localStorage.getItem('cisa_owner_view_role')).toBeNull();
  });

  it('clears impersonation and ownerViewRole from localStorage on logOut', async () => {
    localStorage.setItem('cisa.impersonate.v1', 'staff:cisa-trainee');
    localStorage.setItem('cisa_owner_view_role', 'manager');

    const adminUser = {
      uid: 'admin-uid',
      email: 'admin@example.com',
      displayName: 'Admin',
      getIdTokenResult: vi.fn().mockResolvedValue({ claims: { admin: true } })
    };

    (onAuthStateChanged as any).mockImplementation((auth: any, callback: any) => {
      callback(adminUser);
      return vi.fn();
    });

    (getDoc as any).mockResolvedValue({
      exists: () => true,
      data: () => ({
        role: 'admin',
        approved: true,
      })
    });

    const LogoutTestComponent = () => {
      const { logOut, effectiveUserId } = useAuth();
      return (
        <div>
          <div>effectiveUserId: {effectiveUserId}</div>
          <button onClick={() => logOut()}>Log Out</button>
        </div>
      );
    };

    render(
      <AuthProvider>
        <LogoutTestComponent />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Log Out' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Log Out' }));

    await waitFor(() => {
      expect(signOut).toHaveBeenCalled();
      expect(localStorage.getItem('cisa.impersonate.v1')).toBeNull();
      expect(localStorage.getItem('cisa_owner_view_role')).toBeNull();
    });
  });

  it('populates user displayName from firestore doc when authUser displayName is missing', async () => {
    const emailUser = {
      uid: 'reviewer-uid-2',
      email: 'reviewer-appstore@yourdomain.com',
      displayName: null,
      photoURL: null,
      getIdTokenResult: vi.fn().mockResolvedValue({ claims: {} }),
    };

    (onAuthStateChanged as any).mockImplementation((auth: any, callback: any) => {
      callback(emailUser);
      return vi.fn();
    });

    (getDoc as any).mockResolvedValue({
      exists: () => true,
      data: () => ({
        displayName: 'App Store Reviewer',
        photoURL: 'https://example.com/rev.png',
        role: 'admin',
        approved: true,
      }),
    });

    const ProfileTestComponent = () => {
      const { user } = useAuth();
      return (
        <div>
          <div>displayName: {user?.displayName}</div>
          <div>photoURL: {user?.photoURL}</div>
        </div>
      );
    };

    render(
      <AuthProvider>
        <ProfileTestComponent />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('displayName: App Store Reviewer')).toBeInTheDocument();
      expect(screen.getByText('photoURL: https://example.com/rev.png')).toBeInTheDocument();
    });
  });

  it('updates effectiveUserId when owner impersonates a target or simulates a role', async () => {
    const adminUser = {
      uid: 'admin-uid',
      email: 'admin@cisa.campus',
      displayName: 'Admin User',
      getIdTokenResult: vi.fn().mockResolvedValue({ claims: {} }),
    };

    (onAuthStateChanged as any).mockImplementation((auth: any, callback: any) => {
      callback(adminUser);
      return vi.fn();
    });

    (getDoc as any).mockResolvedValue({
      exists: () => true,
      data: () => ({
        role: 'admin',
        approved: true,
      }),
    });

    const ImpersonationSwitchComponent = () => {
      const { effectiveUserId, effectiveUserName, setImpersonateTarget, setOwnerViewRole } = useAuth();
      return (
        <div>
          <div data-testid="effective-uid">{effectiveUserId}</div>
          <div data-testid="effective-name">{effectiveUserName}</div>
          <button
            onClick={() =>
              setImpersonateTarget({
                key: 'staff:tr-88',
                name: 'Trainee 88',
                initials: 'T8',
                sub: 'Trainee',
                note: 'The trainee workspace',
                role: 'manager',
                persona: { id: 'trainee', staffId: 'tr-88', name: 'Trainee 88', role: 'Trainee', initials: 'T8', first: 'Trainee' },
              })
            }
          >
            Impersonate Trainee 88
          </button>
          <button
            onClick={() => {
              setImpersonateTarget(null);
              setOwnerViewRole('manager');
            }}
          >
            Simulate Trainee Role
          </button>
        </div>
      );
    };

    render(
      <AuthProvider>
        <ImpersonationSwitchComponent />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('effective-uid')).toHaveTextContent('admin-uid');
      expect(screen.getByTestId('effective-name')).toHaveTextContent('Admin User');
    });

    fireEvent.click(screen.getByText('Impersonate Trainee 88'));
    expect(screen.getByTestId('effective-uid')).toHaveTextContent('tr-88');
    expect(screen.getByTestId('effective-name')).toHaveTextContent('Trainee 88');

    fireEvent.click(screen.getByText('Simulate Trainee Role'));
    expect(screen.getByTestId('effective-uid')).toHaveTextContent('cisa-trainee');
    expect(screen.getByTestId('effective-name')).toHaveTextContent('Trainee');
  });

  it('clears loading state when user doc fetch throws an error', async () => {
    const mockUser = {
      uid: 'error-uid',
      email: 'error@example.com',
      displayName: 'Error User',
      getIdTokenResult: vi.fn().mockResolvedValue({ claims: {} }),
    };

    (onAuthStateChanged as any).mockImplementation((auth: any, callback: any) => {
      callback(mockUser);
      return vi.fn();
    });

    (getDoc as any).mockRejectedValue(new Error('Firestore network error'));

    render(
      <AuthProvider>
        <TestComponent />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.queryByText('Loading Auth...')).not.toBeInTheDocument();
      expect(screen.getByText('User: error@example.com')).toBeInTheDocument();
    });
  });

  it('clears loading state and handles error when provisioning new user doc throws', async () => {
    const mockUser = {
      uid: 'prov-error-uid',
      email: 'prov-error@example.com',
      displayName: 'Prov Error User',
      getIdTokenResult: vi.fn().mockResolvedValue({ claims: {} }),
    };

    (onAuthStateChanged as any).mockImplementation((auth: any, callback: any) => {
      callback(mockUser);
      return vi.fn();
    });

    (getDoc as any).mockImplementation((docRef: any) => {
      if (docRef.path === 'users/prov-error-uid') {
        return Promise.resolve({ exists: () => false });
      }
      if (docRef.path === 'invitations/prov-error@example.com') {
        return Promise.resolve({
          exists: () => true,
          data: () => ({ role: 'manager', approved: true }),
        });
      }
      return Promise.resolve({ exists: () => false });
    });

    (setDoc as any).mockRejectedValueOnce(new Error('Permission denied or network failure on setDoc'));

    render(
      <AuthProvider>
        <TestComponent />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.queryByText('Loading Auth...')).not.toBeInTheDocument();
      expect(screen.getByText('User: prov-error@example.com')).toBeInTheDocument();
    });
  });

  it('surfaces a pending MFA challenge when sign-in demands a second factor and resolves it with a TOTP code', async () => {
    const mockUser = {
      uid: 'mfa-uid',
      email: 'mfa@example.com',
      displayName: 'MFA User',
      getIdTokenResult: vi.fn().mockResolvedValue({ claims: {} }),
    };

    (onAuthStateChanged as any).mockImplementation((auth: any, callback: any) => {
      callback(mockUser);
      return vi.fn();
    });

    (getDoc as any).mockResolvedValue({
      exists: () => true,
      data: () => ({ role: 'admin', approved: true }),
    });

    const mockResolveSignIn = vi.fn().mockResolvedValue({ user: { uid: 'mfa-uid' } });
    (getMultiFactorResolver as any).mockReturnValue({
      hints: [{ uid: 'factor-1', factorId: 'totp', displayName: 'Authenticator', enrollmentTime: 'x' }],
      resolveSignIn: mockResolveSignIn,
    });
    (signInWithEmailAndPassword as any).mockRejectedValue({ code: 'auth/multi-factor-auth-required' });

    const MfaTestComponent = () => {
      const { user, signInWithEmail, pendingMfa, completeMfaSignIn, cancelMfa } = useAuth();
      return (
        <div>
          <div>User: {user?.email}</div>
          <div>hasPending: {(!!pendingMfa).toString()}</div>
          <div>hintCount: {pendingMfa?.hints.length ?? 0}</div>
          <button onClick={() => signInWithEmail('mfa@example.com', 'password')}>Sign In Email</button>
          <button onClick={() => completeMfaSignIn('123456')}>Complete MFA</button>
          <button onClick={() => cancelMfa()}>Cancel MFA</button>
        </div>
      );
    };

    render(
      <AuthProvider>
        <MfaTestComponent />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('User: mfa@example.com')).toBeInTheDocument();
    });

    // Trigger the sign-in that throws the multi-factor-required error.
    fireEvent.click(screen.getByRole('button', { name: 'Sign In Email' }));

    await waitFor(() => {
      expect(screen.getByText('hasPending: true')).toBeInTheDocument();
      expect(screen.getByText('hintCount: 1')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Complete MFA' }));

    await waitFor(() => {
      expect(mockResolveSignIn).toHaveBeenCalled();
      expect(screen.getByText('hasPending: false')).toBeInTheDocument();
    });

    // Re-trigger the challenge, then cancel.
    fireEvent.click(screen.getByRole('button', { name: 'Sign In Email' }));
    await waitFor(() => {
      expect(screen.getByText('hasPending: true')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel MFA' }));
    await waitFor(() => {
      expect(screen.getByText('hasPending: false')).toBeInTheDocument();
    });
  });
});

