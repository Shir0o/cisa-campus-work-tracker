import { describe, expect, it, vi } from "vitest";
import {
  CLEANUP_MAX_REMOVALS,
  firestoreCleanupDeps,
  planTestCleanup,
  runTestCleanup,
  type CleanupDoc,
  type CleanupInput,
} from "../src/testCleanup";
import { REVIEWER_ACCOUNT_UID } from "../../packages/core/src/testAccounts";

const NOW = Date.parse("2027-01-10T11:30:00.000Z");
const OLD = "2027-01-08T12:00:00.000Z";
const RECENT = "2027-01-10T09:00:00.000Z";
const T = "marked";

const d = (path: string, data: Record<string, unknown>): CleanupDoc => ({ path, data });

function input(over: Partial<CleanupInput> = {}): CleanupInput {
  return {
    now: NOW,
    users: [
      d(`users/${T}`, { role: "admin", testAccountSince: { toMillis: () => Date.parse("2027-01-05T00:00:00Z") } }),
      d("users/ana", { role: "admin", displayName: "cisa-ana test account" }),
    ],
    announcements: [], tasks: [], activities: [], contacts: [], interactions: [], threads: [], comments: [],
    prayers: [], events: [], rhythms: [], restored: new Set(),
    ...over,
  };
}
const removed = (i: CleanupInput) => planTestCleanup(i).remove.map((r) => r.path).sort();
const held = (i: CleanupInput) => planTestCleanup(i).held.map((h) => h.path).sort();

describe("planTestCleanup", () => {
  it("removes what the reviewer and a marked account made, of every kind", () => {
    for (const by of [T, REVIEWER_ACCOUNT_UID]) {
      expect(
        removed(
          input({
            announcements: [d("announcements/a", { authorId: by, createdAt: OLD, gotIt: { ana: OLD } })],
            tasks: [d("tasks/t", { createdById: by, assigneeId: "ana", status: "pending", createdAt: OLD })],
            activities: [d("activities/h", { userId: by, createdAt: OLD })],
            contacts: [d("contacts/c", { createdBy: by, founders: [by], createdAt: OLD })],
            interactions: [
              d("contacts/c/interactions/i", { userId: by, createdAt: OLD }),
              d("contacts/real/interactions/i", { userId: by, createdAt: OLD }),
            ],
            threads: [d("contacts/real/threads/m", { from: by, at: OLD })],
            comments: [d("contacts/real/comments/m", { userId: by, createdAt: OLD })],
            prayers: [d("prayers/p", { contactId: "c", updatedBy: by })],
          }),
        ),
      ).toEqual([
        "activities/h", "announcements/a", "contacts/c", "contacts/c/interactions/i", "contacts/real/comments/m",
        "contacts/real/interactions/i", "contacts/real/threads/m", "prayers/p", "tasks/t",
      ]);
    }
  });

  it("never touches a real person's work, whatever their name, nor the connector's", () => {
    const plan = planTestCleanup(
      input({
        tasks: [d("tasks/t", { createdById: "ana", createdAt: OLD })],
        contacts: [d("contacts/c", { createdBy: "cisa-team", createdAt: OLD }), d("contacts/n", { createdBy: null, createdAt: OLD })],
        interactions: [d("contacts/c/interactions/i", { userId: "ana", createdAt: OLD })],
        announcements: [d("announcements/a", { authorId: "ana", createdAt: OLD, gotIt: { [T]: OLD } })],
      }),
    );
    expect(plan).toEqual({ remove: [], held: [] });
  });

  it("leaves what is less than a day old, was made before the mark, or has no date", () => {
    expect(
      removed(
        input({
          tasks: [
            d("tasks/new", { createdById: T, createdAt: RECENT }),
            d("tasks/before-mark", { createdById: T, createdAt: "2027-01-01T00:00:00Z" }),
            d("tasks/undated", { createdById: T }),
            d("tasks/reviewer-2026", { createdById: REVIEWER_ACCOUNT_UID, createdAt: "2026-12-25T12:00:00Z" }),
          ],
        }),
      ),
    ).toEqual([]);
  });

  it("reads a Firestore timestamp as well as an ISO time", () => {
    const createdAt = { toMillis: () => Date.parse(OLD) };
    expect(removed(input({ tasks: [d("tasks/t", { createdById: T, createdAt })] }))).toEqual(["tasks/t"]);
  });

  const person = d("contacts/c", { createdBy: T, founders: [T], updatedBy: T, createdAt: OLD });
  it.each<[string, Partial<CleanupInput>]>([
    ["edited", { contacts: [d("contacts/c", { ...person.data, updatedBy: "ana" })] }],
    ["is tied to", { contacts: [d("contacts/c", { ...person.data, carers: ["ana"] })] }],
    ["logged a conversation with", { contacts: [person], interactions: [d("contacts/c/interactions/i", { userId: "ana", createdAt: OLD })] }],
    ["prays for", { contacts: [person], prayers: [d("prayers/p", { contactId: "c", updatedBy: "ana" })] }],
    ["has a to-do about", { contacts: [person], tasks: [d("tasks/t", { contactId: "c", createdById: "ana", createdAt: OLD })] }],
    ["marked at a gathering", { contacts: [person], events: [d("events/e", { attendance: { present: ["c"] } })] }],
  ])("holds a person a teammate %s", (_what, over) => {
    expect(removed(input(over))).toEqual([]);
    expect(held(input(over))).toEqual(["contacts/c"]);
  });

  it("waits to take a person whole while something on them is new", () => {
    const i = input({ contacts: [person], interactions: [d("contacts/c/interactions/i", { userId: T, createdAt: RECENT })] });
    expect(planTestCleanup(i)).toEqual({ remove: [], held: [] });
  });

  it("holds a message a teammate answered and a to-do a teammate finished", () => {
    const i = input({
      threads: [
        d("contacts/r/threads/q", { from: T, at: OLD }),
        d("contacts/r/threads/reply", { from: "ana", parentId: "q", at: OLD }),
      ],
      tasks: [d("tasks/done", { createdById: T, assigneeId: "ana", status: "completed", createdAt: OLD })],
    });
    expect(removed(i)).toEqual([]);
    expect(held(i)).toEqual(["contacts/r/threads/q", "tasks/done"]);
  });

  it("leaves alone what someone put back", () => {
    const tasks = [d("tasks/t", { createdById: T, createdAt: OLD })];
    expect(removed(input({ tasks, restored: new Set(["tasks/t"]) }))).toEqual([]);
  });
});

describe("runTestCleanup", () => {
  const deps = (i: CleanupInput) => ({
    read: vi.fn(async () => i),
    removeWithCopy: vi.fn(async () => {}),
    dropCopiesBefore: vi.fn(async () => 0),
  });
  const tasks = (n: number) => Array.from({ length: n }, (_, k) => d(`tasks/${k}`, { createdById: T, createdAt: OLD }));

  it("removes the plan and drops copies older than 30 days", async () => {
    const x = deps(input({ tasks: tasks(2) }));
    expect(await runTestCleanup(x)).toEqual({ removed: 2, held: 0 });
    expect(x.removeWithCopy).toHaveBeenCalledWith([expect.objectContaining({ path: "tasks/0" }), expect.objectContaining({ path: "tasks/1" })]);
    expect(x.dropCopiesBefore).toHaveBeenCalledWith(NOW - 30 * 86_400_000);
  });

  it("removes nothing when it finds too much", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const x = deps(input({ tasks: tasks(CLEANUP_MAX_REMOVALS + 1) }));
    expect(await runTestCleanup(x)).toEqual({ removed: 0, held: 0, tooMany: CLEANUP_MAX_REMOVALS + 1 });
    expect(x.removeWithCopy).not.toHaveBeenCalled();
    error.mockRestore();
  });
});

describe("firestoreCleanupDeps", () => {
  it("copies and deletes each document in one batch", async () => {
    const batch = { set: vi.fn(), delete: vi.fn(), commit: vi.fn(async () => {}) };
    const db = { batch: () => batch, doc: (path: string) => ({ path }), collection: (name: string) => ({ doc: () => ({ path: `${name}/copy` }) }) };
    await firestoreCleanupDeps(db as never).removeWithCopy([d("tasks/t", { title: "x" })]);
    expect(batch.set).toHaveBeenCalledWith({ path: "testCleanup/copy" }, { path: "tasks/t", data: { title: "x" }, removedAt: expect.any(String) });
    expect(batch.delete).toHaveBeenCalledWith({ path: "tasks/t" });
    expect(batch.commit).toHaveBeenCalledTimes(1);
  });
});
