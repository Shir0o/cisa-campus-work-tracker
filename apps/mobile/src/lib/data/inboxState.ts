// A Full-timer's Reviewed stamps (`inboxState/{uid}`) — thin mobile wrapper
// around the shared @cisa/core reader (behind an injected `db`). Read only, for
// the Around the team widget's count.
import * as core from '@cisa/core';
import { db } from '../firebase';

/** Live set of the stack ids this Full-timer has Reviewed. */
export function subscribeReviewedStackIds(
  uid: string,
  cb: (reviewed: Set<string>) => void,
  onError?: (e: unknown) => void,
): () => void {
  return core.subscribeReviewedStackIds(db, uid, cb, onError);
}
