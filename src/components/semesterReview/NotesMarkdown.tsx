import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ExternalLink } from 'lucide-react';
import { useLanguage } from '../LanguageProvider';
import { remarkTodoUpdates } from '../../lib/remarkTodoUpdates';
import { remarkHighlight } from '../../lib/highlightMarkdown';

// A term's notes, read only. Long words and URLs wrap instead of widening the
// page, and a link reads as a small pill that opens in a new tab. A to-do's
// quick update ("Answer:" / "Update:" under it) reads as a note on the to-do.

export default function NotesMarkdown({ markdown }: { markdown: string }) {
  const { t } = useLanguage();
  const components: Components = {
    a: ({ href, children }) => (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        title={t('semester_review.compare_open_link')}
        className="inline-flex max-w-full items-center gap-1 rounded-full bg-surface-variant px-2 py-0.5 align-baseline text-[12px] font-medium text-primary no-underline hover:bg-on-surface/10"
      >
        <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
        <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
      </a>
    ),
  };
  return (
    <div className="bdoc-prose-viewer min-w-0 [overflow-wrap:anywhere]">
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkHighlight, remarkTodoUpdates]} components={components}>
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
