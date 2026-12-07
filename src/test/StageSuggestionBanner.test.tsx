import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { updateDocMock } = vi.hoisted(() => ({ updateDocMock: vi.fn() }));

vi.mock('../lib/firebase', () => ({
  db: {},
  handleFirestoreError: vi.fn(),
  OperationType: { UPDATE: 'update' },
}));

vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...path: string[]) => path.join('/'),
  updateDoc: updateDocMock,
  arrayUnion: (...v: string[]) => ({ arrayUnion: v }),
  deleteField: () => 'DELETE',
}));

import StageSuggestionBanner, { isSuggestionAhead } from '../components/contact/StageSuggestionBanner';

const stages = [
  { label: 'Regular', order: 2 },
  { label: 'Bible Study', order: 3 },
  { label: 'Group Mtg', order: 4 },
  { label: 'Church Mtg', order: 5 },
];
const suggestion = { stage: 'Church Mtg', reason: 'Notes mention "Lord\'s Day"', at: '2026-12-07T00:00:00.000Z' };

describe('StageSuggestionBanner (stage auto-move)', () => {
  beforeEach(() => updateDocMock.mockReset().mockResolvedValue(undefined));

  it('shows the suggested step and the reason', () => {
    render(<StageSuggestionBanner contact={{ id: 'c1', stage: 'Regular', stageSuggestion: suggestion }} stages={stages} onAccept={vi.fn()} />);
    expect(screen.getByText('Move to Church Mtg? Notes mention "Lord\'s Day".')).toBeInTheDocument();
  });

  it('moves the person on Move', async () => {
    const onAccept = vi.fn().mockResolvedValue(undefined);
    render(<StageSuggestionBanner contact={{ id: 'c1', stage: 'Regular', stageSuggestion: suggestion }} stages={stages} onAccept={onAccept} />);
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(onAccept).toHaveBeenCalledWith('Church Mtg'));
    await waitFor(() => expect(screen.queryByTestId('stage-suggestion-banner')).not.toBeInTheDocument());
  });

  it('removes the suggestion and remembers the step on Dismiss', async () => {
    render(<StageSuggestionBanner contact={{ id: 'c1', stage: 'Regular', stageSuggestion: suggestion }} stages={stages} onAccept={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() =>
      expect(updateDocMock).toHaveBeenCalledWith('contacts/c1', {
        stageSuggestion: 'DELETE',
        stageSuggestionDismissed: { arrayUnion: ['Church Mtg'] },
      }),
    );
  });

  it('hides a suggestion the person is already past', () => {
    expect(isSuggestionAhead({ stage: 'Church Mtg', stageSuggestion: { ...suggestion, stage: 'Group Mtg' } }, stages)).toBe(false);
    const { container } = render(
      <StageSuggestionBanner contact={{ id: 'c1', stage: 'Church Mtg', stageSuggestion: { ...suggestion, stage: 'Group Mtg' } }} stages={stages} onAccept={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
