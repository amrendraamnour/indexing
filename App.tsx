
import React, { useState, useEffect, useMemo, useRef } from 'react';
import Header from './components/Header';
import URLInput from './components/URLInput';
import StatsCard from './components/StatsCard';
import ConfigPanel from './components/ConfigPanel';
import { IndexingRequest, IndexingStatus, NotificationType, GSCCredentials, SearchPerformanceData } from './types';
import { submitToGSC, checkApiHealth, getAutoAccessToken, fetchSearchPerformance } from './services/gscService';
import { analyzeIndexingError } from './services/geminiService';
import { BarChart, Bar, Tooltip, ResponsiveContainer, Cell } from 'recharts';

const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'indexing' | 'performance'>('indexing');
  const [requests, setRequests] = useState<IndexingRequest[]>([]);
  const [performance, setPerformance] = useState<SearchPerformanceData | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [selectedRequest, setSelectedRequest] = useState<IndexingRequest | null>(null);
  const [aiAnalysis, setAiAnalysis] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [credentials, setCredentials] = useState<GSCCredentials | null>(null);
  const [apiHealth, setApiHealth] = useState<'healthy' | 'unhealthy' | 'checking'>('checking');
  const [siteUrl, setSiteUrl] = useState('');
  const [perfError, setPerfError] = useState<string | null>(null);
  const [queueNotice, setQueueNotice] = useState<string | null>(null);
  const stopBatchRef = useRef(false);

  const dailyLimit = 200; 
  const successfulToday = useMemo(() => 
    requests.filter(r => r.status === IndexingStatus.SUBMITTED).length, 
    [requests]
  );
  const pendingCount = useMemo(
    () => requests.filter((r) => r.status === IndexingStatus.PENDING).length,
    [requests]
  );
  const existingUrls = useMemo(() => requests.map((r) => r.url), [requests]);
  const quotaPercentage = Math.min((successfulToday / dailyLimit) * 100, 100);

  useEffect(() => {
    const saved = localStorage.getItem('gsc_credentials');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Object.keys(parsed).length > 0) {
        setCredentials(parsed);
      }
    } else {
      setShowConfig(true);
    }
  }, []);

  useEffect(() => {
    const verify = async () => {
      if (credentials?.access_token) {
        setApiHealth('checking');
        const isHealthy = await checkApiHealth(credentials);
        setApiHealth(isHealthy ? 'healthy' : 'unhealthy');
      } else {
        setApiHealth('unhealthy');
      }
    };
    verify();
  }, [credentials]);

  const loadPerformance = async () => {
    setPerfError(null);
    if (!siteUrl.trim()) {
      setPerfError("Please enter your verified Site URL (e.g., https://example.com/ or sc-domain:example.com)");
      return;
    }
    setIsAnalyzing(true);
    try {
      const data = await fetchSearchPerformance(siteUrl.trim(), credentials);
      setPerformance(data);
    } catch (e: any) {
      setPerfError(e.message || 'Failed to load Search Console performance data.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const configStatus = useMemo(() => {
    if (!credentials || Object.keys(credentials).length === 0) return 'none';
    const hasJson = !!credentials.client_email && !!credentials.private_key;
    const hasToken = !!credentials.access_token && credentials.access_token.length > 20;
    if (hasJson && hasToken) return 'full';
    if (hasJson || hasToken) return 'partial';
    return 'none';
  }, [credentials]);

  const saveConfig = (newConfig: GSCCredentials) => {
    setCredentials(newConfig);
    localStorage.setItem('gsc_credentials', JSON.stringify(newConfig));
  };

  const handleSync = async () => {
    if (credentials?.client_email && credentials?.private_key) {
      setApiHealth('checking');
      try {
        const token = await getAutoAccessToken(credentials);
        const updated = { ...credentials, access_token: token };
        saveConfig(updated);
      } catch (e) {
        setApiHealth('unhealthy');
      }
    }
  };

  const addUrls = (urls: string[]) => {
    const existingSet = new Set(requests.map((r) => r.url));
    const uniqueNew: string[] = [];
    let skipped = 0;

    for (const raw of urls) {
      const url = raw.trim();
      if (!url) continue;
      if (existingSet.has(url)) {
        skipped++;
        continue;
      }
      existingSet.add(url);
      uniqueNew.push(url);
    }

    if (uniqueNew.length > 0) {
      const now = Date.now();
      const newRequests: IndexingRequest[] = uniqueNew.map((url, idx) => ({
        id: `${now.toString(36)}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
        url,
        status: IndexingStatus.PENDING,
        timestamp: now,
        type: NotificationType.URL_UPDATED,
      }));
      setRequests((prev) => [...newRequests, ...prev]);
    }

    if (uniqueNew.length > 0 || skipped > 0) {
      const parts: string[] = [];
      if (uniqueNew.length > 0) parts.push(`Added ${uniqueNew.length} URL${uniqueNew.length === 1 ? '' : 's'} to queue`);
      if (skipped > 0) parts.push(`${skipped} duplicate${skipped === 1 ? '' : 's'} skipped`);
      setQueueNotice(parts.join(' • '));
    }
  };

  const processSingleRequest = async (request: IndexingRequest) => {
    setRequests((prev) =>
      prev.map((r) => (r.id === request.id ? { ...r, status: IndexingStatus.PROCESSING } : r))
    );

    const gscResult = await submitToGSC(request.url, request.type, credentials);
    const newStatus = gscResult.error ? IndexingStatus.FAILED : IndexingStatus.SUBMITTED;

    setRequests((prev) =>
      prev.map((r) => (r.id === request.id ? { ...r, status: newStatus, lastResponse: gscResult } : r))
    );

    if (selectedRequest?.id === request.id) {
      const updatedReq = { ...selectedRequest, status: newStatus, lastResponse: gscResult };
      setSelectedRequest(updatedReq);
      if (gscResult.error) {
        handleAiAnalysis(updatedReq);
      }
    }
  };

  const processIndexing = async (id: string) => {
    const request = requests.find((r) => r.id === id);
    if (!request) return;
    await processSingleRequest(request);
  };

  const processAllPending = async () => {
    const pending = requests.filter((r) => r.status === IndexingStatus.PENDING);
    if (pending.length === 0) return;

    stopBatchRef.current = false;
    setIsProcessing(true);
    setQueueNotice(null);

    try {
      for (const req of pending) {
        if (stopBatchRef.current) break;
        await processSingleRequest(req);
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const stopBatchIndexing = () => {
    stopBatchRef.current = true;
  };

  const removeRequest = (id: string) => {
    setRequests((prev) => prev.filter((r) => r.id !== id));
    if (selectedRequest?.id === id) {
      setSelectedRequest(null);
      setAiAnalysis(null);
    }
  };

  const clearQueue = () => {
    if (isProcessing) return;
    setRequests([]);
    setSelectedRequest(null);
    setAiAnalysis(null);
    setQueueNotice(null);
  };

  const handleAiAnalysis = async (req: IndexingRequest) => {
    if (!req.lastResponse?.error) return;
    setIsAnalyzing(true);
    setAiAnalysis(null);
    const analysis = await analyzeIndexingError(req.lastResponse.error.message, req.url);
    setAiAnalysis(analysis);
    setIsAnalyzing(false);
  };

  const chartData = [
    { name: 'Pending', value: requests.filter(r => r.status === IndexingStatus.PENDING).length, color: '#94a3b8' },
    { name: 'Success', value: requests.filter(r => r.status === IndexingStatus.SUBMITTED).length, color: '#22c55e' },
    { name: 'Failed', value: requests.filter(r => r.status === IndexingStatus.FAILED).length, color: '#ef4444' },
  ];

  const totalClicks = performance?.rows?.reduce((acc, r) => acc + r.clicks, 0) || 0;
  const totalImps = performance?.rows?.reduce((acc, r) => acc + r.impressions, 0) || 0;

  return (
    <div className="min-h-screen bg-slate-50 pb-12">
      <Header onOpenSettings={() => setShowConfig(true)} configStatus={configStatus} />
      
      {showConfig && (
        <ConfigPanel initialConfig={credentials} onSave={saveConfig} onClose={() => setShowConfig(false)} />
      )}

      <main className="max-w-7xl mx-auto px-4 mt-8">
        <div className="flex space-x-1 bg-slate-200/50 p-1 rounded-xl w-fit mb-8 border border-slate-200">
          <button 
            onClick={() => setActiveTab('indexing')}
            className={`px-6 py-2 rounded-lg text-sm font-bold transition-all ${activeTab === 'indexing' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
          >
            Bulk Indexing
          </button>
          <button 
            onClick={() => setActiveTab('performance')}
            className={`px-6 py-2 rounded-lg text-sm font-bold transition-all ${activeTab === 'performance' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
          >
            Search Analytics
          </button>
        </div>

        {activeTab === 'indexing' ? (
          <>
            <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 mb-8">
              <div className="lg:col-span-3 grid grid-cols-1 md:grid-cols-3 gap-6">
                <StatsCard label="Queue Total" value={requests.length} icon={<svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 10h16M4 14h16M4 18h16" /></svg>} />
                <StatsCard label="Today's Quota" value={`${successfulToday} / ${dailyLimit}`} icon={<svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>} />
                <StatsCard label="Failures" value={requests.filter(r => r.status === IndexingStatus.FAILED).length} icon={<svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>} />
              </div>
              
              <div className="bg-slate-900 rounded-xl p-5 text-white shadow-xl flex flex-col justify-between border border-slate-800">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Account Access</span>
                  <div className="flex items-center space-x-1">
                     <span className="text-[9px] text-slate-500 font-medium italic">Performance Scope Active</span>
                     <div className={`w-2 h-2 rounded-full ${apiHealth === 'healthy' ? 'bg-green-400' : apiHealth === 'checking' ? 'bg-amber-400 animate-pulse' : 'bg-red-400'}`}></div>
                  </div>
                </div>
                
                <div className="mt-2 mb-4">
                  <p className="text-[11px] font-mono truncate text-indigo-300">{credentials?.client_email || 'Not Connected'}</p>
                  <div className="mt-3">
                    <div className="flex justify-between text-[9px] text-slate-500 mb-1 uppercase font-bold tracking-tighter">
                      <span>Daily Quota Use</span>
                      <span>{Math.round(quotaPercentage)}%</span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                      <div className="h-full bg-indigo-500 transition-all duration-500 ease-out" style={{ width: `${quotaPercentage}%` }}></div>
                    </div>
                  </div>
                </div>

                <button onClick={handleSync} className="w-full py-2 bg-slate-800 hover:bg-slate-700 rounded-lg text-[11px] font-bold transition-all border border-slate-700 flex items-center justify-center space-x-2">
                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                  <span>Refresh Access</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
              <div className="lg:col-span-1 space-y-8">
                <URLInput onAddUrls={addUrls} isProcessing={isProcessing} existingUrls={existingUrls} />
                <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-slate-400 mb-6 text-center">Batch Performance</h2>
                  <div className="h-48">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartData}>
                        <Tooltip cursor={{ fill: 'transparent' }} />
                        <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                          {chartData.map((entry, index) => (
                            <Cell key={`cell-${index}`} fill={entry.color} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-2 bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                <div className="p-6 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 bg-slate-50/30">
                  <div>
                    <h2 className="text-lg font-semibold text-slate-800">Queue Management</h2>
                    {queueNotice && (
                      <p className="text-xs text-emerald-700 mt-0.5 font-medium">{queueNotice}</p>
                    )}
                  </div>
                  <div className="flex items-center space-x-2">
                    {isProcessing ? (
                      <button
                        type="button"
                        onClick={stopBatchIndexing}
                        className="text-xs bg-red-600 hover:bg-red-700 text-white font-bold px-4 py-2 rounded-xl transition-all shadow-sm"
                      >
                        Stop Batch
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={pendingCount === 0}
                        onClick={processAllPending}
                        className="text-xs bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-4 py-2 rounded-xl disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-sm"
                      >
                        Index All Pending ({pendingCount})
                      </button>
                    )}
                    {requests.length > 0 && (
                      <button
                        type="button"
                        disabled={isProcessing}
                        onClick={clearQueue}
                        className="text-xs bg-white hover:bg-slate-100 text-slate-600 font-semibold px-3 py-2 rounded-xl border border-slate-200 disabled:opacity-40 transition-all"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="bg-slate-50 text-slate-500 uppercase text-[10px] font-bold tracking-wider">
                        <th className="px-6 py-4">URL</th>
                        <th className="px-6 py-4">Status</th>
                        <th className="px-6 py-4">API Code</th>
                        <th className="px-6 py-4 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {requests.length === 0 ? (
                        <tr><td colSpan={4} className="px-6 py-12 text-center text-slate-400 italic">No URLs in queue. Paste URLs or fetch posts from a sitemap to get started.</td></tr>
                      ) : (
                        requests.map((request) => (
                          <tr key={request.id} className={`hover:bg-slate-50 transition-colors cursor-pointer ${selectedRequest?.id === request.id ? 'bg-indigo-50/50' : ''}`} onClick={() => { setSelectedRequest(request); if (request.lastResponse?.error) handleAiAnalysis(request); else { setAiAnalysis(null); setIsAnalyzing(false); } }}>
                            <td className="px-6 py-4 max-w-xs truncate text-sm font-medium text-slate-700" title={request.url}>{request.url}</td>
                            <td className="px-6 py-4"><StatusBadge status={request.status} /></td>
                            <td className="px-6 py-4 font-mono text-[10px]">{request.lastResponse?.error?.code || (request.lastResponse ? '200' : '---')}</td>
                            <td className="px-6 py-4 text-right">
                              <div className="inline-flex items-center space-x-2">
                                <button
                                  disabled={isProcessing || request.status === IndexingStatus.SUBMITTED || request.status === IndexingStatus.PROCESSING}
                                  onClick={(e) => { e.stopPropagation(); processIndexing(request.id); }}
                                  className="text-xs bg-indigo-600 text-white font-bold px-3.5 py-2 rounded-xl disabled:opacity-20 hover:bg-indigo-700 transition-all shadow-sm"
                                >
                                  Index Now
                                </button>
                                <button
                                  type="button"
                                  disabled={request.status === IndexingStatus.PROCESSING}
                                  onClick={(e) => { e.stopPropagation(); removeRequest(request.id); }}
                                  title="Remove from queue"
                                  className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg hover:bg-red-50 disabled:opacity-20 transition-colors"
                                >
                                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                  </svg>
                                </button>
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
          </>
        ) : (
          <div className="space-y-8 animate-in fade-in duration-500">
            <div className="bg-white p-8 rounded-2xl shadow-sm border border-slate-200">
              <div className="max-w-xl mx-auto space-y-4">
                <h3 className="text-center font-bold text-slate-800 text-lg">GSC Performance Insights</h3>
                <p className="text-center text-xs text-slate-500 mb-6">Enter your site URL to fetch top keywords and indexed performance data.</p>
                <div className="flex space-x-2">
                  <input 
                    type="text" 
                    placeholder="https://example.com/ or sc-domain:example.com" 
                    value={siteUrl} 
                    onChange={(e) => { setSiteUrl(e.target.value); if (perfError) setPerfError(null); }}
                    className="flex-1 p-3 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button 
                    onClick={loadPerformance}
                    disabled={isAnalyzing}
                    className="bg-indigo-600 text-white px-6 py-3 rounded-xl font-bold text-sm hover:bg-indigo-700 disabled:opacity-50 transition-all flex items-center space-x-2"
                  >
                    {isAnalyzing ? <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></div> : <span>Fetch Data</span>}
                  </button>
                </div>
                {perfError && (
                  <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg p-3">{perfError}</p>
                )}
              </div>
            </div>

            {performance && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                <div className="lg:col-span-1 space-y-6">
                  <StatsCard label="Last 30D Clicks" value={totalClicks} icon={<svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></svg>} />
                  <StatsCard label="Last 30D Impressions" value={totalImps} icon={<svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 3.055A9.001 9.001 0 1020.945 13H11V3.055z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20.488 9H15V3.512A9.025 9.025 0 0120.488 9z" /></svg>} />
                  <div className="bg-indigo-900 rounded-2xl p-6 text-white">
                    <h4 className="text-[10px] font-bold uppercase tracking-widest text-indigo-400 mb-4">Top 5 Queries (Keywords)</h4>
                    <div className="space-y-4">
                      {performance.rows?.slice(0, 5).map((row, idx) => (
                        <div key={idx} className="flex justify-between items-end border-b border-indigo-800/50 pb-2">
                          <div>
                            <p className="text-sm font-bold truncate max-w-[150px]">{row.keys[0]}</p>
                            <p className="text-[10px] text-indigo-400">Avg Pos: {row.position.toFixed(1)}</p>
                          </div>
                          <div className="text-right">
                            <p className="text-xs font-bold">{row.clicks} Clicks</p>
                            <p className="text-[9px] text-indigo-400">{(row.ctr * 100).toFixed(1)}% CTR</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="lg:col-span-2 bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
                  <div className="p-6 border-b border-slate-100 bg-slate-50/50">
                    <h3 className="text-lg font-bold text-slate-800">Search Queries Breakdown</h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-slate-50 text-[10px] uppercase font-bold text-slate-500">
                        <tr>
                          <th className="px-6 py-4">Keyword</th>
                          <th className="px-6 py-4">Clicks</th>
                          <th className="px-6 py-4">Imps</th>
                          <th className="px-6 py-4">CTR</th>
                          <th className="px-6 py-4 text-right">Position</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {performance.rows?.map((row, idx) => (
                          <tr key={idx} className="hover:bg-slate-50 transition-colors">
                            <td className="px-6 py-4 font-medium text-slate-700">{row.keys[0]}</td>
                            <td className="px-6 py-4">{row.clicks}</td>
                            <td className="px-6 py-4">{row.impressions}</td>
                            <td className="px-6 py-4">{(row.ctr * 100).toFixed(2)}%</td>
                            <td className="px-6 py-4 text-right font-mono text-indigo-600">{row.position.toFixed(1)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {selectedRequest && activeTab === 'indexing' && (
          <div className="mt-8 grid grid-cols-1 lg:grid-cols-2 gap-8 animate-in fade-in slide-in-from-bottom-4 duration-300">
            <div className="bg-slate-900 rounded-2xl shadow-2xl overflow-hidden border border-slate-800">
              <div className="bg-slate-800 p-4 flex items-center justify-between border-b border-slate-700">
                <h3 className="text-slate-400 text-[10px] font-mono uppercase tracking-widest">RAW_TRANSACTION_{selectedRequest.id}.json</h3>
                <button onClick={() => setSelectedRequest(null)} className="text-slate-500 hover:text-white transition-colors">
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
              </div>
              <div className="p-8 font-mono text-[11px] overflow-auto max-h-96">
                <pre className="text-emerald-400/90 leading-relaxed">
                  {JSON.stringify({
                    request: { url: selectedRequest.url, type: selectedRequest.type },
                    api_response: selectedRequest.lastResponse || "PENDING"
                  }, null, 2)}
                </pre>
              </div>
            </div>

            <div className="bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden">
              <div className="bg-indigo-50 p-4 border-b border-indigo-100 flex items-center space-x-2">
                <svg className="w-4 h-4 text-indigo-600" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clipRule="evenodd" /></svg>
                <h3 className="text-indigo-900 text-xs font-bold uppercase tracking-wider">AI SEO Insights</h3>
              </div>
              <div className="p-8">
                {isAnalyzing ? (
                  <div className="flex flex-col items-center justify-center space-y-4 py-12">
                    <div className="w-12 h-12 border-4 border-indigo-100 border-t-indigo-600 rounded-full animate-spin"></div>
                    <p className="text-sm text-slate-500 animate-pulse">Gemini is analyzing technical logs...</p>
                  </div>
                ) : aiAnalysis ? (
                  <div className="prose prose-sm prose-slate max-w-none">
                    <div className="bg-slate-50 p-6 rounded-xl border border-slate-100 text-slate-700 leading-relaxed whitespace-pre-wrap text-sm italic">
                      {aiAnalysis}
                    </div>
                  </div>
                ) : (
                  <div className="text-center py-20 text-slate-400">
                    <svg className="w-12 h-12 mx-auto mb-4 opacity-20" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" /></svg>
                    <p className="text-sm">Select a transaction to view AI root-cause analysis.</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};

const StatusBadge: React.FC<{ status: IndexingStatus }> = ({ status }) => {
  const styles = {
    [IndexingStatus.PENDING]: 'bg-slate-100 text-slate-600 border-slate-200',
    [IndexingStatus.SUBMITTED]: 'bg-green-100 text-green-700 border-green-200',
    [IndexingStatus.FAILED]: 'bg-red-100 text-red-700 border-red-200',
    [IndexingStatus.PROCESSING]: 'bg-indigo-100 text-indigo-700 border-indigo-200 animate-pulse',
  };
  return <span className={`text-[10px] font-bold px-2 py-1 rounded-full border ${styles[status]} uppercase tracking-tight`}>{status}</span>;
};

export default App;
