import type { Awareness } from 'y-protocols/awareness';
import { useLanguage } from '../LanguageProvider';
import { cn, getUserInitials } from '../../lib/utils';
import { useLivePeers, type LiveReviewState } from '../../lib/reviewCollab';

// The Board's live sign, for a Semester Review box: the faces of teammates in
// the same box, then a dot that reads "Live" once edits sync as you type.
// A box that stays single-user shows nothing, since it saves on its own.
export default function LiveBadge({
  state,
  awareness,
  meUid,
  testId,
}: {
  state: LiveReviewState['state'];
  awareness: Awareness | null;
  meUid: string | null | undefined;
  testId?: string;
}) {
  const { t } = useLanguage();
  const peers = useLivePeers(awareness, meUid);
  if (state === 'single') return null;
  const live = state === 'live';
  return (
    <span className="inline-flex items-center gap-2 print:hidden" data-testid={testId}>
      {live && peers.length > 0 && (
        <span
          className="flex -space-x-1.5"
          title={t('coordination.peers_editing')
            .replace('{n}', String(peers.length))
            .replace('{s}', peers.length === 1 ? '' : 's')}
        >
          {peers.slice(0, 4).map((p) => (
            <span
              key={p.key}
              className="w-6 h-6 rounded-full ring-2 ring-surface text-white text-[10px] font-semibold grid place-items-center"
              style={{ background: p.color }}
              title={p.name}
            >
              {getUserInitials(p.name)}
            </span>
          ))}
        </span>
      )}
      <span
        className={cn('inline-flex items-center gap-1.5 text-xs', live ? 'text-tertiary' : 'text-on-surface-variant/60')}
        title={live ? t('coordination.live_title') : t('coordination.connecting')}
      >
        <span className={cn('w-1.5 h-1.5 rounded-full', live ? 'bg-tertiary' : 'bg-on-surface-variant/40')} aria-hidden="true" />
        {live ? t('coordination.live') : t('coordination.connecting')}
      </span>
    </span>
  );
}
