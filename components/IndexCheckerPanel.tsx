import React, { useState, useMemo } from 'react';
import {
  IndexingRequest,
  IndexCheckStatus,
  NotificationType,
  UrlInspectionResult,
} from '../types';

interface IndexCheckerPanelProps {
  siteUrl: string;
  onSiteUrlChange: (val: string) => void;
  onSaveSiteUrl: (val: string) => void;
  records: IndexingRequest[];
  onCheckUrl: (url: string, explicitSiteUrl?: string) => Promise<UrlInspectionResult>;
  onCheckRecord: (record: IndexingRequest) => Promise<UrlInspectionResult>;
  onInstantIndex: (url: string, type?: NotificationType) => Promise<unknown>;
  isBatchChecking: boolean;
  onBatchCheck: (recordsToCheck: IndexingRequest[]) => Promise<void>;
  onStopBatchCheck: () => void;
}

function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Date(parsed).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const IndexCheckerPanel: React.FC<IndexCheckerPanelProps> = ({
  siteUrl,
  onSiteUrlChange,
  onSaveSiteUrl,
  records,
  onCheckUrl,
  onCheckRecord,
  onInstantIndex,
  isBatchChecking,
  onBatchCheck,
  onStopBatchCheck,
}) => {
  const [urlInput, setUrlInput] = useState('');
  const [isCheckingSingle, setIsCheckingSingle] = useState(false);
  const [isIndexingNow, setIsIndexingNow] = useState(false);
  const [activeResult, setActiveResult] = useState<{ url: string; result: UrlInspectionResult } | null>(null);
  const [filter, setFilter] = useState<'all' | 'indexed' | 'not_indexed' | 'unchecked'>('all');

  const counts = useMemo(() => {
    let indexed = 0;
    let notIndexed = 0;
    let unchecked = 0;
    for (const r of records) {
      if (r.indexStatus === IndexCheckStatus.INDEXED) indexed++;
      else if (r.indexStatus === IndexCheckStatus.NOT_INDEXED) notIndexed++;
      else unchecked++;
    }
    return { indexed, notIndexed, unchecked };
  }, [records]);

  const filteredRecords = useMemo(() => {
    return records.filter((r) => {
      if (filter === 'indexed') return r.indexStatus === IndexCheckStatus.INDEXED;
      if (filter === 'not_indexed') return r.indexStatus === IndexCheckStatus.NOT_INDEXED;
      if (filter === 'unchecked') return r.indexStatus === IndexCheckStatus.UNKNOWN;
      return true;
    });
  }, [records, filter]);

  const handleInspectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = urlInput.trim();
    if (!raw) return;
    const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    setIsCheckingSingle(true);
    try {
      const result = await onCheckUrl(normalized, siteUrl);
      setActiveResult({ url: normalized, result });
    } finally {
      setIsCheckingSingle(false);
    }
  };

  const handleInstantIndexInspected = async () => {
    if (!activeResult) return;
    setIsIndexingNow(true);
    try {
      await onInstantIndex(activeResult.url, NotificationType.URL_UPDATED);
    } finally {
      setIsIndexingNow(false);
    }
  };

  const uncheckedRecords = useMemo(
    () => records.filter((r) => r.indexStatus === IndexCheckStatus.UNKNOWN),
    [records]
  );

  return (
    <div className="space-y-8">
      {/* Property & Live URL Inspection Card */}
      <div className="bg-white p-6 md:p-8 rounded-2xl shadow-sm border border-slate-200 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-800">Google Search Index Checker</h2>
            <p className="text-xs text-slate-500 mt-1">
              Uses the official Google Search Console URL Inspection API to check whether a page is indexed or not, and stores every check in Firestore.
            </p>
          </div>
          <div className="flex items-center space-x-2 text-xs">
            <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold">
              {counts.indexed} Indexed
            </span>
            <span className="px-2.5 py-1 rounded-full bg-red-50 text-red-700 border border-red-200 font-bold">
              {counts.notIndexed} Not Indexed
            </span>
            <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 border border-slate-200 font-bold">
              {counts.unchecked} Unchecked
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1.5">
              Verified Search Console Property (Optional — auto-detected from URL)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={siteUrl}
                onChange={(e) => onSiteUrlChange(e.target.value)}
                onBlur={() => onSaveSiteUrl(siteUrl)}
                placeholder="https://example.com/ or sc-domain:example.com"
                className="flex-1 px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
              />
              <button
                type="button"
                onClick={() => onSaveSiteUrl(siteUrl)}
                className="px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-colors"
              >
                Save
              </button>
            </div>
          </div>

          <form onSubmit={handleInspectSubmit}>
            <label className="block text-xs font-bold text-slate-600 mb-1.5">
              Page URL to Check
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                inputMode="url"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://example.com/my-article"
                className="flex-1 px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
              />
              <button
                type="submit"
                disabled={isCheckingSingle || !urlInput.trim()}
                className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl disabled:opacity-50 transition-all shadow-sm flex items-center space-x-1.5"
              >
                {isCheckingSingle ? (
                  <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                  </svg>
                )}
                <span>{isCheckingSingle ? 'Inspecting...' : 'Check Status'}</span>
              </button>
            </div>
          </form>
        </div>

        {/* Live Inspection Result Card */}
        {activeResult && (
          <div
            className={`rounded-2xl border p-5 ${
              activeResult.result.error
                ? 'bg-red-50/70 border-red-200'
                : activeResult.result.indexStatus === IndexCheckStatus.INDEXED
                  ? 'bg-emerald-50/60 border-emerald-200'
                  : 'bg-amber-50/70 border-amber-200'
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex items-center space-x-2">
                  {activeResult.result.error ? (
                    <span className="text-[11px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-red-600 text-white">
                      Inspection Error
                    </span>
                  ) : activeResult.result.indexStatus === IndexCheckStatus.INDEXED ? (
                    <span className="text-[11px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-emerald-600 text-white">
                      Indexed on Google
                    </span>
                  ) : (
                    <span className="text-[11px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-amber-600 text-white">
                      Not Indexed
                    </span>
                  )}
                  {activeResult.result.verdict && (
                    <span className="text-[11px] font-mono text-slate-500">
                      Verdict: {activeResult.result.verdict}
                    </span>
                  )}
                </div>
                <p className="text-sm font-bold text-slate-800 break-all">{activeResult.url}</p>
                <p className="text-xs text-slate-600">
                  {activeResult.result.error
                    ? activeResult.result.error.message
                    : activeResult.result.coverageState || 'No coverage state returned.'}
                </p>
              </div>

              {!activeResult.result.error &&
                activeResult.result.indexStatus !== IndexCheckStatus.INDEXED && (
                  <button
                    type="button"
                    disabled={isIndexingNow}
                    onClick={handleInstantIndexInspected}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-sm disabled:opacity-50 shrink-0"
                  >
                    {isIndexingNow ? 'Submitting...' : 'Instant Index Now'}
                  </button>
                )}
            </div>

            {!activeResult.result.error && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-4 pt-4 border-t border-slate-200/70 text-xs">
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Last Crawl</span>
                  <span className="font-medium text-slate-700">
                    {formatDateTime(activeResult.result.lastCrawlTime)}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Robots.txt</span>
                  <span className="font-medium text-slate-700">
                    {activeResult.result.robotsTxtState || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Indexing State</span>
                  <span className="font-medium text-slate-700">
                    {activeResult.result.indexingState || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Google Canonical</span>
                  <span className="font-mono text-[11px] text-slate-700 block truncate" title={activeResult.result.googleCanonical}>
                    {activeResult.result.googleCanonical || '—'}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Persisted Firestore Inspection History */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
        <div className="p-5 border-b border-slate-100 bg-slate-50/50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'indexed', 'not_indexed', 'unchecked'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  filter === tab
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                }`}
              >
                {tab === 'all'
                  ? `All (${records.length})`
                  : tab === 'indexed'
                    ? `Indexed (${counts.indexed})`
                    : tab === 'not_indexed'
                      ? `Not Indexed (${counts.notIndexed})`
                      : `Unchecked (${counts.unchecked})`}
              </button>
            ))}
          </div>

          <div className="flex items-center space-x-2">
            {isBatchChecking ? (
              <button
                type="button"
                onClick={onStopBatchCheck}
                className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded-xl"
              >
                Stop Checking
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={uncheckedRecords.length === 0}
                  onClick={() => onBatchCheck(uncheckedRecords)}
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl disabled:opacity-40"
                >
                  Check Unchecked ({uncheckedRecords.length})
                </button>
                <button
                  type="button"
                  disabled={records.length === 0}
                  onClick={() => onBatchCheck(records)}
                  className="px-3.5 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold rounded-xl disabled:opacity-40"
                >
                  Re-check All
                </button>
              </>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-[10px] uppercase font-bold text-slate-500">
              <tr>
                <th className="px-6 py-3.5">URL</th>
                <th className="px-6 py-3.5">Google Index Status</th>
                <th className="px-6 py-3.5">Coverage Details</th>
                <th className="px-6 py-3.5">Last Checked</th>
                <th className="px-6 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-6 py-10 text-center text-slate-400 italic text-xs">
                    No records match this filter. Inspect a URL above or import posts from your sitemap.
                  </td>
                </tr>
              ) : (
                filteredRecords.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-6 py-3.5 max-w-xs truncate font-medium text-slate-700 text-xs" title={rec.url}>
                      {rec.url}
                    </td>
                    <td className="px-6 py-3.5">
                      {rec.indexStatus === IndexCheckStatus.INDEXED ? (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-emerald-100 text-emerald-700 border border-emerald-200">
                          Indexed
                        </span>
                      ) : rec.indexStatus === IndexCheckStatus.NOT_INDEXED ? (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-red-100 text-red-700 border border-red-200">
                          Not Indexed
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-slate-100 text-slate-500 border border-slate-200">
                          Unchecked
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-3.5 text-xs text-slate-500 max-w-xs truncate" title={rec.inspection?.coverageState}>
                      {rec.inspection?.coverageState || '—'}
                    </td>
                    <td className="px-6 py-3.5 text-xs text-slate-400 whitespace-nowrap">
                      {formatDateTime(rec.inspection?.checkedAt)}
                    </td>
                    <td className="px-6 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center space-x-2">
                        <button
                          type="button"
                          disabled={isBatchChecking}
                          onClick={async () => {
                            const res = await onCheckRecord(rec);
                            setActiveResult({ url: rec.url, result: res });
                          }}
                          className="text-xs font-bold px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 disabled:opacity-40"
                        >
                          Check
                        </button>
                        {rec.indexStatus !== IndexCheckStatus.INDEXED && (
                          <button
                            type="button"
                            disabled={isBatchChecking}
                            onClick={() => onInstantIndex(rec.url, NotificationType.URL_UPDATED)}
                            className="text-xs font-bold px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-40"
                          >
                            Instant Index
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default IndexCheckerPanel;
