import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { fragmentMarkdown, setFragmentMarkdown } from '../lib/liveMarkdown';

describe('liveMarkdown', () => {
  it('fills a fragment from Markdown and reads it back', () => {
    const doc = new Y.Doc();
    setFragmentMarkdown(doc, 'body', 'First **bold**\n\n- one\n- two');
    expect(doc.getXmlFragment('body').length).toBeGreaterThan(0);
    expect(fragmentMarkdown(doc, 'body')).toBe('First **bold**\n\n- one\n- two');
  });

  it('replaces what the fragment held, and reaches a peer through Yjs', () => {
    const a = new Y.Doc();
    const b = new Y.Doc();
    a.on('update', (u: Uint8Array) => Y.applyUpdate(b, u));
    setFragmentMarkdown(a, 'body', 'old');
    setFragmentMarkdown(a, 'body', 'new text');
    expect(fragmentMarkdown(b, 'body')).toBe('new text');
  });

  it('reads an empty fragment as no notes', () => {
    expect(fragmentMarkdown(new Y.Doc(), 'body')).toBe('');
  });

  it('keeps highlighted text, with its color and formatting, through the live doc', () => {
    const doc = new Y.Doc();
    const md = 'A =={green}green== point, a ==yellow== one, and ==**bold**== text.';
    setFragmentMarkdown(doc, 'body', md);
    expect(fragmentMarkdown(doc, 'body')).toBe(
      'A =={green}green== point, a ==yellow== one, and **==bold==** text.',
    );
  });
});
