import { describe, expect, it } from 'vitest';
import {
  isReviewerAccount,
  isTestOrReviewerAccount,
  REVIEWER_ACCOUNT_EMAIL,
  REVIEWER_ACCOUNT_UID,
} from '../lib/reviewerAccount';

describe('isReviewerAccount', () => {
  it('matches the protected reviewer email regardless of case or whitespace', () => {
    expect(isReviewerAccount({ email: REVIEWER_ACCOUNT_EMAIL })).toBe(true);
    expect(isReviewerAccount({ email: `  ${REVIEWER_ACCOUNT_EMAIL.toUpperCase()} ` })).toBe(true);
  });

  it('matches the protected reviewer uid even when the email is absent', () => {
    expect(isReviewerAccount({ uid: REVIEWER_ACCOUNT_UID })).toBe(true);
    expect(isReviewerAccount({ uid: REVIEWER_ACCOUNT_UID, email: '' })).toBe(true);
  });

  it('does not protect other reviewer or normal accounts', () => {
    expect(isReviewerAccount({ email: 'reviewer@gmail.com' })).toBe(false);
    expect(isReviewerAccount({ email: 'person@example.com', uid: 'someone-else' })).toBe(false);
    expect(isReviewerAccount(null)).toBe(false);
    expect(isReviewerAccount(undefined)).toBe(false);
  });
});

describe('isTestOrReviewerAccount', () => {
  it('matches reviewer, cisa-, and e2e test accounts', () => {
    expect(isTestOrReviewerAccount({ email: REVIEWER_ACCOUNT_EMAIL })).toBe(true);
    expect(isTestOrReviewerAccount({ uid: REVIEWER_ACCOUNT_UID })).toBe(true);
    expect(isTestOrReviewerAccount({ email: 'reviewer-play@example.com' })).toBe(true);
    expect(isTestOrReviewerAccount({ email: 'cisa-qa@example.com' })).toBe(true);
    expect(isTestOrReviewerAccount({ email: 'fulltimer.e2e@example.com' })).toBe(true);
  });

  it('does not match real teammate accounts', () => {
    expect(isTestOrReviewerAccount({ email: 'teammate@gmail.com', uid: 'real-uid' })).toBe(false);
    expect(isTestOrReviewerAccount(null)).toBe(false);
  });
});
