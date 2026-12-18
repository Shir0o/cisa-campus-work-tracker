import { buildMcpWeeklyDigest } from './weeklyDigest.ts';
/**
 * The CISA Campus Work Tracker tool set, in one place.
 *
 * Every transport — stdio (`src/stdio.ts`), Streamable HTTP
 * (`src/http-server.ts`) and the Cloudflare Worker (`worker/`) — registers
 * these same definitions through {@link createMcpServer}, so behaviour cannot
 * drift between them.
 *
 * Every write appends a row to `mcp_audit_logs`. That collection has no
 * `firestore.rules` match, so it is server-only: not readable or writable from
 * the app.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ZodRawShapeCompat } from '@modelcontextprotocol/sdk/server/zod-compat.js';
import { z } from 'zod';
import type { FirestoreBackend, FirestoreData, FirestoreDoc } from './backend.ts';

const MAX_SCAN = 2000;
const MAX_INTERACTIONS = 500;
/** Cap on interactions read across every person in one call. */
const MAX_INTERACTION_SCAN = 20000;
// A visit is an interaction of kind `visit` (cut-or-keep §5): logged on the
// person, and one visit to several people writes one entry per person sharing a
// groupId (#2135).
const INTERACTION_TYPES = ['chat', 'email', 'call', 'meeting', 'visit'] as const;
const DAY_MS = 24 * 60 * 60 * 1000;
const PRAYER_STATUSES = ['pending', 'answered', 'ongoing', 'unanswered'] as const;
const AUDIT_COLLECTION = 'mcp_audit_logs';
const DEFAULT_ACTOR = 'cisa-team';
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// ─── Types ──────────────────────────────────────────────────────────────────

export interface ToolContext {
  backend: FirestoreBackend;
  /** Who is acting, for the audit trail. */
  actor: string;
}

export interface ToolResult {
  text: string;
  isError?: boolean;
}

export interface ToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  /** Zod raw shape, handed to the MCP SDK for schema generation. */
  inputSchema: ZodRawShapeCompat;
  annotations?: ToolAnnotations;
  run(ctx: ToolContext, args: unknown): Promise<ToolResult>;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function json(value: unknown): ToolResult {
  return { text: JSON.stringify(value, null, 2) };
}

/** Converts Firestore Timestamps and nested values into JSON-safe values. */
function serialize(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(serialize);
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record.toDate === 'function') {
      const date = (record as { toDate: () => Date }).toDate();
      if (date instanceof Date && !Number.isNaN(date.getTime())) return date.toISOString();
    }
    const result: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(record)) result[key] = serialize(nested);
    return result;
  }
  return value;
}

function asRecord(value: unknown): Record<string, unknown> {
  return (serialize(value) ?? {}) as Record<string, unknown>;
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : value == null ? fallback : String(value);
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function normalizeTags(tags: string[] | undefined): string[] {
  if (!tags) return [];
  const seen = new Set<string>();
  for (const tag of tags) {
    const trimmed = tag.trim();
    if (trimmed) seen.add(trimmed);
  }
  return [...seen];
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '');
  return letters.join('') || name.slice(0, 1).toUpperCase();
}

/** ISO-ish day (YYYY-MM-DD) for lexicographic range checks. */
function dayOf(value: unknown): string {
  const text = asString(serialize(value));
  return text.slice(0, 10);
}

function timeOf(value: unknown): number {
  const text = asString(serialize(value));
  const time = Date.parse(text);
  return Number.isFinite(time) ? time : 0;
}

function textOf(value: unknown): string {
  return JSON.stringify(serialize(value) ?? '').toLowerCase();
}

/** Whole days from one YYYY-MM-DD to another. */
function daysBetween(fromDay: string, toDay: string): number {
  return Math.round((Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / DAY_MS);
}

/** The Monday (YYYY-MM-DD) of the week a day falls in. */
function weekStartOf(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  const offset = (date.getUTCDay() + 6) % 7;
  return new Date(date.getTime() - offset * DAY_MS).toISOString().slice(0, 10);
}

function todayDay(): string {
  return new Date().toISOString().slice(0, 10);
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function truncate(text: string, chars: number): { text: string; truncated: boolean } {
  if (chars <= 0 || text.length <= chars) return { text, truncated: false };
  return { text: `${text.slice(0, chars)}…`, truncated: true };
}

/** Mirrors `visibleToOf` in packages/core/src/permissions.ts: every persisted tie. */
function visibleToOf(contact: FirestoreData): string[] {
  const ids = [
    contact.createdBy,
    contact.addedBy,
    ...asStringArray(contact.coCreators),
    ...asStringArray(contact.founders),
    ...asStringArray(contact.carers),
  ];
  return [...new Set(ids.filter((id): id is string => typeof id === 'string' && id.length > 0))];
}

/** The day a person was last reached, from the app's activity stamps; '' when never. */
function lastContactedDayOf(contact: Record<string, unknown>): string {
  for (const value of [contact.lastContactedDate, contact.reachedAt]) {
    const day = dayOf(value);
    if (DATE_PATTERN.test(day)) return day;
  }
  return '';
}

async function contactNameOf(backend: FirestoreBackend, contactId: string): Promise<string | null> {
  const contact = await backend.getDoc(`contacts/${contactId}`);
  return contact ? asString(contact.data.name) || null : null;
}

interface AuditInput {
  tool: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  changes?: Record<string, unknown>;
}

async function appendAudit(
  backend: FirestoreBackend,
  ctx: ToolContext,
  entry: AuditInput
): Promise<void> {
  const doc: FirestoreData = {
    actor: ctx.actor,
    tool: entry.tool,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId,
    summary: entry.summary,
    at: backend.serverTimestamp(),
  };
  if (entry.changes) doc.changes = serialize(entry.changes);
  await backend.addDoc(AUDIT_COLLECTION, doc);
}

function normalizeContact(doc: FirestoreDoc): Record<string, unknown> {
  const data = asRecord(doc.data);
  return {
    ...data,
    id: doc.id,
    name: asString(data.name),
    email: asString(data.email) || null,
    phone: asString(data.phone) || null,
    location: asString(data.location) || null,
    stage: asString(data.stage) || null,
    lastSeen: asString(data.lastSeen) || null,
    tags: asStringArray(data.tags),
    notes: asString(data.notes) || null,
  };
}

function normalizeTask(doc: FirestoreDoc): Record<string, unknown> {
  const data = asRecord(doc.data);
  return {
    ...data,
    id: doc.id,
    title: asString(data.title),
    status: asString(data.status, 'pending'),
    priority: asString(data.priority, 'medium'),
  };
}

function normalizeGathering(doc: FirestoreDoc): Record<string, unknown> {
  const data = asRecord(doc.data);
  return {
    ...data,
    id: doc.id,
    name: asString(data.name),
    date: dayOf(data.date),
    cancelled: data.cancelled === true,
  };
}

function normalizePrayer(doc: FirestoreDoc): Record<string, unknown> {
  const data = asRecord(doc.data);
  return {
    ...data,
    id: doc.id,
    burden: asString(data.burden),
    status: asString(data.status, 'pending'),
    teamPrayer: data.teamPrayer !== false,
  };
}

/** `contacts/{id}/interactions/{id}` → the person's id. */
function contactIdOfPath(path: string | undefined): string | null {
  const parts = (path ?? '').split('/');
  return parts.length === 4 && parts[0] === 'contacts' && parts[2] === 'interactions'
    ? parts[1] ?? null
    : null;
}

function normalizeInteraction(doc: FirestoreDoc, contactId?: string): Record<string, unknown> {
  const data = asRecord(doc.data);
  const reachedById = asString(data.reachedById) || null;
  return {
    ...data,
    id: doc.id,
    contactId: contactId ?? contactIdOfPath(doc.path) ?? (asString(data.contactId) || null),
    type: asString(data.type, 'chat') || 'chat',
    dateTime: asString(data.dateTime) || asString(data.createdAt) || null,
    content: asString(data.content),
    // Who reached the person: the named reacher when a Full-timer logged it for them (#1288).
    byId: reachedById ?? (asString(data.userId) || null),
    byName: (reachedById ? asString(data.reachedByName) : asString(data.userName)) || null,
  };
}

/** Interactions for one person, or across everyone (a collection-group read). */
async function fetchInteractions(
  backend: FirestoreBackend,
  contactId?: string
): Promise<{ interactions: Record<string, unknown>[]; scanLimitReached: boolean }> {
  const docs = contactId
    ? await backend.listCollection(`contacts/${contactId}/interactions`, { limit: MAX_INTERACTION_SCAN })
    : (await backend.listCollectionGroup('interactions', { limit: MAX_INTERACTION_SCAN })).filter(
        (doc) => contactIdOfPath(doc.path) !== null
      );
  return {
    interactions: docs.map((doc) => normalizeInteraction(doc, contactId)),
    scanLimitReached: docs.length >= MAX_INTERACTION_SCAN,
  };
}

async function fetchContacts(backend: FirestoreBackend): Promise<FirestoreDoc[]> {
  return backend.listCollection('contacts', { limit: MAX_SCAN });
}

function compareContacts(
  left: Record<string, unknown>,
  right: Record<string, unknown>,
  sortBy: 'name' | 'lastSeen' | 'createdAt' | 'lastContacted'
): number {
  if (sortBy === 'lastSeen') return timeOf(left.lastSeen) - timeOf(right.lastSeen);
  if (sortBy === 'lastContacted') {
    return lastContactedDayOf(left).localeCompare(lastContactedDayOf(right));
  }
  if (sortBy === 'createdAt') return timeOf(left.createdAt) - timeOf(right.createdAt);
  return asString(left.name).localeCompare(asString(right.name));
}

// ─── Contacts ───────────────────────────────────────────────────────────────

const ListContactsInput = z.object({
  query: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Free-text filter over name, email, phone, notes and tags. All terms must match.'),
  stage: z.string().trim().min(1).optional().describe('Stage label filter, e.g. "New" or "Walking".'),
  tag: z.string().trim().min(1).optional().describe('Tag filter (case-insensitive).'),
  createdById: z.string().trim().min(1).optional().describe('Only people this teammate (uid) brought in.'),
  carerId: z.string().trim().min(1).optional().describe('Only people this teammate (uid) has taken on (carers).'),
  isStudent: z.boolean().optional(),
  inChurchLife: z.boolean().optional(),
  metVia: z.string().trim().min(1).optional().describe('How we first met (case-insensitive).'),
  teamPrayer: z.boolean().optional().describe('true: only people on the team prayer list.'),
  createdFrom: z.string().regex(DATE_PATTERN).optional().describe('Added on or after (YYYY-MM-DD).'),
  createdTo: z.string().regex(DATE_PATTERN).optional().describe('Added on or before (YYYY-MM-DD).'),
  lastContactedFrom: z
    .string()
    .regex(DATE_PATTERN)
    .optional()
    .describe('Last reached on or after (YYYY-MM-DD). Never-reached people are excluded.'),
  lastContactedTo: z
    .string()
    .regex(DATE_PATTERN)
    .optional()
    .describe('Last reached on or before (YYYY-MM-DD), e.g. to find people gone quiet. Never-reached people are excluded.'),
  neverContacted: z.boolean().optional().describe('true: only people with no reach recorded; false: only people reached.'),
  limit: z.number().int().min(1).max(500).default(50),
  sortBy: z.enum(['name', 'lastSeen', 'createdAt', 'lastContacted']).default('name'),
  sortDirection: z.enum(['asc', 'desc']).default('asc'),
});

const listContacts: ToolDef = {
  name: 'list_contacts',
  title: 'List people',
  description:
    'List people in the CISA Campus Work Tracker with optional free-text, stage, tag, owner, carer, ' +
    'kind, how-met, team-prayer, added-date and last-reached filters. "Last reached" is the app\'s ' +
    'lastContactedDate stamp. Returns the total match count plus the requested page.',
  inputSchema: ListContactsInput.shape,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = ListContactsInput.parse(args);
    const docs = await fetchContacts(ctx.backend);
    let contacts = docs.map(normalizeContact);

    if (input.stage) {
      const wanted = input.stage.toLowerCase();
      contacts = contacts.filter((contact) => asString(contact.stage).toLowerCase() === wanted);
    }
    if (input.tag) {
      const wanted = input.tag.toLowerCase();
      contacts = contacts.filter((contact) =>
        asStringArray(contact.tags).some((tag) => tag.toLowerCase() === wanted)
      );
    }
    if (input.createdById) {
      contacts = contacts.filter((contact) => asString(contact.createdBy) === input.createdById);
    }
    if (input.carerId) {
      contacts = contacts.filter((contact) => asStringArray(contact.carers).includes(input.carerId!));
    }
    if (input.isStudent !== undefined) {
      contacts = contacts.filter((contact) => (contact.isStudent === true) === input.isStudent);
    }
    if (input.inChurchLife !== undefined) {
      contacts = contacts.filter((contact) => (contact.inChurchLife === true) === input.inChurchLife);
    }
    if (input.metVia) {
      const wanted = input.metVia.toLowerCase();
      contacts = contacts.filter((contact) => asString(contact.metVia).toLowerCase() === wanted);
    }
    if (input.teamPrayer !== undefined) {
      contacts = contacts.filter(
        (contact) => (contact.teamPrayer === true && !contact.prayerListRemoved) === input.teamPrayer
      );
    }
    if (input.createdFrom) contacts = contacts.filter((contact) => dayOf(contact.createdAt) >= input.createdFrom!);
    if (input.createdTo) {
      contacts = contacts.filter((contact) => {
        const day = dayOf(contact.createdAt);
        return day !== '' && day <= input.createdTo!;
      });
    }
    if (input.lastContactedFrom || input.lastContactedTo) {
      contacts = contacts.filter((contact) => {
        const day = lastContactedDayOf(contact);
        if (!day) return false;
        if (input.lastContactedFrom && day < input.lastContactedFrom) return false;
        if (input.lastContactedTo && day > input.lastContactedTo) return false;
        return true;
      });
    }
    if (input.neverContacted !== undefined) {
      contacts = contacts.filter((contact) => (lastContactedDayOf(contact) === '') === input.neverContacted);
    }
    if (input.query) {
      const terms = input.query.toLowerCase().split(/\s+/).filter(Boolean);
      contacts = contacts.filter((contact) => {
        const haystack = textOf({
          name: contact.name,
          email: contact.email,
          phone: contact.phone,
          notes: contact.notes,
          tags: contact.tags,
        });
        return terms.every((term) => haystack.includes(term));
      });
    }

    contacts = contacts.sort((left, right) => {
      const factor = input.sortDirection === 'desc' ? -1 : 1;
      return compareContacts(left, right, input.sortBy) * factor;
    });

    return json({
      total: contacts.length,
      returned: Math.min(contacts.length, input.limit),
      limit: input.limit,
      contacts: contacts.slice(0, input.limit),
    });
  },
};

const GetContactInput = z.object({
  contactId: z.string().trim().min(1).describe('Firestore document id from the contacts collection.'),
  includeInteractions: z.boolean().default(true).describe("Include the contact's interaction log."),
  includePrayers: z.boolean().default(false).describe("Include the contact's prayer records."),
  interactionLimit: z.number().int().min(1).max(200).default(25),
});

const getContact: ToolDef = {
  name: 'get_contact',
  title: 'Get one person',
  description:
    'Fetch a person by id, optionally with their recent interactions and prayer records. ' +
    'Use list_contacts first if you only know the name.',
  inputSchema: GetContactInput.shape,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = GetContactInput.parse(args);
    const contact = await ctx.backend.getDoc(`contacts/${input.contactId}`);
    if (!contact) throw new Error(`No contact with id "${input.contactId}".`);

    const result: Record<string, unknown> = { contact: normalizeContact(contact) };

    if (input.includeInteractions) {
      const docs = await ctx.backend.listCollection(`contacts/${input.contactId}/interactions`, {
        limit: MAX_INTERACTIONS,
      });
      const interactions = docs
        .map((doc): Record<string, unknown> => ({ ...asRecord(doc.data), id: doc.id }))
        .sort((left, right) => timeOf(right.dateTime) - timeOf(left.dateTime))
        .slice(0, input.interactionLimit);
      result.interactionCount = docs.length;
      result.interactions = interactions;
    }

    if (input.includePrayers) {
      const docs = await ctx.backend.getDocsWhere('prayers', 'contactId', input.contactId, 100);
      result.prayers = docs
        .map(normalizePrayer)
        .sort((left, right) => timeOf(right.date) - timeOf(left.date));
    }

    return json(result);
  },
};

const PROFILE_TEXT_FIELDS = ['pronouns', 'gender', 'year', 'major', 'instagram'] as const;

/** Writes the optional profile fields shared by create_contact and update_contact. */
function applyProfileFields(
  target: FirestoreData,
  input: Partial<Record<(typeof PROFILE_TEXT_FIELDS)[number], string>> & {
    interests?: string[];
    carers?: string[];
    teamPrayer?: boolean;
  }
): void {
  for (const field of PROFILE_TEXT_FIELDS) {
    if (input[field] !== undefined) target[field] = input[field]!.trim();
  }
  if (input.interests !== undefined) target.interests = normalizeTags(input.interests);
  if (input.carers !== undefined) target.carers = normalizeTags(input.carers);
  if (input.teamPrayer !== undefined) {
    target.teamPrayer = input.teamPrayer;
    // Bringing someone to the team also puts them back on the list, as the app does.
    if (input.teamPrayer) target.prayerListRemoved = null;
  }
}

const CreateContactInput = z.object({
  name: z.string().trim().min(1).max(128).describe('Full name.'),
  email: z.string().trim().max(128).optional(),
  phone: z.string().trim().max(32).optional(),
  location: z.string().trim().max(128).optional().describe('Where they live, e.g. "Unit 4".'),
  stage: z.string().trim().max(64).default('New').describe('Stage label, normally one of list_stages.'),
  notes: z.string().trim().max(10000).optional(),
  tags: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
  spiritualBackground: z.string().trim().max(10000).optional(),
  metVia: z
    .string()
    .trim()
    .max(64)
    .optional()
    .describe('How we first met: Sign-up form, Outreach, A friend brought them, Gathering, Met on campus.'),
  inChurchLife: z.boolean().optional(),
  isStudent: z.boolean().optional(),
  pronouns: z.string().trim().max(64).optional(),
  gender: z.string().trim().max(64).optional(),
  year: z.string().trim().max(64).optional().describe('School year, e.g. "Freshman".'),
  major: z.string().trim().max(128).optional(),
  instagram: z.string().trim().max(128).optional(),
  interests: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
  carers: z
    .array(z.string().trim().min(1).max(128))
    .max(50)
    .optional()
    .describe('Firebase uids of the teammates who have taken them on. visibleTo is recomputed from every tie.'),
  teamPrayer: z.boolean().optional().describe('Whether the team carries this person on "On our hearts".'),
  createdById: z
    .string()
    .trim()
    .max(128)
    .optional()
    .describe('Firebase uid of the teammate who brought them in; becomes their visibleTo tie.'),
  createdByName: z.string().trim().max(128).optional(),
});

const createContact: ToolDef = {
  name: 'create_contact',
  title: 'Create a person',
  description:
    'Add a person to the directory. Mirrors the app record shape (name, contact details, stage, tags, ' +
    'kind flags) and writes an mcp_audit_logs entry.',
  inputSchema: CreateContactInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  async run(ctx, args) {
    const input = CreateContactInput.parse(args);
    const now = new Date().toISOString();
    const createdBy = input.createdById?.trim() || null;

    const payload: FirestoreData = {
      name: input.name.trim(),
      email: input.email?.trim() ?? '',
      phone: input.phone?.trim() ?? '',
      location: input.location?.trim() ?? '',
      stage: input.stage.trim(),
      lastSeen: 'Just now',
      initials: initialsOf(input.name),
      createdAt: now,
      serverCreatedAt: ctx.backend.serverTimestamp(),
      createdBy,
      createdByName: input.createdByName?.trim() ?? null,
    };

    if (input.notes) payload.notes = input.notes;
    if (input.tags) payload.tags = normalizeTags(input.tags);
    if (input.spiritualBackground) payload.spiritualBackground = input.spiritualBackground;
    if (input.metVia) payload.metVia = input.metVia;
    if (input.inChurchLife !== undefined) payload.inChurchLife = input.inChurchLife;
    if (input.isStudent !== undefined) payload.isStudent = input.isStudent;
    applyProfileFields(payload, input);
    if (payload.prayerListRemoved === null) delete payload.prayerListRemoved;
    payload.visibleTo = visibleToOf(payload);

    const id = await ctx.backend.addDoc('contacts', payload);
    await appendAudit(ctx.backend, ctx, {
      tool: 'create_contact',
      action: 'create',
      targetType: 'contact',
      targetId: id,
      summary: `Created ${payload.name}`,
      changes: { name: payload.name, stage: payload.stage },
    });

    const created = await ctx.backend.getDoc(`contacts/${id}`);
    return json({
      ok: true,
      contactId: id,
      contact: created ? normalizeContact(created) : { id, ...asRecord(payload) },
    });
  },
};

// A hand correction of an activity stamp: a day or ISO datetime, or '' to clear it.
const ActivityStamp = z
  .string()
  .trim()
  .max(64)
  .refine(
    (value) => value === '' || (DATE_PATTERN.test(value.slice(0, 10)) && Number.isFinite(Date.parse(value))),
    'Use YYYY-MM-DD or an ISO datetime, or an empty string to clear.'
  );

const ACTIVITY_STAMP_FIELDS = ['lastSeen', 'lastContactedDate', 'reachedAt'] as const;

const UpdateContactInput = z.object({
  contactId: z.string().trim().min(1),
  name: z.string().trim().min(1).max(128).optional(),
  email: z.string().trim().max(128).optional(),
  phone: z.string().trim().max(32).optional(),
  location: z.string().trim().max(128).optional(),
  stage: z.string().trim().max(64).optional(),
  notes: z.string().trim().max(10000).optional(),
  tags: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
  spiritualBackground: z.string().trim().max(10000).optional(),
  metVia: z.string().trim().max(64).optional(),
  inChurchLife: z.boolean().optional(),
  isStudent: z.boolean().optional(),
  pronouns: z.string().trim().max(64).optional(),
  gender: z.string().trim().max(64).optional(),
  year: z.string().trim().max(64).optional().describe('School year, e.g. "Freshman".'),
  major: z.string().trim().max(128).optional(),
  instagram: z.string().trim().max(128).optional(),
  interests: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
  carers: z
    .array(z.string().trim().min(1).max(128))
    .max(50)
    .optional()
    .describe('Firebase uids of the teammates who have taken them on. visibleTo is recomputed from every tie.'),
  teamPrayer: z.boolean().optional().describe('Whether the team carries this person on "On our hearts".'),
  lastSeen: ActivityStamp.optional().describe(
    'Correct when they were last seen (YYYY-MM-DD or ISO). Interactions and attendance set this; use it only to fix a wrong stamp. Empty string clears it.'
  ),
  lastContactedDate: ActivityStamp.optional().describe(
    'Correct when they were last reached (the app\'s "last reached"). Empty string clears it.'
  ),
  reachedAt: ActivityStamp.optional().describe('Correct the reachedAt stamp. Empty string clears it.'),
  updatedById: z.string().trim().max(128).optional(),
  updatedByName: z.string().trim().max(128).optional(),
});

const updateContact: ToolDef = {
  name: 'update_contact',
  title: 'Update a person',
  description:
    'Update fields on an existing person. Only the fields you pass change; an empty string or empty ' +
    'tag list clears a text field or tags. lastSeen, lastContactedDate and reachedAt hand-correct ' +
    'the activity stamps (an empty string clears one); the audit entry keeps their old values. ' +
    'Writes an mcp_audit_logs entry.',
  inputSchema: UpdateContactInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = UpdateContactInput.parse(args);
    const patch: FirestoreData = {};

    if (input.name !== undefined) {
      patch.name = input.name.trim();
      patch.initials = initialsOf(input.name);
    }
    if (input.email !== undefined) patch.email = input.email.trim();
    if (input.phone !== undefined) patch.phone = input.phone.trim();
    if (input.location !== undefined) patch.location = input.location.trim();
    if (input.stage !== undefined) patch.stage = input.stage.trim();
    if (input.notes !== undefined) patch.notes = input.notes;
    if (input.tags !== undefined) patch.tags = normalizeTags(input.tags);
    if (input.spiritualBackground !== undefined) {
      patch.spiritualBackground = input.spiritualBackground;
    }
    if (input.metVia !== undefined) patch.metVia = input.metVia;
    if (input.inChurchLife !== undefined) patch.inChurchLife = input.inChurchLife;
    if (input.isStudent !== undefined) patch.isStudent = input.isStudent;
    applyProfileFields(patch, input);
    for (const field of ACTIVITY_STAMP_FIELDS) {
      const value = input[field];
      if (value !== undefined) patch[field] = value === '' ? null : value;
    }

    const changed = Object.keys(patch);
    const stampsChanged = ACTIVITY_STAMP_FIELDS.filter((field) => field in patch);
    if (changed.length > 0) {
      patch.updatedAt = new Date().toISOString();
      if (input.updatedById) patch.updatedBy = input.updatedById;
      if (input.updatedByName) patch.updatedByName = input.updatedByName;
    }

    let before: Record<string, unknown> | undefined;
    const merged = await ctx.backend.runTransaction(async (tx) => {
      const current = await tx.get(`contacts/${input.contactId}`);
      if (!current) throw new Error(`No contact with id "${input.contactId}".`);
      if (patch.carers !== undefined) patch.visibleTo = visibleToOf({ ...current.data, ...patch });
      if (stampsChanged.length > 0) {
        before = Object.fromEntries(stampsChanged.map((field) => [field, current.data[field] ?? null]));
      }
      if (changed.length > 0) tx.update(`contacts/${input.contactId}`, patch);
      return { ...current.data, ...patch };
    });

    await appendAudit(ctx.backend, ctx, {
      tool: 'update_contact',
      action: 'update',
      targetType: 'contact',
      targetId: input.contactId,
      summary: changed.length ? `Updated ${changed.join(', ')}` : 'No fields changed',
      changes: {
        ...Object.fromEntries(changed.map((key) => [key, patch[key]])),
        ...(before ? { before } : {}),
      },
    });

    return json({
      ok: true,
      contactId: input.contactId,
      contact: normalizeContact({ id: input.contactId, data: merged }),
    });
  },
};

const LogInteractionInput = z.object({
  contactId: z.string().trim().min(1),
  content: z.string().trim().min(1).max(10000).describe('What was said or done.'),
  type: z.enum(INTERACTION_TYPES).default('chat'),
  dateTime: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .optional()
    .describe('ISO date or datetime of the interaction. Defaults to now.'),
  byId: z.string().trim().max(128).optional().describe('Firebase uid of the teammate who reached them.'),
  byName: z.string().trim().max(128).optional().describe('Display name for the teammate.'),
  groupId: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .optional()
    .describe(
      'Ties several entries into one moment, e.g. a visit to a household logged as one call per person. ' +
        'The app groups them on the Visits page.'
    ),
});

const logInteraction: ToolDef = {
  name: 'log_interaction',
  title: 'Log an interaction',
  description:
    'Append an interaction to a person\'s conversation history in one transaction with the contact\'s ' +
    'derived activity stamps (lastSeen, lastContactedBy, reachedAt). Kind `visit` is going to where they ' +
    'live: log several people with the same groupId and they read as one visit. Writes an mcp_audit_logs entry.',
  inputSchema: LogInteractionInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  async run(ctx, args) {
    const input = LogInteractionInput.parse(args);
    const contact = await ctx.backend.getDoc(`contacts/${input.contactId}`);
    if (!contact) throw new Error(`No contact with id "${input.contactId}".`);

    const contactName = asString(contact.data.name);
    const dateTime = input.dateTime?.trim() || new Date().toISOString();
    const authorName = input.byName?.trim() || ctx.actor;
    const authorId = input.byId?.trim() || null;
    const interactionId = crypto.randomUUID();
    const content = input.content.trim();

    const stamp = {
      lastSeen: dateTime,
      lastContactedDate: dateTime,
      lastContactedBy: authorName,
      lastContactedById: authorId,
      hasNewActivity: true,
      reachedAt: dateTime,
      updatedAt: new Date().toISOString(),
      updatedBy: authorId,
      updatedByName: authorName,
    };

    await ctx.backend.runTransaction(async (tx) => {
      const current = await tx.get(`contacts/${input.contactId}`);
      if (!current) throw new Error(`No contact with id "${input.contactId}".`);
      tx.set(`contacts/${input.contactId}/interactions/${interactionId}`, {
        userId: authorId ?? ctx.actor,
        userName: authorName,
        userPhoto: '',
        contactId: input.contactId,
        contactName,
        content,
        dateTime,
        type: input.type,
        ...(input.groupId ? { groupId: input.groupId } : {}),
        createdAt: ctx.backend.serverTimestamp(),
      });
      tx.update(`contacts/${input.contactId}`, stamp);
    });

    await appendAudit(ctx.backend, ctx, {
      tool: 'log_interaction',
      action: 'create',
      targetType: 'interaction',
      targetId: interactionId,
      summary: `Logged ${input.type} with ${contactName || input.contactId}`,
      changes: { contactId: input.contactId, type: input.type, dateTime },
    });

    return json({
      ok: true,
      interactionId,
      contactId: input.contactId,
      contactName,
      type: input.type,
      dateTime,
    });
  },
};

const ListInteractionsInput = z.object({
  contactId: z.string().trim().min(1).optional().describe('Only this person. Omit to read across everyone.'),
  type: z.enum(INTERACTION_TYPES).optional(),
  byId: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Only interactions this teammate (uid) had: the named reacher, else the logger.'),
  from: z.string().regex(DATE_PATTERN).optional().describe('Inclusive start day of dateTime (YYYY-MM-DD).'),
  to: z.string().regex(DATE_PATTERN).optional().describe('Inclusive end day of dateTime (YYYY-MM-DD).'),
  query: z.string().trim().min(1).optional().describe('Free-text filter over the content.'),
  sortDirection: z.enum(['asc', 'desc']).default('desc'),
  limit: z.number().int().min(1).max(1000).default(100),
  contentChars: z
    .number()
    .int()
    .min(0)
    .max(20000)
    .default(500)
    .describe('Truncate each content to this many characters (0 returns the whole text).'),
});

const listInteractions: ToolDef = {
  name: 'list_interactions',
  title: 'List interactions',
  description:
    'Read the interaction log (chats, emails, calls, meetings, visits), for one person or across everyone, ' +
    'filtered by type, teammate, date range and text. Each row carries the person\'s id and name. ' +
    'For counts and report numbers use interaction_stats instead of paging through rows.',
  inputSchema: ListInteractionsInput.shape,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = ListInteractionsInput.parse(args);
    const { interactions: all, scanLimitReached } = await fetchInteractions(ctx.backend, input.contactId);
    let interactions = all;

    if (input.type) interactions = interactions.filter((row) => row.type === input.type);
    if (input.byId) interactions = interactions.filter((row) => row.byId === input.byId);
    if (input.from) interactions = interactions.filter((row) => dayOf(row.dateTime) >= input.from!);
    if (input.to) {
      interactions = interactions.filter((row) => {
        const day = dayOf(row.dateTime);
        return day !== '' && day <= input.to!;
      });
    }
    if (input.query) {
      const terms = input.query.toLowerCase().split(/\s+/).filter(Boolean);
      interactions = interactions.filter((row) => {
        const haystack = textOf(row.content);
        return terms.every((term) => haystack.includes(term));
      });
    }

    const factor = input.sortDirection === 'desc' ? -1 : 1;
    interactions.sort((left, right) => (timeOf(left.dateTime) - timeOf(right.dateTime)) * factor);

    const names = new Map<string, string>();
    if (input.contactId) {
      const name = await contactNameOf(ctx.backend, input.contactId);
      if (name) names.set(input.contactId, name);
    } else {
      for (const doc of await fetchContacts(ctx.backend)) names.set(doc.id, asString(doc.data.name));
    }

    const page = interactions.slice(0, input.limit).map((row) => {
      const content = truncate(asString(row.content), input.contentChars);
      return {
        ...row,
        contactName: names.get(asString(row.contactId)) || asString(row.contactName) || null,
        content: content.text,
        contentTruncated: content.truncated,
      };
    });

    return json({
      total: interactions.length,
      returned: page.length,
      limit: input.limit,
      scanLimitReached,
      interactions: page,
    });
  },
};

const InteractionStatsInput = z.object({
  from: z.string().regex(DATE_PATTERN).optional().describe('Window start (YYYY-MM-DD), e.g. the first day of the semester.'),
  to: z.string().regex(DATE_PATTERN).optional().describe('Window end (YYYY-MM-DD). Defaults to asOf.'),
  asOf: z.string().regex(DATE_PATTERN).optional().describe('The day "quiet" is measured from. Defaults to today (UTC).'),
  types: z
    .array(z.enum(INTERACTION_TYPES))
    .min(1)
    .optional()
    .describe('Which interaction types count, e.g. ["meeting"]. Defaults to every type.'),
  byId: z.string().trim().min(1).optional().describe('Only interactions this teammate (uid) had.'),
  stage: z.string().trim().min(1).optional().describe('Only people in this stage.'),
  isStudent: z.boolean().optional().describe('true: only students; false: only non-students.'),
  contactIds: z.array(z.string().trim().min(1)).max(500).optional().describe('Only these people.'),
  quietDays: z.number().int().min(1).max(365).default(30).describe('No contact for more than this many days counts as gone quiet.'),
  steadyMaxGapDays: z
    .number()
    .int()
    .min(1)
    .max(120)
    .default(21)
    .describe('Steady means at least two contacts in the window and no gap longer than this, up to the window end.'),
  peopleLimit: z.number().int().min(0).max(1000).default(100).describe('How many per-person rows to return (0 for none).'),
});

const interactionStats: ToolDef = {
  name: 'interaction_stats',
  title: 'Interaction report numbers',
  description:
    'Report numbers computed from the interaction log for a set of people over a date window: contacts per ' +
    'person (0, 1, 2-3, 4+), steady people (met at least every steadyMaxGapDays), follow-up speed (days from ' +
    'first contact to the next one on a later day, for people first contacted in the window), people gone quiet (no contact in ' +
    'quietDays as of asOf), and weekly load by type. Days are the YYYY-MM-DD part of each dateTime.',
  inputSchema: InteractionStatsInput.shape,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = InteractionStatsInput.parse(args);
    const asOf = input.asOf ?? todayDay();
    const windowEnd = input.to ?? asOf;
    const windowStart = input.from ?? '';

    let people = (await fetchContacts(ctx.backend)).map(normalizeContact);
    if (input.stage) {
      const wanted = input.stage.toLowerCase();
      people = people.filter((person) => asString(person.stage).toLowerCase() === wanted);
    }
    if (input.isStudent !== undefined) {
      people = people.filter((person) => (person.isStudent === true) === input.isStudent);
    }
    if (input.contactIds) {
      const wanted = new Set(input.contactIds);
      people = people.filter((person) => wanted.has(asString(person.id)));
    }

    const { interactions, scanLimitReached } = await fetchInteractions(ctx.backend);
    const types = input.types ? new Set<string>(input.types) : null;
    const daysByPerson = new Map<string, string[]>();
    for (const person of people) daysByPerson.set(asString(person.id), []);
    const counted: { day: string; type: string }[] = [];

    for (const row of interactions) {
      const days = daysByPerson.get(asString(row.contactId));
      if (!days) continue;
      if (types && !types.has(asString(row.type))) continue;
      if (input.byId && row.byId !== input.byId) continue;
      const day = dayOf(row.dateTime);
      if (!DATE_PATTERN.test(day) || day > asOf) continue;
      days.push(day);
      if (day >= windowStart && day <= windowEnd) counted.push({ day, type: asString(row.type) });
    }

    const buckets = { none: 0, one: 0, twoToThree: 0, fourPlus: 0 };
    const followUpDays: number[] = [];
    let firstContactedInWindow = 0;
    let noSecondContactYet = 0;
    let steady = 0;
    const quiet: Record<string, unknown>[] = [];
    let neverContacted = 0;
    const rows: Record<string, unknown>[] = [];

    for (const person of people) {
      const all = (daysByPerson.get(asString(person.id)) ?? []).sort();
      const inWindow = all.filter((day) => day >= windowStart && day <= windowEnd);

      if (inWindow.length === 0) buckets.none++;
      else if (inWindow.length === 1) buckets.one++;
      else if (inWindow.length <= 3) buckets.twoToThree++;
      else buckets.fourPlus++;

      let firstToSecondDays: number | null = null;
      const first = all[0];
      if (first && first >= windowStart && first <= windowEnd) {
        firstContactedInWindow++;
        const second = all.find((day, index) => index > 0 && day > first);
        if (second) {
          firstToSecondDays = daysBetween(first, second);
          followUpDays.push(firstToSecondDays);
        } else {
          noSecondContactYet++;
        }
      }

      let maxGapDays: number | null = null;
      if (inWindow.length >= 2) {
        maxGapDays = daysBetween(inWindow[inWindow.length - 1]!, windowEnd);
        for (let index = 1; index < inWindow.length; index++) {
          maxGapDays = Math.max(maxGapDays, daysBetween(inWindow[index - 1]!, inWindow[index]!));
        }
      }
      const isSteady = maxGapDays !== null && maxGapDays <= input.steadyMaxGapDays;
      if (isSteady) steady++;

      const last = all[all.length - 1] ?? null;
      const daysSinceLast = last ? daysBetween(last, asOf) : null;
      if (!last) neverContacted++;
      else if (daysSinceLast! > input.quietDays) {
        quiet.push({ id: person.id, name: person.name, stage: person.stage, lastContact: last, daysSinceLast });
      }

      rows.push({
        id: person.id,
        name: person.name,
        stage: person.stage,
        contactsInWindow: inWindow.length,
        firstContact: first ?? null,
        lastContact: last,
        daysSinceLast,
        firstToSecondDays,
        maxGapDays,
        steady: isSteady,
      });
    }

    const weekly = new Map<string, { total: number; byType: Record<string, number> }>();
    for (const { day, type } of counted) {
      const week = weekStartOf(day);
      const entry = weekly.get(week) ?? { total: 0, byType: {} };
      entry.total++;
      entry.byType[type] = (entry.byType[type] ?? 0) + 1;
      weekly.set(week, entry);
    }
    const weeks = [...weekly.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([weekStart, entry]) => ({ weekStart, ...entry }));

    quiet.sort((left, right) => Number(right.daysSinceLast) - Number(left.daysSinceLast));
    rows.sort((left, right) => Number(right.contactsInWindow) - Number(left.contactsInWindow));
    const average = followUpDays.length
      ? Math.round((followUpDays.reduce((sum, days) => sum + days, 0) / followUpDays.length) * 10) / 10
      : null;

    return json({
      window: { from: input.from ?? null, to: windowEnd, asOf },
      people: people.length,
      interactionsCounted: counted.length,
      scanLimitReached,
      contactsPerPerson: buckets,
      steady: { count: steady, maxGapDays: input.steadyMaxGapDays },
      followUp: {
        firstContactedInWindow,
        withSecondContact: followUpDays.length,
        noSecondContactYet,
        medianDays: median(followUpDays),
        averageDays: average,
        withinSevenDays: followUpDays.filter((days) => days <= 7).length,
      },
      quiet: { days: input.quietDays, count: quiet.length, neverContacted, people: quiet.slice(0, input.peopleLimit) },
      weeklyLoad: {
        weeks: weeks.length,
        averagePerWeek: weeks.length ? Math.round((counted.length / weeks.length) * 10) / 10 : 0,
        byWeek: weeks,
      },
      perPerson: rows.slice(0, input.peopleLimit),
    });
  },
};

const UpdateInteractionInput = z
  .object({
    contactId: z.string().trim().min(1),
    interactionId: z.string().trim().min(1),
    content: z.string().trim().min(1).max(10000).optional(),
    dateTime: z.string().trim().min(1).max(64).optional().describe('ISO date or datetime.'),
    type: z.enum(INTERACTION_TYPES).optional(),
  })
  .refine((input) => input.content !== undefined || input.dateTime !== undefined || input.type !== undefined, {
    message: 'Give at least one of content, dateTime or type.',
  });

const updateInteraction: ToolDef = {
  name: 'update_interaction',
  title: 'Edit an interaction',
  description:
    'Edit an interaction\'s content, dateTime or type: the same fields the app lets a person edit. ' +
    'The person\'s activity stamps are left alone, as in the app. Writes an mcp_audit_logs entry.',
  inputSchema: UpdateInteractionInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = UpdateInteractionInput.parse(args);
    const path = `contacts/${input.contactId}/interactions/${input.interactionId}`;
    const patch: FirestoreData = {};
    if (input.content !== undefined) patch.content = input.content.trim();
    if (input.dateTime !== undefined) patch.dateTime = input.dateTime.trim();
    if (input.type !== undefined) patch.type = input.type;

    const merged = await ctx.backend.runTransaction(async (tx) => {
      const current = await tx.get(path);
      if (!current) throw new Error(`No interaction "${input.interactionId}" on contact "${input.contactId}".`);
      tx.update(path, patch);
      return { ...current.data, ...patch };
    });

    await appendAudit(ctx.backend, ctx, {
      tool: 'update_interaction',
      action: 'update',
      targetType: 'interaction',
      targetId: input.interactionId,
      summary: `Updated ${Object.keys(patch).join(', ')}`,
      changes: { contactId: input.contactId, ...patch },
    });

    return json({
      ok: true,
      interaction: normalizeInteraction({ id: input.interactionId, data: merged }, input.contactId),
    });
  },
};

const DeleteInteractionInput = z.object({
  contactId: z.string().trim().min(1),
  interactionId: z.string().trim().min(1),
});

const deleteInteraction: ToolDef = {
  name: 'delete_interaction',
  title: 'Delete an interaction',
  description:
    'Delete one interaction from a person\'s log. The full record is kept in the mcp_audit_logs entry so it ' +
    'can be restored by hand. The person\'s activity stamps are left alone, as in the app.',
  inputSchema: DeleteInteractionInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  async run(ctx, args) {
    const input = DeleteInteractionInput.parse(args);
    const path = `contacts/${input.contactId}/interactions/${input.interactionId}`;
    const before = await ctx.backend.runTransaction(async (tx) => {
      const current = await tx.get(path);
      if (!current) throw new Error(`No interaction "${input.interactionId}" on contact "${input.contactId}".`);
      tx.delete(path);
      return current.data;
    });

    await appendAudit(ctx.backend, ctx, {
      tool: 'delete_interaction',
      action: 'delete',
      targetType: 'interaction',
      targetId: input.interactionId,
      summary: `Deleted ${asString(before.type, 'chat')} from ${asString(before.dateTime)} on ${input.contactId}`,
      changes: { path, before },
    });

    return json({ ok: true, deleted: path });
  },
};

const DeleteContactInput = z.object({
  contactId: z.string().trim().min(1),
  confirmName: z
    .string()
    .trim()
    .min(1)
    .describe('The person\'s current name, exactly as get_contact returns it (case-insensitive). A mismatch is refused.'),
});

const deleteContact: ToolDef = {
  name: 'delete_contact',
  title: 'Delete a person',
  description:
    'Delete a person record, as the app\'s Delete action does: their interaction log and other references are ' +
    'left as they are. To merge a duplicate instead, use Combine contacts in the app, which moves history ' +
    'and can be undone. The full record is kept in the mcp_audit_logs entry. Refused while the person is in ' +
    'an unfinished combine.',
  inputSchema: DeleteContactInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  async run(ctx, args) {
    const input = DeleteContactInput.parse(args);
    const path = `contacts/${input.contactId}`;

    const unfinished = [
      ...(await ctx.backend.getDocsWhere('combineRecords', 'status', 'pending', 500)),
      ...(await ctx.backend.getDocsWhere('combineRecords', 'status', 'undoing', 500)),
    ];
    if (unfinished.some((record) => [record.data.keptId, record.data.combinedInId].includes(input.contactId))) {
      throw new Error('This person is in an unfinished combine. Finish or undo it in the app first.');
    }

    const [interactions, prayers, tasks] = await Promise.all([
      ctx.backend.listCollection(`${path}/interactions`, { limit: MAX_INTERACTION_SCAN }),
      ctx.backend.getDocsWhere('prayers', 'contactId', input.contactId, MAX_SCAN),
      ctx.backend.getDocsWhere('tasks', 'contactId', input.contactId, MAX_SCAN),
    ]);

    const before = await ctx.backend.runTransaction(async (tx) => {
      const current = await tx.get(path);
      if (!current) throw new Error(`No contact with id "${input.contactId}".`);
      const name = asString(current.data.name);
      if (name.trim().toLowerCase() !== input.confirmName.trim().toLowerCase()) {
        throw new Error(`confirmName "${input.confirmName}" does not match this person's name "${name}".`);
      }
      tx.delete(path);
      return current.data;
    });

    const leftBehind = {
      interactions: interactions.length,
      prayers: prayers.length,
      tasks: tasks.length,
    };
    await appendAudit(ctx.backend, ctx, {
      tool: 'delete_contact',
      action: 'delete',
      targetType: 'contact',
      targetId: input.contactId,
      summary: `Deleted ${asString(before.name)}`,
      changes: { before, leftBehind },
    });

    return json({ ok: true, deleted: input.contactId, name: asString(before.name), leftBehind });
  },
};

const FindDuplicateContactsInput = z.object({
  limit: z.number().int().min(1).max(500).default(50),
});

function normalizeEmail(value: unknown): string {
  return asString(value).trim().toLowerCase();
}

function normalizePhone(value: unknown): string {
  return asString(value).replace(/\D/g, '');
}

const findDuplicateContacts: ToolDef = {
  name: 'find_duplicate_contacts',
  title: 'Find duplicate people',
  description:
    'Pairs of people who look like the same person, by the app\'s Combine contacts rule: same email, then ' +
    'same phone (digits only), then exactly the same name. Pairs marked Not the same person are skipped, and ' +
    'each person is paired at most once. The suggested kept record has more interactions, then is older. ' +
    'Combine them in the app (Combine contacts), which moves their history and can be undone.',
  inputSchema: FindDuplicateContactsInput.shape,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = FindDuplicateContactsInput.parse(args);
    const contacts = (await fetchContacts(ctx.backend)).map(normalizeContact);
    const marked = new Set(
      (await ctx.backend.listCollection('notSamePersonMarks', { limit: MAX_SCAN })).map((doc) => doc.id)
    );
    const interactionCounts = new Map<string, number>();
    for (const row of (await fetchInteractions(ctx.backend)).interactions) {
      const id = asString(row.contactId);
      interactionCounts.set(id, (interactionCounts.get(id) ?? 0) + 1);
    }

    const reasonFor = (a: Record<string, unknown>, b: Record<string, unknown>): string | null => {
      const emailA = normalizeEmail(a.email);
      if (emailA && emailA === normalizeEmail(b.email)) return 'Matching email';
      const phoneA = normalizePhone(a.phone);
      if (phoneA && phoneA === normalizePhone(b.phone)) return 'Matching phone';
      const nameA = asString(a.name).trim().toLowerCase();
      if (nameA && nameA === asString(b.name).trim().toLowerCase()) return 'Matching name';
      return null;
    };
    const summary = (person: Record<string, unknown>) => ({
      id: person.id,
      name: person.name,
      email: person.email,
      phone: person.phone,
      stage: person.stage,
      createdAt: person.createdAt ?? null,
      interactions: interactionCounts.get(asString(person.id)) ?? 0,
    });

    const pairs: Record<string, unknown>[] = [];
    const claimed = new Set<string>();
    for (let i = 0; i < contacts.length; i++) {
      const a = contacts[i]!;
      const aId = asString(a.id);
      if (claimed.has(aId)) continue;
      for (let j = i + 1; j < contacts.length; j++) {
        const b = contacts[j]!;
        const bId = asString(b.id);
        if (claimed.has(bId) || marked.has([aId, bId].sort().join('|'))) continue;
        const reason = reasonFor(a, b);
        if (!reason) continue;
        const scoreA = interactionCounts.get(aId) ?? 0;
        const scoreB = interactionCounts.get(bId) ?? 0;
        const timeA = timeOf(a.createdAt);
        const timeB = timeOf(b.createdAt);
        const keepB = scoreA !== scoreB ? scoreB > scoreA : timeB !== 0 && (timeA === 0 || timeB < timeA);
        pairs.push({
          reason,
          suggestedKeep: summary(keepB ? b : a),
          suggestedCombineIn: summary(keepB ? a : b),
        });
        claimed.add(aId);
        claimed.add(bId);
        break;
      }
    }

    return json({ total: pairs.length, returned: Math.min(pairs.length, input.limit), pairs: pairs.slice(0, input.limit) });
  },
};

// ─── Tasks ──────────────────────────────────────────────────────────────────

const ListTasksInput = z.object({
  status: z.enum(['pending', 'completed', 'canceled']).optional(),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  assigneeId: z.string().trim().min(1).optional(),
  contactId: z.string().trim().min(1).optional(),
  createdById: z.string().trim().min(1).optional().describe('Only to-dos this teammate (uid) made.'),
  dueFrom: z.string().regex(DATE_PATTERN).optional().describe('Due on or after (YYYY-MM-DD). Undated to-dos are excluded.'),
  dueTo: z.string().regex(DATE_PATTERN).optional().describe('Due on or before (YYYY-MM-DD). Undated to-dos are excluded.'),
  query: z.string().trim().min(1).optional().describe('Free-text filter over title and contact name.'),
  limit: z.number().int().min(1).max(500).default(50),
});

const listTasks: ToolDef = {
  name: 'list_tasks',
  title: 'List to-dos',
  description:
    'List to-dos from the shared tasks collection with optional status, priority, assignee, creator, person, ' +
    'due-date range and free-text filters. Soonest due date first, undated last.',
  inputSchema: ListTasksInput.shape,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = ListTasksInput.parse(args);
    const docs = await ctx.backend.listCollection('tasks', { limit: MAX_SCAN });
    let tasks = docs.map(normalizeTask);

    if (input.status) tasks = tasks.filter((task) => asString(task.status) === input.status);
    if (input.priority) tasks = tasks.filter((task) => asString(task.priority) === input.priority);
    if (input.assigneeId) {
      tasks = tasks.filter((task) => asString(task.assigneeId) === input.assigneeId);
    }
    if (input.contactId) {
      tasks = tasks.filter((task) => asString(task.contactId) === input.contactId);
    }
    if (input.createdById) {
      tasks = tasks.filter((task) => asString(task.createdById) === input.createdById);
    }
    if (input.dueFrom || input.dueTo) {
      tasks = tasks.filter((task) => {
        const due = dayOf(task.dueDate);
        if (!DATE_PATTERN.test(due)) return false;
        if (input.dueFrom && due < input.dueFrom) return false;
        if (input.dueTo && due > input.dueTo) return false;
        return true;
      });
    }
    if (input.query) {
      const terms = input.query.toLowerCase().split(/\s+/).filter(Boolean);
      tasks = tasks.filter((task) => {
        const haystack = textOf({ title: task.title, contactName: task.contactName });
        return terms.every((term) => haystack.includes(term));
      });
    }

    tasks.sort((left, right) => {
      const leftDue = dayOf(left.dueDate);
      const rightDue = dayOf(right.dueDate);
      if (!leftDue && !rightDue) return timeOf(right.createdAt) - timeOf(left.createdAt);
      if (!leftDue) return 1;
      if (!rightDue) return -1;
      if (leftDue === rightDue) return timeOf(right.createdAt) - timeOf(left.createdAt);
      return leftDue.localeCompare(rightDue);
    });

    return json({
      total: tasks.length,
      returned: Math.min(tasks.length, input.limit),
      limit: input.limit,
      tasks: tasks.slice(0, input.limit),
    });
  },
};

const CreateTaskInput = z.object({
  title: z.string().trim().min(1).max(500),
  dueDate: z
    .string()
    .trim()
    .max(40)
    .nullable()
    .default(null)
    .describe('YYYY-MM-DD (or ISO datetime). null means undated.'),
  priority: z.enum(['low', 'medium', 'high']).default('medium'),
  contactId: z.string().trim().min(1).optional().describe('Link the to-do to a person.'),
  assigneeId: z.string().trim().max(128).optional(),
  assigneeName: z.string().trim().max(128).optional(),
  createdById: z.string().trim().max(128).optional(),
  createdByName: z.string().trim().max(128).optional(),
});

const createTask: ToolDef = {
  name: 'create_task',
  title: 'Create a to-do',
  description:
    'Create a to-do, optionally linked to a person and assigned to a teammate. Resolves the person\'s ' +
    'name for denormalised display and writes an mcp_audit_logs entry.',
  inputSchema: CreateTaskInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  async run(ctx, args) {
    const input = CreateTaskInput.parse(args);
    const contactName = input.contactId
      ? await contactNameOf(ctx.backend, input.contactId)
      : null;

    const payload: FirestoreData = {
      title: input.title.trim(),
      dueDate: input.dueDate,
      priority: input.priority,
      status: 'pending',
      contactId: input.contactId ?? null,
      contactName,
      assigneeId: input.assigneeId ?? null,
      assigneeName: input.assigneeName ?? null,
      createdById: input.createdById ?? null,
      createdByName: input.createdByName ?? null,
      createdAt: ctx.backend.serverTimestamp(),
    };

    const id = await ctx.backend.addDoc('tasks', payload);
    await appendAudit(ctx.backend, ctx, {
      tool: 'create_task',
      action: 'create',
      targetType: 'task',
      targetId: id,
      summary: `Created to-do "${payload.title}"`,
      changes: { priority: payload.priority, dueDate: payload.dueDate, contactId: payload.contactId },
    });

    const created = await ctx.backend.getDoc(`tasks/${id}`);
    return json({
      ok: true,
      taskId: id,
      task: created ? normalizeTask(created) : { id, ...asRecord(payload) },
    });
  },
};

const UpdateTaskInput = z.object({
  taskId: z.string().trim().min(1),
  title: z.string().trim().min(1).max(500).optional(),
  dueDate: z.string().trim().max(40).nullable().optional().describe('null clears the due date.'),
  priority: z.enum(['low', 'medium', 'high']).optional(),
  status: z.enum(['pending', 'completed', 'canceled']).optional(),
  contactId: z.string().trim().min(1).nullable().optional().describe('null unlinks the person.'),
  assigneeId: z.string().trim().max(128).nullable().optional(),
  assigneeName: z.string().trim().max(128).nullable().optional(),
});

const updateTask: ToolDef = {
  name: 'update_task',
  title: 'Update a to-do',
  description:
    'Update or complete a to-do. Only the fields you pass change; null clears a nullable field. ' +
    'Writes an mcp_audit_logs entry.',
  inputSchema: UpdateTaskInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = UpdateTaskInput.parse(args);
    const patch: FirestoreData = {};

    if (input.title !== undefined) patch.title = input.title.trim();
    if (input.dueDate !== undefined) patch.dueDate = input.dueDate;
    if (input.priority !== undefined) patch.priority = input.priority;
    if (input.status !== undefined) patch.status = input.status;
    if (input.assigneeId !== undefined) patch.assigneeId = input.assigneeId;
    if (input.assigneeName !== undefined) patch.assigneeName = input.assigneeName;
    if (input.contactId !== undefined) {
      patch.contactId = input.contactId;
      patch.contactName = input.contactId
        ? await contactNameOf(ctx.backend, input.contactId)
        : null;
    }

    const merged = await ctx.backend.runTransaction(async (tx) => {
      const current = await tx.get(`tasks/${input.taskId}`);
      if (!current) throw new Error(`No task with id "${input.taskId}".`);
      if (Object.keys(patch).length > 0) tx.update(`tasks/${input.taskId}`, patch);
      return { ...current.data, ...patch };
    });

    const changed = Object.keys(patch);

    await appendAudit(ctx.backend, ctx, {
      tool: 'update_task',
      action: 'update',
      targetType: 'task',
      targetId: input.taskId,
      summary: changed.length ? `Updated ${changed.join(', ')}` : 'No fields changed',
      changes: Object.fromEntries(changed.map((key) => [key, patch[key]])),
    });

    return json({
      ok: true,
      taskId: input.taskId,
      task: normalizeTask({ id: input.taskId, data: merged }),
    });
  },
};

const GetTaskInput = z.object({ taskId: z.string().trim().min(1) });

const getTask: ToolDef = {
  name: 'get_task',
  title: 'Get one to-do',
  description: 'Fetch one to-do by id.',
  inputSchema: GetTaskInput.shape,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = GetTaskInput.parse(args);
    const task = await ctx.backend.getDoc(`tasks/${input.taskId}`);
    if (!task) throw new Error(`No task with id "${input.taskId}".`);
    return json({ task: normalizeTask(task) });
  },
};

const DeleteTaskInput = z.object({ taskId: z.string().trim().min(1) });

const deleteTask: ToolDef = {
  name: 'delete_task',
  title: 'Delete a to-do',
  description:
    'Delete a to-do, as the app\'s delete does. To close one out, prefer update_task with status ' +
    '"completed" or "canceled". The full record is kept in the mcp_audit_logs entry.',
  inputSchema: DeleteTaskInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  async run(ctx, args) {
    const input = DeleteTaskInput.parse(args);
    const path = `tasks/${input.taskId}`;
    const before = await ctx.backend.runTransaction(async (tx) => {
      const current = await tx.get(path);
      if (!current) throw new Error(`No task with id "${input.taskId}".`);
      tx.delete(path);
      return current.data;
    });

    await appendAudit(ctx.backend, ctx, {
      tool: 'delete_task',
      action: 'delete',
      targetType: 'task',
      targetId: input.taskId,
      summary: `Deleted to-do "${asString(before.title)}"`,
      changes: { before },
    });

    return json({ ok: true, deleted: input.taskId });
  },
};

// ─── Gatherings ─────────────────────────────────────────────────────────────

const ListGatheringsInput = z.object({
  from: z.string().regex(DATE_PATTERN).optional().describe('Inclusive start date (YYYY-MM-DD).'),
  to: z.string().regex(DATE_PATTERN).optional().describe('Inclusive end date (YYYY-MM-DD).'),
  includeCancelled: z.boolean().default(false),
  rhythmId: z.string().trim().min(1).optional().describe('Only occasions of this Rhythm.'),
  contactId: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Only gatherings where this person was marked present or absent, or is on the occasion\'s own roster.'),
  sortDirection: z.enum(['asc', 'desc']).default('asc'),
  limit: z.number().int().min(1).max(200).default(50),
});

const listGatherings: ToolDef = {
  name: 'list_gatherings',
  title: 'List gatherings',
  description:
    'List gatherings and Rhythm occasions from the events collection, with an inclusive date range, ' +
    'Rhythm and person filters, and cancelled occasions excluded by default. The person filter reads ' +
    'attendance marks and the occasion\'s own roster, not the Rhythm\'s standing roster.',
  inputSchema: ListGatheringsInput.shape,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = ListGatheringsInput.parse(args);
    const docs = await ctx.backend.listCollection('events', { limit: MAX_SCAN });
    let gatherings = docs.map(normalizeGathering);

    if (!input.includeCancelled) {
      gatherings = gatherings.filter((gathering) => gathering.cancelled !== true);
    }
    if (input.from) gatherings = gatherings.filter((gathering) => dayOf(gathering.date) >= input.from!);
    if (input.to) gatherings = gatherings.filter((gathering) => dayOf(gathering.date) <= input.to!);
    if (input.rhythmId) {
      gatherings = gatherings.filter((gathering) => asString(gathering.rhythmId) === input.rhythmId);
    }
    if (input.contactId) {
      gatherings = gatherings.filter((gathering) => {
        const attendance = (gathering.attendance ?? {}) as { present?: unknown; absent?: unknown };
        return [attendance.present, attendance.absent, gathering.roster, gathering.rosterOverride].some((list) =>
          asStringArray(list).includes(input.contactId!)
        );
      });
    }

    gatherings.sort((left, right) => {
      const factor = input.sortDirection === 'desc' ? -1 : 1;
      const byDate = dayOf(left.date).localeCompare(dayOf(right.date));
      if (byDate !== 0) return byDate * factor;
      return (Number(left.order ?? 0) - Number(right.order ?? 0)) * factor;
    });

    return json({
      total: gatherings.length,
      returned: Math.min(gatherings.length, input.limit),
      limit: input.limit,
      gatherings: gatherings.slice(0, input.limit),
    });
  },
};

const GetGatheringInput = z.object({
  gatheringId: z.string().trim().min(1).describe('Firestore document id from the events collection.'),
});

const getGathering: ToolDef = {
  name: 'get_gathering',
  title: 'Get one gathering',
  description:
    'Fetch one gathering with its attendance summary, the resolved roster, and the parent Rhythm when ' +
    'the occasion belongs to one.',
  inputSchema: GetGatheringInput.shape,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = GetGatheringInput.parse(args);
    const gathering = await ctx.backend.getDoc(`events/${input.gatheringId}`);
    if (!gathering) throw new Error(`No gathering with id "${input.gatheringId}".`);

    const data = asRecord(gathering.data);
    const rhythmId = asString(data.rhythmId) || null;
    const rhythm = rhythmId ? await ctx.backend.getDoc(`rhythms/${rhythmId}`) : null;
    const rhythmData = rhythm ? asRecord(rhythm.data) : null;

    const attendance = data.attendance as
      | { present?: unknown; absent?: unknown }
      | undefined;
    const present = asStringArray(attendance?.present);
    const absent = asStringArray(attendance?.absent);
    const roster = asStringArray(
      data.rosterOverride ?? data.roster ?? rhythmData?.roster ?? []
    );

    return json({
      gathering: normalizeGathering(gathering),
      name: asString(data.name) || asString(rhythmData?.name),
      location: asString(data.location) || asString(rhythmData?.location) || null,
      roster,
      attendance: { present, absent, presentCount: present.length, absentCount: absent.length },
      rhythm: rhythm
        ? { id: rhythm.id, ...rhythmData }
        : null,
    });
  },
};

// Gathering writes mirror the app's own: an occasion lives in `events`, a
// Rhythm's occasion carries `rhythmId` and takes its name from the Rhythm, and
// attendance is the occasion's `attendance: { present, absent }` (#958).

/** An occasion's attendance, or, for an occasion marked before #958 and not
 *  yet moved, the marks still kept on each person (`contact.attendance`). */
async function currentAttendance(
  backend: FirestoreBackend,
  gatheringId: string,
  data: FirestoreData
): Promise<{ present: string[]; absent: string[] }> {
  const stored = data.attendance as { present?: unknown; absent?: unknown } | undefined;
  if (stored !== undefined && stored !== null) {
    return { present: asStringArray(stored.present), absent: asStringArray(stored.absent) };
  }
  const present: string[] = [];
  const absent: string[] = [];
  for (const contact of await backend.listCollection('contacts', { limit: MAX_SCAN })) {
    const legacy = asRecord(contact.data.attendance)[gatheringId];
    if (legacy === undefined || legacy === null || legacy === false) continue;
    if (legacy === 'absent') absent.push(contact.id);
    else present.push(contact.id);
  }
  return { present, absent };
}

const ContactIds = z.array(z.string().trim().min(1)).max(200).default([]);

const SetGatheringAttendanceInput = z.object({
  gatheringId: z.string().trim().min(1).describe('Firestore document id from the events collection.'),
  present: ContactIds.describe('People (contact ids) to mark present.'),
  absent: ContactIds.describe('People (contact ids) to mark absent.'),
  clear: ContactIds.describe('People (contact ids) whose mark to remove.'),
  byId: z.string().trim().max(128).optional().describe('Firebase uid of the teammate who took attendance.'),
  byName: z.string().trim().max(128).optional().describe('Display name for the teammate.'),
});

const setGatheringAttendance: ToolDef = {
  name: 'set_gathering_attendance',
  title: 'Mark attendance at a gathering',
  description:
    'Mark people present or absent at one gathering, or remove their mark, as the app\'s attendance ' +
    'taps do. Only the people you pass change; everyone else keeps their mark. A person marked ' +
    'present whose last reach is older than the gathering gets lastSeen / reachedAt stamped to that ' +
    'day, so marking an old week never moves anyone back. Cancelled gatherings are refused. Writes an ' +
    'mcp_audit_logs entry.',
  inputSchema: SetGatheringAttendanceInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = SetGatheringAttendanceInput.parse(args);
    const lists = { present: [...new Set(input.present)], absent: [...new Set(input.absent)], clear: [...new Set(input.clear)] };
    const all = [...lists.present, ...lists.absent, ...lists.clear];
    if (all.length === 0) throw new Error('Pass at least one person in present, absent or clear.');
    const twice = all.filter((id, index) => all.indexOf(id) !== index);
    if (twice.length) throw new Error(`Each person may appear in only one list: ${[...new Set(twice)].join(', ')}.`);

    const path = `events/${input.gatheringId}`;
    const gathering = await ctx.backend.getDoc(path);
    if (!gathering) throw new Error(`No gathering with id "${input.gatheringId}".`);
    if (gathering.data.cancelled === true) {
      throw new Error('That gathering was called off. Undo the cancellation with update_gathering first.');
    }
    const day = dayOf(gathering.data.date);
    // Read outside the transaction only for an occasion still on the old marks.
    const legacy = await currentAttendance(ctx.backend, input.gatheringId, gathering.data);

    const authorName = input.byName?.trim() || ctx.actor;
    const authorId = input.byId?.trim() || null;

    const result = await ctx.backend.runTransaction(async (tx) => {
      const current = await tx.get(path);
      if (!current) throw new Error(`No gathering with id "${input.gatheringId}".`);
      const stored = current.data.attendance as { present?: unknown; absent?: unknown } | undefined;
      const before = stored
        ? { present: asStringArray(stored.present), absent: asStringArray(stored.absent) }
        : legacy;
      const contacts = new Map<string, FirestoreData>();
      for (const id of [...lists.present, ...lists.absent]) {
        const contact = await tx.get(`contacts/${id}`);
        if (!contact) throw new Error(`No contact with id "${id}".`);
        contacts.set(id, contact.data);
      }

      const changed = new Set(all);
      const present = before.present.filter((id) => !changed.has(id)).concat(lists.present);
      const absent = before.absent.filter((id) => !changed.has(id)).concat(lists.absent);
      tx.update(path, { attendance: { present, absent } });

      const stamped: string[] = [];
      for (const id of lists.present) {
        if (before.present.includes(id)) continue;
        const data = contacts.get(id)!;
        const lastReached = [data.lastContactedDate, data.reachedAt, data.lastSeen]
          .map((value) => dayOf(value))
          .filter((value) => DATE_PATTERN.test(value))
          .sort()
          .pop();
        if (lastReached && lastReached >= day) continue;
        tx.update(`contacts/${id}`, {
          lastSeen: day,
          lastContactedDate: day,
          lastContactedBy: authorName,
          lastContactedById: authorId,
          hasNewActivity: true,
          reachedAt: day,
          updatedAt: new Date().toISOString(),
          updatedBy: authorId,
          updatedByName: authorName,
        });
        stamped.push(id);
      }
      return { before, present, absent, stamped };
    });

    await appendAudit(ctx.backend, ctx, {
      tool: 'set_gathering_attendance',
      action: 'update',
      targetType: 'gathering',
      targetId: input.gatheringId,
      summary: `Attendance on ${day}: ${lists.present.length} present, ${lists.absent.length} absent, ${lists.clear.length} cleared`,
      changes: { before: result.before, after: { present: result.present, absent: result.absent }, stamped: result.stamped },
    });

    return json({
      ok: true,
      gatheringId: input.gatheringId,
      date: day,
      attendance: {
        present: result.present,
        absent: result.absent,
        presentCount: result.present.length,
        absentCount: result.absent.length,
      },
      lastSeenStamped: result.stamped,
    });
  },
};

// Rhythm cadence dates in UTC, mirroring generateOccurrenceDates in
// src/lib/rhythms.ts, so a gathering added past a term end can bring the
// weeks in between with it (the app's term extension only adds weeks after
// the stored term end, so a skipped week would never come back).
function utcDay(value: string): Date {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function ymd(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function nthWeekdayUtc(year: number, month: number, weekday: number, nth: number): Date {
  const first = new Date(Date.UTC(year, month, 1));
  const day = 1 + ((weekday - first.getUTCDay() + 7) % 7) + (nth - 1) * 7;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  if (day <= last) return new Date(Date.UTC(year, month, day));
  const out = new Date(Date.UTC(year, month, last));
  while (out.getUTCDay() !== weekday) out.setUTCDate(out.getUTCDate() - 1);
  return out;
}

/** Every cadence date from `fromDate` to `toDate` inclusive, anchored to
 *  `anchorDate` so a monthly cadence knows which weekday/day-of-month it means. */
function cadenceDates(cadence: unknown, anchorDate: string, fromDate: string, toDate: string): string[] {
  const c = (cadence && typeof cadence === 'object' ? cadence : {}) as {
    type?: unknown;
    days?: unknown;
    monthlyType?: unknown;
  };
  const days = Array.isArray(c.days) ? c.days.filter((d): d is number => typeof d === 'number') : [];
  const from = utcDay(fromDate);
  const to = utcDay(toDate);
  if (to < from) return [];
  const anchor = utcDay(DATE_PATTERN.test(anchorDate) ? anchorDate : fromDate);
  const out: string[] = [];

  if (c.type !== 'monthly') {
    const weekdays = days.length > 0 ? days : [anchor.getUTCDay()];
    for (let cur = new Date(from), i = 0; cur <= to && i < 10_000; cur.setUTCDate(cur.getUTCDate() + 1), i++) {
      if (weekdays.includes(cur.getUTCDay())) out.push(ymd(cur));
    }
    return out;
  }

  const anchorWeekday = anchor.getUTCDay();
  const anchorNth = Math.ceil(anchor.getUTCDate() / 7);
  const anchorDom = anchor.getUTCDate();
  let year = from.getUTCFullYear();
  let month = from.getUTCMonth();
  for (let i = 0; i < 1000; i++) {
    const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const occ =
      c.monthlyType === 'relative-day'
        ? nthWeekdayUtc(year, month, anchorWeekday, anchorNth)
        : new Date(Date.UTC(year, month, Math.min(anchorDom, last)));
    if (occ > to) break;
    if (occ >= from) out.push(ymd(occ));
    month += 1;
    if (month > 11) {
      month = 0;
      year += 1;
    }
  }
  return out;
}

/** Cadence dates strictly after `after` and strictly before `before`. */
function cadenceDatesBetween(cadence: unknown, anchorDate: string, after: string, before: string): string[] {
  const from = utcDay(after);
  from.setUTCDate(from.getUTCDate() + 1);
  const to = utcDay(before);
  to.setUTCDate(to.getUTCDate() - 1);
  return cadenceDates(cadence, anchorDate, ymd(from), ymd(to));
}

const CreateGatheringInput = z.object({
  date: z.string().regex(DATE_PATTERN).describe('The day it met (YYYY-MM-DD).'),
  rhythmId: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Make this an occasion of a Rhythm, named from the Rhythm. Omit for a one-off.'),
  name: z.string().trim().min(1).max(128).optional().describe('A one-off\'s name. Required without rhythmId.'),
  location: z.string().trim().max(128).optional(),
  roster: z.array(z.string().trim().min(1)).max(200).optional().describe('A one-off\'s expected people (contact ids).'),
});

const createGathering: ToolDef = {
  name: 'create_gathering',
  title: 'Add a gathering',
  description:
    'Add one gathering: an occasion of a Rhythm (for a week it has no occasion yet) or a one-off, in the ' +
    'app\'s shape. A Rhythm occasion is refused when that Rhythm already has one that day. A date past ' +
    'the Rhythm\'s term end moves the term end to it and also adds the Rhythm\'s weeks in between that ' +
    'have no occasion yet (listed in weeksFilled), so the Rhythm has no gap. The Rhythm\'s order numbers ' +
    'are kept in date order. Mark who came with ' +
    'set_gathering_attendance. ' +
    'Writes an mcp_audit_logs entry.',
  inputSchema: CreateGatheringInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  async run(ctx, args) {
    const input = CreateGatheringInput.parse(args);
    const doc: FirestoreData = { date: input.date, createdAt: new Date().toISOString() };
    if (input.location) doc.location = input.location;
    let termEndMovedTo: string | null = null;
    const gapDocs: FirestoreData[] = [];

    if (input.rhythmId) {
      const rhythm = await ctx.backend.getDoc(`rhythms/${input.rhythmId}`);
      if (!rhythm) throw new Error(`No Rhythm with id "${input.rhythmId}".`);
      const occasions = (await ctx.backend.listCollection('events', { limit: MAX_SCAN })).filter(
        (event) => asString(event.data.rhythmId) === input.rhythmId
      );
      const same = occasions.find((event) => dayOf(event.data.date) === input.date);
      if (same) throw new Error(`That Rhythm already has an occasion on ${input.date}: "${same.id}".`);
      doc.name = asString(rhythm.data.name) || input.name || 'Gathering';
      doc.rhythmId = input.rhythmId;
      doc.order = occasions.reduce((max, event) => Math.max(max, Number(event.data.order ?? 0)), -1) + 1;
      const termEnd = dayOf(rhythm.data.termEnd);
      if (termEnd && input.date > termEnd) {
        termEndMovedTo = input.date;
        const taken = new Set(occasions.map((event) => dayOf(event.data.date)));
        const anchor = dayOf(rhythm.data.termStart) || termEnd;
        let order = Number(doc.order);
        for (const date of cadenceDatesBetween(rhythm.data.cadence, anchor, termEnd, input.date)) {
          if (taken.has(date)) continue;
          gapDocs.push({ name: doc.name, date, order, rhythmId: input.rhythmId, createdAt: doc.createdAt });
          order += 1;
        }
        doc.order = order;
      }
    } else {
      if (!input.name) throw new Error('A one-off needs a name.');
      doc.name = input.name;
      doc.order = (await ctx.backend.listCollection('events', { limit: MAX_SCAN })).length;
      if (input.roster?.length) doc.roster = [...new Set(input.roster)];
    }

    const weeksFilled: Array<{ gatheringId: string; date: string }> = [];
    for (const gap of gapDocs) {
      weeksFilled.push({ gatheringId: await ctx.backend.addDoc('events', gap), date: asString(gap.date) });
    }
    const gatheringId = await ctx.backend.addDoc('events', doc);
    if (termEndMovedTo) {
      await ctx.backend.runTransaction(async (tx) => {
        tx.update(`rhythms/${input.rhythmId}`, { termEnd: termEndMovedTo });
      });
    }
    if (input.rhythmId) await renumberRhythmOccasions(ctx.backend, input.rhythmId);

    await appendAudit(ctx.backend, ctx, {
      tool: 'create_gathering',
      action: 'create',
      targetType: 'gathering',
      targetId: gatheringId,
      summary:
        `Added "${asString(doc.name)}" on ${input.date}` +
        (weeksFilled.length ? ` and the ${weeksFilled.length} week(s) before it` : ''),
      changes: { ...doc, termEndMovedTo, weeksFilled },
    });

    return json({
      ok: true,
      gatheringId,
      gathering: normalizeGathering({ id: gatheringId, data: (await ctx.backend.getDoc(`events/${gatheringId}`))?.data ?? doc }),
      termEndMovedTo,
      weeksFilled,
    });
  },
};

/** Hands a Rhythm's existing `order` values back out in date order, so the
 *  numbers read in sequence after a week was added out of turn. Keeps the
 *  same set of numbers, so other gatherings' order is untouched. Only `order`
 *  changes. Returns the occasions whose number moved. */
async function renumberRhythmOccasions(
  backend: FirestoreBackend,
  rhythmId: string
): Promise<Array<{ gatheringId: string; date: string; from: number; to: number }>> {
  const ids = (await backend.listCollection('events', { limit: MAX_SCAN }))
    .filter((event) => asString(event.data.rhythmId) === rhythmId)
    .map((event) => event.id);
  return backend.runTransaction(async (tx) => {
    const occasions: Array<{ id: string; date: string; order: number }> = [];
    for (const id of ids) {
      const current = await tx.get(`events/${id}`);
      if (current) occasions.push({ id, date: dayOf(current.data.date), order: Number(current.data.order ?? 0) });
    }
    const numbers = occasions.map((occasion) => occasion.order).sort((left, right) => left - right);
    const byDate = [...occasions].sort(
      (left, right) => left.date.localeCompare(right.date) || left.order - right.order
    );
    const moved: Array<{ gatheringId: string; date: string; from: number; to: number }> = [];
    byDate.forEach((occasion, index) => {
      const to = numbers[index]!;
      if (occasion.order === to) return;
      tx.update(`events/${occasion.id}`, { order: to });
      moved.push({ gatheringId: occasion.id, date: occasion.date, from: occasion.order, to });
    });
    return moved;
  });
}

const UpdateGatheringInput = z.object({
  gatheringId: z.string().trim().min(1),
  date: z.string().regex(DATE_PATTERN).optional(),
  name: z.string().trim().min(1).max(128).optional().describe('A one-off\'s name; a Rhythm occasion shows the Rhythm\'s.'),
  location: z.string().trim().max(128).nullable().optional().describe('null falls back to the Rhythm\'s location.'),
  cancelled: z.boolean().optional().describe('true calls the week off; false undoes it.'),
});

const updateGathering: ToolDef = {
  name: 'update_gathering',
  title: 'Update a gathering',
  description:
    'Change a gathering\'s date, name or location, or call it off / undo that. Only the fields you pass ' +
    'change. Attendance is set with set_gathering_attendance. Writes an mcp_audit_logs entry.',
  inputSchema: UpdateGatheringInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = UpdateGatheringInput.parse(args);
    const patch: FirestoreData = {};
    if (input.date !== undefined) patch.date = input.date;
    if (input.name !== undefined) patch.name = input.name;
    if (input.location !== undefined) patch.location = input.location || null;
    if (input.cancelled !== undefined) patch.cancelled = input.cancelled;

    const path = `events/${input.gatheringId}`;
    const merged = await ctx.backend.runTransaction(async (tx) => {
      const current = await tx.get(path);
      if (!current) throw new Error(`No gathering with id "${input.gatheringId}".`);
      if (Object.keys(patch).length > 0) tx.update(path, patch);
      return { ...current.data, ...patch };
    });

    const changed = Object.keys(patch);
    await appendAudit(ctx.backend, ctx, {
      tool: 'update_gathering',
      action: 'update',
      targetType: 'gathering',
      targetId: input.gatheringId,
      summary: changed.length ? `Updated ${changed.join(', ')}` : 'No fields changed',
      changes: patch,
    });

    return json({ ok: true, gatheringId: input.gatheringId, gathering: normalizeGathering({ id: input.gatheringId, data: merged }) });
  },
};

const RenumberRhythmInput = z.object({
  rhythmId: z.string().trim().min(1).describe('The Rhythm whose occasions to renumber.'),
});

const renumberRhythm: ToolDef = {
  name: 'renumber_rhythm',
  title: 'Renumber a Rhythm\'s weeks',
  description:
    'Put a Rhythm\'s occasion order numbers back in date order, reusing the numbers it already has. ' +
    'Only `order` changes; attendance, rosters and dates stay as they are. Returns the occasions whose ' +
    'number moved. Writes an mcp_audit_logs entry.',
  inputSchema: RenumberRhythmInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = RenumberRhythmInput.parse(args);
    if (!(await ctx.backend.getDoc(`rhythms/${input.rhythmId}`))) throw new Error(`No Rhythm with id "${input.rhythmId}".`);
    const renumbered = await renumberRhythmOccasions(ctx.backend, input.rhythmId);
    await appendAudit(ctx.backend, ctx, {
      tool: 'renumber_rhythm',
      action: 'update',
      targetType: 'rhythm',
      targetId: input.rhythmId,
      summary: renumbered.length ? `Renumbered ${renumbered.length} occasion(s) in date order` : 'Already in date order',
      changes: { renumbered },
    });
    return json({ ok: true, rhythmId: input.rhythmId, renumbered });
  },
};

const CadenceInput = z.object({
  type: z.enum(['weekly', 'monthly']),
  days: z
    .array(z.number().int().min(0).max(31))
    .max(7)
    .default([])
    .describe("Weekly: weekday numbers (0=Sunday…6=Saturday). Monthly: ignored — the term start's day anchors it. Empty means the term start's weekday."),
  monthlyType: z
    .enum(['same-day', 'relative-day'])
    .optional()
    .describe("Monthly only: the same day of the month, or the same nth weekday as the term start."),
});

const CreateRhythmInput = z.object({
  name: z.string().trim().min(1).max(128).describe('The Rhythm, e.g. "Singing".'),
  cadence: CadenceInput,
  location: z.string().trim().max(128).optional(),
  roster: z.array(z.string().trim().min(1)).max(200).optional().describe('The standing roster (contact ids).'),
  termStart: z.string().regex(DATE_PATTERN).describe('The term\'s first day (YYYY-MM-DD); also the cadence anchor.'),
  termEnd: z.string().regex(DATE_PATTERN).describe('The term\'s last day (YYYY-MM-DD); occasions run through it.'),
  createdById: z.string().trim().max(128).optional().describe('Firebase uid recorded as its creator; defaults to the acting server.'),
  smallGroup: z
    .boolean()
    .optional()
    .describe('Mark this Rhythm as a Church-life small group, so the semester review counts it whatever it is called'),
});

const createRhythm: ToolDef = {
  name: 'create_rhythm',
  title: 'Create a Rhythm',
  description:
    'Create a recurring gathering (a Rhythm) in the app\'s shape: name, weekly or monthly cadence, optional ' +
    'location and standing roster, and its term. Generates the term\'s occasions as gatherings, so the ' +
    'Rhythm is not empty in the calendar. Later weeks are added with create_gathering. ' +
    'Writes an mcp_audit_logs entry.',
  inputSchema: CreateRhythmInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  async run(ctx, args) {
    const input = CreateRhythmInput.parse(args);
    if (input.termEnd < input.termStart) {
      throw new Error(`termEnd (${input.termEnd}) must be on or after termStart (${input.termStart}).`);
    }

    const now = new Date().toISOString();
    const cadence: FirestoreData = { type: input.cadence.type, days: [...new Set(input.cadence.days)] };
    if (input.cadence.monthlyType) cadence.monthlyType = input.cadence.monthlyType;
    const rhythm: FirestoreData = {
      name: input.name.trim(),
      cadence,
      roster: [...new Set(input.roster ?? [])],
      termStart: input.termStart,
      termEnd: input.termEnd,
      createdAt: now,
      createdById: input.createdById?.trim() || ctx.actor,
    };
    if (input.location?.trim()) rhythm.location = input.location.trim();
    if (input.smallGroup) rhythm.kind = 'smallGroup';

    const rhythmId = await ctx.backend.addDoc('rhythms', rhythm);
    const dates = cadenceDates(cadence, input.termStart, input.termStart, input.termEnd);
    for (const [order, date] of dates.entries()) {
      await ctx.backend.addDoc('events', { name: rhythm.name, date, order, rhythmId, createdAt: now });
    }

    await appendAudit(ctx.backend, ctx, {
      tool: 'create_rhythm',
      action: 'create',
      targetType: 'rhythm',
      targetId: rhythmId,
      summary:
        `Created "${asString(rhythm.name)}" with ${dates.length} occasion(s)` +
        (dates.length ? `, ${dates[0]} to ${dates[dates.length - 1]}` : ''),
      changes: { ...rhythm, occurrenceCount: dates.length },
    });

    return json({ ok: true, rhythmId, rhythm: { id: rhythmId, ...asRecord(rhythm) }, occurrenceCount: dates.length });
  },
};

const ListRhythmsInput = z.object({
  smallGroup: z.boolean().optional().describe('Filter to Rhythms marked as small groups (true) or not (false).'),
  name: z.string().trim().max(128).optional().describe('Case-insensitive substring match on the Rhythm name.'),
});

const listRhythms: ToolDef = {
  name: 'list_rhythms',
  title: 'List Rhythms',
  description:
    'List recurring gatherings (Rhythms) with their id, name, cadence, location, standing roster, ' +
    'smallGroup marker, and termStart/termEnd dates.',
  inputSchema: ListRhythmsInput.shape,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = ListRhythmsInput.parse(args);
    const needle = input.name?.toLowerCase();
    const docs = await ctx.backend.listCollection('rhythms', { limit: MAX_SCAN });
    const rhythms = docs
      .map((doc) => {
        const d = doc.data;
        const kind = asString(d.kind) || null;
        return {
          id: doc.id,
          name: asString(d.name),
          cadence: d.cadence ?? null,
          location: asString(d.location) || null,
          roster: Array.isArray(d.roster) ? d.roster.map((id) => asString(id)).filter(Boolean) : [],
          kind,
          smallGroup: kind === 'smallGroup',
          termStart: asString(d.termStart),
          termEnd: asString(d.termEnd),
          createdAt: asString(d.createdAt),
          createdById: asString(d.createdById),
        };
      })
      .filter((r) => (input.smallGroup === undefined ? true : r.smallGroup === input.smallGroup))
      .filter((r) => (needle ? r.name.toLowerCase().includes(needle) : true))
      .sort((a, b) => a.name.localeCompare(b.name));

    return json({ count: rhythms.length, rhythms });
  },
};

const UpdateRhythmInput = z.object({
  rhythmId: z.string().trim().min(1).describe('The Rhythm to update.'),
  name: z.string().trim().min(1).max(128).optional(),
  location: z.string().trim().max(128).optional().describe('Pass empty string to clear.'),
  smallGroup: z
    .boolean()
    .optional()
    .describe('true marks this Rhythm as a Church-life small group; false clears the marker.'),
  roster: z.array(z.string().trim().min(1)).max(200).optional().describe('Replaces the standing roster (contact ids).'),
  termStart: z.string().regex(DATE_PATTERN).optional().describe('YYYY-MM-DD.'),
  termEnd: z.string().regex(DATE_PATTERN).optional().describe('YYYY-MM-DD; extending past current termEnd generates new occasions.'),
});

const updateRhythm: ToolDef = {
  name: 'update_rhythm',
  title: 'Update a Rhythm',
  description:
    'Update an existing Rhythm: rename, set/clear location, toggle smallGroup marker, replace standing roster, ' +
    'or update termStart/termEnd. When termEnd is extended past the current termEnd, new occasions are generated ' +
    'and renumbered in date order. Writes an mcp_audit_logs entry.',
  inputSchema: UpdateRhythmInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = UpdateRhythmInput.parse(args);
    const path = `rhythms/${input.rhythmId}`;
    const existing = await ctx.backend.getDoc(path);
    if (!existing) throw new Error(`No Rhythm with id "${input.rhythmId}".`);

    const oldTermStart = asString(existing.data.termStart);
    const oldTermEnd = asString(existing.data.termEnd);
    const nextTermStart = input.termStart ?? oldTermStart;
    const nextTermEnd = input.termEnd ?? oldTermEnd;
    if (nextTermStart && nextTermEnd && nextTermEnd < nextTermStart) {
      throw new Error(`termEnd (${nextTermEnd}) must be on or after termStart (${nextTermStart}).`);
    }

    const patch: FirestoreData = {};
    if (input.name !== undefined) patch.name = input.name;
    if (input.location !== undefined) patch.location = input.location || null;
    if (input.smallGroup !== undefined) patch.kind = input.smallGroup ? 'smallGroup' : null;
    if (input.roster !== undefined) patch.roster = [...new Set(input.roster)];
    if (input.termStart !== undefined) patch.termStart = input.termStart;
    if (input.termEnd !== undefined) patch.termEnd = input.termEnd;

    const merged = await ctx.backend.runTransaction(async (tx) => {
      const current = await tx.get(path);
      if (!current) throw new Error(`No Rhythm with id "${input.rhythmId}".`);
      if (Object.keys(patch).length > 0) tx.update(path, patch);
      return { ...current.data, ...patch };
    });

    let addedOccurrences = 0;
    if (input.termEnd !== undefined && oldTermEnd && input.termEnd > oldTermEnd) {
      const nextDay = utcDay(oldTermEnd);
      nextDay.setUTCDate(nextDay.getUTCDate() + 1);
      const dates = cadenceDates(merged.cadence, nextTermStart || oldTermStart, ymd(nextDay), input.termEnd);
      if (dates.length > 0) {
        const events = await ctx.backend.listCollection('events', { limit: MAX_SCAN });
        const existingForRhythm = events.filter((e) => asString(e.data.rhythmId) === input.rhythmId);
        const existingDates = new Set(existingForRhythm.map((e) => dayOf(e.data.date)).filter(Boolean));
        let maxOrder = existingForRhythm.reduce((max, e) => Math.max(max, Number(e.data.order ?? -1)), -1);
        const now = new Date().toISOString();
        const rhythmName = asString(merged.name);
        for (const date of dates) {
          if (existingDates.has(date)) continue;
          maxOrder += 1;
          await ctx.backend.addDoc('events', {
            name: rhythmName,
            date,
            order: maxOrder,
            rhythmId: input.rhythmId,
            createdAt: now,
          });
          addedOccurrences += 1;
        }
        if (addedOccurrences > 0) {
          await renumberRhythmOccasions(ctx.backend, input.rhythmId);
        }
      }
    }

    const changed = Object.keys(patch);
    await appendAudit(ctx.backend, ctx, {
      tool: 'update_rhythm',
      action: 'update',
      targetType: 'rhythm',
      targetId: input.rhythmId,
      summary:
        (changed.length ? `Updated ${changed.join(', ')}` : 'No fields changed') +
        (addedOccurrences > 0 ? `; added ${addedOccurrences} occasion(s)` : ''),
      changes: { ...patch, ...(addedOccurrences > 0 ? { addedOccurrences } : {}) },
    });

    return json({
      ok: true,
      rhythmId: input.rhythmId,
      rhythm: { id: input.rhythmId, ...asRecord(merged) },
      addedOccurrences,
    });
  },
};

const DeleteGatheringInput = z.object({ gatheringId: z.string().trim().min(1) });

const deleteGathering: ToolDef = {
  name: 'delete_gathering',
  title: 'Delete a gathering',
  description:
    'Delete one gathering and its attendance, as the app\'s remove does. To skip a Rhythm week, prefer ' +
    'update_gathering with cancelled true. The full record is kept in the mcp_audit_logs entry.',
  inputSchema: DeleteGatheringInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  async run(ctx, args) {
    const input = DeleteGatheringInput.parse(args);
    const path = `events/${input.gatheringId}`;
    const before = await ctx.backend.runTransaction(async (tx) => {
      const current = await tx.get(path);
      if (!current) throw new Error(`No gathering with id "${input.gatheringId}".`);
      tx.delete(path);
      return current.data;
    });

    await appendAudit(ctx.backend, ctx, {
      tool: 'delete_gathering',
      action: 'delete',
      targetType: 'gathering',
      targetId: input.gatheringId,
      summary: `Deleted "${asString(before.name)}" on ${dayOf(before.date)}`,
      changes: { before },
    });

    return json({ ok: true, deleted: input.gatheringId });
  },
};

// ─── Prayers ────────────────────────────────────────────────────────────────

const ListPrayersInput = z.object({
  contactId: z.string().trim().min(1).optional().describe('Only this person\'s prayers.'),
  status: z.enum(PRAYER_STATUSES).optional(),
  teamOnly: z
    .boolean()
    .default(false)
    .describe('Only burdens carried by the whole team (absent teamPrayer means team).'),
  query: z.string().trim().min(1).optional().describe('Free-text filter over burden and answer.'),
  limit: z.number().int().min(1).max(200).default(50),
});

const listPrayers: ToolDef = {
  name: 'list_prayers',
  title: 'List prayers',
  description:
    'List prayer burdens and answers, newest first, filtered by person, status, team visibility or ' +
    'free text. Absent teamPrayer means the team carries it.',
  inputSchema: ListPrayersInput.shape,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = ListPrayersInput.parse(args);
    const docs = input.contactId
      ? await ctx.backend.getDocsWhere('prayers', 'contactId', input.contactId, MAX_SCAN)
      : await ctx.backend.listCollection('prayers', { limit: MAX_SCAN });
    let prayers = docs.map(normalizePrayer);

    if (input.status) prayers = prayers.filter((prayer) => asString(prayer.status) === input.status);
    if (input.teamOnly) prayers = prayers.filter((prayer) => prayer.teamPrayer !== false);
    if (input.query) {
      const terms = input.query.toLowerCase().split(/\s+/).filter(Boolean);
      prayers = prayers.filter((prayer) => {
        const haystack = textOf({ burden: prayer.burden, answer: prayer.answer });
        return terms.every((term) => haystack.includes(term));
      });
    }

    prayers.sort((left, right) => {
      const leftTime = timeOf(left.date) || timeOf(left.updatedAt);
      const rightTime = timeOf(right.date) || timeOf(right.updatedAt);
      return rightTime - leftTime;
    });

    return json({
      total: prayers.length,
      returned: Math.min(prayers.length, input.limit),
      limit: input.limit,
      prayers: prayers.slice(0, input.limit),
    });
  },
};

const GetPrayerInput = z.object({ prayerId: z.string().trim().min(1) });

const getPrayer: ToolDef = {
  name: 'get_prayer',
  title: 'Get one prayer',
  description: 'Fetch one prayer burden by id, with the person\'s name.',
  inputSchema: GetPrayerInput.shape,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = GetPrayerInput.parse(args);
    const prayer = await ctx.backend.getDoc(`prayers/${input.prayerId}`);
    if (!prayer) throw new Error(`No prayer with id "${input.prayerId}".`);
    const contactId = asString(prayer.data.contactId);
    return json({
      prayer: normalizePrayer(prayer),
      contactName: contactId ? await contactNameOf(ctx.backend, contactId) : null,
    });
  },
};

const CreatePrayerInput = z.object({
  contactId: z.string().trim().min(1),
  burden: z.string().trim().min(1).max(10000),
  teamPrayer: z
    .boolean()
    .describe('true also puts the person on the team prayer list ("On our hearts"); false keeps it private.'),
  byId: z.string().trim().max(128).optional().describe('Firebase uid of the teammate recording it.'),
  byName: z.string().trim().max(128).optional(),
});

const createPrayer: ToolDef = {
  name: 'create_prayer',
  title: 'Add a prayer burden',
  description:
    'Add a prayer burden for a person, in the app\'s shape (status "pending"). teamPrayer must be chosen: ' +
    'true also flags the person for the team prayer list in the same write, as the app does. ' +
    'Writes an mcp_audit_logs entry.',
  inputSchema: CreatePrayerInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  async run(ctx, args) {
    const input = CreatePrayerInput.parse(args);
    const now = new Date().toISOString();
    const by = { updatedAt: now, updatedBy: input.byId?.trim() || null, updatedByName: input.byName?.trim() || ctx.actor };
    const prayerId = crypto.randomUUID();
    const prayer: FirestoreData = {
      contactId: input.contactId,
      date: now,
      burden: input.burden.trim(),
      status: 'pending',
      teamPrayer: input.teamPrayer,
      ...by,
    };

    await ctx.backend.runTransaction(async (tx) => {
      const contact = await tx.get(`contacts/${input.contactId}`);
      if (!contact) throw new Error(`No contact with id "${input.contactId}".`);
      tx.set(`prayers/${prayerId}`, prayer);
      if (input.teamPrayer) {
        tx.update(`contacts/${input.contactId}`, { teamPrayer: true, prayerListRemoved: null, ...by });
      }
    });

    await appendAudit(ctx.backend, ctx, {
      tool: 'create_prayer',
      action: 'create',
      targetType: 'prayer',
      targetId: prayerId,
      summary: `Added a ${input.teamPrayer ? 'team' : 'private'} prayer for ${input.contactId}`,
      changes: { contactId: input.contactId, teamPrayer: input.teamPrayer },
    });

    return json({ ok: true, prayerId, prayer: normalizePrayer({ id: prayerId, data: prayer }) });
  },
};

const UpdatePrayerInput = z
  .object({
    prayerId: z.string().trim().min(1),
    burden: z.string().trim().min(1).max(10000).optional(),
    status: z.enum(PRAYER_STATUSES).optional(),
    answer: z.string().trim().max(10000).nullable().optional().describe('How it was answered; null clears it.'),
    answeredAt: z.string().trim().max(64).nullable().optional().describe('ISO date; null clears it.'),
    byId: z.string().trim().max(128).optional(),
    byName: z.string().trim().max(128).optional(),
  })
  .refine(
    (input) =>
      input.burden !== undefined || input.status !== undefined || input.answer !== undefined || input.answeredAt !== undefined,
    { message: 'Give at least one of burden, status, answer or answeredAt.' }
  );

const updatePrayer: ToolDef = {
  name: 'update_prayer',
  title: 'Update a prayer',
  description:
    'Edit a prayer\'s burden, or record its status and answer. Only the fields you pass change; null clears ' +
    'answer or answeredAt. To put a person on or off the team list use update_contact teamPrayer. ' +
    'Writes an mcp_audit_logs entry.',
  inputSchema: UpdatePrayerInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = UpdatePrayerInput.parse(args);
    const path = `prayers/${input.prayerId}`;
    const patch: FirestoreData = {};
    if (input.burden !== undefined) patch.burden = input.burden.trim();
    if (input.status !== undefined) patch.status = input.status;
    if (input.answer !== undefined) patch.answer = input.answer;
    if (input.answeredAt !== undefined) patch.answeredAt = input.answeredAt;
    const changed = Object.keys(patch);
    patch.updatedAt = new Date().toISOString();
    patch.updatedBy = input.byId?.trim() || null;
    patch.updatedByName = input.byName?.trim() || ctx.actor;

    const merged = await ctx.backend.runTransaction(async (tx) => {
      const current = await tx.get(path);
      if (!current) throw new Error(`No prayer with id "${input.prayerId}".`);
      tx.update(path, patch);
      return { ...current.data, ...patch };
    });

    await appendAudit(ctx.backend, ctx, {
      tool: 'update_prayer',
      action: 'update',
      targetType: 'prayer',
      targetId: input.prayerId,
      summary: `Updated ${changed.join(', ')}`,
      changes: Object.fromEntries(changed.map((key) => [key, patch[key]])),
    });

    return json({ ok: true, prayer: normalizePrayer({ id: input.prayerId, data: merged }) });
  },
};

const DeletePrayerInput = z.object({ prayerId: z.string().trim().min(1) });

const deletePrayer: ToolDef = {
  name: 'delete_prayer',
  title: 'Delete a prayer',
  description:
    'Delete a prayer burden, as the app\'s delete does. The full record is kept in the mcp_audit_logs entry.',
  inputSchema: DeletePrayerInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  async run(ctx, args) {
    const input = DeletePrayerInput.parse(args);
    const path = `prayers/${input.prayerId}`;
    const before = await ctx.backend.runTransaction(async (tx) => {
      const current = await tx.get(path);
      if (!current) throw new Error(`No prayer with id "${input.prayerId}".`);
      tx.delete(path);
      return current.data;
    });

    await appendAudit(ctx.backend, ctx, {
      tool: 'delete_prayer',
      action: 'delete',
      targetType: 'prayer',
      targetId: input.prayerId,
      summary: `Deleted a prayer for ${asString(before.contactId)}`,
      changes: { before },
    });

    return json({ ok: true, deleted: input.prayerId });
  },
};

// ─── Stages ─────────────────────────────────────────────────────────────────

const listStages: ToolDef = {
  name: 'list_stages',
  title: 'List stages',
  description:
    'The directory stage vocabulary in display order. Pass one of these labels as `stage` to ' +
    'list_contacts or create_contact.',
  inputSchema: {},
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(ctx) {
    const docs = await ctx.backend.listCollection('stages', { limit: 200 });
    const stages = docs
      .map((doc) => {
        const data = asRecord(doc.data);
        return {
          id: doc.id,
          label: asString(data.label),
          color: asString(data.color),
          order: Number(data.order ?? 0),
        };
      })
      .sort((left, right) => left.order - right.order);
    return json({ count: stages.length, stages });
  },
};

// ─── Coordination notes ─────────────────────────────────────────────────────

const ListCoordinationNotesInput = z.object({
  type: z.enum(['record', 'learning']).optional().describe('Only records or only learnings.'),
  series: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Event series filter, e.g. "Small Groups" or "Team" (case-insensitive).'),
  query: z.string().trim().min(1).optional().describe('Free-text filter over title, body and tags.'),
  includeArchived: z.boolean().default(false),
  limit: z.number().int().min(1).max(100).default(30),
  bodyChars: z
    .number()
    .int()
    .min(0)
    .max(20000)
    .default(2000)
    .describe('Truncate each note body to this many characters (0 returns the whole body).'),
});

const listCoordinationNotes: ToolDef = {
  name: 'list_coordination_notes',
  title: 'List coordination notes',
  description:
    'Read the Board\'s notes archive (`board_notes`): records and learnings written from Coordination. ' +
    'Body text is truncated by default to keep responses readable; pass bodyChars to change it.',
  inputSchema: ListCoordinationNotesInput.shape,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = ListCoordinationNotesInput.parse(args);
    const docs = await ctx.backend.listCollection('board_notes', { limit: MAX_SCAN });
    let notes = docs
      .map((doc): Record<string, unknown> => {
        const data = asRecord(doc.data);
        const body = asString(data.body);
        const truncated = input.bodyChars > 0 && body.length > input.bodyChars;
        return {
          ...data,
          id: doc.id,
          type: asString(data.type, 'record'),
          title: asString(data.title),
          series: asString(data.series) || null,
          body: truncated ? `${body.slice(0, input.bodyChars)}…` : body,
          bodyTruncated: truncated,
          tags: asStringArray(data.tags),
          archived: data.archivedAt != null,
          deleted: data.deletedAt != null,
        };
      })
      .filter((note) => note.deleted !== true);

    if (!input.includeArchived) notes = notes.filter((note) => note.archived !== true);
    if (input.type) notes = notes.filter((note) => asString(note.type) === input.type);
    if (input.series) {
      const wanted = input.series.toLowerCase();
      notes = notes.filter((note) => asString(note.series).toLowerCase() === wanted);
    }
    if (input.query) {
      const terms = input.query.toLowerCase().split(/\s+/).filter(Boolean);
      notes = notes.filter((note) => {
        const haystack = textOf({ title: note.title, body: note.body, tags: note.tags });
        return terms.every((term) => haystack.includes(term));
      });
    }

    notes.sort((left, right) => {
      const byDate = dayOf(right.date).localeCompare(dayOf(left.date));
      if (byDate !== 0) return byDate;
      return timeOf(right.createdAt) - timeOf(left.createdAt);
    });

    return json({
      total: notes.length,
      returned: Math.min(notes.length, input.limit),
      limit: input.limit,
      notes: notes.slice(0, input.limit),
    });
  },
};

// ─── Coordination docs (The Board) ──────────────────────────────────────────

const ListCoordinationDocsInput = z.object({
  from: z.string().regex(DATE_PATTERN).optional().describe('Earliest page date, YYYY-MM-DD.'),
  to: z.string().regex(DATE_PATTERN).optional().describe('Latest page date, YYYY-MM-DD.'),
  query: z.string().trim().min(1).optional().describe('Free-text filter over title, summary and body.'),
  audience: z.enum(['team', 'trainees', 'everyone']).optional(),
  includeDeleted: z.boolean().default(false).describe('Include pages in Trash.'),
  limit: z.number().int().min(1).max(100).default(30),
  bodyChars: z
    .number()
    .int()
    .min(0)
    .max(20000)
    .default(500)
    .describe('Truncate each page body to this many characters (0 returns the whole body).'),
});

const GetCoordinationDocInput = z.object({
  docId: z.string().trim().min(1).describe('The board_docs document id.'),
});

const UpdateCoordinationDocInput = z
  .object({
    docId: z.string().trim().min(1).describe('The board_docs document id.'),
    expectedUpdatedAt: z
      .string()
      .describe('The page\'s current updatedAt from get_coordination_doc; a stale value is refused.'),
    title: z.string().trim().min(1).max(200).optional(),
    md: z.string().max(200000).optional().describe('The full replacement Markdown body.'),
    summary: z.string().trim().max(500).optional(),
    audience: z.enum(['team', 'trainees', 'everyone']).optional(),
    updatedByName: z.string().trim().max(120).optional(),
  })
  .refine((input) => input.title !== undefined || input.md !== undefined || input.summary !== undefined || input.audience !== undefined, {
    message: 'Give at least one of title, md, summary or audience.',
  });

const CreateCoordinationDocInput = z.object({
  title: z.string().trim().min(1).max(200),
  date: z.string().regex(DATE_PATTERN).optional().describe('Page date, YYYY-MM-DD. Defaults to today (UTC).'),
  // The Board's own rules cap a page body at 100,000 characters.
  md: z.string().max(100000).default('').describe('The Markdown body.'),
  summary: z.string().trim().max(500).optional().describe('Defaults to the start of the body.'),
  audience: z.enum(['team', 'trainees', 'everyone']).default('team'),
  facilitatorId: z.string().trim().max(128).optional().describe('Firebase uid of the teammate who leads the page.'),
  createdByName: z.string().trim().max(120).optional(),
});

interface BoardDocViewOptions {
  bodyChars?: number;
}

/** A board_docs page without its legacy guest-link capability key. */
function coordinationDocView(doc: FirestoreDoc, options: BoardDocViewOptions = {}): Record<string, unknown> {
  const data = asRecord(doc.data);
  // Legacy guest-link keys may still sit on an old doc; never return them.
  const safe = Object.fromEntries(Object.entries(data).filter(([key]) => key !== 'guestAccess'));
  const md = asString(data.md);
  const truncated = options.bodyChars != null && options.bodyChars > 0 && md.length > options.bodyChars;
  return {
    ...safe,
    id: doc.id,
    date: dayOf(data.date),
    title: asString(data.title),
    summary: asString(data.summary) || null,
    md: truncated ? `${md.slice(0, options.bodyChars)}…` : md,
    bodyTruncated: truncated,
    audience: asString(data.audience, 'team'),
    pinned: data.pinned === true,
    deleted: data.deletedAt != null,
  };
}

const listCoordinationDocs: ToolDef = {
  name: 'list_coordination_docs',
  title: 'List coordination docs',
  description:
    'Read The Board\'s dated markdown pages (`board_docs`), newest first. ' +
    'Trashed pages are hidden unless includeDeleted is true. ' +
    'Bodies are truncated by default; pass bodyChars to change it.',
  inputSchema: ListCoordinationDocsInput.shape,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = ListCoordinationDocsInput.parse(args);
    const docs = await ctx.backend.listCollection('board_docs', { limit: MAX_SCAN });
    let pages = docs.map((doc) => coordinationDocView(doc, { bodyChars: input.bodyChars }));
    if (!input.includeDeleted) pages = pages.filter((page) => page.deleted !== true);
    if (input.audience) pages = pages.filter((page) => page.audience === input.audience);
    if (input.from) pages = pages.filter((page) => asString(page.date) >= input.from!);
    if (input.to) pages = pages.filter((page) => asString(page.date) <= input.to!);
    if (input.query) {
      const terms = input.query.toLowerCase().split(/\s+/).filter(Boolean);
      pages = pages.filter((page) => {
        const haystack = textOf({ title: page.title, summary: page.summary, md: page.md });
        return terms.every((term) => haystack.includes(term));
      });
    }
    pages.sort((left, right) => {
      const byDate = asString(right.date).localeCompare(asString(left.date));
      if (byDate !== 0) return byDate;
      return timeOf(right.updatedAt) - timeOf(left.updatedAt);
    });

    return json({
      total: pages.length,
      returned: Math.min(pages.length, input.limit),
      limit: input.limit,
      docs: pages.slice(0, input.limit),
    });
  },
};

const getCoordinationDoc: ToolDef = {
  name: 'get_coordination_doc',
  title: 'Get a coordination doc',
  description:
    'Read one Board page (`board_docs`) with its full markdown body.',
  inputSchema: GetCoordinationDocInput.shape,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = GetCoordinationDocInput.parse(args);
    const doc = await ctx.backend.getDoc(`board_docs/${input.docId}`);
    if (!doc) return { text: `No coordination doc with id ${input.docId}.`, isError: true };
    return json({ doc: coordinationDocView(doc) });
  },
};

/** A short plain-text summary for a page whose Markdown was replaced. */
function markdownSummary(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#>*_`~\-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

const updateCoordinationDoc: ToolDef = {
  name: 'update_coordination_doc',
  title: 'Update a coordination doc',
  description:
    'Edit one Board page (`board_docs`) by replacing its Markdown and/or metadata. ' +
    'Requires the page\'s current updatedAt; a stale value is refused so two writers cannot silently overwrite each other. ' +
    'A new `md` is applied to the live editor the next time the page is open in The Board (or at once, if it already is), replacing anything typed there since it was read.',
  inputSchema: UpdateCoordinationDocInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  async run(ctx, args) {
    const input = UpdateCoordinationDocInput.parse(args);
    const path = `board_docs/${input.docId}`;
    const patch: FirestoreData = {};
    if (input.title !== undefined) patch.title = input.title.trim();
    if (input.md !== undefined) {
      patch.md = input.md;
      patch.summary = input.summary !== undefined ? input.summary : markdownSummary(input.md);
    } else if (input.summary !== undefined) {
      patch.summary = input.summary;
    }
    if (input.audience !== undefined) patch.audience = input.audience;
    patch.updatedAt = new Date().toISOString();
    // The live editor keeps its own Yjs copy and would save it back over this
    // Markdown. This token tells it to rewrite that copy from `md` (once).
    if (patch.md !== undefined) patch.externalEditAt = patch.updatedAt;
    patch.updatedBy = ctx.actor;
    patch.updatedByName = input.updatedByName ?? ctx.actor;

    const merged = await ctx.backend.runTransaction(async (tx) => {
      const current = await tx.get(path);
      if (!current) throw new Error(`No coordination doc with id ${input.docId}.`);
      if (current.data.deletedAt != null) {
        throw new Error('That page is in Trash. Restore it in The Board before editing.');
      }
      const actualUpdatedAt = asString(serialize(current.data.updatedAt));
      if (actualUpdatedAt !== input.expectedUpdatedAt) {
        throw new Error(
          `Coordination doc changed since it was read. Re-read get_coordination_doc; expected ${input.expectedUpdatedAt}, found ${actualUpdatedAt || 'none'}.`
        );
      }
      tx.update(path, patch);
      return { ...current.data, ...patch };
    });

    await appendAudit(ctx.backend, ctx, {
      tool: 'update_coordination_doc',
      action: 'update',
      targetType: 'board_doc',
      targetId: input.docId,
      summary: `Edited ${asString(merged.title, input.docId)}`,
      changes: Object.fromEntries(
        Object.keys(patch)
          .filter((key) => key !== 'updatedAt' && key !== 'externalEditAt')
          .map((key) => [key, true])
      ),
    });

    return json({ ok: true, doc: coordinationDocView({ id: input.docId, data: merged }) });
  },
};

const createCoordinationDoc: ToolDef = {
  name: 'create_coordination_doc',
  title: 'Create a coordination doc',
  description:
    'Add a new dated page to The Board (`board_docs`), in the same shape the app gives a new page. ' +
    'It starts private to the team unless an audience is given, and writes an mcp_audit_logs entry. ' +
    'Check list_coordination_docs first so a page is not added twice.',
  inputSchema: CreateCoordinationDocInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  async run(ctx, args) {
    const input = CreateCoordinationDocInput.parse(args);
    const name = input.createdByName ?? ctx.actor;
    const now = ctx.backend.serverTimestamp();
    const payload: FirestoreData = {
      date: input.date ?? todayDay(),
      title: input.title.trim(),
      md: input.md,
      summary: input.summary !== undefined ? input.summary : markdownSummary(input.md),
      audience: input.audience,
      facilitatorId: input.facilitatorId ?? ctx.actor,
      createdAt: now,
      createdBy: ctx.actor,
      createdByName: name,
      updatedAt: now,
      updatedBy: ctx.actor,
      updatedByName: name,
    };

    const id = await ctx.backend.addDoc('board_docs', payload);
    await appendAudit(ctx.backend, ctx, {
      tool: 'create_coordination_doc',
      action: 'create',
      targetType: 'board_doc',
      targetId: id,
      summary: `Created ${payload.title}`,
      changes: { date: payload.date, audience: payload.audience },
    });

    const created = await ctx.backend.getDoc(`board_docs/${id}`);
    return json({
      ok: true,
      docId: id,
      doc: coordinationDocView(created ?? { id, data: payload }),
    });
  },
};


// ─── Semester review (plain section notes) ──────────────────────────────────

const SEMESTER_SECTION_KEYS = ['coordination', 'campus', 'trainees', 'churchLife', 'community', 'misc', 'report'] as const;
const SemesterSectionKey = z.enum(SEMESTER_SECTION_KEYS);
const SemesterTermId = z.string().trim().regex(/^(spring|fall)-\d{4}$/, 'Use a term id such as fall-2026.');

const GetSemesterReviewInput = z.object({
  termId: SemesterTermId.describe('Term id, e.g. fall-2026.'),
  section: SemesterSectionKey.optional().describe('One section; omit to read every section.'),
});

const UpdateSemesterReviewInput = z.object({
  termId: SemesterTermId,
  section: SemesterSectionKey,
  notes: z.string().max(20000).describe('The section notes as plain Markdown text.'),
  expectedUpdatedAt: z
    .string()
    .describe("The section's current updatedAt from get_semester_review; use an empty string to create a section that does not exist yet."),
});

interface SemesterSectionView {
  section: string;
  notes: string;
  pins: string[];
  updatedAt: string | null;
  updatedBy: string | null;
  updatedByName: string | null;
}

function semesterSectionView(key: string, doc: FirestoreDoc | null): SemesterSectionView {
  const data = asRecord(doc?.data);
  return {
    section: key,
    notes: asString(data.notes),
    pins: asStringArray(data.pins),
    updatedAt: doc ? asString(serialize(data.updatedAt)) || null : null,
    updatedBy: asString(data.updatedBy) || null,
    updatedByName: asString(data.updatedByName) || null,
  };
}

const getSemesterReview: ToolDef = {
  name: 'get_semester_review',
  title: 'Get semester review notes',
  description:
    "Read the Semester review sections for one term. Returns each section's plain Markdown notes and pinned insight ids. " +
    "These are the team's narrative notes, not the computed figures; use the app for the numbers.",
  inputSchema: GetSemesterReviewInput.shape,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = GetSemesterReviewInput.parse(args);
    if (input.section) {
      const doc = await ctx.backend.getDoc(`semester_reviews/${input.termId}/sections/${input.section}`);
      return json({ termId: input.termId, sections: [semesterSectionView(input.section, doc)] });
    }
    const docs = await ctx.backend.listCollection(`semester_reviews/${input.termId}/sections`, { limit: 20 });
    const found = new Map(docs.map((doc) => [doc.id, doc]));
    return json({
      termId: input.termId,
      sections: SEMESTER_SECTION_KEYS.map((key) => semesterSectionView(key, found.get(key) ?? null)),
    });
  },
};

const updateSemesterReview: ToolDef = {
  name: 'update_semester_review',
  title: 'Update semester review notes',
  description:
    "Edit one Semester review section's plain Markdown notes. Requires the section's current updatedAt; a stale value is refused so two writers cannot silently overwrite each other. " +
    'Pinned insight chips are left in place. Anyone editing the section live in the app sees the new notes replace theirs. Writes an mcp_audit_logs entry.',
  inputSchema: UpdateSemesterReviewInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  async run(ctx, args) {
    const input = UpdateSemesterReviewInput.parse(args);
    const path = `semester_reviews/${input.termId}/sections/${input.section}`;
    const updatedAt = ctx.backend.serverTimestamp();
    const result = await ctx.backend.runTransaction(async (tx) => {
      const current = await tx.get(path);
      const actualUpdatedAt = current ? asString(serialize(current.data.updatedAt)) : '';
      if (actualUpdatedAt !== input.expectedUpdatedAt) {
        throw new Error(
          `Semester review section changed since it was read. Re-read get_semester_review; expected ${input.expectedUpdatedAt || 'no section'}, found ${actualUpdatedAt || 'no section'}.`
        );
      }
      const pins = current ? asStringArray(current.data.pins) : [];
      const patch: FirestoreData = {
        notes: input.notes.slice(0, 20000),
        pins,
        updatedAt,
        // The app's live editor keeps its own Yjs copy and would save it back
        // over these notes. This token tells it to rewrite that copy (once).
        externalEditAt: new Date().toISOString(),
        updatedBy: ctx.actor,
        updatedByName: ctx.actor.slice(0, 128),
      };
      if (current) tx.update(path, patch);
      else tx.set(path, patch);
      return { merged: { ...(current?.data ?? {}), ...patch }, created: current == null };
    });

    await appendAudit(ctx.backend, ctx, {
      tool: 'update_semester_review',
      action: result.created ? 'create' : 'update',
      targetType: 'semester_review_section',
      targetId: `${input.termId}/${input.section}`,
      summary: `Edited ${input.section} notes for ${input.termId}`,
      changes: { notes: true },
    });

    return json({
      ok: true,
      section: semesterSectionView(input.section, { id: input.section, data: result.merged }),
    });
  },
};

// ─── Semester review meeting notes ──────────────────────────────────────────
// semester_reviews/{termId}/meetings/{meetingId}: Google Meet / Gemini notes
// the team keeps beside the review's sections. The app caps notes at the
// Board's 100000 characters.

const MEETING_NOTES_MAX = 100000;

const ListSemesterReviewMeetingsInput = z.object({
  termId: SemesterTermId.describe('Term id, e.g. fall-2026.'),
});

const GetSemesterReviewMeetingInput = z.object({
  termId: SemesterTermId,
  meetingId: z.string().trim().min(1).max(128),
});

const CreateSemesterReviewMeetingInput = z.object({
  termId: SemesterTermId,
  title: z.string().trim().min(1).max(200).describe('e.g. "Team Review Dec 8, 2026 Tue AM".'),
  date: z.string().regex(DATE_PATTERN).describe('The meeting day, YYYY-MM-DD.'),
  notes: z.string().max(MEETING_NOTES_MAX).optional().describe('The notes as Markdown.'),
  sourceUrl: z.string().trim().max(2000).optional().describe('Where the notes came from, e.g. the Google Doc link.'),
});

const UpdateSemesterReviewMeetingInput = z.object({
  termId: SemesterTermId,
  meetingId: z.string().trim().min(1).max(128),
  title: z.string().trim().min(1).max(200).optional(),
  date: z.string().regex(DATE_PATTERN).optional(),
  notes: z.string().max(MEETING_NOTES_MAX).optional().describe('The notes as Markdown; replaces the current notes.'),
  sourceUrl: z.string().trim().max(2000).optional().describe('An empty string clears the link.'),
  expectedUpdatedAt: z
    .string()
    .describe("The meeting's current updatedAt from get_semester_review_meeting or list_semester_review_meetings."),
});

function semesterMeetingView(doc: FirestoreDoc, withNotes: boolean): Record<string, unknown> {
  const data = asRecord(doc.data);
  const notes = asString(data.notes);
  return {
    id: doc.id,
    title: asString(data.title),
    date: asString(data.date),
    sourceUrl: asString(data.sourceUrl) || null,
    notesLength: notes.length,
    ...(withNotes ? { notes } : {}),
    updatedAt: asString(serialize(data.updatedAt)) || null,
    updatedBy: asString(data.updatedBy) || null,
    updatedByName: asString(data.updatedByName) || null,
  };
}

const listSemesterReviewMeetings: ToolDef = {
  name: 'list_semester_review_meetings',
  title: 'List semester review meeting notes',
  description:
    "List one term's Semester review meeting notes, oldest first: id, title, date, source link, notes length and updatedAt. " +
    'Use get_semester_review_meeting for the notes themselves.',
  inputSchema: ListSemesterReviewMeetingsInput.shape,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = ListSemesterReviewMeetingsInput.parse(args);
    const docs = await ctx.backend.listCollection(`semester_reviews/${input.termId}/meetings`, {
      orderBy: 'date',
      direction: 'asc',
      limit: 200,
    });
    return json({ termId: input.termId, meetings: docs.map((doc) => semesterMeetingView(doc, false)) });
  },
};

const getSemesterReviewMeeting: ToolDef = {
  name: 'get_semester_review_meeting',
  title: 'Get a semester review meeting note',
  description: "Read one Semester review meeting's full Markdown notes, with the updatedAt to pass back when editing it.",
  inputSchema: GetSemesterReviewMeetingInput.shape,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = GetSemesterReviewMeetingInput.parse(args);
    const doc = await ctx.backend.getDoc(`semester_reviews/${input.termId}/meetings/${input.meetingId}`);
    if (!doc) throw new Error(`No meeting ${input.meetingId} in ${input.termId}.`);
    return json({ termId: input.termId, meeting: semesterMeetingView(doc, true) });
  },
};

const createSemesterReviewMeeting: ToolDef = {
  name: 'create_semester_review_meeting',
  title: 'Create a semester review meeting note',
  description:
    'Add a meeting note (title, date, optional Markdown notes and source link) to a term of the Semester review. ' +
    'Refused when the term already has a meeting with the same title and date, so a backfill is not added twice. ' +
    'Writes an mcp_audit_logs entry and returns the new id.',
  inputSchema: CreateSemesterReviewMeetingInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  async run(ctx, args) {
    const input = CreateSemesterReviewMeetingInput.parse(args);
    const collectionPath = `semester_reviews/${input.termId}/meetings`;
    const existing = await ctx.backend.listCollection(collectionPath, { limit: 500 });
    if (existing.some((doc) => asString(doc.data.title) === input.title && asString(doc.data.date) === input.date)) {
      throw new Error(`A meeting "${input.title}" on ${input.date} already exists in ${input.termId}.`);
    }
    const now = ctx.backend.serverTimestamp();
    const payload: FirestoreData = {
      title: input.title,
      date: input.date,
      notes: input.notes ?? '',
      ...(input.sourceUrl ? { sourceUrl: input.sourceUrl } : {}),
      createdAt: now,
      updatedAt: now,
      updatedBy: ctx.actor,
      updatedByName: ctx.actor.slice(0, 128),
    };
    const id = await ctx.backend.addDoc(collectionPath, payload);
    await appendAudit(ctx.backend, ctx, {
      tool: 'create_semester_review_meeting',
      action: 'create',
      targetType: 'semester_review_meeting',
      targetId: `${input.termId}/${id}`,
      summary: `Added meeting notes "${input.title}" to ${input.termId}`,
      changes: { title: input.title, date: input.date },
    });
    const created = await ctx.backend.getDoc(`${collectionPath}/${id}`);
    return json({ ok: true, meeting: semesterMeetingView(created ?? { id, data: payload }, true) });
  },
};

const updateSemesterReviewMeeting: ToolDef = {
  name: 'update_semester_review_meeting',
  title: 'Update a semester review meeting note',
  description:
    "Edit a Semester review meeting's title, date, notes or source link. Requires the meeting's current updatedAt; a stale value is refused so two writers cannot silently overwrite each other. " +
    'Anyone editing the notes live in the app sees new notes replace theirs. ' +
    'In the notes, a to-do is a "- [ ] " line; the app adds " ✅ YYYY-MM-DD" when someone ticks it. A quick update on a to-do (such as the answer to a to-do that asks a question) goes on an indented line under it that starts "  - Answer: " or "  - Update: ". ' +
    'Writes an mcp_audit_logs entry.',
  inputSchema: UpdateSemesterReviewMeetingInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  async run(ctx, args) {
    const input = UpdateSemesterReviewMeetingInput.parse(args);
    const path = `semester_reviews/${input.termId}/meetings/${input.meetingId}`;
    const patch: FirestoreData = {
      updatedAt: ctx.backend.serverTimestamp(),
      updatedBy: ctx.actor,
      updatedByName: ctx.actor.slice(0, 128),
    };
    if (input.title !== undefined) patch.title = input.title;
    if (input.date !== undefined) patch.date = input.date;
    if (input.notes !== undefined) {
      patch.notes = input.notes;
      // Tells the app's live editor to rewrite its copy from these notes (once).
      patch.externalEditAt = new Date().toISOString();
    }
    if (input.sourceUrl !== undefined) patch.sourceUrl = input.sourceUrl;
    const merged = await ctx.backend.runTransaction(async (tx) => {
      const current = await tx.get(path);
      if (!current) throw new Error(`No meeting ${input.meetingId} in ${input.termId}.`);
      const actualUpdatedAt = asString(serialize(current.data.updatedAt));
      if (actualUpdatedAt !== input.expectedUpdatedAt) {
        throw new Error(
          `Semester review meeting changed since it was read. Re-read get_semester_review_meeting; expected ${input.expectedUpdatedAt || 'none'}, found ${actualUpdatedAt || 'none'}.`
        );
      }
      tx.update(path, patch);
      return { ...current.data, ...patch };
    });

    await appendAudit(ctx.backend, ctx, {
      tool: 'update_semester_review_meeting',
      action: 'update',
      targetType: 'semester_review_meeting',
      targetId: `${input.termId}/${input.meetingId}`,
      summary: `Edited meeting notes "${asString(merged.title, input.meetingId)}" for ${input.termId}`,
      changes: Object.fromEntries(
        Object.keys(patch)
          .filter((key) => !['updatedAt', 'updatedBy', 'updatedByName', 'externalEditAt'].includes(key))
          .map((key) => [key, true])
      ),
    });

    return json({ ok: true, meeting: semesterMeetingView({ id: input.meetingId, data: merged }, true) });
  },
};

// ─── Gospel partners and who added a person ─────────────────────────────────
//
// `settings/partners` holds the team's dated pairings, the same records the
// app's Settings edits (src/lib/partnersModel.ts): `pairings` is a list of
// { id, members, startDate, endDate? }, a person in one pairing at a time.
// A person's `founders` are who added them; the Semester Review counts a
// person toward a pair when either partner added them while paired.

const PARTNERS_PATH = 'settings/partners';
const OPEN_END = '9999-12-31';

interface Pairing {
  id: string;
  members: string[];
  startDate: string;
  endDate?: string;
}

function pairingIdOf(members: string[], startDate: string): string {
  return `${[...members].sort().join('+')}@${startDate}`;
}

/** The stored pairings, cleaned the way the app cleans them. */
function cleanPairingList(raw: unknown): Pairing[] {
  const out: Pairing[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const record = (item ?? {}) as Record<string, unknown>;
    const members = [...new Set(asStringArray(record.members).filter(Boolean))];
    const startDate = asString(record.startDate);
    if (members.length < 2 || !DATE_PATTERN.test(startDate)) continue;
    const endDate = DATE_PATTERN.test(asString(record.endDate)) ? asString(record.endDate) : undefined;
    if (endDate && endDate < startDate) continue;
    out.push({
      id: asString(record.id) || pairingIdOf(members, startDate),
      members,
      startDate,
      ...(endDate ? { endDate } : {}),
    });
  }
  return out;
}

const pairingsOverlap = (a: Pairing, b: { startDate: string; endDate?: string | null }) =>
  a.startDate <= (b.endDate || OPEN_END) && b.startDate <= (a.endDate || OPEN_END);

const shiftDayKey = (day: string, days: number) => {
  const date = utcDay(day);
  date.setUTCDate(date.getUTCDate() + days);
  return ymd(date);
};

async function userNames(backend: FirestoreBackend): Promise<Map<string, string>> {
  const users = await backend.listCollection('users', { limit: MAX_SCAN });
  return new Map(users.map((u) => [u.id, asString(u.data.displayName) || asString(u.data.email) || u.id]));
}

function pairingView(pairing: Pairing, names: Map<string, string>) {
  return {
    ...pairing,
    endDate: pairing.endDate ?? null,
    memberNames: pairing.members.map((uid) => names.get(uid) ?? 'Unknown'),
  };
}

/** Change the stored pairings in one transaction, keeping the doc's other fields. */
async function changePairings(
  backend: FirestoreBackend,
  change: (current: Pairing[]) => Pairing[],
): Promise<{ before: Pairing[]; after: Pairing[] }> {
  return backend.runTransaction(async (tx) => {
    const doc = await tx.get(PARTNERS_PATH);
    const data = doc?.data ?? {};
    if (!Array.isArray(data.pairings) && data.byTerm) {
      throw new Error('The partners setting is still in its old per-term form; open Settings in the app once to move it.');
    }
    const before = cleanPairingList(data.pairings);
    const after = change(before);
    tx.set(PARTNERS_PATH, {
      ...data,
      pairings: after.map((p) => ({ id: p.id, members: p.members, startDate: p.startDate, ...(p.endDate ? { endDate: p.endDate } : {}) })),
    });
    return { before, after };
  });
}

const ListPartnerPairingsInput = z.object({
  onDay: z.string().regex(DATE_PATTERN).optional().describe('Only pairings that applied on this day (YYYY-MM-DD).'),
  memberId: z.string().trim().min(1).optional().describe('Only pairings this teammate (uid) is in.'),
});

const listPartnerPairings: ToolDef = {
  name: 'list_partner_pairings',
  title: 'List gospel partner pairings',
  description:
    'List the team\'s gospel partner pairings from Settings, each with its members, names, startDate and endDate ' +
    '(null while still open). A person counts toward a pair in the Semester Review when either partner added them ' +
    'while that pairing was in place.',
  inputSchema: ListPartnerPairingsInput.shape,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = ListPartnerPairingsInput.parse(args);
    const doc = await ctx.backend.getDoc(PARTNERS_PATH);
    const names = await userNames(ctx.backend);
    const pairings = cleanPairingList(doc?.data.pairings)
      .filter((p) => !input.onDay || (p.startDate <= input.onDay && input.onDay <= (p.endDate || OPEN_END)))
      .filter((p) => !input.memberId || p.members.includes(input.memberId))
      .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id));
    return json({
      total: pairings.length,
      ...(doc && !Array.isArray(doc.data.pairings) && doc.data.byTerm ? { legacyByTerm: asRecord(doc.data.byTerm) } : {}),
      pairings: pairings.map((p) => pairingView(p, names)),
    });
  },
};

const PairPartnersInput = z.object({
  members: z.array(z.string().trim().min(1)).min(2).max(6).describe('Teammate uids who go out together.'),
  startDate: z.string().regex(DATE_PATTERN).describe('First day they go out together (YYYY-MM-DD).'),
  endDate: z.string().regex(DATE_PATTERN).optional().describe('Last day, for a pairing that has already ended.'),
});

const pairPartners: ToolDef = {
  name: 'pair_partners',
  title: 'Pair gospel partners',
  description:
    'Record that these teammates go out together from startDate, as re-pairing in Settings does: each member\'s open ' +
    'pairing that began earlier ends the day before. Refused when it would overlap a pairing that has already ended ' +
    'or begins on or after startDate; remove a pairing recorded by mistake with remove_partner_pairing first. ' +
    'Writes an mcp_audit_logs entry.',
  inputSchema: PairPartnersInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  async run(ctx, args) {
    const input = PairPartnersInput.parse(args);
    const members = [...new Set(input.members)];
    if (members.length < 2) throw new Error('A pairing needs two different teammates.');
    if (input.endDate && input.endDate < input.startDate) throw new Error('endDate must be on or after startDate.');
    const names = await userNames(ctx.backend);
    const unknown = members.filter((uid) => !names.has(uid));
    if (unknown.length) throw new Error(`No teammate with uid ${unknown.join(', ')}.`);

    const candidate: Pairing = {
      id: pairingIdOf(members, input.startDate),
      members,
      startDate: input.startDate,
      ...(input.endDate ? { endDate: input.endDate } : {}),
    };
    const closedIds: string[] = [];
    const { after } = await changePairings(ctx.backend, (current) => {
      const shared = current.filter((p) => p.members.some((uid) => members.includes(uid)));
      const closable = shared.filter((p) => !p.endDate && p.startDate < input.startDate);
      const blocking = shared.find((p) => !closable.includes(p) && pairingsOverlap(p, candidate));
      if (blocking) {
        throw new Error(
          `That overlaps ${blocking.members.map((uid) => names.get(uid) ?? uid).join(' & ')} ` +
            `(${blocking.startDate} to ${blocking.endDate ?? 'now'}, id ${blocking.id}).`,
        );
      }
      const dayBefore = shiftDayKey(input.startDate, -1);
      closedIds.push(...closable.map((p) => p.id));
      return [...current.map((p) => (closable.includes(p) ? { ...p, endDate: dayBefore } : p)), candidate];
    });

    await appendAudit(ctx.backend, ctx, {
      tool: 'pair_partners',
      action: 'create',
      targetType: 'partner_pairing',
      targetId: candidate.id,
      summary:
        `Paired ${members.map((uid) => names.get(uid)).join(' & ')} from ${input.startDate}` +
        (closedIds.length ? `; ended ${closedIds.join(', ')} the day before` : ''),
      changes: { pairing: candidate, ended: closedIds },
    });
    return json({
      ok: true,
      pairing: pairingView(candidate, names),
      ended: after.filter((p) => closedIds.includes(p.id)).map((p) => pairingView(p, names)),
    });
  },
};

const EndPartnerPairingInput = z.object({
  pairingId: z.string().trim().min(1),
  endDate: z.string().regex(DATE_PATTERN).describe('Last day they went out together (YYYY-MM-DD), inclusive.'),
});

const endPartnerPairing: ToolDef = {
  name: 'end_partner_pairing',
  title: 'End a gospel partner pairing',
  description:
    'End an open pairing on endDate, as Settings does. An already ended pairing is left alone. ' +
    'Writes an mcp_audit_logs entry.',
  inputSchema: EndPartnerPairingInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = EndPartnerPairingInput.parse(args);
    const names = await userNames(ctx.backend);
    let ended: Pairing | null = null;
    await changePairings(ctx.backend, (current) => {
      const found = current.find((p) => p.id === input.pairingId);
      if (!found) throw new Error(`No pairing with id "${input.pairingId}".`);
      if (found.endDate) throw new Error(`That pairing already ended on ${found.endDate}.`);
      if (input.endDate < found.startDate) throw new Error(`endDate must be on or after ${found.startDate}.`);
      ended = { ...found, endDate: input.endDate };
      return current.map((p) => (p === found ? ended! : p));
    });
    const pairing = ended as unknown as Pairing;
    await appendAudit(ctx.backend, ctx, {
      tool: 'end_partner_pairing',
      action: 'update',
      targetType: 'partner_pairing',
      targetId: input.pairingId,
      summary: `Ended ${pairing.members.map((uid) => names.get(uid) ?? uid).join(' & ')} on ${input.endDate}`,
      changes: { endDate: input.endDate },
    });
    return json({ ok: true, pairing: pairingView(pairing, names) });
  },
};

const RemovePartnerPairingInput = z.object({ pairingId: z.string().trim().min(1) });

const removePartnerPairing: ToolDef = {
  name: 'remove_partner_pairing',
  title: 'Remove a mistaken gospel partner pairing',
  description:
    'Delete a pairing that was recorded by mistake, so it no longer counts for any day. To record that a real ' +
    'pairing stopped, use end_partner_pairing instead. The removed record is kept in the mcp_audit_logs entry.',
  inputSchema: RemovePartnerPairingInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = RemovePartnerPairingInput.parse(args);
    const names = await userNames(ctx.backend);
    let removed: Pairing | null = null;
    await changePairings(ctx.backend, (current) => {
      removed = current.find((p) => p.id === input.pairingId) ?? null;
      if (!removed) throw new Error(`No pairing with id "${input.pairingId}".`);
      return current.filter((p) => p !== removed);
    });
    const pairing = removed as unknown as Pairing;
    await appendAudit(ctx.backend, ctx, {
      tool: 'remove_partner_pairing',
      action: 'delete',
      targetType: 'partner_pairing',
      targetId: input.pairingId,
      summary: `Removed ${pairing.members.map((uid) => names.get(uid) ?? uid).join(' & ')} (${pairing.startDate} to ${pairing.endDate ?? 'now'})`,
      changes: { removed: pairing },
    });
    return json({ ok: true, removed: pairingView(pairing, names) });
  },
};

const SetContactFoundersInput = z.object({
  contactId: z.string().trim().min(1),
  founders: z.array(z.string().trim().min(1)).min(1).max(10).describe('Teammate uids who added this person.'),
});

const setContactFounders: ToolDef = {
  name: 'set_contact_founders',
  title: 'Set who added a person',
  description:
    'Replace who added a person (their founders), e.g. to correct a pair after the pairings are fixed. Each uid must ' +
    'be a teammate. visibleTo is recomputed from every tie. The old list is kept in the mcp_audit_logs entry.',
  inputSchema: SetContactFoundersInput.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = SetContactFoundersInput.parse(args);
    const founders = [...new Set(input.founders)];
    const names = await userNames(ctx.backend);
    const unknown = founders.filter((uid) => !names.has(uid));
    if (unknown.length) throw new Error(`No teammate with uid ${unknown.join(', ')}.`);
    const path = `contacts/${input.contactId}`;
    const result = await ctx.backend.runTransaction(async (tx) => {
      const current = await tx.get(path);
      if (!current) throw new Error(`No person with id "${input.contactId}".`);
      const previous = asStringArray(current.data.founders);
      const visibleTo = visibleToOf({ ...current.data, founders });
      tx.update(path, { founders, visibleTo, updatedAt: new Date().toISOString() });
      return { previous, visibleTo, name: asString(current.data.name) };
    });
    await appendAudit(ctx.backend, ctx, {
      tool: 'set_contact_founders',
      action: 'update',
      targetType: 'contact',
      targetId: input.contactId,
      summary: `Set who added ${result.name || input.contactId} to ${founders.map((uid) => names.get(uid)).join(' & ')}`,
      changes: { founders, previousFounders: result.previous },
    });
    return json({
      ok: true,
      contactId: input.contactId,
      founders,
      founderNames: founders.map((uid) => names.get(uid)),
      previousFounders: result.previous,
      visibleTo: result.visibleTo,
    });
  },
};

// ─── Registration ───────────────────────────────────────────────────────────


const GetWeeklyDigestInput = z.object({
  semester: z.enum(['Fall', 'Spring']).default('Fall'),
  year: z.number().int().min(2022).max(2035).default(2026),
  weekNumber: z.number().int().min(1).max(20).default(16),
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Issue date (yyyy-MM-dd).'),
  windowStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Updates window start (yyyy-MM-dd).'),
  windowEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Updates window end (yyyy-MM-dd).'),
  upcomingEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Upcoming events window end (yyyy-MM-dd).'),
});

const getWeeklyDigest: ToolDef = {
  name: 'get_weekly_digest',
  title: 'Get weekly newsletter digest',
  description:
    'Build a structured bilingual (EN/ES) weekly newsletter digest from Firestore events, rhythms, ' +
    'attendance counts, and anonymized active team prayer burdens.',
  inputSchema: GetWeeklyDigestInput.shape,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(ctx, args) {
    const input = GetWeeklyDigestInput.parse(args);
    const [eventDocs, rhythmDocs, prayerDocs, contactDocs] = await Promise.all([
      ctx.backend.listCollection('events', { limit: MAX_SCAN }),
      ctx.backend.listCollection('rhythms', { limit: MAX_SCAN }),
      ctx.backend.listCollection('prayers', { limit: MAX_SCAN }),
      ctx.backend.listCollection('contacts', { limit: MAX_SCAN }),
    ]);

    const digest = buildMcpWeeklyDigest({
      ...input,
      gatherings: eventDocs.map((d) => {
        const g = normalizeGathering(d);
        return {
          id: d.id,
          name: asString(g.name),
          date: dayOf(g.date),
          order: Number(g.order ?? 0),
          rhythmId: asString(g.rhythmId) || undefined,
          location: asString(g.location) || undefined,
          cancelled: g.cancelled === true,
          attendance: g.attendance as { present?: string[]; absent?: string[] } | undefined,
        };
      }),
      rhythms: rhythmDocs.map((d) => {
        const data = asRecord(d.data);
        return {
          id: d.id,
          name: asString(data.name),
          location: asString(data.location) || undefined,
        };
      }),
      prayers: prayerDocs.map((d) => {
        const data = asRecord(d.data);
        return {
          id: d.id,
          contactId: asString(data.contactId),
          burden: asString(data.burden),
          status: asString(data.status, 'pending'),
          teamPrayer: typeof data.teamPrayer === 'boolean' ? data.teamPrayer : undefined,
        };
      }),
      contacts: contactDocs.map((d) => {
        const data = asRecord(d.data);
        return {
          id: d.id,
          name: asString(data.name),
          prayerListRemoved: data.prayerListRemoved,
        };
      }),
    });

    return json(digest);
  },
};

export const TOOLS: readonly ToolDef[] = [
  getWeeklyDigest,
  listContacts,
  getContact,
  createContact,
  updateContact,
  deleteContact,
  findDuplicateContacts,
  logInteraction,
  listInteractions,
  interactionStats,
  updateInteraction,
  deleteInteraction,
  listTasks,
  getTask,
  createTask,
  updateTask,
  deleteTask,
  listGatherings,
  getGathering,
  createGathering,
  listRhythms,
  createRhythm,
  updateRhythm,
  updateGathering,
  renumberRhythm,
  setGatheringAttendance,
  deleteGathering,
  listPrayers,
  getPrayer,
  createPrayer,
  updatePrayer,
  deletePrayer,
  listStages,
  listCoordinationNotes,
  listCoordinationDocs,
  getCoordinationDoc,
  createCoordinationDoc,
  updateCoordinationDoc,
  getSemesterReview,
  updateSemesterReview,
  listSemesterReviewMeetings,
  getSemesterReviewMeeting,
  createSemesterReviewMeeting,
  updateSemesterReviewMeeting,
  listPartnerPairings,
  pairPartners,
  endPartnerPairing,
  removePartnerPairing,
  setContactFounders,
];

export function createMcpServer(backend: FirestoreBackend, actor = DEFAULT_ACTOR): McpServer {
  const server = new McpServer(
    {
      name: 'cisa-work-tracker',
      version: '1.0.0',
      title: 'CISA Campus Work Tracker',
    },
    {
      instructions:
        'Read and manage the CISA Campus Work Tracker: people, interactions, to-dos, gatherings, ' +
        'prayers, directory stages, the Board\'s coordination docs and its legacy coordination notes. Every write is appended to ' +
        'mcp_audit_logs. Prefer list_contacts / list_tasks before creating anything, and confirm a ' +
        'person\'s id with get_contact before updating or deleting them. For report numbers from the ' +
        'interaction log use interaction_stats. Gospel partner pairings: list_partner_pairings, then ' +
        'pair_partners / end_partner_pairing / remove_partner_pairing; who added a person: set_contact_founders. ' +
        'Combining duplicate people is done in the app.',
    }
  );

  for (const tool of TOOLS) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations,
      },
      async (args) => {
        try {
          const result = await tool.run({ backend, actor }, args);
          return {
            content: [{ type: 'text' as const, text: result.text }],
            isError: result.isError,
          };
        } catch (error) {
          return {
            content: [{ type: 'text' as const, text: `Error: ${errorMessage(error)}` }],
            isError: true,
          };
        }
      }
    );
  }

  return server;
}
