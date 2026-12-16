// The Semester Review notes editor's text highlight mark (#2284).
//
// It carries a palette color that the toolbar switches, renders as
// <mark data-color="…"> and stores in Markdown as `==…==` / `=={color}…==`
// (see `highlightMarkdown.ts`), so the stored notes, the live Yjs fragments
// and the read-only notes all say the same thing.

import { Mark, mergeAttributes } from '@tiptap/core';
import {
  DEFAULT_HIGHLIGHT_COLOR,
  HIGHLIGHT_COLORS,
  highlightMarkdownPlugin,
  normalizeHighlightColor,
  type HighlightColor,
  type MarkdownItLike,
} from './highlightMarkdown';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    highlight: {
      /** Applies a highlight color, or removes it when that color is active. */
      toggleHighlight: (attributes?: { color?: HighlightColor }) => ReturnType;
    };
  }
}

export const Highlight = Mark.create({
  name: 'highlight',

  addAttributes() {
    return {
      color: {
        default: DEFAULT_HIGHLIGHT_COLOR,
        parseHTML: (element: HTMLElement) => normalizeHighlightColor(element.getAttribute('data-color')),
        renderHTML: (attributes: Record<string, unknown>) => ({
          'data-color': normalizeHighlightColor(attributes.color),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'mark' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['mark', mergeAttributes(HTMLAttributes)];
  },

  addCommands() {
    return {
      toggleHighlight:
        (attributes) =>
        ({ editor, commands }) => {
          const color = normalizeHighlightColor(attributes?.color);
          if (editor.isActive('highlight', { color })) return commands.unsetMark('highlight');
          return commands.setMark('highlight', { color });
        },
    };
  },

  addStorage() {
    return {
      markdown: {
        serialize: {
          open: (_state: unknown, mark: { attrs: { color?: unknown } }) => {
            const color = normalizeHighlightColor(mark.attrs.color);
            return color === DEFAULT_HIGHLIGHT_COLOR ? '==' : `=={${color}}`;
          },
          close: () => '==',
          expelEnclosingWhitespace: true,
        },
        parse: {
          setup: (md: MarkdownItLike) => highlightMarkdownPlugin(md),
        },
      },
    };
  },
});

export { HIGHLIGHT_COLORS };
