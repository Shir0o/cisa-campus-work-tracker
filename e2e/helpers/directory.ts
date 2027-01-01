import { expect, type Page } from '@playwright/test';

/**
 * Open a person from the People (Directory) list through the card's accessible
 * overlay button. Cards paint from the contacts snapshot before the async
 * touches land, and a touch adds a note row to the card, so the list keeps
 * reflowing after the name first appears. A pointer click on the name can then
 * land on a different card (or the gap) when the row above shifts (#2350).
 * Keyboard activation targets the queried person whatever the layout.
 */
export async function openDirectoryPerson(page: Page, name: string) {
  await page
    .getByRole('main')
    .getByRole('button', { name: `Open ${name}'s page`, exact: true })
    .first()
    .press('Enter');
  await expect(page).toHaveURL(/\/people\//);
}
