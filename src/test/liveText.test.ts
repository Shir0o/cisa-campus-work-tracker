import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { applyTextEdit, mapIndex, textEdit } from '../lib/liveText';

describe('textEdit', () => {
  it('finds the one span that changed', () => {
    expect(textEdit('hello world', 'hello brave world')).toEqual({ start: 6, removed: 0, inserted: 'brave ' });
    expect(textEdit('abcdef', 'abef')).toEqual({ start: 2, removed: 2, inserted: '' });
    expect(textEdit('same', 'same')).toEqual({ start: 4, removed: 0, inserted: '' });
  });
});

describe('applyTextEdit', () => {
  it('keeps a teammate’s words typed elsewhere in the same box', () => {
    const a = new Y.Doc();
    const b = new Y.Doc();
    a.getText('t').insert(0, 'Prayed with Sam.');
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    // Each edits their own copy before seeing the other's.
    applyTextEdit(a.getText('t'), 'Prayed with Sam.', 'Prayed with Sam. Visit Friday.');
    applyTextEdit(b.getText('t'), 'Prayed with Sam.', 'Sam: Prayed with Sam.');
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    expect(a.getText('t').toString()).toBe('Sam: Prayed with Sam. Visit Friday.');
    expect(b.getText('t').toString()).toBe(a.getText('t').toString());
  });

  it('lands a change past the end of a shorter live text at its end', () => {
    const doc = new Y.Doc();
    doc.getText('t').insert(0, 'ab');
    applyTextEdit(doc.getText('t'), 'abcdef', 'abcdefg');
    expect(doc.getText('t').toString()).toBe('abg');
  });
});

describe('mapIndex', () => {
  it('moves a caret past text typed before it and back over text deleted before it', () => {
    expect(mapIndex([{ insert: 'xx' }], 3)).toBe(5);
    expect(mapIndex([{ retain: 5 }, { insert: 'xx' }], 3)).toBe(3);
    expect(mapIndex([{ delete: 2 }], 3)).toBe(1);
    expect(mapIndex([{ retain: 1 }, { delete: 5 }], 3)).toBe(1);
  });
});
