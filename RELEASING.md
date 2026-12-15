# Releasing the mobile app

This describes the pipeline that builds a signed AAB and IPA **on a GitHub
runner** and submits them to the Google Play **internal testing** track and to
**TestFlight**. Promotion to production stays a manual click in each console.

The shape mirrors `Shir0o/bible-read`; the mechanism does not, because this is an
Expo/EAS project rather than a Flutter one. The rationale is in
[`docs/adr/0020-mobile-release-automation.md`](docs/adr/0020-mobile-release-automation.md).

## How a release happens

1. A conventional-commit PR (e.g. `feat:`, `fix:`) lands on `main`. The title
   carries the signal — release-please reads **PR titles**, not commit messages.
2. `.github/workflows/release-please.yml` opens or updates a **release PR** that
   bumps `apps/mobile/package.json` and regenerates `apps/mobile/CHANGELOG.md`.
3. You review and merge that PR.
4. The merge pushes a tag (e.g. `v1.4.2`). Three workflows fire on it:
   - `draft-whats-new.yml` — auto-drafts the release markdown in `content/whats-new/` and opens a PR (`docs/whats-new-v...`) where maintainers can polish notes and optionally attach a YouTube `video_url` ([guide](docs/manual-release-videos.md)).
    - `release-android.yml` — derives the version, builds a signed **AAB** with
      `eas build --local`, submits it to the Play internal track as a **draft**
      (testers are not notified), and attaches the AAB plus compiled notes to the
      GitHub Release.
    - `release-ios.yml` — derives the version, builds a signed **IPA**, submits it
      to **TestFlight** with the compiled notes as “What to Test”, and attaches
      both to the GitHub Release.
5. **You** open each console, verify, and promote.

Both release jobs sit behind the `mobile-release` environment, so they pause for
approval before doing anything.

## PR title conventions

| Prefix | Effect |
| --- | --- |
| `feat:` | Minor bump; lands under “Features” |
| `feat!:` | Major bump; lands under “Features” |
| `fix:` | Patch bump; lands under “Bug Fixes” |
| `perf:` | Patch bump; lands under “Performance” |
| `refactor:` | No bump; lands under “Refactoring” |
| `docs:`, `test:`, `build:`, `ci:`, `chore:`, `revert:` | Hidden from the changelog (still allowed) |

A `BREAKING CHANGE:` footer also triggers a major bump.

`.github/workflows/pr-title-lint.yml` enforces the prefix, so a title that
release-please would ignore fails the PR check instead of failing silently.
It also requires a lowercase subject - that is the one tunable: relax
`subjectPattern` in that workflow if it proves too strict.

## One-time setup

### A. Play Console (already wired)

The app exists and a service account is linked with the **Release Manager** role.
What the pipeline still needs is the **JSON key file** for that service account —
the console link is not itself the credential.

1. Google Cloud Console → IAM & Admin → Service Accounts → that account →
   **Keys** → **Add key** → JSON. Download it.
2. Play App Signing is enrolled, so CI signs with the **upload key** and Google
   re-signs for distribution.

### B. App Store Connect

1. Confirm the app record exists for `com.cisa.campus`, or let EAS create it
   (`eas submit` supports `--auto-testflight-setup`).
2. Record the **App Store Connect app ID** and the **Apple Team ID**.
3. Users and Access → **Integrations → App Store Connect API → Team Keys** →
   create a **Team Key** with the **App Manager** role.
   - Download the `.p8` — you cannot download it twice.
   - Record the **Key ID** and the **Issuer ID**.
4. Fill the **four** `REPLACE_WITH_*` placeholders (already done for this
   app; they only change if the App Store Connect app is replaced) in the
   `submit.production.ios` block of `apps/mobile/eas.json`:
   `ascAppId`, `appleTeamId`, `ascApiKeyId`, `ascApiKeyIssuerId`.
   (`ascApiKeyPath` is already the literal `./asc-api-key.p8`, which the workflow
   materialises from the `ASC_API_KEY_P8_B64` secret.)

   Ids, not secrets: `ascApiKeyId` and `ascApiKeyIssuerId` are identifiers, and
   `eas submit` has no CLI flag for them, so they have to live in the committed
   config. Only the `.p8` is a secret.

   All three `ascApiKey*` fields must be present **together** or `eas submit`
   throws; partial config is an error, not a fallback.

> `~/.app-store/auth/*` and `itunes_service_key.txt` are iTunes Transporter /
> `altool` credentials. They are **not** an App Store Connect API key and cannot
> be used by `eas submit`.

### C. On your Mac — generate `credentials.json`

Do **not** hand-roll a `.p12` and `.mobileprovision`. Let EAS generate and record
them once.

EAS already holds this project's iOS certificate, provisioning profile and
Android upload keystore. Download them into the working copy:

```bash
cd apps/mobile
npx eas-cli credentials     # iOS     -> credentials.json: Upload/Download -> Download
npx eas-cli credentials     # Android -> credentials.json: Upload/Download -> Download
```

That writes `apps/mobile/credentials.json` **plus the files it points at** - the
keystore, the `.p12` and the `.mobileprovision`. The JSON on its own is useless
in CI: it is a pointer file, not a bundle.

If EAS has no stored credentials for the app yet, the same menu's *Set up build
credentials* action generates them first and will ask for your Apple login.

### D. GitHub secrets

| Secret | What it is |
| --- | --- |
| `RELEASE_PLEASE_TOKEN` | PAT with `contents:write` and `pull-requests:write`. **Mandatory** — tags created with the built-in `GITHUB_TOKEN` are suppressed by GitHub's recursion prevention and will never trigger the release workflows. |
| `EXPO_TOKEN` | An EAS **programmatic access** token: expo.dev -> Account settings -> Access tokens. **Not** the `EXPO_ACCESS_TOKEN` in `apps/mobile/.env`, which is the push-notifications token the app reads at runtime - a different credential from a different page, and the one you already have lying around. Check with `EXPO_TOKEN=... npx eas-cli whoami`; it should print your username. |
| `EAS_CREDENTIALS_B64` | `npx tsx scripts/pack-eas-credentials.ts` — a gzipped tar of `credentials.json` **and the keystore, `.p12` and `.mobileprovision` it points at**, base64'd. |
| `PLAY_SERVICE_ACCOUNT_JSON_B64` | `base64 -i <service-account>.json` |
| `ASC_API_KEY_P8_B64` | `base64 -i AuthKey_XXXX.p8` |

Only the `.p8` is a secret. The **Key ID** and **Issuer ID** are identifiers,
not credentials - Apple treats only the key itself as secret - and `eas submit`
has no CLI flag for them, so they belong in `apps/mobile/eas.json` with
`ascAppId` and `appleTeamId` (see section B). Putting them in secrets would
leave the committed config full of placeholders and CI would fail at the last
step of a macOS build.

`scripts/pack-eas-credentials.ts` prints base64 with no line wrapping and no
trailing newline, and refuses to pack if any path `credentials.json` names is
missing:

```bash
npx tsx scripts/pack-eas-credentials.ts > /tmp/eas-credentials.b64
gh secret set EAS_CREDENTIALS_B64 --env mobile-release < /tmp/eas-credentials.b64
```

The `.p8` must likewise be base64'd with no wrapping and no trailing newline:

```bash
base64 -i AuthKey_XXXX.p8 | tr -d '\n'
```

`google-services.json` and `GoogleService-Info.plist` are **committed** and need
no secret.

### E. The `mobile-release` environment

Settings → Environments → `mobile-release` → add **required reviewers**. On a
public repository this gate is the only thing between a merged PR and both
stores.

## Running a release

Nothing to run. Merge the release PR.

### Re-running a failed release

Both release workflows accept a `workflow_dispatch` with a `tag` input, so a
failed release can be retried without cutting a new version:

```bash
gh workflow run "Release Android" --repo Shir0o/cisa-campus-work-tracker \
  --ref main -f tag=v1.4.2
```

It takes the **workflow** from the ref you dispatch on, and the **code** from the
**tag**. That distinction decides whether a retry can work at all:

| What went wrong | Retry works? |
| --- | --- |
| A workflow or runner problem - missing JDK, too-old Xcode, transient 504, wrong secret | **Yes.** Re-dispatch. |
| Anything in the built source - `app.json`, a config plugin, the Fastfile | **No.** The tag predates the fix, so the retry rebuilds the same broken code. Cut a new tag. |

A retry must never ship unreleased `main`, so this is correct behaviour rather
than a limitation to work around - but know it before spending 40 minutes on a
re-dispatch that cannot succeed.

Two hard stops force a new tag regardless:

- **iOS** - App Store Connect rejects a reused `CFBundleVersion`. Once the IPA has
  reached it, re-submitting that build number fails.
- **Android** - Play rejects a version code already on the track. Once the AAB has
  landed, `eas submit` for the same tag fails as a duplicate.

## Building locally

Both `eas build` (cloud) and `eas build --local` on your machine obey the same
`appVersionSource: "local"` setting as CI. The app config derives the version and
both build numbers from the release tag when Expo reads it, so there is nothing
to run first:

```bash
cd apps/mobile && npx eas-cli build --profile production --platform android
```

The source is `RELEASE_TAG` if set, else the nearest git tag, else
`apps/mobile/package.json`. `autoIncrement` is deliberately off everywhere: with
a local version source it would try to edit the app config on disk, which fights
the tag and would let two machines mint the same build number - and it is not
supported with a dynamic config at all.

## In-app "What's new"

For a user-facing mobile release, add an entry for the new version to
`apps/mobile/src/lib/releaseNotes.ts` (key = the version release-please will
set, strings under `mobile.whatsNew` in `apps/mobile/src/locales/en.json`).
Users see it once after updating; versions with no entry show nothing.

## Store release notes

Notes are compiled from `content/whats-new/`, the single authored source per
ADR 0008:

```bash
npx tsx scripts/store-release-notes.ts --platform play --version 1.4.2
npx tsx scripts/store-release-notes.ts --platform testflight --version 1.4.2
```

Play is capped at 500 characters; the script enforces that.

A patch release often has no manifest of its own - `v1.4.2` was CI fixes with
nothing to announce. Both release workflows therefore try the exact version
first, so a genuine mismatch is still visible in the log, then fall back to the
most recent manifest with a `::warning::`. **Release notes can never block a
release.**

**TestFlight** does *not* receive them automatically. `eas submit
--what-to-test` is gated behind the Expo **Enterprise** plan - on the free tier
it fails the whole submission with *"Changelog submission is currently available
for Enterprise plan only"*. The compiled notes ride on the GitHub Release; paste
them into App Store Connect while promoting. (Setting them through the App Store
Connect API directly is possible and is a candidate follow-up.)

**Play** needs a second step. `eas submit` has no field for release notes -
`AndroidSubmitProfile` is exactly `serviceAccountKeyPath`, `track`,
`releaseStatus`, `changesNotSentForReview`, `applicationId` and `rollout`. So
`release-android.yml` copies the compiled notes to
`apps/mobile/fastlane/metadata/android/en-US/changelogs/<versionCode>.txt` and
runs `bundle exec fastlane play_upload_notes version_code:<versionCode>`, which
uploads **only** the changelog (`skip_upload_aab: true`) against the AAB that
`eas submit` already put on the internal track.

Two things that make that lane work, both checked against fastlane 2.239.0:

- `version_code` is mandatory. `supply` normally reads it from the binary it
  uploads; because we skip that upload, `perform_upload_meta` falls back to
  `Supply.config[:version_code]`. Without it the run uploads nothing, silently.
- `changes_not_sent_for_review: true` stops the track edit from pushing the
  draft release into review.

`apps/mobile/Gemfile` deliberately does **not** pin `google-api-client` - that
pin is what forces bible-read's monkey-patch around `commit_edit`. Fastlane
bundles `google-apis-androidpublisher_v3`, whose `commit_edit` accepts the
keyword natively.

## Where a change goes

A release record carries both registers: the announcement (overview and
bullets, which also compile into the store notes) and the **Release Nudge**
(optional `roles`, and three or four plain `lines`). The rule is one
sentence: **write the change once in `content/whats-new/`; add a `lines`
sentence when it is worth a person's morning, and add `roles` when only some
roles feel it.** There is no second file to write.

## How the mobile version is derived

The tag is the single source of truth, and nothing version-like is committed.
When Expo/EAS evaluates the app config (`apps/mobile/app.config.ts`), it supplies:

- `expo.version`, from the release tag;
- `expo.ios.buildNumber` and `expo.android.versionCode`, from that version using
  `major*10000 + minor*100 + patch`.

The source, in priority order, is an explicit `RELEASE_TAG` (the release
workflows pass the tag), else the nearest reachable git tag, else
`apps/mobile/package.json`. `scripts/version-rules.ts` is the only place those
rules live; `scripts/mobile-version.ts` uses them to print `version` and
`build_number` for the release workflows' notes steps, and writes nothing.

A reader of `app.json` finds no version, which is the point - there is nothing
committed to trust. `npm run check:version` asserts this: it fails if a version
literal reappears, and warns - without failing - when `content/whats-new` lags
the newest tag.

## Not done yet

- **The notes fallback lives in the workflow.** `release-android.yml` and
  `release-ios.yml` each try the exact version then fall back to the most recent
  manifest. The cleaner home is inside `scripts/store-release-notes.ts`, where
  the logic belongs; it went into the workflow only because a script change is a
  source change and would have needed another tag. Move it back on the next
  source change.

- **No OTA updates.** No profile sets a `channel`, so `expo-updates` cannot
  publish. Enabling it needs a channel per profile and a `runtimeVersion`
  decision.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| Release workflow never runs after merging the release PR | `RELEASE_PLEASE_TOKEN` is unset, so the tag was created by `GITHUB_TOKEN` and suppressed. |
| `Missing required GitHub secrets: …` | One of the secrets above is empty. |
| `eas submit` fails complaining about `ascApiKey*` | `ascApiKeyPath`, `ascApiKeyId`, and `ascApiKeyIssuerId` must all be set. |
| Play rejects the AAB as a duplicate version code | The build's tag was already released. Both stores reject a reused build number, so cut a new tag. |
| `AutoIncrement option is not supported when using app.config.js` | The app config is dynamic. Keep `autoIncrement` off - it is not supported with a dynamic config. |
| `React Native requires XCode >= 16.1` during pod install | The runner's Xcode is too old (`macos-14` ships 15.4). The iOS workflow moves to `macos-15` and asserts the version. |
| ITMS-90725 warning on an upload, "built with the iOS 26.x SDK" | From April 2027 App Store Connect takes only iOS 27 SDK builds. The iOS workflow runs on the `xcode-27` image and refuses an Xcode below 27; `ios-build-check.yml` builds unsigned on the same image for PRs that touch the toolchain. |
| `java.lang.OutOfMemoryError: Metaspace` from Gradle | Gradle fell back to its 512 MiB default. See `apps/mobile/plugins/withGradleJvmArgs.js`; `android.extraGradleProperties` in `app.json` does **not** exist and is ignored. |
| `The service account is missing the necessary permissions` | `PLAY_SERVICE_ACCOUNT_JSON_B64` is not the Play Console release-manager account. The log's `Account Email` names the one in use. |
| `No changelog at fastlane/metadata/...` from the fastlane lane | The lane's paths lost their project-root anchor. Fastlane runs a **lane body** from `<project>/fastlane` but an **action** from `<project>`. |
| `Changelog submission is currently available for Enterprise plan only` | `--what-to-test` was added back to `eas submit`. It is Enterprise-gated and fails the whole submission. |
| `timeout: command not found` in the iOS job | The macOS runner has no coreutils `timeout`. Use a step-level `timeout-minutes`. |
