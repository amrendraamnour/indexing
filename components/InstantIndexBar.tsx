import React, { useState } from 'react';
import { IndexCheckStatus, NotificationType } from '../types';

export interface InstantActionFeedback {
  kind: 'success' | 'error' | 'info';
  title: string;
  detail: string;
  indexStatus?: IndexCheckStatus;
}

interface InstantIndexBarProps {
  onInstantIndex: (url: string, type: NotificationType) => Promise<InstantActionFeedback>;
  onInstantCheck: (url: string) => Promise<InstantActionFeedback>;
  disabled?: boolean;
}

const InstantIndexBar: React.FC<InstantIndexBarProps> = ({
  onInstantIndex,
  onInstantCheck,
  disabled = false,
}) => {
  const [url, setUrl] = useState('');
  const [type, setType] = useState<NotificationType>(NotificationType.URL_UPDATED);
  const [busyAction, setBusyAction] = useState<'index' | 'check' | null>(null);
  const [feedback, setFeedback] = useState<InstantActionFeedback | null>(null);

  const normalizeUrl = (raw: string): string => {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  };

  const handleInstantIndex = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = normalizeUrl(url);
    if (!target) return;
    setBusyAction('index');
    setFeedback(null);
    try {
      const result = await onInstantIndex(target, type);
      setFeedback(result);
      if (result.kind === 'success') setUrl('');
    } finally {
      setBusyAction(null);
    }
  };

  const handleInstantCheck = async () => {
    const target = normalizeUrl(url);
    if (!target) {
      setFeedback({
        kind: 'error',
        title: 'Enter a URL first',
        detail: 'Paste a full page URL (e.g., https://example.com/my-post) to check its Google index status.',
      });
      return;
    }
    setBusyAction('check');
    setFeedback(null);
    try {
      const result = await onInstantCheck(target);
      setFeedback(result);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-indigo-100 p-5 mb-8">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center space-x-2">
          <span className="w-7 h-7 rounded-lg bg-indigo-600 text-white flex items-center justify-center">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
          </span>
          <div>
            <h2 className="text-sm font-bold text-slate-800">Instant Index & Live Status Check</h2>
            <p className="text-[11px] text-slate-500">
              Submit any URL directly to Google Indexing API or inspect whether it is already indexed—saved automatically to Firestore.
            </p>
          </div>
        </div>
        <div className="flex items-center space-x-1 bg-slate-100 p-0.5 rounded-lg text-[11px] font-bold">
          <button
            type="button"
            onClick={() => setType(NotificationType.URL_UPDATED)}
            className={`px-2.5 py-1 rounded-md transition-all ${
              type === NotificationType.URL_UPDATED
                ? 'bg-white text-indigo-600 shadow-sm'
                : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            Publish / Update
          </button>
          <button
            type="button"
            onClick={() => setType(NotificationType.URL_DELETED)}
            className={`px-2.5 py-1 rounded-md transition-all ${
              type === NotificationType.URL_DELETED
                ? 'bg-white text-red-600 shadow-sm'
                : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            Remove URL
          </button>
        </div>
      </div>

      <form onSubmit={handleInstantIndex} className="flex flex-col md:flex-row gap-2.5">
        <input
          type="text"
          inputMode="url"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            if (feedback) setFeedback(null);
          }}
          placeholder="https://yourdomain.com/new-blog-post"
          disabled={disabled || busyAction !== null}
          className="flex-1 px-4 py-2.5 text-sm border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
        />
        <div className="flex gap-2">
          <button
            type="submit"
            disabled={disabled || busyAction !== null || !url.trim()}
            className="flex-1 md:flex-none px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl transition-all shadow-sm disabled:opacity-50 flex items-center justify-center space-x-1.5"
          >
            {busyAction === 'index' ? (
              <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
              </svg>
            )}
            <span>{busyAction === 'index' ? 'Indexing...' : 'Instant Index'}</span>
          </button>
          <button
            type="button"
            onClick={handleInstantCheck}
            disabled={disabled || busyAction !== null || !url.trim()}
            className="flex-1 md:flex-none px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl transition-all shadow-sm disabled:opacity-50 flex items-center justify-center space-x-1.5"
          >
            {busyAction === 'check' ? (
              <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
            )}
            <span>{busyAction === 'check' ? 'Checking...' : 'Check Indexed'}</span>
          </button>
        </div>
      </form>

      {feedback && (
        <div
          className={`mt-3 p-3 rounded-xl border text-xs flex items-start justify-between gap-3 ${
            feedback.kind === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : feedback.kind === 'error'
                ? 'bg-red-50 border-red-200 text-red-700'
                : 'bg-amber-50 border-amber-200 text-amber-800'
          }`}
        >
          <div>
            <p className="font-bold">{feedback.title}</p>
            <p className="mt-0.5 opacity-90">{feedback.detail}</p>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="opacity-60 hover:opacity-100 p-0.5"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
};

export default InstantIndexBar;
