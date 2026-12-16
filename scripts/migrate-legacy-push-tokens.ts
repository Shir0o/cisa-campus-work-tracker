/**
 * One-time data step for retiring the legacy `users/{uid}.pushToken` field
 * and the token-bearing pushDevices document ids (#2264).
 *
 * For every user doc carrying `pushToken`, the token is moved to
 * `users/{uid}/pushDevices/{expoPushDeviceId(token)}` (its SHA-256 hash) and
 * the field is deleted. Any existing `pushDevices` doc whose id is not the
 * hash of its token is rewritten under the hashed id and the old doc deleted.
 * Idempotent.
 *
 * Usage (admin credential via gcloud ADC or a service-account key):
 *
 *   # Dry run - print what would change, do not write.
 *   npx tsx scripts/migrate-legacy-push-tokens.ts
 *
 *   # Apply the writes.
 *   npx tsx scripts/migrate-legacy-push-tokens.ts --commit
 */

import { initializeApp } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { readFileSync } from 'node:fs';
import { expoPushDeviceId } from '../packages/core/src/pushDeviceId';

const cfg = JSON.parse(readFileSync('firebase-applet-config.json', 'utf8'));
const projectId = process.env.FIREBASE_PROJECT_ID || cfg.projectId;
const databaseId =
  process.env.FIRESTORE_DATABASE_ID || cfg.firestoreDatabaseId || '(default)';

const app = initializeApp({ projectId });
const db = getFirestore(app, databaseId);
const usersRef = db.collection('users');
const commit = process.argv.includes('--commit');

console.log('Target: projects/' + projectId + '/databases/' + databaseId);

async function main() {
  const snap = await usersRef.get();
  let legacyFields = 0;
  let legacyDeviceIds = 0;

  for (const userDoc of snap.docs) {
    const uid = userDoc.id;
    const token = userDoc.get('pushToken');
    if (token !== undefined) {
      legacyFields += 1;
      if (typeof token === 'string' && token) {
        console.log(`  user ${uid}: migrate pushToken -> pushDevices/${expoPushDeviceId(token)}`);
        if (commit) {
          const userRef = usersRef.doc(uid);
          await userRef
            .collection('pushDevices')
            .doc(expoPushDeviceId(token))
            .set({ kind: 'expo', token, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
          await userRef.update({ pushToken: FieldValue.delete() });
        }
      } else {
        console.log(`  user ${uid}: delete empty pushToken`);
        if (commit) {
          await usersRef.doc(uid).update({ pushToken: FieldValue.delete() });
        }
      }
    }

    const devices = await usersRef.doc(uid).collection('pushDevices').get();
    for (const deviceDoc of devices.docs) {
      const data = deviceDoc.data();
      if (data.kind !== 'expo' || typeof data.token !== 'string' || !data.token) continue;
      const expectedId = expoPushDeviceId(data.token);
      if (deviceDoc.id === expectedId) continue;
      legacyDeviceIds += 1;
      console.log(`  user ${uid}: move pushDevices/${deviceDoc.id} -> ${expectedId}`);
      if (commit) {
        const ref = usersRef.doc(uid).collection('pushDevices');
        await ref.doc(expectedId).set(
          { ...data, updatedAt: FieldValue.serverTimestamp() },
          { merge: true },
        );
        await ref.doc(deviceDoc.id).delete();
      }
    }
  }

  console.log(
    `Scanned ${snap.size} users; ${legacyFields} legacy pushToken fields, ${legacyDeviceIds} unhashed device ids.`,
  );
  if (!commit) {
    console.log('Dry run. Re-run with --commit to apply.');
    return;
  }
  console.log(`Updated ${legacyFields} users and ${legacyDeviceIds} device ids.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
