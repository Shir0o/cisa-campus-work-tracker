# Semester review: team sections, insights and layout

Status: design agreed, not built. Tracking issue: #2136. Design canvas (mockups, sample numbers only):
https://claude.ai/artifact/PSd2CD7yvF1kH4d29fCqYk

The review page already has the numbers block and the students. This spec
covers everything after them, which comes from the team's past review docs
(the S25, S26 and F26 Board pages): Coordination, College students, YP, Campus,
Trainees, Church life, Community saints, Miscellaneous and Report. It also
covers the page's layout and navigation.

## Principles

- **Text first.** Each section is mostly free-text team notes, so headings can
  come and go each term. A value gets computed only when it is worth counting
  every term.
- **Numbers must say something.** A section shows a number when it backs an
  insight. The overview figures stay at the top of the page.
- **Linked, not copied.** Every figure and insight is derived from live data
  (contacts, interactions, gatherings, visits, prayers, pairs, To ask signals),
  so an edit in the tracker updates the review straight away.
- **Freeze is the only snapshot.** Freeze to Board saves figures, insights and
  the report text as they were; live chips become plain text.

## Layout and navigation

- **A: the overlay with a section rail** is the page. Top bar: close, term
  switcher, "n of m sections written" progress, Present, Print, Freeze to Board.
  Left rail: Review (Numbers, Students, Not on the list), Team sections and Meeting notes (below), each
  with a written / not-started dot. Main column: section header with
  Previous/Next, the notes as sub-sections (each a `## Title` block of the
  section's Markdown; add, edit, delete with undo), and a side column with two
  tabs: what the app knows, and last term's notes as sub-sections, each with
  "Start a {term} section from this", plus "Copy all" and Compare.
- **B: meeting mode** opens from Present: one section at a time, large type, a
  stepper of sections and a previous/next footer. Same data as A.

## Where events come from

- **Regular events** (Bible study, singing, small groups…) are Rhythms in the
  tracker, with attendance.
- **One-off events** come from the shared calendar, which holds Campus, Church
  life and Community saints events. Each goes to its section by the tag its
  title opens with (`[Campus]`, `[Church life]`, `[Community]`); the calendar
  has no field for the area, so the tag carries it. The rest, and anything
  untagged, go to Miscellaneous. Untagged titles that name the campus
  (Club Rush, BFA, College Conference, tabling, a bare "Gospel") file under
  Campus. Travel is away, so it is not a one-off. Noise is dropped: events
  from the imported college academic calendar (by id prefix), holidays and
  "(Campus Closed)" days, term boundaries (first day of classes, instruction
  begins/ends, term start, semester close, N-week sessions, finals week,
  grades due), registrar dates and other teams' admin meetings.
- **Recurring calendar events** are Rhythms when the tracker holds a Rhythm of
  the same name (case-insensitive). Otherwise one whose title names a section
  (a tag or a known campus title, e.g. the weekly BFA table) is a one-off once
  per occurrence in the term; other repeating events ("Gardening") are left out.

## Insights

A pure `buildInsights(facts, lastFacts)` next to `buildSectionFacts` in
`src/lib/semesterReviewSections.ts`. Each insight: section, kind, an i18n
sentence with values, and the ids of the rows behind it.

| Kind | Compares | Example |
|---|---|---|
| Change | this term vs last | "Bible study averaged 6 a meeting, up from 3 in Spring." |
| In-term trend | first half vs second half | "Thursday attendance halved after midterms." |
| Drop-off | met → second contact → regular → church life | "Of 22 met on the gospel, 4 had a second contact." |
| Effort vs return | times held vs new people who came back | "Singing met 14 times; nobody new came back." |
| Concentration | share of a total | "One pair made 60% of Trainee contacts." |
| Went quiet | regulars with no recent contact | "3 regulars stopped coming after midterms." |
| Burden check (students and YP only) | last term's burden vs this term's activity | "Burden: invite Jairo to Bible study. Came 0 times." |

Guardrails: under 5 people, counts only, never percentages; "no attendance
taken" is never shown as zero; every insight opens its rows; ranked by size of
change, two or three per section, the top three overall at the top of the page
and offered to the Report. **Pin to notes** inserts a live chip, not text.

Pins show as a strip above the notes editor, decided over inline chips in
#2177: an inline pin would have to survive the rich-text editor's own document,
and Freeze to Board already writes the pins as their own block. The strip reads
in the order the team pinned, each chip numbered that way; a long sentence
wraps to two lines and carries the whole sentence in its `title`; freezing
writes the sentences in that same order. A pin from the top three sits on the
numbers pane, across sections, so a note under them names the section that
received it ("Pinned to Campus notes") and opens it.

## Sections

| Section | Computed (live) | Notes only |
|---|---|---|
| Coordination | Schedule review: the term's one-off events from the shared calendar, across sections; to-dos still open. No Rhythms. | Weekly agenda, Lord's Day lunches, Fullerton coordination, way forward |
| College students | Built. Plus the burden check. | Each person's notes and burden |
| YP (new, after College students) | Same UI as College students, labelled YP, grouped by grade from `year`; burden check | Each person's notes and burden |
| Campus | Per regular campus event: held, average, new and came back, regulars, takeaway; campus one-offs from the calendar; Club Rush report (sign-ups as people tagged Club Rush and linked to the day, second contact, came to an event); gospel follow-through; "No attendance taken" flags | Club officers, room, Bible study content, rides |
| Trainees | Pairs by stage this term (same derivation as Trainees by step); follow-up speed per pair; share of contacts; went quiet; weekly checks moved from Coordination (contacts logged by Trainees, new people added, added and never followed up); To ask counts per pair from shared signals (not reached yet, asks open 3d+, questions unanswered, texts with no reply 7d, days to clear), never a private notepad | Work-time schedule, lunch arrangements, team-only times |
| Church life | Small groups as Rhythms (marked Small group, or named "small group") with Friday attendance: each student's group and how often they come; students in no small group; students who joined the church life this term; church-life one-offs | Lord's Day services and serving, prophesying, prayer meetings |
| Community saints | With the visitation page back: visits this term, homes visited, who went; listed saints not visited this term; saints reached by contacts and by whom; prayer burdens and answers; community one-offs | Gospel prayer burden, way forward |
| Miscellaneous | One-off calendar events not in another section | Spring break trip, newsletter, activities of the month, National College Training |
| Report | Linked to a Claude doc: "Update figures from tracker" refreshes linked figures only; drafts a summary from the ticked top insights only while nobody has edited the wording; "Bring into review" copies the doc into the section | Final wording |

## Meeting notes

The team holds review meetings each term (e.g. "Team Review Dec 8, 2026 Tue AM")
and keeps their Google Meet / Gemini notes. They live in the review so the notes
and the numbers are read together.

- **Layout.** A third rail group, "Meeting notes", after Team: one item per
  meeting of the selected term, oldest first, labelled with its title and a short
  date (written / not-started dot like a section), and "Add meeting notes" last.
  The button opens a small form for a title and a date (today to start) and
  opens the meeting it creates. A meeting's pane has its title, date and an
  optional Source link (e.g. the Google Doc), the notes in the same rich-text
  Markdown editor the team sections use (saved the same way, up to 100000
  characters since a long meeting runs past a section's box), and a delete
  action behind a confirm. A Full-timer adds, edits and deletes, like the review
  itself.
- **Not sections.** Meetings are not counted in "n of m sections written" and are
  not in Freeze to Board; the frozen page is unchanged. Previous/Next, Present
  and Print step through them after the team sections; in Present the notes
  read as Markdown with no editor, delete or field to change.
- **Data.** `semester_reviews/{termId}/meetings/{meetingId}`: `title` (≤ 200),
  `date` (`yyyy-MM-dd`), `notes` (Markdown, ≤ 100000, the Board page's ceiling),
  optional `sourceUrl` (≤ 2000), `createdAt` and `updatedAt` (server time),
  `updatedBy`, optional `updatedByName`. Full-timers only, like the sections;
  `createdAt` is set once. The page keeps a live listener on the term's meetings.
- **MCP.** `list_semester_review_meetings`, `get_semester_review_meeting`,
  `create_semester_review_meeting` (refuses a second meeting with the same title
  and date in the term, so a backfill is not added twice) and
  `update_semester_review_meeting` (needs the meeting's current `updatedAt`,
  like `update_semester_review`).

## Data to set up

Rhythms to create (the MCP connector cannot create a Rhythm today):

| Rhythm | When | Section |
|---|---|---|
| Singing | Tue 12:40–1:30, JSC/Library | Campus |
| Student coordination | Mon 1–2 pm | Not counted — see below |
| College meeting (Fullerton) | Thu 6:30–9:30 pm | Campus |
| Five Friday small groups | Fri 6:30 / 7 pm | Church life — mark each one Small group |

Two rules place a Rhythm in the review (#2173):

- **Small group is a marker, not a name.** A Rhythm marked Small group (`kind:
  'smallGroup'`, in the create form and in the Rhythm drawer) is Church life and
  a small group whatever it is called, so a group named after a household still
  appears in the small-groups panel and its students are not listed as in no
  group. A Rhythm with no marker is a small group only when its name says "small
  group" — every Rhythm created before the marker keeps working that way.
- **Coordination meetings are not campus events.** The team's own coordination
  meeting is the doc's Coordination section's business (schedule and to-dos),
  not a campus number, so a Rhythm whose name contains "coordination" matches no
  area and stays out of the computed columns and out of the "no attendance
  taken" flags.

The YP meeting is not tracked. Club Rush is a one-off gathering per day.

Fall '26 Bible study gaps found on 2026-12-08: the Wednesday Rhythm has no
occasion on Nov 11, 18, 25 and none present on Aug 26 and Sep 2; the Thursday
Rhythm has no attendance on Aug 27, Sep 3, Sep 10, Oct 22, Oct 29 or Nov 5–26.
