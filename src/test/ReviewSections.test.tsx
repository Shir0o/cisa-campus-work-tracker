import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { ImportPastSections, ReviewSection } from '../components/semesterReview/ReviewSections';
import { buildSemesterReview } from '../lib/semesterReview';
import type { SectionFacts, SectionKey } from '../lib/semesterReviewSections';

vi.mock('../lib/firebase', () => ({ db: {} }));
vi.mock('../lib/data/board', () => ({ boardDocsQuery: vi.fn(() => ({})) }));

const fake = vi.hoisted(() => ({
  pages: [] as { id: string; title: string; date: string; md: string; deletedAt?: string }[],
  fail: false,
  save: vi.fn(),
  importSections: vi.fn(),
}));
vi.mock('firebase/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase/firestore')>()),
  getDocs: vi.fn(async () => {
    if (fake.fail) throw new Error('denied');
    return { docs: fake.pages.map((p) => ({ id: p.id, data: () => p })) };
  }),
}));
vi.mock('../lib/data/semesterReview', () => ({
  SECTION_NOTES_MAX: 20000,
  saveReviewSection: (...args: unknown[]) => fake.save(...args),
  importReviewSections: (...args: unknown[]) => fake.importSections(...args),
}));

const FALL = { season: 'fall', year: 2026 } as const;
const SPRING = { season: 'spring', year: 2026 } as const;
const EMPTY: SectionFacts = { schedule: [], meetings: [], trainees: [], churchStudents: [], community: [], communityItems: [] };
const review = buildSemesterReview({
  term: FALL,
  asOf: '2026-12-07',
  contacts: [],
  interactions: [],
  gatherings: [],
  rhythms: [],
  stages: [],
  nameByUid: {},
});

const show = (sectionKey: SectionKey, over: Partial<Parameters<typeof ReviewSection>[0]> = {}) => {
  const onShow = vi.fn();
  render(
    <ReviewSection
      sectionKey={sectionKey}
      term={FALL}
      lastTerm={SPRING}
      facts={EMPTY}
      review={review}
      notes={undefined}
      lastNotes={undefined}
      team={{ fullTimers: 2, trainees: 1 }}
      by={{ uid: 'u1', name: 'Pat' }}
      onShow={onShow}
      {...over}
    />,
  );
  return { onShow, card: screen.getByTestId(`semester-section-${sectionKey}`) };
};

describe('ReviewSection', () => {
  it('says when there is nothing yet for a section', () => {
    expect(within(show('coordination').card).getByText('No rhythms set for this semester.')).toBeInTheDocument();
  });

  it.each([
    ['campus', 'No attendance taken this semester.'],
    ['trainees', 'No contacts by Trainees this semester.'],
    ['community', 'No church contacts outside the students this semester.'],
  ] as const)('%s has its own empty line', (key, line) => {
    expect(within(show(key).card).getByText(line)).toBeInTheDocument();
  });

  it('shows the church life students and the saints reached, each opening the detail', () => {
    const facts: SectionFacts = {
      ...EMPTY,
      churchStudents: [{ id: 'a', name: 'Avery Stone' }],
      community: [{ id: 'c', name: 'Casey Hollow', contacts: 2, inPerson: 1, last: '2026-10-10', by: ['Morgan'] }],
      communityItems: [],
    };
    const church = show('churchLife', { facts });
    fireEvent.click(within(church.card).getByRole('button', { name: '1 students on the list are in the church life' }));
    expect(church.onShow).toHaveBeenCalledWith(expect.objectContaining({ kind: 'people', people: facts.churchStudents }));

    const community = show('community', { facts });
    fireEvent.click(within(community.card).getByRole('button', { name: /1 saints reached this semester/ }));
    expect(community.onShow).toHaveBeenCalledWith(expect.objectContaining({ kind: 'contacts', title: 'Community saints' }));
    expect(within(community.card).getByText('Casey Hollow (2)')).toBeInTheDocument();
  });

  it('says when saving fails, and offers nothing extra once there are notes', async () => {
    fake.save.mockRejectedValueOnce(new Error('denied'));
    const { card } = show('report', { notes: 'Already written', lastNotes: 'Last time' });
    expect(within(card).queryByRole('button', { name: 'Draft from the numbers' })).toBeNull();
    expect(within(card).queryByRole('button', { name: /Start from/ })).toBeNull();
    const box = within(card).getByRole('textbox');
    fireEvent.change(box, { target: { value: 'Changed' } });
    fireEvent.blur(box);
    expect(await within(card).findByText("Couldn't save. Try again.")).toBeInTheDocument();
  });

  it('saves nothing when the notes were not touched', () => {
    fake.save.mockClear();
    const { card } = show('misc', { notes: 'Keys' });
    fireEvent.blur(within(card).getByRole('textbox'));
    expect(fake.save).not.toHaveBeenCalled();
  });
});

describe('ImportPastSections', () => {
  const panel = () =>
    render(<ImportPastSections terms={[SPRING, FALL]} notesFor={() => null} by={{ uid: 'u1', name: 'Pat' }} />);

  it('offers only live pages that have the doc\'s sections', async () => {
    fake.fail = false;
    fake.pages = [
      { id: 'p1', title: 'Learnings', date: '2026-06-20', md: '1. **Coordination**\n   - a\n2. **Report**\n   - b' },
      { id: 'p2', title: 'Students only', date: '2026-06-20', md: '## Kevin\n\n**Ada**' },
      { id: 'p3', title: 'Gone', date: '2026-06-20', md: '1. **Coordination**\n   - a\n2. **Report**\n   - b', deletedAt: 'x' },
    ];
    panel();
    expect(await screen.findByRole('option', { name: /Learnings/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Students only/ })).toBeNull();
    expect(screen.queryByRole('option', { name: /Gone/ })).toBeNull();
  });

  it('says when bringing them in fails', async () => {
    fake.importSections.mockRejectedValueOnce(new Error('denied'));
    panel();
    await screen.findByRole('option', { name: /Learnings/ });
    fireEvent.change(screen.getByRole('combobox', { name: 'Board page' }), { target: { value: 'p1' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Into' }), { target: { value: 'fall-2026' } });
    fireEvent.click(screen.getByRole('button', { name: 'Bring in 2 sections' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't bring them in.");
    expect(fake.importSections.mock.calls[0][1]).toBe('fall-2026');
  });

  it('lists no pages when the Board can\'t be read', async () => {
    fake.fail = true;
    panel();
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(3));
  });
});
