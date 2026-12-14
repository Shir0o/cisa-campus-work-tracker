import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { composeNotesSections } from '../lib/notesSections';
import { bodyField, readLiveItems, seedLiveItems, writeLiveItems } from '../lib/liveNotesSections';
import { fragmentMarkdown } from '../lib/liveMarkdown';

const pair = () => {
  const a = new Y.Doc();
  const b = new Y.Doc();
  a.on('update', (u: Uint8Array, origin: unknown) => origin !== 'b' && Y.applyUpdate(b, u, 'a'));
  b.on('update', (u: Uint8Array, origin: unknown) => origin !== 'a' && Y.applyUpdate(a, u, 'b'));
  return { a, b };
};

describe('live notes sections', () => {
  it('seeds the stored notes without losing a word, bodies in their fragments', () => {
    const notes = '## Visits\n\n- Sam\n- Lee\n\n## Prayer\n\nFor **Mia**';
    const doc = new Y.Doc();
    seedLiveItems(doc, notes);
    const items = readLiveItems(doc);
    expect(composeNotesSections(items)).toBe(notes);
    expect(items.map((item) => item.title)).toEqual(['Visits', 'Prayer']);
    expect(fragmentMarkdown(doc, bodyField(items[1].id))).toBe('For **Mia**');
  });

  it('keeps notes written before sub-sections as the untitled lead-in', () => {
    const doc = new Y.Doc();
    seedLiveItems(doc, 'Just one line of notes');
    expect(composeNotesSections(readLiveItems(doc))).toBe('Just one line of notes');
  });

  it('keeps two teammates’ new sub-sections when they add at once', () => {
    const { a, b } = pair();
    seedLiveItems(a, '## One\n\nfirst');
    const [one] = readLiveItems(b);
    // Both add before seeing the other's.
    const offline = new Y.Doc();
    Y.applyUpdate(offline, Y.encodeStateAsUpdate(b));
    writeLiveItems(a, [...readLiveItems(a), { id: 'x', title: 'From A', body: 'a' }]);
    writeLiveItems(offline, [...readLiveItems(offline), { id: 'y', title: 'From B', body: 'b' }]);
    Y.applyUpdate(a, Y.encodeStateAsUpdate(offline));
    const titles = readLiveItems(a).map((item) => item.title);
    expect(titles).toContain('From A');
    expect(titles).toContain('From B');
    expect(titles[0]).toBe(one.title);
  });

  it('renames one sub-section and rewrites another’s body without touching the rest', () => {
    const doc = new Y.Doc();
    seedLiveItems(doc, '## One\n\nfirst\n\n## Two\n\nsecond');
    const [one, two] = readLiveItems(doc);
    writeLiveItems(doc, [{ ...one, title: 'Uno' }, { ...two, body: 'second, longer' }]);
    expect(composeNotesSections(readLiveItems(doc))).toBe('## Uno\n\nfirst\n\n## Two\n\nsecond, longer');
  });

  it('deletes and puts back a sub-section in its place', () => {
    const doc = new Y.Doc();
    seedLiveItems(doc, '## One\n\n1\n\n## Two\n\n2\n\n## Three\n\n3');
    const all = readLiveItems(doc);
    writeLiveItems(doc, [all[0], all[2]]);
    expect(readLiveItems(doc).map((item) => item.title)).toEqual(['One', 'Three']);
    writeLiveItems(doc, all);
    expect(readLiveItems(doc).map((item) => item.title)).toEqual(['One', 'Two', 'Three']);
    expect(fragmentMarkdown(doc, bodyField(all[1].id))).toBe('2');
  });

  it('reseeds over what was there, for a connector edit', () => {
    const doc = new Y.Doc();
    seedLiveItems(doc, '## Old\n\nold');
    seedLiveItems(doc, '## New\n\nnew');
    expect(composeNotesSections(readLiveItems(doc))).toBe('## New\n\nnew');
  });
});
