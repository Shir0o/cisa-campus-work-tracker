import React, { useEffect, useMemo, useState } from 'react';
import { getDocs } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useLanguage } from '../LanguageProvider';
import { boardDocsQuery } from '../../lib/data/board';
import { importReviewNotes } from '../../lib/data/semesterReview';
import { matchPerson, parsePastReview, type PastStudent } from '../../lib/semesterReviewSources';
import { termId, termLabel, type ReviewNote, type Term } from '../../lib/semesterReview';
import type { BoardDoc } from '../../lib/board';
import type { Contact } from '../../types';

// Brings burdens from a review page the team wrote on the Board before the app
// kept them (e.g. "SA Team Review S26 - College Students") into that term's
// notes, so the next semester shows them as last semester's burden. From then
// on each term's own notes carry forward, so this is for older semesters only.

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(String(value)), text);

type Row = PastStudent & { contactId: string };

export default function ImportPastReview({
  terms,
  contacts,
  notesFor,
  by,
}: {
  /** The terms a page can be brought into, the default first. */
  terms: Term[];
  contacts: Contact[];
  /** The notes a term already has, so nobody's are overwritten. */
  notesFor: (termKey: string) => Record<string, ReviewNote> | null;
  by: { uid: string; name: string | null } | null;
}) {
  const { t } = useLanguage();
  const [pages, setPages] = useState<BoardDoc[] | null>(null);
  const [pageId, setPageId] = useState('');
  const [termKey, setTermKey] = useState(termId(terms[0]));
  const [rows, setRows] = useState<Row[]>([]);
  const [state, setState] = useState<'idle' | 'working' | { done: number } | 'failed'>('idle');

  useEffect(() => {
    let live = true;
    getDocs(boardDocsQuery(db))
      .then((snap) => {
        if (!live) return;
        setPages(
          snap.docs
            .map((d) => ({ id: d.id, ...d.data() }) as BoardDoc)
            .filter((p) => !p.deletedAt && /\*\*\s*burden\s*\*\*/i.test(p.md ?? '')),
        );
      })
      .catch(() => live && setPages([]));
    return () => {
      live = false;
    };
  }, []);

  const pickPage = (id: string) => {
    const page = pages?.find((p) => p.id === id);
    setPageId(id);
    setRows(page ? parsePastReview(page.md).map((s) => ({ ...s, contactId: matchPerson(s.name, contacts) ?? '' })) : []);
    setState('idle');
  };

  const existing = notesFor(termKey) ?? {};
  const sortedPeople = useMemo(() => [...contacts].sort((a, b) => a.name.localeCompare(b.name)), [contacts]);
  const ready = rows.filter((r) => r.contactId && !existing[r.contactId]);

  const bringIn = async () => {
    if (!by || ready.length === 0) return;
    setState('working');
    try {
      await importReviewNotes(
        db,
        termKey,
        ready.map((r) => ({
          contactId: r.contactId,
          note: { burden: r.burdens.join('\n'), howItWent: r.notes.map((n) => `- ${n}`).join('\n'), teamNotes: '' },
        })),
        by,
      );
      setState({ done: ready.length });
    } catch {
      setState('failed');
    }
  };

  const select =
    'h-10 rounded-[10px] border border-outline-variant bg-background px-3 text-sm text-on-surface';

  return (
    <details className="mt-8 rounded-3xl border border-outline-variant p-4 sm:p-5 print:hidden" data-testid="import-past-review">
      <summary className="cursor-pointer text-base font-semibold text-on-surface">{t('semester_review.import_title')}</summary>
      <p className="text-sm text-on-surface-variant mt-2 max-w-2xl">{t('semester_review.import_sub')}</p>
      <div className="flex flex-wrap gap-3 mt-4">
        <label className="block">
          <span className="block text-xs font-medium text-on-surface-variant">{t('semester_review.import_page')}</span>
          <select className={`${select} mt-1 max-w-[22rem]`} value={pageId} onChange={(e) => pickPage(e.target.value)}>
            <option value="">{t('semester_review.import_pick_page')}</option>
            {(pages ?? []).map((page) => (
              <option key={page.id} value={page.id}>
                {page.title} · {page.date}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="block text-xs font-medium text-on-surface-variant">{t('semester_review.import_term')}</span>
          <select className={`${select} mt-1`} value={termKey} onChange={(e) => setTermKey(e.target.value)}>
            {terms.map((term) => (
              <option key={termId(term)} value={termId(term)}>
                {termLabel(term)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {pageId && rows.length === 0 && (
        <p className="text-sm text-on-surface-variant mt-4">{t('semester_review.import_none')}</p>
      )}
      {rows.length > 0 && (
        <>
          <ul className="mt-4 divide-y divide-outline-variant">
            {rows.map((row, index) => (
              <li key={`${row.name}-${index}`} className="py-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-on-surface">
                    {row.name}
                    <span className="font-normal text-on-surface-variant"> · {row.servedBy}</span>
                  </p>
                  {row.burdens.length > 0 && (
                    <p className="text-xs text-on-surface-variant truncate">
                      {t('semester_review.burden')}: {row.burdens.join(' / ')}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <select
                    aria-label={`${t('semester_review.import_who')}: ${row.name}`}
                    className={`${select} w-full`}
                    value={row.contactId}
                    onChange={(e) =>
                      setRows((current) => current.map((r, i) => (i === index ? { ...r, contactId: e.target.value } : r)))
                    }
                  >
                    <option value="">{t('semester_review.import_no_match')}</option>
                    {sortedPeople.map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.name}
                      </option>
                    ))}
                  </select>
                  {row.contactId && existing[row.contactId] && (
                    <span className="text-[11px] text-on-surface-variant whitespace-nowrap">
                      {t('semester_review.import_has_notes')}
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-3 mt-4">
            <button
              type="button"
              disabled={!by || ready.length === 0 || state === 'working'}
              onClick={bringIn}
              className="h-10 px-[22px] rounded-[14px] bg-primary text-on-primary text-sm font-medium hover:opacity-90 disabled:opacity-40"
            >
              {fill(t('semester_review.import_go'), { n: ready.length })}
            </button>
            {typeof state === 'object' && (
              <p className="text-sm text-on-surface" role="status">
                {fill(t('semester_review.import_done'), { n: state.done })}
              </p>
            )}
            {state === 'failed' && (
              <p className="text-sm text-error" role="alert">
                {t('semester_review.import_failed')}
              </p>
            )}
          </div>
        </>
      )}
    </details>
  );
}
