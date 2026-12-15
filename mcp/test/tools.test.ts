// Tool-layer tests. The backend is in memory, so these run with no Firebase,
// no credentials and no network.
import { describe, expect, it } from 'vitest';
import type { FirestoreBackend } from '../src/backend.ts';
import { MemoryBackend } from '../src/memory.ts';
import { TOOLS, type ToolContext, type ToolDef } from '../src/tools.ts';

function tool(name: string): ToolDef {
  const found = TOOLS.find((candidate) => candidate.name === name);
  if (!found) throw new Error(`No tool ${name}`);
  return found;
}

function ctxFor(backend: FirestoreBackend): ToolContext {
  return { backend, actor: 'test' };
}

async function call(backend: FirestoreBackend, name: string, args: unknown) {
  const result = await tool(name).run(ctxFor(backend), args);
  return { ...result, body: result.text ? JSON.parse(result.text) : undefined };
}

async function audits(backend: FirestoreBackend) {
  return backend.listCollection('mcp_audit_logs', { limit: 100 });
}

describe('semester review notes', () => {
  it('reads every section and edits plain notes without dropping pins', async () => {
    const backend = new MemoryBackend();
    await backend.runTransaction(async (tx) => {
      tx.set('semester_reviews/fall-2026/sections/campus', {
        notes: 'Old campus notes',
        pins: ['campus-attendance'],
        updatedAt: '2026-12-01T00:00:00.000Z',
        updatedBy: 'u-1',
        updatedByName: 'Pat',
      });
    });

    const read = await call(backend, 'get_semester_review', { termId: 'fall-2026' });
    expect(read.body.termId).toBe('fall-2026');
    expect(read.body.sections).toHaveLength(7);
    expect(read.body.sections.find((s: { section: string }) => s.section === 'campus')).toMatchObject({
      notes: 'Old campus notes',
      pins: ['campus-attendance'],
    });
    const missing = read.body.sections.find((s: { section: string }) => s.section === 'report');
    expect(missing.notes).toBe('');
    expect(missing.updatedAt).toBeNull();

    const current = read.body.sections.find((s: { section: string }) => s.section === 'campus');
    const edited = await call(backend, 'update_semester_review', {
      termId: 'fall-2026',
      section: 'campus',
      notes: 'New campus notes',
      expectedUpdatedAt: current.updatedAt,
    });
    expect(edited.body.section.notes).toBe('New campus notes');
    expect(edited.body.section.pins).toEqual(['campus-attendance']);
    const stored = await backend.getDoc('semester_reviews/fall-2026/sections/campus');
    expect(stored?.data.notes).toBe('New campus notes');
    expect(stored?.data.pins).toEqual(['campus-attendance']);
    // The app's live editor rewrites its copy from these notes on this token.
    expect(typeof stored?.data.externalEditAt).toBe('string');
    expect(Number.isNaN(Date.parse(stored?.data.externalEditAt as string))).toBe(false);

    const log = await audits(backend);
    expect(log[0].data).toMatchObject({
      actor: 'test',
      tool: 'update_semester_review',
      action: 'update',
      targetId: 'fall-2026/campus',
    });

    await expect(
      call(backend, 'update_semester_review', {
        termId: 'fall-2026',
        section: 'campus',
        notes: 'Stale write',
        expectedUpdatedAt: current.updatedAt,
      })
    ).rejects.toThrow(/changed since it was read/);
  });
});

describe('semester review meeting notes', () => {
  it('creates, lists, reads and edits a meeting, and refuses a stale edit', async () => {
    const backend = new MemoryBackend();
    const created = await call(backend, 'create_semester_review_meeting', {
      termId: 'fall-2026',
      title: 'Team Review Dec 8, 2026 Tue AM',
      date: '2026-12-08',
      notes: '## Gemini notes\n- Decided to keep Tuesday meetings',
      sourceUrl: 'https://docs.google.com/document/d/abc',
    });
    expect(created.body.ok).toBe(true);
    const id = created.body.meeting.id as string;
    expect(id).toBeTruthy();
    const stored = await backend.getDoc(`semester_reviews/fall-2026/meetings/${id}`);
    expect(stored?.data).toMatchObject({
      title: 'Team Review Dec 8, 2026 Tue AM',
      date: '2026-12-08',
      sourceUrl: 'https://docs.google.com/document/d/abc',
      updatedBy: 'test',
    });
    expect(stored?.data.createdAt).toBeDefined();

    const listed = await call(backend, 'list_semester_review_meetings', { termId: 'fall-2026' });
    expect(listed.body.meetings).toHaveLength(1);
    expect(listed.body.meetings[0]).toMatchObject({
      id,
      title: 'Team Review Dec 8, 2026 Tue AM',
      date: '2026-12-08',
      sourceUrl: 'https://docs.google.com/document/d/abc',
      notesLength: '## Gemini notes\n- Decided to keep Tuesday meetings'.length,
    });
    expect(listed.body.meetings[0].notes).toBeUndefined();
    expect(listed.body.meetings[0].updatedAt).toBeTruthy();

    const read = await call(backend, 'get_semester_review_meeting', { termId: 'fall-2026', meetingId: id });
    expect(read.body.meeting.notes).toBe('## Gemini notes\n- Decided to keep Tuesday meetings');

    const edited = await call(backend, 'update_semester_review_meeting', {
      termId: 'fall-2026',
      meetingId: id,
      notes: 'Rewritten',
      expectedUpdatedAt: read.body.meeting.updatedAt,
    });
    expect(edited.body.meeting.notes).toBe('Rewritten');
    expect(edited.body.meeting.title).toBe('Team Review Dec 8, 2026 Tue AM');
    const after = await backend.getDoc(`semester_reviews/fall-2026/meetings/${id}`);
    expect(after?.data.notes).toBe('Rewritten');
    expect(after?.data.createdAt).toEqual(stored?.data.createdAt);
    expect(typeof after?.data.externalEditAt).toBe('string');

    const log = await audits(backend);
    expect(log.map((entry) => entry.data.tool)).toEqual(
      expect.arrayContaining(['create_semester_review_meeting', 'update_semester_review_meeting'])
    );
    expect(log.find((entry) => entry.data.tool === 'update_semester_review_meeting')?.data).toMatchObject({
      actor: 'test',
      action: 'update',
      targetType: 'semester_review_meeting',
      targetId: `fall-2026/${id}`,
      changes: { notes: true },
    });

    await expect(
      call(backend, 'update_semester_review_meeting', {
        termId: 'fall-2026',
        meetingId: id,
        notes: 'Stale write',
        expectedUpdatedAt: read.body.meeting.updatedAt,
      })
    ).rejects.toThrow(/changed since it was read/);
  });

  it('refuses a second meeting with the same title and date in a term', async () => {
    const backend = new MemoryBackend();
    const args = { termId: 'fall-2026', title: 'Team Review Dec 8, 2026 Tue AM', date: '2026-12-08' };
    await call(backend, 'create_semester_review_meeting', args);
    await expect(call(backend, 'create_semester_review_meeting', args)).rejects.toThrow(/already exists/);
    // The same title on another date, or in another term, is a different meeting.
    await call(backend, 'create_semester_review_meeting', { ...args, date: '2026-12-09' });
    await call(backend, 'create_semester_review_meeting', { ...args, termId: 'spring-2027' });
    const listed = await call(backend, 'list_semester_review_meetings', { termId: 'fall-2026' });
    expect(listed.body.meetings).toHaveLength(2);
  });

  it('rejects a bad term id and a missing meeting', async () => {
    const backend = new MemoryBackend();
    await expect(
      call(backend, 'create_semester_review_meeting', { termId: 'autumn', title: 'x', date: '2026-12-08' })
    ).rejects.toThrow();
    await expect(
      call(backend, 'get_semester_review_meeting', { termId: 'fall-2026', meetingId: 'nope' })
    ).rejects.toThrow(/No meeting/);
    await expect(
      call(backend, 'update_semester_review_meeting', {
        termId: 'fall-2026',
        meetingId: 'nope',
        notes: 'x',
        expectedUpdatedAt: '',
      })
    ).rejects.toThrow(/No meeting/);
  });
});

describe('create_contact', () => {
  it('creates a person with app-shaped fields and an audit entry', async () => {
    const backend = new MemoryBackend();
    const res = await call(backend, 'create_contact', {
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      stage: 'New',
      tags: ['first-year', 'first-year', 'housed'],
      createdById: 'uid-1',
      createdByName: 'Tony',
    });

    expect(res.isError).toBeUndefined();
    expect(res.body.ok).toBe(true);
    expect(res.body.contact.name).toBe('Ada Lovelace');
    expect(res.body.contact.initials).toBe('AL');
    expect(res.body.contact.tags).toEqual(['first-year', 'housed']);
    expect(res.body.contact.visibleTo).toEqual(['uid-1']);

    const stored = await backend.getDoc(`contacts/${res.body.contactId}`);
    expect(stored?.data.stage).toBe('New');
    expect(stored?.data.lastSeen).toBe('Just now');

    const log = await audits(backend);
    expect(log).toHaveLength(1);
    expect(log[0].data).toMatchObject({
      actor: 'test',
      tool: 'create_contact',
      action: 'create',
      targetType: 'contact',
      targetId: res.body.contactId,
    });
  });

  it('rejects an empty name', async () => {
    const backend = new MemoryBackend();
    await expect(call(backend, 'create_contact', { name: '   ' })).rejects.toThrow();
    expect(await backend.listCollection('contacts')).toHaveLength(0);
  });
});

describe('list_contacts and get_contact', () => {
  it('filters by stage, tag and free text and sorts by name', async () => {
    const backend = new MemoryBackend();
    await backend.addDoc('contacts', {
      name: 'Zoe Park',
      stage: 'Walking',
      tags: ['sophomore'],
      email: 'zoe@example.com',
      notes: 'Meets on Tuesdays',
    });
    await backend.addDoc('contacts', {
      name: 'Ben Ortiz',
      stage: 'New',
      tags: ['first-year'],
      email: 'ben@example.com',
    });

    const byStage = await call(backend, 'list_contacts', { stage: 'walking' });
    expect(byStage.body.total).toBe(1);
    expect(byStage.body.contacts[0].name).toBe('Zoe Park');

    const byTag = await call(backend, 'list_contacts', { tag: 'FIRST-YEAR' });
    expect(byTag.body.contacts.map((person: { name: string }) => person.name)).toEqual([
      'Ben Ortiz',
    ]);

    const byText = await call(backend, 'list_contacts', { query: 'tuesdays' });
    expect(byText.body.total).toBe(1);

    const all = await call(backend, 'list_contacts', {});
    expect(all.body.contacts.map((person: { name: string }) => person.name)).toEqual([
      'Ben Ortiz',
      'Zoe Park',
    ]);
  });

  it('returns interactions and prayers for one person', async () => {
    const backend = new MemoryBackend();
    const contactId = await backend.addDoc('contacts', { name: 'Ada Lovelace', stage: 'New' });
    await backend.addDoc(`contacts/${contactId}/interactions`, {
      content: 'Coffee after the meeting',
      dateTime: '2026-11-01T10:00:00.000Z',
      type: 'chat',
    });
    await backend.addDoc('prayers', {
      contactId,
      burden: 'Settling into the dorm',
      status: 'pending',
      date: '2026-11-02',
    });

    const res = await call(backend, 'get_contact', {
      contactId,
      includeInteractions: true,
      includePrayers: true,
    });
    expect(res.body.contact.name).toBe('Ada Lovelace');
    expect(res.body.interactions).toHaveLength(1);
    expect(res.body.prayers).toHaveLength(1);
  });

  it('reports an unknown id instead of returning an empty document', async () => {
    const backend = new MemoryBackend();
    await expect(call(backend, 'get_contact', { contactId: 'nope' })).rejects.toThrow(
      /No contact with id "nope"/
    );
  });
});

describe('update_contact', () => {
  it('patches only the supplied fields and records what changed', async () => {
    const backend = new MemoryBackend();
    const contactId = await backend.addDoc('contacts', {
      name: 'Ada Lovelace',
      stage: 'New',
      notes: 'keep me',
    });

    const res = await call(backend, 'update_contact', {
      contactId,
      stage: 'Walking',
      tags: ['housed'],
    });

    expect(res.body.contact.stage).toBe('Walking');
    expect(res.body.contact.notes).toBe('keep me');
    expect(res.body.contact.tags).toEqual(['housed']);

    const stored = await backend.getDoc(`contacts/${contactId}`);
    expect(stored?.data.stage).toBe('Walking');

    const log = await audits(backend);
    expect(log[0].data.action).toBe('update');
    expect(log[0].data.changes).toEqual({ stage: 'Walking', tags: ['housed'] });
  });
  it('hand-sets or clears last seen and last reached, recording the old values', async () => {
    const backend = new MemoryBackend();
    const contactId = await backend.addDoc('contacts', {
      name: 'Ricky',
      createdAt: '2026-08-13T22:12:50.143Z',
      lastSeen: '2026-03-04',
      lastContactedDate: '2026-03-04',
      reachedAt: '2026-03-04',
    });

    const res = await call(backend, 'update_contact', {
      contactId,
      lastSeen: '2026-08-13',
      lastContactedDate: '',
      reachedAt: '',
    });

    expect(res.body.contact.lastSeen).toBe('2026-08-13');
    const stored = await backend.getDoc(`contacts/${contactId}`);
    expect(stored?.data.lastSeen).toBe('2026-08-13');
    expect(stored?.data.lastContactedDate).toBeNull();
    expect(stored?.data.reachedAt).toBeNull();

    const log = await audits(backend);
    expect(log[0].data.changes).toMatchObject({
      lastSeen: '2026-08-13',
      lastContactedDate: null,
      reachedAt: null,
      before: { lastSeen: '2026-03-04', lastContactedDate: '2026-03-04', reachedAt: '2026-03-04' },
    });
  });

  it('refuses an activity stamp that is not a date', async () => {
    const backend = new MemoryBackend();
    const contactId = await backend.addDoc('contacts', { name: 'Ada' });
    await expect(call(backend, 'update_contact', { contactId, lastSeen: 'Just now' })).rejects.toThrow();
    await expect(call(backend, 'update_contact', { contactId, reachedAt: '2026-13-45' })).rejects.toThrow();
  });
});

describe('log_interaction', () => {
  it('appends the interaction and stamps the contact activity fields', async () => {
    const backend = new MemoryBackend();
    const contactId = await backend.addDoc('contacts', { name: 'Ada Lovelace', stage: 'New' });

    const res = await call(backend, 'log_interaction', {
      contactId,
      content: 'Read Romans 8 together',
      type: 'meeting',
      dateTime: '2026-11-10T18:30:00.000Z',
      byId: 'uid-1',
      byName: 'Tony',
    });

    expect(res.body.ok).toBe(true);
    expect(res.body.interactionId).toBeTruthy();

    const interaction = await backend.getDoc(
      `contacts/${contactId}/interactions/${res.body.interactionId}`
    );
    expect(interaction?.data.content).toBe('Read Romans 8 together');
    expect(interaction?.data.type).toBe('meeting');

    const contact = await backend.getDoc(`contacts/${contactId}`);
    expect(contact?.data.lastSeen).toBe('2026-11-10T18:30:00.000Z');
    expect(contact?.data.lastContactedBy).toBe('Tony');
    expect(contact?.data.reachedAt).toBe('2026-11-10T18:30:00.000Z');

    const log = await audits(backend);
    expect(log[0].data).toMatchObject({
      tool: 'log_interaction',
      targetType: 'interaction',
      targetId: res.body.interactionId,
    });
  });

  it('logs a visit, and two people seen at once can share a groupId (#2135)', async () => {
    const backend = new MemoryBackend();
    const ama = await backend.addDoc('contacts', { name: 'Ama' });
    const kofi = await backend.addDoc('contacts', { name: 'Kofi' });
    const groupId = 'visit-2026-11-02-dinner';

    const first = await call(backend, 'log_interaction', {
      contactId: ama,
      content: 'Dinner with the family',
      type: 'visit',
      dateTime: '2026-11-02',
      groupId,
    });
    await call(backend, 'log_interaction', {
      contactId: kofi,
      content: 'Dinner with the family',
      type: 'visit',
      dateTime: '2026-11-02',
      groupId,
    });

    const stored = await backend.getDoc(`contacts/${ama}/interactions/${first.body.interactionId}`);
    expect(stored?.data.type).toBe('visit');
    expect(stored?.data.groupId).toBe(groupId);
    expect(first.body.type).toBe('visit');

    const listed = await call(backend, 'list_interactions', { type: 'visit' });
    expect(listed.body.total).toBe(2);
    expect(listed.body.interactions.map((row: { groupId: string }) => row.groupId)).toEqual([groupId, groupId]);
  });

  it('refuses a groupId longer than a Firestore rule accepts (#2135)', async () => {
    const backend = new MemoryBackend();
    const contactId = await backend.addDoc('contacts', { name: 'Ama' });
    await expect(
      call(backend, 'log_interaction', {
        contactId,
        content: 'Dinner',
        type: 'visit',
        groupId: 'g'.repeat(129),
      }),
    ).rejects.toThrow();
  });

  it('refuses to log against a missing person', async () => {
    const backend = new MemoryBackend();
    await expect(
      call(backend, 'log_interaction', { contactId: 'missing', content: 'Hello' })
    ).rejects.toThrow(/No contact with id "missing"/);
  });
});

describe('tasks', () => {
  it('creates a to-do with the contact name resolved and audits it', async () => {
    const backend = new MemoryBackend();
    const contactId = await backend.addDoc('contacts', { name: 'Ada Lovelace' });

    const res = await call(backend, 'create_task', {
      title: 'Follow up about the study',
      dueDate: '2026-11-20',
      priority: 'high',
      contactId,
      assigneeId: 'uid-1',
    });

    expect(res.body.task.contactName).toBe('Ada Lovelace');
    expect(res.body.task.status).toBe('pending');
    expect(res.body.task.priority).toBe('high');

    const log = await audits(backend);
    expect(log[0].data).toMatchObject({ tool: 'create_task', targetType: 'task' });
  });

  it('lists soonest-first with undated last and updates status', async () => {
    const backend = new MemoryBackend();
    await backend.addDoc('tasks', { title: 'Later', dueDate: '2026-12-01', status: 'pending', priority: 'low' });
    await backend.addDoc('tasks', { title: 'Undated', dueDate: null, status: 'pending', priority: 'low' });
    const soon = await backend.addDoc('tasks', {
      title: 'Soon',
      dueDate: '2026-11-18',
      status: 'pending',
      priority: 'high',
    });

    const pending = await call(backend, 'list_tasks', { status: 'pending' });
    expect(pending.body.tasks.map((task: { title: string }) => task.title)).toEqual([
      'Soon',
      'Later',
      'Undated',
    ]);

    const done = await call(backend, 'update_task', { taskId: soon, status: 'completed' });
    expect(done.body.task.status).toBe('completed');

    const high = await call(backend, 'list_tasks', { priority: 'high' });
    expect(high.body.total).toBe(1);
    expect((await audits(backend)).at(-1)?.data.action).toBe('update');

    const noop = await call(backend, 'update_task', { taskId: soon });
    expect(noop.body.task.status).toBe('completed');
  });
});

describe('gatherings', () => {
  it('filters by date and cancelled, then resolves the rhythm', async () => {
    const backend = new MemoryBackend();
    const rhythmId = await backend.addDoc('rhythms', {
      name: 'Wednesday Bible Study',
      location: 'Student Union 2',
      roster: ['c1', 'c2'],
    });
    const gatheringId = await backend.addDoc('events', {
      name: '',
      date: '2026-11-11',
      order: 1,
      rhythmId,
      attendance: { present: ['c1'], absent: ['c2'] },
    });
    await backend.addDoc('events', {
      name: 'Cancelled night',
      date: '2026-11-18',
      order: 2,
      cancelled: true,
    });

    const listed = await call(backend, 'list_gatherings', {
      from: '2026-11-01',
      to: '2026-11-30',
    });
    expect(listed.body.total).toBe(1);

    const all = await call(backend, 'list_gatherings', { includeCancelled: true });
    expect(all.body.total).toBe(2);

    const one = await call(backend, 'get_gathering', { gatheringId });
    expect(one.body.name).toBe('Wednesday Bible Study');
    expect(one.body.location).toBe('Student Union 2');
    expect(one.body.roster).toEqual(['c1', 'c2']);
    expect(one.body.attendance).toMatchObject({ presentCount: 1, absentCount: 1 });
  });
});

describe('prayers', () => {
  it('filters by person and team visibility', async () => {
    const backend = new MemoryBackend();
    await backend.addDoc('prayers', {
      contactId: 'c1',
      burden: 'Family',
      status: 'pending',
      date: '2026-11-01',
      teamPrayer: true,
    });
    await backend.addDoc('prayers', {
      contactId: 'c1',
      burden: 'Private',
      status: 'ongoing',
      date: '2026-11-02',
      teamPrayer: false,
    });
    await backend.addDoc('prayers', {
      contactId: 'c2',
      burden: 'Studies',
      status: 'answered',
      date: '2026-11-03',
    });

    const team = await call(backend, 'list_prayers', { teamOnly: true });
    expect(team.body.prayers.map((prayer: { burden: string }) => prayer.burden)).toEqual([
      'Studies',
      'Family',
    ]);

    const one = await call(backend, 'list_prayers', { contactId: 'c1' });
    expect(one.body.total).toBe(2);
    expect(one.body.prayers[0].burden).toBe('Private');
  });
});

describe('stages', () => {
  it('returns stages in display order', async () => {
    const backend = new MemoryBackend();
    await backend.addDoc('stages', { label: 'Walking', color: 'green', order: 2 });
    await backend.addDoc('stages', { label: 'New', color: 'blue', order: 1 });

    const res = await call(backend, 'list_stages', {});
    expect(res.body.stages.map((stage: { label: string }) => stage.label)).toEqual([
      'New',
      'Walking',
    ]);
  });
});

describe('coordination docs', () => {
  it('lists active pages newest first, truncates bodies, and hides a legacy guest key', async () => {
    const backend = new MemoryBackend();
    const newer = await backend.addDoc('board_docs', {
      date: '2026-11-08',
      title: 'Sunday coordination',
      summary: 'Follow up with Ada',
      md: '# Sunday\nTalk to Ada about the study.',
      audience: 'team',
      pinned: true,
      guestAccess: { enabled: true, key: 'sec_do_not_leak', permission: 'view' },
      updatedAt: new Date('2026-11-08T19:00:00Z'),
    });
    await backend.addDoc('board_docs', {
      date: '2026-11-01',
      title: 'Earlier page',
      md: 'old',
      audience: 'everyone',
    });
    await backend.addDoc('board_docs', {
      date: '2026-11-09',
      title: 'Trashed page',
      md: 'gone',
      deletedAt: new Date('2026-11-09T10:00:00Z'),
    });

    const res = await call(backend, 'list_coordination_docs', { bodyChars: 10 });
    expect(res.body.total).toBe(2);
    expect(res.body.docs.map((doc: { title: string }) => doc.title)).toEqual([
      'Sunday coordination',
      'Earlier page',
    ]);
    expect(res.body.docs[0].id).toBe(newer);
    expect(res.body.docs[0].md).toBe('# Sunday\nT…');
    expect(res.body.docs[0].bodyTruncated).toBe(true);
    expect(res.body.docs[0].guestAccess).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('sec_do_not_leak');

    const trashed = await call(backend, 'list_coordination_docs', { includeDeleted: true });
    expect(trashed.body.total).toBe(3);

    const filtered = await call(backend, 'list_coordination_docs', { from: '2026-11-05' });
    expect(filtered.body.docs.map((doc: { title: string }) => doc.title)).toEqual([
      'Sunday coordination',
    ]);
  });

  it('gets one page with its full body', async () => {
    const backend = new MemoryBackend();
    const id = await backend.addDoc('board_docs', {
      date: '2026-11-08',
      title: 'Sunday coordination',
      md: '# Full body',
    });

    const res = await call(backend, 'get_coordination_doc', { docId: id });
    expect(res.isError).toBeUndefined();
    expect(res.body.doc.md).toBe('# Full body');
    expect(res.body.doc.title).toBe('Sunday coordination');

    const missing = await tool('get_coordination_doc').run(ctxFor(backend), { docId: 'missing' });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain('No coordination doc');
  });
  it('edits a page with the expected revision and audits the write', async () => {
    const backend = new MemoryBackend();
    const updatedAt = '2026-11-08T19:00:00.000Z';
    const id = await backend.addDoc('board_docs', {
      date: '2026-11-08',
      title: 'Sunday coordination',
      md: '# Old body',
      summary: 'Old summary',
      audience: 'team',
      updatedAt: new Date(updatedAt),
    });

    const res = await call(backend, 'update_coordination_doc', {
      docId: id,
      expectedUpdatedAt: updatedAt,
      title: 'Sunday coordination — revised',
      md: '# New body\n\nFollow up with Ada.',
      updatedByName: 'Tony',
    });

    expect(res.body.ok).toBe(true);
    expect(res.body.doc.title).toBe('Sunday coordination — revised');
    expect(res.body.doc.md).toBe('# New body\n\nFollow up with Ada.');
    expect(res.body.doc.summary).toBe('New body Follow up with Ada.');
    expect(res.body.doc.updatedByName).toBe('Tony');

    const stored = await backend.getDoc(`board_docs/${id}`);
    expect(stored?.data.md).toBe('# New body\n\nFollow up with Ada.');
    // The live editor rewrites its Yjs copy from `md` when it sees this token.
    expect(stored?.data.externalEditAt).toBe(stored?.data.updatedAt);

    const log = await audits(backend);
    expect(log[0].data).toMatchObject({
      tool: 'update_coordination_doc',
      targetType: 'board_doc',
      targetId: id,
    });
  });

  it('marks only Markdown edits for the live editor to apply', async () => {
    const backend = new MemoryBackend();
    const updatedAt = '2026-11-08T19:00:00.000Z';
    const id = await backend.addDoc('board_docs', {
      date: '2026-11-08',
      title: 'Sunday coordination',
      md: 'body',
      updatedAt: new Date(updatedAt),
    });

    await call(backend, 'update_coordination_doc', {
      docId: id,
      expectedUpdatedAt: updatedAt,
      title: 'Renamed',
    });

    const stored = await backend.getDoc(`board_docs/${id}`);
    expect(stored?.data.title).toBe('Renamed');
    expect(stored?.data.externalEditAt).toBeUndefined();
  });

  it('refuses an edit when the page changed since it was read', async () => {
    const backend = new MemoryBackend();
    const id = await backend.addDoc('board_docs', {
      date: '2026-11-08',
      title: 'Sunday coordination',
      md: 'body',
      updatedAt: new Date('2026-11-08T19:00:00.000Z'),
    });

    await expect(
      tool('update_coordination_doc').run(ctxFor(backend), {
        docId: id,
        expectedUpdatedAt: '2026-11-08T18:00:00.000Z',
        md: 'replacement',
      })
    ).rejects.toThrow('changed since it was read');
  });

  it('creates a team page in the app\'s shape and audits the write', async () => {
    const backend = new MemoryBackend();

    const res = await call(backend, 'create_coordination_doc', {
      title: 'Reports - Campus Work',
      date: '2026-12-07',
      md: '# Spring 26 Report\n\nGeneral overview.',
      createdByName: 'Tony',
    });

    expect(res.body.ok).toBe(true);
    const id = res.body.docId;
    expect(res.body.doc).toMatchObject({
      id,
      title: 'Reports - Campus Work',
      date: '2026-12-07',
      md: '# Spring 26 Report\n\nGeneral overview.',
      summary: 'Spring 26 Report General overview.',
      audience: 'team',
      deleted: false,
    });

    const stored = await backend.getDoc(`board_docs/${id}`);
    expect(stored?.data).toMatchObject({
      createdBy: 'test',
      createdByName: 'Tony',
      updatedBy: 'test',
      updatedByName: 'Tony',
    });
    expect(stored?.data.createdAt).toBeDefined();
    expect(stored?.data.updatedAt).toBeDefined();

    // It reads back and edits like any other page.
    const read = await call(backend, 'get_coordination_doc', { docId: id });
    const edited = await call(backend, 'update_coordination_doc', {
      docId: id,
      expectedUpdatedAt: read.body.doc.updatedAt,
      title: 'Renamed',
    });
    expect(edited.body.ok).toBe(true);

    const log = await audits(backend);
    expect(log.map((entry) => entry.data)).toContainEqual(
      expect.objectContaining({
        tool: 'create_coordination_doc',
        action: 'create',
        targetType: 'board_doc',
        targetId: id,
      })
    );
  });

  it('refuses a page body larger than the app can save', async () => {
    const backend = new MemoryBackend();
    await expect(
      tool('create_coordination_doc').run(ctxFor(backend), {
        title: 'Too big',
        md: 'x'.repeat(100001),
      })
    ).rejects.toThrow();
  });

  it('refuses to edit a page in Trash', async () => {
    const backend = new MemoryBackend();
    const id = await backend.addDoc('board_docs', {
      date: '2026-11-08',
      title: 'Trashed',
      md: 'body',
      updatedAt: new Date('2026-11-08T19:00:00.000Z'),
      deletedAt: new Date('2026-11-09T10:00:00.000Z'),
    });

    await expect(
      tool('update_coordination_doc').run(ctxFor(backend), {
        docId: id,
        expectedUpdatedAt: '2026-11-08T19:00:00.000Z',
        md: 'replacement',
      })
    ).rejects.toThrow('in Trash');
  });
});

describe('coordination notes', () => {
  it('hides archived and deleted notes and truncates long bodies', async () => {
    const backend = new MemoryBackend();
    await backend.addDoc('board_notes', {
      type: 'learning',
      series: 'Team',
      title: 'Ask earlier',
      body: 'x'.repeat(50),
      date: '2026-11-05',
      tags: ['follow-up'],
    });
    await backend.addDoc('board_notes', {
      type: 'record',
      series: 'Outreach',
      title: 'Archived record',
      body: 'old',
      date: '2026-11-04',
      archivedAt: new Date('2026-11-06'),
    });
    await backend.addDoc('board_notes', {
      type: 'record',
      series: 'Outreach',
      title: 'Deleted record',
      body: 'gone',
      date: '2026-11-03',
      deletedAt: new Date('2026-11-06'),
    });

    const active = await call(backend, 'list_coordination_notes', { bodyChars: 10 });
    expect(active.body.total).toBe(1);
    expect(active.body.notes[0].title).toBe('Ask earlier');
    expect(active.body.notes[0].body).toBe(`${'x'.repeat(10)}…`);
    expect(active.body.notes[0].bodyTruncated).toBe(true);

    const archived = await call(backend, 'list_coordination_notes', {
      includeArchived: true,
    });
    expect(archived.body.total).toBe(2);

    const learnings = await call(backend, 'list_coordination_notes', { type: 'learning' });
    expect(learnings.body.total).toBe(1);
  });
});

// ─── Interactions read, stats, edit and delete ──────────────────────────────

async function seedInteraction(
  backend: MemoryBackend,
  contactId: string,
  id: string,
  data: Record<string, unknown>
) {
  await backend.runTransaction(async (tx) => {
    tx.set(`contacts/${contactId}/interactions/${id}`, data);
  });
}

describe('list_interactions', () => {
  it('reads across everyone with type, teammate and date filters, naming each person', async () => {
    const backend = new MemoryBackend();
    const ada = await backend.addDoc('contacts', { name: 'Ada Lovelace' });
    const ben = await backend.addDoc('contacts', { name: 'Ben Ortiz' });
    await seedInteraction(backend, ada, 'i1', {
      type: 'meeting',
      dateTime: '2026-11-02T18:00:00.000Z',
      content: 'Read Romans 8',
      userId: 'uid-1',
    });
    await seedInteraction(backend, ada, 'i2', {
      type: 'chat',
      dateTime: '2026-11-05T18:00:00.000Z',
      content: 'Texted about Friday',
      userId: 'uid-1',
    });
    await seedInteraction(backend, ben, 'i3', {
      type: 'meeting',
      dateTime: '2026-11-09T18:00:00.000Z',
      content: 'Lunch',
      userId: 'uid-2',
      reachedById: 'uid-1',
      reachedByName: 'Tony',
    });
    await seedInteraction(backend, ben, 'i4', {
      type: 'meeting',
      dateTime: '2026-10-01T18:00:00.000Z',
      content: 'Old',
      userId: 'uid-1',
    });

    const res = await call(backend, 'list_interactions', {
      type: 'meeting',
      byId: 'uid-1',
      from: '2026-11-01',
      to: '2026-11-30',
    });

    expect(res.body.total).toBe(2);
    expect(res.body.interactions.map((row: { id: string }) => row.id)).toEqual(['i3', 'i1']);
    expect(res.body.interactions[0]).toMatchObject({ contactId: ben, contactName: 'Ben Ortiz', byName: 'Tony' });
    expect(res.body.interactions[1]).toMatchObject({ contactId: ada, contactName: 'Ada Lovelace' });
    expect(res.body.scanLimitReached).toBe(false);
  });

  it('reads one person, oldest first, with truncated content', async () => {
    const backend = new MemoryBackend();
    const ada = await backend.addDoc('contacts', { name: 'Ada Lovelace' });
    await seedInteraction(backend, ada, 'i1', { type: 'chat', dateTime: '2026-11-05', content: 'abcdefghij' });
    await seedInteraction(backend, ada, 'i2', { type: 'call', dateTime: '2026-11-01', content: 'short' });

    const res = await call(backend, 'list_interactions', {
      contactId: ada,
      sortDirection: 'asc',
      contentChars: 4,
    });

    expect(res.body.interactions.map((row: { id: string }) => row.id)).toEqual(['i2', 'i1']);
    expect(res.body.interactions[1]).toMatchObject({ content: 'abcd…', contentTruncated: true });
  });
});

describe('interaction_stats', () => {
  it('computes contacts per person, steady, follow-up, quiet and weekly load', async () => {
    const backend = new MemoryBackend();
    const steady = await backend.addDoc('contacts', { name: 'Steady Sam', isStudent: true, stage: 'Walking' });
    const once = await backend.addDoc('contacts', { name: 'Once Olu', isStudent: true, stage: 'New' });
    const quiet = await backend.addDoc('contacts', { name: 'Quiet Quinn', isStudent: true, stage: 'New' });
    await backend.addDoc('contacts', { name: 'Never Nia', isStudent: true, stage: 'New' });
    await backend.addDoc('contacts', { name: 'Local Lee', isStudent: false });

    for (const [id, day] of [
      ['s1', '2026-11-02'],
      ['s2', '2026-11-09'],
      ['s3', '2026-11-20'],
      ['s4', '2026-11-28'],
    ]) {
      await seedInteraction(backend, steady, id!, { type: 'meeting', dateTime: `${day}T18:00:00.000Z` });
    }
    await seedInteraction(backend, once, 'o1', { type: 'chat', dateTime: '2026-11-25T18:00:00.000Z' });
    await seedInteraction(backend, quiet, 'q1', { type: 'meeting', dateTime: '2026-09-01T18:00:00.000Z' });
    await seedInteraction(backend, quiet, 'q2', { type: 'meeting', dateTime: '2026-09-10T18:00:00.000Z' });

    const res = await call(backend, 'interaction_stats', {
      from: '2026-11-01',
      to: '2026-11-30',
      asOf: '2026-12-01',
      isStudent: true,
    });
    const body = res.body;

    expect(body.people).toBe(4);
    expect(body.interactionsCounted).toBe(5);
    expect(body.contactsPerPerson).toEqual({ none: 2, one: 1, twoToThree: 0, fourPlus: 1 });
    expect(body.steady.count).toBe(1);
    expect(body.followUp).toMatchObject({
      firstContactedInWindow: 2,
      withSecondContact: 1,
      noSecondContactYet: 1,
      medianDays: 7,
      withinSevenDays: 1,
    });
    expect(body.quiet.count).toBe(1);
    expect(body.quiet.neverContacted).toBe(1);
    expect(body.quiet.people[0]).toMatchObject({ name: 'Quiet Quinn', lastContact: '2026-09-10', daysSinceLast: 82 });
    expect(body.weeklyLoad.byWeek[0]).toEqual({ weekStart: '2026-11-02', total: 1, byType: { meeting: 1 } });
    expect(body.weeklyLoad.weeks).toBe(4);
    expect(body.perPerson[0]).toMatchObject({ name: 'Steady Sam', contactsInWindow: 4, maxGapDays: 11, steady: true });
  });

  it('counts only the chosen types', async () => {
    const backend = new MemoryBackend();
    const ada = await backend.addDoc('contacts', { name: 'Ada' });
    await seedInteraction(backend, ada, 'i1', { type: 'meeting', dateTime: '2026-11-02' });
    await seedInteraction(backend, ada, 'i2', { type: 'chat', dateTime: '2026-11-03' });

    const res = await call(backend, 'interaction_stats', {
      from: '2026-11-01',
      to: '2026-11-30',
      asOf: '2026-11-30',
      types: ['meeting'],
    });
    expect(res.body.interactionsCounted).toBe(1);
    expect(res.body.contactsPerPerson.one).toBe(1);
  });
});

describe('update_interaction and delete_interaction', () => {
  it('edits only content, dateTime and type, and deletes with a before-image in the audit', async () => {
    const backend = new MemoryBackend();
    const ada = await backend.addDoc('contacts', { name: 'Ada', lastSeen: '2026-11-02' });
    await seedInteraction(backend, ada, 'i1', {
      type: 'chat',
      dateTime: '2026-11-02',
      content: 'Coffee',
      userId: 'uid-1',
    });

    const edited = await call(backend, 'update_interaction', {
      contactId: ada,
      interactionId: 'i1',
      type: 'meeting',
      content: 'Coffee and Romans 8',
    });
    expect(edited.body.interaction).toMatchObject({ type: 'meeting', content: 'Coffee and Romans 8', userId: 'uid-1' });

    const removed = await call(backend, 'delete_interaction', { contactId: ada, interactionId: 'i1' });
    expect(removed.body.ok).toBe(true);
    expect(await backend.getDoc(`contacts/${ada}/interactions/i1`)).toBeNull();
    expect((await backend.getDoc(`contacts/${ada}`))?.data.lastSeen).toBe('2026-11-02');

    const log = await audits(backend);
    expect(log.at(-1)?.data).toMatchObject({
      tool: 'delete_interaction',
      action: 'delete',
      changes: { before: { content: 'Coffee and Romans 8', type: 'meeting' } },
    });
  });

  it('refuses an edit with nothing to change, and a missing interaction', async () => {
    const backend = new MemoryBackend();
    const ada = await backend.addDoc('contacts', { name: 'Ada' });
    await expect(call(backend, 'update_interaction', { contactId: ada, interactionId: 'x' })).rejects.toThrow();
    await expect(
      call(backend, 'delete_interaction', { contactId: ada, interactionId: 'x' })
    ).rejects.toThrow(/No interaction/);
  });
});

// ─── Contacts: filters, profile fields, delete and duplicates ───────────────

describe('list_contacts filters', () => {
  it('filters by owner, carer, kind, added date and last reached', async () => {
    const backend = new MemoryBackend();
    await backend.addDoc('contacts', {
      name: 'Ada',
      createdBy: 'uid-1',
      carers: ['uid-2'],
      isStudent: true,
      createdAt: '2026-09-01T00:00:00.000Z',
      lastContactedDate: '2026-10-01T00:00:00.000Z',
    });
    await backend.addDoc('contacts', {
      name: 'Ben',
      createdBy: 'uid-2',
      isStudent: false,
      createdAt: '2026-11-01T00:00:00.000Z',
      lastContactedDate: '2026-11-20T00:00:00.000Z',
    });
    await backend.addDoc('contacts', { name: 'Cal', isStudent: true, createdAt: '2026-11-10T00:00:00.000Z' });

    const names = async (args: Record<string, unknown>) =>
      (await call(backend, 'list_contacts', args)).body.contacts.map((c: { name: string }) => c.name);

    expect(await names({ createdById: 'uid-1' })).toEqual(['Ada']);
    expect(await names({ carerId: 'uid-2' })).toEqual(['Ada']);
    expect(await names({ isStudent: true })).toEqual(['Ada', 'Cal']);
    expect(await names({ createdFrom: '2026-10-15' })).toEqual(['Ben', 'Cal']);
    expect(await names({ lastContactedTo: '2026-11-01' })).toEqual(['Ada']);
    expect(await names({ neverContacted: true })).toEqual(['Cal']);
    expect(await names({ sortBy: 'lastContacted', sortDirection: 'desc', neverContacted: false })).toEqual([
      'Ben',
      'Ada',
    ]);
  });
});

describe('contact profile fields', () => {
  it('writes carers with a recomputed visibleTo and puts someone on team prayer', async () => {
    const backend = new MemoryBackend();
    const created = await call(backend, 'create_contact', {
      name: 'Ada',
      createdById: 'uid-1',
      carers: ['uid-2'],
      major: 'Physics',
    });
    expect(created.body.contact.visibleTo).toEqual(['uid-1', 'uid-2']);
    expect(created.body.contact.major).toBe('Physics');

    const contactId = created.body.contactId;
    await backend.runTransaction(async (tx) => {
      tx.update(`contacts/${contactId}`, { founders: ['uid-3'], prayerListRemoved: { at: 'x', by: 'y' } });
    });
    const updated = await call(backend, 'update_contact', { contactId, carers: [], teamPrayer: true, year: 'Junior' });
    expect(updated.body.contact.visibleTo).toEqual(['uid-1', 'uid-3']);
    expect(updated.body.contact).toMatchObject({ teamPrayer: true, prayerListRemoved: null, year: 'Junior' });
  });
});

describe('delete_contact', () => {
  it('needs the matching name and keeps the record in the audit', async () => {
    const backend = new MemoryBackend();
    const ada = await backend.addDoc('contacts', { name: 'Ada Lovelace', stage: 'New' });
    await seedInteraction(backend, ada, 'i1', { type: 'chat', dateTime: '2026-11-02' });
    await backend.addDoc('tasks', { title: 'Call Ada', contactId: ada });

    await expect(call(backend, 'delete_contact', { contactId: ada, confirmName: 'Ada' })).rejects.toThrow(
      /does not match/
    );
    expect(await backend.getDoc(`contacts/${ada}`)).not.toBeNull();

    const res = await call(backend, 'delete_contact', { contactId: ada, confirmName: 'ada lovelace' });
    expect(res.body).toMatchObject({ ok: true, leftBehind: { interactions: 1, prayers: 0, tasks: 1 } });
    expect(await backend.getDoc(`contacts/${ada}`)).toBeNull();
    expect((await audits(backend)).at(-1)?.data).toMatchObject({
      tool: 'delete_contact',
      changes: { before: { name: 'Ada Lovelace', stage: 'New' } },
    });
  });

  it('refuses while the person is in an unfinished combine', async () => {
    const backend = new MemoryBackend();
    const ada = await backend.addDoc('contacts', { name: 'Ada' });
    await backend.addDoc('combineRecords', { status: 'pending', keptId: 'other', combinedInId: ada });

    await expect(call(backend, 'delete_contact', { contactId: ada, confirmName: 'Ada' })).rejects.toThrow(
      /unfinished combine/
    );
    expect(await backend.getDoc(`contacts/${ada}`)).not.toBeNull();
  });
});

describe('find_duplicate_contacts', () => {
  it('pairs by email, phone, then name, skipping marked pairs, keeping the one with more history', async () => {
    const backend = new MemoryBackend();
    const a1 = await backend.addDoc('contacts', { name: 'Ada', email: 'ADA@x.com', createdAt: '2026-01-01' });
    const a2 = await backend.addDoc('contacts', { name: 'Ada L', email: 'ada@x.com ', createdAt: '2026-02-01' });
    const b1 = await backend.addDoc('contacts', { name: 'Ben', phone: '(555) 123-4567' });
    const b2 = await backend.addDoc('contacts', { name: 'Benny', phone: '555.123.4567' });
    const c1 = await backend.addDoc('contacts', { name: 'Cal' });
    const c2 = await backend.addDoc('contacts', { name: 'cal ' });
    await seedInteraction(backend, a2, 'i1', { type: 'chat', dateTime: '2026-11-02' });
    await backend.runTransaction(async (tx) => {
      tx.set(`notSamePersonMarks/${[c1, c2].sort().join('|')}`, { contactIds: [c1, c2].sort() });
    });

    const res = await call(backend, 'find_duplicate_contacts', {});
    expect(res.body.total).toBe(2);
    expect(res.body.pairs[0]).toMatchObject({
      reason: 'Matching email',
      suggestedKeep: { id: a2, interactions: 1 },
      suggestedCombineIn: { id: a1 },
    });
    expect(res.body.pairs[1]).toMatchObject({
      reason: 'Matching phone',
      suggestedKeep: { id: b1 },
      suggestedCombineIn: { id: b2 },
    });
  });
});

// ─── To-dos, prayers and gathering filters ──────────────────────────────────

describe('to-do get, due range and delete', () => {
  it('reads one, filters by due range and creator, and deletes with an audit', async () => {
    const backend = new MemoryBackend();
    const t1 = await backend.addDoc('tasks', { title: 'A', dueDate: '2026-12-01', createdById: 'uid-1' });
    await backend.addDoc('tasks', { title: 'B', dueDate: '2026-12-20', createdById: 'uid-2' });
    await backend.addDoc('tasks', { title: 'C', dueDate: null, createdById: 'uid-1' });

    expect((await call(backend, 'get_task', { taskId: t1 })).body.task.title).toBe('A');
    const due = await call(backend, 'list_tasks', { dueFrom: '2026-11-30', dueTo: '2026-12-10' });
    expect(due.body.tasks.map((task: { title: string }) => task.title)).toEqual(['A']);
    const mine = await call(backend, 'list_tasks', { createdById: 'uid-1' });
    expect(mine.body.total).toBe(2);

    await call(backend, 'delete_task', { taskId: t1 });
    expect(await backend.getDoc(`tasks/${t1}`)).toBeNull();
    expect((await audits(backend)).at(-1)?.data).toMatchObject({ tool: 'delete_task', changes: { before: { title: 'A' } } });
  });
});

describe('prayer create, get, update and delete', () => {
  it('adds a team prayer and flags the person in one write, then answers and deletes it', async () => {
    const backend = new MemoryBackend();
    const ada = await backend.addDoc('contacts', { name: 'Ada', prayerListRemoved: { at: 'x', by: 'y' } });

    const created = await call(backend, 'create_prayer', { contactId: ada, burden: ' Her exams ', teamPrayer: true });
    expect(created.body.prayer).toMatchObject({ burden: 'Her exams', status: 'pending', teamPrayer: true });
    expect((await backend.getDoc(`contacts/${ada}`))?.data).toMatchObject({ teamPrayer: true, prayerListRemoved: null });

    const prayerId = created.body.prayerId;
    expect((await call(backend, 'get_prayer', { prayerId })).body.contactName).toBe('Ada');

    const answered = await call(backend, 'update_prayer', {
      prayerId,
      status: 'answered',
      answer: 'She passed',
      answeredAt: '2026-12-01',
    });
    expect(answered.body.prayer).toMatchObject({ status: 'answered', answer: 'She passed', burden: 'Her exams' });

    await call(backend, 'delete_prayer', { prayerId });
    expect(await backend.getDoc(`prayers/${prayerId}`)).toBeNull();
  });

  it('keeps a private prayer off the person and refuses an unknown person', async () => {
    const backend = new MemoryBackend();
    const ada = await backend.addDoc('contacts', { name: 'Ada' });
    await call(backend, 'create_prayer', { contactId: ada, burden: 'Rest', teamPrayer: false });
    expect((await backend.getDoc(`contacts/${ada}`))?.data.teamPrayer).toBeUndefined();
    await expect(
      call(backend, 'create_prayer', { contactId: 'missing', burden: 'Rest', teamPrayer: false })
    ).rejects.toThrow(/No contact/);
    expect(await backend.listCollection('prayers')).toHaveLength(1);
  });
});

describe('list_gatherings rhythm and person filters', () => {
  it('filters by Rhythm and by attendance or roster', async () => {
    const backend = new MemoryBackend();
    await backend.addDoc('events', { name: 'Study', date: '2026-11-04', rhythmId: 'r1', attendance: { present: ['ada'] } });
    await backend.addDoc('events', { name: 'Dinner', date: '2026-11-05', roster: ['ada'] });
    await backend.addDoc('events', { name: 'Study', date: '2026-11-11', rhythmId: 'r1', attendance: { absent: ['ben'] } });

    const rhythm = await call(backend, 'list_gatherings', { rhythmId: 'r1' });
    expect(rhythm.body.total).toBe(2);
    const ada = await call(backend, 'list_gatherings', { contactId: 'ada' });
    expect(ada.body.gatherings.map((g: { date: string }) => g.date)).toEqual(['2026-11-04', '2026-11-05']);
  });
});

describe('memory backend collection groups', () => {
  it('lists every same-named subcollection with full paths', async () => {
    const backend = new MemoryBackend();
    await seedInteraction(backend, 'c1', 'i1', { content: 'a' });
    await seedInteraction(backend, 'c2', 'i2', { content: 'b' });
    const docs = await backend.listCollectionGroup('interactions');
    expect(docs.map((doc) => doc.path).sort()).toEqual(['contacts/c1/interactions/i1', 'contacts/c2/interactions/i2']);
  });
});

describe('gathering writes', () => {
  async function seed() {
    const backend = new MemoryBackend();
    const rhythmId = await backend.addDoc('rhythms', {
      name: 'Bible Study',
      cadence: { type: 'weekly', days: [3] },
      roster: [],
      termStart: '2026-08-26',
      termEnd: '2026-10-28',
    });
    const occasionId = await backend.addDoc('events', { name: 'Bible Study', date: '2026-10-28', order: 9, rhythmId });
    const ada = await backend.addDoc('contacts', { name: 'Ada', lastContactedDate: '2026-12-01T10:00:00Z', reachedAt: '2026-12-01' });
    const ben = await backend.addDoc('contacts', { name: 'Ben', lastContactedDate: '2026-10-01', lastSeen: '2026-10-01' });
    return { backend, rhythmId, occasionId, ada, ben };
  }

  it('adds a Rhythm occasion after the last one and moves the term end', async () => {
    const { backend, rhythmId } = await seed();
    const res = await call(backend, 'create_gathering', { rhythmId, date: '2026-11-04' });
    expect(res.body.termEndMovedTo).toBe('2026-11-04');
    const stored = await backend.getDoc(`events/${res.body.gatheringId}`);
    expect(stored?.data).toMatchObject({ name: 'Bible Study', date: '2026-11-04', order: 10, rhythmId });
    expect((await backend.getDoc(`rhythms/${rhythmId}`))?.data.termEnd).toBe('2026-11-04');
    await expect(call(backend, 'create_gathering', { rhythmId, date: '2026-11-04' })).rejects.toThrow(/already has/);
    expect((await audits(backend)).map((entry) => entry.data.tool)).toEqual(['create_gathering']);
  });

  it('fills the Rhythm weeks between the old term end and a later date', async () => {
    const { backend, rhythmId } = await seed();
    const res = await call(backend, 'create_gathering', { rhythmId, date: '2026-11-18' });
    expect(res.body.termEndMovedTo).toBe('2026-11-18');
    expect(res.body.weeksFilled.map((w: { date: string }) => w.date)).toEqual(['2026-11-04', '2026-11-11']);
    const occasions = (await backend.listCollection('events', { limit: 100 }))
      .filter((e) => e.data.rhythmId === rhythmId)
      .map((e) => [e.data.date, e.data.order]);
    expect(occasions).toEqual(
      expect.arrayContaining([
        ['2026-11-04', 10],
        ['2026-11-11', 11],
        ['2026-11-18', 12],
      ]),
    );
    expect((await backend.getDoc(`rhythms/${rhythmId}`))?.data.termEnd).toBe('2026-11-18');
    expect((await audits(backend)).length).toBe(1);
  });

  it('adds no weeks before a date inside the term', async () => {
    const { backend, rhythmId } = await seed();
    const res = await call(backend, 'create_gathering', { rhythmId, date: '2026-10-21' });
    expect(res.body).toMatchObject({ termEndMovedTo: null, weeksFilled: [] });
  });

  it('keeps a Rhythm\'s order in date order when a missing week is added inside the term', async () => {
    const { backend, rhythmId, occasionId } = await seed();
    const res = await call(backend, 'create_gathering', { rhythmId, date: '2026-10-21' });
    expect((await backend.getDoc(`events/${res.body.gatheringId}`))?.data.order).toBe(9);
    expect((await backend.getDoc(`events/${occasionId}`))?.data.order).toBe(10);
  });

  it('renumber_rhythm puts a Rhythm\'s order back in date order and touches nothing else', async () => {
    const backend = new MemoryBackend();
    const rhythmId = await backend.addDoc('rhythms', {
      name: 'Bible Study',
      cadence: { type: 'weekly', days: [3] },
      roster: [],
      termStart: '2026-11-04',
      termEnd: '2026-12-02',
    });
    const attendance = { present: ['a'], absent: [] };
    const ids: Record<string, string> = {};
    for (const [date, order] of [
      ['2026-11-04', 10],
      ['2026-12-02', 11],
      ['2026-11-11', 12],
      ['2026-11-18', 13],
      ['2026-11-25', 14],
    ] as const) {
      ids[date] = await backend.addDoc('events', { name: 'Bible Study', date, order, rhythmId, attendance });
    }
    const other = await backend.addDoc('events', { name: 'Dinner', date: '2026-11-05', order: 99 });

    const res = await call(backend, 'renumber_rhythm', { rhythmId });
    expect(res.body.renumbered).toEqual([
      { gatheringId: ids['2026-11-11'], date: '2026-11-11', from: 12, to: 11 },
      { gatheringId: ids['2026-11-18'], date: '2026-11-18', from: 13, to: 12 },
      { gatheringId: ids['2026-11-25'], date: '2026-11-25', from: 14, to: 13 },
      { gatheringId: ids['2026-12-02'], date: '2026-12-02', from: 11, to: 14 },
    ]);
    for (const [date, order] of [
      ['2026-11-04', 10],
      ['2026-11-11', 11],
      ['2026-11-18', 12],
      ['2026-11-25', 13],
      ['2026-12-02', 14],
    ] as const) {
      expect((await backend.getDoc(`events/${ids[date]}`))?.data).toMatchObject({ order, attendance });
    }
    expect((await backend.getDoc(`events/${other}`))?.data.order).toBe(99);
    expect((await audits(backend)).map((entry) => entry.data.tool)).toEqual(['renumber_rhythm']);

    const again = await call(backend, 'renumber_rhythm', { rhythmId });
    expect(again.body.renumbered).toEqual([]);
    await expect(call(backend, 'renumber_rhythm', { rhythmId: 'nope' })).rejects.toThrow(/No Rhythm/);
  });

  it('needs a name for a one-off', async () => {
    const { backend } = await seed();
    await expect(call(backend, 'create_gathering', { date: '2026-11-04' })).rejects.toThrow(/name/);
    const res = await call(backend, 'create_gathering', { date: '2026-11-04', name: 'Dinner', roster: ['x', 'x'] });
    expect((await backend.getDoc(`events/${res.body.gatheringId}`))?.data.roster).toEqual(['x']);
  });

  it('never moves a newer last seen back when only lastSeen is newer', async () => {
    const { backend, occasionId } = await seed();
    const cy = await backend.addDoc('contacts', { name: 'Cy', lastContactedDate: '2026-03-04', lastSeen: '2026-11-15' });
    const res = await call(backend, 'set_gathering_attendance', { gatheringId: occasionId, present: [cy], byName: 'Tony' });
    expect(res.body.lastSeenStamped).toEqual([]);
    expect((await backend.getDoc(`contacts/${cy}`))?.data).toMatchObject({ lastSeen: '2026-11-15', lastContactedDate: '2026-03-04' });
  });

  it('marks only the people passed and never moves a newer reach back', async () => {
    const { backend, occasionId, ada, ben } = await seed();
    const res = await call(backend, 'set_gathering_attendance', {
      gatheringId: occasionId,
      present: [ada, ben],
      byName: 'Tony',
    });
    expect(res.body.attendance).toMatchObject({ present: [ada, ben], absent: [], presentCount: 2 });
    expect(res.body.lastSeenStamped).toEqual([ben]);
    expect((await backend.getDoc(`contacts/${ada}`))?.data.lastContactedDate).toBe('2026-12-01T10:00:00Z');
    expect((await backend.getDoc(`contacts/${ben}`))?.data).toMatchObject({
      lastSeen: '2026-10-28',
      reachedAt: '2026-10-28',
      lastContactedBy: 'Tony',
    });

    const again = await call(backend, 'set_gathering_attendance', { gatheringId: occasionId, absent: [ada], clear: [ben] });
    expect(again.body.attendance).toMatchObject({ present: [], absent: [ada] });
    const log = await audits(backend);
    expect(log.filter((entry) => entry.data.tool === 'set_gathering_attendance')).toHaveLength(2);
  });

  it('refuses unknown people, a person in two lists and cancelled weeks', async () => {
    const { backend, occasionId, ada } = await seed();
    await expect(call(backend, 'set_gathering_attendance', { gatheringId: occasionId, present: ['nobody'] })).rejects.toThrow(/No contact/);
    await expect(
      call(backend, 'set_gathering_attendance', { gatheringId: occasionId, present: [ada], absent: [ada] })
    ).rejects.toThrow(/only one list/);
    await expect(call(backend, 'set_gathering_attendance', { gatheringId: occasionId })).rejects.toThrow(/at least one/);
    await call(backend, 'update_gathering', { gatheringId: occasionId, cancelled: true });
    await expect(call(backend, 'set_gathering_attendance', { gatheringId: occasionId, present: [ada] })).rejects.toThrow(/called off/);
    expect((await backend.getDoc(`events/${occasionId}`))?.data.attendance).toBeUndefined();
  });

  it('keeps marks still held on people from before #958', async () => {
    const backend = new MemoryBackend();
    const occasionId = await backend.addDoc('events', { name: 'Bible Study', date: '2026-09-02', order: 1 });
    const old = await backend.addDoc('contacts', { name: 'Old', attendance: { [occasionId]: true } });
    const gone = await backend.addDoc('contacts', { name: 'Gone', attendance: { [occasionId]: 'absent' } });
    const fresh = await backend.addDoc('contacts', { name: 'Fresh', lastContactedDate: '2026-11-01' });
    const res = await call(backend, 'set_gathering_attendance', { gatheringId: occasionId, present: [fresh] });
    expect(res.body.attendance).toMatchObject({ present: [old, fresh], absent: [gone] });
  });

  it('updates fields and deletes with the record kept in the audit', async () => {
    const { backend, occasionId } = await seed();
    const res = await call(backend, 'update_gathering', { gatheringId: occasionId, location: 'Room 2', date: '2026-10-29' });
    expect(res.body.gathering).toMatchObject({ location: 'Room 2', date: '2026-10-29' });
    await call(backend, 'update_gathering', { gatheringId: occasionId, location: null });
    expect((await backend.getDoc(`events/${occasionId}`))?.data.location).toBeNull();

    await call(backend, 'delete_gathering', { gatheringId: occasionId });
    expect(await backend.getDoc(`events/${occasionId}`)).toBeNull();
    const log = await audits(backend);
    expect(log.find((entry) => entry.data.tool === 'delete_gathering')?.data.changes).toMatchObject({
      before: { date: '2026-10-29' },
    });
    await expect(call(backend, 'delete_gathering', { gatheringId: occasionId })).rejects.toThrow(/No gathering/);
  });
});

async function occasionsOf(backend: FirestoreBackend, rhythmId: string) {
  return (await backend.listCollection('events', { limit: 100 }))
    .filter((event) => event.data.rhythmId === rhythmId)
    .sort((left, right) => String(left.data.date).localeCompare(String(right.data.date)))
    .map((event) => [event.data.date, event.data.order]);
}

describe('create_rhythm', () => {

  it('creates a weekly Rhythm and its term of occasions, and audits once', async () => {
    const backend = new MemoryBackend();
    const res = await call(backend, 'create_rhythm', {
      name: '  Singing ',
      cadence: { type: 'weekly', days: [3] },
      location: 'JSC/Library',
      roster: ['ada', 'ada', 'ben'],
      termStart: '2026-09-09',
      termEnd: '2026-09-30',
      createdById: 'uid-1',
    });

    expect(res.isError).toBeUndefined();
    expect(res.body.ok).toBe(true);
    expect(res.body.rhythm).toMatchObject({
      id: res.body.rhythmId,
      name: 'Singing',
      cadence: { type: 'weekly', days: [3] },
      location: 'JSC/Library',
      roster: ['ada', 'ben'],
      termStart: '2026-09-09',
      termEnd: '2026-09-30',
      createdById: 'uid-1',
    });
    expect(res.body.occurrenceCount).toBe(4);

    const stored = await backend.getDoc(`rhythms/${res.body.rhythmId}`);
    expect(stored?.data.createdAt).toEqual(expect.any(String));
    expect(await occasionsOf(backend, res.body.rhythmId)).toEqual([
      ['2026-09-09', 0],
      ['2026-09-16', 1],
      ['2026-09-23', 2],
      ['2026-09-30', 3],
    ]);
    for (const event of await backend.listCollection('events', { limit: 100 })) {
      expect(event.data.name).toBe('Singing');
    }

    const log = await audits(backend);
    expect(log).toHaveLength(1);
    expect(log[0].data).toMatchObject({
      actor: 'test',
      tool: 'create_rhythm',
      action: 'create',
      targetType: 'rhythm',
      targetId: res.body.rhythmId,
    });
  });

  it('marks a small group with kind only when smallGroup is true', async () => {
    const base = { name: 'Friday group', cadence: { type: 'weekly', days: [5] }, termStart: '2026-09-11', termEnd: '2026-09-18' };
    const backend = new MemoryBackend();
    const on = await call(backend, 'create_rhythm', { ...base, smallGroup: true });
    expect((await backend.getDoc(`rhythms/${on.body.rhythmId}`))?.data.kind).toBe('smallGroup');
    const off = await call(backend, 'create_rhythm', { ...base, smallGroup: false });
    expect(await backend.getDoc(`rhythms/${off.body.rhythmId}`)).toBeTruthy();
    expect((await backend.getDoc(`rhythms/${off.body.rhythmId}`))?.data).not.toHaveProperty('kind');
    const none = await call(backend, 'create_rhythm', base);
    expect((await backend.getDoc(`rhythms/${none.body.rhythmId}`))?.data).not.toHaveProperty('kind');
  });

  it('follows a monthly cadence by day-of-month and by nth weekday', async () => {
    const sameDayBackend = new MemoryBackend();
    const sameDay = await call(sameDayBackend, 'create_rhythm', {
      name: 'College meeting',
      cadence: { type: 'monthly', days: [9] },
      termStart: '2026-09-09',
      termEnd: '2026-11-30',
    });
    expect(await occasionsOf(sameDayBackend, sameDay.body.rhythmId)).toEqual([
      ['2026-09-09', 0],
      ['2026-10-09', 1],
      ['2026-11-09', 2],
    ]);

    const relativeBackend = new MemoryBackend();
    const relative = await call(relativeBackend, 'create_rhythm', {
      name: 'Second Wednesday',
      cadence: { type: 'monthly', days: [3], monthlyType: 'relative-day' },
      termStart: '2026-09-09',
      termEnd: '2026-11-30',
    });
    expect(await occasionsOf(relativeBackend, relative.body.rhythmId)).toEqual([
      ['2026-09-09', 0],
      ['2026-10-14', 1],
      ['2026-11-11', 2],
    ]);
  });

  it('refuses a term end before its start and writes nothing', async () => {
    const backend = new MemoryBackend();
    await expect(
      call(backend, 'create_rhythm', {
        name: 'Backwards',
        cadence: { type: 'weekly', days: [3] },
        termStart: '2026-09-09',
        termEnd: '2026-09-01',
      })
    ).rejects.toThrow(/termEnd/);
    expect(await backend.listCollection('rhythms')).toHaveLength(0);
    expect(await backend.listCollection('events')).toHaveLength(0);
    expect(await audits(backend)).toHaveLength(0);
  });
});

describe('list_rhythms and update_rhythm', () => {
  it('lists rhythms with smallGroup and name filters', async () => {
    const backend = new MemoryBackend();
    await call(backend, 'create_rhythm', {
      name: 'Singing',
      cadence: { type: 'weekly', days: [2] },
      location: 'JSC',
      termStart: '2026-09-01',
      termEnd: '2026-09-08',
    });
    await call(backend, 'create_rhythm', {
      name: 'Smith household',
      cadence: { type: 'weekly', days: [5] },
      roster: ['c1', 'c2'],
      termStart: '2026-09-04',
      termEnd: '2026-09-11',
      smallGroup: true,
    });

    const all = await call(backend, 'list_rhythms', {});
    expect(all.body.count).toBe(2);
    expect(all.body.rhythms.map((r: { name: string }) => r.name)).toEqual(['Singing', 'Smith household']);

    const groups = await call(backend, 'list_rhythms', { smallGroup: true });
    expect(groups.body.count).toBe(1);
    expect(groups.body.rhythms[0].name).toBe('Smith household');
    expect(groups.body.rhythms[0].roster).toEqual(['c1', 'c2']);

    const named = await call(backend, 'list_rhythms', { name: 'sing' });
    expect(named.body.count).toBe(1);
    expect(named.body.rhythms[0].name).toBe('Singing');
  });

  it('updates smallGroup, roster, location, and generates new occasions when termEnd extends', async () => {
    const backend = new MemoryBackend();
    const created = await call(backend, 'create_rhythm', {
      name: 'Friday group',
      cadence: { type: 'weekly', days: [5] },
      location: 'Room 101',
      roster: ['c1'],
      termStart: '2026-09-04',
      termEnd: '2026-09-11',
    });
    const rhythmId = created.body.rhythmId as string;

    const updated = await call(backend, 'update_rhythm', {
      rhythmId,
      smallGroup: true,
      roster: ['c1', 'c2'],
      location: '',
      termEnd: '2026-09-25',
    });
    expect(updated.body.ok).toBe(true);
    expect(updated.body.addedOccurrences).toBe(2);
    expect(updated.body.rhythm.kind).toBe('smallGroup');
    expect(updated.body.rhythm.roster).toEqual(['c1', 'c2']);
    expect(updated.body.rhythm.location).toBeNull();
    expect(await occasionsOf(backend, rhythmId)).toEqual([
      ['2026-09-04', 0],
      ['2026-09-11', 1],
      ['2026-09-18', 2],
      ['2026-09-25', 3],
    ]);

    const cleared = await call(backend, 'update_rhythm', { rhythmId, smallGroup: false });
    expect(cleared.body.rhythm.kind).toBeNull();
    expect((await audits(backend)).at(-1)?.data.tool).toBe('update_rhythm');
  });
});

describe('gospel partner pairings', () => {
  async function seedTeam(backend: FirestoreBackend, pairings: unknown[] = [], extra: Record<string, unknown> = {}) {
    await backend.runTransaction(async (tx) => {
      for (const [id, name] of [
        ['u-a', 'Ann'],
        ['u-b', 'Ben'],
        ['u-c', 'Cal'],
        ['u-d', 'Dee'],
      ]) {
        tx.set(`users/${id}`, { displayName: name });
      }
      tx.set('settings/partners', { pairings, ...extra });
    });
  }

  it('lists pairings with names and filters by day and member', async () => {
    const backend = new MemoryBackend();
    await seedTeam(backend, [
      {
        id: 'u-a+u-b@2026-08-01',
        members: ['u-a', 'u-b'],
        startDate: '2026-08-01',
        endDate: '2026-09-30',
      },
      {
        id: 'u-a+u-c@2026-10-01',
        members: ['u-a', 'u-c'],
        startDate: '2026-10-01',
      },
    ]);
    const all = await call(backend, 'list_partner_pairings', {});
    expect(all.body.total).toBe(2);
    expect(all.body.pairings[1]).toMatchObject({
      memberNames: ['Ann', 'Cal'],
      endDate: null,
    });
    const onDay = await call(backend, 'list_partner_pairings', {
      onDay: '2026-09-15',
    });
    expect(onDay.body.pairings.map((p: { id: string }) => p.id)).toEqual(['u-a+u-b@2026-08-01']);
    const forCal = await call(backend, 'list_partner_pairings', {
      memberId: 'u-c',
    });
    expect(forCal.body.total).toBe(1);
  });

  it('re-pairs like Settings: ends earlier open pairings the day before and keeps other fields', async () => {
    const backend = new MemoryBackend();
    await seedTeam(
      backend,
      [
        {
          id: 'u-a+u-b@2026-08-01',
          members: ['u-a', 'u-b'],
          startDate: '2026-08-01',
        },
        {
          id: 'u-c+u-d@2026-08-01',
          members: ['u-c', 'u-d'],
          startDate: '2026-08-01',
        },
      ],
      { byTermNote: 'kept' },
    );
    const result = await call(backend, 'pair_partners', {
      members: ['u-c', 'u-a'],
      startDate: '2026-10-01',
    });
    expect(result.body.pairing).toMatchObject({
      id: 'u-a+u-c@2026-10-01',
      memberNames: ['Cal', 'Ann'],
    });
    expect(result.body.ended.map((p: { id: string; endDate: string }) => [p.id, p.endDate])).toEqual([
      ['u-a+u-b@2026-08-01', '2026-09-30'],
      ['u-c+u-d@2026-08-01', '2026-09-30'],
    ]);
    const stored = await backend.getDoc('settings/partners');
    expect(stored?.data.byTermNote).toBe('kept');
    expect(stored?.data.pairings).toHaveLength(3);
    const log = await audits(backend);
    expect(log).toHaveLength(1);
    expect(log[0].data).toMatchObject({
      tool: 'pair_partners',
      targetType: 'partner_pairing',
    });
  });

  it('refuses an overlap it cannot close and unknown teammates', async () => {
    const backend = new MemoryBackend();
    await seedTeam(backend, [
      {
        id: 'u-a+u-b@2026-08-01',
        members: ['u-a', 'u-b'],
        startDate: '2026-08-01',
        endDate: '2026-12-31',
      },
    ]);
    await expect(
      call(backend, 'pair_partners', {
        members: ['u-a', 'u-c'],
        startDate: '2026-10-01',
      }),
    ).rejects.toThrow(/overlaps Ann & Ben/);
    await expect(
      call(backend, 'pair_partners', {
        members: ['u-a', 'u-x'],
        startDate: '2027-01-01',
      }),
    ).rejects.toThrow(/No teammate/);
    await expect(
      call(backend, 'pair_partners', {
        members: ['u-c', 'u-d'],
        startDate: '2027-01-02',
        endDate: '2027-01-01',
      }),
    ).rejects.toThrow(/on or after/);
    expect(await audits(backend)).toHaveLength(0);
  });

  it('ends an open pairing and removes a mistaken one with an audit record', async () => {
    const backend = new MemoryBackend();
    await seedTeam(backend, [
      {
        id: 'u-a+u-b@2026-08-01',
        members: ['u-a', 'u-b'],
        startDate: '2026-08-01',
      },
      {
        id: 'u-c+u-d@2026-08-01',
        members: ['u-c', 'u-d'],
        startDate: '2026-08-01',
      },
    ]);
    await expect(
      call(backend, 'end_partner_pairing', {
        pairingId: 'u-a+u-b@2026-08-01',
        endDate: '2026-07-01',
      }),
    ).rejects.toThrow(/on or after/);
    const ended = await call(backend, 'end_partner_pairing', {
      pairingId: 'u-a+u-b@2026-08-01',
      endDate: '2026-12-01',
    });
    expect(ended.body.pairing.endDate).toBe('2026-12-01');
    await expect(
      call(backend, 'end_partner_pairing', {
        pairingId: 'u-a+u-b@2026-08-01',
        endDate: '2026-12-02',
      }),
    ).rejects.toThrow(/already ended/);

    const removed = await call(backend, 'remove_partner_pairing', {
      pairingId: 'u-c+u-d@2026-08-01',
    });
    expect(removed.body.removed.memberNames).toEqual(['Cal', 'Dee']);
    const stored = await backend.getDoc('settings/partners');
    expect((stored?.data.pairings as unknown[]).length).toBe(1);
    const log = (await audits(backend)).map((entry) => entry.data);
    expect(log.find((entry) => entry.tool === 'remove_partner_pairing')?.changes).toMatchObject({
      removed: { id: 'u-c+u-d@2026-08-01' },
    });
  });

  it('refuses to write over the old per-term form', async () => {
    const backend = new MemoryBackend();
    await backend.runTransaction(async (tx) => {
      tx.set('users/u-a', { displayName: 'Ann' });
      tx.set('users/u-b', { displayName: 'Ben' });
      tx.set('settings/partners', {
        byTerm: { 'fall-2026': [['u-a', 'u-b']] },
      });
    });
    const list = await call(backend, 'list_partner_pairings', {});
    expect(list.body.legacyByTerm).toBeDefined();
    await expect(
      call(backend, 'pair_partners', {
        members: ['u-a', 'u-b'],
        startDate: '2026-10-01',
      }),
    ).rejects.toThrow(/old per-term form/);
  });
});

describe('who added a person', () => {
  it('sets founders, recomputes visibleTo and logs the old list', async () => {
    const backend = new MemoryBackend();
    await backend.runTransaction(async (tx) => {
      tx.set('users/u-a', { displayName: 'Ann' });
      tx.set('users/u-b', { displayName: 'Ben' });
      tx.set('contacts/c-1', {
        name: 'Pat',
        createdBy: 'u-a',
        founders: ['u-a'],
        carers: [],
        visibleTo: ['u-a'],
      });
    });
    const result = await call(backend, 'set_contact_founders', {
      contactId: 'c-1',
      founders: ['u-a', 'u-b'],
    });
    expect(result.body).toMatchObject({
      founders: ['u-a', 'u-b'],
      founderNames: ['Ann', 'Ben'],
      previousFounders: ['u-a'],
    });
    const stored = await backend.getDoc('contacts/c-1');
    expect(stored?.data.founders).toEqual(['u-a', 'u-b']);
    expect([...(stored?.data.visibleTo as string[])].sort()).toEqual(['u-a', 'u-b']);
    const log = await audits(backend);
    expect(log[0].data).toMatchObject({
      tool: 'set_contact_founders',
      targetId: 'c-1',
    });

    await expect(
      call(backend, 'set_contact_founders', {
        contactId: 'c-1',
        founders: ['u-x'],
      }),
    ).rejects.toThrow(/No teammate/);
    await expect(
      call(backend, 'set_contact_founders', {
        contactId: 'nope',
        founders: ['u-a'],
      }),
    ).rejects.toThrow(/No person/);
  });
});
