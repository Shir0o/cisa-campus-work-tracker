import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import StandardTagsSection from '../components/settings/StandardTagsSection';

// The section is a thin editor over two things it does not own: the live list
// (a provider subscription) and the writer. Both are mocked at that seam, so
// the test asserts the editing contract — what the Full-timer sees and what
// reaches Firestore — without reproducing the provider or the SDK.
const h = vi.hoisted(() => ({
  tags: ['Saved', 'BFA'],
  save: vi.fn(),
}));

vi.mock('../lib/standardTags', () => ({
  useStandardTags: () => h.tags,
  saveStandardTags: h.save,
}));

vi.mock('../components/LanguageProvider', () => ({
  useLanguage: () => ({ language: 'en', t: (_key: string, fallback?: string) => fallback ?? _key }),
}));

function listItems() {
  return screen.getAllByRole('listitem').map((li) => li.textContent);
}

describe('Standard tags editor (#2055)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.tags = ['Saved', 'BFA'];
    h.save.mockResolvedValue(undefined);
  });

  it('lists the live standard tags in stored order', () => {
    render(<StandardTagsSection />);
    expect(screen.getByRole('heading', { name: 'Standard tags' })).toBeInTheDocument();
    expect(listItems()[0]).toContain('Saved');
    expect(listItems()[1]).toContain('BFA');
  });

  it('adds a tag through the shared normalizer without writing yet', async () => {
    const user = userEvent.setup();
    render(<StandardTagsSection />);

    await user.type(screen.getByLabelText('New standard tag'), ' club-rush ');
    await user.click(screen.getByRole('button', { name: 'Add tag' }));

    expect(listItems()).toHaveLength(3);
    expect(listItems()[2]).toContain('Club Rush');
    expect(h.save).not.toHaveBeenCalled();
  });

  it('refuses a blank tag and says why', async () => {
    const user = userEvent.setup();
    render(<StandardTagsSection />);

    await user.type(screen.getByLabelText('New standard tag'), '   ');
    await user.click(screen.getByRole('button', { name: 'Add tag' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Enter a tag');
    expect(listItems()).toHaveLength(2);
  });

  it('refuses a case-insensitive duplicate and says why', async () => {
    const user = userEvent.setup();
    render(<StandardTagsSection />);

    await user.type(screen.getByLabelText('New standard tag'), 'saved');
    await user.click(screen.getByRole('button', { name: 'Add tag' }));

    expect(screen.getByRole('alert')).toHaveTextContent('already standard');
    expect(listItems()).toHaveLength(2);
  });

  it('removes a tag locally without writing', async () => {
    const user = userEvent.setup();
    render(<StandardTagsSection />);

    await user.click(screen.getByRole('button', { name: 'Remove BFA' }));

    expect(listItems()).toHaveLength(1);
    expect(listItems()[0]).toContain('Saved');
    expect(h.save).not.toHaveBeenCalled();
  });

  it('saves the displayed order', async () => {
    const user = userEvent.setup();
    render(<StandardTagsSection />);

    await user.click(screen.getByRole('button', { name: 'Move BFA up' }));
    await user.type(screen.getByLabelText('New standard tag'), 'Welcome');
    await user.click(screen.getByRole('button', { name: 'Add tag' }));
    await user.click(screen.getByRole('button', { name: 'Save standard tags' }));

    expect(h.save).toHaveBeenCalledTimes(1);
    expect(h.save).toHaveBeenCalledWith(['BFA', 'Saved', 'Welcome']);
    expect(await screen.findByText('Standard tags saved')).toBeInTheDocument();
  });

  it('keeps the draft and reports an error when the write fails', async () => {
    const user = userEvent.setup();
    h.save.mockRejectedValueOnce(new Error('permission-denied'));
    render(<StandardTagsSection />);

    await user.type(screen.getByLabelText('New standard tag'), 'Welcome');
    await user.click(screen.getByRole('button', { name: 'Add tag' }));
    await user.click(screen.getByRole('button', { name: 'Save standard tags' }));

    expect(screen.getByRole('alert')).toHaveTextContent('could not save');
    expect(listItems()).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Save standard tags' })).toBeEnabled();
  });

  it('stops at the 200-tag limit the rules enforce', async () => {
    const user = userEvent.setup();
    h.tags = Array.from({ length: 200 }, (_, i) => `Tag ${i + 1}`);
    render(<StandardTagsSection />);

    await user.type(screen.getByLabelText('New standard tag'), 'One more');
    await user.click(screen.getByRole('button', { name: 'Add tag' }));

    expect(screen.getByRole('alert')).toHaveTextContent('200');
    expect(listItems()).toHaveLength(200);
  });

  it('says so when the list is empty, and keeps Save off until something changes', () => {
    h.tags = [];
    render(<StandardTagsSection />);

    expect(screen.getByText(/No standard tags yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save standard tags' })).toBeDisabled();
  });

  it('moves a tag down as well as up', async () => {
    const user = userEvent.setup();
    render(<StandardTagsSection />);

    await user.click(screen.getByRole('button', { name: 'Move Saved down' }));

    expect(listItems()[0]).toContain('BFA');
    expect(listItems()[1]).toContain('Saved');
  });

  it('says it is saving while the write is in flight', async () => {
    const user = userEvent.setup();
    let release: (() => void) | undefined;
    h.save.mockImplementationOnce(
      () => new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    render(<StandardTagsSection />);

    await user.type(screen.getByLabelText('New standard tag'), 'Welcome');
    await user.click(screen.getByRole('button', { name: 'Add tag' }));
    await user.click(screen.getByRole('button', { name: 'Save standard tags' }));

    expect(screen.getByRole('button', { name: 'Save standard tags' })).toBeDisabled();
    expect(screen.getByText('Saving…')).toBeInTheDocument();

    release?.();
    expect(await screen.findByText('Standard tags saved')).toBeInTheDocument();
  });
});
