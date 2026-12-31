// Firestore trigger: a new `notifications` doc (a bell entry) is pushed to
// every device its recipient registered under users/{uid}/pushDevices. Runs
// once per database the app writes to, so QA exercises the same path as prod.
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import {
  FieldValue,
  getFirestore,
  type Firestore,
  type DocumentData,
  type Transaction,
  type QueryDocumentSnapshot,
} from "firebase-admin/firestore";
import { onDocumentCreated, onDocumentWritten } from "firebase-functions/v2/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { defineSecret } from "firebase-functions/params";
import webpush from "web-push";
import {
  dispatchNotification,
  type BellNotification,
  type DispatchDeps,
  type PushDevice,
  type RegisteredDevice,
} from "./dispatch";
import { expoSender, expoReceiptFetcher, webPushSender } from "./transports";
import { processExpoReceipts, type PendingReceipt } from "./receipts";
import {
  firestoreReminderDeps,
  firestoreWeeklyDeps,
  runAskReminders,
  runWeeklyReminders,
} from "./reminders";
import { firestoreCleanupDeps, runTestCleanup } from "./testCleanup";
import { attendanceChangedIds, firestoreStageDeps, runStageAuto } from "./stageAuto";
import { mergeRoleClaim, roleClaimFor } from "../../packages/core/src/roleClaim";
import { expoPushDeviceId } from "../../packages/core/src/pushDeviceId";

initializeApp();

const EXPO_ACCESS_TOKEN = defineSecret("EXPO_ACCESS_TOKEN");
const VAPID_PRIVATE_KEY = defineSecret("VAPID_PRIVATE_KEY");
// Public half of the Web Push (VAPID) pair — must match WEB_PUSH_PUBLIC_KEY in
// src/lib/webPush.ts; rotating one without the other breaks browser push. The
// private half is the VAPID_PRIVATE_KEY secret.
const VAPID_PUBLIC_KEY =
  "BESowlSRnYT2GRypWx6vPeMIyX0VaHY-UsgEDbwtBX_oN30MVpw1uXDrunyXnOdHmlh4PDnl5Mq-4iSrBV3E9IM";
const VAPID_SUBJECT = "https://cisa-campus-work-tracker.pages.dev";

/** Legacy single-token field native builds before per-device registration
 *  wrote; still read so those installs keep buzzing until they update. */
const LEGACY_DEVICE_ID = "legacy-pushToken";

function isPushDevice(d: DocumentData): d is PushDevice {
  if (d.kind === "expo") return typeof d.token === "string";
  if (d.kind === "web") return typeof d.endpoint === "string" && typeof d.keys?.p256dh === "string" && typeof d.keys?.auth === "string";
  return false;
}

/** Delete a device the push service reports gone. The legacy single-token
 *  field is cleared the same way, so old installs are pruned too. Shared by
 *  dispatch and the receipt check. */
async function removeDevice(db: Firestore, uid: string, deviceId: string): Promise<void> {
  if (deviceId === LEGACY_DEVICE_ID) {
    await db.collection("users").doc(uid).update({ pushToken: FieldValue.delete() });
  } else {
    await db.collection("users").doc(uid).collection("pushDevices").doc(deviceId).delete();
  }
}

function firestoreDeps(db: Firestore): Omit<DispatchDeps, "send"> {
  return {
    async fullTimerIds() {
      const snap = await db.collection("users").where("role", "==", "admin").get();
      return snap.docs.map((d: QueryDocumentSnapshot) => d.id);
    },
    async devicesOf(uid) {
      const [userSnap, devicesSnap] = await Promise.all([
        db.collection("users").doc(uid).get(),
        db.collection("users").doc(uid).collection("pushDevices").get(),
      ]);
      const devices: RegisteredDevice[] = [];
      for (const d of devicesSnap.docs) {
        const data = d.data();
        if (isPushDevice(data)) devices.push({ id: d.id, device: data });
      }
      const legacy = userSnap.data()?.pushToken;
      if (typeof legacy === "string" && legacy && !devices.some((d) => d.device.kind === "expo" && d.device.token === legacy)) {
        devices.push({ id: LEGACY_DEVICE_ID, device: { kind: "expo", token: legacy } });
      }
      return devices;
    },
    async claimCoalesce(uid, key, windowMs) {
      // A transaction, because two bell entries for one contact are often
      // written in the same instant (a stakeholder fan-out) and both would
      // otherwise read "not yet pushed".
      const ref = db.collection("pushThrottle").doc(uid);
      return db.runTransaction(async (tx: Transaction) => {
        const last = (await tx.get(ref)).data()?.[key];
        const lastMs = typeof last === "string" ? Date.parse(last) : NaN;
        if (!Number.isNaN(lastMs) && Date.now() - lastMs < windowMs) return false;
        tx.set(ref, { [key]: new Date().toISOString() }, { merge: true });
        return true;
      });
    },
    async recordTicket(uid, deviceId, ticketId) {
      await db.collection("pushTickets").add({
        uid,
        deviceId,
        ticketId,
        createdAt: FieldValue.serverTimestamp(),
      });
    },
    removeDevice: (uid, deviceId) => removeDevice(db, uid, deviceId),
  };
}

function liveSender(): DispatchDeps["send"] {
  const expo = expoSender(fetch, EXPO_ACCESS_TOKEN.value() || undefined);
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY.value());
  const web = webPushSender(webpush);
  return (_uid, device, payload) => (device.kind === "expo" ? expo(device.token, payload) : web(device, payload));
}

/** Under the emulator nothing leaves the machine: each push is recorded in
 *  `pushSink` instead, which is what the e2e suite asserts against. */
function sinkSender(db: Firestore): DispatchDeps["send"] {
  return async (uid, device, payload) => {
    await db.collection("pushSink").add({
      uid,
      kind: device.kind,
      address: device.kind === "expo" ? device.token : device.endpoint,
      ...payload,
      at: FieldValue.serverTimestamp(),
    });
    // No Expo ticket under the emulator: nothing to receipt-check.
    return { status: "ok" };
  };
}

/** Live deps for the receipt check over Firestore: the recorded tickets, an
 *  Expo receipt fetch, and the same device removal dispatch uses. */
function firestoreReceiptDeps(db: Firestore) {
  const fetchReceipts = expoReceiptFetcher(fetch, EXPO_ACCESS_TOKEN.value() || undefined);
  return {
    async pendingTickets(): Promise<PendingReceipt[]> {
      const snap = await db.collection("pushTickets").orderBy("createdAt").limit(1000).get();
      return snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          uid: data.uid,
          deviceId: data.deviceId,
          ticketId: data.ticketId,
          createdAt: data.createdAt?.toMillis?.() ?? 0,
        };
      });
    },
    fetchReceipts,
    removeDevice: (uid: string, deviceId: string) => removeDevice(db, uid, deviceId),
    async deleteTicket(id: string) {
      await db.collection("pushTickets").doc(id).delete();
    },
  };
}

function triggerFor(database: string) {
  return onDocumentCreated(
    {
      document: "notifications/{notificationId}",
      database,
      region: "us-east1",
      secrets: [EXPO_ACCESS_TOKEN, VAPID_PRIVATE_KEY],
    },
    async (event) => {
      const data = event.data?.data();
      if (!data || typeof data.userId !== "string" || typeof data.title !== "string") return;
      const db = getFirestore(database);
      const deps: DispatchDeps = {
        ...firestoreDeps(db),
        send: process.env.FUNCTIONS_EMULATOR === "true" ? sinkSender(db) : liveSender(),
      };
      const notification: BellNotification = {
        id: event.params.notificationId,
        userId: data.userId,
        title: data.title,
        message: data.message,
        link: data.link,
        targetId: data.targetId,
        coalesceKey: data.coalesceKey,
      };
      const result = await dispatchNotification(notification, deps);
      console.log(`notification ${notification.id} pushed`, result);
    },
  );
}

export const pushBellProd = triggerFor("prod");
export const pushBellQa = triggerFor("qa-db");
// The web app talks to the emulator's (default) database (src/lib/firebase.ts).
// The live project has no (default) database, so this exists only there.
export const pushBellEmulator = process.env.FUNCTIONS_EMULATOR === "true" ? triggerFor("(default)") : undefined;

/** Every 15 minutes, read the Expo receipts for pushes sent earlier so a
 *  refused delivery is logged and a dead device is deleted (#1439). */
function scheduledReceiptsFor(database: string) {
  return onSchedule(
    {
      schedule: "*/15 * * * *",
      timeZone: "America/Los_Angeles",
      region: "us-east1",
      secrets: [EXPO_ACCESS_TOKEN],
      timeoutSeconds: 300,
    },
    async () => {
      const db = getFirestore(database);
      const result = await processExpoReceipts(firestoreReceiptDeps(db));
      console.log(`[ScheduledReceipts] ${database} run complete:`, result);
    },
  );
}

export const scheduledReceiptsProd = scheduledReceiptsFor("prod");
export const scheduledReceiptsQa = scheduledReceiptsFor("qa-db");

/** Once a day on campus time, tell each asker whose Follow-up ask or @mention
 *  has gone unanswered three calendar days. The rule lives in @cisa/core. */
function scheduledRemindersFor(database: string) {
  return onSchedule(
    {
      schedule: "0 8 * * *",
      timeZone: "America/Los_Angeles",
      region: "us-east1",
    },
    async () => {
      const db = getFirestore(database);
      const result = await runAskReminders(firestoreReminderDeps(db));
      console.log(`[ScheduledReminders] ${database} run complete:`, result);
    },
  );
}

export const scheduledRemindersProd = scheduledRemindersFor("prod");
export const scheduledRemindersQa = scheduledRemindersFor("qa-db");

/** Hourly on campus time, so the stored schedule's days and hours decide when
 *  each weekly reminder fires (#1301). The rule reads the clock and the counts;
 *  this only writes what it returns. */
function scheduledWeeklyRemindersFor(database: string) {
  return onSchedule(
    {
      schedule: "0 * * * *",
      timeZone: "America/Los_Angeles",
      region: "us-east1",
      timeoutSeconds: 300,
    },
    async () => {
      const db = getFirestore(database);
      const result = await runWeeklyReminders(firestoreWeeklyDeps(db));
      console.log(`[ScheduledWeeklyReminders] ${database} run complete:`, result);
    },
  );
}

export const scheduledWeeklyRemindersProd = scheduledWeeklyRemindersFor("prod");
export const scheduledWeeklyRemindersQa = scheduledWeeklyRemindersFor("qa-db");

/** Every night on campus time, clear what test accounts left behind (ADR 0056).
 *  Prod only: the QA database is there to be filled with test data. */
export const scheduledTestCleanupProd = onSchedule(
  {
    schedule: "30 3 * * *",
    timeZone: "America/Los_Angeles",
    region: "us-east1",
    timeoutSeconds: 300,
  },
  async () => {
    const result = await runTestCleanup(firestoreCleanupDeps(getFirestore("prod")));
    console.log("[TestCleanup] prod run complete:", result);
  },
);

// Stage auto-move (Dec 2026): a person moves forward through First Contact,
// Second Contact, Regular and Bible Study (2+) on their own, and gets a Group
// or Church meeting suggestion from their notes. The rule lives in @cisa/core;
// these triggers only decide whose step to recompute.
async function recomputeStages(database: string, ids: string[]): Promise<void> {
  const deps = firestoreStageDeps(getFirestore(database));
  for (const id of ids) {
    const result = await runStageAuto(id, deps);
    if (result.wrote) console.log(`[StageAuto] ${database} contact ${id}`, result);
  }
}

/** An interaction logged, edited or removed. */
function stageOnInteractionFor(database: string) {
  return onDocumentWritten(
    { document: "contacts/{contactId}/interactions/{interactionId}", database, region: "us-east1" },
    async (event) => recomputeStages(database, [event.params.contactId]),
  );
}

/** A gathering's attendance changed: recompute everyone marked or unmarked. */
function stageOnAttendanceFor(database: string) {
  return onDocumentWritten({ document: "events/{eventId}", database, region: "us-east1" }, async (event) => {
    const ids = attendanceChangedIds(event.data?.before?.data(), event.data?.after?.data());
    if (ids.length > 0) await recomputeStages(database, ids);
  });
}

/** A person added, or their notes changed. The automation itself never writes
 *  `notes`, so its own writes do not fire this again. */
function stageOnContactFor(database: string) {
  return onDocumentWritten({ document: "contacts/{contactId}", database, region: "us-east1" }, async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!after) return;
    if (before && before.notes === after.notes) return;
    await recomputeStages(database, [event.params.contactId]);
  });
}

export const stageOnInteractionProd = stageOnInteractionFor("prod");
export const stageOnInteractionQa = stageOnInteractionFor("qa-db");
export const stageOnAttendanceProd = stageOnAttendanceFor("prod");
export const stageOnAttendanceQa = stageOnAttendanceFor("qa-db");
export const stageOnContactProd = stageOnContactFor("prod");
export const stageOnContactQa = stageOnContactFor("qa-db");

/** The live Board and meeting editors are gated in RTDB rules on a `role`
 *  custom claim, because those rules cannot read Firestore. `AuthProvider`
 *  mints it on load (`POST /api/sync-claims`); this trigger is what makes a
 *  demotion authoritative — the claim lives on the Auth user, not the doc, so
 *  without it a demoted account's next token would still say `admin`.
 *
 *  Only a `role` change calls Auth: push-token, reminder-stamp and display-name
 *  writes are ignored. Prod only, because the claim is global to the project —
 *  minting it from the qa-db copy of a user would clobber their live role. */
async function syncRoleClaimFor(database: string, uid: string): Promise<void> {
  const adminAuth = getAuth();
  const user = await adminAuth.getUser(uid);
  const snap = await getFirestore(database).collection("users").doc(uid).get();
  const role = roleClaimFor({
    role: snap.data()?.role,
    approved: snap.data()?.approved,
    email: user.email,
    emailVerified: user.emailVerified,
  });
  const claims = mergeRoleClaim(user.customClaims, role);
  if (!claims) return;
  await adminAuth.setCustomUserClaims(uid, claims);
  console.log(`[RoleClaim] ${database} user ${uid} -> ${role ?? "none"}`);
}

function roleClaimOnUserFor(database: string) {
  return onDocumentWritten(
    { document: "users/{uid}", database, region: "us-east1" },
    async (event) => {
      const before = event.data?.before?.data();
      const after = event.data?.after?.data();
      if (!after) return;
      if (before && before.role === after.role && before.approved === after.approved) return;
      await syncRoleClaimFor(database, event.params.uid);
    },
  );
}

export const roleClaimOnUserProd = roleClaimOnUserFor("prod");
// The web app's emulator runs against the (default) database (src/lib/firebase.ts).
export const roleClaimOnUserEmulator =
  process.env.FUNCTIONS_EMULATOR === "true" ? roleClaimOnUserFor("(default)") : undefined;

/** Move the legacy single-token `users/{uid}.pushToken` into the per-device
 *  collection under a hashed id and delete the field, so an old install keeps
 *  buzzing while no user document carries a push credential. */
function pushTokenMigrationOnUserFor(database: string) {
  return onDocumentWritten(
    { document: "users/{uid}", database, region: "us-east1" },
    async (event) => {
      const after = event.data?.after?.data();
      if (!after || !("pushToken" in after)) return;
      const token = after.pushToken;
      const db = getFirestore(database);
      const userRef = db.collection("users").doc(event.params.uid);
      if (typeof token === "string" && token) {
        await userRef
          .collection("pushDevices")
          .doc(expoPushDeviceId(token))
          .set({ kind: "expo", token, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      }
      await userRef.update({ pushToken: FieldValue.delete() });
    },
  );
}

export const pushTokenMigrationOnUserProd = pushTokenMigrationOnUserFor("prod");
export const pushTokenMigrationOnUserQa = pushTokenMigrationOnUserFor("qa-db");
export const pushTokenMigrationOnUserEmulator =
  process.env.FUNCTIONS_EMULATOR === "true" ? pushTokenMigrationOnUserFor("(default)") : undefined;
