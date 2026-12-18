import { initializeApp } from 'firebase/app';
import {
  getAuth,
  initializeAuth,
  indexedDBLocalPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
  inMemoryPersistence,
  browserPopupRedirectResolver,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  type Auth,
} from 'firebase/auth';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  query,
  where,
  limit,
  onSnapshot,
  serverTimestamp,
  Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import {
  IndexingRequest,
  IndexingStatus,
  NotificationType,
  IndexCheckStatus,
  GSCResponse,
  UrlInspectionResult,
  UserSettingsData,
} from '../types';

const envAuthDomain =
  typeof (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_FIREBASE_AUTH_DOMAIN === 'string'
    ? (
        import.meta as unknown as { env: Record<string, string | undefined> }
      ).env.VITE_FIREBASE_AUTH_DOMAIN?.trim()
    : '';

const resolvedFirebaseConfig = envAuthDomain
  ? { ...firebaseConfig, authDomain: envAuthDomain }
  : firebaseConfig;

const app = initializeApp(resolvedFirebaseConfig);
export const db = getFirestore(app, resolvedFirebaseConfig.firestoreDatabaseId);

function createResilientAuth(): Auth {
  try {
    return initializeAuth(app, {
      popupRedirectResolver: browserPopupRedirectResolver,
      persistence: [
        indexedDBLocalPersistence,
        browserLocalPersistence,
        browserSessionPersistence,
        inMemoryPersistence,
      ],
    });
  } catch {
    return getAuth(app);
  }
}

export const auth = createResilientAuth();
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });
export const firebaseProjectId = resolvedFirebaseConfig.projectId;

const REDIRECT_PENDING_KEY = 'gsc_auth_redirect_pending';
let redirectResultPromise: Promise<Awaited<ReturnType<typeof getRedirectResult>>> | null = null;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
testConnection();

// Blueprint-synchronized limits (must match firebase-blueprint.json & firestore.rules verbatim)
const LIMITS = {
  id: 128,
  url: 2048,
  apiMessage: 1000,
  notifyTime: 100,
  indexVerdict: 100,
  coverageState: 300,
  indexingState: 150,
  robotsTxtState: 150,
  lastCrawlTime: 100,
  googleCanonical: 2048,
  inspectionLink: 2048,
  checkedAt: 100,
  siteUrl: 500,
  lastSitemapUrl: 1000,
} as const;

const ID_PATTERN = /^[a-zA-Z0-9_\-]+$/;
const URL_PATTERN = /^https?:\/\/.+/;

function clampStr(value: string | undefined | null, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

function clampCode(value: number | undefined | null): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return Math.max(0, Math.min(999, Math.floor(value)));
}

export function generateSafeRecordId(): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 10);
  const candidate = `rec_${ts}_${rand}`.replace(/[^a-zA-Z0-9_\-]/g, '');
  return candidate.slice(0, LIMITS.id);
}

function toMillis(ts: unknown): number {
  if (ts instanceof Timestamp) return ts.toMillis();
  if (typeof ts === 'number') return ts;
  return Date.now();
}

export function isRunningInIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export interface FormattedAuthError {
  code: string;
  message: string;
  detail?: string;
  domain?: string;
  consoleUrl?: string;
  inIframe?: boolean;
  canRetryPopup?: boolean;
  canOfferRedirect?: boolean;
}

export function formatAuthError(err: unknown): FormattedAuthError {
  const code =
    typeof err === 'object' && err !== null && 'code' in err && typeof (err as any).code === 'string'
      ? (err as any).code
      : 'auth/unknown';
  const rawMessage = err instanceof Error ? err.message : String(err);
  const originalErrMsg =
    typeof err === 'object' &&
    err !== null &&
    'customData' in err &&
    typeof (err as any).customData?.originalError?.message === 'string'
      ? (err as any).customData.originalError.message
      : undefined;
  const detail = originalErrMsg || (rawMessage && rawMessage !== code ? rawMessage : undefined);
  const host = typeof window !== 'undefined' ? window.location.hostname : '';
  const inIframe = isRunningInIframe();

  if (code === 'auth/unauthorized-domain') {
    return {
      code,
      detail,
      inIframe,
      domain: host,
      consoleUrl: `https://console.firebase.google.com/project/${firebaseProjectId}/authentication/settings`,
      message: `This domain (${host}) is not authorized in Firebase Authentication yet. Add "${host}" under Firebase Console → Authentication → Settings → Authorized domains, then sign in again.`,
    };
  }

  if (code === 'auth/popup-blocked') {
    return {
      code,
      detail,
      inIframe,
      canRetryPopup: true,
      canOfferRedirect: !inIframe,
      message: inIframe
        ? 'Your browser blocked the Google sign-in popup inside the embedded preview. Open the app in a new tab or allow pop-ups for this preview domain, then click Retry Popup Sign-In.'
        : 'Edge/Firefox still blocked the Google sign-in popup. Refresh the page after allowing pop-ups (check for ad/popup blocker extensions too) and click Retry Popup Sign-In, or try Redirect Sign-In.',
    };
  }

  if (code === 'auth/redirect-storage-blocked' || code === 'auth/missing-initial-state') {
    return {
      code,
      detail,
      inIframe,
      canRetryPopup: true,
      message:
        'Microsoft Edge or your browser blocked third-party storage during redirect sign-in (Tracking Prevention / storage partitioning). Allow pop-ups and reload the page, or click the Lock/Tracking icon in Edge and switch Tracking Prevention to Basic (or disable third-party cookie blocking) for this site.',
    };
  }

  if (code === 'auth/web-storage-unsupported') {
    return {
      code,
      detail,
      inIframe,
      canRetryPopup: true,
      message:
        'Edge blocked storage/cookies for Firebase Auth (common with Strict Tracking Prevention, blocked third-party cookies, or InPrivate mode). In Edge Site Settings or Privacy, allow third-party cookies / set Tracking Prevention to Basic for this site, reload, and retry.',
    };
  }

  if (code === 'auth/network-request-failed' || code === 'auth/internal-error') {
    return {
      code,
      detail,
      inIframe,
      canRetryPopup: true,
      canOfferRedirect: !inIframe,
      message:
        'Edge Tracking Prevention or an ad/privacy blocker prevented Firebase Auth from reaching Google or firebaseapp.com. Switch Edge Tracking Prevention to Basic for this site (or pause ad-blockers for firebaseapp.com & accounts.google.com), reload, and retry.',
    };
  }

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return {
      code,
      detail,
      inIframe,
      canRetryPopup: true,
      message:
        'The Google sign-in popup closed before finishing. If it closed immediately on its own, relax Edge Tracking Prevention / third-party cookie blocking for this site or open the app in a new tab and retry.',
    };
  }

  return {
    code,
    detail,
    inIframe,
    canRetryPopup: true,
    message: rawMessage || 'Google sign-in failed. Please try again.',
  };
}

export const signInWithGoogle = async (options?: { preferRedirect?: boolean }) => {
  const inIframe = isRunningInIframe();

  if (options?.preferRedirect && !inIframe) {
    try {
      sessionStorage.setItem(REDIRECT_PENDING_KEY, '1');
    } catch {
      // Ignore storage failures
    }
    await signInWithRedirect(auth, googleProvider);
    return null;
  }

  return await signInWithPopup(auth, googleProvider);
};

export const resolveRedirectSignIn = async () => {
  if (redirectResultPromise) {
    return redirectResultPromise;
  }

  redirectResultPromise = (async () => {
    let wasRedirectPending = false;
    try {
      wasRedirectPending = sessionStorage.getItem(REDIRECT_PENDING_KEY) === '1';
      if (wasRedirectPending) {
        sessionStorage.removeItem(REDIRECT_PENDING_KEY);
      }
    } catch {
      // Ignore storage failures
    }

    const result = await getRedirectResult(auth);
    if (!result && wasRedirectPending && !auth.currentUser) {
      const err = new Error('Redirect sign-in was blocked by browser third-party storage restrictions.');
      (err as any).code = 'auth/redirect-storage-blocked';
      throw err;
    }
    return result;
  })();

  return redirectResultPromise;
};

export const signOutUser = async () => {
  await signOut(auth);
};

function mapDocToIndexingRequest(id: string, data: Record<string, any>): IndexingRequest {
  const status: IndexingStatus =
    data.status === IndexingStatus.SUBMITTED
      ? IndexingStatus.SUBMITTED
      : data.status === IndexingStatus.FAILED
        ? IndexingStatus.FAILED
        : IndexingStatus.PENDING;

  const indexStatus: IndexCheckStatus =
    data.indexStatus === IndexCheckStatus.INDEXED
      ? IndexCheckStatus.INDEXED
      : data.indexStatus === IndexCheckStatus.NOT_INDEXED
        ? IndexCheckStatus.NOT_INDEXED
        : IndexCheckStatus.UNKNOWN;

  const type: NotificationType =
    data.type === NotificationType.URL_DELETED
      ? NotificationType.URL_DELETED
      : NotificationType.URL_UPDATED;

  let lastResponse: GSCResponse | undefined;
  if (status === IndexingStatus.FAILED && (data.apiCode || data.apiMessage)) {
    lastResponse = {
      error: {
        code: typeof data.apiCode === 'number' ? data.apiCode : 500,
        message: typeof data.apiMessage === 'string' ? data.apiMessage : 'Indexing failed',
        status: 'ERROR',
      },
    };
  } else if (status === IndexingStatus.SUBMITTED) {
    lastResponse = {
      url: data.url,
      latestUpdate: {
        url: data.url,
        type,
        notifyTime: data.notifyTime,
      },
    };
  }

  let inspection: UrlInspectionResult | undefined;
  if (data.checkedAt || data.coverageState || data.indexVerdict) {
    inspection = {
      indexStatus,
      verdict: data.indexVerdict,
      coverageState: data.coverageState,
      indexingState: data.indexingState,
      robotsTxtState: data.robotsTxtState,
      lastCrawlTime: data.lastCrawlTime,
      googleCanonical: data.googleCanonical,
      inspectionLink: data.inspectionLink,
      checkedAt: data.checkedAt || '',
      siteUrl: data.siteUrl || '',
    };
  }

  return {
    id,
    ownerId: data.ownerId,
    url: data.url,
    status,
    type,
    timestamp: toMillis(data.createdAt),
    updatedAt: toMillis(data.updatedAt),
    apiCode: typeof data.apiCode === 'number' ? data.apiCode : undefined,
    apiMessage: typeof data.apiMessage === 'string' ? data.apiMessage : undefined,
    notifyTime: typeof data.notifyTime === 'string' ? data.notifyTime : undefined,
    lastResponse,
    indexStatus,
    inspection,
  };
}

export function subscribeIndexingRecords(
  uid: string,
  onRecords: (records: IndexingRequest[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = 'indexingRecords';
  const q = query(collection(db, path), where('ownerId', '==', uid), limit(150));

  return onSnapshot(
    q,
    (snapshot) => {
      const records: IndexingRequest[] = snapshot.docs.map((d) =>
        mapDocToIndexingRequest(d.id, d.data())
      );
      records.sort((a, b) => (b.updatedAt || b.timestamp) - (a.updatedAt || a.timestamp));
      onRecords(records);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        } else {
          throw wrapped;
        }
      }
    }
  );
}

export async function createIndexingRecordInDb(
  uid: string,
  input: {
    id?: string;
    url: string;
    type?: NotificationType;
    status?: IndexingStatus.PENDING | IndexingStatus.SUBMITTED | IndexingStatus.FAILED;
    indexStatus?: IndexCheckStatus;
    apiCode?: number;
    apiMessage?: string;
    notifyTime?: string;
    inspection?: UrlInspectionResult;
  }
): Promise<string> {
  const recordId =
    input.id && ID_PATTERN.test(input.id) && input.id.length <= LIMITS.id
      ? input.id
      : generateSafeRecordId();

  const cleanUrl = clampStr(input.url, LIMITS.url);
  if (!cleanUrl || cleanUrl.length < 8 || !URL_PATTERN.test(cleanUrl)) {
    throw new Error('Invalid URL format. URL must start with http:// or https://.');
  }

  const payload: Record<string, unknown> = {
    ownerId: uid,
    url: cleanUrl,
    type: input.type || NotificationType.URL_UPDATED,
    status: input.status || IndexingStatus.PENDING,
    indexStatus: input.indexStatus || IndexCheckStatus.UNKNOWN,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const apiCode = clampCode(input.apiCode);
  if (apiCode !== undefined) payload.apiCode = apiCode;

  const apiMessage = clampStr(input.apiMessage, LIMITS.apiMessage);
  if (apiMessage !== undefined) payload.apiMessage = apiMessage;

  const notifyTime = clampStr(input.notifyTime, LIMITS.notifyTime);
  if (notifyTime !== undefined) payload.notifyTime = notifyTime;

  if (input.inspection) {
    payload.indexStatus = input.inspection.indexStatus;
    const verdict = clampStr(input.inspection.verdict, LIMITS.indexVerdict);
    if (verdict !== undefined) payload.indexVerdict = verdict;
    const coverageState = clampStr(input.inspection.coverageState, LIMITS.coverageState);
    if (coverageState !== undefined) payload.coverageState = coverageState;
    const indexingState = clampStr(input.inspection.indexingState, LIMITS.indexingState);
    if (indexingState !== undefined) payload.indexingState = indexingState;
    const robotsTxtState = clampStr(input.inspection.robotsTxtState, LIMITS.robotsTxtState);
    if (robotsTxtState !== undefined) payload.robotsTxtState = robotsTxtState;
    const lastCrawlTime = clampStr(input.inspection.lastCrawlTime, LIMITS.lastCrawlTime);
    if (lastCrawlTime !== undefined) payload.lastCrawlTime = lastCrawlTime;
    const googleCanonical = clampStr(input.inspection.googleCanonical, LIMITS.googleCanonical);
    if (googleCanonical !== undefined) payload.googleCanonical = googleCanonical;
    const inspectionLink = clampStr(input.inspection.inspectionLink, LIMITS.inspectionLink);
    if (inspectionLink !== undefined) payload.inspectionLink = inspectionLink;
    const checkedAt = clampStr(input.inspection.checkedAt, LIMITS.checkedAt);
    if (checkedAt !== undefined) payload.checkedAt = checkedAt;
    const siteUrl = clampStr(input.inspection.siteUrl, LIMITS.siteUrl);
    if (siteUrl !== undefined) payload.siteUrl = siteUrl;
  }

  const path = `indexingRecords/${recordId}`;
  try {
    await setDoc(doc(db, 'indexingRecords', recordId), payload);
    return recordId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function createIndexingRecordsBatchInDb(
  uid: string,
  urls: string[],
  type: NotificationType = NotificationType.URL_UPDATED
): Promise<string[]> {
  const validUrls = urls
    .map((u) => clampStr(u, LIMITS.url))
    .filter((u): u is string => Boolean(u && u.length >= 8 && URL_PATTERN.test(u)));

  if (validUrls.length === 0) return [];

  const createdIds: string[] = [];
  const chunkSize = 400;

  try {
    for (let i = 0; i < validUrls.length; i += chunkSize) {
      const chunk = validUrls.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const url of chunk) {
        const recordId = generateSafeRecordId();
        createdIds.push(recordId);
        batch.set(doc(db, 'indexingRecords', recordId), {
          ownerId: uid,
          url,
          type,
          status: IndexingStatus.PENDING,
          indexStatus: IndexCheckStatus.UNKNOWN,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return createdIds;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'indexingRecords');
  }
}

export async function updateIndexingSubmissionInDb(
  recordId: string,
  type: NotificationType,
  gscResult: GSCResponse
): Promise<void> {
  const status = gscResult.error ? IndexingStatus.FAILED : IndexingStatus.SUBMITTED;
  const apiCode = clampCode(gscResult.error?.code ?? 200);
  const apiMessage = clampStr(
    gscResult.error?.message || 'URL notification published to Google Indexing API.',
    LIMITS.apiMessage
  );
  const notifyTime = clampStr(
    gscResult.urlNotificationMetadata?.latestUpdate?.notifyTime ||
      gscResult.urlNotificationMetadata?.latestRemove?.notifyTime ||
      gscResult.latestUpdate?.notifyTime ||
      new Date().toISOString(),
    LIMITS.notifyTime
  );

  // Action 1 allowed keys: ['type', 'status', 'apiCode', 'apiMessage', 'notifyTime', 'updatedAt']
  const updatePayload: Record<string, unknown> = {
    type,
    status,
    updatedAt: serverTimestamp(),
  };
  if (apiCode !== undefined) updatePayload.apiCode = apiCode;
  if (apiMessage !== undefined) updatePayload.apiMessage = apiMessage;
  if (notifyTime !== undefined) updatePayload.notifyTime = notifyTime;

  const path = `indexingRecords/${recordId}`;
  try {
    await updateDoc(doc(db, 'indexingRecords', recordId), updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateIndexingInspectionInDb(
  recordId: string,
  inspection: UrlInspectionResult
): Promise<void> {
  // Action 2 allowed keys:
  // ['indexStatus', 'indexVerdict', 'coverageState', 'indexingState', 'robotsTxtState',
  //  'lastCrawlTime', 'googleCanonical', 'inspectionLink', 'checkedAt', 'siteUrl', 'updatedAt']
  const updatePayload: Record<string, unknown> = {
    indexStatus: inspection.indexStatus,
    updatedAt: serverTimestamp(),
  };

  const verdict = clampStr(inspection.verdict, LIMITS.indexVerdict);
  if (verdict !== undefined) updatePayload.indexVerdict = verdict;

  const coverageState = clampStr(
    inspection.coverageState || inspection.error?.message,
    LIMITS.coverageState
  );
  if (coverageState !== undefined) updatePayload.coverageState = coverageState;

  const indexingState = clampStr(inspection.indexingState, LIMITS.indexingState);
  if (indexingState !== undefined) updatePayload.indexingState = indexingState;

  const robotsTxtState = clampStr(inspection.robotsTxtState, LIMITS.robotsTxtState);
  if (robotsTxtState !== undefined) updatePayload.robotsTxtState = robotsTxtState;

  const lastCrawlTime = clampStr(inspection.lastCrawlTime, LIMITS.lastCrawlTime);
  if (lastCrawlTime !== undefined) updatePayload.lastCrawlTime = lastCrawlTime;

  const googleCanonical = clampStr(inspection.googleCanonical, LIMITS.googleCanonical);
  if (googleCanonical !== undefined) updatePayload.googleCanonical = googleCanonical;

  const inspectionLink = clampStr(inspection.inspectionLink, LIMITS.inspectionLink);
  if (inspectionLink !== undefined) updatePayload.inspectionLink = inspectionLink;

  const checkedAt = clampStr(inspection.checkedAt, LIMITS.checkedAt);
  if (checkedAt !== undefined) updatePayload.checkedAt = checkedAt;

  const siteUrl = clampStr(inspection.siteUrl, LIMITS.siteUrl);
  if (siteUrl !== undefined) updatePayload.siteUrl = siteUrl;

  const path = `indexingRecords/${recordId}`;
  try {
    await updateDoc(doc(db, 'indexingRecords', recordId), updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteIndexingRecordInDb(recordId: string): Promise<void> {
  const path = `indexingRecords/${recordId}`;
  try {
    await deleteDoc(doc(db, 'indexingRecords', recordId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteIndexingRecordsBatchInDb(recordIds: string[]): Promise<void> {
  if (recordIds.length === 0) return;
  const chunkSize = 400;
  try {
    for (let i = 0; i < recordIds.length; i += chunkSize) {
      const chunk = recordIds.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const id of chunk) {
        batch.delete(doc(db, 'indexingRecords', id));
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'indexingRecords');
  }
}

export async function loadUserSettingsFromDb(uid: string): Promise<UserSettingsData> {
  const path = `userSettings/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'userSettings', uid));
    if (!snap.exists()) return {};
    const data = snap.data();
    return {
      siteUrl: typeof data.siteUrl === 'string' ? data.siteUrl : undefined,
      lastSitemapUrl: typeof data.lastSitemapUrl === 'string' ? data.lastSitemapUrl : undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveUserSettingsInDb(
  uid: string,
  partial: UserSettingsData
): Promise<void> {
  const path = `userSettings/${uid}`;
  const cleanSiteUrl = clampStr(partial.siteUrl, LIMITS.siteUrl);
  const cleanSitemapUrl = clampStr(partial.lastSitemapUrl, LIMITS.lastSitemapUrl);

  try {
    const ref = doc(db, 'userSettings', uid);
    const snap = await getDoc(ref);

    if (!snap.exists()) {
      const createPayload: Record<string, unknown> = {
        ownerId: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (cleanSiteUrl !== undefined) createPayload.siteUrl = cleanSiteUrl;
      if (cleanSitemapUrl !== undefined) createPayload.lastSitemapUrl = cleanSitemapUrl;
      await setDoc(ref, createPayload);
    } else {
      const updatePayload: Record<string, unknown> = {
        updatedAt: serverTimestamp(),
      };
      if (partial.siteUrl !== undefined) {
        updatePayload.siteUrl = cleanSiteUrl ?? '';
      }
      if (partial.lastSitemapUrl !== undefined) {
        updatePayload.lastSitemapUrl = cleanSitemapUrl ?? '';
      }
      await updateDoc(ref, updatePayload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
