# 0056: Test accounts are marked, silenced and cleared nightly

## Status

Accepted

## Context

Store builds run on the production database, so a store reviewer's visit happens among the team's real work. What a reviewer adds — an announcement, a to-do handed to someone, a logged conversation — used to alert people, sit on their lists and stay for ever.

The code had three name rules for "not a person" (`isTestAccount` twice, `isServiceAccountName`). None of them recognises the reviewer reliably, because its display name reads like a person's, and each could match a real one. The connector also writes as `cisa-team`, which a `cisa-` rule would take for a test account.

## Decision

1. **A test account is marked, never guessed.** It is the reviewer's fixed login, or an account whose users doc carries `testAccountSince`. A Full-timer sets that in Settings > Your team. The rules let only a real Full-timer set or lift it, never on themselves or the owner's account, and only with the server's time.

2. **Alerts stop in the rules.** A test account may create a `notifications` doc only for itself. Every bell entry is a push (ADR 0031), so this covers the bell and the phone, on every app version already installed; the clients already drop a refused entry quietly. The one alert the server writes for a person's sign-up is skipped when a test account added them.

3. **Everything else is left out where it is derived.** Announcement cards, On you, Around the team, the Trainee's queue, to-dos, History, the widgets fed from them and the weekly reminder counts all pass their input through `withoutTestAuthors`. The marks come from the roster subscription each app already holds. A test account reading its own screens sees everything, so a reviewer finds what they added.

4. **A nightly job clears what is left.** `scheduledTestCleanupProd` runs at 3:30 AM campus time. It removes announcements, to-dos, history entries, people, interactions and messages a test account made, once they are a day old and only from after the account was marked. For the reviewer that starts on 2027-01-01, so what was there before is a Full-timer's to look through.

5. **It never removes what a real person has built on.** A person a teammate edited, wrote on, prays for, has a to-do about, is tied to or marked at a gathering is held, as are a message somebody answered and a to-do somebody finished. More than 200 items in one night removes nothing.

6. **A mistake can be undone for 30 days.** Each removed document is copied to `testCleanup` in the same write that deletes it. `scripts/restore-test-cleanup.ts` puts one back, and later runs leave it alone.

## Consequences

- Phones hide a test account's cards and to-dos only once they have this version. Alerts stop for every version at once.
- Gatherings, Rhythms, coordination docs and prayers on real people do not say who made them in a way the job can trust, so it leaves them alone.
- An edit a test account makes to a real person's record is not undone. Only a separate database for the reviewer would prevent it.
- A public sign-up sent while signed out carries no account, so it still alerts the Full-timers.
- Test Account Purge stays as it is: run by hand, by name, with a preview, and it deletes the accounts themselves.
