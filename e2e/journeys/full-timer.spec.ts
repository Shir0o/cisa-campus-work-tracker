/**
 * The Full-timer journey (#1477).
 *
 * Around the team (the team toggle shows the roster) → a contact page → move
 * the stage → post a Conversation message → Add to story → combine two contacts,
 * one a sign-up with a Timestamp `createdAt` and a `null` email → transfer an
 * older contact with no `owner` → turn on the BFA intake flag. Alongside: the
 * to-work-through count matching across My Day and Around, a reached person
 * absent from "Not reached yet", and an open dialog surviving a resize across
 * 1024px.
 *
 * The Full-timer is the widest role: they carry the whole team's scope, so the
 * negative checks here ride narrower axes — the Around teammate roster (a
 * person on no team is not offered) and the Not-reached card's "Yours" scope
 * (a person tied to another teammate is not yours).
 *
 * Escape rows (docs/research/e2e-coverage-audit.md, research branch):
 *  - row 9  — a team-prayer flag lost on the Prayer tab (prayer team flag).
 *  - row 10 — Combine crashed on a sign-up's Timestamp `createdAt`
 *             (`createdAt.slice is not a function`, #1130). The pair preview
 *             must read both `createdAt` shapes.
 *  - row 12 — the Around team toggle emptied because the roster's `users`
 *             subscription died (#1163). The teammate select must list the
 *             seeded roster.
 *  - row 17 — a creator transfer threw on a contact with no `owner` field
 *             (#802). The transfer must commit.
 *  - row 18 — turning the BFA intake flag on was denied (#1065). The write to
 *             `settings/season.bfa` must commit.
 *  - row 19 — Add to story was refused for everyone (#1328). The write to
 *             `storyMessageIds` must commit and read back.
 *  - row 20 — updating a contact with no email was denied (#1251). The
 *             sign-up shape with `email: null` must render and combine.
 *  - row 22 — Around the team missing on narrow widths (#841). The page must
 *             render its rows.
 *  - row 23 — Around rows read "Contact" and would not open (#955). A row must
 *             open its person.
 *  - row 24 — the to-work-through count differed between My Day and Around
 *             (#1336). The pointer card and the page pill must agree.
 *  - row 25 — a reached person showed as "Not reached yet" (#1335). The reach
 *             stamp must keep them out.
 *  - row 26 — an open dialog closed when the window crossed 1024px (#1129).
 *
 * Serial: the journey builds on the contact it moves and the note it posts.
 *
 * This file also absorbs the retired feature specs (the Full-timer is the widest
 * role, so the admin-driven surfaces live here): `settings-and-partners.spec.ts`,
 * `people-directory.spec.ts`, `prayer-carrying.spec.ts`, `announcements-flow.spec.ts` (rebuilt: Announcements, §20),
 * `feedback-submission.spec.ts`, and the
 * Full-timer halves of `cross-role-journey.spec.ts` and `quick-capture.spec.ts`.
 */

import { test, expect, type Page } from '@playwright/test';
import { signInAs } from '../helpers/auth';
import { passAgeGate } from '../helpers/signup';
import { legacyVisitMirror } from '../../src/test/fixtures/visits';
import { initializeApp, getApps } from 'firebase-admin';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore as adminFS } from 'firebase-admin/firestore';
import { DEFAULT_CREDENTIALS } from '../helpers/auth-defaults';

const CARE_CONTACT = 'Lila Chen';
const CARE_ID = 'e2e-contact-lila';
const AROUND_CONTACT = 'Around Touch';
const TRANSFER_CONTACT = 'Transfer Target';
const REACHED_CONTACT = 'Recently Reached';
const UNTIED_RECENT = 'Untied Recent';
const HELD_CONTACT = 'Held Burden';

async function waitForShell(page: Page) {
  await page.waitForSelector('[aria-label="Main Navigation"]', { timeout: 15_000 });
}

async function gotoHome(page: Page) {
  await page.goto('/');
  await waitForShell(page);
}

/**
 * The browser SDK writes optimistically, so a fresh page's own query can miss a
 * just-written doc that the emulator has not durably accepted yet. Poll the
 * emulator directly (the `emulators:exec` child has the admin SDK pointed at
 * it) before reading the write back on another page.
 */
async function waitForDurablePrayer(burden: string) {
  await expect(async () => {
    if (getApps().length === 0) initializeApp({ projectId: 'sac-campus-hub' });
    const snap = await adminFS().collection('prayers').where('burden', '==', burden).get();
    expect(snap.size).toBeGreaterThan(0);
  }).toPass({ timeout: 15_000 });
}

/** The contact write behind a team-list removal (or its Undo) is optimistic in
 *  the browser, so poll the emulator for the field before a reload reads it. */
async function waitForContactRemoval(removed: boolean) {
  await expect(async () => {
    if (getApps().length === 0) initializeApp({ projectId: 'sac-campus-hub' });
    const snap = await adminFS().collection('contacts').doc('e2e-contact-held').get();
    expect(!!snap.data()?.prayerListRemoved).toBe(removed);
  }).toPass({ timeout: 15_000 });
}

test.describe('Full-timer journey (#1477)', () => {
  test.describe.configure({ mode: 'serial' });

  test('Around the team shows the roster and its to-work-through count matches My Day', async ({ page }) => {
    await signInAs(page, 'fulltimer');
    await gotoHome(page);

    // The pointer card on My Day is the door to /around and carries the count.
    const pointer = page
      .locator('a[href="/around"]')
      .filter({ has: page.locator('.tabular-nums') });
    await expect(pointer).toBeVisible({ timeout: 10_000 });
    const count = (await pointer.locator('.tabular-nums').innerText()).trim();
    expect(count).toMatch(/^\d+$/);

    await pointer.click();
    await expect(page).toHaveURL(/\/around$/, { timeout: 10_000 });
    await expect(page.getByRole('heading', { name: 'Around the team' })).toBeVisible({ timeout: 10_000 });

    // Row 24: the page's pill reads the same number the pointer card did.
    await expect(page.getByRole('main').getByText(new RegExp(`${count} to work through`))).toBeVisible({ timeout: 10_000 });

    // Row 24 sensitivity: reviewing a card drops the page's number, and My Day
    // mirrors the same remaining count. A pointer that counted a different axis
    // (unseen, or an unfiltered total) would disagree here.
    const remaining = Number(count) - 1;
    await page.getByRole('button', { name: 'Reviewed', exact: true }).first().click();
    const pillNumber = async () => {
      const text = await page.getByRole('main').getByText(/to work through/).innerText().catch(() => '');
      return text.match(/\d+/)?.[0] ?? '0';
    };
    await expect(async () => expect(await pillNumber()).toBe(String(remaining))).toPass({ timeout: 10_000 });

    // Row 24, in reverse (#1628): a review is not permanent. Un-review puts
    // the card back and the number with it — the way back runs through the
    // same count as the way forward. Review again, so the rest of this
    // journey reads the count it expects.
    await page.getByRole('button', { name: 'Un-review' }).first().click();
    await expect(async () => expect(await pillNumber()).toBe(String(count))).toPass({ timeout: 10_000 });
    await expect(page.getByRole('button', { name: 'Reviewed', exact: true }).first()).toBeVisible({
      timeout: 10_000,
    });
    await page.getByRole('button', { name: 'Reviewed', exact: true }).first().click();
    await expect(async () => expect(await pillNumber()).toBe(String(remaining))).toPass({ timeout: 10_000 });

    // Row 12: the teammate select offers the seeded team roster — Caleb is on a
    // team but has done nothing, so only the live roster can account for him.
    const whoSelect = page.getByLabel('Filter the news by teammate');
    const options = await whoSelect.locator('option').allInnerTexts();
    expect(options.some((o) => /Zion Adeyemi/.test(o)), `roster missing Zion: ${options.join(', ')}`).toBe(true);
    expect(options.some((o) => /Caleb Owusu/.test(o)), `roster missing Caleb: ${options.join(', ')}`).toBe(true);
    // Negative (row 12): people on no team are never offered as teammates.
    expect(options.some((o) => /Timothy Hale|Philip Nardi/.test(o))).toBe(false);
    await expect(page.locator('body')).not.toContainText('Missing or insufficient permissions');

    // Rows 22/23: the page renders its activity rows, and a row opens its
    // person (it no longer reads "Contact" and refuse to open).
    const aroundRow = page.getByRole('button', { name: AROUND_CONTACT }).first();
    await expect(aroundRow).toBeVisible({ timeout: 10_000 });
    await aroundRow.click();
    await expect(
      page.getByRole('button', { name: `About ${AROUND_CONTACT}` }).first(),
    ).toBeVisible({ timeout: 10_000 });

    // And the pointer card on My Day mirrors the number the page now shows.
    await gotoHome(page);
    const pointerAfter = page
      .locator('a[href="/around"]')
      .filter({ has: page.locator('.tabular-nums') });
    await expect(pointerAfter.locator('.tabular-nums')).toHaveText(String(remaining), { timeout: 10_000 });
  });

  test('the contact page moves the stage, has no Full-timers pane, and posts to the Conversation (#1666, #1671)', async ({ page }) => {
    await signInAs(page, 'fulltimer');
    await page.goto('/directory');
    await waitForShell(page);
    await page.getByRole('main').getByText(CARE_CONTACT).click();

    const contactPage = page.getByRole('main');
    await expect(contactPage.getByRole('button', { name: `About ${CARE_CONTACT}` }).first()).toBeVisible({
      timeout: 5_000,
    });

    // Move the stage from their own page (#677/#825): the header pill is a menu.
    await contactPage.getByRole('button', { name: /Move to a step:/i }).click();
    await contactPage.getByRole('menuitem', { name: 'Second Contact' }).click();
    await expect(contactPage.getByRole('button', { name: /Move to a step: Second Contact/i })).toBeVisible({
      timeout: 5_000,
    });

    // Post a general Conversation message (folded from the Full-timer half of
    // `walking-together-threads.spec.ts`).
    const general = `Full-timer encouragement ${Date.now()}`;
    const convo = contactPage.getByPlaceholder(/Write something…/).first();
    await expect(convo).toBeVisible({ timeout: 5_000 });
    await convo.fill(general);
    // The composer's one shared "Post" control enables off the draft state;
    // wait for it before ⌘↵ so the command registry (whose handler refreshes in
    // a passive effect) is dispatching the closure that owns this text (#1568).
    await expect(contactPage.getByRole('button', { name: 'Post', exact: true })).toBeEnabled();
    await convo.press('Meta+Enter');
    // The composer clears only once the write resolves; the clear confirms the
    // post landed before the next one goes into the same shared box.
    await expect(convo).toHaveValue('', { timeout: 10_000 });

    // The Full-timers pane is cut (cut-or-keep §24): no switch, and the
    // confidential staff note is never shown — not even to a Full-timer.
    await expect(contactPage.getByRole('button', { name: /^full-timers/i })).toHaveCount(0);
    await expect(contactPage.getByText(/Confidential Staff Note/i)).toHaveCount(0);
    await expect(contactPage.getByPlaceholder(/Write something only Full-timers will see/i)).toHaveCount(0);

    // #1666: "Edit details" is a header action, not something buried in the
    // overflow menu. It stays the only instance while the menu is open.
    await expect(contactPage.getByRole('button', { name: 'Edit details' })).toBeVisible();
    await contactPage.getByRole('button', { name: 'More actions' }).first().click();
    await expect(contactPage.getByText('Log interaction')).toBeVisible();
    await expect(contactPage.getByRole('button', { name: 'Edit details' })).toHaveCount(1);
  });

  // #1802: a reminder from the person's own page, without logging a visit. The
  // action opens the page's existing to-do composer, prefilled and due a week
  // out; the write is one contact-linked task and leaves the story alone.
  test('Remind me sets a dated to-do without logging a visit (#1802)', async ({ page }) => {
    await signInAs(page, 'fulltimer');
    await page.goto('/directory');
    await waitForShell(page);
    await page.getByRole('main').getByText(CARE_CONTACT).click();

    const contactPage = page.getByRole('main');
    await expect(contactPage.getByRole('button', { name: `About ${CARE_CONTACT}` }).first()).toBeVisible({
      timeout: 5_000,
    });
    const storyRows = contactPage.locator('[data-kind="conversation"]');
    const storyBefore = await storyRows.count();

    // It lives in More actions beside Add prayer — not a new head button.
    await contactPage.getByRole('button', { name: 'More actions' }).first().click();
    await contactPage.getByRole('button', { name: 'Remind me' }).click();

    const composer = page.getByRole('dialog', { name: 'New to-do' });
    await expect(composer).toBeVisible({ timeout: 5_000 });

    // Prefilled for this person, due one week out, keeping a custom (dated)
    // value rather than an undated reminder.
    const title = `Follow up with Lila ${Date.now()}`;
    await expect(composer.getByPlaceholder('What needs doing?')).toHaveValue('Follow up with Lila');
    const week = new Date();
    week.setDate(week.getDate() + 7);
    const due = `${week.getFullYear()}-${String(week.getMonth() + 1).padStart(2, '0')}-${String(week.getDate()).padStart(2, '0')}`;
    // The date control opened on that date rather than "No date".
    await expect(composer.getByPlaceholder(/Type a date/)).not.toHaveValue('');

    // The composer's own text is editable — rename it so the My Day row below
    // can be told apart from earlier runs.
    await composer.getByPlaceholder('What needs doing?').fill(title);
    await composer.getByRole('button', { name: 'Add to-do' }).click();
    await expect(composer).toBeHidden({ timeout: 10_000 });
    await expect(page.getByText('Reminder set')).toBeVisible({ timeout: 5_000 });
    // The person's page is still where it was.
    await expect(contactPage.getByRole('button', { name: `About ${CARE_CONTACT}` }).first()).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Missing or insufficient permissions');

    // It lands in the setter's own tasks on My Day, naming the person in the
    // follow-up line the composer prefilled.
    await gotoHome(page);
    const myDayRow = page.getByRole('main').getByText(title, { exact: true }).first();
    await expect(myDayRow).toBeVisible({ timeout: 15_000 });

    // Exactly one task, carrying the contact and the chosen date — polled from
    // the emulator, because the create is optimistic in the browser.
    await expect(async () => {
      if (getApps().length === 0) initializeApp({ projectId: 'sac-campus-hub' });
      const snap = await adminFS().collection('tasks').where('title', '==', title).get();
      expect(snap.size).toBe(1);
      const task = snap.docs[0].data();
      expect(task.contactId).toBe(CARE_ID);
      expect(task.contactName).toBe(CARE_CONTACT);
      expect(task.assigneeId).toBeTruthy();
      expect(task.dueDate).toBe(due);
      expect(task.sourceInteractionId ?? null).toBeNull();
    }).toPass({ timeout: 15_000 });

    // And no visit or interaction was invented to make the reminder.
    await page.goto(`/people/${CARE_ID}`);
    await waitForShell(page);
    const reopened = page.getByRole('main');
    await expect(reopened.getByRole('button', { name: `About ${CARE_CONTACT}` }).first()).toBeVisible({
      timeout: 10_000,
    });
    await expect(reopened.locator('[data-kind="conversation"]')).toHaveCount(storyBefore, { timeout: 10_000 });
  });

  test('Add to story writes and reads back into the story', async ({ page }) => {
    await signInAs(page, 'fulltimer');
    await page.goto('/directory');
    await waitForShell(page);
    await page.getByRole('main').getByText(CARE_CONTACT).click();

    const contactPage = page.getByRole('main');
    await expect(contactPage.getByRole('button', { name: `About ${CARE_CONTACT}` }).first()).toBeVisible({
      timeout: 5_000,
    });

    // Row 19: the Conversation message carries an Add-to-story control; the write
    // to `storyMessageIds` used to be refused for everyone.
    const messageRow = contactPage
      .locator('[data-stream-row]')
      .filter({ hasText: 'Great first connection with Lila' })
      .first();
    await expect(messageRow).toBeVisible({ timeout: 10_000 });
    // The row's actions only render on hover/focus (`.strm-m:hover .strm-tools`).
    await messageRow.hover();
    await messageRow.getByRole('button', { name: 'Add to story' }).click();

    // The control flips, and the story gains a quote of that message.
    await expect(messageRow.getByRole('button', { name: 'Remove from story' })).toBeVisible({ timeout: 10_000 });
    const story = contactPage.getByRole('region', { name: 'The story so far' }).first();
    await expect(story.getByText(/said this/i).first()).toBeVisible({ timeout: 10_000 });
    await expect(contactPage.getByText(/missing or insufficient permissions/i)).toHaveCount(0);
  });

  test('Combine contacts reads a sign-up Timestamp and a null email without crashing', async ({ page }) => {
    await signInAs(page, 'fulltimer');
    await page.goto('/directory/combine-contacts');
    await waitForShell(page);
    await expect(page.getByRole('heading', { name: 'Combine contacts' })).toBeVisible({ timeout: 15_000 });

    // Rows 10 & 20: the seeded pair is the same person twice — one copy a
    // sign-up with a Firestore Timestamp `createdAt` and `email: null`. The
    // detector pairs them and the preview reads both `createdAt` shapes.
    const pair = page.locator('[data-testid="combine-pair"]').filter({ hasText: 'Signup Sam' }).first();
    await expect(pair).toBeVisible({ timeout: 15_000 });
    await expect(pair).toContainText(/Matching (name|phone)/);
    // The preview reads both `createdAt` shapes: the sign-up's Timestamp and the
    // other copy's ISO string. On the breaking `.slice` read this row would throw.
    await expect(pair.getByText('First added')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Missing or insufficient permissions');
  });

  test('updating a contact that has no email is allowed', async ({ page }) => {
    await signInAs(page, 'fulltimer');
    await page.goto('/directory');
    await waitForShell(page);
    // Two seeded copies of Sam (the combine pair), so two rows are expected.
    await page.getByRole('main').getByText('Signup Sam').first().click();

    const contactPage = page.getByRole('main');
    await expect(contactPage.getByRole('button', { name: /About Signup Sam/ }).first()).toBeVisible({
      timeout: 10_000,
    });

    // Row 20: the sign-up shape carries `email: null`; the rule once required an
    // email on every contact write, so any edit was denied.
    // #1666: Edit is a header action, not a More-actions item.
    await contactPage.getByRole('button', { name: 'Edit details' }).first().click();
    const notes = page.locator('textarea').first();
    await expect(notes).toBeVisible({ timeout: 5_000 });
    await notes.fill(`Edited a null-email contact ${Date.now()}`);
    await page.getByRole('button', { name: /save changes/i }).click();
    await expect(contactPage.getByText(/missing or insufficient permissions/i)).toHaveCount(0);
  });

  test('transferring the creator of an older contact with no owner commits', async ({ page }) => {
    await signInAs(page, 'fulltimer');
    await page.goto('/people/e2e-contact-transfer');
    await waitForShell(page);

    const contactPage = page.getByRole('main');
    await expect(contactPage.getByRole('button', { name: `About ${TRANSFER_CONTACT}` }).first()).toBeVisible({
      timeout: 10_000,
    });

    // Row 17: the contact carries no `owner` field, the shape the transfer once
    // denied. Open the About sheet, then reassign the creator to a teammate.
    await contactPage.getByRole('button', { name: `About ${TRANSFER_CONTACT}` }).first().click();
    const about = page.getByRole('dialog');
    await expect(about).toBeVisible({ timeout: 5_000 });
    await about.getByRole('button', { name: 'Change creator' }).first().click();
    const select = about.getByLabel('Reassign creator');
    await expect(select).toBeVisible({ timeout: 5_000 });
    // First teammate after the disabled placeholder.
    await select.selectOption({ index: 1 });
    await expect(contactPage.getByText(/missing or insufficient permissions/i)).toHaveCount(0);
  });

  test('a reached person is absent from Not reached yet, and scope narrows the card', async ({ page }) => {
    await signInAs(page, 'fulltimer');
    await gotoHome(page);

    const card = page.getByRole('region', { name: 'Not reached yet' });
    await expect(card).toBeVisible({ timeout: 10_000 });

    // Row 25: "Recently Reached" was added recently but carries a reach stamp,
    // so no unreached list may contain them.
    await expect(card.getByText(REACHED_CONTACT)).toHaveCount(0);

    // Negative: a recent person tied to another teammate is not in the reader's
    // "Yours" scope. Switching to "Team" brings them in — proving the axis.
    await expect(card.getByText(UNTIED_RECENT)).toHaveCount(0);
    await card.getByRole('button', { name: 'Team' }).click();
    await expect(card.getByText(UNTIED_RECENT).first()).toBeVisible({ timeout: 10_000 });
    await expect(card.getByText(REACHED_CONTACT)).toHaveCount(0);
  });

  test('an open dialog survives resizing across 1024px', async ({ page }) => {
    await signInAs(page, 'fulltimer');
    await page.goto('/directory');
    await waitForShell(page);

    await page.getByRole('button', { name: /add someone/i }).first().click();
    await expect(page.getByRole('heading', { name: /new contact/i })).toBeVisible({ timeout: 5_000 });

    // A draft typed into the open dialog must survive the shell's rail/top-bar
    // switch at 1024px — the remount that used to close it (#1129).
    const firstName = page.getByPlaceholder(/first name/i).first();
    await firstName.fill('Resize Survivor');

    await page.setViewportSize({ width: 900, height: 800 });
    await expect(page.getByRole('heading', { name: /new contact/i })).toBeVisible({ timeout: 5_000 });
    await expect(firstName).toHaveValue('Resize Survivor');
  });

  test('the BFA intake flag turns on without a permission error', async ({ page }) => {
    await signInAs(page, 'fulltimer');
    // /signup is a public route (no app shell), so wait on the strip's control.
    await page.goto('/signup');
    await passAgeGate(page);

    // Row 18: the staff strip's BFA toggle writes `bfa` to `settings/season`,
    // which the rules' `hasOnly` once rejected. Turning it on must commit.
    const bfa = page.getByRole('button', { name: 'BFA', exact: true }).first();
    await expect(bfa).toBeVisible({ timeout: 15_000 });
    await bfa.click();
    await expect(page.locator('body')).not.toContainText('Missing or insufficient permissions');
    await expect(bfa).toHaveClass(/\bon\b/, { timeout: 5_000 });
  });
});

/**
 * Escape row 9 (#1042, #1406) + §21: team prayer is per person now, not per
 * prayer. A burden typed on a contact's own Prayer composer belongs to that
 * contact and does NOT put the person on "On our hearts"; the page shows the
 * person only while their contact carries `teamPrayer: true`, and then it
 * shows EVERY prayer of theirs — including one whose retired per-prayer flag
 * says false.
 */
test.describe('Full-timer journey — a private burden stays off On our hearts (#1477)', () => {
  test('a person on team prayer shows all their prayers, and a private burden does not add anyone', async ({ page }) => {
    await signInAs(page, 'fulltimer');

    // Positive control: the seeded person carries `teamPrayer: true`, so an
    // empty page cannot make the negative below pass — and both of their
    // prayers are here, one of which carries `teamPrayer: false`.
    await page.goto('/prayer');
    await waitForShell(page);
    await expect(page.getByRole('heading', { name: 'On our hearts' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('main').getByText(HELD_CONTACT)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('main').getByText('Settling into the new term after the move.')).toBeVisible({ timeout: 10_000 });
    await expect(
      page.getByRole('main').getByText('A second burden only the person’s own flag kept off.'),
    ).toBeVisible({
      timeout: 10_000,
    });

    // Row 9: type the burden on the contact's own Prayer composer.
    const burden = `Kept between us ${Date.now()}`;
    await page.goto(`/people/${CARE_ID}`);
    await waitForShell(page);
    const story = page.getByRole('region', { name: 'The story so far' }).first();
    await expect(story).toBeVisible({ timeout: 10_000 });
    await story.getByRole('button', { name: 'Prayer', exact: true }).click();
    const box = story.getByPlaceholder(/what are we praying for/i).first();
    await expect(box).toBeVisible({ timeout: 5_000 });
    await box.fill(burden);
    await story.getByRole('button', { name: 'Add prayer' }).click();
    await expect(story.getByText(burden).first()).toBeVisible({ timeout: 10_000 });
    await waitForDurablePrayer(burden);

    // It belongs to the contact, and the person is not on team prayer, so
    // neither the person nor the burden reaches the team page.
    await page.goto('/prayer');
    await waitForShell(page);
    await expect(page.getByRole('main').getByText(HELD_CONTACT)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(CARE_CONTACT)).toHaveCount(0);
    await expect(page.getByRole('main').getByText(burden)).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('Missing or insufficient permissions');
  });
});

/**
 * #1692: "On our hearts" is the team's list, so taking someone off it is a
 * write on the shared contact, not a per-browser hide. A reload proves the
 * difference: the local set would have been cleared with the page's storage,
 * while the contact field survives and keeps the person off for everyone.
 */
test.describe('Full-timer journey — a removal belongs to the team (#1692)', () => {
  test('removing a person survives a reload, and adding them back clears it', async ({ page }) => {
    await signInAs(page, 'fulltimer');
    await page.goto('/prayer');
    await waitForShell(page);
    await expect(page.getByRole('heading', { name: 'On our hearts' })).toBeVisible({ timeout: 15_000 });

    const main = page.getByRole('main');
    await expect(main.getByText(HELD_CONTACT)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Everyone on the team sees this list.')).toBeVisible();

    await page.getByRole('button', { name: `More for ${HELD_CONTACT}` }).click();
    await page.getByRole('menuitem', { name: /Remove Held from the team's prayer list/ }).click();
    await expect(page.getByText("Removed Held from the team's prayer list")).toBeVisible({
      timeout: 10_000,
    });
    await expect(main.getByText(HELD_CONTACT)).toHaveCount(0, { timeout: 10_000 });

    // The bar and the row move optimistically; wait for the emulator to hold
    // the write before a reload reads the doc back from it.
    await waitForContactRemoval(true);

    await page.reload();
    await waitForShell(page);
    await expect(main.getByText(HELD_CONTACT)).toHaveCount(0, { timeout: 15_000 });

    // "Choose people" is the way back: the team burden clears the removal.
    await page.getByRole('button', { name: 'Choose people' }).click();
    const picker = page.getByRole('dialog');
    await picker.getByRole('button', { name: new RegExp(HELD_CONTACT) }).click();
    await picker.getByRole('button', { name: 'Done' }).click();
    // The picker stays up while its batch commits; wait for it to close before
    // reading the page, or its own row shadows the card.
    await expect(picker).toBeHidden({ timeout: 15_000 });
    await expect(main.getByText(HELD_CONTACT)).toBeVisible({ timeout: 15_000 });
    await waitForContactRemoval(false);

    await page.reload();
    await waitForShell(page);
    await expect(main.getByText(HELD_CONTACT)).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('body')).not.toContainText('Missing or insufficient permissions');
  });
});

/**
 * Folded from `settings-and-partners.spec.ts` (#629). The Full-timer's admin
 * Settings surface, and the role gate that keeps team administration to
 * Full-timers while everyone else gets their own preferences.
 */
test.describe('Full-timer journey — Settings and the role gate (#1477)', () => {
  test('the Full-timer manages partners, the day goal, and roles in Settings', async ({ page }) => {
    await signInAs(page, 'fulltimer');
    await page.goto('/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible({ timeout: 15_000 });

    for (const section of ['Your team', 'Going out together', "The day's goal", 'Steps']) {
      await expect(page.getByRole('heading', { level: 2, name: section })).toBeVisible();
    }
    // The roles explainer and What's New are cut (cut-or-keep §26).
    await expect(page.getByRole('heading', { level: 2, name: 'Roles & access' })).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 2, name: "What's New" })).toHaveCount(0);

    // Gospel partner assignment: pair two seeded trainees, then unpair them.
    await page.getByRole('button', { name: /Two trainees going out together/i }).click();
    await expect(page.getByRole('main').getByText("Who's the first of the two?")).toBeVisible();
    await page.getByRole('button', { name: /Zion Adeyemi/i }).first().click();
    await expect(page.getByRole('main').getByText(/Who goes out with/i)).toBeVisible();
    await page.getByRole('button', { name: /Caleb Owusu/i }).first().click();
    await expect(page.getByRole('main').getByText('Zion Adeyemi and Caleb Owusu')).toBeVisible({ timeout: 5_000 });
    // End the pairing again (the card's End -> End pairing confirm).
    await page.getByRole('button', { name: /^End$/ }).first().click();
    await page.getByRole('button', { name: /^End pairing$/ }).click();

    // The day's goal switch round-trips.
    const goalToggle = page.getByRole('switch', { name: /give the day a goal/i });
    await expect(goalToggle).toBeVisible();
    const before = await goalToggle.getAttribute('aria-checked');
    await goalToggle.click();
    await expect(goalToggle).toHaveAttribute('aria-checked', before === 'true' ? 'false' : 'true');
    await goalToggle.click();

    // Inviting a teammate offers the Full-timer role.
    await page.getByRole('button', { name: /Add someone/i }).click();
    await expect(page.getByRole('main').getByText('Add someone by email')).toBeVisible();
    const roleOptions = await page.getByLabel('Role').locator('option').allInnerTexts();
    expect(roleOptions).toContain('Full-timer');
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByText('Add someone by email')).not.toBeVisible();
  });

  // The phone rail (#1816): Settings is 14 screens in one column at 375×812,
  // so the sticky chip row has to survive a scroll to the bottom and land a
  // jump clear of itself rather than under it.
  test.describe('phone section rail (#1816)', () => {
    test.use({ viewport: { width: 375, height: 812 } });

    test('the rail stays visible at the bottom, and a chip jumps clear of it (#1816)', async ({ page }) => {
      await signInAs(page, 'fulltimer');
      await page.goto('/settings');
      await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible({
        timeout: 15_000,
      });

      const main = page.getByRole('main');
      const rail = page.getByRole('navigation', { name: 'Section index' });
      await expect(rail).toBeVisible();

      const railBox = await rail.boundingBox();
      expect(railBox).not.toBeNull();
      expect(railBox!.height).toBeLessThanOrEqual(64);
      expect(await rail.getByRole('button').count()).toBeGreaterThan(10);

      // Scrolling the pane does not take the rail with it.
      await main.evaluate((el) => el.scrollTo(0, el.scrollHeight));
      await expect(rail).toBeInViewport();

      // A late section, jumped to from the bottom of the page.
      const chip = rail.getByRole('button', { name: 'Data management & danger zone' });
      await chip.click();
      const heading = page.getByRole('heading', {
        level: 2,
        name: 'Data management & danger zone',
      });
      await expect(heading).toBeFocused();

      const [railAfter, headingBox] = await Promise.all([
        rail.boundingBox(),
        heading.boundingBox(),
      ]);
      expect(railAfter).not.toBeNull();
      expect(headingBox).not.toBeNull();
      // Below the rail, and close to it — not under the top bar either.
      expect(headingBox!.y).toBeGreaterThanOrEqual(railAfter!.y + railAfter!.height - 1);
      expect(headingBox!.y).toBeLessThan(railAfter!.y + railAfter!.height + 40);
      await expect(rail).toBeInViewport();
    });
  });

  test('a Trainee sees only their own preferences in Settings', async ({ page }) => {
    await signInAs(page, 'trainee');
    await page.goto('/settings');
    await waitForShell(page);
    expect(new URL(page.url()).pathname).toBe('/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('main').getByText('Your account and preferences.')).toBeVisible();
    await expect(page.getByText('Your team')).not.toBeVisible();
    await expect(page.getByText('Going out together')).not.toBeVisible();
    await expect(page.getByText("The day's goal")).not.toBeVisible();
    // Steps are the team's structure: a Full-timer's to shape, not a Trainee's.
    await expect(page.getByRole('heading', { level: 2, name: 'Steps' })).toHaveCount(0);
  });
});

/**
 * Folded from `people-directory.spec.ts` and `prayer-carrying.spec.ts`. The
 * Trainee's Directory is already asserted in the Trainee journey (#1475); these
 * are the remaining role-access checks (the Trainee's Directory, and the prayer
 * wall for the Full-timer).
 */
test.describe('Full-timer journey — Directory and On our hearts per role (#1477)', () => {
  test('the Directory opens for the Trainee role', async ({ page }) => {
    for (const role of ['trainee'] as const) {
      await signInAs(page, role);
      await page.goto('/directory');
      await waitForShell(page);
      expect(new URL(page.url()).pathname).toBe('/directory');
    }
  });

  test('On our hearts opens for the full-timer role', async ({ page }) => {
    for (const role of ['fulltimer'] as const) {
      await signInAs(page, role);
      await page.goto('/prayer');
      await waitForShell(page);
      expect(new URL(page.url()).pathname).toBe('/prayer');
      await expect(page.getByRole('heading', { name: 'On our hearts' })).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('body')).not.toContainText('Missing or insufficient permissions');
    }
  });
});

/**
 * Announcements (cut-or-keep §20): a Full-timer posts from My Day, a Trainee sees
 * a card until Got it, and the poster sees how many got it and who has not.
 * Serial: each step builds on the announcement the one before it made.
 */
test.describe('Full-timer journey — Announcements (#1477)', () => {
  test.describe.configure({ mode: 'serial' });

  const body = `Pickup times and packing list for the retreat. ${Date.now()}`;
  const progress = /(\d+) of (\d+) got it/;
  let gotBefore = 0;
  let total = 0;

  const yours = (page: Page) => page.getByTestId('your-announcement').filter({ hasText: body });
  const readProgress = async (page: Page) => {
    const text = (await yours(page).getByText(progress).textContent()) ?? '';
    const [, got, of] = text.match(progress)!;
    return { got: Number(got), total: Number(of) };
  };

  test('a Full-timer posts an announcement and sees nobody has got it yet', async ({ page }) => {
    await signInAs(page, 'fulltimer');
    await page.goto('/');
    await waitForShell(page);

    await page.getByLabel('Post an announcement').fill(body);
    await page.getByRole('button', { name: 'Post', exact: true }).click();
    // The composer clears only once the post (and its bell entries) are committed.
    await expect(page.getByLabel('Post an announcement')).toHaveValue('', { timeout: 10_000 });

    await expect(yours(page)).toBeVisible({ timeout: 10_000 });
    await expect(yours(page).getByText(progress)).toBeVisible({ timeout: 10_000 });
    ({ got: gotBefore, total } = await readProgress(page));
    expect(total).toBeGreaterThan(0);
    expect(gotBefore).toBe(0);
    await expect(yours(page).getByText(/Not yet: .*Zion Adeyemi/)).toBeVisible();
    // The poster is never asked to acknowledge their own announcement.
    await expect(page.getByTestId('announcement-card').filter({ hasText: body })).toHaveCount(0);
  });

  test('a Trainee sees the card on Home until they say Got it', async ({ page }) => {
    await signInAs(page, 'trainee');
    await page.goto('/');
    await waitForShell(page);

    const card = page.getByTestId('announcement-card').filter({ hasText: body });
    await expect(card).toBeVisible({ timeout: 10_000 });
    await expect(card).toContainText('Full-timer Test User');
    // No reply box, no page of its own, and no composer for a Trainee.
    await expect(page.getByLabel('Post an announcement')).toHaveCount(0);

    await card.getByRole('button', { name: 'Got it' }).click();
    await expect(card).toHaveCount(0, { timeout: 10_000 });

    // It stays gone after a reload.
    await page.reload();
    await waitForShell(page);
    await expect(page.getByTestId('announcement-card').filter({ hasText: body })).toHaveCount(0);
  });

  test('the poster sees the count go up and the Trainee drop off the list', async ({ page }) => {
    await signInAs(page, 'fulltimer');
    await page.goto('/');
    await waitForShell(page);

    await expect(yours(page)).toBeVisible({ timeout: 10_000 });
    await expect(yours(page).getByText(`${gotBefore + 1} of ${total} got it`)).toBeVisible({ timeout: 10_000 });
    await expect(yours(page).getByText(/Not yet: .*Zion Adeyemi/)).toHaveCount(0);
  });
});

/**
 * Chats and the Messages page are cut (cut-or-keep §20). An old `/messages` or
 * `/messages/:roomId` bookmark lands on My Day, not on a dead end.
 */
test.describe('Full-timer journey — Messages is cut', () => {
  for (const [role, path] of [
    ['fulltimer', '/messages'],
    ['trainee', '/messages'],
    ['fulltimer', '/messages/e2e-dm-check-in'],
  ] as const) {
    test(`an old ${path} bookmark lands a ${role} on My Day`, async ({ page }) => {
      await signInAs(page, role);
      await page.goto(path);
      await waitForShell(page);
      await expect(page).toHaveURL(/\/$/, { timeout: 10_000 });
      await expect(page.getByRole('navigation', { name: 'Main Navigation' }).getByRole('link', { name: /^Messages$/ })).toHaveCount(0);
    });
  }
});

/**
 * Questions for the team is cut (cut-or-keep §5): @mentions replace it. An old
 * `/questions` bookmark lands on My Day for both roles that used the page, not
 * on a dead end.
 */
test.describe('Full-timer journey — Questions for the team is cut', () => {
  for (const role of ['fulltimer', 'trainee'] as const) {
    test(`an old /questions bookmark lands a ${role} on My Day`, async ({ page }) => {
      await signInAs(page, role);
      await page.goto('/questions');
      await waitForShell(page);
      await expect(page).toHaveURL(/\/$/, { timeout: 10_000 });
      await expect(page.getByRole('heading', { name: 'Questions for Full-timers' })).toHaveCount(0);
    });
  }
});

/**
 * My Day on a phone (#1859, ADR 0015 decision 2). jsdom cannot measure the
 * fold, so the pixel claim lives here: On you must start inside a 812px
 * phone's scroller.
 */
test.describe('Full-timer journey — My Day on a phone (#1859)', () => {
  test('On you starts in the first screen (#1859)', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await signInAs(page, 'fulltimer');
    await page.goto('/');
    await waitForShell(page);

    // The reader's own work is inside the phone's scroller without scrolling.
    const onYou = page.getByRole('region', { name: 'On you' });
    await expect(onYou).toBeVisible({ timeout: 15_000 });
    const onYouBox = await onYou.boundingBox();
    expect(onYouBox).not.toBeNull();
    expect(onYouBox!.y).toBeLessThan(755);
  });
});

/**
 * Folded from `feedback-submission.spec.ts` (#628, ADR 0019): the submitter's
 * Reports page for every role, the old admin console's redirect, and the FAB
 * that is now the only way to submit. Replies and the owner view are cut.
 */
test.describe('Full-timer journey — Reports (#1477)', () => {
  test('every role reaches their Reports page, which is not a composer', async ({ page }) => {
    for (const role of ['trainee'] as const) {
      await signInAs(page, role);
      await page.goto('/feedback');
      await waitForShell(page);
      await expect(page.getByRole('heading', { name: /your reports/i })).toBeVisible({ timeout: 10_000 });
      await expect(page.locator('#form-message')).toHaveCount(0);
      await expect(page.getByText(/what kind of note is it/i)).toHaveCount(0);
      await expect(page.getByRole('button', { name: /replies/i })).toHaveCount(0);
    }
  });

  test('the old admin console redirects every role, and the FAB is present', async ({ page }) => {
    for (const role of ['fulltimer', 'trainee'] as const) {
      await signInAs(page, role);
      await page.goto('/admin/feedback');
      await page.waitForURL((url) => url.pathname !== '/admin/feedback', { timeout: 8_000 });
      expect(new URL(page.url()).pathname).toBe('/');
    }

    await signInAs(page, 'fulltimer');
    await page.goto('/');
    await waitForShell(page);
    await expect(page.locator('#feedback-fab-btn')).toBeVisible({ timeout: 5_000 });
  });
});

/**
 * Folded from the Full-timer parts of `quick-capture.spec.ts` and
 * `cross-role-journey.spec.ts` (#628, #631): Quick Capture minimum payload,
 * the optional disclosure, persistence, advancing a person's step on their own
 * page and reading it back in People, and the story composer's "By:" chip
 * (#1494). Serial: later steps reuse the contact the first one captured.
 */
test.describe('Full-timer journey — Quick Capture and a person\'s step (#1477)', () => {
  test.describe.configure({ mode: 'serial' });

  const captured = `E2E Captured ${Date.now()}`;

  test('Quick Capture creates a contact with tags and a stage, and it survives a reload', async ({ page }) => {
    await signInAs(page, 'fulltimer');
    await page.goto('/directory');
    await waitForShell(page);

    await page.getByRole('button', { name: /add someone/i }).first().click();
    await expect(page.getByRole('heading', { name: /new contact/i })).toBeVisible({ timeout: 5_000 });
    await page.getByPlaceholder(/first name/i).first().fill(captured);
    await page.getByPlaceholder(/\(555\) 000-0000/i).first().fill('555-019-2834');
    await page.getByPlaceholder(/\(555\) 000-0000/i).first().blur();

    await page.getByRole('button', { name: /\+ add the rest/i }).click();
    await page.getByPlaceholder(/e\.g\. Johnson/i).fill('Sample');
    await page.getByPlaceholder(/alex@campus\.edu/i).fill('captured@example.com');
    await page.getByLabel(/^stage$/i).selectOption({ label: 'First Contact' });
    await page.getByPlaceholder(/e\.g\. Gospel/i).first().fill('Gospel, Fall2026');
    await page.getByPlaceholder(/e\.g\. Gospel/i).first().blur();
    await page.getByPlaceholder(/add some context/i).fill('Met at the campus welcome week.');
    await page.getByRole('button', { name: /^add contact$/i }).click();

    await expect(page.getByRole('heading', { name: /new contact/i })).not.toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('main').getByText(captured)).toBeVisible({ timeout: 10_000 });
    const row = page.getByRole('main').locator('div.group').filter({ hasText: captured }).first();
    await expect(row.getByText(/^(Gospel|Fall2026)$/).first()).toBeVisible({ timeout: 8_000 });

    // Persistence: a fresh load still lists the contact.
    await page.reload();
    await waitForShell(page);
    await expect(page.getByRole('main').getByText(captured)).toBeVisible({ timeout: 10_000 });
  });

  test('the captured contact advances a step and People reads it back (#1494)', async ({ page }) => {
    await signInAs(page, 'fulltimer');
    await page.goto('/directory');
    await waitForShell(page);
    await page.getByRole('main').getByText(captured).click();

    const contactPage = page.getByRole('main');
    await expect(contactPage.getByRole('button', { name: /Move to a step: First Contact/i })).toBeVisible({
      timeout: 10_000,
    });
    // Advance the stage from their own page.
    await contactPage.getByRole('button', { name: /Move to a step:/i }).click();
    await contactPage.getByRole('menuitem', { name: 'Second Contact' }).click();
    await expect(contactPage.getByRole('button', { name: /Move to a step: Second Contact/i })).toBeVisible({
      timeout: 5_000,
    });

    // People reflects the new step: the person's own card wears it. Navigate
    // in-app — a full reload can drop the still-pending write and show the old
    // step.
    await page.getByRole('link', { name: 'People', exact: true }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'People' })).toBeVisible({ timeout: 10_000 });
    const advanced = page.getByRole('main').locator('div.group').filter({ hasText: captured }).first();
    await expect(advanced.getByText('Second Contact', { exact: true })).toBeVisible({ timeout: 10_000 });

    // Back on the contact page, the story's By chip (#1494) offers every
    // teammate's name without clipping.
    await page.goto('/directory');
    await waitForShell(page);
    await page.getByRole('main').getByText(captured).click();
    const story = page.getByRole('main').getByRole('region', { name: /the story so far/i }).first();
    const composer = story.getByRole('textbox', { name: /what happened with/i }).first();
    await composer.click();
    const byChip = story.getByRole('button', { name: /^by:/i }).first();
    await expect(byChip).toBeVisible({ timeout: 5_000 });
    await byChip.click();
    const me = page.getByRole('menuitem', { name: 'Me', exact: true });
    const teammate = page.getByRole('menuitem', { name: /Zion Adeyemi/ });
    await expect(me).toBeVisible();
    await expect(teammate).toBeVisible();
    await teammate.click();
    await expect(story.getByRole('button', { name: /^by: zion adeyemi/i })).toBeVisible();
    // The topmost option — the first to clip when the menu opened upward.
    await byChip.click();
    await me.click();
    await expect(story.getByRole('button', { name: /^by: me$/i })).toBeVisible();

    // #1669: an entry logged on Zion's behalf carries his portrait, not the
    // logger's. The seeded users have no photo, so his initials are what the
    // row must show — on the breaking read it rendered a blank person icon.
    const onBehalf = `E2E reached Zion ${Date.now()}`;
    await byChip.click();
    await teammate.click();
    await composer.fill(onBehalf);
    await composer.press('Meta+Enter');
    const onBehalfRow = story.locator('[data-kind="conversation"]').filter({ hasText: onBehalf }).first();
    await expect(onBehalfRow).toBeVisible({ timeout: 10_000 });
    await expect(onBehalfRow.getByTestId('story-avatar')).toHaveAttribute('data-avatar-name', 'Zion Adeyemi');
    await expect(onBehalfRow.getByTestId('story-avatar')).toContainText('ZA');
    await expect(onBehalfRow.getByText('logged by Full-timer Test User')).toBeVisible();
  });

  test('To ask lists a not-reached person under its Trainee (#1649)', async ({ page }) => {
    await signInAs(page, 'fulltimer');
    await gotoHome(page);

    // The My Day pointer card is the door in.
    const card = page.locator('a[href="/ask"]').first();
    await expect(card).toBeVisible({ timeout: 10_000 });
    await card.click();
    await expect(page).toHaveURL(/\/ask$/, { timeout: 10_000 });
    await expect(page.getByRole('heading', { name: 'To ask', exact: true })).toBeVisible({ timeout: 10_000 });

    // The seeded "Untied Recent" (added by the YP Trainee, never reached) is
    // drafted under that Trainee, using the same whole-team rule My Day reads.
    const caleb = page.getByRole('region', { name: 'Caleb Owusu' });
    await expect(caleb).toBeVisible({ timeout: 10_000 });
    await expect(caleb.getByText('Untied Recent — not reached yet')).toBeVisible({ timeout: 10_000 });
  });

  test('a Trainee cannot open To ask (#1649)', async ({ page }) => {
    await signInAs(page, 'trainee');
    await page.goto('/ask');
    // The route guard bounces them home; the notepad never renders.
    await waitForShell(page);
    await expect(page.getByRole('heading', { name: 'To ask', exact: true })).not.toBeVisible({ timeout: 5_000 });
    await expect(page).not.toHaveURL(/\/ask$/);
  });
});

/**
 * Visits are an interaction type (cut-or-keep §5), and the Visits page is back
 * reading that log (#2135): a Full-timer opens `/visits` and sees the team's
 * visits newest first, including the one the old page mirrored onto a person
 * (the seed carries it on Lila). A Trainee is refused the page — it reads the
 * interaction log across every person, which the rules allow only to a full
 * roster role — and carries no link to it.
 */
test.describe('Full-timer journey — Visits reads the interaction log', () => {
  test('a Full-timer opens Visits and reads a visit logged under the old page (#2135)', async ({ page }) => {
    await signInAs(page, 'fulltimer');
    await page.goto('/visits');
    await waitForShell(page);

    await expect(page).toHaveURL(/\/visits$/, { timeout: 10_000 });
    const main = page.getByRole('main');
    await expect(main.getByRole('heading', { name: 'Visits', exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(main.getByText(legacyVisitMirror().content)).toBeVisible({ timeout: 10_000 });
  });

  test('a Trainee is bounced off Visits and carries no link to it (#2135)', async ({ page }) => {
    await signInAs(page, 'trainee');
    await page.goto('/visits');
    await waitForShell(page);
    await expect(page).toHaveURL(/\/$/, { timeout: 10_000 });
    await expect(
      page.getByRole('navigation', { name: 'Main Navigation' }).getByRole('link', { name: /^Visits$/ }),
    ).toHaveCount(0);
  });

  test('a visit logged under the old page still shows in the person’s story (#1903)', async ({ page }) => {
    await signInAs(page, 'fulltimer');
    await page.goto('/directory');
    await waitForShell(page);
    await page.getByRole('main').getByText(CARE_CONTACT).click();
    await expect(page.getByRole('main').getByText(legacyVisitMirror().content)).toBeVisible({ timeout: 10_000 });
  });

  test('a Visit logged for two people shows in each one’s story, sharing a groupId (#1903)', async ({ page }) => {
    await signInAs(page, 'fulltimer');
    await page.goto('/directory');
    await waitForShell(page);
    await page.getByRole('main').getByText(CARE_CONTACT).click();
    const contactPage = page.getByRole('main');
    await expect(contactPage.getByRole('button', { name: `About ${CARE_CONTACT}` }).first()).toBeVisible({
      timeout: 10_000,
    });

    const text = `Dinner with the family ${Date.now()}`;
    await contactPage.getByRole('button', { name: 'More actions' }).first().click();
    await contactPage.getByText('Log interaction').click();
    await contactPage.getByPlaceholder(/What happened with Lila/i).fill(text);
    await contactPage.getByRole('button', { name: 'Visit', exact: true }).click();
    await contactPage.getByRole('button', { name: 'Add people' }).click();
    const picker = contactPage.getByRole('dialog', { name: 'Add people' });
    await picker.getByRole('textbox', { name: 'Search people' }).fill('Held');
    await picker.getByRole('button', { name: /Held Burden/ }).click();
    await picker.getByRole('button', { name: 'Done' }).click();
    await expect(contactPage.getByRole('button', { name: 'Remove Held Burden' })).toBeVisible();
    await contactPage.getByRole('button', { name: 'Log', exact: true }).click();

    // The composer clears once every entry is written; Lila's own story shows it.
    await expect(contactPage.getByPlaceholder(/What happened with Lila/i)).toHaveValue('', { timeout: 15_000 });
    await expect(contactPage.getByText(text)).toBeVisible({ timeout: 10_000 });

    // So does the other person's, and the two entries are one moment.
    const groupIdOn = async (contactId: string) => {
      if (getApps().length === 0) initializeApp({ projectId: 'sac-campus-hub' });
      const snap = await adminFS().collection('contacts').doc(contactId).collection('interactions').where('content', '==', text).get();
      expect(snap.size, `entries on ${contactId}`).toBe(1);
      return snap.docs[0].data();
    };
    await expect(async () => {
      const lila = await groupIdOn(CARE_ID);
      const held = await groupIdOn('e2e-contact-held');
      expect(lila.type).toBe('visit');
      expect(held.type).toBe('visit');
      expect(lila.groupId).toBeTruthy();
      expect(held.groupId).toBe(lila.groupId);
    }).toPass({ timeout: 10_000 });

    await page.goto('/directory');
    await waitForShell(page);
    await page.getByRole('main').getByText(HELD_CONTACT).click();
    // The head's "Lately:" line quotes the newest entry too, so take the first match.
    await expect(page.getByRole('main').getByText(text).first()).toBeVisible({ timeout: 10_000 });
  });

  // The negative check for this role: a Trainee's people list is their own.
  test('a Trainee’s Visit people list holds only the people they can see (#1903)', async ({ page }) => {
    await signInAs(page, 'trainee');
    await page.goto('/directory');
    await waitForShell(page);
    await page.getByRole('main').getByText(CARE_CONTACT).click();
    const contactPage = page.getByRole('main');
    await expect(contactPage.getByRole('button', { name: `About ${CARE_CONTACT}` }).first()).toBeVisible({
      timeout: 10_000,
    });

    await contactPage.getByRole('button', { name: 'More actions' }).first().click();
    await contactPage.getByText('Log interaction').click();
    await contactPage.getByRole('button', { name: 'Visit', exact: true }).click();
    await contactPage.getByRole('button', { name: 'Add people' }).click();
    const picker = contactPage.getByRole('dialog', { name: 'Add people' });
    await expect(picker.getByRole('button', { name: /Jordan Visible/ })).toBeVisible({ timeout: 10_000 });
    await expect(picker.getByRole('button', { name: /Casey Untied/ })).toHaveCount(0);
    await expect(picker.getByRole('button', { name: /Held Burden/ })).toHaveCount(0);
  });
});

/**
 * #2140: the semester review shows each section's top insights as cards, and
 * Pin to notes puts a live chip into that section's notes. The chip is the
 * insight's id on the section doc, so it reads whatever the data says now;
 * freezing writes its sentence as plain text (asserted in the unit suite).
 *
 * The term the review opens on rolls forward on its own, so the seed places
 * its gatherings relative to the current term's window: a Bible study that
 * drew a crowd before midterms and nearly nobody after, which the review must
 * read as the section's strongest insight.
 */
test.describe('Full-timer journey — semester review insight chips (#2140)', () => {
  const TERM = (() => {
    const now = new Date();
    const month = now.getUTCMonth() + 1;
    const year = now.getUTCFullYear();
    return month >= 8 ? { season: 'Fall', year } : { season: 'Spring', year };
  })();
  const WINDOW =
    TERM.season === 'Fall'
      ? { start: `${TERM.year}-08-01`, end: `${TERM.year}-12-31` }
      : { start: `${TERM.year}-01-01`, end: `${TERM.year}-05-31` };
  const TAG = `${TERM.season} ${TERM.year}`;
  const at = (days: number) =>
    new Date(Date.parse(`${WINDOW.start}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  const MID = Math.floor(
    (Date.parse(`${WINDOW.end}T00:00:00Z`) - Date.parse(`${WINDOW.start}T00:00:00Z`)) / 2 / 86400000,
  );
  const EARLY = [at(30), at(37)];
  const LATE = [at(MID + 15), at(MID + 22)];
  const CROWD = ['e2e-sem-s1', 'e2e-sem-s2', ...Array.from({ length: 18 }, (_, i) => `e2e-sem-guest-${i + 1}`)];
  const THIN = ['e2e-sem-s1', 'e2e-sem-s2'];
  // The review compares "as of today". The seeds above land `at(days)` into
  // the term, so on the term's first days they are still in the future and
  // the review counts nothing (#2347 CI). Pin the page's today late in the
  // term — past every seed, still in the same term.
  const PINNED_TODAY = new Date(Date.parse(`${WINDOW.start}T00:00:00Z`) + 120 * 86400000);

  async function seedSemesterInsights() {
    if (getApps().length === 0) initializeApp({ projectId: 'sac-campus-hub' });
    const db = adminFS();
    const person = (name: string, extra: Record<string, unknown> = {}) => ({
      name,
      stage: 'First Contact',
      tags: [TAG],
      location: '',
      email: '',
      phone: '',
      lastSeen: '',
      initials: '',
      carers: [],
      ...extra,
    });
    await Promise.all([
      db.doc('rhythms/e2e-bs-rhythm').set({
        name: 'Bible Study',
        cadence: { type: 'weekly', days: [2] },
        location: 'Library',
        roster: [],
      }),
      db.doc('contacts/e2e-sem-s1').set(person('Sem Sam', { isStudent: true })),
      db.doc('contacts/e2e-sem-s2').set(person('Sem Tia', { isStudent: true })),
      db.doc('contacts/e2e-sem-s3').set(person('Sem Ola', { isStudent: true, inChurchLife: true })),
      ...EARLY.flatMap((day, k) => [
        db.doc(`contacts/e2e-sem-s1/interactions/e2e-sem-i1-${k}`).set({
          dateTime: `${day}T10:00:00`,
          type: 'meeting',
          userId: 'e2e-seed',
        }),
        db.doc(`contacts/e2e-sem-s2/interactions/e2e-sem-i2-${k}`).set({
          dateTime: `${day}T10:00:00`,
          type: 'meeting',
          userId: 'e2e-seed',
        }),
      ]),
      db.doc('contacts/e2e-sem-s3/interactions/e2e-sem-i3').set({
        dateTime: `${EARLY[0]}T10:00:00`,
        type: 'meeting',
        userId: 'e2e-seed',
      }),
      ...EARLY.map((day, k) =>
        db.doc(`events/e2e-bs-g${k + 1}`).set({
          name: 'Bible Study',
          rhythmId: 'e2e-bs-rhythm',
          date: day,
          attendance: { present: CROWD, absent: [] },
        }),
      ),
      ...LATE.map((day, k) =>
        db.doc(`events/e2e-bs-g${k + 3}`).set({
          name: 'Bible Study',
          rhythmId: 'e2e-bs-rhythm',
          date: day,
          attendance: { present: THIN, absent: [] },
        }),
      ),
    ]);
  }

  test('a Full-timer pins an insight and sees the live chip in that section\'s notes (#2140)', async ({ page }) => {
    await seedSemesterInsights();
    await signInAs(page, 'fulltimer');
    await page.clock.setFixedTime(PINNED_TODAY);
    await page.goto('/semester-review');
    await waitForShell(page);
    await expect(page.getByRole('heading', { name: 'This semester in numbers' })).toBeVisible({ timeout: 15_000 });

    // The Campus section holds the review's insight cards. The seed makes the
    // term's strongest change the Bible study that emptied out after midterms,
    // so its card reads the fall from the packed evenings to the thin ones.
    await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /^Campus/ }).click();
    const card = page.getByTestId('semester-insights-campus').getByTestId('semester-insight-trend:campus:Bible Study');
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card).toContainText('Bible Study attendance');

    // Pin it, and the chip appears in the section's notes with the sentence.
    const pin = card.getByRole('button', { name: /^Pin to notes/ });
    const sentence = ((await pin.getAttribute('aria-label')) ?? '').replace(/^Pin to notes: /, '');
    expect(sentence, 'the pin button names the sentence it pins').toBeTruthy();
    await pin.click();
    await expect(page.getByTestId('semester-pins-campus').getByText(sentence)).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('body')).not.toContainText('Missing or insufficient permissions');
  });
});

/**
 * #2142: Coordination is a schedule review — the term's one-off calendar
 * events and the to-dos still open — and no longer lists Rhythms. The to-do is
 * read live, so ticking it takes it off the section at once.
 */
test.describe('Full-timer journey — semester review Coordination (#2142)', () => {
  const TODO_TITLE = 'e2e book the retreat room';
  const DONE_TITLE = 'e2e already filed the newsletter';
  const RHYTHM = 'e2e coordination rhythm';

  async function seedCoordination() {
    if (getApps().length === 0) initializeApp({ projectId: 'sac-campus-hub' });
    const db = adminFS();
    await Promise.all([
      // A Rhythm the old Coordination listed; the section must not any more.
      db.doc('rhythms/e2e-coordination-rhythm').set({
        name: RHYTHM,
        cadence: { type: 'weekly', days: [1] },
        location: 'Library',
        roster: [],
      }),
      db.doc('tasks/e2e-coordination-open').set({
        title: TODO_TITLE,
        status: 'pending',
        priority: 'medium',
        dueDate: null,
        createdAt: new Date().toISOString(),
      }),
      db.doc('tasks/e2e-coordination-done').set({
        title: DONE_TITLE,
        status: 'completed',
        priority: 'medium',
        dueDate: null,
        createdAt: new Date().toISOString(),
      }),
    ]);
  }

  test('Coordination shows an open to-do and no Rhythm (#2142)', async ({ page }) => {
    await seedCoordination();
    await signInAs(page, 'fulltimer');
    await page.goto('/semester-review');
    await waitForShell(page);
    await expect(page.getByRole('heading', { name: 'This semester in numbers' })).toBeVisible({ timeout: 15_000 });

    await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /^Coordination/ }).click();
    const facts = page.getByTestId('semester-facts-coordination');
    const openTodos = facts.getByTestId('semester-open-todos');
    await expect(openTodos).toContainText(TODO_TITLE);
    // A completed to-do, and the Rhythm, are not the section's.
    await expect(facts).not.toContainText(DONE_TITLE);
    await expect(facts).not.toContainText(RHYTHM);

    // Ticking it writes it done, and the live read takes it off the list. The
    // list holds every open to-do the run has, so the assertion is this row's
    // button, not the list's element count.
    await facts.getByRole('button', { name: `Mark done: ${TODO_TITLE}` }).click();
    await expect(facts.getByRole('button', { name: `Mark done: ${TODO_TITLE}` })).toHaveCount(0, { timeout: 15_000 });
    await expect(facts).not.toContainText('Missing or insufficient permissions');
  });
});

/**
 * #2144: each Club Rush day's table. Sign-ups are people tagged Club Rush,
 * entered on the day the team was out (ADR 0042), so the creation day is the
 * link: the Campus facts read how many signed up, how many were reached again,
 * how many came to a later event, and who worked the table. A sign-up entered
 * the next day is no table's.
 */
test.describe('Full-timer journey — semester review Club Rush (#2144)', () => {
  const TERM = (() => {
    const now = new Date();
    const month = now.getUTCMonth() + 1;
    const year = now.getUTCFullYear();
    return month >= 8 ? { season: 'Fall', year } : { season: 'Spring', year };
  })();
  const WINDOW =
    TERM.season === 'Fall'
      ? { start: `${TERM.year}-08-01`, end: `${TERM.year}-12-31` }
      : { start: `${TERM.year}-01-01`, end: `${TERM.year}-05-31` };
  const TAG = `${TERM.season} ${TERM.year}`;
  const at = (days: number) =>
    new Date(Date.parse(`${WINDOW.start}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  const RUSH_DAY = at(20);
  const NEXT_DAY = at(21);
  const LATER = at(24);
  // See the insight chips describe: the review's "today" must be past the
  // seeds, or it counts nothing on a term's first days.
  const PINNED_TODAY = new Date(Date.parse(`${WINDOW.start}T00:00:00Z`) + 120 * 86400000);

  async function seedClubRush() {
    if (getApps().length === 0) initializeApp({ projectId: 'sac-campus-hub' });
    const db = adminFS();
    const signUp = (id: string, name: string, day: string, createdByName: string) => ({
      name,
      stage: 'Lead',
      tags: [TAG, 'Club Rush'],
      location: '',
      email: '',
      phone: '',
      lastSeen: '',
      initials: '',
      carers: [],
      isStudent: true,
      createdAt: `${day}T16:00:00`,
      createdByName,
    });
    await Promise.all([
      // Three entered at the table, and one the day after — still its sign-up
      // inside the grace window (#2170).
      db.doc('contacts/e2e-rush-1').set(signUp('e2e-rush-1', 'Rush Nora', RUSH_DAY, 'Kevin')),
      db.doc('contacts/e2e-rush-2').set(signUp('e2e-rush-2', 'Rush Omar', RUSH_DAY, 'Tony')),
      db.doc('contacts/e2e-rush-3').set(signUp('e2e-rush-3', 'Rush Pia', RUSH_DAY, 'Kevin')),
      db.doc('contacts/e2e-rush-4').set(signUp('e2e-rush-4', 'Rush Sid', NEXT_DAY, 'Kevin')),
      db.doc('events/e2e-rush-table').set({
        name: 'Club Rush',
        date: RUSH_DAY,
        order: 0,
        createdAt: `${RUSH_DAY}T12:00:00`,
        attendance: { present: [], absent: [] },
      }),
      db.doc('events/e2e-rush-study').set({
        name: 'Bible Study',
        date: LATER,
        order: 0,
        createdAt: `${LATER}T12:00:00`,
        attendance: { present: ['e2e-rush-1'], absent: [] },
      }),
      ...[
        ['e2e-rush-1', 'e2e-rush-i1'],
        ['e2e-rush-2', 'e2e-rush-i2'],
      ].map(([contactId, id]) =>
        db.doc(`contacts/${contactId}/interactions/${id}`).set({
          dateTime: `${LATER}T10:00:00`,
          type: 'call',
          userId: 'e2e-seed',
        }),
      ),
    ]);
  }

  test('a seeded Club Rush table shows its sign-ups, follow-through and who helped (#2144)', async ({ page }) => {
    await seedClubRush();
    await signInAs(page, 'fulltimer');
    await page.clock.setFixedTime(PINNED_TODAY);
    await page.goto('/semester-review');
    await waitForShell(page);
    await expect(page.getByRole('heading', { name: 'This semester in numbers' })).toBeVisible({ timeout: 15_000 });

    await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /^Campus/ }).click();
    const facts = page.getByTestId('semester-facts-campus');
    const rush = facts.getByTestId('semester-club-rush');
    // Four signed up at the table, two were called again, one came to the study.
    await expect(rush).toContainText(/4\s*signed up/, { timeout: 15_000 });
    await expect(rush).toContainText(/2\s*contacted again/);
    await expect(rush).toContainText(/1\s*came to an event/);
    await expect(rush).toContainText('table: Kevin, Tony');
    // One table, with the day-after sign-up still counted as its own.
    await expect(rush.getByRole('listitem')).toHaveCount(1);
    // The one-off table is the report's subject, not a regular campus event.
    await expect(facts).not.toContainText('Club Rush: held');
    await expect(page.locator('body')).not.toContainText('Missing or insufficient permissions');
  });
});

/**
 * #2145: the Trainees section. Each pair's people this term, by step, from the
 * same founding-set derivation People → Trainees by step reads; the To ask
 * counts per pair from shared signals; and the weekly checks moved out of
 * Coordination. A stage cell opens exactly its people. A Trainee may not open
 * the review at all (negative).
 */
test.describe('Full-timer journey — semester review Trainees (#2145)', () => {
  const TERM = (() => {
    const now = new Date();
    const month = now.getUTCMonth() + 1;
    const year = now.getUTCFullYear();
    return month >= 8 ? { season: 'Fall', year } : { season: 'Spring', year };
  })();
  const WINDOW =
    TERM.season === 'Fall'
      ? { start: `${TERM.year}-08-01`, end: `${TERM.year}-12-31` }
      : { start: `${TERM.year}-01-01`, end: `${TERM.year}-05-31` };
  const TAG = `${TERM.season} ${TERM.year}`;
  const at = (days: number) =>
    new Date(Date.parse(`${WINDOW.start}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  const FOUNDED = at(12);
  const CONTACT = at(14);

  async function seedTraineePair() {
    if (getApps().length === 0) initializeApp({ projectId: 'sac-campus-hub' });
    const auth = getAuth();
    const trainee = await auth.getUserByEmail(DEFAULT_CREDENTIALS.trainee.email);
    const trainee2 = await auth.getUserByEmail(DEFAULT_CREDENTIALS.trainee2.email);
    const db = adminFS();
    const person = (name: string) => ({
      name,
      stage: 'Regular',
      tags: [TAG],
      isStudent: true,
      location: '',
      email: '',
      phone: '',
      lastSeen: '',
      initials: '',
      carers: [],
      createdAt: `${FOUNDED}T09:00:00`,
      founders: [trainee.uid, trainee2.uid],
      createdBy: trainee.uid,
      createdByName: DEFAULT_CREDENTIALS.trainee.label,
    });
    await Promise.all([
      db.doc('settings/partners').set({
        pairings: [{ id: 'e2e-trainee-pair', members: [trainee.uid, trainee2.uid], startDate: WINDOW.start }],
      }),
      db.doc('contacts/e2e-pair-1').set(person('Pair Nora')),
      db.doc('contacts/e2e-pair-2').set(person('Pair Omar')),
      db.doc('contacts/e2e-pair-1/interactions/e2e-pair-i1').set({
        dateTime: `${CONTACT}T10:00:00`,
        type: 'call',
        userId: trainee.uid,
        userName: DEFAULT_CREDENTIALS.trainee.label,
      }),
    ]);
  }

  test('a seeded pair shows its people by step, a cell opens them, and a Trainee cannot open the review (#2145)', async ({
    page,
  }) => {
    await seedTraineePair();
    await signInAs(page, 'fulltimer');
    await page.goto('/semester-review');
    await waitForShell(page);
    await expect(page.getByRole('heading', { name: 'This semester in numbers' })).toBeVisible({ timeout: 15_000 });

    await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /^Trainees/ }).click();
    const facts = page.getByTestId('semester-facts-trainees');
    const pair = facts
      .getByTestId('semester-trainee-pair')
      .filter({ hasText: `${DEFAULT_CREDENTIALS.trainee.label} & ${DEFAULT_CREDENTIALS.trainee2.label}` });
    await expect(pair).toBeVisible({ timeout: 15_000 });
    await expect(pair).toContainText('people added');

    // A stage cell opens exactly its people.
    await pair.getByRole('button', { name: /at Regular$/ }).click();
    const detail = page.getByTestId('semester-detail');
    await expect(detail).toContainText('Pair Nora');
    await expect(detail).toContainText('Pair Omar');

    // The weekly checks moved out of Coordination onto the Trainees facts.
    const weekly = facts.getByTestId('semester-trainee-weekly');
    await expect(weekly).toContainText(/\d+\s*contacts logged/);
    await expect(weekly).toContainText(/\d+\s*new people added/);
    await expect(weekly).toContainText(/\d+\s*added, never followed up/);
    await expect(page.locator('body')).not.toContainText('Missing or insufficient permissions');

    // Negative: the review is Full-timers only.
    await signInAs(page, 'trainee');
    await page.goto('/semester-review');
    await waitForShell(page);
    await expect(page.getByTestId('semester-review-overlay')).toHaveCount(0);
    expect(new URL(page.url()).pathname).not.toBe('/semester-review');
  });
});

/**
 * #2146: the review's YP pane sits straight after College students and groups
 * the young people by grade from their `year`. A high-school senior is a young
 * person, not a campus student, so they must leave the students list.
 */
test.describe('Full-timer journey — semester review YP (#2146)', () => {
  const TERM = (() => {
    const now = new Date();
    const month = now.getUTCMonth() + 1;
    const year = now.getUTCFullYear();
    return month >= 8 ? { season: 'Fall', year } : { season: 'Spring', year };
  })();
  const TAG = `${TERM.season} ${TERM.year}`;

  async function seedYoungPeople() {
    if (getApps().length === 0) initializeApp({ projectId: 'sac-campus-hub' });
    const auth = getAuth();
    const fulltimer = await auth.getUserByEmail(DEFAULT_CREDENTIALS.fulltimer.email);
    const db = adminFS();
    const person = (name: string, year: string) => ({
      name,
      stage: 'Regular',
      tags: [TAG],
      isStudent: true,
      year,
      location: '',
      email: '',
      phone: '',
      lastSeen: '',
      initials: '',
      carers: [fulltimer.uid],
    });
    await Promise.all([
      db.doc('contacts/e2e-yp-senior').set(person('Yp Senior', 'High school senior')),
      db.doc('contacts/e2e-yp-college').set(person('Yp College', 'Sophomore')),
    ]);
  }

  test('a seeded high-school senior is under YP, not College students (#2146)', async ({ page }) => {
    await seedYoungPeople();
    await signInAs(page, 'fulltimer');
    await page.goto('/semester-review');
    await waitForShell(page);
    await expect(page.getByRole('heading', { name: 'This semester in numbers' })).toBeVisible({ timeout: 15_000 });

    // YP is the rail's item straight after Students.
    const rail = page.getByRole('navigation', { name: 'Sections' });
    const names = await rail.getByRole('button').allTextContents();
    expect(names.findIndex((name) => name.startsWith('Students')) + 1).toBe(
      names.findIndex((name) => name.startsWith('YP')),
    );

    await rail.getByRole('button', { name: /^YP/ }).click();
    const yp = page.getByTestId('semester-pane-yp');
    await expect(yp.getByRole('heading', { name: 'Seniors' })).toBeVisible({ timeout: 15_000 });
    await expect(yp.getByText('Yp Senior')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Missing or insufficient permissions');

    // Negative: the high schooler left the College students list, and the
    // college-year student of ours is still on it.
    await rail.getByRole('button', { name: /^Students/ }).click();
    const students = page.getByTestId('semester-pane-students');
    await expect(students.getByText('Yp College')).toBeVisible({ timeout: 15_000 });
    await expect(students.getByText('Yp Senior')).toHaveCount(0);
  });
});

/**
 * #2149: the review's Community saints section reads this term's visits and
 * prayers from the log the Visits page reads. A visit to a local saint shows
 * with who went; a local saint with no visit shows as not visited; a prayer
 * burden and its answer show. A student visited this term is not a community
 * saint and never appears (negative).
 */
test.describe('Full-timer journey — semester review Community saints (#2149)', () => {
  const TERM = (() => {
    const now = new Date();
    const month = now.getUTCMonth() + 1;
    const year = now.getUTCFullYear();
    return month >= 8 ? { season: 'Fall', year } : { season: 'Spring', year };
  })();
  const WINDOW =
    TERM.season === 'Fall'
      ? { start: `${TERM.year}-08-01`, end: `${TERM.year}-12-31` }
      : { start: `${TERM.year}-01-01`, end: `${TERM.year}-05-31` };
  const TAG = `${TERM.season} ${TERM.year}`;
  const at = (days: number) =>
    new Date(Date.parse(`${WINDOW.start}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  const VISIT = at(30);
  const ANSWERED = at(40);
  // See the insight chips describe: the review's "today" must be past the
  // seeds, or it counts nothing on a term's first days.
  const PINNED_TODAY = new Date(Date.parse(`${WINDOW.start}T00:00:00Z`) + 120 * 86400000);

  async function seedCommunitySaints() {
    if (getApps().length === 0) initializeApp({ projectId: 'sac-campus-hub' });
    const auth = getAuth();
    const fulltimer = await auth.getUserByEmail(DEFAULT_CREDENTIALS.fulltimer.email);
    const db = adminFS();
    const person = (name: string, extra: Record<string, unknown> = {}) => ({
      name,
      stage: 'Regular',
      tags: [TAG],
      isStudent: false,
      inChurchLife: true,
      location: '',
      email: '',
      phone: '',
      lastSeen: '',
      initials: '',
      carers: [fulltimer.uid],
      ...extra,
    });
    const visit = (contactId: string, id: string) => ({
      dateTime: `${VISIT}T10:00:00`,
      type: 'visit',
      userId: fulltimer.uid,
      userName: DEFAULT_CREDENTIALS.fulltimer.label,
      content: 'Visited their home',
      createdAt: `${VISIT}T10:00:00`,
      id,
    });
    await Promise.all([
      db.doc('contacts/e2e-comm-ruth').set(person('Comm Ruth')),
      db.doc('contacts/e2e-comm-eden').set(person('Comm Eden')),
      // A student in the church life: not a local saint.
      db.doc('contacts/e2e-comm-stu').set(person('Comm Stu', { isStudent: true })),
      db
        .doc('contacts/e2e-comm-ruth/interactions/e2e-comm-v1')
        .set(visit('e2e-comm-ruth', 'e2e-comm-v1')),
      db
        .doc('contacts/e2e-comm-stu/interactions/e2e-comm-v2')
        .set(visit('e2e-comm-stu', 'e2e-comm-v2')),
      db.doc('prayers/e2e-comm-p1').set({
        contactId: 'e2e-comm-ruth',
        date: VISIT,
        burden: 'Recover from surgery',
        status: 'answered',
        answeredAt: `${ANSWERED}T09:00:00.000Z`,
        answer: 'Healed',
        updatedAt: VISIT,
      }),
    ]);
  }

  test('a seeded visit, the saints not visited and a prayer show in Community saints (#2149)', async ({ page }) => {
    await seedCommunitySaints();
    await signInAs(page, 'fulltimer');
    await page.clock.setFixedTime(PINNED_TODAY);
    await page.goto('/semester-review');
    await waitForShell(page);
    await expect(page.getByRole('heading', { name: 'This semester in numbers' })).toBeVisible({ timeout: 15_000 });

    await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /^Community saints/ }).click();
    const facts = page.getByTestId('semester-facts-community');
    await expect(facts.getByRole('button', { name: '1 visits to 1 saints this semester' })).toBeVisible({
      timeout: 15_000,
    });
    await expect(facts.getByText(`by ${DEFAULT_CREDENTIALS.fulltimer.label}`)).toBeVisible();
    await expect(facts.getByRole('button', { name: '1 saints not visited this semester' })).toBeVisible();
    await expect(facts.getByText('Recover from surgery')).toBeVisible();
    await expect(facts.getByText('Healed')).toBeVisible();

    // The saints not visited open as their own list, without the one visited.
    await facts.getByRole('button', { name: '1 saints not visited this semester' }).click();
    const detail = page.getByTestId('semester-detail');
    await expect(detail).toContainText('Comm Eden');
    await expect(detail).not.toContainText('Comm Ruth');

    // Negative: the visited student is no community saint, so the section
    // never names them.
    await expect(facts.getByText('Comm Stu')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('Missing or insufficient permissions');
  });
});

/**
 * #2176: meeting mode reads the section, it does not edit it. Present shows the
 * notes as Markdown in the meeting's larger type, with no notes editor, no pin
 * controls and nothing to tick done.
 */
test.describe('Full-timer journey — semester review Present mode (#2176)', () => {
  const TERM = (() => {
    const now = new Date();
    const month = now.getUTCMonth() + 1;
    const year = now.getUTCFullYear();
    return month >= 8 ? `fall-${year}` : `spring-${year}`;
  })();
  const NOTE = 'The team **grew** this term.';

  async function seedPresentNotes() {
    if (getApps().length === 0) initializeApp({ projectId: 'sac-campus-hub' });
    await adminFS().doc(`semester_reviews/${TERM}/sections/campus`).set({
      notes: NOTE,
      pins: [],
      updatedAt: new Date().toISOString(),
      updatedBy: 'e2e-seed',
    });
  }

  test('Present reads the notes as Markdown, with no editor or pin controls (#2176)', async ({ page }) => {
    await seedPresentNotes();
    await signInAs(page, 'fulltimer');
    await page.goto('/semester-review');
    await waitForShell(page);
    await expect(page.getByRole('heading', { name: 'This semester in numbers' })).toBeVisible({ timeout: 15_000 });

    // The page itself edits Campus: the notes box and its insight pins are there.
    await page.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: /^Campus/ }).click();
    await expect(page.getByTestId('semester-editor-campus')).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'Present', exact: true }).click();
    const present = page.getByTestId('semester-present');
    await expect(present).toBeVisible();

    // The note is rendered Markdown on the wall; nothing there takes a keystroke.
    const notes = present.getByTestId('semester-notes-campus');
    await expect(notes).toContainText('grew this term');
    await expect(notes.locator('strong')).toHaveText('grew');
    await expect(present.getByTestId('semester-editor-campus')).toHaveCount(0);
    await expect(present.getByRole('button', { name: /^Pin to notes/ })).toHaveCount(0);
    await expect(present.getByRole('button', { name: /^Unpin/ })).toHaveCount(0);

    // The meeting still steps, and the next section is read the same way.
    await present.getByRole('button', { name: 'Next' }).click();
    await expect(present.getByRole('heading', { name: 'Trainees' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Missing or insufficient permissions');
  });
});

/**
 * Meeting notes sit in the review's own rail ("Meeting notes" group), one pane
 * per meeting of the term. A Full-timer adds one from the rail, types in the
 * same rich-text editor the team sections use, and the notes are still there
 * after a reload. A meeting held in another term is not in this term's rail.
 */
test.describe('Full-timer journey — semester review meeting notes', () => {
  const TITLE = `E2E Team Review ${Date.now()}`;
  const OTHER_TERM_TITLE = 'E2E Meeting From Long Ago';
  const NOTES = 'Decided to keep Tuesday meetings';

  async function seedOtherTermMeeting() {
    if (getApps().length === 0) initializeApp({ projectId: 'sac-campus-hub' });
    await adminFS().doc('semester_reviews/fall-2019/meetings/e2e-old').set({
      title: OTHER_TERM_TITLE,
      date: '2019-12-01',
      notes: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      updatedBy: 'e2e-seed',
    });
  }

  test('adds meeting notes from the rail, types in them, and finds them after a reload', async ({ page }) => {
    await seedOtherTermMeeting();
    await signInAs(page, 'fulltimer');
    await page.goto('/semester-review');
    await waitForShell(page);
    await expect(page.getByRole('heading', { name: 'This semester in numbers' })).toBeVisible({ timeout: 15_000 });

    const rail = page.getByRole('navigation', { name: 'Sections' });
    await rail.getByRole('button', { name: 'Add meeting notes' }).click();
    await rail.getByLabel('Title').fill(TITLE);
    await rail.getByRole('button', { name: 'Add', exact: true }).click();

    // The new meeting opens in its own pane, with the editor to type in.
    await expect(page.getByRole('heading', { name: TITLE })).toBeVisible({ timeout: 15_000 });
    const editor = page.locator('[data-testid^="semester-meeting-editor-"] .ProseMirror');
    await editor.click();
    await page.keyboard.type(NOTES);
    await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible({ timeout: 15_000 });

    await page.reload();
    await waitForShell(page);
    await expect(page.getByRole('heading', { name: 'This semester in numbers' })).toBeVisible({ timeout: 15_000 });
    await rail.getByRole('button', { name: new RegExp(`^${TITLE}`) }).click();
    await expect(page.locator('[data-testid^="semester-meeting-editor-"] .ProseMirror')).toContainText(NOTES, {
      timeout: 15_000,
    });

    // Negative: another term's meeting is not in this term's rail.
    await expect(rail.getByRole('button', { name: new RegExp(`^${OTHER_TERM_TITLE}`) })).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText('Missing or insufficient permissions');
  });
});
