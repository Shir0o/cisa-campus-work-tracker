import React, { useEffect, useMemo, useState } from 'react';
import { getDocs } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useLanguage } from '../LanguageProvider';
import { cn } from '../../lib/utils';
import { boardDocsQuery } from '../../lib/data/board';
import { importReviewSections, saveReviewSection, SECTION_NOTES_MAX } from '../../lib/data/semesterReview';
import { termId, termLabel, type SemesterReview, type Term } from '../../lib/semesterReview';
import {
  parsePastSections,
  reportDraft,
  SECTION_KEYS,
  type MeetingArea,
  type SectionFacts,
  type SectionKey,
} from '../../lib/semesterReviewSections';
import type { BoardDoc } from '../../lib/board';
import type { ReviewDetailContent } from './ReviewDetail';

// The review doc's other sections: what the app already knows for each, and
// one notes box the team fills in together. Each term's notes show beside the
// next term's, so the doc carries forward the way the team has kept it.

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(String(value)), text);

type SectionNotes = Partial<Record<SectionKey, string>>;
type By = { uid: string; name: string | null } | null;

export function ReviewSection({
  sectionKey,
  term,
  lastTerm,
  facts,
  review,
  notes,
  lastNotes,
  team,
  by,
  onShow,
}: {
  sectionKey: SectionKey;
  term: Term;
  lastTerm: Term;
  facts: SectionFacts;
  review: SemesterReview;
  notes: string | undefined;
  lastNotes: string | undefined;
  team: { fullTimers: number; trainees: number };
  by: By;
  onShow: (detail: ReviewDetailContent) => void;
}) {
  const { t, language } = useLanguage();
  const [draft, setDraft] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const shown = draft ?? notes ?? '';
  const title = t(`semester_review.section_${sectionKey}`);

  const save = async (text: string | null = draft) => {
    if (text === null || !by) return;
    setState('saving');
    try {
      await saveReviewSection(db, termId(term), sectionKey, text, by);
      setDraft(null);
      setState('saved');
    } catch {
      setState('failed');
    }
  };
  const start = (text: string) => {
    setDraft(text);
    void save(text);
  };

  const weekday = (day: number) =>
    new Date(Date.UTC(2026, 0, 4 + day)).toLocaleDateString(language, { weekday: 'short', timeZone: 'UTC' });
  const rowButton =
    'w-full text-left rounded-[12px] px-3 py-2 text-sm text-on-surface hover:bg-on-surface/[0.06] transition-colors';

  const meetingRows = (area: MeetingArea) => {
    const list = facts.meetings.filter((m) => m.area === area);
    if (!list.length) return <p className="text-sm text-on-surface-variant px-3">{t('semester_review.no_meetings')}</p>;
    return list.map((m) => (
      <button
        key={m.name}
        type="button"
        className={rowButton}
        onClick={() => onShow({ kind: 'meetings', title: m.name, subtitle: termLabel(term), meetings: m.meetings })}
      >
        {fill(t('semester_review.meeting_line'), {
          name: m.name,
          n: m.meetings.length,
          people: m.attendees,
          avg: m.averagePerMeeting ?? 0,
        })}
      </button>
    ));
  };

  let known: React.ReactNode = null;
  if (sectionKey === 'coordination') {
    known = facts.schedule.length ? (
      <ul className="text-sm text-on-surface px-3 space-y-1">
        {facts.schedule.map((item) => (
          <li key={item.id}>
            <span className="font-medium">{item.name}</span>
            <span className="text-on-surface-variant">
              {' · '}
              {item.monthly ? t('semester_review.monthly') : item.days.map(weekday).join(', ')}
              {item.location ? ` · ${item.location}` : ''}
            </span>
          </li>
        ))}
      </ul>
    ) : (
      <p className="text-sm text-on-surface-variant px-3">{t('semester_review.no_rhythms')}</p>
    );
  } else if (sectionKey === 'campus') {
    known = meetingRows('campus');
  } else if (sectionKey === 'churchLife') {
    known = (
      <>
        {meetingRows('churchLife')}
        <button
          type="button"
          className={rowButton}
          onClick={() =>
            onShow({ kind: 'people', title: t('semester_review.church_students'), subtitle: termLabel(term), people: facts.churchStudents })
          }
        >
          {fill(t('semester_review.church_students_row'), { n: facts.churchStudents.length })}
        </button>
      </>
    );
  } else if (sectionKey === 'trainees') {
    known = facts.trainees.some((r) => r.contacts) ? (
      facts.trainees.map((r) => (
        <button
          key={r.uid}
          type="button"
          className={rowButton}
          onClick={() => onShow({ kind: 'contacts', title: r.name, subtitle: termLabel(term), items: r.items })}
        >
          {fill(t('semester_review.trainee_line'), { name: r.name, n: r.contacts, people: r.people, students: r.students })}
        </button>
      ))
    ) : (
      <p className="text-sm text-on-surface-variant px-3">{t('semester_review.no_trainee_contacts')}</p>
    );
  } else if (sectionKey === 'community') {
    known = facts.community.length ? (
      <button
        type="button"
        className={rowButton}
        onClick={() =>
          onShow({ kind: 'contacts', title: title, subtitle: termLabel(term), items: facts.communityItems })
        }
      >
        {fill(t('semester_review.community_row'), { n: facts.community.length })}
        <span className="block text-xs text-on-surface-variant">
          {facts.community
            .slice(0, 8)
            .map((r) => `${r.name} (${r.contacts})`)
            .join(', ')}
        </span>
      </button>
    ) : (
      <p className="text-sm text-on-surface-variant px-3">{t('semester_review.no_community')}</p>
    );
  }

  const last = lastNotes?.trim();
  const small = 'h-8 px-3 rounded-[12px] border border-outline-variant text-[13px] font-medium text-on-surface hover:bg-surface-variant print:hidden';

  return (
    <section
      className="rounded-3xl bg-surface-variant p-4 sm:p-5 break-inside-avoid"
      data-testid={`semester-section-${sectionKey}`}
      aria-labelledby={`semester-section-${sectionKey}`}
    >
      <h2 id={`semester-section-${sectionKey}`} className="text-xl font-semibold text-on-surface mb-2">
        {title}
      </h2>
      {known && <div className="-mx-1 mb-3 space-y-0.5">{known}</div>}

      {last && (
        <details className="mb-3 rounded-[14px] bg-background px-3 py-2 text-[13px]">
          <summary className="cursor-pointer text-on-surface-variant">
            {fill(t('semester_review.section_last'), { term: termLabel(lastTerm) })}
          </summary>
          <p className="whitespace-pre-line text-on-surface mt-1">{last}</p>
        </details>
      )}

      <label className="block">
        <span className="text-xs font-medium text-on-surface-variant">{t('semester_review.section_notes')}</span>
        <textarea
          value={shown}
          maxLength={SECTION_NOTES_MAX}
          rows={shown.split('\n').length > 4 ? 10 : 4}
          placeholder={t('semester_review.section_placeholder')}
          onChange={(e) => {
            setDraft(e.target.value);
            setState('idle');
          }}
          onBlur={() => save()}
          className="mt-1 w-full rounded-[10px] border border-outline-variant bg-background px-3 py-2 text-sm text-on-surface resize-y print:border-0 print:p-0"
        />
      </label>
      <div className="flex flex-wrap items-center gap-2 mt-2">
        {!shown.trim() && last && (
          <button type="button" className={small} onClick={() => start(last)}>
            {fill(t('semester_review.section_start_from_last'), { term: termLabel(lastTerm) })}
          </button>
        )}
        {sectionKey === 'report' && !shown.trim() && (
          <button type="button" className={small} onClick={() => start(reportDraft(review, facts, team, t))}>
            {t('semester_review.report_draft_button')}
          </button>
        )}
        {state !== 'idle' && (
          <p className={cn('text-[11px] print:hidden', state === 'failed' ? 'text-error' : 'text-on-surface-variant')} role="status">
            {state === 'saving' ? t('semester_review.saving') : state === 'saved' ? t('semester_review.saved') : t('semester_review.save_failed')}
          </p>
        )}
      </div>
    </section>
  );
}

/** Brings the sections of a whole review page the team wrote on the Board
 *  (e.g. "SA Team Review S26 - Learnings, Improvements, Way Forward") into a
 *  term, leaving any section that already has notes as it is. */
export function ImportPastSections({
  terms,
  notesFor,
  by,
}: {
  terms: Term[];
  notesFor(termKey: string): SectionNotes | null;
  by: By;
}) {
  const { t } = useLanguage();
  const [pages, setPages] = useState<BoardDoc[] | null>(null);
  const [pageId, setPageId] = useState('');
  const [termKey, setTermKey] = useState(termId(terms[0]));
  const [state, setState] = useState<'idle' | 'working' | { done: number } | 'failed'>('idle');

  useEffect(() => {
    let live = true;
    getDocs(boardDocsQuery(db))
      .then((snap) => {
        if (!live) return;
        setPages(
          snap.docs
            .map((d) => ({ id: d.id, ...d.data() }) as BoardDoc)
            .filter((p) => !p.deletedAt && Object.keys(parsePastSections(p.md ?? '')).length >= 2),
        );
      })
      .catch(() => live && setPages([]));
    return () => {
      live = false;
    };
  }, []);

  const found = useMemo(() => {
    const page = pages?.find((p) => p.id === pageId);
    return page ? parsePastSections(page.md) : {};
  }, [pages, pageId]);
  const existing = notesFor(termKey) ?? {};
  const keys = SECTION_KEYS.filter((key) => found[key]);
  const ready = keys.filter((key) => !existing[key]?.trim());

  const bringIn = async () => {
    if (!by || !ready.length) return;
    setState('working');
    try {
      await importReviewSections(db, termKey, Object.fromEntries(ready.map((key) => [key, found[key]!])), by);
      setState({ done: ready.length });
    } catch {
      setState('failed');
    }
  };

  const select = 'h-10 rounded-[10px] border border-outline-variant bg-background px-3 text-sm text-on-surface';

  return (
    <details className="mt-8 rounded-3xl border border-outline-variant p-4 sm:p-5 print:hidden" data-testid="import-past-sections">
      <summary className="cursor-pointer text-base font-semibold text-on-surface">{t('semester_review.import_sections_title')}</summary>
      <p className="text-sm text-on-surface-variant mt-2 max-w-2xl">{t('semester_review.import_sections_sub')}</p>
      <div className="flex flex-wrap gap-3 mt-4">
        <label className="block">
          <span className="block text-xs font-medium text-on-surface-variant">{t('semester_review.import_page')}</span>
          <select
            className={`${select} mt-1 max-w-[22rem]`}
            value={pageId}
            onChange={(e) => {
              setPageId(e.target.value);
              setState('idle');
            }}
          >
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
          <select
            className={`${select} mt-1`}
            value={termKey}
            onChange={(e) => {
              setTermKey(e.target.value);
              setState('idle');
            }}
          >
            {terms.map((option) => (
              <option key={termId(option)} value={termId(option)}>
                {termLabel(option)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {pageId && (
        <ul className="mt-4 text-sm space-y-1">
          {keys.map((key) => (
            <li key={key} className="flex flex-wrap gap-2">
              <span className="font-medium text-on-surface">{t(`semester_review.section_${key}`)}</span>
              {existing[key]?.trim() && <span className="text-on-surface-variant">{t('semester_review.import_has_notes')}</span>}
            </li>
          ))}
        </ul>
      )}

      {pageId && (
        <div className="flex flex-wrap items-center gap-3 mt-4">
          <button
            type="button"
            disabled={!ready.length || state === 'working' || !by}
            onClick={bringIn}
            className="h-10 px-[18px] rounded-[14px] bg-primary text-on-primary text-sm font-medium hover:opacity-90 disabled:opacity-40"
          >
            {fill(t('semester_review.import_sections_bring'), { n: ready.length })}
          </button>
          {typeof state === 'object' && (
            <p className="text-sm text-on-surface" role="status">
              {fill(t('semester_review.import_sections_done'), { n: state.done })}
            </p>
          )}
          {state === 'failed' && (
            <p className="text-sm text-error" role="alert">
              {t('semester_review.import_failed')}
            </p>
          )}
        </div>
      )}
    </details>
  );
}
