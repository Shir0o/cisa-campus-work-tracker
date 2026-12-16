import { act, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { Awareness } from 'y-protocols/awareness';
import LiveBadge from '../components/semesterReview/LiveBadge';
import { liveUserFor } from '../lib/reviewCollab';
import { LanguageProvider } from '../components/LanguageProvider';

const wrap = (ui: React.ReactElement) => render(<LanguageProvider>{ui}</LanguageProvider>);

describe('LiveBadge', () => {
  it('shows nothing for a box that saves on its own', () => {
    wrap(<LiveBadge state="single" awareness={null} meUid="me" testId="badge" />);
    expect(screen.queryByTestId('badge')).toBeNull();
  });

  it('says it is connecting while the live doc opens', () => {
    wrap(<LiveBadge state="connecting" awareness={null} meUid="me" testId="badge" />);
    expect(screen.getByTestId('badge')).toHaveTextContent('Connecting');
  });

  it('shows Live and the faces of teammates in the box', () => {
    const awareness = new Awareness(new Y.Doc());
    awareness.setLocalStateField('user', liveUserFor({ uid: 'me', name: 'Tony Wang' }));
    wrap(<LiveBadge state="live" awareness={awareness} meUid="me" testId="badge" />);
    expect(screen.getByTestId('badge')).toHaveTextContent('Live');
    expect(screen.queryByTitle('Ana Lopez')).toBeNull();
    act(() => {
      awareness.states.set(999, { user: liveUserFor({ uid: 'u3', name: 'Ana Lopez' }) });
      awareness.emit('change', [{ added: [999], updated: [], removed: [] }, 'remote']);
    });
    expect(screen.getByTitle('Ana Lopez')).toHaveTextContent('AL');
    expect(screen.queryByTitle('Tony Wang')).toBeNull();
    awareness.destroy();
  });
});
