# 0055: The live Board reads a role claim, not a signed-in token

## Status

Accepted (implements [#2054](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2054))

## Context

The Board's durable Markdown lives in Firestore, but its live Yjs session replicates over Firebase Realtime Database (`board_docs_rtdb/{docId}`), and the Meeting editor mirrors that on `bible_study_meetings_rtdb/{meetingId}`.

`database.rules.json` admitted **any signed-in non-guest account** to both subtrees. That was close enough while a signed-in account meant staff, but the Student and Community roles were cut ([ADR 0023](0023-guest-links-for-coordination-docs.md) and the cut-or-keep review). A self-registered, still-unapproved Trainee — or a legacy account downgraded off `admin` — is signed in, so it could read and write every live Board page, `team`-audience pages included. Firestore never had this hole: `board_docs` and `bible_study_meetings` are Full-timers-only.

The fix cannot be a Firestore lookup: RTDB security rules have no `get()` and cannot read another product's data. The role signal has to travel on the credential the RTDB connection already carries, which is the Firebase Auth ID token.

## Decision

1. **The token carries a `role` custom claim**, `'admin'` or `'manager'`. `database.rules.json` gates both RTDB subtrees on `auth.token.role == 'admin'`, which is exactly what `firestore.rules`' `isAdmin()` allows. A token with no claim is denied, so this fails closed.

2. **The claim is minted from the caller's own `users/{uid}` doc**, by `POST /api/sync-claims`. The route reads the doc server-side and never trusts the request body, so it cannot be used to escalate. It merges into the user's existing claims, leaving the manually-set `admin` claim intact, and is a no-op when the role already matches. A verified `OWNER_EMAIL` address is a Full-timer even if the doc lags, mirroring `isSuperAdmin()`.

3. **There is no separate `approved` claim.** Firestore's `isAdmin()` now also reads `approved == true` (amended by #2264), and `roleClaimFor()` mirrors it: an unapproved admin gets no `role` claim, which keeps the token no looser than the database it guards. The issue's case — a pending or downgraded Trainee — is denied because their role/approval do not meet the gate.

4. **The client reconciles itself on load.** `AuthProvider` already reads the user doc and the ID token result at sign-in, and listens to the doc. When the claim and the doc disagree it calls the route once and forces `getIdToken(true)`, so the RTDB connection reconnects with the new claim. This is what removes the need for a one-off backfill: every account mints its claim on its first load after deploy.

5. **A Firestore trigger makes a demotion authoritative.** `roleClaimOnUserProd` watches `users/{uid}` on the `prod` database and, when `role` or `approved` changes (amended by #2264), rewrites the claim. The client route alone would leave a demoted account's Auth user still carrying `admin` forever unless that account cooperated; the trigger does not ask. It ignores writes that leave `role` and `approved` alone (reminder stamps, display names).

6. **The guest branch stays.** `firestore.rules`, `database.rules.json` and `storage.rules` still treat `guest: true` as non-member and scope it to the one doc named in `guestDoc`. No code mints such a token since ADR 0053; the branch is defence-in-depth for a token already issued.

## Trade-off, recorded plainly

**Amended by #2264 (Dec 2026).** A stored admin claim now requires
`approved == true` in `firestore.rules`, `authorizeAdmin()` and
`roleClaimFor()`, mirroring the verified owner email as the one exception.
`roleClaimOnUserProd` also re-mints the claim when `approved` changes, so
unapproving a Full-timer strips their `role` claim; an unapproved account gets
no claim at all.

Claims are cached in the token. A demotion rewrites the Auth claim at once, but a token already issued stays valid until it expires, so an open RTDB session can keep editing for up to an hour. Firestore's own `board_docs` rule already closes that gap for the durable copy, and an open RTDB session is what the Yjs log is: if it is still connected, it is still editing. Immediate revocation would need a per-request lookup, which RTDB rules cannot do.

`POST /api/sync-claims` and `roleClaimOnUserProd` both need their runtime service account to hold Firebase Auth admin (`firebaseauth.users.update`). If it does not, both fail closed: no claim is written, the Board denies the RTDB read, and the editor degrades to its Firestore copy (`RtdbYjsProvider.onSynced(degraded)`) until the permission is granted.

Custom claims are global to the Firebase project, while the app has two Firestore databases. The route reads the database the backend is configured with — the live deployment serves `prod` — and the trigger is deliberately `prod`-only. A QA deployment that changes a real account's `qa-db` role can therefore mint a claim from that copy; QA test accounts are the intended users of that deployment.

## Consequences

- An approved Trainee, a pending Trainee, a legacy Student/Community account and a signed-out visitor all get `permission_denied` on both live paths.
- A Full-timer's live Board and Meeting editing is unchanged once their claim is minted (first load).
- The Board stays usable without RTDB: a denied read falls back to the Firestore copy rather than breaking the page.
