export const REVIEWER_ACCOUNT_EMAIL = 'reviewer-appstore@yourdomain.com';
export const REVIEWER_ACCOUNT_UID = '3nXoV00ITOTPcg2Zxam85OmCD3Z2';

export interface AccountIdentity {
  email?: string | null;
  uid?: string | null;
}

/**
 * Checks whether an account is the pre-created App Store / Play Store reviewer.
 */
export function isReviewerAccount(target: AccountIdentity | null | undefined): boolean {
  if (!target) return false;
  const email = (target.email || '').trim().toLowerCase();
  if (email === REVIEWER_ACCOUNT_EMAIL) return true;
  return (target.uid || '').trim() === REVIEWER_ACCOUNT_UID;
}

/**
 * Checks whether an account is a store reviewer or automated E2E/test account
 * that must always be isolated to the `qa-db` Firestore database.
 */
export function isTestOrReviewerAccount(target: AccountIdentity | null | undefined): boolean {
  if (!target) return false;
  if (isReviewerAccount(target)) return true;
  const email = (target.email || '').trim().toLowerCase();
  if (!email) return false;
  return (
    email.startsWith('reviewer-') ||
    email.startsWith('reviewer.') ||
    email.startsWith('cisa-') ||
    email.endsWith('.e2e@example.com')
  );
}
