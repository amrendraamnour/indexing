import React, { useState, useEffect, useMemo, useRef } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import Header from './components/Header';
import URLInput from './components/URLInput';
import StatsCard from './components/StatsCard';
import ConfigPanel from './components/ConfigPanel';
import InstantIndexBar, { type InstantActionFeedback } from './components/InstantIndexBar';
import IndexCheckerPanel from './components/IndexCheckerPanel';
import {
  IndexingRequest,
  IndexingStatus,
  IndexCheckStatus,
  NotificationType,
  GSCCredentials,
  SearchPerformanceData,
  UrlInspectionResult,
} from './types';
import {
  submitToGSC,
  checkApiHealth,
  getAutoAccessToken,
  fetchSearchPerformance,
  inspectUrlIndexStatus,
} from './services/gscService';
import { analyzeIndexingError } from './services/geminiService';
import {
  auth,
  signInWithGoogle,
  resolveRedirectSignIn,
  formatAuthError,
  type FormattedAuthError,
  signOutUser,
  subscribeIndexingRecords,
  createIndexingRecordInDb,
  createIndexingRecordsBatchInDb,
  updateIndexingSubmissionInDb,
  updateIndexingInspectionInDb,
  deleteIndexingRecordInDb,
  deleteIndexingRecordsBatchInDb,
  loadUserSettingsFromDb,
  saveUserSettingsInDb,
  generateSafeRecordId,
} from './services/firebase';
import { BarChart, Bar, Tooltip, ResponsiveContainer, Cell } from 'recharts';

type MainTab = 'indexing' | 'checker' | 'performance';
type RecordFilter = 'all' | 'pending' | 'submitted' | 'failed' | 'indexed' | 'not_indexed';

const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<MainTab>('indexing');
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<FormattedAuthError | null>(null);
  const [dbError, setDbError] = useState<string | null>(null);

  const [requests, setRequests] = useState<IndexingRequest[]>([]);
  const [processingIds, setProcessingIds] = useState<Set<string>>(new Set());
  const [checkingIds, setCheckingIds] = useState<Set<string>>(new Set());
  const [isBatchProcessing, setIsBatchProcessing] = useState(false);
  const [isBatchChecking, setIsBatchChecking] = useState(false);

  const [recordFilter, setRecordFilter] = useState<RecordFilter>('all');
  const [recordSearch, setRecordSearch] = useState('');

  const [performance, setPerformance] = useState<SearchPerformanceData | null>(null);
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const [aiAnalysis, setAiAnalysis] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [credentials, setCredentials] = useState<GSCCredentials | null>(null);
  const [apiHealth, setApiHealth] = useState<'healthy' | 'unhealthy' | 'checking'>('checking');

  const [siteUrl, setSiteUrl] = useState('');
  const [savedSitemapUrl, setSavedSitemapUrl] = useState('');
  const [perfError, setPerfError] = useState<string | null>(null);
  const [queueNotice, setQueueNotice] = useState<string | null>(null);

  const stopBatchRef = useRef(false);
  const stopCheckRef = useRef(false);

  const selectedRequest = useMemo(
    () => requests.find((r) => r.id === selectedRequestId) || null,
    [requests, selectedRequestId]
  );

  // Firebase Auth Readiness Gate + Redirect Result Resolution
  useEffect(() => {
    resolveRedirectSignIn().catch((err) => {
      setAuthError(formatAuthError(err));
    });

    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (firebaseUser) {
        setAuthError(null);
      } else {
        setRequests([]);
        setSelectedRequestId(null);
      }
    });
    return unsubscribe;
  }, []);

  // Firestore Live Records Subscription & User Settings Load (only when authenticated)
  const uid = user?.uid;
  useEffect(() => {
    if (!authReady || !uid) return;

    setDbError(null);
    const unsubscribe = subscribeIndexingRecords(
      uid,
      (records) => {
        setRequests(records);
      },
      (err) => {
        setDbError(err.message);
      }
    );

    loadUserSettingsFromDb(uid)
      .then((settings) => {
        if (settings.siteUrl) setSiteUrl(settings.siteUrl);
        if (settings.lastSitemapUrl) setSavedSitemapUrl(settings.lastSitemapUrl);
      })
      .catch((err) => {
        console.error('Failed to load user settings:', err);
      });

    return unsubscribe;
  }, [authReady, uid]);

  // Load local GSC Service Account credentials
  useEffect(() => {
    const saved = localStorage.getItem('gsc_credentials');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed && Object.keys(parsed).length > 0) {
          setCredentials(parsed);
        }
      } catch {
        // Ignore malformed storage
      }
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

  const dailyLimit = 200;
  const successfulToday = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayMs = startOfToday.getTime();
    return requests.filter(
      (r) =>
        r.status === IndexingStatus.SUBMITTED &&
        (r.updatedAt || r.timestamp) >= todayMs
    ).length;
  }, [requests]);

  const indexedCount = useMemo(
    () => requests.filter((r) => r.indexStatus === IndexCheckStatus.INDEXED).length,
    [requests]
  );

  const notIndexedCount = useMemo(
    () => requests.filter((r) => r.indexStatus === IndexCheckStatus.NOT_INDEXED).length,
    [requests]
  );

  const pendingCount = useMemo(
    () => requests.filter((r) => r.status === IndexingStatus.PENDING).length,
    [requests]
  );

  const existingUrls = useMemo(() => requests.map((r) => r.url), [requests]);
  const quotaPercentage = Math.min((successfulToday / dailyLimit) * 100, 100);

  const filteredRequests = useMemo(() => {
    const q = recordSearch.trim().toLowerCase();
    return requests.filter((r) => {
      if (q && !r.url.toLowerCase().includes(q)) return false;
      if (recordFilter === 'pending') return r.status === IndexingStatus.PENDING;
      if (recordFilter === 'submitted') return r.status === IndexingStatus.SUBMITTED;
      if (recordFilter === 'failed') return r.status === IndexingStatus.FAILED;
      if (recordFilter === 'indexed') return r.indexStatus === IndexCheckStatus.INDEXED;
      if (recordFilter === 'not_indexed') return r.indexStatus === IndexCheckStatus.NOT_INDEXED;
      return true;
    });
  }, [requests, recordFilter, recordSearch]);

  const configStatus = useMemo(() => {
    if (!credentials || Object.keys(credentials).length === 0) return 'none';
    const hasJson = !!credentials.client_email && !!credentials.private_key;
    const hasToken = !!credentials.access_token && credentials.access_token.length > 20;
    if (hasJson && hasToken) return 'full';
    if (hasJson || hasToken) return 'partial';
    return 'none';
  }, [credentials]);

  const handleSignIn = async (preferRedirect = false) => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      await signInWithGoogle({ preferRedirect });
    } catch (err: unknown) {
      setAuthError(formatAuthError(err));
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOutUser();
  };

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
      } catch {
        setApiHealth('unhealthy');
      }
    }
  };

  const handleSaveSiteUrl = async (val: string) => {
    const trimmed = val.trim();
    setSiteUrl(trimmed);
    if (uid) {
      try {
        await saveUserSettingsInDb(uid, { siteUrl: trimmed });
      } catch (err) {
        console.error('Failed saving siteUrl:', err);
      }
    }
  };

  const handleSitemapUrlUsed = async (url: string) => {
    setSavedSitemapUrl(url);
    if (uid) {
      try {
        await saveUserSettingsInDb(uid, { lastSitemapUrl: url });
      } catch (err) {
        console.error('Failed saving lastSitemapUrl:', err);
      }
    }
  };

  const loadPerformance = async () => {
    setPerfError(null);
    if (!siteUrl.trim()) {
      setPerfError('Please enter your verified Site URL (e.g., https://example.com/ or sc-domain:example.com)');
      return;
    }
    handleSaveSiteUrl(siteUrl);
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

  const markProcessing = (id: string, active: boolean) => {
    setProcessingIds((prev) => {
      const next = new Set(prev);
      if (active) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const markChecking = (id: string, active: boolean) => {
    setCheckingIds((prev) => {
      const next = new Set(prev);
      if (active) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const handleAiAnalysis = async (errorMessage: string, url: string) => {
    setIsAnalyzing(true);
    setAiAnalysis(null);
    const analysis = await analyzeIndexingError(errorMessage, url);
    setAiAnalysis(analysis);
    setIsAnalyzing(false);
  };

  // Submit a single existing record to GSC Indexing API and persist to Firestore
  const submitExistingRecord = async (
    record: IndexingRequest,
    overrideType?: NotificationType
  ) => {
    const notifyType = overrideType || record.type || NotificationType.URL_UPDATED;
    markProcessing(record.id, true);
    try {
      const gscResult = await submitToGSC(record.url, notifyType, credentials);
      const newStatus = gscResult.error ? IndexingStatus.FAILED : IndexingStatus.SUBMITTED;

      if (uid) {
        await updateIndexingSubmissionInDb(record.id, notifyType, gscResult);
      } else {
        setRequests((prev) =>
          prev.map((r) =>
            r.id === record.id
              ? {
                  ...r,
                  type: notifyType,
                  status: newStatus,
                  apiCode: gscResult.error?.code ?? 200,
                  apiMessage: gscResult.error?.message || 'Submitted',
                  lastResponse: gscResult,
                  updatedAt: Date.now(),
                }
              : r
          )
        );
      }

      if (selectedRequestId === record.id && gscResult.error) {
        handleAiAnalysis(gscResult.error.message, record.url);
      }
      return gscResult;
    } finally {
      markProcessing(record.id, false);
    }
  };

  // Instant Index a single URL (creates/reuses Firestore record and submits immediately)
  const handleInstantIndexUrl = async (
    rawUrl: string,
    type: NotificationType = NotificationType.URL_UPDATED
  ): Promise<InstantActionFeedback> => {
    const cleanUrl = rawUrl.trim();
    const existing = requests.find((r) => r.url === cleanUrl);

    if (existing) {
      const gscResult = await submitExistingRecord(existing, type);
      if (gscResult.error) {
        return {
          kind: 'error',
          title: `Indexing Failed (HTTP ${gscResult.error.code})`,
          detail: gscResult.error.message,
        };
      }
      return {
        kind: 'success',
        title: 'Instant Index Submitted',
        detail: `${cleanUrl} was published to Google Indexing API and updated in Firestore.`,
      };
    }

    const gscResult = await submitToGSC(cleanUrl, type, credentials);
    const finalStatus = gscResult.error ? IndexingStatus.FAILED : IndexingStatus.SUBMITTED;
    const notifyTime =
      gscResult.urlNotificationMetadata?.latestUpdate?.notifyTime ||
      gscResult.urlNotificationMetadata?.latestRemove?.notifyTime ||
      gscResult.latestUpdate?.notifyTime ||
      new Date().toISOString();

    if (uid) {
      await createIndexingRecordInDb(uid, {
        url: cleanUrl,
        type,
        status: finalStatus,
        indexStatus: IndexCheckStatus.UNKNOWN,
        apiCode: gscResult.error?.code ?? 200,
        apiMessage: gscResult.error?.message || 'URL notification published to Google Indexing API.',
        notifyTime,
      });
    } else {
      const newId = generateSafeRecordId();
      const now = Date.now();
      setRequests((prev) => [
        {
          id: newId,
          url: cleanUrl,
          type,
          status: finalStatus,
          timestamp: now,
          updatedAt: now,
          apiCode: gscResult.error?.code ?? 200,
          apiMessage: gscResult.error?.message || 'Submitted',
          notifyTime,
          lastResponse: gscResult,
          indexStatus: IndexCheckStatus.UNKNOWN,
        },
        ...prev,
      ]);
    }

    if (gscResult.error) {
      return {
        kind: 'error',
        title: `Indexing Failed (HTTP ${gscResult.error.code})`,
        detail: gscResult.error.message,
      };
    }

    return {
      kind: 'success',
      title: 'Instant Index Submitted',
      detail: `${cleanUrl} was immediately sent to Google Indexing API${uid ? ' and saved to Firestore' : ''}.`,
    };
  };

  // Inspect whether an existing record is indexed on Google and persist to Firestore
  const handleCheckRecord = async (
    record: IndexingRequest,
    explicitSiteUrl?: string
  ): Promise<UrlInspectionResult> => {
    markChecking(record.id, true);
    try {
      const result = await inspectUrlIndexStatus(
        record.url,
        explicitSiteUrl ?? siteUrl,
        credentials
      );

      if (uid) {
        await updateIndexingInspectionInDb(record.id, result);
      } else {
        setRequests((prev) =>
          prev.map((r) =>
            r.id === record.id
              ? {
                  ...r,
                  indexStatus: result.indexStatus,
                  inspection: result,
                  updatedAt: Date.now(),
                }
              : r
          )
        );
      }
      return result;
    } finally {
      markChecking(record.id, false);
    }
  };

  // Inspect any URL (updates existing record or creates new Firestore record)
  const handleCheckUrl = async (
    rawUrl: string,
    explicitSiteUrl?: string
  ): Promise<UrlInspectionResult> => {
    const cleanUrl = rawUrl.trim();
    const existing = requests.find((r) => r.url === cleanUrl);
    if (existing) {
      return await handleCheckRecord(existing, explicitSiteUrl);
    }

    const result = await inspectUrlIndexStatus(cleanUrl, explicitSiteUrl ?? siteUrl, credentials);
    if (uid) {
      await createIndexingRecordInDb(uid, {
        url: cleanUrl,
        type: NotificationType.URL_UPDATED,
        status: IndexingStatus.PENDING,
        indexStatus: result.indexStatus,
        inspection: result,
      });
    } else {
      const now = Date.now();
      setRequests((prev) => [
        {
          id: generateSafeRecordId(),
          url: cleanUrl,
          type: NotificationType.URL_UPDATED,
          status: IndexingStatus.PENDING,
          timestamp: now,
          updatedAt: now,
          indexStatus: result.indexStatus,
          inspection: result,
        },
        ...prev,
      ]);
    }
    return result;
  };

  const handleInstantCheckFeedback = async (rawUrl: string): Promise<InstantActionFeedback> => {
    const result = await handleCheckUrl(rawUrl, siteUrl);
    if (result.error) {
      return {
        kind: 'error',
        title: `Inspection Failed (HTTP ${result.error.code})`,
        detail: result.error.message,
      };
    }
    if (result.indexStatus === IndexCheckStatus.INDEXED) {
      return {
        kind: 'success',
        title: 'Indexed on Google',
        detail: `${result.coverageState || 'URL is on Google'}${result.lastCrawlTime ? ` • Last crawled ${new Date(result.lastCrawlTime).toLocaleDateString()}` : ''}`,
        indexStatus: result.indexStatus,
      };
    }
    return {
      kind: 'info',
      title: 'Not Indexed Yet',
      detail: `${result.coverageState || 'URL is not currently indexed by Google.'} Click "Instant Index" to submit it now.`,
      indexStatus: result.indexStatus,
    };
  };

  // Add URLs (from Sitemap or Manual) with optional immediate Instant Indexing
  const addUrls = async (urls: string[], instantIndex = false) => {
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

    if (uniqueNew.length === 0) {
      if (skipped > 0) setQueueNotice(`${skipped} duplicate${skipped === 1 ? '' : 's'} already in records`);
      return;
    }

    let createdRecords: IndexingRequest[] = [];
    const now = Date.now();

    if (uid) {
      const createdIds = await createIndexingRecordsBatchInDb(
        uid,
        uniqueNew,
        NotificationType.URL_UPDATED
      );
      createdRecords = uniqueNew.map((url, idx) => ({
        id: createdIds[idx],
        ownerId: uid,
        url,
        status: IndexingStatus.PENDING,
        timestamp: now,
        updatedAt: now,
        type: NotificationType.URL_UPDATED,
        indexStatus: IndexCheckStatus.UNKNOWN,
      }));
    } else {
      createdRecords = uniqueNew.map((url) => ({
        id: generateSafeRecordId(),
        url,
        status: IndexingStatus.PENDING,
        timestamp: now,
        updatedAt: now,
        type: NotificationType.URL_UPDATED,
        indexStatus: IndexCheckStatus.UNKNOWN,
      }));
      setRequests((prev) => [...createdRecords, ...prev]);
    }

    const parts: string[] = [
      `Saved ${uniqueNew.length} URL${uniqueNew.length === 1 ? '' : 's'}${uid ? ' to Firestore' : ''}`,
    ];
    if (skipped > 0) parts.push(`${skipped} duplicate${skipped === 1 ? '' : 's'} skipped`);
    setQueueNotice(parts.join(' • '));

    if (instantIndex && createdRecords.length > 0) {
      stopBatchRef.current = false;
      setIsBatchProcessing(true);
      try {
        for (const rec of createdRecords) {
          if (stopBatchRef.current) break;
          await submitExistingRecord(rec);
        }
      } finally {
        setIsBatchProcessing(false);
      }
    }
  };

  const processAllPending = async () => {
    const pending = requests.filter((r) => r.status === IndexingStatus.PENDING);
    if (pending.length === 0) return;

    stopBatchRef.current = false;
    setIsBatchProcessing(true);
    setQueueNotice(null);
    try {
      for (const req of pending) {
        if (stopBatchRef.current) break;
        await submitExistingRecord(req);
      }
    } finally {
      setIsBatchProcessing(false);
    }
  };

  const handleBatchCheck = async (recordsToCheck: IndexingRequest[]) => {
    if (recordsToCheck.length === 0) return;
    stopCheckRef.current = false;
    setIsBatchChecking(true);
    try {
      for (const rec of recordsToCheck) {
        if (stopCheckRef.current) break;
        await handleCheckRecord(rec);
      }
    } finally {
      setIsBatchChecking(false);
    }
  };

  const removeRequest = async (id: string) => {
    if (uid) {
      await deleteIndexingRecordInDb(id);
    } else {
      setRequests((prev) => prev.filter((r) => r.id !== id));
    }
    if (selectedRequestId === id) {
      setSelectedRequestId(null);
      setAiAnalysis(null);
    }
  };

  const clearQueue = async () => {
    if (isBatchProcessing || isBatchChecking) return;
    if (uid) {
      await deleteIndexingRecordsBatchInDb(requests.map((r) => r.id));
    } else {
      setRequests([]);
    }
    setSelectedRequestId(null);
    setAiAnalysis(null);
    setQueueNotice(null);
  };

  const chartData = [
    { name: 'Indexed', value: indexedCount, color: '#10b981' },
    { name: 'Not Indexed', value: notIndexedCount, color: '#f59e0b' },
    { name: 'Submitted', value: requests.filter((r) => r.status === IndexingStatus.SUBMITTED).length, color: '#6366f1' },
    { name: 'Failed', value: requests.filter((r) => r.status === IndexingStatus.FAILED).length, color: '#ef4444' },
  ];

  const totalClicks = performance?.rows?.reduce((acc, r) => acc + r.clicks, 0) || 0;
  const totalImps = performance?.rows?.reduce((acc, r) => acc + r.impressions, 0) || 0;

  return (
    <div className="min-h-screen bg-slate-50 pb-12">
      <Header
        onOpenSettings={() => setShowConfig(true)}
        configStatus={configStatus}
        user={user}
        authReady={authReady}
        isSigningIn={isSigningIn}
        onSignIn={() => handleSignIn(false)}
        onSignOut={handleSignOut}
      />

      {showConfig && (
        <ConfigPanel initialConfig={credentials} onSave={saveConfig} onClose={() => setShowConfig(false)} />
      )}

      <main className="max-w-7xl mx-auto px-4 mt-6">
        {/* Cloud Persistence Banner when not signed in */}
        {authReady && !user && (
          <div className="mb-6 bg-indigo-950 text-white rounded-2xl p-4 px-5 flex flex-wrap items-center justify-between gap-4 shadow-md">
            <div className="flex items-center space-x-3">
              <div className="w-9 h-9 rounded-xl bg-indigo-500/30 border border-indigo-400/30 flex items-center justify-center shrink-0">
                <svg className="w-5 h-5 text-indigo-300" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21 3.582-4 8-4s8 1.79 8 4" />
                </svg>
              </div>
              <div>
                <p className="text-sm font-bold">Sign in to save all indexing & check records in Firestore</p>
                <p className="text-xs text-indigo-200/80">
                  Keep your complete submission history, sitemap settings, and Google indexed statuses synced across sessions.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={isSigningIn}
              onClick={() => handleSignIn(false)}
              className="px-4 py-2 bg-white text-indigo-950 hover:bg-indigo-50 text-xs font-bold rounded-xl transition-colors shrink-0 disabled:opacity-50"
            >
              {isSigningIn ? 'Signing in...' : 'Sign in with Google'}
            </button>
          </div>
        )}

        {(authError || dbError) && (
          <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1.5 flex-1 min-w-0">
              {authError && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-block px-2 py-0.5 bg-red-100 border border-red-300 rounded font-mono text-[11px] font-bold text-red-900">
                    {authError.code}
                  </span>
                </div>
              )}
              <p className="font-semibold">{authError ? authError.message : dbError}</p>
              {authError?.detail && authError.detail !== authError.message && (
                <p className="text-[11px] text-red-600/90 font-mono break-all">
                  {authError.detail}
                </p>
              )}
              {authError?.consoleUrl && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <a
                    href={authError.consoleUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white font-bold rounded-lg transition-colors"
                  >
                    Open Firebase Authorized Domains
                  </a>
                  {authError.domain && (
                    <code className="px-2 py-1 bg-white border border-red-200 rounded text-[11px] font-mono text-red-900">
                      {authError.domain}
                    </code>
                  )}
                </div>
              )}
              {(authError?.canRetryPopup || authError?.canOfferRedirect || authError?.inIframe) && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {authError.canRetryPopup && (
                    <button
                      type="button"
                      disabled={isSigningIn}
                      onClick={() => handleSignIn(false)}
                      className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-lg transition-colors disabled:opacity-50"
                    >
                      Retry Popup Sign-In
                    </button>
                  )}
                  {authError.canOfferRedirect && (
                    <button
                      type="button"
                      disabled={isSigningIn}
                      onClick={() => handleSignIn(true)}
                      className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-lg transition-colors disabled:opacity-50"
                    >
                      Try Redirect Sign-In
                    </button>
                  )}
                  {authError.inIframe && typeof window !== 'undefined' && (
                    <a
                      href={window.location.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 bg-white border border-red-300 hover:bg-red-100 text-red-900 font-bold rounded-lg transition-colors"
                    >
                      Open App in New Tab
                    </a>
                  )}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setAuthError(null);
                setDbError(null);
              }}
              className="font-bold underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Main Navigation Tabs */}
        <div className="flex flex-wrap gap-1 bg-slate-200/60 p-1 rounded-xl w-fit mb-6 border border-slate-200">
          <button
            onClick={() => setActiveTab('indexing')}
            className={`px-5 py-2 rounded-lg text-sm font-bold transition-all ${
              activeTab === 'indexing' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            Instant & Bulk Indexing
          </button>
          <button
            onClick={() => setActiveTab('checker')}
            className={`px-5 py-2 rounded-lg text-sm font-bold transition-all flex items-center space-x-1.5 ${
              activeTab === 'checker' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            <span>Index Checker</span>
            {indexedCount > 0 && (
              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700">
                {indexedCount}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveTab('performance')}
            className={`px-5 py-2 rounded-lg text-sm font-bold transition-all ${
              activeTab === 'performance' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            Search Analytics
          </button>
        </div>

        {activeTab === 'indexing' ? (
          <>
            {/* Instant Index & Status Check Command Bar */}
            <InstantIndexBar
              onInstantIndex={handleInstantIndexUrl}
              onInstantCheck={handleInstantCheckFeedback}
              disabled={isBatchProcessing}
            />

            {/* Top Metrics + Service Account Card */}
            <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 mb-8">
              <div className="lg:col-span-3 grid grid-cols-1 sm:grid-cols-3 gap-6">
                <StatsCard
                  label="Saved Records"
                  value={requests.length}
                  icon={
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 10h16M4 14h16M4 18h16" />
                    </svg>
                  }
                />
                <StatsCard
                  label="Today's Quota"
                  value={`${successfulToday} / ${dailyLimit}`}
                  icon={
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                    </svg>
                  }
                />
                <StatsCard
                  label="Verified Indexed"
                  value={`${indexedCount} / ${indexedCount + notIndexedCount}`}
                  icon={
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  }
                />
              </div>

              <div className="bg-slate-900 rounded-xl p-5 text-white shadow-xl flex flex-col justify-between border border-slate-800">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400">GSC Service Account</span>
                  <div className="flex items-center space-x-1.5">
                    <span className="text-[9px] text-slate-400 font-medium">
                      {apiHealth === 'healthy' ? 'Connected' : apiHealth === 'checking' ? 'Checking' : 'Offline'}
                    </span>
                    <div
                      className={`w-2 h-2 rounded-full ${
                        apiHealth === 'healthy'
                          ? 'bg-green-400'
                          : apiHealth === 'checking'
                            ? 'bg-amber-400 animate-pulse'
                            : 'bg-red-400'
                      }`}
                    />
                  </div>
                </div>

                <div className="mt-2 mb-4">
                  <p className="text-[11px] font-mono truncate text-indigo-300">
                    {credentials?.client_email || 'Not Connected — Click Settings'}
                  </p>
                  <div className="mt-3">
                    <div className="flex justify-between text-[9px] text-slate-500 mb-1 uppercase font-bold tracking-tighter">
                      <span>Daily Quota Use</span>
                      <span>{Math.round(quotaPercentage)}%</span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-indigo-500 transition-all duration-500 ease-out"
                        style={{ width: `${quotaPercentage}%` }}
                      />
                    </div>
                  </div>
                </div>

                <button
                  onClick={credentials?.client_email ? handleSync : () => setShowConfig(true)}
                  className="w-full py-2 bg-slate-800 hover:bg-slate-700 rounded-lg text-[11px] font-bold transition-all border border-slate-700 flex items-center justify-center space-x-2"
                >
                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                  <span>{credentials?.client_email ? 'Refresh Access Token' : 'Connect Service Account'}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
              <div className="lg:col-span-1 space-y-8">
                <URLInput
                  onAddUrls={addUrls}
                  isProcessing={isBatchProcessing}
                  existingUrls={existingUrls}
                  savedSitemapUrl={savedSitemapUrl}
                  onSitemapUrlUsed={handleSitemapUrlUsed}
                />
                <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-slate-400 mb-6 text-center">
                    Records Overview
                  </h2>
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

              <div className="lg:col-span-2 bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden flex flex-col">
                <div className="p-5 border-b border-slate-100 bg-slate-50/40 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center space-x-2">
                        <h2 className="text-lg font-semibold text-slate-800">Indexing Records</h2>
                        {user && (
                          <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Firestore Live
                          </span>
                        )}
                      </div>
                      {queueNotice && (
                        <p className="text-xs text-emerald-700 mt-0.5 font-medium">{queueNotice}</p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {isBatchProcessing ? (
                        <button
                          type="button"
                          onClick={() => {
                            stopBatchRef.current = true;
                          }}
                          className="text-xs bg-red-600 hover:bg-red-700 text-white font-bold px-3.5 py-2 rounded-xl transition-all shadow-sm"
                        >
                          Stop Indexing
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={pendingCount === 0 || isBatchChecking}
                          onClick={processAllPending}
                          className="text-xs bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-3.5 py-2 rounded-xl disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-sm"
                        >
                          Index Pending ({pendingCount})
                        </button>
                      )}

                      {isBatchChecking ? (
                        <button
                          type="button"
                          onClick={() => {
                            stopCheckRef.current = true;
                          }}
                          className="text-xs bg-red-600 hover:bg-red-700 text-white font-bold px-3.5 py-2 rounded-xl transition-all shadow-sm"
                        >
                          Stop Check
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={requests.length === 0 || isBatchProcessing}
                          onClick={() => handleBatchCheck(filteredRequests)}
                          className="text-xs bg-slate-900 hover:bg-slate-800 text-white font-bold px-3.5 py-2 rounded-xl disabled:opacity-40 transition-all shadow-sm"
                        >
                          Check Indexed ({filteredRequests.length})
                        </button>
                      )}

                      {requests.length > 0 && (
                        <button
                          type="button"
                          disabled={isBatchProcessing || isBatchChecking}
                          onClick={clearQueue}
                          className="text-xs bg-white hover:bg-slate-100 text-slate-600 font-semibold px-3 py-2 rounded-xl border border-slate-200 disabled:opacity-40 transition-all"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Filter pills + search */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap gap-1">
                      {(
                        [
                          ['all', 'All'],
                          ['indexed', 'Indexed'],
                          ['not_indexed', 'Not Indexed'],
                          ['submitted', 'Submitted'],
                          ['pending', 'Pending'],
                          ['failed', 'Failed'],
                        ] as [RecordFilter, string][]
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setRecordFilter(key)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${
                            recordFilter === key
                              ? 'bg-indigo-600 text-white'
                              : 'bg-white text-slate-500 border border-slate-200 hover:text-slate-800'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      value={recordSearch}
                      onChange={(e) => setRecordSearch(e.target.value)}
                      placeholder="Filter URLs..."
                      className="px-3 py-1 text-xs bg-white border border-slate-200 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none w-44"
                    />
                  </div>
                </div>

                <div className="overflow-x-auto flex-1">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="bg-slate-50 text-slate-500 uppercase text-[10px] font-bold tracking-wider">
                        <th className="px-5 py-3.5">URL</th>
                        <th className="px-4 py-3.5">Submission</th>
                        <th className="px-4 py-3.5">Indexed Status</th>
                        <th className="px-5 py-3.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredRequests.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-6 py-12 text-center text-slate-400 italic text-xs">
                            {requests.length === 0
                              ? 'No records yet. Use Instant Index above or fetch posts from a sitemap to begin.'
                              : 'No records match this filter.'}
                          </td>
                        </tr>
                      ) : (
                        filteredRequests.map((request) => {
                          const isRowProcessing = processingIds.has(request.id);
                          const isRowChecking = checkingIds.has(request.id);
                          const displayStatus = isRowProcessing
                            ? IndexingStatus.PROCESSING
                            : request.status;

                          return (
                            <tr
                              key={request.id}
                              className={`hover:bg-slate-50 transition-colors cursor-pointer ${
                                selectedRequestId === request.id ? 'bg-indigo-50/50' : ''
                              }`}
                              onClick={() => {
                                setSelectedRequestId(request.id);
                                if (request.lastResponse?.error) {
                                  handleAiAnalysis(request.lastResponse.error.message, request.url);
                                } else {
                                  setAiAnalysis(null);
                                  setIsAnalyzing(false);
                                }
                              }}
                            >
                              <td className="px-5 py-3.5 max-w-[230px]">
                                <p className="truncate text-xs font-semibold text-slate-700" title={request.url}>
                                  {request.url}
                                </p>
                                <p className="text-[10px] text-slate-400 mt-0.5">
                                  {request.apiCode ? `HTTP ${request.apiCode} • ` : ''}
                                  {new Date(request.updatedAt || request.timestamp).toLocaleDateString()}
                                </p>
                              </td>
                              <td className="px-4 py-3.5">
                                <StatusBadge status={displayStatus} />
                              </td>
                              <td className="px-4 py-3.5">
                                <IndexedBadge
                                  status={request.indexStatus}
                                  checking={isRowChecking}
                                  coverage={request.inspection?.coverageState}
                                />
                              </td>
                              <td className="px-5 py-3.5 text-right whitespace-nowrap">
                                <div className="inline-flex items-center space-x-1.5">
                                  <button
                                    type="button"
                                    disabled={isBatchProcessing || isRowProcessing}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      submitExistingRecord(request);
                                    }}
                                    className="text-[11px] bg-indigo-600 text-white font-bold px-2.5 py-1.5 rounded-lg disabled:opacity-30 hover:bg-indigo-700 transition-all"
                                  >
                                    {request.status === IndexingStatus.SUBMITTED ? 'Re-index' : 'Index'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBatchChecking || isRowChecking}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleCheckRecord(request);
                                    }}
                                    className="text-[11px] bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold px-2.5 py-1.5 rounded-lg disabled:opacity-30 transition-all"
                                  >
                                    {isRowChecking ? '...' : 'Check'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isRowProcessing || isRowChecking}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      removeRequest(request.id);
                                    }}
                                    title="Delete record"
                                    className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg hover:bg-red-50 disabled:opacity-20 transition-colors"
                                  >
                                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                    </svg>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </>
        ) : activeTab === 'checker' ? (
          <IndexCheckerPanel
            siteUrl={siteUrl}
            onSiteUrlChange={setSiteUrl}
            onSaveSiteUrl={handleSaveSiteUrl}
            records={requests}
            onCheckUrl={handleCheckUrl}
            onCheckRecord={handleCheckRecord}
            onInstantIndex={handleInstantIndexUrl}
            isBatchChecking={isBatchChecking}
            onBatchCheck={handleBatchCheck}
            onStopBatchCheck={() => {
              stopCheckRef.current = true;
            }}
          />
        ) : (
          <div className="space-y-8 animate-in fade-in duration-500">
            <div className="bg-white p-8 rounded-2xl shadow-sm border border-slate-200">
              <div className="max-w-xl mx-auto space-y-4">
                <h3 className="text-center font-bold text-slate-800 text-lg">GSC Performance Insights</h3>
                <p className="text-center text-xs text-slate-500 mb-6">
                  Enter your site URL to fetch top keywords and indexed performance data.
                </p>
                <div className="flex space-x-2">
                  <input
                    type="text"
                    placeholder="https://example.com/ or sc-domain:example.com"
                    value={siteUrl}
                    onChange={(e) => {
                      setSiteUrl(e.target.value);
                      if (perfError) setPerfError(null);
                    }}
                    className="flex-1 p-3 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    onClick={loadPerformance}
                    disabled={isAnalyzing}
                    className="bg-indigo-600 text-white px-6 py-3 rounded-xl font-bold text-sm hover:bg-indigo-700 disabled:opacity-50 transition-all flex items-center space-x-2"
                  >
                    {isAnalyzing ? (
                      <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    ) : (
                      <span>Fetch Data</span>
                    )}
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
                  <StatsCard
                    label="Last 30D Clicks"
                    value={totalClicks}
                    icon={
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                      </svg>
                    }
                  />
                  <StatsCard
                    label="Last 30D Impressions"
                    value={totalImps}
                    icon={
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 3.055A9.001 9.001 0 1020.945 13H11V3.055z" />
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20.488 9H15V3.512A9.025 9.025 0 0120.488 9z" />
                      </svg>
                    }
                  />
                  <div className="bg-indigo-900 rounded-2xl p-6 text-white">
                    <h4 className="text-[10px] font-bold uppercase tracking-widest text-indigo-400 mb-4">
                      Top 5 Queries (Keywords)
                    </h4>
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
                            <td className="px-6 py-4 text-right font-mono text-indigo-600">
                              {row.position.toFixed(1)}
                            </td>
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

        {/* Selected Record Inspector & AI Troubleshooting Panel */}
        {selectedRequest && activeTab === 'indexing' && (
          <div className="mt-8 grid grid-cols-1 lg:grid-cols-2 gap-8 animate-in fade-in slide-in-from-bottom-4 duration-300">
            <div className="bg-slate-900 rounded-2xl shadow-2xl overflow-hidden border border-slate-800">
              <div className="bg-slate-800 p-4 flex items-center justify-between border-b border-slate-700">
                <h3 className="text-slate-400 text-[10px] font-mono uppercase tracking-widest">
                  RECORD_{selectedRequest.id}.json
                </h3>
                <button
                  onClick={() => setSelectedRequestId(null)}
                  className="text-slate-500 hover:text-white transition-colors"
                >
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
              <div className="p-6 font-mono text-[11px] overflow-auto max-h-96">
                <pre className="text-emerald-400/90 leading-relaxed">
                  {JSON.stringify(
                    {
                      url: selectedRequest.url,
                      type: selectedRequest.type,
                      submission_status: selectedRequest.status,
                      index_status: selectedRequest.indexStatus,
                      api_response: selectedRequest.lastResponse || 'PENDING',
                      inspection: selectedRequest.inspection || 'UNCHECKED',
                    },
                    null,
                    2
                  )}
                </pre>
              </div>
            </div>

            <div className="bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden">
              <div className="bg-indigo-50 p-4 border-b border-indigo-100 flex items-center space-x-2">
                <svg className="w-4 h-4 text-indigo-600" fill="currentColor" viewBox="0 0 20 20">
                  <path
                    fillRule="evenodd"
                    d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z"
                    clipRule="evenodd"
                  />
                </svg>
                <h3 className="text-indigo-900 text-xs font-bold uppercase tracking-wider">AI SEO Insights</h3>
              </div>
              <div className="p-8">
                {isAnalyzing ? (
                  <div className="flex flex-col items-center justify-center space-y-4 py-12">
                    <div className="w-12 h-12 border-4 border-indigo-100 border-t-indigo-600 rounded-full animate-spin" />
                    <p className="text-sm text-slate-500 animate-pulse">Analyzing technical logs...</p>
                  </div>
                ) : aiAnalysis ? (
                  <div className="prose prose-sm prose-slate max-w-none">
                    <div className="bg-slate-50 p-6 rounded-xl border border-slate-100 text-slate-700 leading-relaxed whitespace-pre-wrap text-sm italic">
                      {aiAnalysis}
                    </div>
                  </div>
                ) : (
                  <div className="text-center py-16 text-slate-400">
                    <svg className="w-12 h-12 mx-auto mb-4 opacity-20" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
                    </svg>
                    <p className="text-sm">Select a failed record to view AI root-cause analysis.</p>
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
    [IndexingStatus.SUBMITTED]: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    [IndexingStatus.FAILED]: 'bg-red-100 text-red-700 border-red-200',
    [IndexingStatus.PROCESSING]: 'bg-amber-100 text-amber-700 border-amber-200 animate-pulse',
  };
  return (
    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${styles[status]} uppercase tracking-tight`}>
      {status}
    </span>
  );
};

const IndexedBadge: React.FC<{ status: IndexCheckStatus; checking: boolean; coverage?: string }> = ({
  status,
  checking,
  coverage,
}) => {
  if (checking) {
    return (
      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border bg-amber-50 text-amber-700 border-amber-200 animate-pulse uppercase">
        Checking...
      </span>
    );
  }
  if (status === IndexCheckStatus.INDEXED) {
    return (
      <span
        title={coverage || 'Indexed on Google'}
        className="text-[10px] font-bold px-2 py-0.5 rounded-full border bg-emerald-100 text-emerald-700 border-emerald-200 uppercase"
      >
        Indexed
      </span>
    );
  }
  if (status === IndexCheckStatus.NOT_INDEXED) {
    return (
      <span
        title={coverage || 'Not indexed on Google'}
        className="text-[10px] font-bold px-2 py-0.5 rounded-full border bg-red-50 text-red-700 border-red-200 uppercase"
      >
        Not Indexed
      </span>
    );
  }
  return (
    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border bg-slate-100 text-slate-500 border-slate-200 uppercase">
      Unchecked
    </span>
  );
};

export default App;
