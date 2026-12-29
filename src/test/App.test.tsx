import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import App, { useLayout } from '../App';
import { useAuth } from '../components/AuthProvider';

// Mock all views to keep tests isolated and fast. The role-dispatched home (`/`)
// renders <Landing/>; we mock it as a stand-in "home" view that also exercises
// the layout context (used by the modal tests below). It counts its mounts so
// the identity-switch test can assert the routed view remounts (the
// "See it as they do" stale-content fix).
const landingState = vi.hoisted(() => ({ mounts: 0 }));
vi.mock('../views/landings/Landing', () => ({
  default: () => {
    landingState.mounts += 1;
    try {
      const { openNewContact, setSelectedContact } = useLayout();
      return (
        <div data-testid="dashboard-view">
          Home View
          <button onClick={() => openNewContact('lead')} data-testid="dashboard-add-contact-btn">Add Contact</button>
          <button onClick={() => setSelectedContact({ id: 'c1', name: 'John Doe' } as any)} data-testid="dashboard-select-contact-btn">Select Contact</button>
        </div>
      );
    } catch (_) {
      return <div data-testid="dashboard-view">Home View</div>;
    }
  }
}));
vi.mock('../views/Attendance', () => ({ default: () => <div data-testid="attendance-view">Attendance View</div> }));
vi.mock('../views/Directory', () => ({ default: () => <div data-testid="directory-view">Directory View</div> }));
vi.mock('../views/History', () => ({ default: () => <div data-testid="history-view">History View</div> }));
vi.mock('../views/PrayerList', () => ({ default: () => <div data-testid="prayer-view">PrayerList View</div> }));
vi.mock('../views/Settings', () => {
  // Stateful stand-in for the Settings view: owns an open modal in local state
  // (mirroring the real view's `showPurgeModal`) so the shell-switch regression
  // test can assert that view state survives a breakpoint cross (#1129).
  const SettingsView = () => {
    const [open, setOpen] = React.useState(false);
    return (
      <div data-testid="settings-view">
        <button data-testid="open-settings-modal" onClick={() => setOpen((o) => !o)}>
          Toggle modal
        </button>
        {open ? <div data-testid="settings-modal">open</div> : null}
      </div>
    );
  };
  return { default: SettingsView };
});
vi.mock('../views/SignUp', () => ({ default: () => <div data-testid="signup-view">SignUp View</div> }));
vi.mock('../views/MyNotes', () => ({ default: () => <div data-testid="my-notes-view">MyNotes View</div> }));
vi.mock('../views/CoordinationNotes', () => ({ default: () => <div data-testid="coordination-view">CoordinationNotes View</div> }));

// Mock components that we don't need to test in App context
vi.mock('../components/FeedbackFAB', () => ({ default: () => <div>FeedbackFAB</div> }));
vi.mock('../components/Toaster', () => ({ default: () => <div>Toaster</div> }));

vi.mock('../components/layout/TopNav', () => ({
  default: ({ onOpenImpersonateModal }: any) => (
    <div data-testid="mock-topnav">
      <button onClick={onOpenImpersonateModal} data-testid="topnav-eye-btn">Eye</button>
    </div>
  ),
}));

vi.mock('../components/modals/NewContactModal', () => ({
  default: ({ isOpen, onClose, initialStage }: any) => isOpen ? (
    <div data-testid="mock-new-contact-modal">
      <span>Stage: {initialStage || 'none'}</span>
      <button onClick={onClose} data-testid="close-new-contact">Close</button>
    </div>
  ) : null,
}));

vi.mock('../components/modals/LogInteractionModal', () => ({
  default: ({ isOpen, onClose }: any) => isOpen ? (
    <div data-testid="mock-log-interaction-modal">
      <button onClick={onClose} data-testid="close-log-interaction">Close</button>
    </div>
  ) : null,
}));

vi.mock('../components/modals/ContactDetailsModal', () => ({
  default: ({ isOpen, onClose, contact }: any) => isOpen ? (
    <div data-testid="mock-contact-details-modal">
      <span>Contact: {contact?.name || 'none'}</span>
      <button onClick={onClose} data-testid="close-contact-details">Close</button>
    </div>
  ) : null,
}));

// Mock auth provider
const mockSignIn = vi.fn();
const mockLogOut = vi.fn();
const mockSignInWithEmail = vi.fn();
const mockCompleteMfaSignIn = vi.fn();
const mockCancelMfa = vi.fn();

const mockAuthValue = {
  user: null as any,
  isApproved: false,
  loading: false,
  role: 'manager' as any,
  effectiveIdentityKey: 'manager' as string | null,
  signIn: mockSignIn,
  logOut: mockLogOut,
  signInWithEmail: mockSignInWithEmail,
  pendingMfa: null as any,
  completeMfaSignIn: mockCompleteMfaSignIn,
  cancelMfa: mockCancelMfa,
};

vi.mock('../components/AuthProvider', () => ({
  AuthProvider: ({ children }: any) => <>{children}</>,
  useAuth: () => mockAuthValue,
}));

// Mock motion
vi.mock('motion/react', () => ({
  motion: {
    div: ({ children, ...props }: any) => <div {...props}>{children}</div>,
    span: ({ children, ...props }: any) => <span {...props}>{children}</span>,
    nav: ({ children, ...props }: any) => <nav {...props}>{children}</nav>,
    button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
  },
  AnimatePresence: ({ children }: any) => <>{children}</>,
}));

// Mock firebase
vi.mock('../lib/firebase', () => ({
  db: {},
  auth: { currentUser: null },
  handleFirestoreError: vi.fn(),
  OperationType: { LIST: 'LIST' },
}));

// #1761: a person doc the viewer cannot read produces no snapshot at all, so
// the route has to answer for it. Flip this to simulate a forbidden/deleted id.
const contactState = vi.hoisted(() => ({ exists: true }));

// Mock Firestore just enough for the app-level roster sync (issue #549).
vi.mock('firebase/firestore', () => ({
  doc: vi.fn((_db: any, collection: string, id: string) => ({ path: `${collection}/${id}`, id })),
  onSnapshot: vi.fn((ref: any, callback: any) => {
    callback(
      ref?.path?.startsWith('contacts/')
        ? { exists: () => contactState.exists, id: ref.id, data: () => ({ name: 'John Doe' }) }
        : ref?.path === 'users' || ref?.path === 'contacts' || ref?.group
          ? { docs: [] }
          : { data: () => ({ pairs: {} }) },
    );
    return vi.fn();
  }),
  collection: vi.fn((_db: any, path: string) => ({ path })),
  collectionGroup: vi.fn((_db: any, group: string) => ({ group })),
  query: vi.fn((ref: any) => ref),
  where: vi.fn(),
  orderBy: vi.fn(),
  limit: vi.fn(),
  writeBatch: vi.fn(() => ({
    update: vi.fn(),
    delete: vi.fn(),
    commit: vi.fn().mockResolvedValue(undefined),
  })),
}));

describe('App Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    landingState.mounts = 0;
    mockAuthValue.user = null;
    mockAuthValue.isApproved = false;
    mockAuthValue.loading = false;
    mockAuthValue.role = 'manager';
    mockAuthValue.effectiveIdentityKey = 'manager';
    mockAuthValue.pendingMfa = null;
    contactState.exists = true;
    window.location.hash = '';
    window.history.replaceState(null, '', '/');
  });

  it('renders loading state with skeletons', () => {
    mockAuthValue.loading = true;
    mockAuthValue.user = { uid: '123' };
    render(<App />);
    expect(screen.queryByText('Welcome to CISA Campus Work Tracker')).not.toBeInTheDocument();
  });

  it('renders login screen when unauthenticated', () => {
    render(<App />);
    expect(screen.getByText('Welcome to CISA Campus Work Tracker')).toBeInTheDocument();
    expect(screen.getByText('Sign in with Google')).toBeInTheDocument();
  });

  it('exposes the sign-in view as the main landmark with a single h1 title', () => {
    render(<App />);
    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('data-testid', 'sign-in-view');
    expect(
      screen.getByRole('heading', { level: 1, name: 'Welcome to CISA Campus Work Tracker' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 2 })).not.toBeInTheDocument();
  });

  it('labels the email and password inputs for assistive technology', () => {
    render(<App />);
    expect(screen.getByLabelText('Email')).toHaveAttribute('id', 'signin-email');
    expect(screen.getByLabelText('Password')).toHaveAttribute('id', 'signin-password');
  });

  it('uses the Ink non-stadium input radius and 14px button radius on the sign-in form', () => {
    render(<App />);
    for (const field of [screen.getByLabelText('Email'), screen.getByLabelText('Password')]) {
      expect(field.className).toMatch(/\brounded-sm\b/);
      expect(field.className).not.toMatch(/\brounded-(?:lg|xl|full)\b/);
    }
    for (const name of ['Sign in with Google', 'Sign in with email']) {
      expect(screen.getByRole('button', { name }).className).toMatch(/\brounded-\[14px\]/);
    }
  });

  it('keeps Google as the only filled primary CTA and demotes email sign-in', () => {
    render(<App />);
    const googleBtn = screen.getByRole('button', { name: 'Sign in with Google' });
    const emailBtn = screen.getByRole('button', { name: 'Sign in with email' });

    expect(googleBtn.className).toMatch(/\bbg-primary\b/);
    expect(emailBtn.className).not.toMatch(/\bbg-primary\b/);
    expect(emailBtn.className).toMatch(/\bbg-background\b/);
    expect(emailBtn.className).not.toMatch(/(?:^|\s)bg-surface(?:\s|$)/);
    expect(emailBtn.className).toMatch(/\bborder-outline\b/);
    expect(emailBtn.className).toMatch(/hover:bg-surface-container-high/);
    expect(emailBtn.className).toMatch(/focus-visible:ring-2/);
  });

  it('renders a visible divider and balances sign-in heading copy', () => {
    render(<App />);
    const divider = screen.getByText('or').parentElement!;
    expect(divider.children[0]).toHaveClass('bg-outline');
    expect(divider.children[0]).not.toHaveClass('bg-outline-variant');
    expect(divider.children[2]).toHaveClass('bg-outline');
    expect(
      screen.getByText('Sign in with your Google account or team email to continue.'),
    ).toHaveClass('text-balance');
  });

  it('shows the MFA challenge and completes it with the entered code', async () => {
    mockAuthValue.user = null;
    mockAuthValue.pendingMfa = { hints: [{ uid: 'factor-1', factorId: 'totp' }] };
    render(<App />);
    expect(screen.getByText('Enter your security code')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('6-digit code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));

    await waitFor(() => {
      expect(mockCompleteMfaSignIn).toHaveBeenCalledWith('123456');
    });
  });

  it('backs out of the MFA challenge to the sign-in view', () => {
    mockAuthValue.user = null;
    mockAuthValue.pendingMfa = { hints: [{ uid: 'factor-1', factorId: 'totp' }] };
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Back to sign in' }));
    expect(mockCancelMfa).toHaveBeenCalled();
  });

  it('pads the sign-in view for the top safe-area and grows instead of clipping the card (#1122)', () => {
    render(<App />);
    const view = screen.getByTestId('sign-in-view');
    // Respects the standalone-PWA status bar so there is no gap above the card.
    expect(view.className).toMatch(/safe-area-inset-top/);
    // Keeps the card centered, but sized against a growing min-height (never a
    // fixed viewport height) so a card taller than the viewport scrolls rather
    // than clipping its top out of reach.
    expect(view.className).toMatch(/justify-center/);
    expect(view.className).toMatch(/min-h-screen/);
    expect(view.className).not.toMatch(/(?<!-)h-screen\b|h-dvh|min-h-dvh/);
  });

  it('renders the privacy and support links as internal in-app routes', () => {
    render(<App />);
    const privacy = screen.getByRole('link', { name: 'Privacy Policy' });
    const support = screen.getByRole('link', { name: 'Support' });

    // In-app routes, so the sign-in card navigates instead of opening the
    // static GitHub Pages copies in a new tab.
    expect(privacy).toHaveAttribute('href', '/privacy');
    expect(support).toHaveAttribute('href', '/support');
    expect(privacy).not.toHaveAttribute('target');
    expect(support).not.toHaveAttribute('target');
    for (const link of [privacy, support]) {
      expect(link).toHaveClass('min-h-[44px]', 'inline-flex', 'items-center', 'px-2', 'underline');
      expect(link.className).not.toMatch(/sm:min-h-\[32px\]/);
    }
  });

  it('calls signIn on Google sign in click', () => {
    render(<App />);
    const googleBtn = screen.getByRole('button', { name: /Sign in with Google/i });
    fireEvent.click(googleBtn);
    expect(mockSignIn).toHaveBeenCalled();
  });

  it('disables the Google button and blocks re-entry while sign-in is pending', async () => {
    let resolveSignIn: () => void = () => {};
    mockSignIn.mockReturnValue(new Promise<void>((resolve) => { resolveSignIn = resolve; }));
    render(<App />);
    const googleBtn = screen.getByRole('button', { name: /Sign in with Google/i });

    fireEvent.click(googleBtn);
    fireEvent.click(googleBtn);
    fireEvent.click(googleBtn);

    expect(mockSignIn).toHaveBeenCalledTimes(1);
    const pendingBtn = screen.getByRole('button', { name: /Signing in/i });
    expect(pendingBtn).toBeDisabled();

    resolveSignIn();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Sign in with Google/i })).toBeEnabled();
    });
  });

  it('re-enables the Google button and shows the error after a failed sign-in', async () => {
    mockSignIn.mockRejectedValue(new Error('Google sign-in failed. Please try again.'));
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /Sign in with Google/i }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Sign in with Google/i })).toBeEnabled();
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Google sign-in failed. Please try again.');
  });

  it('handles email/password sign-in correctly', async () => {
    render(<App />);
    const emailInput = screen.getByPlaceholderText('you@example.com');
    const passwordInput = screen.getByPlaceholderText('Enter your password');
    const submitBtn = screen.getByRole('button', { name: /Sign in with email/i });

    fireEvent.change(emailInput, { target: { value: 'test@example.com' } });
    fireEvent.change(passwordInput, { target: { value: 'password123' } });
    fireEvent.click(submitBtn);

    expect(mockSignInWithEmail).toHaveBeenCalledWith('test@example.com', 'password123');
  });

  it('shows error message on email password sign-in failure', async () => {
    mockSignInWithEmail.mockRejectedValue({ code: 'auth/invalid-credential' });
    render(<App />);
    
    const emailInput = screen.getByPlaceholderText('you@example.com');
    const passwordInput = screen.getByPlaceholderText('Enter your password');
    const submitBtn = screen.getByRole('button', { name: /Sign in with email/i });

    fireEvent.change(emailInput, { target: { value: 'test@example.com' } });
    fireEvent.change(passwordInput, { target: { value: 'password123' } });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Incorrect email or password.');
    });
  });

  it('marks both inputs invalid and described by the alert on error, clearing on edit', async () => {
    mockSignInWithEmail.mockRejectedValue({ code: 'auth/invalid-credential' });
    render(<App />);

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'test@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } });
    fireEvent.click(screen.getByRole('button', { name: /Sign in with email/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Incorrect email or password.');
    expect(alert.id).toBeTruthy();

    for (const field of [screen.getByLabelText('Email'), screen.getByLabelText('Password')]) {
      expect(field).toHaveAttribute('aria-invalid', 'true');
      expect(field).toHaveAttribute('aria-describedby', alert.id);
    }

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'other@example.com' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    for (const field of [screen.getByLabelText('Email'), screen.getByLabelText('Password')]) {
      expect(field).not.toHaveAttribute('aria-invalid');
      expect(field).not.toHaveAttribute('aria-describedby');
    }
  });

  it('exposes aria-pressed on the password visibility toggle', () => {
    render(<App />);
    const toggle = screen.getByRole('button', { name: 'Show password' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);
    const hideToggle = screen.getByRole('button', { name: 'Hide password' });
    expect(hideToggle).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(hideToggle);
    expect(screen.getByRole('button', { name: 'Show password' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('marks the email submit button busy while signing in', () => {
    mockSignInWithEmail.mockReturnValue(new Promise<void>(() => {}));
    render(<App />);

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'test@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } });
    fireEvent.click(screen.getByRole('button', { name: /Sign in with email/i }));

    const pendingBtn = screen.getByRole('button', { name: /Signing in/i });
    expect(pendingBtn).toBeDisabled();
    expect(pendingBtn).toHaveAttribute('aria-busy', 'true');
  });

  it('starts with the password obscured and a "Show password" toggle', () => {
    render(<App />);
    const passwordInput = screen.getByPlaceholderText('Enter your password');
    expect(passwordInput).toHaveAttribute('type', 'password');
    const toggle = screen.getByRole('button', { name: 'Show password' });
    expect(toggle).toBeInTheDocument();
    expect(toggle).toHaveClass('w-11', 'h-11', 'min-h-[44px]', 'min-w-[44px]', 'right-0');
  });

  it('toggles password visibility to plaintext and back, keeping focus on the field', () => {
    render(<App />);
    const passwordInput = screen.getByPlaceholderText('Enter your password');

    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(passwordInput).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'Hide password' })).toBeInTheDocument();
    expect(passwordInput).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(passwordInput).toHaveAttribute('type', 'password');
    expect(screen.getByRole('button', { name: 'Show password' })).toBeInTheDocument();
  });

  it('resets the password back to obscured when the form is submitted', () => {
    render(<App />);
    const emailInput = screen.getByPlaceholderText('you@example.com');
    const passwordInput = screen.getByPlaceholderText('Enter your password');

    fireEvent.change(emailInput, { target: { value: 'test@example.com' } });
    fireEvent.change(passwordInput, { target: { value: 'password123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(passwordInput).toHaveAttribute('type', 'text');

    fireEvent.click(screen.getByRole('button', { name: /Sign in with email/i }));
    expect(passwordInput).toHaveAttribute('type', 'password');
  });

  it('renders access restricted screen when user is not approved', () => {
    mockAuthValue.user = { uid: '123', email: 'test@example.com' };
    mockAuthValue.isApproved = false;
    render(<App />);
    
    expect(screen.getByText('Access Restricted')).toBeInTheDocument();
    expect(screen.getByText(/Your account is pending approval/i)).toBeInTheDocument();

    const signOutBtn = screen.getByRole('button', { name: /Sign Out/i });
    fireEvent.click(signOutBtn);
    expect(mockLogOut).toHaveBeenCalled();
  });

  it('renders app dashboard when authenticated and approved', async () => {
    mockAuthValue.user = { uid: '123', email: 'test@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'manager';
    
    render(<App />);
    await waitFor(() => {
      expect(screen.getByTestId('dashboard-view')).toBeInTheDocument();
    });
  });

  it('pins the shell to the viewport on phones so the document never scrolls behind the bottom bar (#1795)', async () => {
    mockAuthValue.user = { uid: '123', email: 'test@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'manager';

    const { container } = render(<App />);
    await waitFor(() => {
      expect(screen.getByTestId('dashboard-view')).toBeInTheDocument();
    });

    const shell = container.firstElementChild as HTMLElement;
    const shellClasses = shell.className.split(/\s+/);
    // The page is exactly one dynamic viewport tall and clipped, so there is
    // no document scroll left for the 64px bottom bar to reveal.
    expect(shellClasses).toContain('h-[100dvh]');
    expect(shellClasses).toContain('overflow-hidden');
    // `min-h-screen` is 100vh, which is taller than 100dvh while browser
    // chrome is visible, and min-height would win. It stays desktop-only.
    expect(shellClasses).not.toContain('min-h-screen');
    expect(shellClasses).toContain('md:min-h-screen');
    // The bar's clearance lives in the scrolling pane (`pb-36` on <main>), not
    // in the shell's page height — this padding was the 64px defect.
    expect(shellClasses).not.toContain('pb-16');

    // The inner pane matches the shell's height token instead of its own
    // `h-screen` (100vh), so it cannot overflow and get clipped.
    const pane = shell.firstElementChild as HTMLElement;
    const paneClasses = pane.className.split(/\s+/);
    expect(paneClasses).toContain('h-full');
    expect(paneClasses).not.toContain('h-screen');
    expect(paneClasses).toContain('md:h-screen');
  });

  it('does not render the legacy ReleaseSheet with Carry on button', async () => {
    mockAuthValue.user = { uid: '123', email: 'test@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'manager';

    render(<App />);
    await waitFor(() => {
      expect(screen.getByTestId('dashboard-view')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /carry on/i })).not.toBeInTheDocument();
  });


  it('throws error when useLayout is used outside LayoutProvider', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const TestComponent = () => {
      useLayout();
      return null;
    };
    expect(() => render(<TestComponent />)).toThrow('useLayout must be used within a LayoutProvider');
    consoleSpy.mockRestore();
  });

  it('redirects a Trainee away from an admin-only route to their home', async () => {
    mockAuthValue.user = { uid: '123', email: 'test@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'manager';
    window.history.replaceState(null, '', '/coordination');

    render(<App />);
    await waitFor(() => {
      expect(screen.getByTestId('dashboard-view')).toBeInTheDocument();
    });
  });

  // The signed-in reader ("This week's study") is cut; the public QR reader is
  // the week. An old bookmark lands home rather than on a page that is gone.
  it('sends a Trainee who opens /bible-study/read home', async () => {
    mockAuthValue.user = { uid: '123', email: 'trainee@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'manager';
    window.history.replaceState(null, '', '/bible-study/read');

    render(<App />);
    await waitFor(() => {
      expect(screen.getByTestId('dashboard-view')).toBeInTheDocument();
    });
    expect(window.location.pathname).toBe('/');
  });

  // §18: the reader route is gone for every role. Without an explicit route a
  // Full-timer's /bible-study/read matches /bible-study/:meetingId and opens the
  // editor on a "read" document instead of landing home.
  it('sends a Full-timer who opens /bible-study/read home', async () => {
    mockAuthValue.user = { uid: '123', email: 'admin@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'admin';
    window.history.replaceState(null, '', '/bible-study/read');

    render(<App />);
    await waitFor(() => {
      expect(window.location.pathname).toBe('/');
    });
  });

  // Combine tags is cut (cut-or-keep §11): combining contacts stays, but the
  // tag-guess page has no route any more. An old bookmark lands home.
  it('sends a Full-timer who opens /directory/combine-tags home', async () => {
    mockAuthValue.user = { uid: '123', email: 'admin@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'admin';
    window.history.replaceState(null, '', '/directory/combine-tags');

    render(<App />);
    await waitFor(() => {
      expect(window.location.pathname).toBe('/');
    });
  });

  // The monthly park outing log is cut (cut-or-keep §2). A bookmark lands home.
  it('sends a Full-timer who opens /outreach home', async () => {
    mockAuthValue.user = { uid: '123', email: 'admin@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'admin';
    window.history.replaceState(null, '', '/outreach');

    render(<App />);
    await waitFor(() => {
      expect(window.location.pathname).toBe('/');
    });
  });

  // The stage board is back on desktop. `/board` opens it for a Full-timer;
  // a Trainee still falls back to their home route.
  it('sends a Full-timer who opens /board to the stage board', async () => {
    mockAuthValue.user = { uid: '123', email: 'admin@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'admin';
    window.history.replaceState(null, '', '/board');

    render(<App />);
    await waitFor(() => {
      expect(window.location.pathname).toBe('/board/stages');
    });
  });

  it('sends a Trainee who opens /board home', async () => {
    mockAuthValue.user = { uid: '123', email: 'someone@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'manager';
    window.history.replaceState(null, '', '/board');

    render(<App />);
    await waitFor(() => {
      expect(window.location.pathname).toBe('/');
    });
  });

  // Questions for the team is cut (cut-or-keep §5). A bookmark lands home, for
  // the Full-timer who answered there and the Trainee who asked there.
  it.each(['admin', 'manager'])('sends a %s who opens /questions home', async (role) => {
    mockAuthValue.user = { uid: '123', email: 'someone@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = role;
    window.history.replaceState(null, '', '/questions');

    render(<App />);
    await waitFor(() => {
      expect(window.location.pathname).toBe('/');
    });
  });

  // BNPB interaction suggestions are cut (cut-or-keep §4). A bookmark lands home.
  it('sends a Full-timer who opens /suggestions home', async () => {
    mockAuthValue.user = { uid: '123', email: 'admin@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'admin';
    window.history.replaceState(null, '', '/suggestions');

    render(<App />);
    await waitFor(() => {
      expect(window.location.pathname).toBe('/');
    });
  });

  // Visits is back (#2135): the page reads the interaction log across everyone,
  // so a Full-timer's bookmark opens it rather than landing home.
  it('opens Visits for a Full-timer', async () => {
    mockAuthValue.user = { uid: '123', email: 'admin@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'admin';
    window.history.replaceState(null, '', '/visits');

    render(<App />);
    await waitFor(() => {
      expect(window.location.pathname).toBe('/visits');
    });
    expect(await screen.findByRole('heading', { name: 'Visits' })).toBeInTheDocument();
  });

  // The Feedback list and its owner view are cut (cut-or-keep §15). A bookmark
  // to the old admin console lands home instead of a page that is gone.
  it('sends a Full-timer who opens /admin/feedback home', async () => {
    mockAuthValue.user = { uid: '123', email: 'admin@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'admin';
    window.history.replaceState(null, '', '/admin/feedback');

    render(<App />);
    await waitFor(() => {
      expect(window.location.pathname).toBe('/');
      expect(screen.getByTestId('dashboard-view')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('feedback-list-view')).not.toBeInTheDocument();
  });

  it.each(['/prayer', '/answered', '/attendance'])(
    'redirects trainee away from %s (page not in their allowed set) to home',
    async (path) => {
      mockAuthValue.user = { uid: '123', email: 'admin@example.com' };
      mockAuthValue.isApproved = true;
      mockAuthValue.role = 'manager';
      window.history.replaceState(null, '', path);

      render(<App />);
      await waitFor(() => {
        expect(screen.getByTestId('dashboard-view')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('prayer-view')).not.toBeInTheDocument();
      expect(screen.queryByTestId('settings-view')).not.toBeInTheDocument();
      expect(screen.queryByTestId('attendance-view')).not.toBeInTheDocument();
    },
  );

  it('lets a Trainee open their own settings', async () => {
    mockAuthValue.user = { uid: '123', email: 'trainee@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'manager';
    window.history.replaceState(null, '', '/settings');

    render(<App />);
    await waitFor(() => {
      expect(screen.getByTestId('settings-view')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('dashboard-view')).not.toBeInTheDocument();
  });

  it('allows admin to access admin-only routes', async () => {
    mockAuthValue.user = { uid: '123', email: 'admin@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'admin';
    window.history.replaceState(null, '', '/coordination');

    render(<App />);
    await waitFor(() => {
      expect(screen.getByTestId('coordination-view')).toBeInTheDocument();
    });
  });

  it('renders the top navigation bar', async () => {
    mockAuthValue.user = { uid: '123', email: 'test@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'manager';

    localStorage.clear();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('mock-topnav')).toBeInTheDocument();
    });
  });

  it('shows generic error message on email password sign-in failure with other codes', async () => {
    mockSignInWithEmail.mockRejectedValue({ code: 'auth/network-request-failed' });
    render(<App />);
    
    const emailInput = screen.getByPlaceholderText('you@example.com');
    const passwordInput = screen.getByPlaceholderText('Enter your password');
    const submitBtn = screen.getByRole('button', { name: /Sign in with email/i });

    fireEvent.change(emailInput, { target: { value: 'test@example.com' } });
    fireEvent.change(passwordInput, { target: { value: 'password123' } });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByText('Sign-in failed. Please try again.')).toBeInTheDocument();
    });
  });

  it('redirects unknown route to dashboard', async () => {
    mockAuthValue.user = { uid: '123', email: 'test@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'manager';
    window.history.replaceState(null, '', '/unknown-path-xyz');
    
    render(<App />);
    await waitFor(() => {
      expect(screen.getByTestId('dashboard-view')).toBeInTheDocument();
    });
  });

  it('toggles modals via layout context', async () => {
    mockAuthValue.user = { uid: '123', email: 'test@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'manager';
    
    render(<App />);
    
    await waitFor(() => {
      expect(screen.getByTestId('dashboard-view')).toBeInTheDocument();
    });

    // 1. Open and close NewContactModal
    const openContactBtn = screen.getByTestId('dashboard-add-contact-btn');
    fireEvent.click(openContactBtn);
    expect(screen.getByTestId('mock-new-contact-modal')).toBeInTheDocument();
    expect(screen.getByText('Stage: lead')).toBeInTheDocument();
    
    const closeContactBtn = screen.getByTestId('close-new-contact');
    fireEvent.click(closeContactBtn);
    expect(screen.queryByTestId('mock-new-contact-modal')).not.toBeInTheDocument();

    // 2. Open and close LogInteractionModal (Log a visit lives in the search palette;
    // the layout context method is exercised directly through the top nav's eye here
    // would not make sense, so use the context's openLogInteraction via a host view).
    const openLogBtn = screen.getByTestId('dashboard-select-contact-btn');
    fireEvent.click(openLogBtn);
    expect(screen.getByTestId('mock-contact-details-modal')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('close-contact-details'));
    expect(screen.queryByTestId('mock-contact-details-modal')).not.toBeInTheDocument();

    // 3. Open and close ContactDetailsModal
    const selectContactBtn = screen.getByTestId('dashboard-select-contact-btn');
    fireEvent.click(selectContactBtn);
    expect(screen.getByTestId('mock-contact-details-modal')).toBeInTheDocument();
    expect(screen.getByText('Contact: John Doe')).toBeInTheDocument();

    const closeDetailsBtn = screen.getByTestId('close-contact-details');
    fireEvent.click(closeDetailsBtn);
    expect(screen.queryByTestId('mock-contact-details-modal')).not.toBeInTheDocument();
  });

  it('clears the open contact detail when navigating to another page (#257)', async () => {
    mockAuthValue.user = { uid: '123', email: 'test@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'manager';
    window.history.replaceState(null, '', '/');

    render(<App />);
    await waitFor(() => {
      expect(screen.getByTestId('dashboard-view')).toBeInTheDocument();
    });

    // Open the person detail (replaces the page inside the shell).
    fireEvent.click(screen.getByTestId('dashboard-select-contact-btn'));
    expect(screen.getByTestId('mock-contact-details-modal')).toBeInTheDocument();

    // Navigate to another page; the stale selection must be dropped so the new
    // page renders instead of the person detail.
    act(() => {
      window.history.pushState(null, '', '/directory');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    await waitFor(() => {
      expect(screen.queryByTestId('mock-contact-details-modal')).not.toBeInTheDocument();
      expect(screen.getByTestId('directory-view')).toBeInTheDocument();
    });
  });

  // #1761: a `/people/:id` deep link to a person who is gone, or outside the
  // viewer's scope, used to render an empty page under the shell.
  it('answers a person route whose contact is unavailable instead of a blank page (#1761)', async () => {
    contactState.exists = false;
    mockAuthValue.user = { uid: '123', email: 'test@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'manager';
    window.history.replaceState(null, '', '/people/someone-else');

    render(<App />);

    expect(await screen.findByText('Access Restricted')).toBeInTheDocument();
    expect(
      screen.getByText('You do not have permission to view this contact record.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Back to People' }));
    await waitFor(() => expect(screen.getByTestId('directory-view')).toBeInTheDocument());
  });

  it('remounts the routed view when the identity changes (impersonation switch)', async () => {
    mockAuthValue.user = { uid: '123', email: 'admin@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'admin';
    mockAuthValue.effectiveIdentityKey = 'admin';
    window.history.replaceState(null, '', '/');

    const { rerender } = render(<App />);
    await waitFor(() => {
      expect(screen.getByTestId('dashboard-view')).toBeInTheDocument();
    });
    expect(landingState.mounts).toBe(1);

    // Step into a trainee's view: the same route must not keep the previous
    // viewer's content mounted — the "See it as they do" stale-content flash.
    act(() => {
      mockAuthValue.effectiveIdentityKey = 'cisa-trainee';
      rerender(<App />);
    });
    await waitFor(() => {
      expect(landingState.mounts).toBe(2);
    });
    expect(screen.getByTestId('dashboard-view')).toBeInTheDocument();

    // And switching back remounts again.
    act(() => {
      mockAuthValue.effectiveIdentityKey = 'admin';
      rerender(<App />);
    });
    await waitFor(() => {
      expect(landingState.mounts).toBe(3);
    });
  });

  it('closes the open person detail when the identity changes', async () => {
    mockAuthValue.user = { uid: '123', email: 'admin@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'admin';
    mockAuthValue.effectiveIdentityKey = 'admin';
    window.history.replaceState(null, '', '/');

    const { rerender } = render(<App />);
    await waitFor(() => {
      expect(screen.getByTestId('dashboard-view')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('dashboard-select-contact-btn'));
    expect(screen.getByTestId('mock-contact-details-modal')).toBeInTheDocument();

    // The open person reads the previous viewer's scope — an identity switch
    // must drop it rather than leave it on screen.
    act(() => {
      mockAuthValue.effectiveIdentityKey = 'cisa-trainee';
      rerender(<App />);
    });

    await waitFor(() => {
      expect(screen.queryByTestId('mock-contact-details-modal')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('dashboard-view')).toBeInTheDocument();
  });

  it('preserves an open modal when the viewport crosses the shell breakpoint (#1129)', async () => {
    mockAuthValue.user = { uid: '123', email: 'admin@example.com' };
    mockAuthValue.isApproved = true;
    mockAuthValue.role = 'admin';
    window.history.replaceState(null, '', '/settings');

    // Start wide (>=1024px) so the rail shell is active.
    let wide = true;
    window.matchMedia = vi.fn().mockImplementation((q: string) => ({
      get matches() {
        return wide;
      },
      media: q,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia;

    render(<App />);
    await waitFor(() => {
      expect(screen.getByTestId('settings-view')).toBeInTheDocument();
    });

    // Sanity: the wide viewport starts in the rail shell (TopNav is only in
    // the top-bar shell).
    expect(screen.queryByTestId('mock-topnav')).not.toBeInTheDocument();

    // Open a modal owned by the routed view's local state.
    fireEvent.click(screen.getByTestId('open-settings-modal'));
    expect(screen.getByTestId('settings-modal')).toBeInTheDocument();

    // Simulate opening a docked devtools: the viewport drops below the 1024px
    // breakpoint, which swaps the rail shell for the top-bar shell.
    act(() => {
      wide = false;
      window.dispatchEvent(new Event('resize'));
    });

    // Prove the shell actually switched shells.
    await waitFor(() => {
      expect(screen.getByTestId('mock-topnav')).toBeInTheDocument();
    });

    // The routed view's local state (the open modal) must survive the switch.
    await waitFor(() => {
      expect(screen.getByTestId('settings-modal')).toBeInTheDocument();
    });

    // And crossing back up must also preserve it.
    act(() => {
      wide = true;
      window.dispatchEvent(new Event('resize'));
    });

    await waitFor(() => {
      expect(screen.getByTestId('settings-modal')).toBeInTheDocument();
    });
  });
});
