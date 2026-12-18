import React, { useMemo, useRef, useState } from 'react';
import { Download, Printer, Languages, Calendar, Image as ImageIcon } from 'lucide-react';
import { useLanguage } from '../components/LanguageProvider';
import { useWeeklyDigestData } from '../hooks/useWeeklyDigestData';
import { buildWeeklyDigest, type NewsletterLang } from '../lib/weeklyDigest';
import { renderNewsletterHtml } from '../lib/newsletterTemplate';

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDaysIso(iso: string, deltaDays: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function downloadTextFile(filename: string, content: string, mime = 'text/html;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default function Newsletter() {
  const { t } = useLanguage();
  const { gatherings, rhythms, prayers, contacts, loading, error } = useWeeklyDigestData();

  const initialToday = useMemo(() => todayIso(), []);
  const [semester, setSemester] = useState<'Fall' | 'Spring'>(() =>
    new Date().getMonth() >= 6 ? 'Fall' : 'Spring'
  );
  const [year, setYear] = useState<number>(() => new Date().getFullYear());
  const [weekNumber, setWeekNumber] = useState<number>(16);
  const [issueDate, setIssueDate] = useState<string>(initialToday);
  const [windowStart, setWindowStart] = useState<string>(() => addDaysIso(initialToday, -7));
  const [windowEnd, setWindowEnd] = useState<string>(initialToday);
  const [upcomingEnd, setUpcomingEnd] = useState<string>(() => addDaysIso(initialToday, 14));
  const [langMode, setLangMode] = useState<'both' | NewsletterLang>('both');

  const [heroPhotoUrl, setHeroPhotoUrl] = useState<string>('');
  const [captionEn, setCaptionEn] = useState<string>('Campus Fellowship at Santa Ana College');
  const [captionEs, setCaptionEs] = useState<string>('Comunión en Santa Ana College');

  const enFrameRef = useRef<HTMLIFrameElement | null>(null);
  const esFrameRef = useRef<HTMLIFrameElement | null>(null);

  const digest = useMemo(
    () =>
      buildWeeklyDigest({
        semester,
        year,
        weekNumber,
        issueDate,
        windowStart,
        windowEnd,
        upcomingEnd,
        gatherings,
        rhythms,
        prayers,
        contacts,
        heroPhoto: {
          url: heroPhotoUrl.trim(),
          caption: { en: captionEn, es: captionEs },
        },
      }),
    [
      semester,
      year,
      weekNumber,
      issueDate,
      windowStart,
      windowEnd,
      upcomingEnd,
      gatherings,
      rhythms,
      prayers,
      contacts,
      heroPhotoUrl,
      captionEn,
      captionEs,
    ]
  );

  const htmlEn = useMemo(() => renderNewsletterHtml(digest, 'en'), [digest]);
  const htmlEs = useMemo(() => renderNewsletterHtml(digest, 'es'), [digest]);

  const handlePrint = (lang: NewsletterLang) => {
    const frame = lang === 'en' ? enFrameRef.current : esFrameRef.current;
    frame?.contentWindow?.focus();
    frame?.contentWindow?.print();
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[var(--text)]">{t('newsletter.title')}</h1>
          <p className="text-sm text-[var(--text-muted)]">
            Live bilingual preview generated from Firestore gatherings, attendance, and team prayer burdens.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface)] p-1">
            {(['both', 'en', 'es'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setLangMode(mode)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition ${
                  langMode === mode
                    ? 'bg-[var(--primary)] text-[var(--on-primary)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                <Languages className="w-3.5 h-3.5 inline mr-1 -mt-0.5" />
                {mode === 'both' ? 'EN + ES' : mode.toUpperCase()}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => downloadTextFile(`week-${weekNumber}-en.html`, htmlEn)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text)]"
          >
            <Download className="w-3.5 h-3.5" />
            HTML (EN)
          </button>
          <button
            type="button"
            onClick={() => downloadTextFile(`week-${weekNumber}-es.html`, htmlEs)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--text)]"
          >
            <Download className="w-3.5 h-3.5" />
            HTML (ES)
          </button>
          <button
            type="button"
            onClick={() => handlePrint(langMode === 'es' ? 'es' : 'en')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-[var(--primary)] hover:bg-[var(--accent-hover)] text-[var(--on-primary)]"
          >
            <Printer className="w-3.5 h-3.5" />
            Print / PDF
          </button>
        </div>
      </div>

      {/* Controls */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 p-4 rounded-xl border border-[var(--border)] bg-[var(--surface)]">
        <label className="text-xs font-medium text-[var(--text-muted)] space-y-1">
          <span>{t('newsletter.semester_week')}</span>
          <div className="flex gap-2">
            <select
              value={semester}
              onChange={(e) => setSemester(e.target.value as 'Fall' | 'Spring')}
              className="w-1/2 px-2.5 py-1.5 text-sm rounded-lg border border-[var(--border)] bg-[var(--bg)] text-[var(--text)]"
            >
              <option value="Fall">{t('newsletter.fall')}</option>
              <option value="Spring">{t('newsletter.spring')}</option>
            </select>
            <input
              type="number"
              min={2022}
              max={2035}
              value={year}
              onChange={(e) => setYear(Number(e.target.value) || 2026)}
              className="w-1/4 px-2 py-1.5 text-sm rounded-lg border border-[var(--border)] bg-[var(--bg)] text-[var(--text)]"
            />
            <input
              type="number"
              min={1}
              max={20}
              value={weekNumber}
              onChange={(e) => setWeekNumber(Number(e.target.value) || 1)}
              className="w-1/4 px-2 py-1.5 text-sm rounded-lg border border-[var(--border)] bg-[var(--bg)] text-[var(--text)]"
            />
          </div>
        </label>

        <label className="text-xs font-medium text-[var(--text-muted)] space-y-1">
          <span className="inline-flex items-center gap-1">
            <Calendar className="w-3.5 h-3.5" /> Issue Date &amp; Updates Window
          </span>
          <div className="flex gap-1.5">
            <input
              type="date"
              value={windowStart}
              onChange={(e) => setWindowStart(e.target.value)}
              title={t('newsletter.updates_start')}
              className="w-1/2 px-2 py-1.5 text-xs rounded-lg border border-[var(--border)] bg-[var(--bg)] text-[var(--text)]"
            />
            <input
              type="date"
              value={windowEnd}
              onChange={(e) => {
                setWindowEnd(e.target.value);
                setIssueDate(e.target.value);
              }}
              title={t('newsletter.updates_end')}
              className="w-1/2 px-2 py-1.5 text-xs rounded-lg border border-[var(--border)] bg-[var(--bg)] text-[var(--text)]"
            />
          </div>
        </label>

        <label className="text-xs font-medium text-[var(--text-muted)] space-y-1">
          <span>{t('newsletter.upcoming_through')}</span>
          <input
            type="date"
            value={upcomingEnd}
            onChange={(e) => setUpcomingEnd(e.target.value)}
            className="w-full px-2.5 py-1.5 text-sm rounded-lg border border-[var(--border)] bg-[var(--bg)] text-[var(--text)]"
          />
        </label>

        <label className="text-xs font-medium text-[var(--text-muted)] space-y-1">
          <span className="inline-flex items-center gap-1">
            <ImageIcon className="w-3.5 h-3.5" /> Hero Photo URL (optional)
          </span>
          <input
            type="url"
            placeholder="https://..."
            value={heroPhotoUrl}
            onChange={(e) => setHeroPhotoUrl(e.target.value)}
            className="w-full px-2.5 py-1.5 text-sm rounded-lg border border-[var(--border)] bg-[var(--bg)] text-[var(--text)]"
          />
        </label>

        <label className="text-xs font-medium text-[var(--text-muted)] space-y-1 md:col-span-2">
          <span>{t('newsletter.caption_en')}</span>
          <input
            type="text"
            value={captionEn}
            onChange={(e) => setCaptionEn(e.target.value)}
            className="w-full px-2.5 py-1.5 text-sm rounded-lg border border-[var(--border)] bg-[var(--bg)] text-[var(--text)]"
          />
        </label>

        <label className="text-xs font-medium text-[var(--text-muted)] space-y-1 md:col-span-2">
          <span>{t('newsletter.caption_es')}</span>
          <input
            type="text"
            value={captionEs}
            onChange={(e) => setCaptionEs(e.target.value)}
            className="w-full px-2.5 py-1.5 text-sm rounded-lg border border-[var(--border)] bg-[var(--bg)] text-[var(--text)]"
          />
        </label>
      </div>

      {/* Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
        <div>
          {loading
            ? 'Loading live Firestore collections…'
            : error
            ? `Firestore error: ${error}`
            : `Loaded ${gatherings.length} gatherings, ${prayers.length} prayers, ${contacts.length} contacts.`}
        </div>
        <div>
          Digest: <strong>{digest.updates.length}</strong> updates ·{' '}
          <strong>{digest.upcomingEvents.length}</strong> upcoming ·{' '}
          <strong>{digest.prayerBurdens.length}</strong> prayer burdens
        </div>
      </div>

      {/* Preview Frames */}
      <div className={`grid gap-6 ${langMode === 'both' ? 'grid-cols-1 xl:grid-cols-2' : 'grid-cols-1 max-w-3xl mx-auto'}`}>
        {langMode !== 'es' && (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--text)]">
              <span>{t('newsletter.english_edition')}</span>
              <button
                type="button"
                onClick={() => handlePrint('en')}
                className="text-[var(--success)] hover:underline"
              >
                Print EN
              </button>
            </div>
            <div className="w-full aspect-[8.5/11] overflow-hidden rounded-lg border border-[var(--border)] bg-white">
              <iframe
                ref={enFrameRef}
                title={t('newsletter.preview_en')}
                srcDoc={htmlEn}
                className="w-[816px] h-[1056px] border-0 origin-top-left scale-[0.55] sm:scale-[0.72]"
              />
            </div>
          </div>
        )}

        {langMode !== 'en' && (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--text)]">
              <span>{t('newsletter.spanish_edition')}</span>
              <button
                type="button"
                onClick={() => handlePrint('es')}
                className="text-[var(--success)] hover:underline"
              >
                Imprimir ES
              </button>
            </div>
            <div className="w-full aspect-[8.5/11] overflow-hidden rounded-lg border border-[var(--border)] bg-white">
              <iframe
                ref={esFrameRef}
                title={t('newsletter.preview_es')}
                srcDoc={htmlEs}
                className="w-[816px] h-[1056px] border-0 origin-top-left scale-[0.55] sm:scale-[0.72]"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
