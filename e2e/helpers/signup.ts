import { expect, type Page } from '@playwright/test';

/**
 * Pass the public sign-up's COPPA neutral age gate (#2320). The age screen is
 * the first step of /signup; the form only renders for 13+, so every public
 * intake journey starts here.
 */
export async function passAgeGate(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: 'First, how old are you?' })).toBeVisible({
    timeout: 15_000,
  });
  await page.getByLabel('Your age').fill('20');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Tell us about you.' })).toBeVisible({
    timeout: 15_000,
  });
}
