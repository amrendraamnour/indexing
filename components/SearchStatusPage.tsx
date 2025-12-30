import React, { useState } from 'react';

interface Props {
  onClose: () => void;
}

const SearchStatusPage: React.FC<Props> = ({ onClose }) => {
  const [clicks, setClicks] = useState<number | ''>('');
  const [impressions, setImpressions] = useState<number | ''>('');
  const [ctr, setCtr] = useState<number | ''>('');
  const [avgPosition, setAvgPosition] = useState<number | ''>('');

  const [urlToCheck, setUrlToCheck] = useState('');
  const [checkResult, setCheckResult] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const checkUrl = async () => {
    setCheckResult(null);
    if (!urlToCheck) return setCheckResult('Enter a URL to check');
    setLoading(true);
    try {
      const res = await fetch(urlToCheck, { method: 'GET' });
      if (res.ok) setCheckResult('Reachable — may be indexed (needs GSC to confirm)');
      else setCheckResult('Responded with non-OK status — likely not indexed');
    } catch (err) {
      setCheckResult('Unreachable (CORS or network issue) — cannot determine indexed status here');
    }
    setLoading(false);
  };

  return (
    <div className="max-w-4xl mx-auto mt-8 relative z-40">
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-xl font-bold">Search Status</h2>
        <div className="flex items-center space-x-2">
          <button onClick={onClose} className="px-4 py-2 bg-slate-100 rounded-xl">Close</button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
        <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200">
          <p className="text-slate-500 text-xs">Clicks</p>
          <input value={clicks} onChange={(e) => setClicks(e.target.value === '' ? '' : Number(e.target.value))} className="mt-2 w-full text-lg font-bold" placeholder="0" />
        </div>
        <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200">
          <p className="text-slate-500 text-xs">Impressions</p>
          <input value={impressions} onChange={(e) => setImpressions(e.target.value === '' ? '' : Number(e.target.value))} className="mt-2 w-full text-lg font-bold" placeholder="0" />
        </div>
        <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200">
          <p className="text-slate-500 text-xs">CTR</p>
          <input value={ctr} onChange={(e) => setCtr(e.target.value === '' ? '' : Number(e.target.value))} className="mt-2 w-full text-lg font-bold" placeholder="0.00%" />
        </div>
        <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200">
          <p className="text-slate-500 text-xs">Average Position</p>
          <input value={avgPosition} onChange={(e) => setAvgPosition(e.target.value === '' ? '' : Number(e.target.value))} className="mt-2 w-full text-lg font-bold" placeholder="0" />
        </div>
      </div>

      <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
        <h3 className="font-semibold mb-3">URL Inspector</h3>
        <p className="text-xs text-slate-500 mb-4">Check whether a URL is reachable. For definitive "indexed" status use Google Search Console API.</p>
        <div className="flex gap-2">
          <input className="flex-1 p-2 border rounded-lg" placeholder="https://example.com/page" value={urlToCheck} onChange={(e) => setUrlToCheck(e.target.value)} />
          <button onClick={checkUrl} disabled={loading} className="px-4 py-2 bg-indigo-600 text-white rounded-lg">{loading ? 'Checking...' : 'Check'}</button>
        </div>
        {checkResult && <div className="mt-4 p-3 bg-slate-50 border rounded-md text-sm">{checkResult}</div>}
      </div>
    </div>
  );
};

export default SearchStatusPage;
