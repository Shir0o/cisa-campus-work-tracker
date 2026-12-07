import type { Stage, Contact } from '../../types';
import type { PartnerPairing } from '../../lib/partnersModel';
import { dayKey, pairingCovers } from '../../lib/partnersModel';
import { timestampMillis } from '../../lib/combineContactsPlan';
import type { PipelinePairMetrics, PipelineRowMetrics } from './types';

/** A contact nobody has reached in more than this many days reads as quiet. */
export const QUIET_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const sameMemberSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

/** A stored date (a day key, an ISO string or a Timestamp) as a local day key. */
function toDay(raw: unknown): string | null {
  // A date-only string is already a day key; parsing it as a timestamp would
  // read it as UTC midnight and shift it a day west of Greenwich.
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const ms = timestampMillis(raw);
  return ms > 0 ? dayKey(new Date(ms)) : null;
}

/** The local calendar day a contact was logged, or null when it carries no date. */
export function contactFoundingDay(c: Pick<Contact, 'createdAt'>): string | null {
  return toDay(c.createdAt);
}

/** The last day anyone reached this contact, falling back to when they were logged. */
export function contactLastActivityDay(
  c: Partial<Pick<Contact, 'createdAt' | 'lastContactedDate' | 'reachedAt' | 'lastSeen'>>,
): string | null {
  const days = [c.lastContactedDate, c.reachedAt, c.lastSeen, c.createdAt]
    .map(toDay)
    .filter((d): d is string => d !== null);
  return days.length ? days.sort()[days.length - 1] : null;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** Whether this contact was founded by exactly this pair, while that pairing
 *  was together. The founding set is written once at creation (#1049), so a
 *  contact logged with a previous partner never moves to the new pair. */
function foundedByPair(contact: Contact, pairing: PartnerPairing): boolean {
  const founders = contact.founders || [];
  if (founders.length > 0) {
    if (!sameMemberSet(founders, pairing.members)) return false;
  } else if (!contact.createdBy || !pairing.members.includes(contact.createdBy)) {
    // Legacy rows carry no founding set: fall back to the creator.
    return false;
  }
  const day = contactFoundingDay(contact);
  return day === null || pairingCovers(pairing, day);
}

/** Whether this trainee founded the contact, alone or with a partner. */
function foundedByTrainee(contact: Contact, uid: string): boolean {
  const founders = contact.founders || [];
  if (founders.length > 0) return founders.includes(uid);
  return contact.createdBy === uid;
}

export interface PipelineOptions {
  /** The day the metrics run to; defaults to today. */
  today?: string;
  /** Count only contacts founded on or after this day (e.g. the term's start). */
  since?: string | null;
}

function inWindow(contact: Contact, since: string | null | undefined): boolean {
  if (!since) return true;
  const day = contactFoundingDay(contact);
  return day !== null && day >= since;
}

function summarize(
  rowContacts: Contact[],
  sortedStages: Stage[],
  today: string,
): Omit<PipelineRowMetrics, 'rowId' | 'memberIds' | 'memberNames'> {
  const lastIndex = sortedStages.length - 1;
  const stageCounts: Record<string, number> = {};
  const stageContactIds: Record<string, string[]> = {};
  for (const stage of sortedStages) {
    stageCounts[stage.id] = 0;
    stageContactIds[stage.id] = [];
  }

  // Where the row's furthest contact stands. The next step after it is the
  // one worth guiding them to, whatever the configured stages are called.
  const unplacedContactIds: string[] = [];
  const quietContactIds: string[] = [];
  let furthestIndex = -1;
  for (const contact of rowContacts) {
    const last = contactLastActivityDay(contact);
    if (last && daysBetween(last, today) > QUIET_DAYS) quietContactIds.push(contact.id);
    const index = sortedStages.findIndex(
      (stage) => stage.id === contact.stage || stage.label === contact.stage,
    );
    if (index < 0) {
      unplacedContactIds.push(contact.id);
      continue;
    }
    const id = sortedStages[index].id;
    stageCounts[id] += 1;
    stageContactIds[id].push(contact.id);
    if (index > furthestIndex) furthestIndex = index;
  }

  let status: PipelineRowMetrics['status'] = 'neutral';
  let gapStageId: string | null = null;
  let gapStageLabel: string | null = null;
  if (rowContacts.length > 0) {
    if (furthestIndex < 0) {
      // Contacts exist but none stands on a step — never "Active Flow".
      status = 'unplaced';
    } else if (furthestIndex < lastIndex) {
      const gap = sortedStages[furthestIndex + 1];
      status = 'needs-step';
      gapStageId = gap.id;
      gapStageLabel = gap.label;
    } else {
      status = 'flowing';
    }
  }

  return {
    totalFoundedContacts: rowContacts.length,
    unplacedContacts: unplacedContactIds.length,
    stageCounts,
    stageContactIds,
    unplacedContactIds,
    quietContactIds,
    status,
    gapStageId,
    gapStageLabel,
  };
}

const sortStages = (stages: Stage[]) => [...stages].sort((a, b) => a.order - b.order);

/** One row per pairing that covers today: the people that exact pair founded. */
export function computePipelineMetrics(
  pairings: PartnerPairing[],
  stages: Stage[],
  contacts: Contact[],
  userNameMap: Record<string, string>,
  todayOrOptions: string | PipelineOptions = {},
): PipelinePairMetrics[] {
  const options = typeof todayOrOptions === 'string' ? { today: todayOrOptions } : todayOrOptions;
  const today = options.today ?? dayKey();
  const sortedStages = sortStages(stages);

  return pairings
    .filter((pairing) => pairingCovers(pairing, today))
    .map((pairing) => {
      const rowContacts = contacts.filter(
        (contact) => foundedByPair(contact, pairing) && inWindow(contact, options.since),
      );
      return {
        rowId: pairing.id,
        pairingId: pairing.id,
        memberIds: pairing.members,
        memberNames: pairing.members.map((uid) => userNameMap[uid] || 'Unknown'),
        ...summarize(rowContacts, sortedStages, today),
      };
    });
}

/** One row per trainee: everyone they founded, alone or with any partner. */
export function computeTraineeMetrics(
  traineeIds: string[],
  stages: Stage[],
  contacts: Contact[],
  userNameMap: Record<string, string>,
  options: PipelineOptions = {},
): PipelineRowMetrics[] {
  const today = options.today ?? dayKey();
  const sortedStages = sortStages(stages);
  return traineeIds.map((uid) => ({
    rowId: uid,
    memberIds: [uid],
    memberNames: [userNameMap[uid] || 'Unknown'],
    ...summarize(
      contacts.filter((contact) => foundedByTrainee(contact, uid) && inWindow(contact, options.since)),
      sortedStages,
      today,
    ),
  }));
}

/** How many people stand on each step across all rows, plus the unplaced.
 *  Counted by person, so a contact two trainees founded together counts once. */
export function stageTotals(rows: PipelineRowMetrics[], stages: Stage[]): Record<string, number> {
  const seen: Record<string, Set<string>> = { unplaced: new Set() };
  for (const stage of stages) seen[stage.id] = new Set();
  for (const row of rows) {
    for (const stage of stages) for (const id of row.stageContactIds[stage.id] ?? []) seen[stage.id].add(id);
    for (const id of row.unplacedContactIds) seen.unplaced.add(id);
  }
  return Object.fromEntries(Object.entries(seen).map(([key, ids]) => [key, ids.size]));
}
