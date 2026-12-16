// A Full-timer's Reviewed stamps (`inboxState/{uid}.completed`) — the read the
// Around the team count needs. Shared Firestore logic behind an injected `db`.
// The rules let only the owner (and the super admin) read this document.
import { doc, onSnapshot, type Firestore } from "firebase/firestore";
import { reviewedStackIds } from "../aroundTeam";

/** Live set of the stack ids this person has Reviewed (stamps older than a
 *  term are dropped, as on the web). `now` is injectable for tests. */
export function subscribeReviewedStackIds(
  db: Firestore,
  uid: string,
  cb: (reviewed: Set<string>) => void,
  onError?: (e: unknown) => void,
  now: () => number = Date.now,
): () => void {
  return onSnapshot(
    doc(db, "inboxState", uid),
    (snap) => {
      const data = snap.data() as { completed?: Record<string, string> } | undefined;
      cb(reviewedStackIds(data?.completed, now()));
    },
    (e) => (onError ? onError(e) : console.error("inboxState subscription error", e)),
  );
}
