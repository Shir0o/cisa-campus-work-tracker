import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as Y from 'yjs';
import { readLiveItems, seedLiveItems, writeLiveItems } from '../lib/liveNotesSections';
import { MemoryRouter } from 'react-router-dom';
import SemesterReview from '../views/SemesterReview';
import { flushPendingSaves, hasPendingSaves } from '../lib/pendingSaves';
import { todayISO } from '../lib/board';
import { termId, termTag, termForDay, termWindow, termLabel, previousTerm } from '../lib/semesterReview';
import type { SectionKey } from '../lib/semesterReviewSections';
import type { SectionNotes } from '../lib/data/semesterReview';
import { setTodoDone } from '../lib/todos';

vi.mock('../lib/firebase', () => ({
  db: {},
  auth: {},
  rtdb: {},
  handleFirestoreError: vi.fn(),
  OperationType: { LIST: 'list', CREATE: 'create' },
}));

// Live boxes: a test hands a box its live doc by id suffix; every other box
// stays single-user, as it does when the realtime backend can't be reached.
const liveDocs = vi.hoisted(() => new Map<string, unknown>());
const liveDocCalls = vi.hoisted(() => [] as { docId: string | null; active?: boolean }[]);
vi.mock('../lib/reviewCollab', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/reviewCollab')>();
  return {
    ...actual,
    useLiveReviewDoc: ({ docId, active }: { docId: string | null; active?: boolean }) => {
      liveDocCalls.push({ docId, active });
      const match = docId ? [...liveDocs].find(([suffix]) => docId.endsWith(suffix)) : undefined;
      return match ? { state: 'live', doc: match[1] } : { state: 'single', doc: null };
    },
  };
});

vi.mock('../components/AuthProvider', () => ({
  useAuth: () => ({ user: { uid: 'u-tony' }, effectiveUserName: 'Tony' }),
}));

vi.mock('../lib/announcements', () => ({
  useTeamUsers: () => [
    { uid: 'u-kevin', displayName: 'Kevin', role: 'admin', approved: true },
    { uid: 'u-tony', displayName: 'Tony', role: 'admin', approved: true },
    { uid: 'u-trainee', displayName: 'Trina', role: 'manager', approved: true },
    { uid: 'u-trainee2', displayName: 'Quinn', role: 'manager', approved: true },
  ],
}));

vi.mock('../lib/data/board', () => ({ boardDocsQuery: vi.fn(() => ({})) }));

// Every fixture below hangs off `todayISO()` and `at(days)` — `days` into the
// current term's window. On the first days of a term (Jan 1, Aug 1) those days
// are still ahead, the review counts nothing yet, and 14 tests went red on the
// roll (2027-01-01). Pin "today" late in the real current term — day 120 is
// past every fixture and still inside the window — so the fixtures stay in the
// past all year without moving the term.
vi.mock('../lib/board', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/board')>();
  const now = new Date();
  const start = now.getMonth() >= 7 ? Date.UTC(now.getFullYear(), 7, 1) : Date.UTC(now.getFullYear(), 0, 1);
  const pinned = new Date(start + 120 * 86_400_000).toISOString().slice(0, 10);
  return { ...actual, todayISO: () => pinned };
});

// The gospel-partner pairings the Trainees facts read (#2145). Swapped per
// test; empty by default so the older tests see no pairs.
let partnerPairings: { id: string; members: string[]; startDate: string }[] = [];
vi.mock('../lib/partners', () => ({ usePartners: () => partnerPairings }));

// The shared calendar this page reads for its one-offs (#2141): one tagged for
// Campus, one with no tag at all, one from a term that is not this one.
const baseCalendarEvents = [
  { id: 'rush', title: '[Campus] Club Rush', cat: 'social', start: new Date(`${termWindow(termForDay(todayISO())).start}T10:00:00`) },
  { id: 'letter', title: 'Newsletter', cat: 'meeting', start: new Date(`${termWindow(termForDay(todayISO())).start}T12:00:00`) },
  { id: 'long-ago', title: '[Campus] Spring thing', cat: 'social', start: new Date('2020-02-10T10:00:00') },
];
/** Swapped by the timeline test (#2175); every other test reads the base. */
let calendarEvents = baseCalendarEvents;
vi.mock('../lib/calendar/calendarSync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/calendar/calendarSync')>()),
  useCalendarSync: () => ({ rawEvents: calendarEvents }),
}));
/** What the standalone editor hands the page; stubbed as a textarea below. */
type SectionSaver = { (md: string): Promise<void> };
vi.mock('../components/semesterReview/SectionNotesEditor', () => ({
  default: ({ value, onSave, testId }: { value: string; onSave: SectionSaver; testId?: string }) => (
    <textarea data-testid={testId} defaultValue={value} onBlur={(e) => void onSave(e.target.value)} />
  ),
}));
vi.mock('firebase/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase/firestore')>()),
  getDocs: vi.fn(async () => ({ docs: boardPages.map((p) => ({ id: p.id, data: () => p })) })),
}));

const saveReviewNote = vi.fn().mockResolvedValue(undefined);
const saveReviewList = vi.fn().mockResolvedValue(undefined);
const saveReviewSection = vi.fn().mockResolvedValue(undefined);
const saveReviewSectionNotes = vi.fn().mockResolvedValue(undefined);
const moveContactCarer = vi.fn(async (_db: unknown, _contact: unknown, targetUid: string) => ({
  carers: [targetUid],
  visibleTo: [targetUid],
}));
// A review page the team wrote on the Board last term, before the app kept
// notes: Ola's burden comes from it into her history with no button.
const lastTerm = previousTerm(termForDay(todayISO()));
const lastShort = `${lastTerm.season === 'fall' ? 'F' : 'S'}${String(lastTerm.year).slice(2)}`;
const boardPages = [
  {
    id: 'old-review',
    date: termWindow(lastTerm).start,
    title: `SA Team Review ${lastShort} - College Students`,
    md: '## Kevin\n\n**Ola P**\n\n- Transferring\n- **Burden**: come to Bible study\n',
  },
];
const freezeReviewToBoard = vi.fn().mockResolvedValue('page-1');
let notesCallback: ((notes: Record<string, { burden: string; howItWent: string }>) => void) | null = null;

// ── Swappable review data ──
// The base fixture leaves the page with no insights, so the older tests read
// exactly as they did; the insight tests (#2140) swap a richer term in.

const nowTerm = termForDay(todayISO());
const nowKey = termId(nowTerm);
const lastKey = termId(previousTerm(nowTerm));
const baseWindow = termWindow(nowTerm);
// A day `days` into the term's window, so the fixtures hold for any season.
const at = (days: number) =>
  new Date(Date.parse(`${baseWindow.start}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const baseTag = termTag(nowTerm);
const baseDay = baseWindow.start;

const baseDataset = {
  contacts: [
    { id: 's1', name: 'Sam Rivera', stage: 'Regular', tags: [baseTag], isStudent: true, carers: ['u-kevin'], teamPrayer: true, gender: 'M', metVia: 'Outreach' },
    { id: 's2', name: 'Tia Moss', stage: 'Regular', tags: [baseTag], isStudent: true },
    { id: 's3', name: 'Ola Penn', stage: 'Regular', tags: [baseTag], isStudent: true, teamPrayer: true, inChurchLife: true },
    { id: 'p4', name: 'Uma Reyes', stage: '', tags: [], isStudent: false },
  ],
  interactions: [
    { id: 'i1', contactId: 's1', dateTime: `${baseDay}T10:00:00`, type: 'meeting', userId: 'u-kevin' },
    { id: 'i2', contactId: 's2', dateTime: `${baseDay}T11:00:00`, type: 'call', userId: 'u-trainee' },
  ],
  gatherings: [
    { id: 'g1', name: 'Bible Study', date: baseDay, rhythmId: 'r-bs', attendance: { present: ['s1', 's3'], absent: [] } },
    { id: 'g2', name: 'Hall cleaning', date: baseDay, attendance: { present: ['p4'], absent: [] } },
  ],
  rhythms: [
    { id: 'r-bs', name: 'Bible Study', cadence: { type: 'weekly', days: [2] }, location: 'Library', roster: [] },
    // A campus Rhythm the term never took attendance for (#2143).
    { id: 'r-coord', name: 'College meeting (Fullerton)', cadence: { type: 'weekly', days: [1] }, location: 'JSC', roster: [] },
  ],
  stages: [{ id: 'st', label: 'Regular', color: 'bg-board-slate', order: 0 }],
};

type ReviewDataset =
  | typeof baseDataset
  | ReturnType<typeof insightDataset>
  | ReturnType<typeof ypDataset>
  | ReturnType<typeof communityDataset>;
let reviewDataset: ReviewDataset = baseDataset;

/** A term that gives the page real insights: a Bible study that was full in
 *  one half of the term and thin in the other, and students the team stopped
 *  reaching after midterms. */
function insightDataset(direction: 'down' | 'up') {
  const early = [at(30), at(37), at(44)];
  const midIndex = Math.floor((Date.parse(`${baseWindow.end}T00:00:00Z`) - Date.parse(`${baseWindow.start}T00:00:00Z`)) / 2 / 86400000);
  const late = [at(midIndex + 15), at(midIndex + 22)];
  const full = ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8'];
  const thin = ['s1', 's3'];
  const firstHalf = direction === 'down' ? full : thin;
  const secondHalf = direction === 'down' ? thin : full;
  const quietStudents = ['s1', 's2', 's5', 's6', 's7'];
  const names: Record<string, string> = {
    s1: 'Sam Rivera',
    s2: 'Tia Moss',
    s3: 'Ola Penn',
    s5: 'Rae Knox',
    s6: 'Ivy Lane',
    s7: 'Jon Pace',
    p4: 'Uma Reyes',
  };
  return {
    contacts: [
      ...['s1', 's2', 's3', 's5', 's6', 's7'].map((id) => ({
        id,
        name: names[id],
        stage: 'Regular',
        tags: [baseTag],
        isStudent: true,
        // Met the team on the gospel, so the Campus funnel counts them.
        metVia: 'Outreach',
        ...(id === 's3' ? { inChurchLife: true } : {}),
      })),
      { id: 'p4', name: names.p4, stage: '', tags: [], isStudent: false },
    ],
    interactions: [
      ...quietStudents.flatMap((id, n) =>
        early.map((day, k) => ({ id: `q-${id}-${k}`, contactId: id, dateTime: `${day}T10:00:0${n}`, type: 'meeting', userId: 'u-kevin' })),
      ),
      { id: 'q-s3', contactId: 's3', dateTime: `${early[0]}T10:00:00`, type: 'meeting', userId: 'u-kevin' },
      // A second contact, so Ola is in the funnel's second stage before she came (#2185).
      { id: 'q-s3b', contactId: 's3', dateTime: `${early[1]}T10:00:00`, type: 'meeting', userId: 'u-kevin' },
      { id: 'q-p4', contactId: 'p4', dateTime: `${early[0]}T10:00:00`, type: 'meeting', userId: 'u-kevin' },
    ],
    gatherings: [
      { id: 'g1', name: 'Bible Study', date: early[0], rhythmId: 'r-bs', attendance: { present: firstHalf, absent: [] } },
      { id: 'g2', name: 'Bible Study', date: early[1], rhythmId: 'r-bs', attendance: { present: firstHalf, absent: [] } },
      { id: 'g3', name: 'Bible Study', date: late[0], rhythmId: 'r-bs', attendance: { present: secondHalf, absent: [] } },
      { id: 'g4', name: 'Bible Study', date: late[1], rhythmId: 'r-bs', attendance: { present: secondHalf, absent: [] } },
    ],
    rhythms: [{ id: 'r-bs', name: 'Bible Study', cadence: { type: 'weekly', days: [2] }, location: 'Library', roster: [] }],
    stages: [{ id: 'st', label: 'Regular', color: 'bg-board-slate', order: 0 }],
  };
}

/** The YP pane's people (#2146): a high-school senior who would otherwise be a
 *  College student, a junior, a college-age young person out of the college
 *  work, and a younger one. */
function ypDataset() {
  const young = [
    { id: 'y1', name: 'Yara Senior', stage: 'Regular', tags: [baseTag], isStudent: true, year: 'High school senior', carers: ['u-kevin'] },
    { id: 'y2', name: 'Yuki Junior', stage: 'First Contact', tags: [baseTag], isStudent: false, year: 'High school junior' },
    { id: 'y3', name: 'Yves Age', stage: '', tags: [baseTag], isStudent: false, year: 'Sophomore' },
    { id: 'y4', name: 'Yannis Young', stage: '', tags: [baseTag], isStudent: false, year: 'High school freshman' },
  ];
  return {
    ...baseDataset,
    contacts: [
      ...baseDataset.contacts,
      ...young,
      // No term tag and no contact yet: only the YP picker can add her.
      { id: 'y5', name: 'Nadia Sophomore', stage: '', tags: [], isStudent: false, year: 'High school sophomore' },
    ],
    interactions: [
      ...baseDataset.interactions,
      ...young.map((person, index) => ({
        id: `iy-${index}`,
        contactId: person.id,
        dateTime: `${baseDay}T12:00:0${index}`,
        type: 'call',
        userId: 'u-kevin',
      })),
    ],
  };
}

/** The Community saints facts (#2149): a local saint visited this term, one
 *  not visited, and a prayer burden answered for the visited one. */
function communityDataset() {
  return {
    ...baseDataset,
    contacts: [
      ...baseDataset.contacts,
      { id: 'saint1', name: 'Ruth Bell', stage: '', tags: [], isStudent: false, inChurchLife: true },
      { id: 'saint2', name: 'Eden Cross', stage: '', tags: [], isStudent: false, inChurchLife: true },
    ],
    interactions: [
      ...baseDataset.interactions,
      {
        id: 'v1',
        contactId: 'saint1',
        dateTime: `${baseDay}T15:00:00`,
        type: 'visit',
        userId: 'u-kevin',
        userName: 'Kevin',
      },
    ],
    prayers: [
      {
        id: 'p1',
        contactId: 'saint1',
        date: baseDay,
        burden: 'Recover from surgery',
        status: 'answered',
        answeredAt: `${at(20)}T09:00:00.000Z`,
        answer: 'Healed',
        updatedAt: baseDay,
      },
    ],
  };
}

// The team's section notes, live: a save reaches the page the way the
// subscription would, so a pin shows up as its chip at once.
const sectionListeners = new Map<string, (got: Partial<Record<SectionKey, SectionNotes>>) => void>();
const sectionStore: Record<string, Partial<Record<SectionKey, SectionNotes>>> = {};
const notesOf = (notes: string): SectionNotes => ({ notes, pins: [] });
const defaultSections = (termKey: string): Partial<Record<SectionKey, SectionNotes>> => {
  if (termKey === nowKey) return { coordination: notesOf('Plan Mondays'), campus: notesOf('Singing grew') };
  if (termKey === lastKey) return { misc: notesOf('Spring trip and newsletter') };
  return {};
};

// The term's meeting notes, live: the mock hands the page what the real query
// does, the term's meetings oldest first, and a save or delete reaches it the
// way the subscription would.
type SeedMeeting = { id: string; title: string; date: string; notes: string; sourceUrl: string };
const meetingStore: Record<string, SeedMeeting[]> = {};
const meetingListeners = new Map<string, (got: SeedMeeting[]) => void>();
const pushMeetings = (termKey: string) =>
  meetingListeners.get(termKey)?.([...(meetingStore[termKey] ?? [])].sort((x, y) => x.date.localeCompare(y.date)));
const createReviewMeeting = vi.fn();
const saveReviewMeeting = vi.fn();
const deleteReviewMeeting = vi.fn();

// The to-dos the review reads live for Coordination (#2142): ticking one
// writes `setTodoDone`, and the subscription hands the page what is left.
type SeedTodo = { id: string; title: string; dueDate: string | null; createdById: string | null };
let openTodos: SeedTodo[] = [];
let todoListeners: ((rows: SeedTodo[]) => void)[] = [];
vi.mock('../lib/todos', () => ({
  setTodoDone: vi.fn(async (id: string) => {
    openTodos = openTodos.filter((todo) => todo.id !== id);
    todoListeners.forEach((listener) => listener(openTodos));
  }),
}));

vi.mock('../lib/data/semesterReview', () => ({
  MEETING_NOTES_MAX: 100000,
  MEETING_SOURCE_MAX: 2000,
  MEETING_TITLE_MAX: 200,
  loadReviewData: vi.fn(async () => reviewDataset),
  subscribeOpenTodos: vi.fn((_db, cb: (rows: SeedTodo[]) => void) => {
    todoListeners.push(cb);
    cb(openTodos);
    return () => {
      todoListeners = todoListeners.filter((listener) => listener !== cb);
    };
  }),
  subscribeReviewNotes: vi.fn((_db, termKey: string, cb) => {
    if (termKey === nowKey) {
      notesCallback = cb;
      cb({ s1: { burden: 'Read John', howItWent: '', teamNotes: '' } });
    } else if (termKey === lastKey) {
      cb({ s1: { burden: 'Come to Bible study', howItWent: '', teamNotes: '' } });
    } else {
      cb({});
    }
    return () => {};
  }),
  subscribeReviewList: vi.fn((_db, _termId, cb) => {
    cb({ added: [], removed: [], ypAdded: [] });
    return () => {};
  }),
  subscribeReviewSections: vi.fn((_db, termKey: string, cb) => {
    sectionListeners.set(termKey, cb);
    cb(sectionStore[termKey] ?? defaultSections(termKey));
    return () => {
      sectionListeners.delete(termKey);
    };
  }),
  saveReviewSection: vi.fn(async (...args: unknown[]) => {
    void saveReviewSection(...args);
    const [, termKey, key, section] = args as [unknown, string, SectionKey, SectionNotes];
    sectionStore[termKey] = { ...(sectionStore[termKey] ?? defaultSections(termKey)), [key]: section };
    sectionListeners.get(termKey)?.({ ...sectionStore[termKey] });
  }),
  saveReviewSectionNotes: vi.fn(async (...args: unknown[]) => {
    void saveReviewSectionNotes(...args);
    const [, termKey, key, notes] = args as [unknown, string, SectionKey, string];
    const current = sectionStore[termKey] ?? defaultSections(termKey);
    sectionStore[termKey] = { ...current, [key]: { ...(current[key] ?? notesOf('')), notes } };
    sectionListeners.get(termKey)?.({ ...sectionStore[termKey] });
  }),
  subscribeReviewMeetings: vi.fn((_db, termKey: string, cb) => {
    meetingListeners.set(termKey, cb);
    pushMeetings(termKey);
    return () => {
      meetingListeners.delete(termKey);
    };
  }),
  createReviewMeeting: vi.fn(async (...args: unknown[]) => {
    createReviewMeeting(...args);
    const [, termKey, fields] = args as [unknown, string, { title: string; date: string }];
    const id = `m${(meetingStore[termKey]?.length ?? 0) + 1}`;
    meetingStore[termKey] = [...(meetingStore[termKey] ?? []), { id, ...fields, notes: '', sourceUrl: '' }];
    pushMeetings(termKey);
    return id;
  }),
  saveReviewMeeting: vi.fn(async (...args: unknown[]) => {
    saveReviewMeeting(...args);
    const [, termKey, id, patch] = args as [unknown, string, string, Partial<SeedMeeting>];
    meetingStore[termKey] = (meetingStore[termKey] ?? []).map((m) => (m.id === id ? { ...m, ...patch } : m));
    pushMeetings(termKey);
  }),
  deleteReviewMeeting: vi.fn(async (...args: unknown[]) => {
    deleteReviewMeeting(...args);
    const [, termKey, id] = args as [unknown, string, string];
    meetingStore[termKey] = (meetingStore[termKey] ?? []).filter((m) => m.id !== id);
    pushMeetings(termKey);
  }),
  saveReviewList: (...args: unknown[]) => saveReviewList(...args),
  saveReviewNote: (...args: unknown[]) => saveReviewNote(...args),
  moveContactCarer: (...args: unknown[]) => moveContactCarer(...(args as [unknown, unknown, string])),
  freezeReviewToBoard: (...args: unknown[]) => freezeReviewToBoard(...args),
}));

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/semester-review']}>
      <SemesterReview />
    </MemoryRouter>,
  );
}

async function findStudent(name: string) {
  return waitFor(() => {
    const card = screen.getAllByTestId('semester-student').find((el) => el.textContent?.includes(name));
    if (!card) throw new Error(`${name} is not on the page`);
    return card;
  });
}

/** The review's own rail: every section, one at a time. */
const rail = () => screen.getByRole('navigation', { name: 'Sections' });

function openSection(name: string) {
  fireEvent.click(within(rail()).getByRole('button', { name: new RegExp(`^${name}`) }));
}

describe('Semester review page', () => {
  beforeEach(() => {
    saveReviewNote.mockClear();
    saveReviewList.mockClear();
    saveReviewSection.mockClear();
    saveReviewSectionNotes.mockClear();
    moveContactCarer.mockClear();
    freezeReviewToBoard.mockClear();
    notesCallback = null;
    openTodos = [];
    todoListeners = [];
    reviewDataset = baseDataset;
    calendarEvents = baseCalendarEvents;
    // The live section-notes store is shared by every test in the file.
    for (const key of Object.keys(sectionStore)) delete sectionStore[key];
    for (const key of Object.keys(meetingStore)) delete meetingStore[key];
    createReviewMeeting.mockClear();
    saveReviewMeeting.mockClear();
    deleteReviewMeeting.mockClear();
  });

  it('publishes presence only from the section on screen, not every section (#2278)', async () => {
    sectionStore[nowKey] = { campus: notesOf(''), trainees: notesOf('') };
    liveDocCalls.length = 0;
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });
    const active = (suffix: string) =>
      [...liveDocCalls].reverse().find((call) => call.docId?.endsWith(suffix))?.active;
    expect(active('~section~campus')).toBe(false);
    expect(active('~section~trainees')).toBe(false);
    openSection('Campus');
    expect(active('~section~campus')).toBe(true);
    expect(active('~section~trainees')).toBe(false);
  });

  it('opens on the numbers, with the students one rail click away', async () => {
    renderPage();

    expect(await screen.findByRole('heading', { name: 'This semester in numbers' })).toBeInTheDocument();
    // Everyone reached counts, the Trainee's student too.
    expect(within(screen.getByTestId('semester-stat-reached')).getByText('2')).toBeInTheDocument();
    // The students are not on the page until their section is opened.
    expect(screen.queryByRole('heading', { name: 'Students' })).toBeNull();

    openSection('Students');
    expect(screen.getByRole('heading', { name: 'Students' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Kevin' })).toBeInTheDocument();
    expect(screen.getByText('Ola Penn')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open all' })).toBeNull();
    expect(screen.queryByTestId('semester-student-line')).toBeNull();
  });

  it('lists every section in doc order, with the written ones marked and counted', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    const names = within(rail())
      .getAllByRole('button')
      .map((button) => button.textContent);
    expect(names).toEqual([
      'Numbers Written',
      'Students Nothing written yet',
      'YP Written',
      'Not on the list Written',
      'Coordination Written',
      'Campus Written',
      'Trainees Nothing written yet',
      'Church life Nothing written yet',
      'Community saints Nothing written yet',
      'Miscellaneous Nothing written yet',
      'Report Nothing written yet',
      'Add meeting notes',
    ]);
    expect(screen.getByTestId('semester-written-count')).toHaveTextContent('5 of 11 sections written');
  });

  it('walks between sections with Previous and Next, and by the rail', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('heading', { name: 'Students' })).toBeInTheDocument();
    expect(within(rail()).getByRole('button', { name: /^Students/ })).toHaveAttribute('aria-current', 'page');

    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(screen.getByRole('heading', { name: 'This semester in numbers' })).toBeInTheDocument();

    openSection('Report');
    expect(screen.getByRole('heading', { name: 'Report' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('offers no Print control', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    expect(screen.queryByRole('button', { name: /print/i })).toBeNull();
  });

  it('keeps every section in the page, one at a time', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    // One pane per section, all in the document; only the open one shows on
    // screen.
    for (const position of [
      'numbers',
      'students',
      'yp',
      'notOnList',
      'coordination',
      'campus',
      'trainees',
      'churchLife',
      'community',
      'misc',
      'report',
    ]) {
      expect(screen.getByTestId(`semester-pane-${position}`)).toBeInTheDocument();
    }
    expect(screen.getByTestId('semester-pane-numbers')).not.toHaveAttribute('hidden');
    expect(screen.getByTestId('semester-pane-campus')).toHaveAttribute('hidden');
  });

  it("shows this term's visits, the saints not visited and their prayer burdens (#2149)", async () => {
    reviewDataset = communityDataset();
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Community saints');
    const facts = await screen.findByTestId('semester-facts-community');
    // A visit to Ruth, with who went; Eden was not visited.
    // The counts are tiles: a number over its label.
    expect(within(facts).getByText('visits')).toBeInTheDocument();
    expect(within(facts).getByRole('button', { name: '1 visits to 1 saints this semester' })).toHaveTextContent(
      '1saints visited',
    );
    expect(within(facts).getByText('by Kevin')).toBeInTheDocument();
    expect(within(facts).getByRole('button', { name: '1 saints not visited this semester' })).toHaveTextContent(
      '1not visited',
    );
    // Ruth's burden and its answer read as a card in the facts column.
    const prayer = within(facts).getByTestId('semester-community-prayers');
    expect(prayer).toHaveTextContent('Ruth Bell');
    expect(prayer).toHaveTextContent('Answered');
    expect(within(prayer).getByText('Recover from surgery')).toBeInTheDocument();
    expect(within(prayer).getByText('Healed')).toBeInTheDocument();

    // The saints not visited open as their own list, without the one visited.
    fireEvent.click(within(facts).getByRole('button', { name: '1 saints not visited this semester' }));
    const detail = screen.getByTestId('semester-detail');
    expect(detail).toHaveTextContent('Eden Cross');
    expect(detail).not.toHaveTextContent('Ruth Bell');
  });

  it("shows the report numbers worked out from the app's own data", async () => {
    renderPage();

    const numbers = await screen.findByTestId('semester-report-numbers');
    const tag = termTag(termForDay(todayISO()));
    expect(numbers).toHaveTextContent(`Students contacted: 3 tagged ${tag}`);
    expect(numbers).toHaveTextContent('Consistent appointments: 0 met in person on 3 or more days');
    expect(numbers).toHaveTextContent('Bible study: 1 meetings · 2 people · about 2 each time');
    expect(numbers).toHaveTextContent(
      'On the team prayer list now: 2 · 1 brothers, 0 sisters, 1 not marked · 1 in the church life, 1 newer',
    );
  });

  it('shows every group and every student card at once', async () => {
    renderPage();
    openSection('Students');

    expect(await screen.findByText('Sam Rivera')).toBeInTheDocument();
    const kevin = screen.getAllByTestId('semester-group').find((el) => el.textContent?.includes('Kevin'))!;
    expect(kevin).toHaveTextContent('1 of 1 written');
    expect(screen.getByText('Ola Penn')).toBeInTheDocument();
    expect(screen.getAllByTestId('semester-student')).toHaveLength(2);
  });

  it('opens a YP pane after the students, grouped by grade (#2146)', async () => {
    reviewDataset = ypDataset();
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    const railNames = within(rail())
      .getAllByRole('button')
      .map((button) => button.textContent ?? '');
    expect(railNames.findIndex((name) => name.startsWith('Students'))).toBe(1);
    expect(railNames.findIndex((name) => name.startsWith('YP'))).toBe(2);

    openSection('YP');
    const pane = screen.getByTestId('semester-pane-yp');
    expect(within(pane).getByRole('heading', { name: 'YP' })).toBeInTheDocument();
    const groups = within(pane).getAllByTestId('semester-group');
    expect(groups.map((group) => within(group).getByRole('heading').textContent)).toEqual([
      'Seniors',
      'Juniors',
      'Younger',
    ]);
    expect(within(groups[0]).getByText('Yara Senior')).toBeInTheDocument();
    expect(within(groups[1]).getByText('Yuki Junior')).toBeInTheDocument();
    expect(within(groups[2]).getByText('Yannis Young')).toBeInTheDocument();
    // The college-age band is gone; a college year is not YP.
    expect(within(pane).queryByText('Yves Age')).toBeNull();
    expect(within(pane).getByRole('button', { name: 'Add YP' })).toBeInTheDocument();
    // YP has its own add/remove; the Students picker does not offer them.
    expect(within(pane).queryByRole('button', { name: /^Add student$/ })).toBeNull();
    openSection('Students');
    fireEvent.click(screen.getByRole('button', { name: /^Add student$/ }));
    fireEvent.change(screen.getByLabelText('Search people by name'), { target: { value: 'Yara' } });
    expect(screen.getByText('No one by that name.')).toBeInTheDocument();
  });

  it('adds and removes a YP by hand', async () => {
    reviewDataset = ypDataset();
    renderPage();
    openSection('YP');
    const pane = await screen.findByTestId('semester-pane-yp');

    fireEvent.click(within(pane).getByRole('button', { name: 'Add YP' }));
    fireEvent.change(within(pane).getByLabelText('Search people by name'), { target: { value: 'Nadia' } });
    fireEvent.click(within(within(pane).getByTestId('semester-add-yp')).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(saveReviewList).toHaveBeenCalledTimes(1));
    expect(saveReviewList.mock.calls[0][2]).toEqual({ added: [], removed: [], ypAdded: ['y5'] });

    const yara = within(pane).getAllByTestId('semester-student').find((card) => card.textContent?.includes('Yara Senior'))!;
    fireEvent.click(within(yara).getByRole('button', { name: /Take off the list/ }));
    fireEvent.click(within(screen.getByRole('alertdialog', { name: 'Take off the list' })).getByRole('button', { name: 'Take off' }));
    await waitFor(() => expect(saveReviewList).toHaveBeenCalledTimes(2));
    expect(saveReviewList.mock.calls[1][2]).toEqual({ added: [], removed: ['y1'], ypAdded: [] });
  });

  it('finds anyone in People when a Full-timer adds a YP by hand (#2215)', async () => {
    renderPage();
    openSection('YP');
    const pane = await screen.findByTestId('semester-pane-yp');

    fireEvent.click(within(pane).getByRole('button', { name: 'Add YP' }));
    // Sam Rivera has no school year: the picker still finds them.
    fireEvent.change(within(pane).getByLabelText('Search people by name'), { target: { value: 'Sam' } });
    fireEvent.click(within(within(pane).getByTestId('semester-add-yp')).getByRole('button', { name: 'Add' }));

    await waitFor(() => expect(saveReviewList).toHaveBeenCalledTimes(1));
    expect(saveReviewList.mock.calls[0][2]).toEqual({ added: [], removed: [], ypAdded: ['s1'] });
  });

  it('leaves a high-schooler out of College students (#2146)', async () => {
    reviewDataset = ypDataset();
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });
    openSection('Students');
    const students = screen.getByTestId('semester-pane-students');
    expect(await within(students).findByText('Sam Rivera')).toBeInTheDocument();
    expect(within(students).queryByText('Yara Senior')).toBeNull();
    expect(within(students).queryByText('Yuki Junior')).toBeNull();
    expect(within(screen.getByTestId('semester-pane-yp')).getByText('Yara Senior')).toBeInTheDocument();
  });

  it("saves a young person's burden on their own record (#2146)", async () => {
    reviewDataset = ypDataset();
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });
    openSection('YP');
    const pane = screen.getByTestId('semester-pane-yp');
    const card = (await within(pane).findAllByTestId('semester-student')).find((el) =>
      el.textContent?.includes('Yara Senior'),
    )!;
    const burden = within(card).getByLabelText('Burden');
    fireEvent.change(burden, { target: { value: 'Come to the YP meeting' } });
    fireEvent.blur(burden);
    await waitFor(() =>
      expect(saveReviewNote).toHaveBeenCalledWith(
        expect.anything(),
        nowKey,
        'y1',
        expect.objectContaining({ burden: 'Come to the YP meeting' }),
        { uid: 'u-tony', name: 'Tony' },
      ),
    );
  });

  it('saves typing not yet left before the app reloads for a release', async () => {
    reviewDataset = ypDataset();
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });
    openSection('YP');
    const pane = screen.getByTestId('semester-pane-yp');
    const card = (await within(pane).findAllByTestId('semester-student')).find((el) =>
      el.textContent?.includes('Yara Senior'),
    )!;
    fireEvent.change(within(card).getByLabelText('Burden'), { target: { value: 'Typed just before the reload' } });
    expect(hasPendingSaves()).toBe(true);
    expect(saveReviewNote).not.toHaveBeenCalled();
    await act(() => flushPendingSaves());
    expect(saveReviewNote).toHaveBeenCalledWith(
      expect.anything(),
      nowKey,
      'y1',
      expect.objectContaining({ burden: 'Typed just before the reload' }),
      { uid: 'u-tony', name: 'Tony' },
    );
  });

  it('freezes the YP pane into the Board page (#2146)', async () => {
    reviewDataset = ypDataset();
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });
    fireEvent.click(screen.getByRole('button', { name: /Freeze to Board/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Freeze it' }));
    await waitFor(() => expect(freezeReviewToBoard).toHaveBeenCalledTimes(1));
    const [, page] = freezeReviewToBoard.mock.calls[0] as [unknown, { md: string }];
    expect(page.md).toContain('### YP');
    expect(page.md).toContain('#### Seniors');
    expect(page.md).toContain('**Yara Senior**');
  });

  it('filters the student groups by Full-timer without touching saved notes', async () => {
    renderPage();
    openSection('Students');
    await screen.findByText('Sam Rivera');

    fireEvent.click(screen.getByRole('button', { name: 'Kevin' }));
    expect(screen.getByText('Sam Rivera')).toBeInTheDocument();
    expect(screen.queryByText('Ola Penn')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Not helped by anyone yet' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    const sam = await findStudent('Sam Rivera');
    expect(await within(sam).findByDisplayValue('Read John')).toBeInTheDocument();
    expect(screen.getByText('Ola Penn')).toBeInTheDocument();
  });

  it('folds and unfolds each Full-timer card', async () => {
    renderPage();
    openSection('Students');
    await screen.findByText('Sam Rivera');
    const header = screen.getByRole('button', { name: /Kevin.*1 of 1 written/ });
    expect(header).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(header);
    expect(screen.queryByText('Sam Rivera')).toBeNull();
    expect(header).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(header);
    expect(screen.getByText('Sam Rivera')).toBeInTheDocument();
  });

  it('offers only the semester now and the one before', async () => {
    renderPage();
    await screen.findByText('Sam Rivera');
    const now = termForDay(todayISO());
    const before = previousTerm(now);
    expect(screen.getByRole('button', { name: termLabel(now) })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: termLabel(before) })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: termLabel(previousTerm(before)) })).not.toBeInTheDocument();
  });

  it('shares a Full-timer\'s Students heading with another Full-timer', async () => {
    renderPage();
    openSection('Students');
    await findStudent('Sam Rivera');
    fireEvent.click(screen.getByRole('combobox', { name: "Show Kevin's students under one heading with another Full-timer" }));
    fireEvent.click(await screen.findByRole('option', { name: 'Tony' }));

    await waitFor(() => expect(saveReviewList).toHaveBeenCalledTimes(1));
    expect(saveReviewList.mock.calls[0][2]).toEqual({
      added: [],
      removed: [],
      ypAdded: [],
      sharedHeadings: [{ members: ['u-kevin', 'u-tony'] }],
    });
  });

  it('moves a student to another Full-timer from their card', async () => {
    renderPage();
    openSection('Students');
    const sam = await findStudent('Sam Rivera');
    fireEvent.click(within(sam).getByRole('combobox', { name: 'Move Sam Rivera to another Full-timer' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Tony' }));

    await waitFor(() => expect(moveContactCarer).toHaveBeenCalledTimes(1));
    expect(moveContactCarer.mock.calls[0][2]).toBe('u-tony');
    await waitFor(() => {
      const tony = screen.getAllByTestId('semester-group').find((el) => el.textContent?.includes('Tony'));
      expect(tony).toBeTruthy();
      expect(within(tony!).getByText('Sam Rivera')).toBeInTheDocument();
    });
    expect(screen.queryByRole('heading', { name: 'Kevin' })).toBeNull();
  });

  it('saves an edited note when the box loses focus', async () => {
    renderPage();
    openSection('Students');
    const sam = await findStudent('Sam Rivera');
    expect(await within(sam).findByDisplayValue('Read John')).toBeInTheDocument();
    const box = within(sam).getByPlaceholderText("How last semester's burden went");
    fireEvent.change(box, { target: { value: 'Came every week' } });
    const notesBox = within(sam).getByPlaceholderText('Anything else to remember about this person');
    const teamBox = within(sam).getByPlaceholderText('What the team said going over this student together');
    expect(notesBox.compareDocumentPosition(teamBox) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.change(notesBox, { target: { value: 'Needs a ride' } });
    fireEvent.blur(notesBox);
    await waitFor(() => expect(saveReviewNote).toHaveBeenCalledTimes(1));
    const [, , contactId, note, by] = saveReviewNote.mock.calls[0];
    expect(contactId).toBe('s1');
    expect(note).toEqual({ burden: 'Read John', howItWent: 'Came every week', teamNotes: '', notes: 'Needs a ride' });
    expect(by).toEqual({ uid: 'u-tony', name: 'Tony' });
    expect(notesCallback).not.toBeNull();
  });

  it("co-edits a student's boxes live once one is focused, and saves the merged text", async () => {
    const live = new Y.Doc();
    live.getText('burden').insert(0, 'Read John');
    liveDocs.set('~note~s1', live);
    try {
      renderPage();
      openSection('Students');
      const sam = await findStudent('Sam Rivera');
      fireEvent.focus(within(sam).getByPlaceholderText("How last semester's burden went"));
      expect(await within(sam).findByText(/Saved as you type/)).toBeInTheDocument();
      const box = within(sam).getByPlaceholderText("How last semester's burden went");
      fireEvent.change(box, { target: { value: 'Came every week' } });
      expect(live.getText('howItWent').toString()).toBe('Came every week');
      // A teammate's typing shows up in the same box.
      act(() => live.getText('notes').insert(0, 'Needs a ride'));
      expect(within(sam).getByPlaceholderText('Anything else to remember about this person')).toHaveValue('Needs a ride');
      await waitFor(() => expect(saveReviewNote).toHaveBeenCalled(), { timeout: 3000 });
      const [, , contactId, note] = saveReviewNote.mock.calls.at(-1)!;
      expect(contactId).toBe('s1');
      expect(note).toEqual({ burden: 'Read John', howItWent: 'Came every week', teamNotes: '', notes: 'Needs a ride' });
    } finally {
      liveDocs.clear();
    }
  });

  it('keeps focus and the caret in the box when its live doc connects on first focus', async () => {
    const live = new Y.Doc();
    live.getText('howItWent').insert(0, 'Read John');
    liveDocs.set('~note~s1', live);
    try {
      renderPage();
      openSection('Students');
      const sam = await findStudent('Sam Rivera');
      const box = within(sam).getByPlaceholderText("How last semester's burden went");
      act(() => box.focus());
      expect(await within(sam).findByText(/Saved as you type/)).toBeInTheDocument();
      // The box the click focused is still the one on screen, focused, and
      // shows the live doc's text.
      expect(box).toBeInTheDocument();
      expect(document.activeElement).toBe(box);
      expect(box).toHaveValue('Read John');
    } finally {
      liveDocs.clear();
    }
  });

  it('shows the live save hint only while a box in the card is focused', async () => {
    const live = new Y.Doc();
    live.getText('burden').insert(0, 'Read John');
    liveDocs.set('~note~s1', live);
    try {
      renderPage();
      openSection('Students');
      const sam = await findStudent('Sam Rivera');
      fireEvent.focus(within(sam).getByPlaceholderText("How last semester's burden went"));
      expect(await within(sam).findByText(/Saved as you type/)).toBeInTheDocument();
      fireEvent.blur(within(sam).getByPlaceholderText("How last semester's burden went"));
      expect(await within(sam).findByText('Saved when you leave a box.')).toBeInTheDocument();
      expect(within(sam).queryByText(/Saved as you type/)).toBeNull();
    } finally {
      liveDocs.clear();
    }
  });

  it('does not focus a student note box when its caption or the space around it is clicked', async () => {
    const live = new Y.Doc();
    live.getText('howItWent').insert(0, 'Read John');
    liveDocs.set('~note~s1', live);
    try {
      renderPage();
      openSection('Students');
      const sam = await findStudent('Sam Rivera');
      const box = within(sam).getByPlaceholderText("How last semester's burden went");
      await userEvent.click(within(sam).getByText('How it went'));
      expect(document.activeElement).not.toBe(box);
      expect(within(sam).queryByText(/Saved as you type/)).toBeNull();
      // Clicking the box itself still focuses it and starts live co-editing.
      await userEvent.click(box);
      expect(document.activeElement).toBe(box);
      expect(await within(sam).findByText(/Saved as you type/)).toBeInTheDocument();
    } finally {
      liveDocs.clear();
    }
  });

  it('keeps student textareas auto-sized when mounted hidden and grows with border on overflow', async () => {
    const observers: { cb: ResizeObserverCallback; targets: Element[] }[] = [];
    class StubResizeObserver {
      private entry: { cb: ResizeObserverCallback; targets: Element[] };
      constructor(cb: ResizeObserverCallback) {
        this.entry = { cb, targets: [] };
        observers.push(this.entry);
      }
      observe(target: Element) {
        this.entry.targets.push(target);
      }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', StubResizeObserver);

    try {
      renderPage();
      await screen.findByRole('heading', { name: 'This semester in numbers' });
      const sam = await findStudent('Sam Rivera');
      openSection('Students');

      const box = within(sam).getByPlaceholderText("How last semester's burden went") as HTMLTextAreaElement;
      expect(box.style.height).toBe('auto');

      let mockScrollHeight = 140;
      let mockClientHeight = 64;
      let mockOffsetHeight = 66;
      let mockClientWidth = 400;
      Object.defineProperty(box, 'scrollHeight', { configurable: true, get: () => mockScrollHeight });
      Object.defineProperty(box, 'clientHeight', { configurable: true, get: () => mockClientHeight });
      Object.defineProperty(box, 'offsetHeight', { configurable: true, get: () => mockOffsetHeight });
      Object.defineProperty(box, 'clientWidth', { configurable: true, get: () => mockClientWidth });

      for (const obs of observers) {
        if (obs.targets.includes(box)) {
          obs.cb([{ target: box } as unknown as ResizeObserverEntry], {} as ResizeObserver);
        }
      }
      expect(box.style.height).toBe('142px');

      mockScrollHeight = 64;
      mockClientHeight = 64;
      fireEvent.change(box, { target: { value: 'Short' } });
      expect(box.style.height).toBe('auto');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('freezes the students to the Board only after the confirm, and links the new page', async () => {
    renderPage();
    await screen.findByText('Sam Rivera');
    fireEvent.click(screen.getByRole('button', { name: /Freeze to Board/ }));
    expect(freezeReviewToBoard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Freeze it' }));
    await waitFor(() => expect(freezeReviewToBoard).toHaveBeenCalledTimes(1));
    const [, page] = freezeReviewToBoard.mock.calls[0];
    expect(page.md).toContain('Sam Rivera');
    expect(page.md).toContain('Read John');
    // The other sections are back on the page, and on the frozen page.
    expect(page.md).toContain('## Coordination');
    expect(page.md).toContain('Plan Mondays');
    expect(await screen.findByRole('link', { name: 'Open the page' })).toHaveAttribute(
      'href',
      '/coordination?focusDoc=page-1',
    );
  });

  it('lists only Full-timers\' students, with no one yet as its own group, and the rest off the list', async () => {
    renderPage();
    openSection('Students');
    await screen.findByText('Ola Penn');
    expect(screen.getByRole('heading', { name: 'Not helped by anyone yet' })).toBeInTheDocument();
    // Reached only by a Trainee: off the list, but offered to add.
    expect(screen.getAllByTestId('semester-student').map((el) => el.textContent)).not.toEqual(
      expect.arrayContaining([expect.stringContaining('Tia Moss')]),
    );
    expect(screen.getByText(/Served only by Trainees or others \(1\)/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Trina' })).not.toBeInTheDocument();
  });

  it('brings in each student\'s history by itself: the app\'s notes, then the Board\'s review pages', async () => {
    renderPage();
    openSection('Students');
    const sam = await findStudent('Sam Rivera');
    expect(within(within(sam).getByTestId('semester-history')).getByText('Come to Bible study')).toBeInTheDocument();
    expect(within(sam).getByTestId('semester-history')).toHaveTextContent('this app');

    // Ola's history already has what last term's Board page said about her.
    const ola = await findStudent('Ola Penn');
    const history = within(ola).getByTestId('semester-history');
    expect(within(history).getByRole('link', { name: `Board: SA Team Review ${lastShort} - College Students` })).toHaveAttribute(
      'href',
      '/coordination?focusDoc=old-review',
    );
    expect(history).toHaveTextContent('- Transferring');
    const howItWent = within(history).getByText('- Transferring');
    const burden = within(history).getByText(/^Burden:/);
    expect(howItWent.compareDocumentPosition(burden) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Nothing to press to bring it in.
    expect(screen.queryByText(/Bring in/)).toBeNull();
  });

  it('adds a student from the Students header, and takes one off', async () => {
    renderPage();
    openSection('Students');
    await screen.findByText('Sam Rivera');
    fireEvent.click(screen.getByRole('button', { name: 'Add student' }));
    fireEvent.change(screen.getByLabelText('Search people by name'), { target: { value: 'uma' } });
    fireEvent.click(within(screen.getByTestId('semester-add-student')).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(saveReviewList).toHaveBeenCalledTimes(1));
    expect(saveReviewList.mock.calls[0][2]).toEqual({ added: ['p4'], removed: [], ypAdded: [] });

    const sam = await findStudent('Sam Rivera');
    fireEvent.click(within(sam).getByRole('button', { name: /Take off the list/ }));
    expect(saveReviewList).toHaveBeenCalledTimes(1);
    const dialog = screen.getByRole('alertdialog', { name: 'Take off the list' });
    expect(dialog).toHaveTextContent('Their saved notes stay');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Take off' }));
    await waitFor(() => expect(saveReviewList).toHaveBeenCalledTimes(2));
    expect(saveReviewList.mock.calls[1][2]).toEqual({ added: [], removed: ['s1'], ypAdded: [] });
  });

  it('shows who a number counts, under who serves them, with how it compares', async () => {
    renderPage();
    await screen.findByText('Sam Rivera');
    fireEvent.click(screen.getByTestId('semester-stat-reached'));
    const detail = await screen.findByTestId('semester-detail');
    expect(within(detail).getByText('Sam Rivera')).toBeInTheDocument();
    expect(within(detail).getByText('Tia Moss')).toBeInTheDocument();
    expect(within(detail).getByRole('heading', { name: /Kevin/ })).toBeInTheDocument();
    expect(within(detail).getByTestId('semester-detail-summary')).toHaveTextContent(`vs ${termLabel(lastTerm)}`);
  });

  it('points to the team pages and the trainee numbers', async () => {
    renderPage();
    await screen.findByText('Sam Rivera');
    const note = screen.getByTestId('semester-moved-note');
    expect(within(note).getByRole('link', { name: 'Coordination notes' })).toHaveAttribute('href', '/coordination');
    expect(within(note).getByRole('link', { name: 'Trainees by step' })).toHaveAttribute('href', '/trainees');
  });

  it('shows each section\'s facts beside its notes, and saves the notes as Markdown', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Coordination');
    expect(screen.getByRole('heading', { name: 'Coordination' })).toBeInTheDocument();
    // What the app knows, in the facts column, beside the team's notes: the
    // calendar's one-offs, not the Rhythms (#2142).
    const coordinationFacts = screen.getByTestId('semester-facts-coordination');
    expect(coordinationFacts).toHaveTextContent('Club Rush');
    expect(coordinationFacts).not.toHaveTextContent('Bible Study');

    openSection('Campus');
    expect(screen.getByTestId('semester-section-campus')).toHaveTextContent('Singing grew');

    // Notes written before sub-sections read as one untitled sub-section.
    fireEvent.click(screen.getByRole('button', { name: 'Edit Notes' }));
    const box = screen.getByTestId('semester-notes-editor-campus');
    fireEvent.change(box, { target: { value: '- **Gospel night** grew' } });
    fireEvent.blur(box);
    await waitFor(() =>
      expect(saveReviewSection).toHaveBeenCalledWith(
        {},
        expect.any(String),
        'campus',
        { notes: '- **Gospel night** grew', pins: [] },
        expect.objectContaining({ uid: 'u-tony' }),
      ),
    );
  });

  it("splits each teammate's contacts by Tuesday and Wednesday beside their meet-ups, and says when no length was logged", async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Campus');
    const facts = screen.getByTestId('semester-facts-campus');
    const table = within(facts).getByTestId('semester-team-days');
    for (const name of ['Teammate', 'Contacts', 'Tue', 'Wed', 'Meet-ups']) {
      expect(within(table).getByRole('columnheader', { name })).toBeInTheDocument();
    }
    // Nothing in the fixture carries a length, so there is no Time column.
    expect(within(table).queryByRole('columnheader', { name: 'Time' })).toBeNull();
    const weekday = new Date(`${baseDay}T00:00:00Z`).getUTCDay();
    const tue = String(weekday === 2 ? 1 : 0);
    const wed = String(weekday === 3 ? 1 : 0);
    const cells = (name: string) =>
      within(within(table).getByRole('rowheader', { name }).closest('tr')!)
        .getAllByRole('cell')
        .map((c) => c.textContent);
    // Kevin met Sam in person; Trina's one contact was a call, so no meet-up.
    expect(cells('Kevin')).toEqual(['1', tue, wed, '1']);
    expect(cells('Trina')).toEqual(['1', tue, wed, '0']);
    expect(facts).toHaveTextContent("The log form doesn't ask how long a meet-up was, so only the count shows.");
  });

  it("shows each campus event's numbers, a no-attendance gap and the gospel follow-through (#2143)", async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Campus');
    const facts = screen.getByTestId('semester-facts-campus');
    // The events read as a table, a column for each number (#2175): held,
    // average, new, came back, regulars.
    const table = within(facts).getByTestId('semester-campus-table');
    for (const name of ['Event', 'Held', 'Average', 'New', 'Came back', 'Regulars']) {
      expect(within(table).getByRole('columnheader', { name })).toBeInTheDocument();
    }
    const row = within(table)
      .getAllByRole('row')
      .find((r) => r.textContent?.includes('Bible Study'));
    expect(row).toBeDefined();
    expect(within(row!).getAllByRole('cell').map((c) => c.textContent)).toEqual(['Bible Study', '1', '2', '2', '0', '0']);
    // A Rhythm the term never took attendance for is a gap, not a zero.
    expect(facts).toHaveTextContent('College meeting (Fullerton): no attendance taken this semester.');
    // The gospel follow-through counts Outreach people and non-church-life cohort members.
    const funnel = within(facts).getByTestId('semester-gospel-funnel');
    expect(funnel).toHaveTextContent('Met on the gospel');
    expect(within(funnel).getAllByRole('listitem')).toHaveLength(4);
    expect(within(funnel).getByRole('button', { name: '2 met on the gospel' })).toHaveTextContent('2');
    fireEvent.click(within(funnel).getByRole('button', { name: '2 met on the gospel' }));
    const detail = await screen.findByTestId('semester-detail');
    expect(detail).toHaveTextContent('Sam Rivera');
    expect(detail).toHaveTextContent('Tia Moss');
  });

  it("shows the term's pairs by step, the To ask counts and the weekly checks, and a cell opens its people (#2145)", async () => {
    partnerPairings = [{ id: 'pair-1', members: ['u-trainee', 'u-trainee2'], startDate: baseWindow.start }];
    reviewDataset = {
      ...baseDataset,
      contacts: [
        {
          id: 'pf1',
          name: 'Pair Fay',
          stage: 'First Contact',
          createdAt: at(10),
          founders: ['u-trainee', 'u-trainee2'],
          createdBy: 'u-trainee',
          tags: [baseTag],
          isStudent: true,
        },
      ],
      stages: [
        { id: 'st1', label: 'First Contact', color: '', order: 0 },
        { id: 'st2', label: 'Second Contact', color: '', order: 1 },
      ],
      interactions: [
        { id: 'pi1', contactId: 'pf1', dateTime: `${at(11)}T10:00:00`, type: 'meeting', userId: 'u-trainee' },
      ],
    } as unknown as typeof baseDataset;

    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });
    openSection('Trainees');

    const facts = screen.getByTestId('semester-facts-trainees');
    const matrix = within(facts).getByTestId('semester-trainee-pairs');
    // One row per pair and one column per step, so pairs compare down a
    // column (#2175).
    // One card per pair, a step tile for every step on every card, so the
    // pairs compare step by step (#2175).
    for (const name of ['First Contact', 'Second Contact', 'Not on a step']) {
      expect(within(matrix).getByText(name)).toBeInTheDocument();
    }
    expect(within(matrix).getAllByTestId('semester-trainee-pair')).toHaveLength(1);
    const pair = within(matrix).getByTestId('semester-trainee-pair');
    expect(within(pair).getByRole('heading', { name: 'Trina & Quinn' })).toBeInTheDocument();
    expect(pair).toHaveTextContent('1 people added · 1 contacts');

    // A stage cell opens exactly its people.
    fireEvent.click(within(pair).getByRole('button', { name: 'Trina & Quinn: 1 at First Contact' }));
    expect(await screen.findByTestId('semester-detail')).toHaveTextContent('Pair Fay');

    const weekly = within(facts).getByTestId('semester-trainee-weekly');
    expect(weekly).toHaveTextContent('1contacts logged');
    expect(weekly).toHaveTextContent('1new people added');
    expect(weekly).toHaveTextContent('0added, never followed up');

    reviewDataset = baseDataset;
    partnerPairings = [];
  });

  it('shows the calendar\'s one-offs in their section, and the untagged one in Miscellaneous (#2141)', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Campus');
    const campus = await screen.findByTestId('semester-oneoffs-campus');
    expect(campus).toHaveTextContent('Club Rush');
    // The tag is where the event goes, not part of its name.
    expect(campus).not.toHaveTextContent('[Campus]');

    openSection('Miscellaneous');
    expect(screen.getByTestId('semester-oneoffs-misc')).toHaveTextContent('Newsletter');
    // A one-off from another term is not this review's.
    expect(screen.queryByText(/Spring thing/)).toBeNull();
  });

  it("shows Coordination as a schedule review: the term's one-offs and open to-dos, with no Rhythms (#2142)", async () => {
    openTodos = [{ id: 't-open', title: 'Book the room', dueDate: baseDay, createdById: 'u-kevin' }];
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Coordination');
    const facts = screen.getByTestId('semester-facts-coordination');
    // The shared calendar's one-offs across sections, in one timeline.
    expect(within(facts).getByTestId('semester-oneoff-timeline')).toHaveTextContent('Club Rush');
    expect(within(facts).getByText('Campus', { exact: false })).toBeInTheDocument();
    expect(within(facts).getByText('Newsletter')).toBeInTheDocument();
    // The to-dos still open.
    expect(within(facts).getByTestId('semester-open-todos')).toHaveTextContent('Book the room');
    // Not the Rhythms any more.
    expect(facts).not.toHaveTextContent('Bible Study');
    expect(facts).not.toHaveTextContent('No rhythms');

    // Ticking one writes it done, and the live read drops it from the list.
    fireEvent.click(within(facts).getByRole('button', { name: 'Mark done: Book the room' }));
    await waitFor(() => expect(within(facts).queryByText('Book the room')).toBeNull());
    expect(setTodoDone).toHaveBeenCalledWith(
      't-open',
      true,
      expect.objectContaining({ title: 'Book the room', createdById: 'u-kevin', completerUid: 'u-tony' }),
    );
  });

  it('keeps every section\'s facts in the side column beside the notes, insights above the notes', async () => {
    reviewDataset = insightDataset('down');
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    // The facts read as tiles, bars and cards that fit the side column, so
    // Campus, Trainees, Church life and Community sit beside the notes too.
    for (const [name, key] of [
      ['Campus', 'campus'],
      ['Trainees', 'trainees'],
      ['Church life', 'churchLife'],
      ['Community saints', 'community'],
      ['Coordination', 'coordination'],
    ] as const) {
      openSection(name);
      expect(screen.getByTestId(`semester-facts-${key}`).closest('aside')).not.toBeNull();
      expect(screen.getByTestId(`semester-editor-${key}`).closest('aside')).toBeNull();
    }

    openSection('Campus');
    const insights = screen.getByTestId('semester-insights-campus');
    const editor = screen.getByTestId('semester-editor-campus');
    expect(insights.closest('aside')).toBeNull();
    expect(insights.compareDocumentPosition(editor) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('groups the one-off timelines by month and folds them after ten rows (#2175)', async () => {
    const days = Array.from({ length: 12 }, (_, i) => at(i * 4));
    // Untagged, so the same twelve events are Miscellaneous's own as well as
    // Coordination's cross-section timeline.
    calendarEvents = days.map((day, i) => ({
      id: `oneoff-${i}`,
      title: `Event ${i + 1}`,
      cat: 'social',
      start: new Date(`${day}T12:00:00`),
    }));
    const monthOf = (day: string) =>
      new Date(`${day}T00:00:00Z`).toLocaleDateString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });

    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });
    openSection('Coordination');

    const coordination = screen.getByTestId('semester-facts-coordination');
    const timeline = () => within(coordination).getByTestId('semester-oneoff-timeline');
    // Grouped by the month the event fell in, not one unbounded list.
    const months = within(timeline()).getAllByTestId('semester-oneoff-month');
    expect(months.length).toBeGreaterThan(1);
    expect(months[0]).toHaveTextContent(monthOf(days[0]));
    expect(months[1]).toHaveTextContent(monthOf(days[8]));

    // Ten rows read; the rest wait behind Show all.
    expect(within(timeline()).getAllByTestId('semester-oneoff-row')).toHaveLength(10);
    fireEvent.click(within(coordination).getByRole('button', { name: 'Show all 12' }));
    expect(within(timeline()).getAllByTestId('semester-oneoff-row')).toHaveLength(12);
    fireEvent.click(within(coordination).getByRole('button', { name: 'Show fewer' }));
    expect(within(timeline()).getAllByTestId('semester-oneoff-row')).toHaveLength(10);

    // Miscellaneous reads its own one-offs the same way.
    openSection('Miscellaneous');
    const misc = screen.getByTestId('semester-oneoffs-misc');
    expect(within(misc).getAllByTestId('semester-oneoff-row')).toHaveLength(10);
    fireEvent.click(within(misc).getByRole('button', { name: 'Show all 12' }));
    expect(within(misc).getAllByTestId('semester-oneoff-row')).toHaveLength(12);
  });

  it('shows last term\'s notes in a tab beside the facts, as sub-sections to copy from', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Miscellaneous');
    const pane = screen.getByTestId('semester-section-misc');
    const tabs = within(pane).getByRole('tablist');
    const factsTab = within(tabs).getByRole('tab', { name: 'What the app knows' });
    const lastTab = within(tabs).getByRole('tab', { name: `${termLabel(lastTerm)} notes · 1` });
    // The facts lead; last term's notes wait behind their tab.
    expect(factsTab).toHaveAttribute('aria-selected', 'true');
    expect(within(pane).getByRole('tabpanel')).toContainElement(screen.getByTestId('semester-facts-misc'));
    fireEvent.click(lastTab);
    expect(lastTab).toHaveAttribute('aria-selected', 'true');
    const last = screen.getByTestId('semester-last-misc');
    expect(within(pane).getByRole('tabpanel')).toContainElement(last);
    // Legacy notes with no headings read as one sub-section.
    expect(last).toHaveTextContent('Spring trip and newsletter');
    expect(within(last).getByText('Notes')).toBeInTheDocument();

    fireEvent.click(within(last).getByRole('button', { name: `Start a ${termLabel(nowTerm)} section from this` }));
    await waitFor(() =>
      expect(saveReviewSection).toHaveBeenCalledWith(
        {},
        nowKey,
        'misc',
        { notes: `## Notes (copied from ${termLabel(lastTerm)})\n\nSpring trip and newsletter`, pins: [] },
        expect.objectContaining({ uid: 'u-tony' }),
      ),
    );
    // Copied once: the card now says it is in this term.
    expect(within(last).getByText(`In ${termLabel(nowTerm)} ✓`)).toBeInTheDocument();
    expect(within(last).queryByRole('button', { name: /^Start a/ })).toBeNull();
  });

  it('shows no tabs when last term has no notes for the section', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });
    openSection('Coordination');
    const pane = screen.getByTestId('semester-section-coordination');
    expect(within(pane).queryByRole('tablist')).toBeNull();
    expect(screen.getByTestId('semester-facts-coordination')).toBeVisible();
  });

  it('copies every last-term sub-section not already in this term', async () => {
    sectionStore[nowKey] = { campus: notesOf('## lunch\n\nPatio') };
    sectionStore[lastKey] = { campus: notesOf('## Lunch\n\nLibrary room\n\n## Bible study\n\nThursday') };
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Campus');
    // Last term's cards wait behind their tab in the side column, beside the facts.
    fireEvent.click(
      within(screen.getByTestId('semester-section-campus')).getByRole('tab', { name: `${termLabel(lastTerm)} notes · 2` }),
    );
    const last = screen.getByTestId('semester-last-campus');
    expect(last.closest('aside')).not.toBeNull();
    expect(within(last).getByText(`In ${termLabel(nowTerm)} ✓`)).toBeInTheDocument();

    fireEvent.click(within(last).getByRole('button', { name: 'Copy all' }));
    await waitFor(() =>
      expect(saveReviewSection).toHaveBeenCalledWith(
        {},
        nowKey,
        'campus',
        { notes: `## lunch\n\nPatio\n\n## Bible study (copied from ${termLabel(lastTerm)})\n\nThursday`, pins: [] },
        expect.objectContaining({ uid: 'u-tony' }),
      ),
    );
    expect(within(last).getAllByText(`In ${termLabel(nowTerm)} ✓`)).toHaveLength(2);
  });

  it("titles a sub-section copied from last term with the term it came from", async () => {
    sectionStore[nowKey] = { campus: notesOf('') };
    sectionStore[lastKey] = { campus: notesOf('## Lunch\n\nPatio') };
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Campus');
    fireEvent.click(
      within(screen.getByTestId('semester-section-campus')).getByRole('tab', { name: `${termLabel(lastTerm)} notes · 1` }),
    );
    const last = screen.getByTestId('semester-last-campus');
    fireEvent.click(within(last).getByRole('button', { name: `Start a ${termLabel(nowTerm)} section from this` }));

    const copiedTitle = `Lunch (copied from ${termLabel(lastTerm)})`;
    await waitFor(() =>
      expect(saveReviewSection).toHaveBeenCalledWith(
        {},
        nowKey,
        'campus',
        { notes: `## ${copiedTitle}\n\nPatio`, pins: [] },
        expect.objectContaining({ uid: 'u-tony' }),
      ),
    );
    // The copied card carries the marked title, and last term's card still counts as copied.
    await waitFor(() => expect(within(screen.getByTestId('semester-editor-campus')).getByText(copiedTitle)).toBeInTheDocument());
    expect(within(last).getByText(`In ${termLabel(nowTerm)} ✓`)).toBeInTheDocument();
    expect(within(last).queryByRole('button', { name: /^Start a/ })).toBeNull();
  });

  it('parses legacy last-term notes without ## into separate foldable section cards on the right', async () => {
    sectionStore[nowKey] = { campus: notesOf('') };
    sectionStore[lastKey] = { campus: notesOf('**Mondays**:\n- Prayer\n\n**Fridays**:\n- Dinner') };
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Campus');
    fireEvent.click(
      within(screen.getByTestId('semester-section-campus')).getByRole('tab', { name: `${termLabel(lastTerm)} notes · 2` }),
    );
    const last = screen.getByTestId('semester-last-campus');
    expect(within(last).getByText('Mondays')).toBeInTheDocument();
    expect(within(last).getByText('Fridays')).toBeInTheDocument();
    expect(within(last).getByText('Prayer')).toBeInTheDocument();
    expect(within(last).getByText('Dinner')).toBeInTheDocument();

    const copyButtons = within(last).getAllByRole('button', { name: `Start a ${termLabel(nowTerm)} section from this` });
    expect(copyButtons).toHaveLength(2);
    fireEvent.click(copyButtons[0]);
    await waitFor(() =>
      expect(saveReviewSection).toHaveBeenCalledWith(
        {},
        nowKey,
        'campus',
        { notes: `## Mondays (copied from ${termLabel(lastTerm)})\n\n- Prayer`, pins: [] },
        expect.objectContaining({ uid: 'u-tony' }),
      ),
    );
  });

  it("shows a teammate's live sub-section as it is added, and saves the section's merged notes", async () => {
    const live = new Y.Doc();
    seedLiveItems(live, '## Lunch\n\nPatio');
    liveDocs.set('~section~coordination', live);
    try {
      sectionStore[nowKey] = { coordination: notesOf('## Lunch\n\nPatio') };
      renderPage();
      await screen.findByRole('heading', { name: 'This semester in numbers' });
      openSection('Coordination');
      const section = screen.getByTestId('semester-section-coordination');
      expect(within(section).getByText('Lunch')).toBeInTheDocument();
      act(() => writeLiveItems(live, [...readLiveItems(live), { id: 'x1', title: 'Club Rush', body: 'Split the list' }]));
      expect(await within(section).findByText('Split the list')).toBeInTheDocument();
      await waitFor(
        () =>
          expect(saveReviewSectionNotes).toHaveBeenLastCalledWith(
            {},
            nowKey,
            'coordination',
            '## Lunch\n\nPatio\n\n## Club Rush\n\nSplit the list',
            expect.objectContaining({ uid: 'u-tony' }),
          ),
        { timeout: 3000 },
      );
      // The live save leaves the pins to the pin buttons.
      expect(saveReviewSection).not.toHaveBeenCalled();
    } finally {
      liveDocs.clear();
    }
  });

  it('adds a sub-section, with a default title when left blank', async () => {
    sectionStore[nowKey] = { coordination: notesOf('## Lunch\n\nPatio') };
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });
    openSection('Coordination');

    fireEvent.click(screen.getByRole('button', { name: 'Add section' }));
    const title = screen.getByLabelText('Section title');
    expect(title).toHaveFocus();
    fireEvent.change(title, { target: { value: 'Club Rush' } });
    fireEvent.blur(title);
    const body = screen.getByTestId('semester-notes-editor-coordination');
    fireEvent.change(body, { target: { value: 'Split the list' } });
    fireEvent.blur(body);
    await waitFor(() =>
      expect(saveReviewSection).toHaveBeenLastCalledWith(
        {},
        nowKey,
        'coordination',
        { notes: '## Lunch\n\nPatio\n\n## Club Rush\n\nSplit the list', pins: [] },
        expect.objectContaining({ uid: 'u-tony' }),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('heading', { name: 'Club Rush' })).toBeInTheDocument();

    // The dashed button at the bottom adds one too; a blank title gets a default.
    fireEvent.click(screen.getByRole('button', { name: '+ Add a section' }));
    const more = screen.getByTestId('semester-notes-editor-coordination');
    fireEvent.change(more, { target: { value: 'More' } });
    fireEvent.blur(more);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() =>
      expect(saveReviewSection).toHaveBeenLastCalledWith(
        {},
        nowKey,
        'coordination',
        { notes: '## Lunch\n\nPatio\n\n## Club Rush\n\nSplit the list\n\n## Untitled section\n\nMore', pins: [] },
        expect.objectContaining({ uid: 'u-tony' }),
      ),
    );
  });

  it('edits a sub-section\'s title, and deletes one with undo', async () => {
    sectionStore[nowKey] = { coordination: notesOf('## Lunch\n\nPatio\n\n## Gospel\n\nTwo new') };
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });
    openSection('Coordination');

    fireEvent.click(screen.getByRole('button', { name: 'Edit Lunch' }));
    fireEvent.change(screen.getByLabelText('Section title'), { target: { value: 'Lunch fellowship' } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() =>
      expect(saveReviewSection).toHaveBeenLastCalledWith(
        {},
        nowKey,
        'coordination',
        { notes: '## Lunch fellowship\n\nPatio\n\n## Gospel\n\nTwo new', pins: [] },
        expect.objectContaining({ uid: 'u-tony' }),
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete Lunch fellowship' }));
    await waitFor(() =>
      expect(saveReviewSection).toHaveBeenLastCalledWith(
        {},
        nowKey,
        'coordination',
        { notes: '## Gospel\n\nTwo new', pins: [] },
        expect.objectContaining({ uid: 'u-tony' }),
      ),
    );
    const pane = screen.getByTestId('semester-section-coordination');
    const status = within(pane).getByRole('status');
    expect(status).toHaveTextContent('Deleted “Lunch fellowship”.');
    expect(screen.queryByRole('heading', { name: 'Lunch fellowship' })).toBeNull();

    fireEvent.click(within(status).getByRole('button', { name: 'Undo' }));
    await waitFor(() =>
      expect(saveReviewSection).toHaveBeenLastCalledWith(
        {},
        nowKey,
        'coordination',
        { notes: '## Lunch fellowship\n\nPatio\n\n## Gospel\n\nTwo new', pins: [] },
        expect.objectContaining({ uid: 'u-tony' }),
      ),
    );
    expect(within(pane).queryByRole('status')).toBeNull();
  });

  it('presents one section at a time from Present, opening on the section the page is on (#2138)', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Campus');
    fireEvent.click(screen.getByRole('button', { name: 'Present' }));

    const present = screen.getByTestId('semester-present');
    // The section the page had open, at the meeting's type size.
    expect(within(present).getByRole('heading', { name: 'Campus' })).toBeInTheDocument();
    expect(within(present).getByTestId('semester-section-campus')).toBeInTheDocument();
    // Every section in the stepper, with the written ones marked.
    const stepper = within(present).getByRole('navigation', { name: 'Go to a section' });
    expect(
      within(stepper)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual([
      'Numbers Written',
      'Students Nothing written yet',
      'YP Written',
      'Not on the list Written',
      'Coordination Written',
      'Campus Written',
      'Trainees Nothing written yet',
      'Church life Nothing written yet',
      'Community saints Nothing written yet',
      'Miscellaneous Nothing written yet',
      'Report Nothing written yet',
    ]);
    expect(within(stepper).getByRole('button', { name: /^Campus/ })).toHaveAttribute('aria-current', 'page');
    expect(within(present).getByTestId('semester-present-progress')).toHaveTextContent('Section 6 of 11');
  });

  it('steps sections with the footer and the arrow keys (#2138)', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    fireEvent.click(screen.getByRole('button', { name: 'Present' }));
    const present = () => screen.getByTestId('semester-present');

    // The footer moves forward and back.
    fireEvent.click(within(present()).getByRole('button', { name: 'Next' }));
    expect(within(present()).getByRole('heading', { name: 'Students' })).toBeInTheDocument();
    fireEvent.click(within(present()).getByRole('button', { name: 'Previous' }));
    expect(within(present()).getByRole('heading', { name: 'This semester in numbers' })).toBeInTheDocument();

    // The left and right arrow keys step too.
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(within(present()).getByRole('heading', { name: 'Students' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(within(present()).getByRole('heading', { name: 'This semester in numbers' })).toBeInTheDocument();

    // The meeting has no notes box to type in (#2176), so the arrows always
    // step rather than a caret keeping them.
    fireEvent.click(within(present()).getByRole('button', { name: 'Next' }));
    const students = within(present()).getByTestId('semester-section-students');
    expect(within(students).queryByRole('textbox')).toBeNull();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(within(present()).getByRole('heading', { name: 'YP' })).toBeInTheDocument();
  });

  it('Esc and Exit return the page to the section Present opened on (#2138)', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Campus');
    fireEvent.click(screen.getByRole('button', { name: 'Present' }));
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByTestId('semester-present')).toBeInTheDocument();
    expect(document.body).toHaveClass('semester-present-open');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('semester-present')).toBeNull();
    expect(document.body).not.toHaveClass('semester-present-open');
    // Back on Campus, not on the section the meeting ended on.
    expect(within(rail()).getByRole('button', { name: /^Campus/ })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('semester-pane-campus')).not.toHaveAttribute('hidden');

    // Exit does the same from the footer.
    openSection('Miscellaneous');
    fireEvent.click(screen.getByRole('button', { name: 'Present' }));
    fireEvent.click(within(screen.getByTestId('semester-present')).getByRole('button', { name: 'Exit' }));
    expect(screen.queryByTestId('semester-present')).toBeNull();
    expect(within(rail()).getByRole('button', { name: /^Miscellaneous/ })).toHaveAttribute('aria-current', 'page');
  });

  it('folds last term\'s notes in the meeting (#2138)', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Miscellaneous');
    // Design A shows last term's notes open beside the facts.
    expect(screen.getByTestId('semester-last-misc')).toHaveTextContent('Spring trip and newsletter');

    fireEvent.click(screen.getByRole('button', { name: 'Present' }));
    const last = within(screen.getByTestId('semester-present')).getByTestId('semester-last-misc');
    expect(last).toHaveTextContent('Spring trip and newsletter');
    expect(last).toBeInstanceOf(HTMLDetailsElement);
    expect(last).not.toHaveAttribute('open');
    // The meeting reads; it does not start this term from last term's notes.
    expect(within(last).queryByRole('button', { name: /^Start a/ })).toBeNull();
    expect(within(last).queryByRole('button', { name: 'Copy all' })).toBeNull();
  });

  it('meeting mode is read-only: the notes render as Markdown, with no editor or pin actions (#2176)', async () => {
    reviewDataset = insightDataset('down');
    sectionStore[nowKey] = { campus: { notes: '**Singing** grew', pins: ['trend:campus:Bible Study'] } };
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Campus');
    expect(screen.getByTestId('semester-editor-campus')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Present' }));
    const present = screen.getByTestId('semester-present');

    // The note is rendered, not edited: the Markdown is live text on the wall.
    expect(within(present).queryByTestId('semester-editor-campus')).toBeNull();
    const notes = within(present).getByTestId('semester-notes-campus');
    expect(notes).toHaveTextContent('Singing grew');
    expect(within(notes).getByText('Singing').tagName).toBe('STRONG');
    // The pinned chip still reads, but cannot be unpinned mid-meeting.
    expect(within(present).getByTestId('semester-pins-campus')).toHaveTextContent('Bible Study attendance fell');
    expect(within(present).queryByRole('button', { name: /^Unpin/ })).toBeNull();

    // Neither can an insight be pinned, on the section's cards or the top ones.
    expect(within(present).queryByRole('button', { name: /^Pin to notes/ })).toBeNull();
  });

  it('meeting mode shows a student\'s notes as text, with no boxes to type in or list changes (#2176)', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Students');
    const students = screen.getByTestId('semester-section-students');
    expect(within(students).getAllByPlaceholderText("How last semester's burden went").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Present' }));
    const present = screen.getByTestId('semester-present');
    const cards = within(present).getByTestId('semester-section-students');

    // What the team wrote reads on the wall; nothing there takes a keystroke.
    expect(within(cards).queryByPlaceholderText("How last semester's burden went")).toBeNull();
    expect(within(cards).getByText('Read John')).toBeInTheDocument();
    // Adding, moving and removing people are page edits, not meeting actions.
    expect(within(cards).queryByRole('button', { name: 'Add student' })).toBeNull();
    expect(within(cards).queryByRole('button', { name: 'Take off the list' })).toBeNull();
  });

  it('meeting mode cannot tick a Coordination to-do done (#2176)', async () => {
    openTodos = [{ id: 't1', title: 'Book the room', dueDate: null, createdById: 'u-tony' }];
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Coordination');
    expect(
      within(screen.getByTestId('semester-section-coordination')).getByRole('button', { name: 'Mark done: Book the room' }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Present' }));
    const present = screen.getByTestId('semester-present');
    expect(within(present).getByText('Book the room')).toBeInTheDocument();
    expect(within(present).queryByRole('button', { name: 'Mark done: Book the room' })).toBeNull();
  });
});

describe('meeting notes', () => {
  const seed = (...meetings: SeedMeeting[]) => {
    meetingStore[nowKey] = meetings;
  };
  const review = { id: 'm-review', title: 'Team Review Dec 8, 2026 Tue AM', date: '2026-12-08', notes: '**Keep** Tuesdays', sourceUrl: 'https://docs.google.com/document/d/abc' };
  const kickoff = { id: 'm-kickoff', title: 'Kickoff', date: '2026-09-02', notes: '', sourceUrl: '' };

  beforeEach(() => {
    for (const key of Object.keys(sectionStore)) delete sectionStore[key];
    for (const key of Object.keys(meetingStore)) delete meetingStore[key];
    createReviewMeeting.mockClear();
    saveReviewMeeting.mockClear();
    deleteReviewMeeting.mockClear();
    freezeReviewToBoard.mockClear();
  });
  afterEach(() => {
    for (const key of Object.keys(meetingStore)) delete meetingStore[key];
  });

  it('publishes presence only from the meeting pane on screen (#2278)', async () => {
    seed(review, kickoff);
    liveDocCalls.length = 0;
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });
    const active = (suffix: string) =>
      [...liveDocCalls].reverse().find((call) => call.docId?.endsWith(suffix))?.active;
    expect(active('~meeting~m-review')).toBe(false);
    expect(active('~meeting~m-kickoff')).toBe(false);
    fireEvent.click(within(rail()).getByRole('button', { name: /^Team Review Dec 8/ }));
    expect(active('~meeting~m-review')).toBe(true);
    expect(active('~meeting~m-kickoff')).toBe(false);
  });

  it('lists the term\'s meetings in a third rail group, oldest first, each with its short date, then the add button', async () => {
    seed(review, kickoff);
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    const buttons = within(rail()).getAllByRole('button').map((button) => button.textContent);
    expect(buttons.slice(-3)).toEqual([
      'Kickoff · Sep 2 Nothing written yet',
      'Team Review Dec 8, 2026 Tue AM · Dec 8 Written',
      'Add meeting notes',
    ]);
    expect(within(rail()).getByText('Meeting notes')).toBeInTheDocument();
    // They are not sections of the review, so the count keeps its eleven.
    expect(screen.getByTestId('semester-written-count')).toHaveTextContent('5 of 11 sections written');
  });

  it('opens a meeting\'s pane with its title, date, source link and notes, and saves notes like a section does', async () => {
    seed(review, kickoff);
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    fireEvent.click(within(rail()).getByRole('button', { name: /^Team Review Dec 8/ }));
    const pane = screen.getByTestId('semester-pane-meeting:m-review');
    expect(pane).not.toHaveAttribute('hidden');
    expect(within(pane).getByRole('heading', { name: 'Team Review Dec 8, 2026 Tue AM' })).toBeInTheDocument();
    expect(within(pane).getByLabelText('Date')).toHaveValue('2026-12-08');
    expect(within(pane).getByLabelText('Source')).toHaveValue('https://docs.google.com/document/d/abc');
    expect(within(pane).getByRole('link', { name: 'Open source' })).toHaveAttribute('href', 'https://docs.google.com/document/d/abc');

    const editor = within(pane).getByTestId('semester-meeting-editor-m-review');
    fireEvent.change(editor, { target: { value: 'Decided: keep Tuesdays' } });
    fireEvent.blur(editor);
    await waitFor(() => expect(saveReviewMeeting).toHaveBeenCalledTimes(1));
    const [, termKey, meetingId, patch, by] = saveReviewMeeting.mock.calls[0];
    expect([termKey, meetingId, patch, by]).toEqual([nowKey, 'm-review', { notes: 'Decided: keep Tuesdays' }, { uid: 'u-tony', name: 'Tony' }]);
  });

  it('saves a changed title, date and source link on their own', async () => {
    seed(review);
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });
    fireEvent.click(within(rail()).getByRole('button', { name: /^Team Review Dec 8/ }));
    const pane = screen.getByTestId('semester-pane-meeting:m-review');

    fireEvent.change(within(pane).getByLabelText('Title'), { target: { value: ' Team Review, Dec 8 ' } });
    fireEvent.blur(within(pane).getByLabelText('Title'));
    await waitFor(() => expect(saveReviewMeeting).toHaveBeenCalledTimes(1));
    expect(saveReviewMeeting.mock.calls[0][3]).toEqual({ title: 'Team Review, Dec 8' });

    fireEvent.change(within(pane).getByLabelText('Date'), { target: { value: '2026-12-09' } });
    await waitFor(() => expect(saveReviewMeeting).toHaveBeenCalledTimes(2));
    expect(saveReviewMeeting.mock.calls[1][3]).toEqual({ date: '2026-12-09' });

    fireEvent.change(within(pane).getByLabelText('Source'), { target: { value: '' } });
    fireEvent.blur(within(pane).getByLabelText('Source'));
    await waitFor(() => expect(saveReviewMeeting).toHaveBeenCalledTimes(3));
    expect(saveReviewMeeting.mock.calls[2][3]).toEqual({ sourceUrl: '' });

    // An empty title is not a save: the saved one stays.
    const title = within(screen.getByTestId('semester-pane-meeting:m-review')).getByLabelText('Title');
    fireEvent.change(title, { target: { value: '   ' } });
    fireEvent.blur(title);
    expect(saveReviewMeeting).toHaveBeenCalledTimes(3);
  });

  it('adds a meeting from the rail with a title and a date that starts on today, and opens it', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    fireEvent.click(within(rail()).getByRole('button', { name: 'Add meeting notes' }));
    const title = within(rail()).getByLabelText('Title');
    const date = within(rail()).getByLabelText('Date');
    expect(date).toHaveValue(todayISO());
    // A meeting needs a name.
    expect(within(rail()).getByRole('button', { name: 'Add' })).toBeDisabled();
    fireEvent.change(title, { target: { value: 'Team Review Dec 8, 2026 Tue AM' } });
    fireEvent.change(date, { target: { value: '2026-12-08' } });
    fireEvent.click(within(rail()).getByRole('button', { name: 'Add' }));

    await waitFor(() => expect(createReviewMeeting).toHaveBeenCalledTimes(1));
    const [, termKey, fields, by] = createReviewMeeting.mock.calls[0];
    expect([termKey, fields, by]).toEqual([nowKey, { title: 'Team Review Dec 8, 2026 Tue AM', date: '2026-12-08' }, { uid: 'u-tony', name: 'Tony' }]);
    // It is open, and the form is gone.
    const pane = await screen.findByTestId('semester-pane-meeting:m1');
    expect(pane).not.toHaveAttribute('hidden');
    expect(within(pane).getByRole('heading', { name: 'Team Review Dec 8, 2026 Tue AM' })).toBeInTheDocument();
    expect(within(rail()).queryByLabelText('Title')).toBeNull();
    expect(within(rail()).getByRole('button', { name: 'Add meeting notes' })).toBeInTheDocument();
  });

  it('cancels adding a meeting without writing', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });
    fireEvent.click(within(rail()).getByRole('button', { name: 'Add meeting notes' }));
    fireEvent.change(within(rail()).getByLabelText('Title'), { target: { value: 'Oops' } });
    fireEvent.click(within(rail()).getByRole('button', { name: 'Cancel' }));
    expect(createReviewMeeting).not.toHaveBeenCalled();
    expect(within(rail()).queryByLabelText('Title')).toBeNull();
  });

  it('deletes a meeting only after the confirm, and lands back on the numbers', async () => {
    seed(review);
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });
    fireEvent.click(within(rail()).getByRole('button', { name: /^Team Review Dec 8/ }));
    const pane = screen.getByTestId('semester-pane-meeting:m-review');

    fireEvent.click(within(pane).getByRole('button', { name: 'Delete meeting notes' }));
    fireEvent.click(within(pane).getByRole('button', { name: 'Cancel' }));
    expect(deleteReviewMeeting).not.toHaveBeenCalled();

    fireEvent.click(within(pane).getByRole('button', { name: 'Delete meeting notes' }));
    fireEvent.click(within(pane).getByRole('button', { name: 'Delete it' }));
    await waitFor(() => expect(deleteReviewMeeting).toHaveBeenCalledTimes(1));
    expect(deleteReviewMeeting.mock.calls[0].slice(1)).toEqual([nowKey, 'm-review']);
    expect(await screen.findByRole('heading', { name: 'This semester in numbers' })).toBeInTheDocument();
    expect(screen.queryByTestId('semester-pane-meeting:m-review')).toBeNull();
    expect(within(rail()).queryByRole('button', { name: /^Team Review/ })).toBeNull();
  });

  it('steps through the meetings with Next after the last section, and keeps them after the team sections', async () => {
    seed(review, kickoff);
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Report');
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByTestId('semester-pane-meeting:m-kickoff')).not.toHaveAttribute('hidden');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByTestId('semester-pane-meeting:m-review')).not.toHaveAttribute('hidden');
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

    // Every meeting pane is in the document, after the team sections.
    const order = screen.getAllByTestId(/^semester-pane-/).map((pane) => pane.getAttribute('data-testid'));
    expect(order.slice(-3)).toEqual(['semester-pane-report', 'semester-pane-meeting:m-kickoff', 'semester-pane-meeting:m-review']);
  });

  it('presents the meetings after the team sections, read only', async () => {
    seed(review);
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Report');
    fireEvent.click(screen.getByRole('button', { name: 'Present' }));
    const present = screen.getByTestId('semester-present');
    fireEvent.click(within(present).getByRole('button', { name: 'Next' }));

    expect(within(present).getByRole('heading', { name: 'Team Review Dec 8, 2026 Tue AM' })).toBeInTheDocument();
    expect(within(present).getByTestId('semester-present-progress')).toHaveTextContent('Section 12 of 12');
    // The notes are text on the wall, not a box; nothing to change or delete.
    expect(within(present).queryByTestId('semester-meeting-editor-m-review')).toBeNull();
    expect(within(within(present).getByTestId('semester-meeting-notes-m-review')).getByText('Keep').tagName).toBe('STRONG');
    expect(within(present).queryByRole('button', { name: 'Delete meeting notes' })).toBeNull();
    expect(within(present).queryByLabelText('Title')).toBeNull();
    expect(within(present).getByRole('link', { name: /Source/ })).toHaveAttribute('href', 'https://docs.google.com/document/d/abc');
  });

  it('leaves the meetings out of the frozen Board page', async () => {
    seed(review);
    renderPage();
    await screen.findByText('Sam Rivera');
    fireEvent.click(screen.getByRole('button', { name: /Freeze to Board/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Freeze it' }));
    await waitFor(() => expect(freezeReviewToBoard).toHaveBeenCalledTimes(1));
    const [, page] = freezeReviewToBoard.mock.calls[0];
    expect(page.md).not.toContain('Team Review Dec 8');
    expect(page.md).not.toContain('Keep');
  });
});

describe('insight cards and live chips (#2140)', () => {
  const TREND_ID = 'trend:campus:Bible Study';
  const trendSentence = 'Bible Study attendance fell from 8 to 2 after midterms.';

  beforeEach(() => {
    for (const key of Object.keys(sectionStore)) delete sectionStore[key];
    reviewDataset = insightDataset('down');
    saveReviewSection.mockClear();
    freezeReviewToBoard.mockClear();
  });
  afterEach(() => {
    reviewDataset = baseDataset;
  });

  // The cards live in the top block and again in their section, so every
  // lookup is scoped to the block it is about.
  const topCard = (id: string) =>
    within(screen.getByTestId('semester-top-insights')).getByTestId(`semester-insight-${id}`);
  const campusCard = (id: string) =>
    within(screen.getByTestId('semester-insights-campus')).getByTestId(`semester-insight-${id}`);

  it('leads the page with the strongest insight from each section (#2140, #2184)', async () => {
    renderPage();
    const top = await screen.findByTestId('semester-top-insights');

    // Strongest first by the normalised score (#2171): the quiet regulars,
    // then the trend. The funnel is Campus too, so the lead keeps one a
    // section rather than saying Campus twice (#2184).
    const cards = within(top).getAllByTestId(/^semester-insight-/);
    expect(cards.map((card) => card.getAttribute('data-testid'))).toEqual([
      'semester-insight-quiet:students',
      `semester-insight-${TREND_ID}`,
    ]);
    // Each card names its kind, says the sentence and the comparison line.
    expect(within(top).getByText('In-term trend')).toBeInTheDocument();
    expect(within(top).getByText(trendSentence)).toBeInTheDocument();
    expect(within(top).getByText('Before midterms against after')).toBeInTheDocument();
    // The students' quiet insight has no section notes of its own yet (#2146),
    // so it offers no pin.
    expect(within(topCard('quiet:students')).queryByRole('button', { name: /^Pin to notes/ })).toBeNull();
    expect(within(topCard(TREND_ID)).getByRole('button', { name: /^Pin to notes/ })).toBeInTheDocument();
  });

  it('shows a section\'s top insights as cards, and opens the meetings behind them (#2140)', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });
    openSection('Campus');

    const cards = within(screen.getByTestId('semester-insights-campus')).getAllByTestId(/^semester-insight-/);
    expect(cards.map((card) => card.getAttribute('data-testid'))).toEqual([
      `semester-insight-${TREND_ID}`,
      'semester-insight-dropOff:campus',
    ]);
    expect(within(cards[1]).getByText('Of 6 who had a second contact, 2 came to a meeting.')).toBeInTheDocument();

    fireEvent.click(within(campusCard(TREND_ID)).getByRole('button', { name: 'See the meetings' }));
    const detail = await screen.findByTestId('semester-detail');
    // The gathering days behind the trend, with the people who were there.
    // Sam was at both thin evenings, so his name is on more than one day.
    expect(within(detail).getAllByText('Sam Rivera').length).toBeGreaterThan(0);
    expect(within(detail).getAllByText('Ola Penn').length).toBeGreaterThan(0);
  });

  it('pins an insight into the section\'s notes as a live chip, and unpins it (#2140)', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });
    openSection('Campus');

    fireEvent.click(within(campusCard(TREND_ID)).getByRole('button', { name: /^Pin to notes/ }));
    await waitFor(() => expect(saveReviewSection).toHaveBeenCalledTimes(1));
    // A pin is an id on the section doc, not text, so the chip can stay live.
    expect(saveReviewSection.mock.calls[0]).toEqual([
      {},
      expect.any(String),
      'campus',
      { notes: 'Singing grew', pins: [TREND_ID] },
      expect.objectContaining({ uid: 'u-tony' }),
    ]);

    // The chip reads live: the sentence as the data says it now, not the id.
    const chips = await screen.findByTestId('semester-pins-campus');
    expect(chips).toHaveTextContent(trendSentence);

    // The same control unpins, and the chip goes with it.
    fireEvent.click(within(campusCard(TREND_ID)).getByRole('button', { name: /^Unpin/ }));
    await waitFor(() => expect(saveReviewSection).toHaveBeenCalledTimes(2));
    expect(saveReviewSection.mock.calls[1][3]).toEqual({ notes: 'Singing grew', pins: [] });
  });

  it('a pinned chip keeps reading the current data, so a changed term changes it (#2140)', async () => {
    sectionStore[nowKey] = { campus: { notes: '', pins: [TREND_ID] } };
    reviewDataset = insightDataset('up');
    renderPage();
    openSection('Campus');

    // The same pinned id, saved when the trend fell, now reads the way the
    // term's data reads — until the review is frozen.
    const chips = await screen.findByTestId('semester-pins-campus');
    expect(chips).toHaveTextContent('Bible Study attendance rose from 2 to 8 after midterms.');
    expect(chips).not.toHaveTextContent(trendSentence);
  });

  it('freezes the pinned chips as plain sentences on the Board page (#2140)', async () => {
    sectionStore[nowKey] = { campus: { notes: 'Singing grew', pins: [TREND_ID] } };
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    fireEvent.click(screen.getByRole('button', { name: /Freeze to Board/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Freeze it' }));
    await waitFor(() => expect(freezeReviewToBoard).toHaveBeenCalledTimes(1));
    const [, page] = freezeReviewToBoard.mock.calls[0];
    expect(page.md).toContain('- Bible Study attendance fell from 8 to 2 after midterms.');
  });
});

/**
 * #2177: the pins are a strip above the notes (decided, not inline), so the
 * strip itself has to say what it is: the order the team pinned in, a long
 * sentence readable in full, and where a pin from the numbers pane landed.
 */
describe('pinned chips: order, full text, and where they landed (#2177)', () => {
  const TREND_ID = 'trend:campus:Bible Study';
  const trendSentence = 'Bible Study attendance fell from 8 to 2 after midterms.';
  const FUNNEL_ID = 'dropOff:campus';
  const funnelSentence = 'Of 6 who had a second contact, 2 came to a meeting.';

  beforeEach(() => {
    for (const key of Object.keys(sectionStore)) delete sectionStore[key];
    reviewDataset = insightDataset('down');
    saveReviewSection.mockClear();
  });
  afterEach(() => {
    reviewDataset = baseDataset;
  });

  const topCard = (id: string) =>
    within(screen.getByTestId('semester-top-insights')).getByTestId(`semester-insight-${id}`);

  it('reads the chips in the order they were pinned, numbered, with the whole sentence on hover', async () => {
    // Stored out of the cards' ranking order on purpose: the funnel was pinned
    // first, the trend second, so the strip must follow the pins, not the rank.
    sectionStore[nowKey] = { campus: { notes: 'Singing grew', pins: [FUNNEL_ID, TREND_ID] } };
    renderPage();
    openSection('Campus');

    const chips = await screen.findByTestId('semester-pins-campus');
    const items = within(chips).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toMatch(/^\s*1/);
    expect(items[0]).toHaveTextContent(funnelSentence);
    expect(items[1].textContent).toMatch(/^\s*2/);
    expect(items[1]).toHaveTextContent(trendSentence);
    // A long sentence reads in full from the chip's title, not just the clip.
    expect(items[0]).toHaveAttribute('title', funnelSentence);
    expect(items[1]).toHaveAttribute('title', trendSentence);
  });

  it('says which section a top insight was pinned to, and opens it', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    fireEvent.click(within(topCard(TREND_ID)).getByRole('button', { name: /^Pin to notes/ }));
    const note = await screen.findByTestId('semester-pin-feedback');
    const link = within(note).getByRole('button', { name: 'Pinned to Campus notes' });
    expect(saveReviewSection).toHaveBeenCalledTimes(1);

    fireEvent.click(link);
    expect(screen.getByRole('heading', { name: 'Campus' })).toBeInTheDocument();
  });

  it('drops the note once the pin is gone', async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    fireEvent.click(within(topCard(TREND_ID)).getByRole('button', { name: /^Pin to notes/ }));
    await screen.findByTestId('semester-pin-feedback');

    fireEvent.click(within(topCard(TREND_ID)).getByRole('button', { name: /^Unpin/ }));
    await waitFor(() => expect(screen.queryByTestId('semester-pin-feedback')).toBeNull());
  });
});

/**
 * #2169: a pin whose insight is gone (its fact fell below a threshold) still
 * holds one of the twelve pin slots, so the strip shows it as a stale chip the
 * team can unpin, instead of hiding it.
 */
describe('a pin whose insight no longer applies (#2169)', () => {
  beforeEach(() => {
    for (const key of Object.keys(sectionStore)) delete sectionStore[key];
    reviewDataset = insightDataset('down');
    saveReviewSection.mockClear();
  });
  afterEach(() => {
    reviewDataset = baseDataset;
  });

  it('shows a muted chip that unpins it by id', async () => {
    sectionStore[nowKey] = { campus: { notes: 'Singing grew', pins: ['gone:id'] } };
    renderPage();
    openSection('Campus');

    const chips = await screen.findByTestId('semester-pins-campus');
    expect(chips).toHaveTextContent('A pinned insight no longer applies');
    fireEvent.click(within(chips).getByRole('button', { name: 'Unpin: A pinned insight no longer applies' }));

    await waitFor(() => expect(saveReviewSection).toHaveBeenCalledTimes(1));
    expect(saveReviewSection.mock.calls[0][2]).toBe('campus');
    expect(saveReviewSection.mock.calls[0][3]).toEqual({ notes: 'Singing grew', pins: [] });
  });
});

/**
 * #2183: the pins strip named a pin by looking it up in the section's cards,
 * which are capped at three. A pin saved while it led its section has to keep
 * reading there once the term's numbers push it to fourth — otherwise the team
 * can neither see nor unpin what the frozen page still shows.
 *
 * Four campus Rhythms move by different amounts, so the section holds four
 * trend insights and only its three strongest become cards; the slowest one is
 * the pin that slipped.
 */
function fourTrendDataset() {
  const students = ['s1', 's2', 's3', 's5', 's6', 's7'];
  const early = [at(30), at(37)];
  const midIndex = Math.floor(
    (Date.parse(`${baseWindow.end}T00:00:00Z`) - Date.parse(`${baseWindow.start}T00:00:00Z`)) / 2 / 86400000,
  );
  const late = [at(midIndex + 15), at(midIndex + 22)];
  // Eight at each early meeting; the late ones thin out by a different amount,
  // so the four trends rank in a known order.
  const full = [...students, 'e1', 'e2'];
  const rhythms = [
    { id: 'r-table', name: 'Gospel Table', late: ['s1', 's3'] },
    { id: 'r-night', name: 'Gospel Night', late: ['s1', 's2', 's3', 's5'] },
    { id: 'r-walk', name: 'Gospel Walk', late: ['s1', 's2', 's3', 's5', 's6'] },
    { id: 'r-study', name: 'Gospel Study', late: ['s1', 's2', 's3', 's5', 's6', 's7', 'e1'] },
  ];
  const nameOf: Record<string, string> = {
    s1: 'Sam Rivera',
    s2: 'Tia Moss',
    s3: 'Ola Penn',
    s5: 'Rae Knox',
    s6: 'Ivy Lane',
    s7: 'Jon Pace',
  };
  return {
    contacts: [
      ...students.map((id) => ({ id, name: nameOf[id], stage: 'Regular', tags: [baseTag], isStudent: true, metVia: 'Outreach' })),
      { id: 'p4', name: 'Uma Reyes', stage: '', tags: [], isStudent: false },
    ],
    interactions: students.flatMap((id, n) =>
      early.map((day, k) => ({ id: `r-${id}-${k}`, contactId: id, dateTime: `${day}T10:00:0${n}`, type: 'meeting', userId: 'u-kevin' })),
    ),
    gatherings: rhythms.flatMap((rhythm) => [
      { id: `${rhythm.id}-1`, name: rhythm.name, date: early[0], rhythmId: rhythm.id, attendance: { present: full, absent: [] } },
      { id: `${rhythm.id}-2`, name: rhythm.name, date: early[1], rhythmId: rhythm.id, attendance: { present: full, absent: [] } },
      { id: `${rhythm.id}-3`, name: rhythm.name, date: late[0], rhythmId: rhythm.id, attendance: { present: rhythm.late, absent: [] } },
      { id: `${rhythm.id}-4`, name: rhythm.name, date: late[1], rhythmId: rhythm.id, attendance: { present: rhythm.late, absent: [] } },
    ]),
    rhythms: rhythms.map((rhythm) => ({
      id: rhythm.id,
      name: rhythm.name,
      cadence: { type: 'weekly', days: [2] },
      location: 'Library',
      roster: [],
    })),
    stages: [{ id: 'st', label: 'Regular', color: 'bg-board-slate', order: 0 }],
  };
}

describe('a pin that slips out of its section\'s top three (#2183)', () => {
  const SLIPPED_ID = 'trend:campus:Gospel Study';
  const SLIPPED = 'Gospel Study attendance fell from 8 to 7 after midterms.';

  beforeEach(() => {
    for (const key of Object.keys(sectionStore)) delete sectionStore[key];
    reviewDataset = fourTrendDataset();
    saveReviewSection.mockClear();
  });
  afterEach(() => {
    reviewDataset = baseDataset;
  });

  it('keeps its chip, with an Unpin, above the notes', async () => {
    sectionStore[nowKey] = { campus: { notes: 'Singing grew', pins: [SLIPPED_ID] } };
    renderPage();
    openSection('Campus');

    // The cards stay the section's three strongest; the pin has slipped to
    // fourth, so it is no longer one of them.
    const cards = await screen.findByTestId('semester-insights-campus');
    expect(within(cards).queryByTestId(`semester-insight-${SLIPPED_ID}`)).toBeNull();
    expect(within(cards).getAllByTestId(/^semester-insight-/)).toHaveLength(3);

    // The chip still reads the pin, so the team can see and unpin it.
    const chips = await screen.findByTestId('semester-pins-campus');
    expect(chips).toHaveTextContent(SLIPPED);
    fireEvent.click(within(chips).getByRole('button', { name: `Unpin: ${SLIPPED}` }));
    await waitFor(() => expect(saveReviewSection).toHaveBeenCalledTimes(1));
    expect(saveReviewSection.mock.calls[0][3]).toEqual({ notes: 'Singing grew', pins: [] });
  });
});

/**
 * #2144: each Club Rush day's table, in the Campus facts. The seed enters the
 * sign-ups on the day (the creation day is the link) and tags them Club Rush;
 * one entered the next day still belongs to that table (#2170).
 */
describe('Club Rush report (#2144)', () => {
  const RUSH_DAY = at(12);
  const NEXT_DAY = at(13);

  beforeEach(() => {
    for (const key of Object.keys(sectionStore)) delete sectionStore[key];
    reviewDataset = {
      ...baseDataset,
      contacts: [
        ...baseDataset.contacts,
        {
          id: 'r1',
          name: 'Nora Vale',
          stage: 'Lead',
          tags: ['Club Rush', baseTag],
          isStudent: true,
          createdAt: `${RUSH_DAY}T16:00:00`,
          createdByName: 'Kevin',
        },
        {
          id: 'r2',
          name: 'Omar Pike',
          stage: 'Lead',
          tags: ['Club Rush'],
          isStudent: true,
          createdAt: `${RUSH_DAY}T17:00:00`,
          createdBy: 'u-kevin',
        },
        { id: 'r3', name: 'Pia Lane', stage: 'Lead', tags: ['Club Rush'], isStudent: true, createdAt: `${NEXT_DAY}T09:00:00` },
      ],
      interactions: [
        ...baseDataset.interactions,
        { id: 'ri1', contactId: 'r1', dateTime: `${NEXT_DAY}T10:00:00`, type: 'call', userId: 'u-kevin' },
      ],
      gatherings: [
        ...baseDataset.gatherings,
        // The one-off table itself, with no attendance taken.
        { id: 'rush', name: 'Club Rush', date: RUSH_DAY, attendance: { present: [], absent: [] } },
        // Nora came to the study the next day.
        { id: 'g-came', name: 'Bible Study', date: NEXT_DAY, rhythmId: 'r-bs', attendance: { present: ['r1'], absent: [] } },
      ],
    } as ReviewDataset;
  });
  afterEach(() => {
    reviewDataset = baseDataset;
  });

  it("shows the day's sign-ups, who was reached again, who came, and the table", async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Campus');
    const facts = screen.getByTestId('semester-facts-campus');
    const block = await screen.findByTestId('semester-club-rush');
    expect(block).toHaveTextContent('3signed up');
    expect(block).toHaveTextContent('1contacted again');
    expect(block).toHaveTextContent('1came to an event');
    expect(block).toHaveTextContent('table: Kevin');
    // The one-off that hosted the table is not a regular campus event.
    expect(within(facts).queryByText(/^Club Rush: held/)).toBeNull();
    // The calendar's own Club Rush day, with no sign-ups yet, is still a day.
    expect(within(block).getAllByRole('listitem')).toHaveLength(2);
  });
});

/**
 * #2147: the Church life facts — each small group's Fridays and each listed
 * student's share of them, who is in no group, and who joined the church life
 * this term. A service is a note, not a row of numbers.
 */
describe('Church life small groups (#2147)', () => {
  const FRIDAY_1 = at(4);
  const FRIDAY_2 = at(11);

  beforeEach(() => {
    for (const key of Object.keys(sectionStore)) delete sectionStore[key];
    reviewDataset = {
      ...baseDataset,
      contacts: [
        ...baseDataset.contacts.map((c) =>
          c.id === 's3' ? { ...c, inChurchLife: true, kindSetAt: `${at(20)}T09:00:00` } : c,
        ),
        { id: 's4', name: 'Nina Booth', stage: 'Regular', tags: [baseTag], isStudent: true },
      ],
      gatherings: [
        ...baseDataset.gatherings,
        { id: 'sg1', name: 'Friday Small Group A', date: FRIDAY_1, attendance: { present: ['s1', 's3'], absent: [] } },
        { id: 'sg2', name: 'Friday Small Group A', date: FRIDAY_2, attendance: { present: ['s1'], absent: [] } },
        { id: 'svc', name: "Lord's Day Service", date: FRIDAY_1, attendance: { present: ['s2'], absent: [] } },
      ],
    } as ReviewDataset;
  });
  afterEach(() => {
    reviewDataset = baseDataset;
  });

  it("counts each student's Fridays in their group, and names who is in none", async () => {
    renderPage();
    await screen.findByRole('heading', { name: 'This semester in numbers' });

    openSection('Church life');
    const facts = screen.getByTestId('semester-facts-churchLife');
    const group = await within(facts).findByTestId('semester-small-group');
    expect(group).toHaveTextContent('Friday Small Group A');
    expect(group).toHaveTextContent('2 Fridays · 2 students');
    // One attendance row per student, with their number beside the bar.
    const students = within(group).getAllByRole('listitem');
    expect(students.find((li) => li.textContent?.includes('Sam Rivera'))).toHaveTextContent('Sam Rivera2 of 2');
    expect(students.find((li) => li.textContent?.includes('Ola Penn'))).toHaveTextContent('Ola Penn1 of 2');
    // The group opens its meetings.
    expect(within(group).getByRole('button', { name: 'Friday Small Group A: 2 Fridays · 2 students' })).toBeInTheDocument();
    // The service is not one of the numbers.
    expect(within(facts).queryByText(/Lord's Day Service/)).toBeNull();
    expect(within(facts).getByRole('button', { name: '1 students on the list in no small group' })).toHaveTextContent(
      '1in no small group',
    );
    expect(within(facts).getByRole('button', { name: '2 came to a small group at least once' })).toHaveTextContent(
      '2came to a group',
    );
    expect(within(facts).getByRole('button', { name: '1 joined the church life this semester' })).toHaveTextContent(
      '1joined this semester',
    );

    // Each count opens the people behind it.
    fireEvent.click(within(facts).getByRole('button', { name: '1 students on the list in no small group' }));
    expect(await screen.findByTestId('semester-detail')).toHaveTextContent('Nina Booth');
  });
});
