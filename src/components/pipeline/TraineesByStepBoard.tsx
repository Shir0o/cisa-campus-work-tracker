import React, { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type { Contact, Stage } from '../../types';
import type { PartnerPairing } from '../../lib/partnersModel';
import { useLanguage } from '../LanguageProvider';
import { cn } from '../../lib/utils';
import {
  computePipelineMetrics,
  computeTraineeMetrics,
  contactLastActivityDay,
  stageTotals,
} from './pipelineLogic';
import type { PipelineRowMetrics } from './types';

export type TraineesMode = 'pair' | 'trainee';
export type TraineesWindow = 'term' | 'all';

interface Props {
  pairings: PartnerPairing[];
  stages: Stage[];
  contacts: Contact[];
  names: Record<string, string>;
  /** Everyone counted in the by-trainee view, in display order. */
  traineeIds: string[];
  today: string;
  /** First day of the current term, for This term. */
  termStart: string | null;
  onOpenContact?: (contact: Contact) => void;
}

/** The cell whose people show in the side panel. 'unplaced' is the not-on-a-step list. */
interface Selection {
  rowId: string;
  stageId: string | 'unplaced' | 'quiet';
}

const fill = (s: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((out, [k, v]) => out.split(`{${k}}`).join(String(v)), s);

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { key: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-[14px] bg-surface-variant p-1">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          aria-pressed={value === o.key}
          onClick={() => onChange(o.key)}
          className={cn(
            'h-9 px-4 rounded-[10px] text-sm font-medium transition-colors',
            value === o.key ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:text-on-surface',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const TraineesByStepBoard: React.FC<Props> = ({
  pairings,
  stages,
  contacts,
  names,
  traineeIds,
  today,
  termStart,
  onOpenContact,
}) => {
  const { t } = useLanguage();
  const [mode, setMode] = useState<TraineesMode>('pair');
  const [span, setSpan] = useState<TraineesWindow>('term');
  const [gapsOnly, setGapsOnly] = useState(false);
  const [selected, setSelected] = useState<Selection | null>(null);

  const sortedStages = useMemo(() => [...stages].sort((a, b) => a.order - b.order), [stages]);
  const since = span === 'term' ? termStart : null;

  const rows: PipelineRowMetrics[] = useMemo(
    () =>
      mode === 'pair'
        ? computePipelineMetrics(pairings, sortedStages, contacts, names, { today, since })
        : computeTraineeMetrics(traineeIds, sortedStages, contacts, names, { today, since }),
    [mode, pairings, sortedStages, contacts, names, traineeIds, today, since],
  );
  const byId = useMemo(() => new Map(contacts.map((c) => [c.id, c])), [contacts]);
  const totals = useMemo(() => stageTotals(rows, sortedStages), [rows, sortedStages]);

  const summary = useMemo(() => {
    const everyone = new Set<string>();
    const quiet = new Set<string>();
    const pastSecond = new Set<string>();
    for (const row of rows) {
      row.unplacedContactIds.forEach((id) => everyone.add(id));
      row.quietContactIds.forEach((id) => quiet.add(id));
      sortedStages.forEach((stage, index) => {
        for (const id of row.stageContactIds[stage.id] ?? []) {
          everyone.add(id);
          if (index >= 2) pastSecond.add(id);
        }
      });
    }
    return {
      found: everyone.size,
      pastSecond: pastSecond.size,
      percent: everyone.size ? Math.round((pastSecond.size / everyone.size) * 100) : 0,
      needing: rows.filter((r) => r.status === 'needs-step').length,
      quiet: quiet.size,
    };
  }, [rows, sortedStages]);

  const shown = gapsOnly ? rows.filter((r) => r.status === 'needs-step') : rows;
  const rowLabel = (row: PipelineRowMetrics) => row.memberNames.join(' & ');

  const selectedRow = selected ? rows.find((r) => r.rowId === selected.rowId) : undefined;
  const selectedIds = !selected || !selectedRow
    ? []
    : selected.stageId === 'unplaced'
      ? selectedRow.unplacedContactIds
      : selected.stageId === 'quiet'
        ? selectedRow.quietContactIds
        : selectedRow.stageContactIds[selected.stageId] ?? [];
  const selectedPeople = selectedIds
    .map((id) => byId.get(id))
    .filter((c): c is Contact => !!c)
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  const selectedStageLabel = !selected
    ? ''
    : selected.stageId === 'unplaced'
      ? t('trainees_by_step.not_on_step', 'Not on a step')
      : selected.stageId === 'quiet'
        ? t('trainees_by_step.quiet_list', 'Quiet 30+ days')
        : sortedStages.find((s) => s.id === selected.stageId)?.label ?? '';
  const quietIds = new Set(selectedRow?.quietContactIds ?? []);

  const unit = mode === 'pair'
    ? t('trainees_by_step.unit_pairs', 'pairs')
    : t('trainees_by_step.unit_trainees', 'trainees');
  const tiles = [
    {
      label: t('trainees_by_step.tile_found', 'People found'),
      value: summary.found,
      note: fill(
        span === 'term'
          ? t('trainees_by_step.tile_found_note_term', 'by {n} {unit} this term')
          : t('trainees_by_step.tile_found_note_all', 'by {n} {unit}, all time'),
        { n: rows.length, unit },
      ),
    },
    {
      label: t('trainees_by_step.tile_past_second', 'Past second contact'),
      value: summary.pastSecond,
      note: fill(t('trainees_by_step.tile_past_second_note', '{p}% of the people found'), { p: summary.percent }),
    },
    {
      label: fill(t('trainees_by_step.tile_needing', '{Unit} needing a step'), {
        Unit: unit.charAt(0).toUpperCase() + unit.slice(1),
      }),
      value: summary.needing,
      note: t('trainees_by_step.tile_needing_note', 'nobody yet at their next step'),
    },
    {
      label: t('trainees_by_step.tile_quiet', 'Quiet 30+ days'),
      value: summary.quiet,
      note: t('trainees_by_step.tile_quiet_note', 'no contact logged in a month'),
    },
  ];

  const cellButton = (row: PipelineRowMetrics, stageId: string, count: number, gap: boolean) => {
    const active = selected?.rowId === row.rowId && selected.stageId === stageId;
    return (
      <button
        type="button"
        onClick={() => setSelected({ rowId: row.rowId, stageId })}
        aria-pressed={active}
        aria-label={fill(t('trainees_by_step.cell_label', '{name}: {n} at {stage}'), {
          name: rowLabel(row),
          n: count,
          stage: stageId === 'unplaced'
            ? t('trainees_by_step.not_on_step', 'Not on a step')
            : sortedStages.find((s) => s.id === stageId)?.label ?? '',
        })}
        className={cn(
          'inline-flex items-center justify-center min-w-9 h-8 px-2.5 rounded-[10px] text-sm font-semibold tabular-nums transition-colors',
          active
            ? 'bg-primary text-on-primary'
            : gap
              ? 'border border-dashed border-on-surface text-on-surface'
              : count > 0
                ? 'bg-surface-variant text-on-surface hover:bg-on-surface/[0.12]'
                : 'text-on-surface-variant/50 hover:text-on-surface-variant',
        )}
      >
        {count === 0 && !gap ? '·' : count}
      </button>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          label={t('trainees_by_step.view', 'View')}
          value={mode}
          onChange={(m) => {
            setMode(m);
            setSelected(null);
          }}
          options={[
            { key: 'pair', label: t('trainees_by_step.by_pair', 'By pair') },
            { key: 'trainee', label: t('trainees_by_step.by_trainee', 'By trainee') },
          ]}
        />
        <Segmented
          label={t('trainees_by_step.window', 'When')}
          value={span}
          onChange={(w) => {
            setSpan(w);
            setSelected(null);
          }}
          options={[
            { key: 'term', label: t('trainees_by_step.this_term', 'This term') },
            { key: 'all', label: t('trainees_by_step.all_time', 'All time') },
          ]}
        />
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" data-testid="trainees-summary">
        {tiles.map((tile) => (
          <div key={tile.label} className="rounded-[20px] bg-surface-variant p-4">
            <div className="text-xs font-medium text-on-surface-variant">{tile.label}</div>
            <div className="mt-1 font-serif text-3xl font-semibold text-on-surface tabular-nums">{tile.value}</div>
            <div className="mt-1 text-xs text-on-surface-variant">{tile.note}</div>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px] items-start">
        <div className="rounded-3xl border border-outline-variant overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-b border-outline-variant">
            <button
              type="button"
              aria-pressed={gapsOnly}
              onClick={() => setGapsOnly((g) => !g)}
              className={cn(
                'h-9 px-4 rounded-full text-sm font-medium border transition-colors',
                gapsOnly
                  ? 'bg-primary text-on-primary border-primary'
                  : 'border-outline-variant text-on-surface hover:bg-surface-variant',
              )}
            >
              {fill(t('trainees_by_step.needs_next_only', 'Needs next step only · {n}'), { n: summary.needing })}
            </button>
            <span className="text-xs text-on-surface-variant">
              {fill(t('trainees_by_step.showing', 'Showing {shown} of {total} {unit}'), {
                shown: shown.length,
                total: rows.length,
                unit,
              })}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm" data-testid="trainees-table">
              <thead>
                <tr className="text-xs text-on-surface-variant border-b border-outline-variant">
                  <th className="py-3 px-5 font-medium">
                    {mode === 'pair' ? t('trainees_by_step.pair_col', 'Pair') : t('trainees_by_step.trainee_col', 'Trainee')}
                  </th>
                  {sortedStages.map((s) => (
                    <th key={s.id} className="py-3 px-2 text-center font-medium min-w-[72px]">{s.label}</th>
                  ))}
                  <th className="py-3 px-2 text-center font-medium min-w-[72px]">
                    {t('trainees_by_step.not_on_step', 'Not on a step')}
                  </th>
                  <th className="py-3 px-5 font-medium">{t('trainees_by_step.guidance_col', 'Next for them')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant">
                {shown.length === 0 ? (
                  <tr>
                    <td colSpan={sortedStages.length + 3} className="py-10 text-center text-on-surface-variant">
                      {mode === 'pair'
                        ? t('trainees_by_step.no_pairs', 'No pairs this term. Pairs are set in Settings.')
                        : t('trainees_by_step.no_trainees', 'No trainees on the team yet.')}
                    </td>
                  </tr>
                ) : (
                  shown.map((row) => (
                    <tr key={row.rowId}>
                      <td className="py-3 px-5">
                        <div className="font-medium text-on-surface">{rowLabel(row)}</div>
                        <div className="text-xs text-on-surface-variant">
                          {fill(t('trainees_by_step.row_people', '{n} people'), { n: row.totalFoundedContacts })}
                          {row.quietContactIds.length > 0 && (
                            <>
                              {' · '}
                              <button
                                type="button"
                                onClick={() => setSelected({ rowId: row.rowId, stageId: 'quiet' })}
                                className="underline decoration-dotted underline-offset-2 hover:text-on-surface"
                              >
                                {fill(t('trainees_by_step.row_quiet', '{n} quiet'), { n: row.quietContactIds.length })}
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                      {sortedStages.map((s) => {
                        const count = row.stageCounts[s.id] || 0;
                        // Only the one step being guided to is a gap. Later empty
                        // steps are simply not reached yet.
                        const gap = count === 0 && row.status === 'needs-step' && row.gapStageId === s.id;
                        return (
                          <td key={s.id} className="py-3 px-2 text-center">
                            {cellButton(row, s.id, count, gap)}
                          </td>
                        );
                      })}
                      <td className="py-3 px-2 text-center">{cellButton(row, 'unplaced', row.unplacedContacts, false)}</td>
                      <td className="py-3 px-5 text-sm">
                        {row.status === 'needs-step' && (
                          <span className="text-on-surface font-medium">
                            {fill(t('trainees_by_step.needs_stage', 'Needs {stage}'), { stage: row.gapStageLabel ?? '' })}
                          </span>
                        )}
                        {row.status === 'flowing' && (
                          <span className="text-on-surface-variant">{t('trainees_by_step.flowing', 'Reached every step')}</span>
                        )}
                        {row.status === 'unplaced' && (
                          <span className="text-on-surface-variant">{t('trainees_by_step.unplaced', 'Not on a step yet')}</span>
                        )}
                        {row.status === 'neutral' && (
                          <span className="text-on-surface-variant">{t('trainees_by_step.nobody_yet', 'Nobody found yet')}</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {rows.length > 0 && (
                <tfoot>
                  <tr className="border-t border-outline-variant text-xs text-on-surface-variant" data-testid="trainees-totals">
                    <td className="py-3 px-5 font-medium">
                      {mode === 'pair' ? t('trainees_by_step.all_pairs', 'All pairs') : t('trainees_by_step.all_trainees', 'All trainees')}
                    </td>
                    {sortedStages.map((s) => (
                      <td key={s.id} className="py-3 px-2 text-center font-semibold tabular-nums">{totals[s.id] ?? 0}</td>
                    ))}
                    <td className="py-3 px-2 text-center font-semibold tabular-nums">{totals.unplaced ?? 0}</td>
                    <td className="py-3 px-5">
                      {fill(t('trainees_by_step.totals_note', '{n} people'), { n: summary.found })}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>

        <aside className="rounded-3xl bg-surface-variant p-5 lg:sticky lg:top-4" data-testid="trainees-people" aria-live="polite">
          {selected && selectedRow ? (
            <>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-xs font-medium text-on-surface-variant">{selectedStageLabel}</div>
                  <div className="font-serif text-lg font-semibold text-on-surface">{rowLabel(selectedRow)}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  aria-label={t('common.close', 'Close')}
                  className="p-1.5 rounded-full text-on-surface-variant hover:bg-on-surface/[0.08]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {selectedPeople.length === 0 ? (
                <p className="mt-4 text-sm text-on-surface-variant">
                  {t('trainees_by_step.nobody_here', 'Nobody here yet.')}
                </p>
              ) : (
                <ul className="mt-4 space-y-1">
                  {selectedPeople.map((person) => {
                    const last = contactLastActivityDay(person);
                    return (
                      <li key={person.id}>
                        <button
                          type="button"
                          onClick={() => onOpenContact?.(person)}
                          className="w-full text-left rounded-[14px] px-3 py-2 hover:bg-background transition-colors"
                        >
                          <div className="text-sm font-medium text-on-surface">{person.name}</div>
                          <div className="text-xs text-on-surface-variant">
                            {last
                              ? fill(t('trainees_by_step.last_contact', 'Last contact {day}'), { day: last })
                              : t('trainees_by_step.no_contact', 'No contact logged')}
                            {quietIds.has(person.id) && ` · ${t('trainees_by_step.quiet_tag', 'quiet')}`}
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          ) : (
            <p className="text-sm text-on-surface-variant">
              {t('trainees_by_step.tap_hint', 'Tap any number in the table to see who.')}
            </p>
          )}
        </aside>
      </div>
    </div>
  );
};

export default TraineesByStepBoard;
