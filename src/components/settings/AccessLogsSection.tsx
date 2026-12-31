import React, { useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { ShieldCheck, RefreshCw } from 'lucide-react';
import { db } from '../../lib/firebase';
import { useLanguage } from '../LanguageProvider';

export interface AccessLogEntry {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  role: string;
  platform: string;
  path: string;
  pageLabel: string;
  resourceType?: string | null;
  resourceId?: string | null;
  resourceName?: string | null;
  databaseId?: string | null;
  createdAt?: { toDate?: () => Date } | string | null;
}

function formatTimestamp(ts: AccessLogEntry['createdAt']): string {
  if (!ts) return '—';
  const date = typeof ts === 'object' && typeof ts.toDate === 'function' ? ts.toDate() : new Date(String(ts));
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function AccessLogsSection() {
  const { t } = useLanguage();
  const [logs, setLogs] = useState<AccessLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedUid, setSelectedUid] = useState<string>('all');
  const [search, setSearch] = useState('');

  useEffect(() => {
    try {
      const q = query(collection(db, 'accessLogs'), orderBy('createdAt', 'desc'), limit(150));
      const unsub = onSnapshot(
        q,
        (snap) => {
          setLogs(
            snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<AccessLogEntry, 'id'>),
            })),
          );
          setLoading(false);
        },
        () => {
          setLoading(false);
        },
      );
      return unsub;
    } catch {
      setLoading(false);
      return undefined;
    }
  }, []);

  const accountOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of logs) {
      if (!entry.uid) continue;
      const label = entry.displayName ? `${entry.displayName} (${entry.email || entry.uid})` : entry.email || entry.uid;
      if (!map.has(entry.uid)) map.set(entry.uid, label);
    }
    return Array.from(map.entries());
  }, [logs]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return logs.filter((entry) => {
      if (selectedUid !== 'all' && entry.uid !== selectedUid) return false;
      if (!needle) return true;
      return (
        entry.path.toLowerCase().includes(needle) ||
        entry.pageLabel.toLowerCase().includes(needle) ||
        (entry.resourceName || '').toLowerCase().includes(needle) ||
        (entry.email || '').toLowerCase().includes(needle) ||
        (entry.displayName || '').toLowerCase().includes(needle)
      );
    });
  }, [logs, selectedUid, search]);

  return (
    <section className="mb-10" aria-labelledby="access-logs-heading">
      <div className="flex items-center gap-2 mb-1">
        <ShieldCheck className="w-4 h-4 text-primary" />
        <h2 id="access-logs-heading" className="text-lg font-medium text-on-surface">
          {t('settings.access_logs_title', 'Access audit log')}
        </h2>
      </div>
      <p className="text-sm text-on-surface-variant mb-4">
        {t('settings.access_logs_sub', 'Recent pages and contacts viewed by signed-in accounts (newest 150 events).')}
      </p>

      <div className="flex flex-wrap gap-2 mb-3">
        <select
          aria-label={t('settings.access_logs_filter_account', 'Filter by account')}
          value={selectedUid}
          onChange={(e) => setSelectedUid(e.target.value)}
          className="px-3 py-1.5 text-sm rounded-lg border border-outline-variant bg-surface text-on-surface"
        >
          <option value="all">
            {t('settings.access_logs_all_accounts', 'All accounts ({count})').replace('{count}', String(accountOptions.length))}
          </option>
          {accountOptions.map(([uid, label]) => (
            <option key={uid} value={uid}>
              {label}
            </option>
          ))}
        </select>

        <input
          type="search"
          aria-label={t('settings.access_logs_filter_search', 'Filter by page or contact')}
          placeholder={t('settings.access_logs_search_placeholder', 'Filter page, path, or contact...')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="flex-1 min-w-[180px] px-3 py-1.5 text-sm rounded-lg border border-outline-variant bg-surface text-on-surface"
        />
      </div>

      <div className="rounded-xl border border-outline-variant/60 bg-surface-container-lowest overflow-hidden">
        {loading ? (
          <div className="p-4 text-sm text-on-surface-variant flex items-center gap-2">
            <RefreshCw className="w-4 h-4 animate-spin" />
            {t('settings.access_logs_loading', 'Loading access logs…')}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-4 text-sm text-on-surface-variant">
            {t('settings.access_logs_empty', 'No matching access events recorded yet.')}
          </div>
        ) : (
          <div className="max-h-80 overflow-y-auto divide-y divide-outline-variant/40">
            {filtered.map((entry) => (
              <div key={entry.id} className="px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-medium text-on-surface truncate">
                    {entry.displayName || entry.email || entry.uid}{' '}
                    <span className="font-normal text-on-surface-variant">
                      ({entry.email || entry.uid}) · {entry.platform}
                    </span>
                  </div>
                  <div className="text-on-surface-variant truncate">
                    <span className="text-on-surface">{entry.pageLabel}</span>{' '}
                    <code className="text-[11px] opacity-80">{entry.path}</code>
                    {entry.resourceName ? (
                      <span className="ml-1.5 text-primary font-medium">→ {entry.resourceName}</span>
                    ) : entry.resourceId ? (
                      <span className="ml-1.5 opacity-80">→ {entry.resourceId}</span>
                    ) : null}
                  </div>
                </div>
                <div className="text-[11px] text-on-surface-variant whitespace-nowrap">
                  {formatTimestamp(entry.createdAt)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
