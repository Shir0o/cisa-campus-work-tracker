import { describe, it, expect, vi } from "vitest";
import {
  attendanceChangedIds,
  runStageAuto,
  type PresentGathering,
  type StageAutoDeps,
  type StageContact,
} from "../src/stageAuto";

const stages = [
  { label: "First Contact", order: 0 },
  { label: "Second Contact", order: 1 },
  { label: "Regular", order: 2 },
  { label: "Bible Study", order: 3 },
  { label: "Group Mtg", order: 4 },
  { label: "Church Mtg", order: 5 },
];

const fakeDeps = (
  contact: StageContact,
  interactions: { dateTime: string; content: string }[] = [],
  present: PresentGathering[] = [],
) => {
  const write = vi.fn<StageAutoDeps["write"]>(async () => {});
  const deps: StageAutoDeps = {
    contact: async (id) => (id === contact.id ? contact : null),
    interactions: async () => interactions,
    presentAt: async () => present,
    stages: async () => stages,
    write,
    now: () => "2026-12-07T20:00:00.000Z",
  };
  return { deps, write };
};

describe("runStageAuto", () => {
  it("moves a person to Second Contact on their second day and logs the move", async () => {
    const contact = { id: "c1", name: "Ana", stage: "First Contact", createdAt: "2026-09-01T10:00" };
    const { deps, write } = fakeDeps(contact, [{ dateTime: "2026-09-04T12:00", content: "Lunch" }]);
    const result = await runStageAuto("c1", deps);
    expect(result).toEqual({ movedTo: "Second Contact", suggestion: null, wrote: true });
    expect(write).toHaveBeenCalledWith(
      contact,
      { stage: "Second Contact", stageAuto: { stage: "Second Contact", at: "2026-12-07T20:00:00.000Z" } },
      "First Contact",
    );
  });

  it("counts Bible study only from attendance marks, not notes", async () => {
    const contact = { id: "c2", name: "Ben", stage: "Regular" };
    const notesOnly = fakeDeps(contact, [{ dateTime: "2026-10-01T19:00", content: "Bible study at UCI" }]);
    expect((await runStageAuto("c2", notesOnly.deps)).movedTo).toBeNull();

    const marked = fakeDeps(contact, [], [
      { date: "2026-10-01", names: ["Thursday night", "UCI Bible Study"] },
      { date: "2026-10-08", names: ["UCI Bible Study"] },
    ]);
    expect((await runStageAuto("c2", marked.deps)).movedTo).toBe("Bible Study");
  });

  it("skips cancelled gatherings", async () => {
    const contact = { id: "c3", name: "Cy", stage: "Regular" };
    const { deps } = fakeDeps(contact, [], [
      { date: "2026-10-01", names: ["Bible Study"] },
      { date: "2026-10-08", names: ["Bible Study"], cancelled: true },
    ]);
    expect((await runStageAuto("c3", deps)).movedTo).toBeNull();
  });

  it("suggests Group from a YA meeting mark without moving the person", async () => {
    const contact = { id: "c4", name: "Di", stage: "Bible Study" };
    const { deps, write } = fakeDeps(contact, [], [{ date: "2026-12-06", names: ["YA meeting"] }]);
    const result = await runStageAuto("c4", deps);
    expect(result).toEqual({ movedTo: null, suggestion: "Group Mtg", wrote: true });
    expect(write.mock.calls[0][1]).toEqual({
      stageSuggestion: { stage: "Group Mtg", reason: "At a YA or YP meeting once", at: "2026-12-07T20:00:00.000Z" },
    });
    expect(write.mock.calls[0][2]).toBeNull();
  });

  it("writes nothing when nothing changed", async () => {
    const contact = {
      id: "c5",
      name: "Ed",
      stage: "Bible Study",
      stageSuggestion: { stage: "Group Mtg", reason: "At a YA or YP meeting once", at: "2026-12-01T00:00:00.000Z" },
    };
    const { deps, write } = fakeDeps(contact, [], [{ date: "2026-12-06", names: ["YA meeting"] }]);
    expect((await runStageAuto("c5", deps)).wrote).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });

  it("removes a suggestion that no longer applies", async () => {
    const contact = {
      id: "c6",
      name: "Flo",
      stage: "Church Mtg",
      stageSuggestion: { stage: "Group Mtg", reason: "Notes mention \"small group\"", at: "2026-12-01T00:00:00.000Z" },
    };
    const { deps, write } = fakeDeps(contact, [{ dateTime: "2026-12-01T10:00", content: "small group" }]);
    await runStageAuto("c6", deps);
    expect(write.mock.calls[0][1]).toEqual({ stageSuggestion: null });
  });

  it("does nothing for a missing person", async () => {
    const { deps, write } = fakeDeps({ id: "x", name: "X" });
    expect(await runStageAuto("gone", deps)).toEqual({ movedTo: null, suggestion: null, wrote: false });
    expect(write).not.toHaveBeenCalled();
  });
});

describe("attendanceChangedIds", () => {
  it("returns only the people added or removed", () => {
    const ids = attendanceChangedIds(
      { attendance: { present: ["a", "b"] } },
      { attendance: { present: ["b", "c"] } },
    );
    expect(ids.sort()).toEqual(["a", "c"]);
    expect(attendanceChangedIds(undefined, { attendance: { present: ["a"] } })).toEqual(["a"]);
  });
});
