// "Name: note" in To ask's Add a line. A Full-timer jotting Friday notes types
// the person first, the way the notes were kept on paper; this reads the name
// before the first colon and ties the line to that person. A full name links
// outright; a first name links when only one person has it, or when only one
// of the people sharing it is tied to the group's Trainee. Anything unclear
// links no one, and the line is kept exactly as typed.
import { isTiedTo } from "./reach";
import type { ToAskPerson } from "./toAsk";

/** The longest name prefix read before the colon. */
const MAX_NAME_LENGTH = 40;

const fold = (s: string): string => s.trim().split(/\s+/).join(" ").toLowerCase();

/** The person and note a "Name: note" line names, or null when it names no one
 *  clearly. `traineeUid` is the group the line is added to (null for General). */
export function linkToAskNote(
  text: string,
  people: ToAskPerson[],
  traineeUid: string | null,
): { contactId: string; text: string } | null {
  const colon = text.indexOf(":");
  if (colon <= 0) return null;
  const name = fold(text.slice(0, colon));
  const note = text.slice(colon + 1).trim();
  if (!name || !note || name.length > MAX_NAME_LENGTH || /\d/.test(name)) return null;

  const named = people.filter((p) => p.name);
  const full = named.filter((p) => fold(p.name ?? "") === name);
  const byFirst = full.length > 0 ? full : named.filter((p) => fold(p.name ?? "").split(" ")[0] === name);
  const pick = (list: ToAskPerson[]): ToAskPerson | null => (list.length === 1 ? list[0] : null);

  const chosen =
    pick(byFirst) ??
    (traineeUid ? pick(byFirst.filter((p) => isTiedTo(p, traineeUid))) : null);
  return chosen ? { contactId: chosen.id, text: note } : null;
}
