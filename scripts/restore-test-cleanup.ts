/**
 * Put back something the Nightly test clean-up removed (ADR 0056).
 *
 * The job keeps a copy of each document it deletes in `testCleanup` for 30
 * days. This lists those copies, or writes one (or a whole night) back to where
 * it was. A document that exists again is never overwritten, and a restored one
 * is left alone by later runs.
 *
 * Usage (admin credential via gcloud ADC or a service-account key):
 *
 *   # List what can be put back.
 *   npx tsx scripts/restore-test-cleanup.ts
 *
 *   # Put back one document, or everything removed on one day (UTC).
 *   npx tsx scripts/restore-test-cleanup.ts --path contacts/abc --commit
 *   npx tsx scripts/restore-test-cleanup.ts --day 2027-01-04 --commit
 */

import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { readFileSync } from 'node:fs';

const cfg = JSON.parse(readFileSync('firebase-applet-config.json', 'utf8'));
const projectId = process.env.FIREBASE_PROJECT_ID || cfg.projectId;
const databaseId = process.env.FIRESTORE_DATABASE_ID || cfg.firestoreDatabaseId || '(default)';
const db = getFirestore(initializeApp({ projectId }), databaseId);

const argAfter = (flag: string) => {
  const at = process.argv.indexOf(flag);
  return at === -1 ? undefined : process.argv[at + 1];
};
const path = argAfter('--path');
const day = argAfter('--day');
const commit = process.argv.includes('--commit');

console.log('Target: projects/' + projectId + '/databases/' + databaseId);

async function main() {
  const copies = (await db.collection('testCleanup').get()).docs.filter((d) => d.get('restoredAt') == null);
  const chosen = copies.filter(
    (d) => (!path || d.get('path') === path) && (!day || String(d.get('removedAt')).startsWith(day)),
  );
  for (const d of chosen) console.log(`  ${d.get('removedAt')}  ${d.get('path')}`);
  console.log(`${chosen.length} of ${copies.length} copies.`);

  if (!commit || (!path && !day)) {
    console.log('Nothing written. Pass --path or --day together with --commit to put them back.');
    return;
  }
  for (const d of chosen) {
    const ref = db.doc(d.get('path'));
    const restored = await db.runTransaction(async (tx) => {
      if ((await tx.get(ref)).exists) return false;
      tx.set(ref, d.get('data'));
      tx.update(d.ref, { restoredAt: new Date().toISOString() });
      return true;
    });
    console.log(`${restored ? 'Put back' : 'Already there, left alone:'} ${ref.path}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
