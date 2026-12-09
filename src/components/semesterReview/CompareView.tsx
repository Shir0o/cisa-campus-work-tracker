import React from 'react';
import { ChevronLeft } from 'lucide-react';
import { useLanguage } from '../LanguageProvider';
import { alignNotes } from '../../lib/semesterReviewCompare';
import NotesMarkdown from './NotesMarkdown';

// One section's notes for this term and the term before, lined up by heading
// and side by side. The term before's blocks are read only; each can be copied
// onto the end of this term's notes through the page's own section save.

const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? '');

export default function CompareView({
  sectionTitle,
  currentLabel,
  previousLabel,
  current,
  previous,
  onCopy,
  onBack,
}: {
  sectionTitle: string;
  currentLabel: string;
  previousLabel: string;
  current: string | undefined;
  previous: string | undefined;
  /** Writes this term's notes (the old ones with the block appended). */
  onCopy: (markdown: string) => Promise<void>;
  onBack: () => void;
}) {
  const { t } = useLanguage();
  const [failed, setFailed] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const rows = React.useMemo(() => alignNotes(current, previous), [current, previous]);

  const copy = async (block: string) => {
    setBusy(true);
    setFailed(false);
    try {
      const base = current?.trimEnd() ?? '';
      await onCopy(base ? `${base}\n\n${block}` : block);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const empty = (label: string) => (
    <p className="rounded-[12px] border border-dashed border-outline-variant px-3 py-2 text-[13px] italic text-on-surface-variant">
      {fill(t('semester_review.compare_empty'), { term: label })}
    </p>
  );

  return (
    <section className="min-w-0" data-testid="semester-compare" aria-label={fill(t('semester_review.compare_title'), { section: sectionTitle })}>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex h-8 items-center gap-1 rounded-[12px] border border-outline-variant px-3 text-[13px] font-medium text-on-surface hover:bg-surface-variant"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          {t('semester_review.compare_back')}
        </button>
        <h2 className="text-xl font-semibold text-on-surface">
          {fill(t('semester_review.compare_title'), { section: sectionTitle })}
        </h2>
      </div>
      {failed && (
        <p className="mb-2 text-[11px] text-error" role="alert">
          {t('semester_review.save_failed')}
        </p>
      )}
      <div className="sticky top-0 z-10 grid grid-cols-2 gap-4 border-b border-outline-variant bg-background py-2 text-xs font-semibold text-on-surface">
        <p className="min-w-0">{fill(t('semester_review.compare_current'), { term: currentLabel })}</p>
        <p className="min-w-0">{fill(t('semester_review.compare_previous'), { term: previousLabel })}</p>
      </div>
      <div className="divide-y divide-outline-variant">
        {rows.map((row, i) => (
          <div key={`${row.key}-${i}`} className="grid grid-cols-2 gap-4 py-3" data-testid="semester-compare-row">
            <div className="min-w-0 text-[13px] text-on-surface">
              {row.current ? <NotesMarkdown markdown={row.current} /> : empty(currentLabel)}
            </div>
            <div className="min-w-0 text-[13px] text-on-surface-variant">
              {row.previous ? (
                <>
                  <NotesMarkdown markdown={row.previous} />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void copy(row.previous as string)}
                    className="mt-2 h-8 rounded-[12px] border border-outline-variant px-3 text-[13px] font-medium text-on-surface hover:bg-surface-variant disabled:opacity-50"
                  >
                    {fill(t('semester_review.compare_copy'), { term: currentLabel })}
                  </button>
                </>
              ) : (
                empty(previousLabel)
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
