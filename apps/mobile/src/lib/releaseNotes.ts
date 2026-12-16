// Release notes shown once in the "What's new" sheet after an update.
// Key = app version (as in apps/mobile/package.json, bumped by release-please).
// Add an entry for each user-facing release; versions without one show nothing.
// title / items are i18n keys in src/locales/en.json (mobile.whatsNew.*).
import type { ReleaseNotes } from './whatsNew';

export const RELEASE_NOTES: ReleaseNotes = {
  '1.19.0': {
    title: 'mobile.whatsNew.v1_19_0.title',
    items: [
      'mobile.whatsNew.v1_19_0.quick_add',
      'mobile.whatsNew.v1_19_0.on_you',
      'mobile.whatsNew.v1_19_0.around_team',
      'mobile.whatsNew.v1_19_0.not_reached',
      'mobile.whatsNew.v1_19_0.today',
      'mobile.whatsNew.v1_19_0.prayer',
      'mobile.whatsNew.v1_19_0.how_to_add',
    ],
  },
};
