# 0054: The Visits page returns, as a reading of the interaction log

## Status

Accepted (implements [#2135](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2135), reverses part of the cut-or-keep audit §5 that [#2034](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2034) made)

## Context

The cut-or-keep audit removed `/visits` with Homes and "Who we haven't seen", and [#2034](https://github.com/Shir0o/cisa-campus-work-tracker/issues/2034) replaced the page's record with the interaction it already mirrored onto each visited person: a Visit became an interaction of kind `visit`, and one visit to several people writes one entry per person sharing a `groupId`. [ADR 0031](0031-homes-and-who-we-havent-seen.md) is superseded on that basis, and `CONTEXT.md` records that there is no Visits page and no list of visits.

The team asked for the page back. Logging a visit on a person works, but nobody can see the team's visits as a stream any more, and the MCP connector cannot write or read a visit at all: `visit` was not one of its interaction kinds.

## Decision

Bring the page back as a reading of the model that replaced it, at `/visits`, Full-timers only.

1. **It reads interactions, not the old `visits` documents.** A reversed-chronological list of every `type: 'visit'` interaction across all contacts, folded so entries sharing a `groupId` read as one visit naming everyone seen. The stored `visits` and `homes` documents stay in Firestore, unread, exactly as ADR 0031 left them.
2. **Full-timers only.** The rules permit a collection-group list of `interactions` only to the roles that see every person, so the page's floor is `admin`, like Looking back and Semester review.
3. **Homes and "Who we haven't seen" stay cut.** The household entity, its backfill and the per-person time-since-seen reading were the expensive half of ADR 0031, and the request was for the page, not for them. A visit is logged from a person's own page or from the page's one action, which opens the shared Log-interaction popup on the Visit kind — the 845-line `LogVisitModal` is not resurrected.
4. **The connector gains the kind.** MCP's interaction types include `visit`, and `log_interaction` takes an optional `groupId`, so a visit to several people can be logged as several calls that read as one moment.

## Consequences

- A `type + dateTime` collection-group index on `interactions` backs the page.
- The page is a second reader of the interaction log, so it moves with the log: removing a visit removes it from the page, and a visit logged on a person appears there without extra work.
- Nothing reads `visits` or `homes` still, so the cut data layer stays cut; undoing this decision means deleting one route, its nav entry and one reading, not restoring a schema.
