import React, { useState, useMemo, useEffect } from 'react';
import { SitemapFetchResult, SitemapUrlEntry } from '../types';
import { fetchSitemapUrls } from '../services/sitemapService';

interface URLInputProps {
  onAddUrls: (urls: string[], instantIndex?: boolean) => void;
  isProcessing: boolean;
  existingUrls?: string[];
  savedSitemapUrl?: string;
  onSitemapUrlUsed?: (url: string) => void;
}

const LAST_SITEMAP_STORAGE_KEY = 'gsc_last_sitemap_url';

function formatLastMod(lastmod?: string): string | null {
  if (!lastmod) return null;
  const parsed = Date.parse(lastmod);
  if (Number.isNaN(parsed)) return lastmod.slice(0, 10);
  return new Date(parsed).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function getDisplayPath(urlStr: string): string {
  try {
    const u = new URL(urlStr);
    return u.pathname + u.search || '/';
  } catch {
    return urlStr;
  }
}

function isLikelyPostSitemap(loc: string): boolean {
  return /post|blog|article|news|story|stories/i.test(loc);
}

const URLInput: React.FC<URLInputProps> = ({
  onAddUrls,
  isProcessing,
  existingUrls = [],
  savedSitemapUrl,
  onSitemapUrlUsed,
}) => {
  const [mode, setMode] = useState<'sitemap' | 'manual'>('sitemap');
  const [inputValue, setInputValue] = useState('');

  // Sitemap state
  const [sitemapUrl, setSitemapUrl] = useState('');
  const [isFetchingSitemap, setIsFetchingSitemap] = useState(false);
  const [sitemapError, setSitemapError] = useState<string | null>(null);
  const [sitemapResult, setSitemapResult] = useState<SitemapFetchResult | null>(null);
  const [filterText, setFilterText] = useState('');
  const [sortByNewest, setSortByNewest] = useState(true);
  const [selectedUrls, setSelectedUrls] = useState<Set<string>>(new Set());

  const existingUrlSet = useMemo(() => new Set(existingUrls), [existingUrls]);

  useEffect(() => {
    if (savedSitemapUrl) {
      setSitemapUrl(savedSitemapUrl);
      return;
    }
    try {
      const saved = localStorage.getItem(LAST_SITEMAP_STORAGE_KEY);
      if (saved) setSitemapUrl(saved);
    } catch {
      // Ignore storage access errors
    }
  }, [savedSitemapUrl]);

  const parseManualUrls = (): string[] =>
    inputValue
      .split('\n')
      .map((url) => url.trim())
      .filter((url) => url.length > 0 && /^https?:\/\//i.test(url));

  const handleManualSubmit = (e: React.FormEvent, instantIndex = false) => {
    e.preventDefault();
    const urls = parseManualUrls();
    if (urls.length > 0) {
      onAddUrls(urls, instantIndex);
      setInputValue('');
    }
  };

  const runSitemapFetch = async (targetUrl: string, expandIndex = false) => {
    const trimmed = targetUrl.trim();
    if (!trimmed) {
      setSitemapError('Enter a sitemap URL (e.g., https://example.com/sitemap.xml).');
      return;
    }

    setIsFetchingSitemap(true);
    setSitemapError(null);
    setSelectedUrls(new Set());

    try {
      try {
        localStorage.setItem(LAST_SITEMAP_STORAGE_KEY, trimmed);
      } catch {
        // Ignore storage errors
      }
      onSitemapUrlUsed?.(trimmed);

      const result = await fetchSitemapUrls(trimmed, { expandIndex, maxSubSitemaps: 5, maxUrls: 1000 });
      setSitemapResult(result);

      if (result.urls.length > 0) {
        const freshUrls = result.urls
          .map((u) => u.loc)
          .filter((loc) => !existingUrlSet.has(loc));
        setSelectedUrls(new Set(freshUrls.slice(0, 50)));
      }
    } catch (err: unknown) {
      setSitemapError(err instanceof Error ? err.message : 'Failed to fetch sitemap.');
      setSitemapResult(null);
    } finally {
      setIsFetchingSitemap(false);
    }
  };

  const handleSitemapSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runSitemapFetch(sitemapUrl, false);
  };

  const filteredEntries = useMemo<SitemapUrlEntry[]>(() => {
    if (!sitemapResult?.urls.length) return [];
    const query = filterText.trim().toLowerCase();

    const matching = query
      ? sitemapResult.urls.filter(
          (entry) =>
            entry.loc.toLowerCase().includes(query) ||
            (entry.title && entry.title.toLowerCase().includes(query))
        )
      : [...sitemapResult.urls];

    if (sortByNewest) {
      matching.sort((a, b) => {
        const timeA = a.lastmod ? Date.parse(a.lastmod) : NaN;
        const timeB = b.lastmod ? Date.parse(b.lastmod) : NaN;
        const validA = !Number.isNaN(timeA);
        const validB = !Number.isNaN(timeB);
        if (validA && validB) return timeB - timeA;
        if (validA) return -1;
        if (validB) return 1;
        return 0;
      });
    }

    return matching;
  }, [sitemapResult, filterText, sortByNewest]);

  const toggleUrl = (loc: string) => {
    setSelectedUrls((prev) => {
      const next = new Set(prev);
      if (next.has(loc)) {
        next.delete(loc);
      } else {
        next.add(loc);
      }
      return next;
    });
  };

  const selectFiltered = (limit?: number) => {
    const candidates = filteredEntries
      .map((entry) => entry.loc)
      .filter((loc) => !existingUrlSet.has(loc));
    setSelectedUrls(new Set(typeof limit === 'number' ? candidates.slice(0, limit) : candidates));
  };

  const handleAddSelected = (instantIndex = false) => {
    const toAdd = filteredEntries
      .map((entry) => entry.loc)
      .filter((loc) => selectedUrls.has(loc) && !existingUrlSet.has(loc));

    if (toAdd.length > 0) {
      onAddUrls(toAdd, instantIndex);
      setSelectedUrls((prev) => {
        const next = new Set(prev);
        toAdd.forEach((loc) => next.delete(loc));
        return next;
      });
    }
  };

  const selectedReadyCount = useMemo(() => {
    let count = 0;
    for (const entry of filteredEntries) {
      if (selectedUrls.has(entry.loc) && !existingUrlSet.has(entry.loc)) {
        count++;
      }
    }
    return count;
  }, [filteredEntries, selectedUrls, existingUrlSet]);

  return (
    <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-lg font-semibold text-slate-800">Import URLs</h2>
      </div>

      <div className="grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-lg mb-4">
        <button
          type="button"
          onClick={() => setMode('sitemap')}
          className={`py-1.5 px-3 rounded-md text-xs font-bold transition-all flex items-center justify-center space-x-1.5 ${
            mode === 'sitemap'
              ? 'bg-white text-indigo-600 shadow-sm'
              : 'text-slate-500 hover:text-slate-700'
          }`}
        >
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21 3.582-4 8-4s8 1.79 8 4"
            />
          </svg>
          <span>Sitemap URL</span>
        </button>
        <button
          type="button"
          onClick={() => setMode('manual')}
          className={`py-1.5 px-3 rounded-md text-xs font-bold transition-all flex items-center justify-center space-x-1.5 ${
            mode === 'manual'
              ? 'bg-white text-indigo-600 shadow-sm'
              : 'text-slate-500 hover:text-slate-700'
          }`}
        >
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h7" />
          </svg>
          <span>Manual URLs</span>
        </button>
      </div>

      {mode === 'manual' ? (
        <form onSubmit={(e) => handleManualSubmit(e, false)} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-600 mb-1">
              Enter URLs (One per line)
            </label>
            <textarea
              className="w-full h-32 p-3 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-all resize-none"
              placeholder={'https://example.com/page1\nhttps://example.com/page2'}
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              disabled={isProcessing}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="submit"
              disabled={isProcessing || !inputValue.trim()}
              className="bg-slate-900 hover:bg-slate-800 text-white font-semibold py-2.5 rounded-lg text-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center space-x-1.5 shadow-sm"
            >
              <span>Add to Queue</span>
            </button>
            <button
              type="button"
              disabled={isProcessing || !inputValue.trim()}
              onClick={(e) => handleManualSubmit(e, true)}
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-semibold py-2.5 rounded-lg text-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center space-x-1.5 shadow-sm"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
              </svg>
              <span>Instant Index</span>
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          <form onSubmit={handleSitemapSubmit} className="space-y-3">
            <div>
              <label className="block text-sm font-medium text-slate-600 mb-1">
                Sitemap or Post Sitemap URL
              </label>
              <input
                type="text"
                inputMode="url"
                className="w-full p-2.5 text-sm border border-slate-200 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none transition-all"
                placeholder="https://example.com/post-sitemap.xml"
                value={sitemapUrl}
                onChange={(e) => {
                  setSitemapUrl(e.target.value);
                  if (sitemapError) setSitemapError(null);
                }}
                disabled={isFetchingSitemap || isProcessing}
              />
              <p className="mt-1 text-[11px] text-slate-400">
                Supports XML sitemaps, sitemap indexes (Yoast/RankMath), .xml.gz, and RSS/Atom feeds.
              </p>
            </div>
            <button
              type="submit"
              disabled={isFetchingSitemap || isProcessing || !sitemapUrl.trim()}
              className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-semibold py-2.5 rounded-lg text-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center space-x-2 shadow-sm"
            >
              {isFetchingSitemap ? (
                <>
                  <svg className="animate-spin h-4 w-4 text-white" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                    />
                  </svg>
                  <span>Fetching Posts...</span>
                </>
              ) : (
                <>
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                  </svg>
                  <span>Fetch Posts from Sitemap</span>
                </>
              )}
            </button>
          </form>

          {sitemapError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              {sitemapError}
            </div>
          )}

          {/* Sitemap Index selector */}
          {sitemapResult && sitemapResult.kind === 'sitemapindex' && sitemapResult.urls.length === 0 && (
            <div className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50/50">
              <div className="p-3 bg-slate-100/80 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <p className="text-xs font-bold text-slate-800">
                    Sitemap Index ({sitemapResult.sitemaps.length})
                  </p>
                  <p className="text-[11px] text-slate-500">Pick a sub-sitemap or fetch posts from all</p>
                </div>
                <button
                  type="button"
                  disabled={isFetchingSitemap}
                  onClick={() => runSitemapFetch(sitemapResult.sourceUrl, true)}
                  className="text-[11px] font-bold bg-indigo-600 hover:bg-indigo-700 text-white px-2.5 py-1.5 rounded-lg transition-colors disabled:opacity-50 shrink-0"
                >
                  Fetch All
                </button>
              </div>
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-200/70">
                {sitemapResult.sitemaps.map((sub) => {
                  const isPostMap = isLikelyPostSitemap(sub.loc);
                  return (
                    <button
                      key={sub.loc}
                      type="button"
                      disabled={isFetchingSitemap}
                      onClick={() => {
                        setSitemapUrl(sub.loc);
                        runSitemapFetch(sub.loc, false);
                      }}
                      className="w-full text-left px-3 py-2.5 hover:bg-indigo-50/60 transition-colors flex items-center justify-between gap-2 group"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center space-x-1.5">
                          <span className="text-xs font-medium text-slate-700 group-hover:text-indigo-700 truncate">
                            {getDisplayPath(sub.loc)}
                          </span>
                          {isPostMap && (
                            <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 shrink-0">
                              Posts
                            </span>
                          )}
                        </div>
                        {sub.lastmod && (
                          <p className="text-[10px] text-slate-400 mt-0.5">
                            Updated {formatLastMod(sub.lastmod)}
                          </p>
                        )}
                      </div>
                      <svg
                        className="w-4 h-4 text-slate-400 group-hover:text-indigo-600 shrink-0"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                      </svg>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Fetched URLs Selector */}
          {sitemapResult && sitemapResult.urls.length > 0 && (
            <div className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50/40">
              <div className="p-3 bg-slate-50 border-b border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">
                    {filteredEntries.length} {filteredEntries.length === 1 ? 'post' : 'posts'} found
                    {sitemapResult.truncated ? ' (capped)' : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSortByNewest((prev) => !prev)}
                    className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800"
                  >
                    {sortByNewest ? 'Sort: Newest' : 'Sort: Sitemap order'}
                  </button>
                </div>

                <input
                  type="text"
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                  placeholder="Filter posts (e.g. /blog/, /2026/, keyword)..."
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                />

                <div className="flex items-center justify-between text-[11px]">
                  <div className="flex items-center space-x-2">
                    <button type="button" onClick={() => selectFiltered()} className="text-indigo-600 hover:underline font-medium">
                      All
                    </button>
                    <button type="button" onClick={() => selectFiltered(10)} className="text-indigo-600 hover:underline font-medium">
                      Top 10
                    </button>
                    <button type="button" onClick={() => selectFiltered(50)} className="text-indigo-600 hover:underline font-medium">
                      Top 50
                    </button>
                    <button type="button" onClick={() => setSelectedUrls(new Set())} className="text-slate-500 hover:underline font-medium">
                      None
                    </button>
                  </div>
                  <span className="text-slate-500 font-medium">{selectedReadyCount} selected</span>
                </div>
              </div>

              <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 bg-white">
                {filteredEntries.length === 0 ? (
                  <p className="p-4 text-center text-xs text-slate-400 italic">
                    No posts match "{filterText}".
                  </p>
                ) : (
                  filteredEntries.map((entry) => {
                    const alreadyQueued = existingUrlSet.has(entry.loc);
                    const checked = !alreadyQueued && selectedUrls.has(entry.loc);
                    const formattedDate = formatLastMod(entry.lastmod);

                    return (
                      <label
                        key={entry.loc}
                        className={`flex items-start space-x-2.5 px-3 py-2 text-xs transition-colors ${
                          alreadyQueued ? 'opacity-55 bg-slate-50 cursor-default' : 'hover:bg-indigo-50/40 cursor-pointer'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={alreadyQueued}
                          onChange={() => toggleUrl(entry.loc)}
                          className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                        />
                        <div className="min-w-0 flex-1">
                          {entry.title && (
                            <p className="font-semibold text-slate-800 truncate">{entry.title}</p>
                          )}
                          <p className="text-slate-600 truncate font-mono text-[11px]" title={entry.loc}>
                            {getDisplayPath(entry.loc)}
                          </p>
                          <div className="flex items-center space-x-2 mt-0.5">
                            {formattedDate && (
                              <span className="text-[10px] text-slate-400">{formattedDate}</span>
                            )}
                            {alreadyQueued && (
                              <span className="text-[9px] font-bold uppercase px-1.5 py-0.2 bg-slate-200 text-slate-600 rounded">
                                Saved
                              </span>
                            )}
                          </div>
                        </div>
                      </label>
                    );
                  })
                )}
              </div>

              {sitemapResult.subSitemapErrors.length > 0 && (
                <div className="px-3 py-2 bg-amber-50 border-t border-amber-200 text-[11px] text-amber-800">
                  {sitemapResult.subSitemapErrors.length} child sitemap(s) could not be fetched.
                </div>
              )}

              <div className="p-3 bg-slate-50 border-t border-slate-200 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isProcessing || selectedReadyCount === 0}
                  onClick={() => handleAddSelected(false)}
                  className="bg-slate-900 hover:bg-slate-800 text-white font-semibold py-2 rounded-lg text-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed shadow-sm"
                >
                  Save ({selectedReadyCount})
                </button>
                <button
                  type="button"
                  disabled={isProcessing || selectedReadyCount === 0}
                  onClick={() => handleAddSelected(true)}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold py-2 rounded-lg text-xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center space-x-1 shadow-sm"
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                  </svg>
                  <span>Instant Index ({selectedReadyCount})</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default URLInput;
