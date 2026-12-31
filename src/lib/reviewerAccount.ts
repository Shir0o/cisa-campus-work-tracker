/**
 * The pre-created App Store / Play Store reviewer account.
 *
 * Store reviewer and E2E test accounts are routed exclusively to `qa-db`
 * and blocked from `prod` in Firestore security rules.
 */
export {
  REVIEWER_ACCOUNT_EMAIL,
  REVIEWER_ACCOUNT_UID,
  isReviewerAccount,
  isTestOrReviewerAccount,
  type AccountIdentity,
} from '../../packages/core/src/reviewerAccount';
