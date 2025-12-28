
import React, { useState, useEffect } from 'react';
import { GSCCredentials } from '../types';
import { getAutoAccessToken } from '../services/gscService';

interface ConfigPanelProps {
  onSave: (config: GSCCredentials) => void;
  onClose: () => void;
  initialConfig: GSCCredentials | null;
}

const ConfigPanel: React.FC<ConfigPanelProps> = ({ onSave, onClose, initialConfig }) => {
  const [jsonInput, setJsonInput] = useState('');
  const [tokenInput, setTokenInput] = useState(initialConfig?.access_token || '');
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  useEffect(() => {
    if (initialConfig) {
      const { access_token, ...rest } = initialConfig;
      if (Object.keys(rest).length > 2) {
        setJsonInput(JSON.stringify(rest, null, 2));
      }
    }
  }, [initialConfig]);

  const handleAutoToken = async () => {
    setError('');
    setSuccessMsg('');
    try {
      if (!jsonInput.trim()) throw new Error("Paste your JSON first");
      const parsed = JSON.parse(jsonInput);
      setIsGenerating(true);
      const token = await getAutoAccessToken(parsed);
      setTokenInput(token);
      setSuccessMsg("Token generated successfully!");
    } catch (e: any) {
      setError(e.message || "Auto-exchange failed. This is likely due to browser CORS restrictions. Please use the manual method below.");
    } finally {
      setIsGenerating(false);
    }
  };

  const handleSave = () => {
    try {
      let config: GSCCredentials = {};
      if (jsonInput.trim()) {
        const parsed = JSON.parse(jsonInput);
        config = { ...parsed };
      }
      config.access_token = tokenInput;
      onSave(config);
      onClose();
    } catch (e: any) {
      setError('Invalid JSON format.');
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full overflow-hidden animate-in zoom-in-95 duration-200">
        <div className="p-6 border-b border-slate-100 flex items-center justify-between bg-slate-50">
          <div>
            <h2 className="text-xl font-bold text-slate-800">API Credentials</h2>
            <p className="text-xs text-slate-500">Identity & Authorization Settings</p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 p-2"><svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg></button>
        </div>
        
        <div className="p-8 space-y-6 overflow-y-auto max-h-[70vh]">
          <section>
            <div className="flex items-center justify-between mb-3">
              <label className="text-sm font-bold text-slate-700">1. Service Account JSON</label>
              {jsonInput && <span className="text-[10px] bg-green-100 text-green-700 px-2 py-0.5 rounded font-bold">Valid Format</span>}
            </div>
            <textarea
              className="w-full h-32 p-4 border border-slate-200 rounded-xl font-mono text-[10px] focus:ring-2 focus:ring-indigo-500 outline-none resize-none bg-slate-50"
              placeholder='Paste content of your-key.json here...'
              value={jsonInput}
              onChange={(e) => { setJsonInput(e.target.value); setError(''); }}
            />
            <button 
              onClick={handleAutoToken}
              disabled={isGenerating || !jsonInput}
              className="mt-2 w-full py-2 bg-slate-800 text-white text-xs font-bold rounded-lg hover:bg-slate-900 disabled:opacity-50 flex items-center justify-center space-x-2 transition-all"
            >
              {isGenerating ? <span>Generating...</span> : <span>Try Auto-Generate Token from JSON</span>}
            </button>
          </section>

          <section className="bg-indigo-50/50 p-6 rounded-2xl border border-indigo-100">
            <label className="block text-sm font-bold text-slate-700 mb-3">2. Current Access Token</label>
            <input 
              type="password"
              className="w-full p-4 border border-slate-200 rounded-xl font-mono text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
              placeholder="ya29.a0AfH6S..."
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
            />
            {error && <p className="mt-3 text-[11px] text-red-600 font-medium bg-white p-2 rounded border border-red-100">{error}</p>}
            {successMsg && <p className="mt-3 text-[11px] text-green-600 font-medium">{successMsg}</p>}
            
            <div className="mt-4 p-4 bg-white/50 rounded-lg border border-indigo-100">
              <p className="text-[10px] text-slate-500 uppercase font-bold mb-2">Manual Token Command (Terminal):</p>
              <code className="text-[10px] bg-slate-900 text-indigo-300 p-2 block rounded overflow-x-auto whitespace-nowrap">
                gcloud auth print-access-token
              </code>
            </div>
          </section>
        </div>

        <div className="p-6 bg-slate-50 border-t border-slate-100 flex justify-end space-x-3">
          <button onClick={onClose} className="px-5 py-2.5 text-sm font-semibold text-slate-500 hover:text-slate-800">Dismiss</button>
          <button onClick={handleSave} className="px-8 py-2.5 bg-indigo-600 text-white text-sm font-bold rounded-xl hover:bg-indigo-700 shadow-lg shadow-indigo-200">Save & Apply</button>
        </div>
      </div>
    </div>
  );
};

export default ConfigPanel;
