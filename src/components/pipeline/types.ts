/** One row of the Trainees by step table: a pair, or a single trainee. */
export interface PipelineRowMetrics {
  /** The pairing id for a pair row, the trainee's uid for a trainee row. */
  rowId: string;
  memberIds: string[];
  memberNames: string[];
  totalFoundedContacts: number;
  /** Founded contacts nobody has placed on a step yet (no stage, or a stage
   *  label that no longer exists, e.g. "Unassigned"). */
  unplacedContacts: number;
  stageCounts: Record<string, number>; // stageId -> count
  /** The people behind each count, so a cell opens exactly its own list. */
  stageContactIds: Record<string, string[]>;
  unplacedContactIds: string[];
  /** Founded contacts nobody has reached in more than 30 days. */
  quietContactIds: string[];
  status: 'flowing' | 'needs-step' | 'unplaced' | 'neutral';
  /** The step this row is being guided to next; null unless needs-step. */
  gapStageId: string | null;
  gapStageLabel: string | null;
}

/** A pair row keeps its pairing id under the name the old board used. */
export interface PipelinePairMetrics extends PipelineRowMetrics {
  pairingId: string;
}
