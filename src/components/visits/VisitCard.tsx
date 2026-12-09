// One visit, closed or open. Shared by the desktop page and the phone layout —
// a visit reads the same on both; only the space around it changes.
import React from 'react';
import { Link } from 'react-router-dom';
import { House } from 'lucide-react';
import { andList, initialsOf, visitContent, visitDayNum, visitMonth, visitWhen, type VisitRow } from '../../lib/visitLog';
import { cn } from '../../lib/utils';
import { useLanguage } from '../LanguageProvider';

interface VisitGroupProps {
  title: string;
  sub?: string;
  list: VisitRow[];
  openId: string | null;
  setOpenId: (id: string | null) => void;
  compact?: boolean;
}

/** One of the page's three sections — This week, Last week, Earlier. An empty
 *  stretch says nothing at all rather than showing an empty heading. */
export function VisitGroup({
  title,
  sub,
  list,
  openId,
  setOpenId,
  compact = false,
}: VisitGroupProps) {
  if (list.length === 0) return null;
  return (
    <section className={compact ? 'px-5 mt-8' : 'mt-10'}>
      {compact ? (
        <>
          <h2 className="font-serif text-xl text-on-surface">{title}</h2>
          {sub && <p className="text-[13px] text-on-surface-variant mt-0.5">{sub}</p>}
        </>
      ) : (
        <div className="flex items-baseline gap-4 flex-wrap mb-4">
          <h2 className="font-serif text-[23px] text-on-surface">{title}</h2>
          {sub && <span className="text-sm text-on-surface-variant">{sub}</span>}
        </div>
      )}
      <div className={cn('flex flex-col gap-3', compact && 'mt-3')}>
        {list.map((row) => (
          <VisitCard
            key={row.id}
            visit={row}
            compact={compact}
            open={openId === row.id}
            onToggle={() => setOpenId(openId === row.id ? null : row.id)}
          />
        ))}
      </div>
    </section>
  );
}

interface VisitCardProps {
  visit: VisitRow;
  open: boolean;
  onToggle: () => void;
  /** Tighter padding for the phone layout. */
  compact?: boolean;
}

const Face = ({ name, className }: { name: string; className?: string }) => (
  <span
    title={name}
    className={cn(
      'w-7 h-7 rounded-full grid place-items-center text-[10px] font-semibold shrink-0',
      'bg-primary/10 text-accent',
      className,
    )}
  >
    {initialsOf(name)}
  </span>
);

const Block = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div>
    <div className="text-[10px] font-semibold text-on-surface-variant mb-1.5">{label}</div>
    {children}
  </div>
);

export default function VisitCard({
  visit,
  open,
  onToggle,
  compact = false,
}: VisitCardProps) {
  const { t } = useLanguage();
  const names = visit.people.map((person) => person.name);
  const content = visitContent(visit);
  const dayNum = visitDayNum(visit.dateTime);
  const month = visitMonth(visit.dateTime);
  const when = visitWhen(visit.dateTime);

  return (
    <article
      className={cn(
        'rounded-2xl border bg-surface transition-colors',
        open ? 'border-primary/30' : 'border-outline-variant hover:border-primary/20',
      )}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className={cn('w-full flex items-start gap-4 text-left', compact ? 'p-4' : 'p-5')}
      >
        <div className="w-12 shrink-0 text-center">
          <div className="font-serif text-2xl leading-none text-on-surface">{dayNum || '—'}</div>
          <div className="text-[10px] text-on-surface-variant mt-1">{month}</div>
        </div>

        <div className="flex-1 min-w-0">
          <h3 className="font-serif text-lg text-on-surface leading-snug">{andList(names)}</h3>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-on-surface-variant mt-1">
            <span className="inline-flex items-center gap-1.5">
              <House className="w-3.5 h-3.5 shrink-0" />
              {t('visitCard.home_visit')}
            </span>
            {when && (
              <>
                <span aria-hidden>·</span>
                <time dateTime={visit.dateTime}>{when}</time>
              </>
            )}
          </div>
          {!open && content && (
            <p className="text-sm text-on-surface-variant/90 leading-relaxed mt-2 line-clamp-2">{content}</p>
          )}
        </div>

        {visit.byName && (
          <div className="flex flex-col items-end gap-2 shrink-0">
            <Face name={visit.byName} className="ring-2 ring-surface" />
          </div>
        )}
      </button>

      {open && (
        <div className={cn('border-t border-outline-variant/60 space-y-5', compact ? 'px-4 py-4' : 'px-5 py-5 pl-[84px]')}>
          {content ? (
            <p className="text-sm text-on-surface leading-relaxed whitespace-pre-line">{content}</p>
          ) : (
            <p className="text-sm italic text-on-surface-variant">{t('visitCard.nothing_written_yet')}</p>
          )}

          <div className="flex flex-wrap gap-x-10 gap-y-4">
            {visit.byName && (
              <Block label={t('visitCard.who_went')}>
                <div className="inline-flex items-center gap-2 text-sm text-on-surface">
                  <Face name={visit.byName} />
                  <span>{visit.byName}</span>
                </div>
              </Block>
            )}
            <Block label={t('visitCard.who_we_saw')}>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {visit.people.map((person, index) =>
                  person.id ? (
                    <Link
                      key={`${person.id}-${index}`}
                      to={`/people/${person.id}`}
                      className="inline-flex items-center gap-2 text-sm text-on-surface hover:text-accent transition-colors"
                    >
                      <Face name={person.name} />
                      <span>{person.name}</span>
                    </Link>
                  ) : (
                    <span key={`anon-${index}`} className="inline-flex items-center gap-2 text-sm text-on-surface">
                      <Face name={person.name} />
                      <span>{person.name}</span>
                    </span>
                  ),
                )}
              </div>
            </Block>
          </div>
        </div>
      )}
    </article>
  );
}
