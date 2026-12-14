// A review section's notes in its live (Yjs) doc: the sub-sections (`## Title`
// blocks of the one Markdown text) as a list, so teammates can add, rename,
// delete and write in different sub-sections at once, and two of them can type
// in the same one.
//
// Each sub-section is a Y.Map in the `items` array: its id, its title, and
// `md`, the Markdown of its body as last written by whoever is editing it. The
// body itself lives in its own fragment, `body:{id}`, which the rich-text
// editor binds to. Cards and the saved copy read `md`, so neither needs an
// editor to show a sub-section no one has open.

import * as Y from 'yjs';
import { parseNotesSections, type NotesSection } from './notesSections';
import { setFragmentMarkdown } from './liveMarkdown';

export interface LiveNotesItem extends NotesSection {
  id: string;
}

const ITEMS = 'items';

/** The fragment a sub-section's body editor binds to. */
export const bodyField = (id: string) => `body:${id}`;

/** An id no teammate's client can also make. */
export const newItemId = (): string =>
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

const itemsOf = (doc: Y.Doc) => doc.getArray<Y.Map<string>>(ITEMS);

const itemOf = (map: Y.Map<string>): LiveNotesItem => ({
  id: String(map.get('id') ?? ''),
  title: String(map.get('title') ?? ''),
  body: String(map.get('md') ?? ''),
});

/** The sub-sections as the live doc holds them. */
export function readLiveItems(doc: Y.Doc): LiveNotesItem[] {
  return itemsOf(doc)
    .toArray()
    .map(itemOf)
    .filter((item) => item.id);
}

function newMap(doc: Y.Doc, item: LiveNotesItem): Y.Map<string> {
  // A sub-section whose body is not in its fragment yet (new, copied from last
  // term, or put back by Undo) gets it there, so its editor opens on it.
  if (doc.getXmlFragment(bodyField(item.id)).length === 0 && item.body) {
    setFragmentMarkdown(doc, bodyField(item.id), item.body);
  }
  const map = new Y.Map<string>();
  map.set('id', item.id);
  map.set('title', item.title);
  map.set('md', item.body);
  return map;
}

/**
 * Makes the live doc's list read `next`: sub-sections missing from it are
 * deleted, new ones inserted where `next` has them, and a changed title or body
 * Markdown is set in place. A changed body only updates `md`: its editor has
 * already written the fragment.
 */
export function writeLiveItems(doc: Y.Doc, next: readonly LiveNotesItem[]): void {
  const wanted = new Set(next.map((item) => item.id));
  // Fill fragments before the transaction: the helper's editor writes them in
  // its own transactions.
  const known = new Set(readLiveItems(doc).map((item) => item.id));
  const maps = new Map(next.filter((item) => !known.has(item.id)).map((item) => [item.id, newMap(doc, item)]));
  doc.transact(() => {
    const items = itemsOf(doc);
    for (let i = items.length - 1; i >= 0; i--) {
      if (!wanted.has(String(items.get(i).get('id')))) items.delete(i, 1);
    }
    next.forEach((item, index) => {
      const at = items.length > index ? items.get(index) : null;
      if (at && at.get('id') === item.id) {
        if (at.get('title') !== item.title) at.set('title', item.title);
        if (at.get('md') !== item.body) at.set('md', item.body);
        return;
      }
      // Out of place: take it out from further down and put it here.
      const from = items.toArray().findIndex((map) => map.get('id') === item.id);
      if (from >= 0) {
        const moved = itemOf(items.get(from));
        items.delete(from, 1);
        const map = new Y.Map<string>();
        map.set('id', moved.id);
        map.set('title', item.title);
        map.set('md', item.body);
        items.insert(index, [map]);
        return;
      }
      items.insert(index, [maps.get(item.id) ?? newMap(doc, item)]);
    });
  });
}

/** Replaces the live doc's sub-sections with the stored notes: the first live
 *  open, or after the connector replaced the notes. */
export function seedLiveItems(doc: Y.Doc, notes: string): void {
  writeLiveItems(
    doc,
    parseNotesSections(notes).map((section) => ({ ...section, id: newItemId() })),
  );
}
