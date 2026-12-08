# 0053: Coordination docs no longer have guest links

## Status

Accepted (implements [#2125](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2125), supersedes [ADR 0023](0023-guest-links-for-coordination-docs.md))

## Context

ADR 0023 gave a coordination doc an unguessable guest link (`/c/:docId?key=sec_...`) so an outside collaborator could read or edit one page without an account. That brought a share dialog, a public key-gated page, an unauthenticated `/api/guest-doc` pair, a guest Firebase app for live collaboration, and guest flags in the Board MCP tools.

The team asked for the sharing surface to be removed. The Board is where the team coordinates internally, and a link that opens any of it to someone outside the staff team is a surface the team does not want to keep. Copy-paste into another document remains possible, and the app no longer has to carry a second, public door into `board_docs`.

## Decision

Remove the guest-link feature end to end. The doc header keeps audience, date, place and fullscreen; it no longer has a Share control. Gone with it: the share modal, the `guestAccess` client helpers, the guest page and its `/c/:docId` route, the guest Firebase app and live-collab path, the `GET`/`POST /api/guest-doc` endpoints, the MCP `guestShared`/`guestPermission` fields, and the `coordination.share.*` strings.

## Consequences

- **Existing guest links stop working.** A person holding one gets the app's normal not-found surface. This is the intended effect of removing the feature.
- **Stored data is left alone.** A page that was shared keeps its `guestAccess` config in Firestore, unread by the app; the MCP view still strips it so a key cannot leak through the connector.
- **The claim-based guards stay.** `firestore.rules`, `database.rules.json` and `storage.rules` still treat a `guest: true` token as non-member and scope it to one RTDB doc. No code mints such a token now, so this is defence-in-depth for a token already issued, not a supported access path.
- **Editing is Full-timer-only again.** There is no external edit path, so the page's live Yjs document has exactly one kind of editor.
