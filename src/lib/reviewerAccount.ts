/**
 * The pre-created App Store / Play Store reviewer account.
 *
 * Store builds use the production Firestore database, so this account's
 * approved admin profile must survive both Test Account Purge and accidental
 * access removal from Settings. Keep the identity in one place so every guard
 * checks the same account.
 */
export const REVIEWER_ACCOUNT_EMAIL = 'reviewer-appstore@yourdomain.com';
export const REVIEWER_ACCOUNT_UID = '3nXoV00ITOTPcg2Zxam85OmCD3Z2';

export function isReviewerAccount(
  target:
    | {
        email?: string | null;
        uid?: string | null;
      }
    | null
    | undefined,
): boolean {
  if (!target) return false;
  const email = (target.email || '').trim().toLowerCase();
  if (email === REVIEWER_ACCOUNT_EMAIL) return true;
  return (target.uid || '').trim() === REVIEWER_ACCOUNT_UID;
}
