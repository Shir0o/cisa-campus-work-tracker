// Test accounts (ADR 0056): the store reviewer's login, plus any account a
// Full-timer has marked in Settings > Your team. What they do stays out of
// everyone else's alerts, feeds and counts, and a nightly job clears it.
//
// An account is one only when it is the reviewer's fixed login or carries
// `testAccountSince` on its users doc. Never by name: a name guess would miss
// the reviewer, whose display name reads like a person's, and could silence a
// real teammate.
//
// Self-contained on purpose — firebase-functions compiles this file directly.

/**
 * The pre-created App Store / Play Store reviewer account.
 *
 * Store builds use the production Firestore database, so this account's
 * approved admin profile must survive both Test Account Purge and accidental
 * access removal from Settings. Keep the identity in one place so every guard
 * checks the same account.
 */
export const REVIEWER_ACCOUNT_EMAIL = "reviewer-appstore@yourdomain.com";
export const REVIEWER_ACCOUNT_UID = "3nXoV00ITOTPcg2Zxam85OmCD3Z2";

export function isReviewerAccount(
  target: { email?: string | null; uid?: string | null } | null | undefined,
): boolean {
  if (!target) return false;
  const email = (target.email || "").trim().toLowerCase();
  if (email === REVIEWER_ACCOUNT_EMAIL) return true;
  return (target.uid || "").trim() === REVIEWER_ACCOUNT_UID;
}

/** The reviewer's login, or an account a Full-timer marked. */
export function isMarkedTestAccount(
  u: { uid?: string | null; email?: string | null; testAccountSince?: unknown } | null | undefined,
): boolean {
  return !!u && (isReviewerAccount(u) || u.testAccountSince != null);
}

let MARKED = new Set<string>();

/** Replace the marked accounts from a users collection read (RosterSync). */
export function applyTestAccounts(
  users: ReadonlyArray<{ uid: string; testAccountSince?: unknown }>,
): void {
  MARKED = new Set(users.filter((u) => u.testAccountSince != null).map((u) => u.uid));
}

export function isTestAccountUid(uid: string | null | undefined): boolean {
  return !!uid && (uid === REVIEWER_ACCOUNT_UID || MARKED.has(uid));
}

/** `items` without what a test account wrote. A test account reading its own
 *  screens still sees everything, so a store reviewer finds what they added. */
export function withoutTestAuthors<T>(
  items: readonly T[],
  authorOf: (item: T) => string | null | undefined,
  viewerUid: string | null | undefined,
): T[] {
  if (isTestAccountUid(viewerUid)) return [...items];
  return items.filter((item) => !isTestAccountUid(authorOf(item)));
}
