import { describe, expect, it } from "vitest";
import { linkToAskNote } from "../src/toAskNote";
import type { ToAskPerson } from "../src/toAsk";

const person = (id: string, name: string, createdBy = "ft"): ToAskPerson => ({
  id,
  name,
  kind: "contact",
  createdAtMs: 0,
  createdBy,
});

const people = [
  person("p1", "Quinn Lee", "trainee-a"),
  person("p2", "Quinn Park", "trainee-b"),
  person("p3", "Avery Stone", "trainee-a"),
  person("p4", "Morgan Hale"),
];

describe("linkToAskNote", () => {
  it("links a full name before the colon and keeps the rest as the note", () => {
    expect(linkToAskNote("Morgan Hale: back from break", people, null)).toEqual({
      contactId: "p4",
      text: "back from break",
    });
  });

  it("matches names without minding case or spacing", () => {
    expect(linkToAskNote("  avery   stone :  first time at the welcome table", people, null)).toEqual({
      contactId: "p3",
      text: "first time at the welcome table",
    });
  });

  it("links a first name that only one person has", () => {
    expect(linkToAskNote("Avery: coming Friday", people, null)?.contactId).toBe("p3");
  });

  it("prefers the person tied to the group's Trainee when a first name is shared", () => {
    expect(linkToAskNote("Quinn: wants a Bible", people, "trainee-b")?.contactId).toBe("p2");
  });

  it("links no one when a shared first name stays unclear", () => {
    expect(linkToAskNote("Quinn: wants a Bible", people, null)).toBeNull();
    expect(linkToAskNote("Quinn: wants a Bible", people, "trainee-c")).toBeNull();
  });

  it("links no one when the name is unknown, missing or the note is empty", () => {
    expect(linkToAskNote("Remember: bring snacks", people, null)).toBeNull();
    expect(linkToAskNote("call the campus office", people, null)).toBeNull();
    expect(linkToAskNote("Avery:", people, null)).toBeNull();
    expect(linkToAskNote(": nothing", people, null)).toBeNull();
  });

  it("leaves a time like 3:30 alone", () => {
    expect(linkToAskNote("Meet at 3:30 by the library", people, null)).toBeNull();
  });
});
