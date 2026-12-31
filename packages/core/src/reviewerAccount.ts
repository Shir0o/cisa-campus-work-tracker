import { isReviewerAccount } from './testAccounts';

export interface AccountIdentity {
  email?: string | null;
  uid?: string | null;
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
