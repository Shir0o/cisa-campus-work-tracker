// Full-timer roster read, plus the full team-roster (users + invitations)
// reads/writes for Settings — shared Firestore logic behind an injected
// `db`. The Full-timer roster query (subscribeFullTimers) and
// src/views/Settings.tsx's "Your team" section (everything else below).
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Firestore,
} from "firebase/firestore";
import type { AppRole } from "../permissions";
import type { AppUser, Invitation } from "../types";

export interface FullTimerSummary {
  uid: string;
  name: string;
  email: string;
  photoURL?: string;
}

/** Live subscription to the approved Full-timers (admins), for Community's
 * "Reach out" roster. */
export function subscribeFullTimers(
  db: Firestore,
  cb: (fullTimers: FullTimerSummary[]) => void,
  onError?: (e: unknown) => void,
): () => void {
  return onSnapshot(
    query(collection(db, "users"), where("role", "==", "admin")),
    (snap) =>
      cb(
        snap.docs
          .map((d) => ({ uid: d.id, ...(d.data() as Record<string, unknown>) }))
          .filter((u) => (u as { approved?: boolean }).approved !== false)
          .map((u) => ({
            uid: u.uid,
            name: (u as { displayName?: string }).displayName || "A Full-timer",
            email: (u as { email?: string }).email || "",
            photoURL: (u as { photoURL?: string }).photoURL || undefined,
          })),
      ),
    (e) => (onError ? onError(e) : console.error("full-timers subscription error", e)),
  );
}

/** Email order for a roster: ascending, with a doc that has no email last.
 *  Firestore cannot read by a field a doc does not carry (`orderBy("email")`
 *  leaves such a doc out of the snapshot entirely), so both apps sort here. */
export function compareUsersByEmail(
  a: { email?: string | null },
  b: { email?: string | null },
): number {
  const left = (a.email || "").trim().toLowerCase();
  const right = (b.email || "").trim().toLowerCase();
  if (!left || !right) return left ? -1 : right ? 1 : 0;
  return left.localeCompare(right);
}

/** Live subscription to every user doc, for Settings' "Your team" roster and
 *  the audience an announcement is counted against. Read unordered and sorted
 *  here, not with `orderBy("email")`: Firestore leaves out a document that
 *  lacks the ordered field, and a user doc with no email would then vanish —
 *  counted as nobody while still receiving the announcement. */
export function subscribeUsers(
  db: Firestore,
  cb: (users: AppUser[]) => void,
  onError?: (e: unknown) => void,
): () => void {
  return onSnapshot(
    collection(db, "users"),
    (snap) =>
      cb(
        (snap.docs.map((d) => ({ uid: d.id, ...d.data() })) as AppUser[]).sort(
          compareUsersByEmail,
        ),
      ),
    (e) => (onError ? onError(e) : console.error("users subscription error", e)),
  );
}

/** Live subscription to pending invitations, for Settings' "Your team" roster. */
export function subscribeInvitations(
  db: Firestore,
  cb: (invitations: Invitation[]) => void,
  onError?: (e: unknown) => void,
): () => void {
  return onSnapshot(
    query(collection(db, "invitations"), orderBy("createdAt", "desc")),
    (snap) => cb(snap.docs.map((d) => d.data() as Invitation)),
    (e) => (onError ? onError(e) : console.error("invitations subscription error", e)),
  );
}

export async function toggleUserApproval(db: Firestore, uid: string, currentStatus: boolean): Promise<void> {
  await updateDoc(doc(db, "users", uid), { approved: !currentStatus, updatedAt: serverTimestamp() });
}

export async function changeUserRole(db: Firestore, uid: string, newRole: AppRole): Promise<void> {
  await updateDoc(doc(db, "users", uid), { role: newRole, updatedAt: serverTimestamp() });
}

/** A phone's device doc id under users/{uid}/pushDevices: the Expo token
 *  with the characters doc ids may not carry replaced, so re-registering the
 *  same phone overwrites rather than duplicates. */
export function expoPushDeviceId(token: string): string {
  return `expo-${token.replace(/[^A-Za-z0-9_-]/g, "_")}`.slice(0, 128);
}

/** Registers this phone to receive `uid`'s alerts — one doc per device, so
 *  signing in on a second phone adds it rather than taking over. The
 *  notification Cloud Function (firebase-functions/) pushes to every one. */
export async function registerPushDevice(
  db: Firestore,
  uid: string,
  token: string,
  platform: "ios" | "android",
): Promise<void> {
  await setDoc(doc(db, "users", uid, "pushDevices", expoPushDeviceId(token)), {
    kind: "expo",
    token,
    platform,
    updatedAt: serverTimestamp(),
  });
}

/** On sign-out: this phone stops receiving `uid`'s alerts. */
export async function unregisterPushDevice(db: Firestore, uid: string, token: string): Promise<void> {
  await deleteDoc(doc(db, "users", uid, "pushDevices", expoPushDeviceId(token)));
}

export interface SendInvitationInput {
  email: string;
  role: AppRole;
  invitedBy: string;
}

/** Pre-registers an email + role; `email` doubles as the `invitations` doc
 * id, matching web's `invitations/{emailLower}` path — callers should pass
 * an already-lowercased email. */
export async function sendInvitation(db: Firestore, input: SendInvitationInput): Promise<void> {
  await setDoc(doc(db, "invitations", input.email), {
    email: input.email,
    role: input.role,
    approved: true,
    invitedBy: input.invitedBy,
    createdAt: serverTimestamp(),
  });
}

export async function revokeInvitation(db: Firestore, email: string): Promise<void> {
  await deleteDoc(doc(db, "invitations", email.toLowerCase()));
}
