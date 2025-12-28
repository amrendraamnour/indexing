
import React, { useState, useEffect, useMemo } from 'react';
import Header from './components/Header';
import URLInput from './components/URLInput';
import StatsCard from './components/StatsCard';
import ConfigPanel from './components/ConfigPanel';
import { IndexingRequest, IndexingStatus, NotificationType, GSCCredentials } from './types';
import { submitToGSC } from './services/gscService';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts';

const App: React.FC = () => {
  const [requests, setRequests] = useState<IndexingRequest[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [selectedRequest, setSelectedRequest] = useState<IndexingRequest | null>(null);
  const [showConfig, setShowConfig] = useState(false);
  const [credentials, setCredentials] = useState<GSCCredentials | null>(null);

  useEffect(() => {
    const saved = localStorage.getItem('gsc_credentials');
    if (saved) {
      const parsed = JSON.parse(saved);
      // Ensure it's not an empty object
      if (Object.keys(parsed).length > 0) {
        setCredentials(parsed);
      }
    } else {
      setShowConfig(true);
    }
  }, []);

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

  const addUrls = (urls: string[]) => {
    const newRequests: IndexingRequest[] = urls.map(url => ({
      id: Math.random().toString(36).substr(2, 9),
      url,
      status: IndexingStatus.PENDING,
      timestamp: Date.now(),
      type: NotificationType.URL_UPDATED
    }));
    setRequests(prev => [...newRequests, ...prev]);
  };

  const processIndexing = async (id: string) => {
    setRequests(prev => prev.map(r => r.id === id ? { ...r, status: IndexingStatus.PROCESSING } : r));
    const request = requests.find(r => r.id === id);
    if (!request) return;

    const gscResult = await submitToGSC(request.url, request.type, credentials);
    const newStatus = gscResult.error ? IndexingStatus.FAILED : IndexingStatus.SUBMITTED;

    setRequests(prev => prev.map(r => r.id === id ? { ...r, status: newStatus, lastResponse: gscResult } : r));

    if (selectedRequest?.id === id) {
      setSelectedRequest(prev => prev ? { ...prev, status: newStatus, lastResponse: gscResult } : null);
    }
  };

  const chartData = [
    { name: 'Pending', value: requests.filter(r => r.status === IndexingStatus.PENDING).length, color: '#94a3b8' },
    { name: 'Submitted', value: requests.filter(r => r.status === IndexingStatus.SUBMITTED).length, color: '#22c55e' },
    { name: 'Failed', value: requests.filter(r => r.status === IndexingStatus.FAILED).length, color: '#ef4444' },
  ];

  return (
    <div className="min-h-screen bg-slate-50 pb-12">
      <Header onOpenSettings={() => setShowConfig(true)} configStatus={configStatus} />
      
      {showConfig && (
        <ConfigPanel initialConfig={credentials} onSave={saveConfig} onClose={() => setShowConfig(false)} />
      )}

      <main className="max-w-7xl mx-auto px-4 mt-8">
        {configStatus === 'partial' && (
          <div className="mb-8 p-6 bg-white border-2 border-amber-200 rounded-2xl flex items-center justify-between shadow-sm animate-pulse">
            <div className="flex items-center space-x-4">
              <div className="p-3 bg-amber-100 text-amber-600 rounded-xl">
                <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" /></svg>
              </div>
              <div>
                <p className="text-sm font-bold text-slate-800">Token Required</p>
                <p className="text-xs text-slate-500 mt-0.5">Your JSON Identity is loaded, but Google requires a <span className="font-mono text-indigo-600">Short-lived Access Token</span> to start indexing.</p>
              </div>
            </div>
            <button onClick={() => setShowConfig(true)} className="px-6 py-2 bg-amber-600 text-white text-xs font-bold rounded-xl hover:bg-amber-700 shadow-lg shadow-amber-100 transition-all">Generate Token</button>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-8">
          <StatsCard label="Queue" value={requests.length} icon={<svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 10h16M4 14h16M4 18h16" /></svg>} />
          <StatsCard label="Submitted" value={requests.filter(r => r.status === IndexingStatus.SUBMITTED).length} icon={<svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>} />
          <StatsCard label="Failed" value={requests.filter(r => r.status === IndexingStatus.FAILED).length} icon={<svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>} />
          <StatsCard label="Project" value={credentials?.project_id || '---'} icon={<svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" /></svg>} />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          <div className="lg:col-span-1 space-y-8">
            <URLInput onAddUrls={addUrls} isProcessing={isProcessing} />
            <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
              <h2 className="text-sm font-bold uppercase tracking-wider text-slate-400 mb-6 text-center">Batch Stats</h2>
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
            <div className="p-6 border-b border-slate-100 flex items-center justify-between bg-slate-50/30">
              <h2 className="text-lg font-semibold text-slate-800">Queue Management</h2>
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
                    <tr><td colSpan={4} className="px-6 py-12 text-center text-slate-400 italic">No URLs in queue.</td></tr>
                  ) : (
                    requests.map((request) => (
                      <tr key={request.id} className={`hover:bg-slate-50 transition-colors cursor-pointer ${selectedRequest?.id === request.id ? 'bg-indigo-50/50' : ''}`} onClick={() => setSelectedRequest(request)}>
                        <td className="px-6 py-4 max-w-xs truncate text-sm font-medium text-slate-700">{request.url}</td>
                        <td className="px-6 py-4"><StatusBadge status={request.status} /></td>
                        <td className="px-6 py-4 font-mono text-[10px]">{request.lastResponse?.error?.code || (request.lastResponse ? '200' : '---')}</td>
                        <td className="px-6 py-4 text-right">
                          <button 
                            disabled={request.status === IndexingStatus.SUBMITTED || request.status === IndexingStatus.PROCESSING} 
                            onClick={(e) => { e.stopPropagation(); processIndexing(request.id); }} 
                            className="text-xs bg-indigo-600 text-white font-bold px-4 py-2 rounded-xl disabled:opacity-20 hover:bg-indigo-700 transition-all shadow-md"
                          >
                            Index Now
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {selectedRequest && (
          <div className="mt-8 bg-slate-900 rounded-2xl shadow-2xl overflow-hidden border border-slate-800">
            <div className="bg-slate-800 p-4 flex items-center justify-between border-b border-slate-700">
              <h3 className="text-slate-400 text-[10px] font-mono uppercase tracking-widest">HTTP_TRANSACTION_{selectedRequest.id}.json</h3>
              <button onClick={() => setSelectedRequest(null)} className="text-slate-500 hover:text-white transition-colors">
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
            <div className="p-8 font-mono text-xs overflow-auto max-h-96">
              <pre className="text-emerald-400/90 leading-relaxed">
                {JSON.stringify({
                  request: { url: selectedRequest.url, type: selectedRequest.type },
                  api_response: selectedRequest.lastResponse || "PENDING"
                }, null, 2)}
              </pre>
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
