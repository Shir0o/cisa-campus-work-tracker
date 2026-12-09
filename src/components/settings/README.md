# Settings & Administration Panels (`src/components/settings`)

## Overview
System configuration cards, test account purging tools, and usage statistics dashboards.

## Interface
- `StandardTagsSection` (`StandardTagsSection.tsx`) — the Full-timer editor for `settings/standard_tags`
- `TestAccountPurgeModal` (`TestAccountPurgeModal.tsx`)
- `UsageStatsPanel` (`UsageStatsPanel.tsx`)

## Invariants
- Standard tags are one team-wide list (ADR 0039). The editor only ever writes `{ tags: string[] }`, in the displayed order, and never touches a contact's tags.

## Side Effects

## Verification
- Run: `npm test`
