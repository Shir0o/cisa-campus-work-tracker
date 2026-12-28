// Task writes — shared Firestore logic behind an injected `db`, so each app's
// data layer just supplies its own Firestore instance + error handling. Mirrors
// the web app's src/lib/todos.ts.
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  type Firestore,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { seesAllPeople } from "../permissions";
import type { Task } from "../types";
import {
  buildAssignmentNotificationPayload,
  buildCompletionNotificationPayload,
  type TodoNotifyPayload,
} from "../todoNotifications";

export interface NewTodo {
  title: string;
  assigneeId: string | null;
  dueDate: string | null;
  source?: { docId?: string | null; docTitle?: string | null; interactionId?: string | null; interactionTitle?: string | null } | null;
  contactId?: string | null;
  contactName?: string | null;
}

export async function addTodo(
  db: Firestore,
  input: NewTodo,
  me: { uid: string; name: string },
  onNotify?: (payload: TodoNotifyPayload) => void,
): Promise<string> {
  const docRef = await addDoc(collection(db, "tasks"), {
    title: input.title.trim(),
    dueDate: input.dueDate ?? null,
    priority: "medium",
    status: "pending",
    assigneeId: input.assigneeId ?? null,
    contactId: input.contactId ?? null,
    contactName: input.contactName ?? null,
    sourceInteractionId: input.source?.interactionId ?? null,
    sourceInteractionTitle: input.source?.interactionTitle ?? null,
    createdById: me.uid || null,
    createdByName: me.name || null,
    sourceDocId: input.source?.docId ?? null,
    sourceDocTitle: input.source?.docTitle ?? null,
    createdAt: serverTimestamp(),
  });

  if (input.assigneeId && input.assigneeId !== me.uid && onNotify) {
    onNotify(
      buildAssignmentNotificationPayload({
        assigneeId: input.assigneeId,
        title: input.title,
        assignerName: me.name,
        todoId: docRef.id,
      }),
    );
  }

  return docRef.id;
}

/** Every task assigned to `uid`; Full-timers may read the whole slice. */
export function assignedTasksQuery(db: Firestore, uid: string) {
  return query(collection(db, "tasks"), where("assigneeId", "==", uid));
}

/** A task assigned to `uid` that names no contact (the general queue). */
export function generalAssignedTasksQuery(db: Firestore, uid: string) {
  return query(
    collection(db, "tasks"),
    where("assigneeId", "==", uid),
    where("contactId", "==", null),
  );
}

/** Tasks assigned to `uid` about one specific contact. */
export function contactAssignedTasksQuery(db: Firestore, uid: string, contactId: string) {
  return query(
    collection(db, "tasks"),
    where("assigneeId", "==", uid),
    where("contactId", "==", contactId),
  );
}

const toTask = (d: QueryDocumentSnapshot): Task => ({ id: d.id, ...(d.data() as Omit<Task, "id">) });

/**
 * Live tasks assigned to `uid`. Full-timers read the single assignee query.
 * Trainees may only read contactless tasks or tasks about contacts in their
 * `visibleTo`, and Firestore needs each list query to carry its contactId
 * constraint (#2320), so a Trainee's subscription merges the general
 * (`contactId == null`) query with one listener per visible contact. Mirrors
 * subscribeTiedSubcollection's per-contact fan-out: a denied per-person read
 * — the race when a tie is removed — is dropped quietly.
 */
export function subscribeAssignedTasks(
  db: Firestore,
  uid: string,
  role: string | null | undefined,
  cb: (tasks: Task[]) => void,
  onError?: (e: unknown) => void,
): () => void {
  const err = onError ?? ((e: unknown) => console.error("tasks subscription error", e));
  if (seesAllPeople(role ?? null)) {
    return onSnapshot(assignedTasksQuery(db, uid), (snap) => cb(snap.docs.map(toTask)), err);
  }

  const perContact = new Map<string, { docs: Task[]; unsub: () => void }>();
  let general: Task[] = [];
  const publish = () => {
    const byId = new Map<string, Task>();
    for (const task of [...general, ...[...perContact.values()].flatMap((e) => e.docs)]) {
      byId.set(task.id, task);
    }
    cb([...byId.values()]);
  };

  const unsubGeneral = onSnapshot(
    generalAssignedTasksQuery(db, uid),
    (snap) => {
      general = snap.docs.map(toTask);
      publish();
    },
    err,
  );

  const unsubContacts = onSnapshot(
    query(collection(db, "contacts"), where("visibleTo", "array-contains", uid)),
    (snap) => {
      const ids = new Set(snap.docs.map((d) => d.id));
      for (const [id, entry] of perContact) {
        if (!ids.has(id)) {
          entry.unsub();
          perContact.delete(id);
        }
      }
      for (const id of ids) {
        if (perContact.has(id)) continue;
        const entry = { docs: [] as Task[], unsub: () => {} };
        perContact.set(id, entry);
        entry.unsub = onSnapshot(
          contactAssignedTasksQuery(db, uid, id),
          (s) => {
            entry.docs = s.docs.map(toTask);
            publish();
          },
          () => {
            perContact.delete(id);
            publish();
          },
        );
      }
      publish();
    },
    err,
  );

  return () => {
    unsubGeneral();
    unsubContacts();
    for (const entry of perContact.values()) entry.unsub();
  };
}

export async function updateTodo(
  db: Firestore,
  id: string,
  patch: { title?: string; assigneeId?: string | null; dueDate?: string | null },
  context?: { oldAssigneeId?: string | null; title?: string; meName?: string },
  onNotify?: (payload: TodoNotifyPayload) => void,
): Promise<void> {
  const clean: Record<string, any> = {};
  if (patch.title !== undefined) clean.title = patch.title.trim();
  if (patch.assigneeId !== undefined) clean.assigneeId = patch.assigneeId;
  if (patch.dueDate !== undefined) clean.dueDate = patch.dueDate;
  await updateDoc(doc(db, "tasks", id), clean);

  if (
    patch.assigneeId &&
    patch.assigneeId !== context?.oldAssigneeId &&
    onNotify
  ) {
    onNotify(
      buildAssignmentNotificationPayload({
        assigneeId: patch.assigneeId,
        title: patch.title || context?.title || "To-do",
        assignerName: context?.meName,
        todoId: id,
      }),
    );
  }
}

export async function setTodoDone(
  db: Firestore,
  id: string,
  done: boolean,
  context?: { createdById?: string | null; title?: string; completerName?: string; completerUid?: string },
  onNotify?: (payload: TodoNotifyPayload) => void,
): Promise<void> {
  await updateDoc(doc(db, "tasks", id), { status: done ? "completed" : "pending" });

  if (
    done &&
    context?.createdById &&
    context.createdById !== context.completerUid &&
    onNotify
  ) {
    onNotify(
      buildCompletionNotificationPayload({
        createdById: context.createdById,
        title: context.title || "To-do",
        completerName: context.completerName,
        todoId: id,
      }),
    );
  }
}

export async function deleteTodo(db: Firestore, id: string): Promise<void> {
  await deleteDoc(doc(db, "tasks", id));
}

