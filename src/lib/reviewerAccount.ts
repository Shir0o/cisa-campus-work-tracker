// The store reviewer's identity lives in the shared module, so the web app, the
// phone app and the Cloud Functions all check the same account.
export {
  REVIEWER_ACCOUNT_EMAIL,
  REVIEWER_ACCOUNT_UID,
  isReviewerAccount,
} from '../../packages/core/src/testAccounts';

export {
  isTestOrReviewerAccount,
  type AccountIdentity,
} from '../../packages/core/src/reviewerAccount';
