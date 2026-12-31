import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openAnnouncements, type Announcement } from "../src/announcements";
import { aroundTeamStackIds } from "../src/aroundTeam";
import { ftTodos } from "../src/ftHome";
import { inboxItemsFor, traineeWaitingItems } from "../src/inbox";
import { buildQueue } from "../src/queue";
import {
  REVIEWER_ACCOUNT_UID,
  applyTestAccounts,
  isMarkedTestAccount,
  isTestAccountUid,
  withoutTestAuthors,
} from "../src/testAccounts";
import { applyRoster } from "../src/walking";

const AT = "2027-01-05T18:00:00.000Z";
const NOW = Date.parse("2027-01-05T20:00:00.000Z");

beforeEach(() => {
  applyRoster([
    { uid: "ft", role: "admin", approved: true },
    { uid: "tr", role: "manager", approved: true },
    { uid: "mate", role: "admin", approved: true },
    { uid: "marked", role: "admin", approved: true },
    { uid: REVIEWER_ACCOUNT_UID, role: "admin", approved: true },
  ] as never);
  applyTestAccounts([
    { uid: "ft" },
    { uid: "tr" },
    { uid: "mate", testAccountSince: null },
    { uid: "marked", testAccountSince: AT },
  ]);
});
afterEach(() => applyTestAccounts([]));

describe("who is a test account", () => {
  it("is the reviewer's login and whoever a Full-timer marked", () => {
    expect(isTestAccountUid(REVIEWER_ACCOUNT_UID)).toBe(true);
    expect(isTestAccountUid("marked")).toBe(true);
    expect(isTestAccountUid("mate")).toBe(false);
    expect(isTestAccountUid(null)).toBe(false);
  });

  it("knows the reviewer before the roster has loaded, and forgets a lifted mark", () => {
    applyTestAccounts([]);
    expect(isTestAccountUid(REVIEWER_ACCOUNT_UID)).toBe(true);
    expect(isTestAccountUid("marked")).toBe(false);
  });

  it("never goes by a name, so the connector and an oddly named teammate are people", () => {
    expect(isTestAccountUid("cisa-team")).toBe(false);
    const odd = { uid: "x", email: "cisa-ana@example.com", displayName: "Reviewer Test Account" };
    expect(isMarkedTestAccount(odd)).toBe(false);
  });
});

describe("withoutTestAuthors", () => {
  const items = [{ by: "mate" }, { by: "marked" }, { by: null }, { by: REVIEWER_ACCOUNT_UID }];

  it("drops a test account's items and keeps everyone else's", () => {
    expect(withoutTestAuthors(items, (i) => i.by, "ft")).toEqual([{ by: "mate" }, { by: null }]);
  });

  it("leaves a test account's own view whole", () => {
    expect(withoutTestAuthors(items, (i) => i.by, "marked")).toEqual(items);
  });
});

describe("what a test account does reaches nobody", () => {
  for (const by of ["marked", REVIEWER_ACCOUNT_UID]) {
    it(`draws no announcement card (${by === "marked" ? "marked" : "reviewer"})`, () => {
      const post = (id: string, authorId: string): Announcement => ({
        id, authorId, authorName: "", body: "Hi", createdAt: AT, gotIt: {},
      });
      expect(openAnnouncements([post("a", by), post("b", "mate")], "ft").map((a) => a.id)).toEqual(["b"]);
      expect(openAnnouncements([post("b", "mate")], by).map((a) => a.id)).toEqual(["b"]);
    });

    it("lists no to-do it handed over", () => {
      const task = (id: string, createdById: string) => ({
        id, title: id, status: "pending", assigneeId: "ft", dueDate: "2027-01-05", createdById,
      });
      const split = ftTodos([task("a", by), task("b", "mate")] as never, "ft", NOW);
      expect([...split.today, ...split.laterThisWeek].map((t) => t.id)).toEqual(["b"]);

      const queue = buildQueue({
        uid: "tr", fullTimers: ["mate"], contacts: [], threads: [], interactions: [], prayers: [],
        tasks: [task("a", by), task("b", "mate")].map((t) => ({ ...t, assigneeId: "tr" })),
        isRead: () => false, handled: {}, later: {}, now: NOW,
      } as never);
      expect(queue.map((c: { id: string }) => c.id)).toEqual(["todo:b"]);
    });

    it("adds nothing to a Full-timer's inbox or Around the team count", () => {
      const contacts = [
        { id: "c1", createdBy: "ft", createdAt: AT },
        { id: "c2", createdBy: by, createdAt: AT },
      ];
      const interactions = [
        { id: "i1", contactId: "c1", userId: by, createdAt: AT, dateTime: AT },
        { id: "i2", contactId: "c1", userId: "mate", createdAt: AT, dateTime: AT },
      ];
      const threads = [
        { id: "t1", contactId: "c1", from: by, kind: "question", at: AT, body: "?", mentionedUserIds: ["ft"] },
      ];
      expect(inboxItemsFor("ft", { contacts, interactions, threads } as never).map((i) => i.id)).toEqual([
        "interaction:i2",
      ]);
      expect(aroundTeamStackIds({ uid: "mate", contacts: [contacts[1]], interactions: [], threads: [] })).toEqual([]);
    });

    it("puts no question or mention on a Trainee's list", () => {
      const ask = (id: string, from: string) => ({
        id, contactId: "c1", from, kind: "question", at: AT, body: "?", mentionedUserIds: ["tr"],
      });
      expect(traineeWaitingItems("tr", [ask("a", by), ask("b", "mate")] as never).map((i) => i.id)).toEqual([
        "thread:b",
      ]);
    });
  }
});
